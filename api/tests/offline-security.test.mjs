// OFFLINE coordinator hardening (revisiones/agy-offline.md #1 #3 #4 #5 #6 #7 #8): setup auth + single flight,
// read-only GET slots, strict owner / QR / signature bounds, fail-closed state, per-slot lock, persistence before relay,
// idempotency key (owner, k, rider signature), live nonce check before co-signing.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ed25519 } from "@noble/curves/ed25519";
import { web3, KIND, farePassPda, encodeAccount, ownerToBytes32, unitPda, unitNameHash } from "../src/program-contract.mjs";
import { buildOfflineFare, signOffline, qrPayload, parseQrPayload, b58encode, b58decode } from "../src/offline-builder.mjs";
import { createOffline } from "../src/offline.mjs";
import { chain, fakeRelayer, RELAYER, DRIVER, DRIVER_TOKEN, PPF, NOW } from "./fixtures.mjs";

const rider = web3.Keypair.fromSeed(Buffer.alloc(32, 41));
const owner = rider.publicKey.toBase58();
const addr = (k) => web3.Keypair.fromSeed(Buffer.alloc(32, 50 + k)).publicKey.toBase58();
const freshValue = () => web3.Keypair.generate().publicKey.toBase58();
const tmp = () => path.join(mkdtempSync(path.join(tmpdir(), "psj-off-")), "offline-slots.json");
const proof = (o, ts, kp = rider) => b58encode(ed25519.sign(new TextEncoder().encode(`PASAJE offline-setup|${o}|${ts}`), kp.secretKey.subarray(0, 32)));
const auth = (o = owner, kp = rider, ts = NOW) => ({ owner: o, ts, proof: proof(o, ts, kp) });

/** Nonce account bytes: version 1, state 1 (initialized), authority, value, fee calculator. */
function nonceData(authority, value) {
  const b = Buffer.alloc(80);
  b.writeUInt32LE(1, 0); b.writeUInt32LE(1, 4);
  new web3.PublicKey(authority).toBuffer().copy(b, 8);
  new web3.PublicKey(value).toBuffer().copy(b, 40);
  b.writeBigUInt64LE(5000n, 72);
  return b;
}

/** Chain with a pass + K live nonce accounts (authority = relayer); relay advances the nonce and decrements the pass. */
function rig({ slots = 2, relayDelayMs = 0 } = {}) {
  const reader = chain({});
  let fares = 22n;
  const setPass = () => reader.accounts.set(farePassPda(owner, KIND.SOLANA).toBase58(), encodeAccount("FarePass", {
    kind: 0, owner: ownerToBytes32(owner, 0), fares_remaining: fares, backing: PPF * fares, price_per_fare: PPF, rides_total: 0n, nonce: 0n,
    sms_delegate: web3.PublicKey.default, sms_max_per_day: 0, sms_day_index: 0n, sms_used_today: 0, bump: 250,
    sms_recent_refs: [Buffer.alloc(16), Buffer.alloc(16), Buffer.alloc(16), Buffer.alloc(16)], sms_ref_cursor: 0,
  }));
  setPass();
  const values = new Map(Array.from({ length: slots }, (_, k) => [k, freshValue()]));
  const writeNonce = (k) => reader.accounts.set(addr(k), nonceData(RELAYER.publicKey, values.get(k)));
  for (const k of values.keys()) writeNonce(k);
  const slotList = () => [...values].map(([k, value]) => ({ k, address: addr(k), value }));
  const relayer = fakeRelayer();
  relayer.setupCalls = 0;
  relayer.nonceSetup = async () => { relayer.setupCalls++; await new Promise((r) => setTimeout(r, 20)); return { created: slots, slots: slotList() }; };
  relayer.nonceSlots = async () => slotList();
  const base = relayer.relay;
  relayer.relay = async (tx) => {
    if (relayDelayMs) await new Promise((r) => setTimeout(r, relayDelayMs));
    const sent = web3.VersionedTransaction.deserialize(Buffer.from(tx, "base64"));
    const k = [...values].find(([, v]) => v === sent.message.recentBlockhash)?.[0];
    if (k === undefined) throw Object.assign(new Error("nonce advanced"), { code: "NONCE_USED", status: 409 });
    const out = await base(tx);
    fares -= 1n; setPass();
    values.set(k, freshValue()); writeNonce(k);
    return out;
  };
  return { reader, relayer, values, advance: (k) => { values.set(k, freshValue()); writeNonce(k); } };
}
const sign = (st, k, unitName = "Unidad 14") => {
  const s = st.slots.find((x) => x.k === k);
  return signOffline(buildOfflineFare({ relayer: st.relayer, rider: owner, nonceAccount: s.address, nonceValue: s.value, unitName, driverToken: DRIVER_TOKEN.toBase58(), treasury: st.treasury }).bytes, rider.secretKey);
};

