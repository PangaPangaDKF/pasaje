import test from "node:test";
import assert from "node:assert/strict";
import { web3, KIND, unitPda, farePassPda, ixDisc, ataOf, SECP256K1_PROGRAM_ID } from "../src/program-contract.mjs";
import { createIntentService } from "../src/intents.mjs";
import { cachedReader } from "../src/chain.mjs";
import { personalSign } from "../src/evm.mjs";
import { chain, fakeRelayer, NOW, SOL_OWNER, EVM_OWNER, EVM_PRIV, RELAYER, DRIVER, DRIVER_TOKEN, TREASURY, MINT } from "./fixtures.mjs";

const svc = (opts = {}, relayer = fakeRelayer()) => ({ s: createIntentService({ reader: chain(opts), relayer, nowS: () => NOW }), relayer });
const sol = SOL_OWNER.publicKey.toBase58();
const rejects = (p, code) => assert.rejects(p, (e) => { assert.equal(e.code, code); return true; });

test("GET unit: normalized name, driver, route, active", async () => {
  const { s } = svc();
  const u = await s.unitInfo("UNIDAD   14");
  assert.equal(u.normalized_name, "unidad 14");
  assert.equal(u.driver_token, DRIVER_TOKEN.toBase58());
  assert.equal(u.unit, unitPda("Unidad 14").toBase58());
  assert.equal(u.driver, DRIVER.toBase58());
  assert.equal(u.route, "Petare–Chacao");
  assert.equal(u.active, true);
  await rejects(s.unitInfo("Unidad 99"), "UNIT_NOT_FOUND");
});

test("GET pass: 'te quedan N pasajes', price, rides; missing pass = 0", async () => {
  const { s } = svc();
  const p = await s.passInfo(sol);
  assert.equal(p.mensaje, "te quedan 25 pasajes");
  assert.equal(p.price_per_fare, "5500000");
  assert.equal(p.price_per_fare_usdc, "5,50");
  assert.equal(p.rides_total, "4");
  const withSlots = createIntentService({ reader: chain(), relayer: fakeRelayer(), offline: { slotsLeft: async () => 4 } });
  assert.equal((await withSlots.passInfo(sol)).offline_slots, 4);
  const e = await s.passInfo(EVM_OWNER);
  assert.equal(e.kind, KIND.EVM);
  assert.equal(e.mensaje, "te quedan 3 pasajes");
  const none = await s.passInfo(web3.Keypair.generate().publicKey.toBase58());
  assert.equal(none.exists, false);
  assert.equal(none.mensaje, "te quedan 0 pasajes");
  const one = createIntentService({ reader: chain({ solFares: 1n }), relayer: fakeRelayer() });
  assert.equal((await one.passInfo(sol)).mensaje, "te quedan 1 pasaje");
});

test("pass reads are cached 5 s", async () => {
  let t = 0;
  const base = chain();
  const r = cachedReader(base, { now: () => t });
  const s = createIntentService({ reader: r, relayer: fakeRelayer() });
  await s.passInfo(sol); await s.passInfo(sol);
  assert.equal(base.reads, 1);
  t = 5001; await s.passInfo(sol);
  assert.equal(base.reads, 2);
});

test("intent validation: amounts from client refused, fares range, unit active, fares <= remaining", async () => {
  const { s } = svc({ solFares: 2n });
  await rejects(s.payIntent({ unit: "Unidad 14", owner: sol, fares: 1, amount: 1 }), "CLIENT_AMOUNT_REJECTED");
  await rejects(s.payIntent({ unit: "Unidad 14", owner: sol, fares: 0 }), "BAD_FARES");
  await rejects(s.payIntent({ unit: "Unidad 14", owner: sol, fares: 1.5 }), "BAD_FARES");
  await rejects(s.payIntent({ unit: "Unidad 14", owner: sol, fares: 6 }), "BAD_FARES");
  await rejects(s.payIntent({ unit: "Unidad 14", owner: sol, fares: "1" }), "BAD_FARES");
  await rejects(s.payIntent({ unit: "Unidad 9", owner: sol, fares: 1 }), "UNIT_INACTIVE");
  await rejects(s.payIntent({ unit: "Unidad 77", owner: sol, fares: 1 }), "UNIT_NOT_FOUND");
  await rejects(s.payIntent({ unit: "Unidad 14", owner: sol, fares: 3 }), "NOT_ENOUGH_FARES");
  await rejects(s.payIntent({ unit: "Unidad 14", owner: web3.Keypair.generate().publicKey.toBase58(), fares: 1 }), "NO_PASS");
  await rejects(s.payIntent({ unit: "Unidad 14", owner: "0x12", kind: 1, fares: 1 }), "BAD_OWNER");
  await rejects(s.payIntent({ unit: "Unidad 14", owner: sol, kind: 2, fares: 1 }), "BAD_KIND");
  await rejects(s.payIntent({ unit: "Unidad 14", owner: sol, kind: KIND.EVM, fares: 1 }), "BAD_OWNER");
});

