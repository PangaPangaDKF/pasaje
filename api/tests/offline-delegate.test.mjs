// OFFLINE with an EXTERNAL wallet (owner's phone test 2026-11-28): Phantom/Solflare cannot sign without data, so the pass
// owner authorises ONCE online a device key as the pass's SMS delegate (set_sms_delegate, fee payer = relayer), and the
// delegate signs offline [AdvanceNonce, sms_pay_fare]. The server rebuilds the exact bytes and verifies the signature
// against the delegate RECORDED ON-CHAIN in the FarePass (never a client-sent one).
import test from "node:test";
import assert from "node:assert/strict";
import { web3, smsPayFareIx, setSmsDelegateIx, revokeSmsDelegateIx, KIND, farePassPda, encodeAccount, ownerToBytes32, decodeAccount, ixDisc } from "../src/program-contract.mjs";
import { buildOfflineFare, signOffline, verifyOffline, offlineFareRef, smsBody, qrPayload, parseQrPayload, b58decode, signSetup } from "../src/offline-builder.mjs";
import { createOffline, DELEGATE_DEFAULT_CAP } from "../src/offline.mjs";
import { inspectTransaction } from "../../relayer/src/validate.mjs";
import { makeServer, buildDeps } from "../server.mjs";
import { chain, fakeRelayer, RELAYER, DRIVER_TOKEN, TREASURY, PPF, NOW } from "./fixtures.mjs";

const owner = web3.Keypair.fromSeed(Buffer.alloc(32, 41)); // the Phantom key (never offline)
const delegate = web3.Keypair.fromSeed(Buffer.alloc(32, 42)); // the device key kept in this browser
const nonceAccount = web3.Keypair.fromSeed(Buffer.alloc(32, 43)).publicKey.toBase58();
const nonceValue = web3.Keypair.fromSeed(Buffer.alloc(32, 44)).publicKey.toBase58();
const base = { relayer: RELAYER.publicKey.toBase58(), rider: owner.publicKey.toBase58(), nonceAccount, nonceValue, unitName: "Unidad 14", driverToken: DRIVER_TOKEN.toBase58(), treasury: TREASURY.toBase58() };
const dbase = { ...base, mode: "delegate", delegate: delegate.publicKey.toBase58() };

test("builder mode 'delegate': [AdvanceNonce, sms_pay_fare] byte-identical to the IDL contract, delegate = 2nd signer, fee payer = relayer", () => {
  const a = buildOfflineFare(dbase);
  const ixs = a.message.compiledInstructions, keys = a.message.staticAccountKeys;
  assert.equal(keys[0].toBase58(), base.relayer, "fee payer = relayer, fixed before signing");
  assert.equal(keys[1].toBase58(), dbase.delegate, "delegate = the only other signer");
  assert.equal(a.message.header.numRequiredSignatures, 2);
  assert.equal(a.message.recentBlockhash, nonceValue);
  assert.equal(Buffer.from(ixs[0].data).readUInt32LE(0), 4, "AdvanceNonceAccount first");
  const want = smsPayFareIx({ delegate: dbase.delegate, pass: farePassPda(base.rider, KIND.SOLANA), unitName: "Unidad 14", driverToken: base.driverToken, treasury: base.treasury, fares: 1, ref: Buffer.from(offlineFareRef(nonceAccount, nonceValue)) });
  assert.deepEqual(Buffer.from(ixs[1].data), Buffer.from(want.data));
  assert.deepEqual(ixs[1].accountKeyIndexes.map((i) => keys[i].toBase58()), want.keys.map((k) => k.pubkey.toBase58()));
  // default / explicit owner mode unchanged; the two modes never share bytes
  assert.deepEqual(Buffer.from(buildOfflineFare({ ...base, mode: "owner" }).bytes), Buffer.from(buildOfflineFare(base).bytes));
  assert.notDeepEqual(Buffer.from(a.bytes), Buffer.from(buildOfflineFare(base).bytes));
  assert.throws(() => buildOfflineFare({ ...base, mode: "delegate" }), /delegate/);
  assert.throws(() => buildOfflineFare({ ...base, mode: "x" }), /mode/);
});