test("#1 setup: refuses anonymous / forged / stale / other-key proofs; accepts the rider's proof or the internal token", async () => {
  const { reader, relayer } = rig();
  const off = createOffline({ reader, relayer, nowS: () => NOW, adminToken: "t0ken-internal" });
  await assert.rejects(off.setup({ owner }), (e) => e.code === "UNAUTHORIZED" && e.status === 401);
  await assert.rejects(off.setup({ owner, ts: NOW, proof: "1".repeat(88) }), (e) => e.code === "UNAUTHORIZED");
  await assert.rejects(off.setup(auth(owner, web3.Keypair.generate())), (e) => e.code === "UNAUTHORIZED", "signed by another key");
  await assert.rejects(off.setup(auth(owner, rider, NOW - 3600)), (e) => e.code === "UNAUTHORIZED", "stale timestamp");
  await assert.rejects(off.setup({ owner, ts: NOW, proof: "z".repeat(5000) }), (e) => e.code === "UNAUTHORIZED", "oversized proof");
  await assert.rejects(off.setup({ owner }, { token: "wrong" }), (e) => e.code === "UNAUTHORIZED");
  assert.equal(relayer.setupCalls, 0, "no rent spent on unauthenticated calls");
  assert.equal((await off.setup(auth())).slots.length, 2);
  assert.equal((await off.setup({ owner }, { token: "t0ken-internal" })).slots.length, 2);
});

test("#1 setup: concurrent calls for one owner coalesce into ONE relayer nonceSetup", async () => {
  const { reader, relayer } = rig();
  const off = createOffline({ reader, relayer, nowS: () => NOW });
  const outs = await Promise.all(Array.from({ length: 8 }, () => off.setup(auth())));
  assert.equal(relayer.setupCalls, 1);
  for (const o of outs) assert.equal(o.slots.length, 2);
});

test("#5 GET slots: never mutates state nor writes disk (unknown owner and known owner)", async () => {
  const file = tmp();
  const { reader, relayer, advance } = rig();
  const off = createOffline({ reader, relayer, file, nowS: () => NOW });
  await off.slots(web3.Keypair.generate().publicKey.toBase58());
  assert.equal(existsSync(file), false, "an unknown owner leaves no trace");
  await off.setup(auth());
  const before = readFileSync(file, "utf8");
  const mtime = statSync(file).mtimeMs;
  advance(0);
  const got = await off.slots(owner);
  assert.equal(got.slots.length, 2);
  assert.equal(readFileSync(file, "utf8"), before);
  assert.equal(statSync(file).mtimeMs, mtime);
});

test("#8 owner must be a canonical 32-byte base58 key (setup, slots, redeem, QR)", async () => {
  const { reader, relayer } = rig();
  const off = createOffline({ reader, relayer, nowS: () => NOW });
  for (const bad of ["1".repeat(40), "z".repeat(44), "11111111111111111111111111111111x"]) {
    await assert.rejects(off.setup({ owner: bad, ts: NOW, proof: "1" }), (e) => e.code === "BAD_OWNER" && e.status === 400, bad);
    await assert.rejects(off.slots(bad), (e) => e.code === "BAD_OWNER", bad);
    await assert.rejects(off.redeem({ owner: bad, unit: "14", k: 0, signature: "2".repeat(88) }), (e) => e.code === "BAD_OWNER", bad);
  }
  const sig = b58encode(Buffer.alloc(64, 9));
  assert.ok(parseQrPayload(qrPayload({ rider: owner, unitName: "14", k: 1, signature: sig })));
  assert.equal(parseQrPayload(`PSJ1.${"z".repeat(44)}.14.1.${sig}`), null, "not a 32-byte key");
  assert.equal(parseQrPayload(`PSJ1.${owner}.___.1.${sig}`), null, "unit made of separators only");
  assert.equal(parseQrPayload(`PSJ1.${owner}.14.7.${sig}`), null, "k out of range");
  assert.equal(parseQrPayload(`PSJ1.${owner}.14.1.${"2".repeat(62)}`), null, "not a 64-byte signature");
});