test("Solana intent: unsigned v0 tx, fee payer = relayer, pay_fare with server-computed amount", async () => {
  const { s } = svc();
  const out = await s.payIntent({ unit: "unidad 14", owner: sol, kind: 0, fares: 2 });
  assert.equal(out.amount_units, "11000000");
  assert.equal(out.fares_after, "23");
  assert.equal(out.fee_payer, RELAYER.publicKey.toBase58());
  const tx = web3.VersionedTransaction.deserialize(Buffer.from(out.tx, "base64"));
  assert.equal(tx.message.staticAccountKeys[0].toBase58(), RELAYER.publicKey.toBase58());
  assert.equal(tx.message.header.numRequiredSignatures, 2, "relayer + owner");
  assert.equal(tx.message.staticAccountKeys[1].toBase58(), sol, "owner is the second signer (relayer validate.mjs convention)");
  assert.ok(tx.signatures.every((x) => x.every((b) => b === 0)), "unsigned");
  const ix = tx.message.compiledInstructions[0];
  assert.deepEqual(Buffer.from(ix.data).subarray(0, 8), ixDisc("pay_fare"));
  assert.equal(Buffer.from(ix.data)[8], 2, "fares u8");
  assert.equal(ix.accountKeyIndexes.length, 9, "8 IDL accounts + the Solana Pay reference");
  const keys = tx.message.staticAccountKeys;
  assert.equal(keys[ix.accountKeyIndexes[8]].toBase58(), out.reference, "reference is the last, read-only, non-signer account");
  assert.equal(keys[ix.accountKeyIndexes[4]].toBase58(), DRIVER_TOKEN.toBase58(), "driver payout read from the Unit account");
  assert.equal(keys[ix.accountKeyIndexes[5]].toBase58(), TREASURY.toBase58(), "treasury read from Config");
  const st = await s.payStatus(out.reference);
  assert.equal(st.found, false);
  assert.equal(st.intent.unit, "unidad 14");
  await rejects(s.payStatus("nope"), "BAD_REFERENCE");
});

test("buy intent: launch plan at the on-chain price, relayer fee payer, rent sponsored only for a new pass of a 0-SOL rider", async () => {
  const r = chain({});
  const fresh = web3.Keypair.generate().publicKey.toBase58();
  r.accounts.set(ataOf(fresh, MINT).toBase58(), Buffer.alloc(165));
  const s = createIntentService({ reader: r, relayer: fakeRelayer(), nowS: () => NOW });
  const out = await s.buyIntent({ owner: fresh });
  assert.equal(out.fares, 25);
  assert.equal(out.plan, "lanzamiento");
  assert.equal(out.quote.total_units, String(5_500_000n * 25n));
  assert.ok(out.rent_sponsored_lamports > 0);
  const tx = web3.VersionedTransaction.deserialize(Buffer.from(out.tx, "base64"));
  assert.equal(tx.message.staticAccountKeys[0].toBase58(), RELAYER.publicKey.toBase58());
  assert.equal(tx.message.staticAccountKeys[1].toBase58(), fresh);
  const [t, b] = tx.message.compiledInstructions;
  assert.equal(Buffer.from(t.data).readUInt32LE(0), 2, "System transfer first");
  assert.equal(Buffer.from(t.data).readBigUInt64LE(4), BigInt(out.rent_sponsored_lamports));
  assert.deepEqual(Buffer.from(b.data).subarray(0, 8), ixDisc("buy_pack"));
  // existing pass -> no rent transfer
  r.accounts.set(ataOf(sol, MINT).toBase58(), Buffer.alloc(165));
  const again = await s.buyIntent({ owner: sol, fares: 3 });
  assert.equal(again.rent_sponsored_lamports, 0);
  assert.equal(web3.VersionedTransaction.deserialize(Buffer.from(again.tx, "base64")).message.compiledInstructions.length, 1);
  await rejects(s.buyIntent({ owner: sol, amount: 1 }), "CLIENT_AMOUNT_REJECTED");
  await rejects(s.buyIntent({ owner: sol, plan: "nope" }), "BAD_PLAN");
  await rejects(s.buyIntent({ owner: web3.Keypair.generate().publicKey.toBase58() }), "NO_TOKEN_ACCOUNT");
  await rejects(s.buyIntent({ owner: EVM_OWNER }), "BAD_OWNER");
  const stale = createIntentService({ reader: chain({ rateAge: 4000 }), relayer: fakeRelayer(), nowS: () => NOW });
  await rejects(stale.buyIntent({ owner: sol }), "RATE_STALE");
});