test("delegate signature verifies only against the delegate and the delegate bytes", () => {
  const { bytes } = buildOfflineFare(dbase);
  const sig = signOffline(bytes, delegate.secretKey);
  assert.ok(verifyOffline(bytes, sig, dbase.delegate));
  assert.ok(!verifyOffline(bytes, sig, base.rider), "not the owner's signature");
  assert.ok(!verifyOffline(buildOfflineFare(base).bytes, sig, dbase.delegate), "owner-mode bytes differ");
  const tx = new web3.VersionedTransaction(buildOfflineFare(dbase).message);
  tx.sign([delegate]);
  assert.equal(Buffer.from(tx.signatures[1]).equals(Buffer.from(b58decode(sig))), true);
});

test("SMS / QR say the mode (D<k>), stay ONE SMS, and old payloads still parse as owner mode", () => {
  const sig = signOffline(buildOfflineFare(dbase).bytes, delegate.secretKey);
  const sms = smsBody({ unitName: "Unidad 14", k: 3, signature: sig, mode: "delegate" });
  assert.match(sms, /^PSJ unidad 14 D3 [1-9A-HJ-NP-Za-km-z]{86,88}$/);
  assert.ok(smsBody({ unitName: "a".repeat(32), k: 4, signature: "z".repeat(88), mode: "delegate" }).length <= 160);
  assert.equal(smsBody({ unitName: "Unidad 14", k: 3, signature: sig }), `PSJ unidad 14 3 ${sig}`, "owner mode unchanged");
  const qr = qrPayload({ rider: base.rider, unitName: "Unidad 14", k: 3, signature: sig, mode: "delegate" });
  assert.equal(qr, `PSJ1.${base.rider}.unidad_14.D3.${sig}`);
  assert.deepEqual(parseQrPayload(qr), { owner: base.rider, unit: "unidad 14", k: 3, signature: sig, mode: "delegate" });
  const old = qrPayload({ rider: base.rider, unitName: "Unidad 14", k: 3, signature: sig });
  assert.deepEqual(parseQrPayload(old), { owner: base.rider, unit: "unidad 14", k: 3, signature: sig });
  assert.equal(parseQrPayload(`PSJ1.${base.rider}.unidad_14.X3.${sig}`), null);
  assert.equal(parseQrPayload(`PSJ1.${base.rider}.unidad_14.D7.${sig}`), null, "k still < 5");
});

test("relayer validate.mjs accepts the builder's delegate tx (nonce registered to the OWNER)", () => {
  const { message, bytes } = buildOfflineFare(dbase);
  const tx = new web3.VersionedTransaction(message);
  tx.signatures[1] = b58decode(signOffline(bytes, delegate.secretKey));
  const info = inspectTransaction(tx.serialize(), RELAYER.publicKey, { nonceOwners: new Map([[nonceAccount, base.rider]]) });
  assert.equal(info.nonceFlow.mode, "delegate");
  assert.deepEqual(info.flows, ["sms_pay_fare"]);
});

function nonceData(authority, value) {
  const b = Buffer.alloc(80);
  b.writeUInt32LE(1, 0); b.writeUInt32LE(1, 4);
  new web3.PublicKey(authority).toBuffer().copy(b, 8);
  new web3.PublicKey(value).toBuffer().copy(b, 40);
  return b;
}
const setupAuth = (kp, ts = NOW) => ({ owner: kp.publicKey.toBase58(), ts, proof: signSetup(kp.publicKey.toBase58(), ts, kp.secretKey) });

/** Chain with the owner's pass (delegate settable), two nonce slots; relay = the fare lands (fares -1, nonce advances). */
function rig({ smsDelegate = delegate.publicKey, max = 4, usedToday = 0, dayIndex = BigInt(Math.floor(NOW / 86_400)) } = {}) {
  const r = chain({});
  const o = owner.publicKey.toBase58();
  let fares = 22n;
  const st = { smsDelegate, max, usedToday, dayIndex };
  const setPass = () => r.accounts.set(farePassPda(o, KIND.SOLANA).toBase58(), encodeAccount("FarePass", {
    kind: 0, owner: ownerToBytes32(o, 0), fares_remaining: fares, backing: PPF * fares, price_per_fare: PPF, rides_total: 0n, nonce: 0n,
    sms_delegate: st.smsDelegate, sms_max_per_day: st.max, sms_day_index: st.dayIndex, sms_used_today: st.usedToday, bump: 250,
    sms_recent_refs: [Buffer.alloc(16), Buffer.alloc(16), Buffer.alloc(16), Buffer.alloc(16)], sms_ref_cursor: 0,
  }));
  setPass();
  const values = new Map([[0, nonceValue], [1, web3.Keypair.generate().publicKey.toBase58()]]);
  const slotList = () => [...values].map(([k, value]) => ({ k, address: k === 0 ? nonceAccount : web3.Keypair.fromSeed(Buffer.alloc(32, 50 + k)).publicKey.toBase58(), value }));
  const writeNonces = () => { for (const s of slotList()) r.accounts.set(s.address, nonceData(RELAYER.publicKey, s.value)); };
  writeNonces();
  const rel = fakeRelayer();
  rel.nonceSetup = async () => ({ created: 2, slots: slotList() });
  rel.nonceSlots = async () => slotList();
  const relay = rel.relay;
  rel.relay = async (tx) => {
    const out = await relay(tx);
    fares -= 1n; st.usedToday += 1; setPass();
    values.set(0, web3.Keypair.generate().publicKey.toBase58()); writeNonces();
    return out;
  };
  return { reader: r, relayer: rel, owner: o, st, setPass, fares: () => fares };
}

