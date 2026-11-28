#!/usr/bin/env node
// LOCAL DEMO STACK — SIMULATED CHAIN. Runs the real Pasaje API (../api) and the real notifier (../notifier) handlers on
// top of an IN-MEMORY chain and a FAKE relayer, so the web demo path (buy plan -> pay by QR -> driver card) can be
// exercised before the `pasaje` program is deployed. Nothing here touches devnet. Both /health endpoints say so
// (`simulated_chain: true` / `simulated: true`) and the web shows a "MODO DEMO" banner and never claims
// "verificado en Solana". The fake relayer DOES verify the rider's ed25519 signature before applying a payment.
//
// Usage: node scripts/demo-stack.mjs   (env API_PORT=8790 NOTIFIER_PORT=8791 DEMO_UNIT="Unidad 14")
// Extra (demo only): POST http://localhost:8791/demo/farepaid {"unit":"Unidad 14","fares":1} injects a FarePaid log.
import http from "node:http";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const apiDir = path.resolve(here, "../../api");
const notifierDir = path.resolve(here, "../../notifier");
const imp = (p) => import(path.join(p));
const C = await imp(`${apiDir}/src/program-contract.mjs`);
const { memoryReader } = await imp(`${apiDir}/src/chain.mjs`);
const { pricePerFare } = await imp(`${apiDir}/src/pricing.mjs`);
const { makeServer, buildDeps } = await imp(`${apiDir}/server.mjs`);
const { eventStore } = await imp(`${notifierDir}/src/store.mjs`);
const { sseHub } = await imp(`${notifierDir}/src/sse.mjs`);
const { createNotifier, unitNameResolver } = await imp(`${notifierDir}/src/notifier.mjs`);
const { makeNotifierServer } = await imp(`${notifierDir}/server.mjs`);
const OFF = await import(path.join(here, "../lib/offline.ts"));
const UNIT = await import(path.join(here, "../lib/unit.ts")); // the SAME builder the phone uses (isomorphic)
const req = createRequire(path.join(apiDir, "package.json"));
const { ed25519 } = req("@noble/curves/ed25519");
const bs58 = req("bs58").default ?? req("bs58");

const { web3, KIND } = C;
const PID = C.PROGRAM_ID.toBase58();
const API_PORT = Number(process.env.API_PORT || 8790);
const NOTIFIER_PORT = Number(process.env.NOTIFIER_PORT || 8791);
const UNIT_NAME = process.env.DEMO_UNIT || "Unidad 14";
const ROUTE = process.env.DEMO_ROUTE || "Petare–Chacao";
const nowS = () => Math.floor(Date.now() / 1000);

// ---- in-memory chain: Config (220 Bs fare), RateFeed (demo rate 1.100 Bs/USD -> 0,20 USDC per fare), one unit ----
const accounts = new Map();
const kp = () => web3.Keypair.generate();
const admin = kp().publicKey, mint = kp().publicKey, driver = kp().publicKey, feePayer = kp().publicKey;
accounts.set(C.configPda().toBase58(), C.encodeAccount("Config", { admin, operator: admin, mint, fee_bps: 0, fare_bs_cents: 22000n, paused: false, bump: 255 }));
accounts.set(C.rateFeedPda().toBase58(), C.encodeAccount("RateFeed", { bs_per_usd_e4: 11_000_000n, updated_at: BigInt(nowS()), max_age_s: 7n * 86400n }));
const unitKey = C.unitPda(UNIT_NAME).toBase58();
const putUnit = (rides) => accounts.set(unitKey, C.encodeAccount("Unit", { driver, name_hash: C.unitNameHash(UNIT_NAME), active: true, rides_total: rides, bump: 254, name: UNIT_NAME, route: ROUTE }));
putUnit(0n);
function currentPpf() {
  const cfg = C.decodeAccount("Config", accounts.get(C.configPda().toBase58()));
  const rate = C.decodeAccount("RateFeed", accounts.get(C.rateFeedPda().toBase58()));
  return pricePerFare({ fareBsCents: cfg.fare_bs_cents, bsPerUsdE4: rate.bs_per_usd_e4 });
}
const reader = memoryReader({ accounts, blockhash: kp().publicKey.toBase58(), nowS });

// ---- notifier (real handlers, memory store) ----
const store = eventStore({ file: null });
const hub = sseHub();
const payments = { id: "memory (demo)", write: async () => ({ ok: true }) };
const notifier = createNotifier({ programId: PID, store, hub, payments, channels: [], unitName: unitNameResolver(reader) });
const fakeSig = () => bs58.encode(randomBytes(64));
const logsFor = (ixName, data) => [`Program ${PID} invoke [1]`, `Program log: Instruction: ${ixName}`, `Program data: ${data}`, `Program ${PID} success`];