test("relayer disabled -> honest 503, no fake tx", async () => {
  const { s } = svc({}, fakeRelayer({ enabled: false }));
  await assert.rejects(s.payIntent({ unit: "Unidad 14", owner: sol, fares: 1 }), (e) => e.code === "RELAYER_DISABLED" && e.status === 503 && /missing RELAYER_URL/.test(e.message));
});

test("EVM intent -> exact message; /pay/evm builds secp256k1 + pay_fare_evm and hands it to the relayer once", async () => {
  const { s, relayer } = svc();
  const it = await s.payIntent({ unit: "Unidad 14", owner: EVM_OWNER, kind: 1, fares: 1 });
  const pass = farePassPda(EVM_OWNER, KIND.EVM).toBase58(), unit = unitPda("Unidad 14").toBase58();
  assert.equal(it.message, `PASAJE v1|localnet|27kAs8SqqeMek7KoZTas5WpDhFtLHCdD6VaXnNhxdTHn|${pass}|${unit}|1|7|${NOW + 120}`);
  const sig = `0x${personalSign(it.message, EVM_PRIV).toString("hex")}`;
  const out = await s.payEvm({ intent_id: it.intent_id, signature: sig, fares: 9 /* ignored: stored intent wins */ });
  assert.equal(out.ok, true);
  assert.equal(out.fares, 1);
  assert.equal(relayer.sent.length, 1);
  const tx = web3.VersionedTransaction.deserialize(Buffer.from(relayer.sent[0], "base64"));
  assert.equal(tx.message.header.numRequiredSignatures, 1, "only the relayer signs");
  const [ix0, ix1] = tx.message.compiledInstructions;
  assert.equal(tx.message.staticAccountKeys[ix0.programIdIndex].toBase58(), SECP256K1_PROGRAM_ID.toBase58());
  assert.deepEqual(Buffer.from(ix1.data).subarray(0, 8), ixDisc("pay_fare_evm"));
  assert.equal(Buffer.from(ix0.data)[3], 0, "secp ix points at itself (index 0)");
  assert.equal(Buffer.from(ix1.data).readBigUInt64LE(9), 7n, "nonce from chain");
  assert.equal(Buffer.from(ix1.data).readBigInt64LE(17), BigInt(NOW + 120), "expiry");
  assert.equal(tx.message.staticAccountKeys[ix1.accountKeyIndexes[0]].toBase58(), RELAYER.publicKey.toBase58(), "submitter = relayer");
  assert.equal(tx.message.staticAccountKeys[ix1.accountKeyIndexes[9]].toBase58(), it.reference, "reference appended");
  await rejects(s.payEvm({ intent_id: it.intent_id, signature: sig }), "INTENT_NOT_FOUND"); // single use
});

test("EVM: wrong signer, bad signature, expired intent", async () => {
  let now = NOW;
  const s = createIntentService({ reader: chain(), relayer: fakeRelayer(), nowS: () => now });
  const it = await s.payIntent({ unit: "Unidad 14", owner: EVM_OWNER, fares: 1 });
  await rejects(s.payEvm({ intent_id: it.intent_id, signature: "0x1234" }), "BAD_SIGNATURE");
  const other = `0x${personalSign(it.message, Buffer.alloc(32, 9)).toString("hex")}`;
  await rejects(s.payEvm({ intent_id: it.intent_id, signature: other }), "WRONG_SIGNER");
  now = NOW + 121;
  await rejects(s.payEvm({ intent_id: it.intent_id, signature: `0x${personalSign(it.message, EVM_PRIV).toString("hex")}` }), "INTENT_EXPIRED");
});
