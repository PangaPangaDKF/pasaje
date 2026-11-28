// OFFLINE fares: phone-side builder == server rebuild (byte equality), signature checks, SMS/QR formats, the coordinator
// (setup -> slots -> redeem, idempotent), and the relayer's validate.mjs accepting exactly this shape.
import test from "node:test";
import assert from "node:assert/strict";
import { web3, payFareIx, KIND, farePassPda, encodeAccount, ownerToBytes32 } from "../src/program-contract.mjs";
import { buildOfflineFare, signOffline, verifyOffline, offlineFareRef, smsBody, qrPayload, parseQrPayload, b58encode, b58decode, normalizeUnit, signSetup } from "../src/offline-builder.mjs";
import { createOffline } from "../src/offline.mjs";
import { inspectTransaction } from "../../relayer/src/validate.mjs";
import { chain, fakeRelayer, RELAYER, DRIVER_TOKEN, TREASURY, PPF, NOW } from "./fixtures.mjs";

const rider = web3.Keypair.fromSeed(Buffer.alloc(32, 21));
const nonceAccount = web3.Keypair.fromSeed(Buffer.alloc(32, 22)).publicKey.toBase58();
const nonceValue = web3.Keypair.fromSeed(Buffer.alloc(32, 23)).publicKey.toBase58();
const base = { relayer: RELAYER.publicKey.toBase58(), rider: rider.publicKey.toBase58(), nonceAccount, nonceValue, unitName: "Unidad 14", driverToken: DRIVER_TOKEN.toBase58(), treasury: TREASURY.toBase58() };

test("builder: deterministic bytes; pay_fare ix byte-identical to the IDL-bound contract; advance nonce = ix 0", () => {
  const a = buildOfflineFare(base), b = buildOfflineFare({ ...base, unitName: "  UNIDAD   14 " });
  assert.deepEqual(Buffer.from(a.bytes), Buffer.from(b.bytes), "phone spelling of the unit does not change the bytes");
  const ixs = a.message.compiledInstructions, keys = a.message.staticAccountKeys;
  assert.equal(keys[0].toBase58(), base.relayer, "fee payer = relayer, fixed before signing");
  assert.equal(keys[1].toBase58(), base.rider, "rider = second signer");
  assert.equal(a.message.recentBlockhash, nonceValue, "recentBlockhash = durable nonce value");
  assert.equal(keys[ixs[0].programIdIndex].toBase58(), web3.SystemProgram.programId.toBase58());
  assert.equal(Buffer.from(ixs[0].data).readUInt32LE(0), 4, "AdvanceNonceAccount");
  const ref = payFareIx({ owner: base.rider, unitName: "Unidad 14", driverToken: base.driverToken, treasury: base.treasury, fares: 1, ref: Buffer.from(offlineFareRef(nonceAccount, nonceValue)) });
  assert.deepEqual(Buffer.from(ixs[1].data), Buffer.from(ref.data));
  assert.deepEqual(ixs[1].accountKeyIndexes.map((i) => keys[i].toBase58()), ref.keys.map((k) => k.pubkey.toBase58()));
  assert.notDeepEqual(Buffer.from(buildOfflineFare({ ...base, nonceValue: base.nonceAccount }).bytes), Buffer.from(a.bytes));
});

test("signatures: phone signs offline, server verifies only the identical bytes and the right rider", () => {
  const { bytes } = buildOfflineFare(base);
  const sig = signOffline(bytes, rider.secretKey);
  assert.equal(b58decode(sig).length, 64);
  assert.ok(verifyOffline(bytes, sig, base.rider));
  assert.ok(!verifyOffline(buildOfflineFare({ ...base, unitName: "15" }).bytes, sig, base.rider), "other unit");
  assert.ok(!verifyOffline(buildOfflineFare({ ...base, driverToken: TREASURY.toBase58() }).bytes, sig, base.rider), "other payout");
  assert.ok(!verifyOffline(bytes, sig, web3.Keypair.generate().publicKey.toBase58()), "other rider");
  assert.ok(!verifyOffline(bytes, "1111", base.rider));
  assert.ok(!verifyOffline(bytes, "0OIl", base.rider));
  // same as web3's own signature (Keypair) over the message
  const tx = new web3.VersionedTransaction(buildOfflineFare(base).message);
  tx.sign([rider]);
  assert.equal(b58encode(tx.signatures[1]), sig);
});