async function emitFarePaid({ unit = unitKey, pass, fares, amount, ref }) {
  const data = C.encodeEvent("FarePaid", { unit, driver, pass, fares: BigInt(fares), amount: BigInt(amount), ref });
  const signature = fakeSig();
  await notifier.handleLogs({ signature, err: null, logs: logsFor("PayFare", data) });
  return signature;
}

const references = new Map(); // pay_fare ref (hex) -> fake signature, for GET /pay/status/:reference

// ---- offline (partial signing + durable nonce), SIMULATED: K fake nonce slots per rider, the phone signs offline,
// redeem rebuilds the identical message with lib/offline.ts, verifies the rider's ed25519 signature, then applies 1 fare.
const SMS_NUMBER = process.env.DEMO_SMS_NUMBER || "2777";
const kits = new Map(); // owner -> kit (+ phone)
function makeKit(owner, phone) {
  const fareIx = C.payFareIx({ owner, unitName: UNIT_NAME, driver, mint, fares: 1, ref: Buffer.alloc(16, 0x50) });
  const kit = {
    owner, program: PID, relayer: feePayer.toBase58(), sms_number: SMS_NUMBER, sms_cost_bs: "5,00", simulated: true, prepared_at: new Date().toISOString(),
    slots: Array.from({ length: 5 }, (_, i) => ({ k: i + 1, nonce_account: kp().publicKey.toBase58(), nonce_value: kp().publicKey.toBase58(), used: false })),
    units: [{ name: UNIT_NAME, route: ROUTE, fare_ix: { program_id: fareIx.programId.toBase58(), keys: fareIx.keys.map((k) => ({ pubkey: k.pubkey.toBase58(), is_signer: k.isSigner, is_writable: k.isWritable })), data_b64: Buffer.from(fareIx.data).toString("base64") } }],
  };
  kits.set(owner, { kit, phone: phone || null });
  return kit;
}
async function redeemOffline({ owner, unit: slug, k, signature }) {
  const entry = kits.get(owner);
  if (!entry) throw relayErr("UNKNOWN_SLOT", "no offline setup for this rider", 404);
  const slot = entry.kit.slots.find((x) => x.k === k);
  if (!slot) throw relayErr("UNKNOWN_SLOT", "unknown slot", 404);
  if (slot.used) throw relayErr("SLOT_USED", "this nonce slot was already used", 409);
  const u = entry.kit.units.find((x) => UNIT.unitSlug(x.name) === slug);
  if (!u) throw relayErr("UNIT_NOT_FOUND", "unit not in the offline kit", 404);
  const msg = OFF.buildOfflineMessage(entry.kit, slot, u.fare_ix);
  if (!ed25519.verify(signature, msg, new web3.PublicKey(owner).toBytes())) throw relayErr("BAD_SIGNATURE", "rider signature does not match the rebuilt message", 401);
  const pk = C.farePassPda(owner, KIND.SOLANA).toBase58();
  const p = accounts.get(pk) ? C.decodeAccount("FarePass", accounts.get(pk)) : null;
  if (!p || p.fares < 1n) throw relayErr("NOT_ENOUGH_FARES", "not enough fares", 409);
  slot.used = true; // the durable nonce advances: one fare per slot
  accounts.set(pk, C.encodeAccount("FarePass", { ...p, fares: p.fares - 1n, rides_total: p.rides_total + 1n }));
  const ud = C.decodeAccount("Unit", accounts.get(unitKey));
  putUnit(ud.rides_total + 1n);
  const sig = await emitFarePaid({ unit: unitKey, pass: pk, fares: 1n, amount: p.price_per_fare, ref: "50".repeat(16) });
  console.log(`[demo] offline redeem k=${k} ${UNIT_NAME} <- ${owner.slice(0, 4)}…`);
  return { ok: true, simulated: true, signature: sig, unit_name: UNIT_NAME, fares_after: (p.fares - 1n).toString(), status: "confirmed" };
}
async function readJson(rq) { let raw = ""; for await (const c of rq) { raw += c; if (raw.length > 4096) break; } try { return JSON.parse(raw || "{}"); } catch { return {}; } }
const jsonOut = (rs, status, body) => { rs.writeHead(status, { "content-type": "application/json", "access-control-allow-origin": "*", "access-control-allow-headers": "content-type", "access-control-allow-methods": "GET, POST, OPTIONS" }); rs.end(JSON.stringify(body)); };
async function offlineRoutes(rq, rs) {
  const url = new URL(rq.url, "http://x");
  try {
    if (rq.method === "POST" && url.pathname === "/offline/setup") {
      const b = await readJson(rq);
      const ts = Number(b.ts);
      if (typeof b.owner !== "string" || !Number.isInteger(ts) || Math.abs(ts - nowS()) > 300) throw relayErr("BAD_PROOF", "owner/ts missing or stale", 400);
      const proof = bs58.decode(String(b.proof || ""));
      if (!ed25519.verify(proof, new TextEncoder().encode(OFF.setupMessage(b.owner, ts)), new web3.PublicKey(b.owner).toBytes())) throw relayErr("BAD_PROOF", "setup proof does not verify", 401);
      return jsonOut(rs, 200, makeKit(b.owner, b.phone)), true;
    }
    let m = url.pathname.match(/^\/offline\/slots\/([^/]+)$/);
    if (rq.method === "GET" && m) {
      const e = kits.get(decodeURIComponent(m[1]));
      if (!e) throw relayErr("UNKNOWN_SLOT", "no offline setup", 404);
      return jsonOut(rs, 200, e.kit), true;
    }
    if (rq.method === "POST" && url.pathname === "/offline/redeem") {
      const b = await readJson(rq);
      const p = OFF.parseQrPayload(String(b.payload || ""));
      if (!p) throw relayErr("BAD_PAYLOAD", "not a PSJ1 payload", 400);
      return jsonOut(rs, 200, await redeemOffline(p)), true;
    }
    if (rq.method === "POST" && url.pathname === "/offline/sms") { // simulated provider inbound: {from, body}
      const b = await readJson(rq);
      const p = OFF.parseSmsBody(String(b.body || ""));
      const owner = [...kits.entries()].find(([, e]) => e.phone && e.phone === b.from)?.[0];
      if (!p || !owner) throw relayErr("BAD_PAYLOAD", "unknown sender or bad PSJ body", 400);
      return jsonOut(rs, 200, await redeemOffline({ ...p, owner })), true;
    }
    if (rq.method === "GET" && url.pathname === "/units") { // "Elegir unidad" list (the rider has no camera)
      const ud = C.decodeAccount("Unit", accounts.get(unitKey));
      return jsonOut(rs, 200, { units: [{ unit: unitKey, name: UNIT_NAME, route: ROUTE, driver: driver.toBase58(), active: ud.active, rides_total: ud.rides_total.toString() }], simulated: true }), true;
    }
    m = url.pathname.match(/^\/pay\/status\/([0-9a-f]{32})$/);
    if (rq.method === "GET" && m) {
      const sig = references.get(m[1]);
      return jsonOut(rs, sig ? 200 : 404, sig ? { reference: m[1], status: "confirmed", signature: sig, simulated: true } : { error: "NOT_FOUND" }), true;
    }
  } catch (e) {
    return jsonOut(rs, e.status || 500, { error: e.code || "INTERNAL", message: e.message }), true;
  }
  return false;
}