test("#6 oversized signature is refused BEFORE base58 decoding (no event-loop stall)", async () => {
  const { reader, relayer } = rig();
  const off = createOffline({ reader, relayer, nowS: () => NOW });
  await off.setup(auth());
  const huge = "z".repeat(200_000);
  const t0 = performance.now();
  await assert.rejects(off.redeem({ owner, unit: "14", k: 0, signature: huge }), (e) => e.code === "BAD_SIGNATURE" && e.status === 400);
  assert.ok(performance.now() - t0 < 50, `took ${performance.now() - t0} ms`);
  assert.throws(() => b58decode(huge), /base58/);
});

test("#7 corrupt or malformed state file: fail CLOSED (refuse to start), never silently reset", () => {
  const { reader, relayer } = rig();
  const file = tmp();
  writeFileSync(file, "{ not json");
  assert.throws(() => createOffline({ reader, relayer, file }), /corrupt/i);
  assert.equal(readFileSync(file, "utf8"), "{ not json", "the file is left for the operator");
  writeFileSync(file, JSON.stringify({ riders: [] }));
  assert.throws(() => createOffline({ reader, relayer, file }), /corrupt|invalid/i);
});

test("#3 two concurrent deliveries of the SAME fare: one relay, both answered, one duplicate", async () => {
  const { reader, relayer } = rig({ relayDelayMs: 30 });
  const off = createOffline({ reader, relayer, nowS: () => NOW });
  const st = await off.setup(auth());
  const signature = sign(st, 0);
  const [a, b] = await Promise.all([
    off.redeem({ owner, unit: "Unidad 14", k: 0, signature, channel: "sms" }),
    off.redeem({ owner, unit: "Unidad 14", k: 0, signature, channel: "driver-qr" }),
  ]);
  assert.equal(relayer.sent.length, 1);
  assert.deepEqual([a.duplicate, b.duplicate].sort(), [false, true]);
  assert.equal(a.signature, b.signature);
});

test("#3 two concurrent fares on the SAME slot (two units): exactly one charged, the other SLOT_USED", async () => {
  const { reader, relayer } = rig({ relayDelayMs: 30 });
  reader.accounts.set(unitPda("Unidad 15").toBase58(), encodeAccount("Unit", { driver: DRIVER, driver_token: DRIVER_TOKEN, name_hash: unitNameHash("Unidad 15"), name: "unidad 15", route: "x", active: true, fares_collected: 0n, bump: 254 }));
  const off = createOffline({ reader, relayer, nowS: () => NOW });
  const st = await off.setup(auth());
  const r = await Promise.allSettled([
    off.redeem({ owner, unit: "Unidad 14", k: 0, signature: sign(st, 0, "Unidad 14") }),
    off.redeem({ owner, unit: "Unidad 15", k: 0, signature: sign(st, 0, "Unidad 15") }),
  ]);
  assert.equal(relayer.sent.length, 1, "one nonce = one fare");
  assert.equal(r.filter((x) => x.status === "fulfilled").length, 1);
  const lost = r.find((x) => x.status === "rejected");
  assert.equal(lost.reason.code, "SLOT_USED");
});

test("#4 idempotency key = (owner, k, signature): a retry after the slot value was refreshed is still a duplicate", async () => {
  const file = tmp();
  const { reader, relayer } = rig();
  const off = createOffline({ reader, relayer, file, nowS: () => NOW });
  const st = await off.setup(auth());
  const signature = sign(st, 0);
  const first = await off.redeem({ owner, unit: "Unidad 14", k: 0, signature, channel: "sms" });
  await off.setup(auth()); // rider goes online: stored slot 0 refreshed to its new nonce value
  await off.slots(owner);
  const late = await off.redeem({ owner, unit: "Unidad 14", k: 0, signature, channel: "sms" });
  assert.equal(late.duplicate, true);
  assert.equal(late.signature, first.signature);
  // survives a restart (persisted)
  const again = createOffline({ reader, relayer, file, nowS: () => NOW });
  assert.equal((await again.redeem({ owner, unit: "Unidad 14", k: 0, signature })).duplicate, true);
  assert.equal(relayer.sent.length, 1);
});