test("SMS fits one GSM-7 message; QR payload round-trips; base58 round-trips", () => {
  const sig = signOffline(buildOfflineFare(base).bytes, rider.secretKey);
  const sms = smsBody({ unitName: "Unidad 14", k: 3, signature: sig });
  assert.match(sms, /^PSJ unidad 14 3 [1-9A-HJ-NP-Za-km-z]{86,88}$/);
  assert.ok(sms.length < 160);
  const qr = qrPayload({ rider: base.rider, unitName: "Unidad 14", k: 3, signature: sig });
  assert.deepEqual(parseQrPayload(qr), { owner: base.rider, unit: "unidad 14", k: 3, signature: sig });
  assert.equal(parseQrPayload("PSJ1.x.y.1.z"), null);
  assert.equal(normalizeUnit("A-b  C"), "a-b c");
  const bytes = Uint8Array.from([0, 0, 1, 2, 255]);
  assert.deepEqual(b58decode(b58encode(bytes)), bytes);
});

test("relayer validate.mjs accepts the builder's tx only with the slot registered to that rider", () => {
  const { message, bytes } = buildOfflineFare(base);
  const tx = new web3.VersionedTransaction(message);
  tx.signatures[1] = b58decode(signOffline(bytes, rider.secretKey));
  const wire = tx.serialize();
  const relayerPk = new web3.PublicKey(base.relayer);
  const info = inspectTransaction(wire, relayerPk, { nonceOwners: new Map([[nonceAccount, base.rider]]) });
  assert.equal(info.nonceFlow.nonce, nonceAccount);
  assert.throws(() => inspectTransaction(wire, relayerPk, { nonceOwners: new Map() }), (e) => e.code === "NONCE");
});

function nonceData(authority, value) {
  const b = Buffer.alloc(80);
  b.writeUInt32LE(1, 0); b.writeUInt32LE(1, 4);
  new web3.PublicKey(authority).toBuffer().copy(b, 8);
  new web3.PublicKey(value).toBuffer().copy(b, 40);
  return b;
}
const setupAuth = (kp, ts = NOW) => ({ owner: kp.publicKey.toBase58(), ts, proof: signSetup(kp.publicKey.toBase58(), ts, kp.secretKey) });

/** Fake relayer with offline slots + a chain whose pass decrements on relay. */
function offlineRig() {
  const r = chain({});
  const owner = rider.publicKey.toBase58();
  const setPass = (fares) => r.accounts.set(farePassPda(owner, KIND.SOLANA).toBase58(), encodeAccount("FarePass", {
    kind: 0, owner: ownerToBytes32(owner, 0), fares_remaining: fares, backing: PPF * fares, price_per_fare: PPF, rides_total: 0n, nonce: 0n,
    sms_delegate: web3.PublicKey.default, sms_max_per_day: 0, sms_day_index: 0n, sms_used_today: 0, bump: 250,
    sms_recent_refs: [Buffer.alloc(16), Buffer.alloc(16), Buffer.alloc(16), Buffer.alloc(16)], sms_ref_cursor: 0,
  }));
  let fares = 22n;
  setPass(fares);
  const values = new Map([[0, nonceValue], [1, web3.Keypair.generate().publicKey.toBase58()]]);
  const slotList = () => [...values].map(([k, value]) => ({ k, address: k === 0 ? nonceAccount : web3.Keypair.fromSeed(Buffer.alloc(32, 30 + k)).publicKey.toBase58(), value }));
  // live nonce accounts (authority = relayer): the coordinator reads the value right before co-signing
  const writeNonces = () => { for (const s of slotList()) r.accounts.set(s.address, nonceData(RELAYER.publicKey, s.value)); };
  writeNonces();
  const rel = fakeRelayer();
  rel.nonceSetup = async () => ({ created: 2, slots: slotList() });
  rel.nonceSlots = async () => slotList();
  const relay = rel.relay;
  rel.relay = async (tx) => { const out = await relay(tx); fares -= 1n; setPass(fares); values.set(0, web3.Keypair.generate().publicKey.toBase58()); writeNonces(); return out; };
  return { reader: r, relayer: rel, owner, values };
}