test("delegate intent: unsigned set_sms_delegate(delegate, cap) with fee payer = relayer; default cap 4; revoke; bad input refused", async () => {
  const { reader, relayer, owner: o } = rig({ smsDelegate: web3.PublicKey.default, max: 0 });
  const off = createOffline({ reader, relayer, nowS: () => NOW });
  assert.equal(DELEGATE_DEFAULT_CAP, 4);
  const it = await off.delegateIntent({ owner: o, delegate: delegate.publicKey.toBase58() });
  assert.equal(it.max_fares_per_day, 4);
  assert.equal(it.fee_payer, RELAYER.publicKey.toBase58());
  const tx = web3.VersionedTransaction.deserialize(Buffer.from(it.tx, "base64"));
  const keys = tx.message.staticAccountKeys;
  assert.equal(keys[0].toBase58(), RELAYER.publicKey.toBase58(), "relayer pays the fee");
  assert.equal(keys[1].toBase58(), o, "owner signs");
  assert.equal(tx.message.compiledInstructions.length, 1);
  const want = setSmsDelegateIx({ owner: o, delegate: delegate.publicKey.toBase58(), maxFaresPerDay: 4 });
  assert.deepEqual(Buffer.from(tx.message.compiledInstructions[0].data), Buffer.from(want.data));
  // the relayer would sponsor it once the owner signs
  tx.sign([owner]);
  assert.deepEqual(inspectTransaction(tx.serialize(), RELAYER.publicKey, {}).flows, ["set_sms_delegate"]);
  assert.equal((await off.delegateIntent({ owner: o, delegate: delegate.publicKey.toBase58(), max_fares_per_day: 10 })).max_fares_per_day, 10);
  const rv = await off.delegateIntent({ owner: o, revoke: true });
  const rtx = web3.VersionedTransaction.deserialize(Buffer.from(rv.tx, "base64"));
  assert.deepEqual(Buffer.from(rtx.message.compiledInstructions[0].data), Buffer.from(revokeSmsDelegateIx({ signer: o, pass: farePassPda(o, KIND.SOLANA) }).data));
  assert.equal(rtx.message.staticAccountKeys[1].toBase58(), o);
  for (const [body, code] of [
    [{ owner: o, delegate: o }, "BAD_DELEGATE"],
    [{ owner: o, delegate: RELAYER.publicKey.toBase58() }, "BAD_DELEGATE"],
    [{ owner: o, delegate: "z".repeat(44) }, "BAD_DELEGATE"],
    [{ owner: o, delegate: delegate.publicKey.toBase58(), max_fares_per_day: 0 }, "BAD_CAP"],
    [{ owner: o, delegate: delegate.publicKey.toBase58(), max_fares_per_day: 21 }, "BAD_CAP"],
    [{ owner: o, delegate: delegate.publicKey.toBase58(), max_fares_per_day: 2.5 }, "BAD_CAP"],
    [{ owner: "nope", delegate: delegate.publicKey.toBase58() }, "BAD_OWNER"],
    [{ owner: web3.Keypair.generate().publicKey.toBase58(), delegate: delegate.publicKey.toBase58() }, "NO_PASS"],
  ]) await assert.rejects(off.delegateIntent(body), (e) => e.code === code, JSON.stringify(body));
});