// ---- fake relayer: verifies the user's signature, applies the instruction to the memory chain, emits the event ----
const u64At = (b, o) => Buffer.from(b).readBigUInt64LE(o);
const discIs = (data, name) => Buffer.from(data.subarray(0, 8)).equals(C.ixDisc(name));
const relayErr = (code, message, status = 400) => Object.assign(new Error(message), { code, status });

function verifyUserSignatures(tx) {
  const keys = tx.message.staticAccountKeys;
  const msg = tx.message.serialize();
  const n = tx.message.header.numRequiredSignatures;
  if (keys[0].toBase58() !== feePayer.toBase58()) throw relayErr("BAD_FEE_PAYER", "fee payer is not the relayer");
  for (let i = 1; i < n; i++) {
    const sig = tx.signatures[i];
    if (!sig || sig.every((b) => b === 0) || !ed25519.verify(sig, msg, keys[i].toBytes())) throw relayErr("BAD_SIGNATURE", `signer ${i} did not sign`, 401);
  }
}

const relayer = {
  status: () => ({ enabled: true, url: "demo (simulated)" }),
  feePayer: async () => feePayer.toBase58(),
  async relay(b64) {
    let tx;
    try { tx = web3.VersionedTransaction.deserialize(Buffer.from(b64, "base64")); } catch { throw relayErr("BAD_TX", "not a transaction"); }
    verifyUserSignatures(tx);
    const keys = tx.message.staticAccountKeys;
    const [ix] = tx.message.compiledInstructions;
    if (!ix || keys[ix.programIdIndex].toBase58() !== PID) throw relayErr("NOT_ALLOWED", "only pasaje instructions");
    const acct = (i) => keys[ix.accountKeyIndexes[i]].toBase58();
    if (discIs(ix.data, "buy_pack")) {
      const buyer = acct(0), fares = u64At(ix.data, 8);
      const pk = C.farePassPda(buyer, KIND.SOLANA).toBase58();
      const old = accounts.get(pk) ? C.decodeAccount("FarePass", accounts.get(pk)) : null;
      const ppf = currentPpf();
      accounts.set(pk, C.encodeAccount("FarePass", { kind: KIND.SOLANA, owner: C.ownerToBytes32(buyer, KIND.SOLANA), fares: (old?.fares ?? 0n) + fares, price_per_fare: ppf, rides_total: old?.rides_total ?? 0n, nonce: old?.nonce ?? 0n, bump: 253 }));
      const signature = fakeSig();
      await notifier.handleLogs({ signature, err: null, logs: logsFor("BuyPack", C.encodeEvent("PackBought", { pass: pk, fares, price_per_fare: ppf })) });
      console.log(`[demo] buy_pack ${fares} -> ${buyer.slice(0, 4)}…`);
      return { signature, simulated: true };
    }
    if (discIs(ix.data, "pay_fare")) {
      const owner = acct(0), unit = acct(2), fares = u64At(ix.data, 8), ref = Buffer.from(ix.data.subarray(16, 32)).toString("hex");
      const pk = C.farePassPda(owner, KIND.SOLANA).toBase58();
      const p = accounts.get(pk) ? C.decodeAccount("FarePass", accounts.get(pk)) : null;
      if (!p || p.fares < fares) throw relayErr("NOT_ENOUGH_FARES", "not enough fares", 409);
      accounts.set(pk, C.encodeAccount("FarePass", { ...p, fares: p.fares - fares, rides_total: p.rides_total + fares }));
      const u = C.decodeAccount("Unit", accounts.get(unit));
      putUnit(u.rides_total + fares);
      const signature = await emitFarePaid({ unit, pass: pk, fares, amount: p.price_per_fare * fares, ref });
      references.set(ref, signature);
      console.log(`[demo] pay_fare ${fares} ${UNIT_NAME} <- ${owner.slice(0, 4)}…`);
      return { signature, simulated: true, reference: ref };
    }
    throw relayErr("NOT_ALLOWED", "instruction not allowlisted");
  },
};