test("coordinator: setup -> slots -> redeem rebuilds the phone's exact bytes, relays once, idempotent, refuses forgeries", async () => {
  const { reader, relayer, owner } = offlineRig();
  const off = createOffline({ reader, relayer, nowS: () => NOW });
  await assert.rejects(off.redeem({ owner, unit: "14", k: 0, signature: "1".repeat(88) }), (e) => e.code === "BAD_SIGNATURE" || e.code === "NO_SLOT");
  const st = await off.setup(setupAuth(rider));
  assert.equal(st.slots.length, 2);
  assert.equal(st.relayer, RELAYER.publicKey.toBase58());
  assert.equal(st.treasury, TREASURY.toBase58());
  assert.equal(await off.slotsLeft(owner), 2);
  // phone (offline) builds + signs with ONLY what setup returned + the unit's payout
  const s0 = st.slots.find((s) => s.k === 0);
  const phone = buildOfflineFare({ relayer: st.relayer, rider: owner, nonceAccount: s0.address, nonceValue: s0.value, unitName: "unidad 14", driverToken: DRIVER_TOKEN.toBase58(), treasury: st.treasury });
  const sig = signOffline(phone.bytes, rider.secretKey);
  // a forged signature (driver / provider) is refused before anything is relayed
  const forged = signOffline(phone.bytes, web3.Keypair.generate().secretKey);
  await assert.rejects(off.redeem({ owner, unit: "Unidad 14", k: 0, signature: forged }), (e) => e.code === "BAD_SIGNATURE" && e.status === 401);
  await assert.rejects(off.redeem({ owner, unit: "Unidad 9", k: 0, signature: sig }), (e) => e.code === "UNIT_INACTIVE");
  assert.equal(relayer.sent.length, 0);
  const out = await off.redeem({ owner, unit: "Unidad 14", k: 0, signature: sig, channel: "sms" });
  assert.equal(out.ok, true);
  assert.equal(out.fares_left, "21");
  assert.equal(out.mensaje, "te quedan 21 pasajes");
  assert.equal(out.offline_slots, 1);
  assert.equal(relayer.sent.length, 1);
  const sent = web3.VersionedTransaction.deserialize(Buffer.from(relayer.sent[0], "base64"));
  assert.deepEqual(Buffer.from(sent.message.serialize()), Buffer.from(phone.bytes), "server rebuild == phone bytes");
  assert.equal(b58encode(sent.signatures[1]), sig);
  assert.ok(sent.signatures[0].every((b) => b === 0), "relayer slot left for the relayer");
  const dup = await off.redeem({ owner, unit: "Unidad 14", k: 0, signature: sig });
  assert.equal(dup.duplicate, true);
  assert.equal(relayer.sent.length, 1, "duplicate SMS / QR does not relay again");
  // review agy-delegado-api #1: the SAME receipt presented for ANOTHER bus is never "ok" (no free ride on Bus B)
  await assert.rejects(off.redeem({ owner, unit: "Unidad 9", k: 0, signature: sig }), (e) => e.status >= 400);
  assert.equal(relayer.sent.length, 1, "cross-unit replay relays nothing");
  await assert.rejects(off.redeem({ owner, unit: "Unidad 14", k: 0, signature: forged }), (e) => e.code === "SLOT_USED");
  await assert.rejects(off.redeem({ owner, unit: "Unidad 14", k: 4, signature: sig }), (e) => e.code === "NO_SLOT");
  await assert.rejects(off.redeem({ owner, unit: "Unidad 14", k: 9, signature: sig }), (e) => e.code === "BAD_SLOT");
  // going online refreshes the used slot with its new nonce value
  const again = await off.slots(owner);
  assert.equal(again.slots.length, 2);
  assert.notEqual(again.slots.find((s) => s.k === 0).value, s0.value);
});

test("coordinator: setup needs a pass with fares", async () => {
  const off = createOffline({ reader: chain({}), relayer: fakeRelayer(), nowS: () => NOW });
  await assert.rejects(off.setup(setupAuth(web3.Keypair.generate())), (e) => e.code === "NO_PASS");
  await assert.rejects(off.setup({ owner: "nope" }), (e) => e.code === "BAD_OWNER");
});

test("setup / slots tell the phone where to send the SMS (PASAJE_SMS_NUMBER) and what it costs; unset = no number (honest)", async () => {
  const a = offlineRig();
  const withSms = createOffline({ reader: a.reader, relayer: a.relayer, nowS: () => NOW, smsNumber: "2525", smsCostBs: "25,00" });
  const st = await withSms.setup(setupAuth(rider));
  assert.equal(st.sms_number, "2525");
  assert.equal(st.sms_cost_bs, "25,00");
  assert.equal((await withSms.slots(a.owner)).sms_number, "2525");
  const b = offlineRig();
  const without = createOffline({ reader: b.reader, relayer: b.relayer, nowS: () => NOW, smsNumber: "" });
  assert.equal("sms_number" in (await without.setup(setupAuth(rider))), false);
});