test("setup with `delegate`: owner's signMessage proof + the delegate MUST be the one recorded on-chain", async () => {
  const a = rig({ smsDelegate: web3.PublicKey.default, max: 0 });
  const off = createOffline({ reader: a.reader, relayer: a.relayer, nowS: () => NOW });
  await assert.rejects(off.setup({ ...setupAuth(owner), delegate: delegate.publicKey.toBase58() }), (e) => e.code === "DELEGATE_NOT_SET" && e.status === 409);
  a.st.smsDelegate = web3.Keypair.generate().publicKey; a.setPass();
  await assert.rejects(off.setup({ ...setupAuth(owner), delegate: delegate.publicKey.toBase58() }), (e) => e.code === "DELEGATE_NOT_SET");
  a.st.smsDelegate = delegate.publicKey; a.st.max = 4; a.setPass();
  // the proof is the OWNER's, never the delegate's
  await assert.rejects(off.setup({ ...setupAuth(delegate), owner: a.owner, delegate: delegate.publicKey.toBase58() }), (e) => e.code === "UNAUTHORIZED");
  await assert.rejects(off.setup({ ...setupAuth(owner), delegate: "nope" }), (e) => e.code === "BAD_DELEGATE");
  const st = await off.setup({ ...setupAuth(owner), delegate: delegate.publicKey.toBase58() });
  assert.equal(st.mode, "delegate");
  assert.equal(st.delegate, delegate.publicKey.toBase58());
  assert.equal(st.sms_max_per_day, 4);
  assert.equal(st.slots.length, 2);
  assert.equal(await off.slotsLeft(a.owner), 2);
  // GET slots reports the on-chain delegate (read-only)
  const sl = await off.slots(a.owner);
  assert.equal(sl.delegate, delegate.publicKey.toBase58());
});

test("redeem mode 'delegate': verifies against pass.sms_delegate ON-CHAIN, relays [advance, sms_pay_fare], fares -1, idempotent, replay refused", async () => {
  const a = rig();
  const off = createOffline({ reader: a.reader, relayer: a.relayer, nowS: () => NOW });
  const st = await off.setup({ ...setupAuth(owner), delegate: delegate.publicKey.toBase58() });
  const s0 = st.slots.find((s) => s.k === 0);
  const input = { relayer: st.relayer, rider: a.owner, nonceAccount: s0.address, nonceValue: s0.value, unitName: "unidad 14", driverToken: DRIVER_TOKEN.toBase58(), treasury: st.treasury, mode: "delegate", delegate: st.delegate };
  const phone = buildOfflineFare(input);
  const sig = signOffline(phone.bytes, delegate.secretKey);
  // an attacker's own key, even if it claims to be the delegate in the body, is refused (the delegate comes from chain)
  const evil = web3.Keypair.generate();
  const evilSig = signOffline(buildOfflineFare({ ...input, delegate: evil.publicKey.toBase58() }).bytes, evil.secretKey);
  await assert.rejects(off.redeem({ owner: a.owner, unit: "Unidad 14", k: 0, signature: evilSig, mode: "delegate", delegate: evil.publicKey.toBase58() }), (e) => e.code === "BAD_SIGNATURE" && e.status === 401);
  // the delegate's signature is not valid in owner mode (wrong bytes / wrong signer)
  await assert.rejects(off.redeem({ owner: a.owner, unit: "Unidad 14", k: 0, signature: sig }), (e) => e.code === "BAD_SIGNATURE");
  await assert.rejects(off.redeem({ owner: a.owner, unit: "Unidad 14", k: 0, signature: sig, mode: "bogus" }), (e) => e.code === "BAD_MODE");
  assert.equal(a.relayer.sent.length, 0);
  const out = await off.redeem({ owner: a.owner, unit: "Unidad 14", k: 0, signature: sig, mode: "delegate", channel: "sms" });
  assert.equal(out.ok, true);
  assert.equal(out.mode, "delegate");
  assert.equal(out.fares_left, "21");
  assert.equal(a.relayer.sent.length, 1);
  const sent = web3.VersionedTransaction.deserialize(Buffer.from(a.relayer.sent[0], "base64"));
  assert.deepEqual(Buffer.from(sent.message.serialize()), Buffer.from(phone.bytes), "server rebuild == phone bytes");
  assert.equal(sent.message.staticAccountKeys[1].toBase58(), delegate.publicKey.toBase58());
  assert.deepEqual(Buffer.from(sent.message.compiledInstructions[1].data.subarray(0, 8)), Buffer.from(ixDisc("sms_pay_fare")));
  assert.ok(sent.signatures[0].every((b) => b === 0), "relayer slot left for the relayer");
  const dup = await off.redeem({ owner: a.owner, unit: "Unidad 14", k: 0, signature: sig, mode: "delegate" });
  assert.equal(dup.duplicate, true);
  assert.equal(a.relayer.sent.length, 1, "duplicate SMS does not relay again");
  // replay: any other signature on the consumed slot is refused as used (the nonce advanced on-chain), nothing relayed
  await assert.rejects(off.redeem({ owner: a.owner, unit: "Unidad 14", k: 0, signature: evilSig, mode: "delegate" }), (e) => e.code === "SLOT_USED");
  assert.equal(a.relayer.sent.length, 1);
  assert.equal(decodeAccount("FarePass", await a.reader.getAccountData(farePassPda(a.owner, KIND.SOLANA).toBase58())).fares_remaining, 21n);
});