// ---- servers: the real request handlers, with /health marked as simulated ----
const deps = buildDeps({ reader, relayer, operatorKeypair: null, dataDir: null });
const apiInner = makeServer(deps).listeners("request")[0];
const notifierInner = makeNotifierServer({ hub, store, payments, channels: [] }).listeners("request")[0];

function withSimulatedHealth(inner, flag) {
  return (rq, rs) => {
    if (rq.method === "GET" && rq.url === "/health") {
      const write = rs.end.bind(rs);
      rs.end = (body) => { try { const j = JSON.parse(body); Object.assign(j, flag); return write(JSON.stringify(j)); } catch { return write(body); } };
    }
    return inner(rq, rs);
  };
}

const apiHandler = withSimulatedHealth(apiInner, { simulated_chain: true, demo: "in-memory chain, fake relayer; nothing goes to devnet" });
http.createServer(async (rq, rs) => {
  if (rq.method === "OPTIONS") return jsonOut(rs, 204, {});
  if (await offlineRoutes(rq, rs)) return;
  return apiHandler(rq, rs);
}).listen(API_PORT, () =>
  console.log(`[demo] API (SIMULATED chain) http://localhost:${API_PORT}  unit "${UNIT_NAME}" · ${ROUTE}`));

const notifierHandler = withSimulatedHealth(notifierInner, { simulated: true });
http.createServer(async (rq, rs) => {
  if (rq.method === "OPTIONS") { rs.writeHead(204, { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type", "access-control-allow-methods": "GET, POST, OPTIONS" }); return rs.end(); }
  if (rq.method === "POST" && rq.url === "/demo/farepaid") {
    let raw = ""; for await (const c of rq) { raw += c; if (raw.length > 1024) break; }
    let body = {}; try { body = JSON.parse(raw || "{}"); } catch { /* defaults */ }
    const fares = Math.min(10, Math.max(1, Number(body.fares) || 1));
    const unit = body.unit ? C.unitPda(String(body.unit)).toBase58() : unitKey;
    const signature = await emitFarePaid({ unit, pass: kp().publicKey.toBase58(), fares, amount: currentPpf() * BigInt(fares), ref: randomBytes(16).toString("hex") });
    rs.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" });
    return rs.end(JSON.stringify({ ok: true, simulated: true, signature }));
  }
  return notifierHandler(rq, rs);
}).listen(NOTIFIER_PORT, () => console.log(`[demo] notifier (SIMULATED) http://localhost:${NOTIFIER_PORT}`));