test("#3 the redeem record is persisted BEFORE relaying and kept when the relay outcome is unknown", async () => {
  const file = tmp();
  const { reader, relayer } = rig();
  const off = createOffline({ reader, relayer, file, nowS: () => NOW });
  const st = await off.setup(auth());
  const signature = sign(st, 0);
  const realRelay = relayer.relay;
  let onDiskAtRelay = null;
  relayer.relay = async () => {
    onDiskAtRelay = JSON.parse(readFileSync(file, "utf8"));
    throw new TypeError("fetch failed"); // network: we do not know whether it landed
  };
  await assert.rejects(off.redeem({ owner, unit: "Unidad 14", k: 0, signature }), (e) => e.code === "RELAY_UNCERTAIN" && e.status === 502);
  // review agy-delegado-api #1: the key also binds unit + mode -> look it up by owner + slot + signature
  const keyIn = (redeems) => Object.keys(redeems).find((x) => x.startsWith(`${owner}|`) && x.endsWith(`|0|${signature}`));
  assert.ok(keyIn(onDiskAtRelay.redeems), "record written before the relay call");
  assert.ok(keyIn(JSON.parse(readFileSync(file, "utf8")).redeems), "kept after an uncertain outcome");
  // retry re-sends the identical bytes (safe: durable nonce) and completes
  relayer.relay = realRelay;
  const out = await off.redeem({ owner, unit: "Unidad 14", k: 0, signature });
  assert.equal(out.ok, true);
  { const r = JSON.parse(readFileSync(file, "utf8")).redeems; assert.equal(r[keyIn(r)].state, "done"); }
});

test("#3 a failing read AFTER the fare landed still returns ok and persists the receipt (no 500, no SLOT_USED on retry)", async () => {
  const file = tmp();
  const { reader, relayer } = rig();
  const off = createOffline({ reader, relayer, file, nowS: () => NOW });
  const st = await off.setup(auth());
  const signature = sign(st, 0);
  const passKey = farePassPda(owner, KIND.SOLANA).toBase58();
  const realRelay = relayer.relay;
  const get = reader.getAccountData;
  relayer.relay = async (tx) => {
    const out = await realRelay(tx);
    reader.getAccountData = async (pk) => { if (pk === passKey) throw new Error("rpc down"); return get(pk); };
    return out;
  };
  const out = await off.redeem({ owner, unit: "Unidad 14", k: 0, signature });
  assert.equal(out.ok, true);
  assert.equal(out.fares_left, null);
  { const r = JSON.parse(readFileSync(file, "utf8")).redeems; assert.equal(r[Object.keys(r).find((x) => x.endsWith(`|0|${signature}`))].state, "done"); }
  assert.equal((await off.redeem({ owner, unit: "Unidad 14", k: 0, signature })).duplicate, true);
});

test("coordinator checks the LIVE nonce value before co-signing (consumed elsewhere -> SLOT_USED, relayer not called)", async () => {
  const { reader, relayer, advance } = rig();
  const off = createOffline({ reader, relayer, nowS: () => NOW });
  const st = await off.setup(auth());
  const signature = sign(st, 1);
  advance(1); // nonce advanced on chain behind our back
  await assert.rejects(off.redeem({ owner, unit: "Unidad 14", k: 1, signature }), (e) => e.code === "SLOT_USED" && e.status === 409);
  assert.equal(relayer.sent.length, 0);
  // a nonce account no longer controlled by the relayer is refused too
  reader.accounts.set(addr(0), nonceData(web3.Keypair.generate().publicKey, st.slots[0].value));
  await assert.rejects(off.redeem({ owner, unit: "Unidad 14", k: 0, signature: sign(st, 0) }), (e) => e.status === 409);
  assert.equal(relayer.sent.length, 0);
});