test("redeem mode 'delegate': revoked delegate or daily cap reached -> refused before relaying (fail closed)", async () => {
  const a = rig();
  const off = createOffline({ reader: a.reader, relayer: a.relayer, nowS: () => NOW });
  const st = await off.setup({ ...setupAuth(owner), delegate: delegate.publicKey.toBase58() });
  const s0 = st.slots.find((s) => s.k === 0);
  const sig = signOffline(buildOfflineFare({ relayer: st.relayer, rider: a.owner, nonceAccount: s0.address, nonceValue: s0.value, unitName: "Unidad 14", driverToken: DRIVER_TOKEN.toBase58(), treasury: st.treasury, mode: "delegate", delegate: st.delegate }).bytes, delegate.secretKey);
  a.st.usedToday = 4; a.setPass();
  await assert.rejects(off.redeem({ owner: a.owner, unit: "Unidad 14", k: 0, signature: sig, mode: "delegate" }), (e) => e.code === "SMS_CAP" && e.status === 409);
  a.st.dayIndex -= 1n; a.setPass(); // yesterday's count does not block today
  a.st.smsDelegate = web3.PublicKey.default; a.st.max = 0; a.setPass();
  await assert.rejects(off.redeem({ owner: a.owner, unit: "Unidad 14", k: 0, signature: sig, mode: "delegate" }), (e) => e.code === "NO_DELEGATE" && e.status === 409);
  a.st.smsDelegate = delegate.publicKey; a.st.max = 4; a.setPass();
  assert.equal(a.relayer.sent.length, 0);
  assert.equal((await off.redeem({ owner: a.owner, unit: "Unidad 14", k: 0, signature: sig, mode: "delegate" })).ok, true);
});

test("HTTP: /offline/delegate/intent, /offline/redeem {mode} and /driver/relay-qr with a D<k> payload", async () => {
  const a = rig();
  const deps = buildDeps({ reader: a.reader, relayer: a.relayer, operatorKeypair: RELAYER, dataDir: null, nowS: () => NOW });
  const srv = makeServer(deps).listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  const B = `http://127.0.0.1:${srv.address().port}`;
  const post = (p, body) => fetch(B + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  try {
    const it = await post("/offline/delegate/intent", { owner: a.owner, delegate: delegate.publicKey.toBase58() });
    assert.equal(it.status, 200);
    assert.equal((await it.json()).max_fares_per_day, 4);
    // buildDeps' offline coordinator uses the wall clock for the challenge freshness
    const st = await (await post("/offline/setup", { ...setupAuth(owner, Math.floor(Date.now() / 1000)), delegate: delegate.publicKey.toBase58() })).json();
    assert.equal(st.mode, "delegate");
    const s0 = st.slots.find((s) => s.k === 0);
    const sig = signOffline(buildOfflineFare({ relayer: st.relayer, rider: a.owner, nonceAccount: s0.address, nonceValue: s0.value, unitName: "Unidad 14", driverToken: DRIVER_TOKEN.toBase58(), treasury: st.treasury, mode: "delegate", delegate: st.delegate }).bytes, delegate.secretKey);
    const qr = qrPayload({ rider: a.owner, unitName: "Unidad 14", k: 0, signature: sig, mode: "delegate" });
    const r = await post("/driver/relay-qr", { payload: qr });
    const body = await r.json();
    assert.equal(r.status, 200, JSON.stringify(body));
    assert.equal(body.mode, "delegate");
    const again = await (await post("/offline/redeem", { owner: a.owner, unit: "Unidad 14", k: 0, signature: sig, mode: "delegate" })).json();
    assert.equal(again.duplicate, true);
  } finally { srv.close(); }
});
