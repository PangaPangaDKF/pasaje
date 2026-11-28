// Relayer durable-nonce hardening (revisiones/agy-offline.md #1 #2 #7 #9 #10): single-flight setup per owner, no orphaned
// funded nonce accounts on partial failure (recorded before funding), fail-closed store, strict parseNonce
// (owner = System, initialized), and a tighter validate.mjs for nonce transactions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { Keypair, NONCE_ACCOUNT_LENGTH, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction, ComputeBudgetProgram } from "@solana/web3.js";
import { createRelayer } from "../src/relayer.mjs";
import { nonceStore, parseNonce, setupNonces } from "../src/nonces.mjs";
import { inspectTransaction } from "../src/validate.mjs";
import { PROGRAM_ID, CONFIG, VAULT, TOKEN_PROGRAM_ID, SYSTEM_PROGRAM_ID, SYSVAR_RECENT_BLOCKHASHES_ID, farePassPda, disc } from "../src/constants.mjs";

const kp = () => Keypair.generate().publicKey;
const m = (pubkey, isSigner, isWritable) => ({ pubkey, isSigner, isWritable });
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const fareRef = (nonce, value) => createHash("sha256").update(`pasaje-offline|${nonce.toBase58()}|${value}`).digest().subarray(0, 16);
const payFare = (owner, { fares = 1, ref = Buffer.alloc(16, 1), extraRef = null } = {}) => new TransactionInstruction({ programId: PROGRAM_ID,
  data: Buffer.concat([disc("pay_fare"), Buffer.from([fares]), ref]), keys: [
    m(owner, true, false), m(CONFIG, false, true), m(farePassPda(0, owner.toBuffer()), false, true), m(kp(), false, true), m(kp(), false, true),
    m(kp(), false, true), m(VAULT, false, true), m(TOKEN_PROGRAM_ID, false, false), ...(extraRef ? [m(extraRef, false, false)] : [])] });
const advance = (nonce, authority, { sysvarWritable = false } = {}) => new TransactionInstruction({ programId: SYSTEM_PROGRAM_ID, data: u32(4),
  keys: [m(nonce, false, true), m(SYSVAR_RECENT_BLOCKHASHES_ID, false, sysvarWritable), m(authority, true, false)] });
function nonceData(authority, value, state = 1) {
  const b = Buffer.alloc(NONCE_ACCOUNT_LENGTH);
  b.writeUInt32LE(1, 0); b.writeUInt32LE(state, 4);
  authority.toBuffer().copy(b, 8);
  new PublicKey(value).toBuffer().copy(b, 40);
  b.writeBigUInt64LE(5000n, 72);
  return b;
}
const sys = (data) => ({ lamports: 1_447_680, owner: SYSTEM_PROGRAM_ID, data });
const wire = (ixs, payer, blockhash, signers) => {
  const tx = new VersionedTransaction(new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message());
  tx.sign(signers);
  return tx.serialize();
};

/** Fake chain whose send materialises the nonce account; `fail(i, nk)` decides per send. */
function setupChain(keypair, { fail = () => null, delayMs = 5 } = {}) {
  const accounts = new Map();
  let sends = 0;
  const chain = {
    accounts, get sends() { return sends; },
    isBlockhashValid: async () => true, simulate: async () => ({ err: null, logs: [] }),
    getBalance: async () => 50_000_000, getAccount: async (pk) => accounts.get(new PublicKey(pk).toBase58()) ?? null,
    rentExempt: async (size) => (size + 128) * 6960, latestBlockhash: async () => kp().toBase58(), nowS: async () => Math.floor(Date.now() / 1000),
    async send(bytes) {
      const i = sends++;
      const tx = VersionedTransaction.deserialize(bytes);
      const created = tx.message.staticAccountKeys.find((k, j) => j > 0 && j < tx.message.header.numRequiredSignatures);
      chain.onSend?.(created.toBase58());
      await new Promise((r) => setTimeout(r, delayMs));
      const f = fail(i);
      if (f === "failed-on-chain") throw Object.assign(new Error("transaction failed on-chain"), { signature: `sig${i}` });
      accounts.set(created.toBase58(), sys(nonceData(keypair.publicKey, kp().toBase58())));
      if (f === "landed-but-timeout") throw new Error("not confirmed after 60 s");
      return `sig${i}`;
    },
  };
  return chain;
}
const tmp = () => path.join(mkdtempSync(path.join(tmpdir(), "psj-nonce-")), "relayer-nonces.json");

test("#10 parseNonce: only an initialized nonce account owned by the System program", () => {
  const a = kp(), v = kp().toBase58();
  assert.equal(parseNonce(sys(nonceData(a, v))).value, v);
  assert.equal(parseNonce({ ...sys(nonceData(a, v)), owner: PROGRAM_ID }), null, "owned by another program");
  assert.equal(parseNonce({ lamports: 1, data: nonceData(a, v) }), null, "owner unknown -> fail closed");
  assert.equal(parseNonce(sys(nonceData(a, v, 0))), null, "uninitialized");
  assert.equal(parseNonce(sys(Buffer.alloc(10))), null);
});

test("#1 concurrent nonceSetup for one owner funds at most K=5 accounts (single flight)", async () => {
  const keypair = Keypair.generate();
  const chain = setupChain(keypair);
  const store = nonceStore();
  const r = createRelayer({ keypair, chain, nonces: store });
  const owner = kp().toBase58();
  const outs = await Promise.all(Array.from({ length: 6 }, () => r.nonceSetup(owner, 5)));
  assert.equal(chain.sends, 5, "never more than 5 funded accounts");
  assert.equal(chain.accounts.size, 5);
  for (const o of outs) assert.equal(o.slots.length, 5);
  assert.equal(store.owners().size, 5);
  assert.equal((await r.nonceSetup(owner, 99)).created, 0, "cap K=5");
});

test("#2 partial failure: every funded nonce account stays recorded (recorded BEFORE funding), nothing orphaned", async () => {
  const keypair = Keypair.generate();
  const file = tmp();
  const chain = setupChain(keypair, { fail: (i) => (i === 1 ? "failed-on-chain" : i === 3 ? "landed-but-timeout" : null) });
  const store = nonceStore(file);
  const known = [];
  chain.onSend = (addr) => known.push(JSON.stringify(JSON.parse(readFileSync(file, "utf8"))).includes(addr));
  const owner = kp().toBase58();
  const out = await setupNonces({ keypair, chain, store, owner, k: 5 });
  assert.ok(known.length === 5 && known.every(Boolean), "each address persisted before its funding tx was sent");
  assert.equal(out.created, 4, "4 accounts exist on chain (one landed despite the timeout)");
  assert.equal(out.slots.length, 4);
  for (const addr of chain.accounts.keys()) assert.equal(store.owners().get(addr), owner, `funded ${addr} is recorded`);
  // a retry fills only the missing slot, keeping k positions stable
  const ks = out.slots.map((s) => [s.k, s.address]);
  const again = await setupNonces({ keypair, chain, store, owner, k: 5 });
  assert.equal(again.slots.length, 5);
  for (const [k, a] of ks) assert.equal(again.slots.find((s) => s.k === k).address, a, "existing k keeps its address");
  // restart: the store reloads the same 5
  assert.equal(nonceStore(file).owners().size, 5);
});

test("#7 corrupt NONCE_STORE: fail CLOSED (refuse to start), file untouched", () => {
  const file = tmp();
  writeFileSync(file, "{oops");
  assert.throws(() => nonceStore(file), /corrupt/i);
  assert.equal(readFileSync(file, "utf8"), "{oops");
  writeFileSync(file, JSON.stringify({ owners: { a: "not-a-list" } }));
  assert.throws(() => nonceStore(file), /corrupt|invalid/i);
});

test("#9 validate: nonce tx must carry the canonical offline pay_fare (fares 1, fare_ref of the nonce, no extras)", () => {
  const relayer = Keypair.generate();
  const rider = Keypair.generate();
  const nonce = kp();
  const value = kp().toBase58();
  const rules = { nonceOwners: new Map([[nonce.toBase58(), rider.publicKey.toBase58()]]) };
  const ok = (pf, adv = advance(nonce, relayer.publicKey)) => wire([adv, pf], relayer.publicKey, value, [rider]);
  const good = inspectTransaction(ok(payFare(rider.publicKey, { ref: fareRef(nonce, value) })), relayer.publicKey, rules);
  assert.equal(good.nonceFlow.nonce, nonce.toBase58());
  const refused = (bytes, why) => assert.throws(() => inspectTransaction(bytes, relayer.publicKey, rules), (e) => e.code === "NONCE" || e.code === "BAD_TX", why);
  refused(ok(payFare(rider.publicKey, { ref: Buffer.alloc(16, 1) })), "fare_ref not derived from the nonce");
  refused(ok(payFare(rider.publicKey, { fares: 2, ref: fareRef(nonce, value) })), "more than one fare");
  refused(ok(payFare(rider.publicKey, { ref: fareRef(nonce, value), extraRef: kp() })), "extra reference account");
  refused(ok(payFare(rider.publicKey, { ref: fareRef(nonce, value) }), advance(nonce, relayer.publicKey, { sysvarWritable: true })), "writable sysvar");
  // compute budget on a nonce tx: exactly 2 instructions, nothing else
  const cb = wire([advance(nonce, relayer.publicKey), payFare(rider.publicKey, { ref: fareRef(nonce, value) }), ComputeBudgetProgram.setComputeUnitLimit({ units: 100_000 })], relayer.publicKey, value, [rider]);
  refused(cb, "extra compute budget ix");
});

test("#9 validate: an account key no instruction references is refused (write-lock griefing)", () => {
  const relayer = Keypair.generate();
  const rider = Keypair.generate();
  const msg = new TransactionMessage({ payerKey: relayer.publicKey, recentBlockhash: kp().toBase58(), instructions: [payFare(rider.publicKey)] }).compileToV0Message();
  // append an unreferenced writable non-signer key by hand
  const extra = kp();
  const keys = [...msg.staticAccountKeys];
  const firstRo = keys.length - msg.header.numReadonlyUnsignedAccounts;
  keys.splice(firstRo, 0, extra);
  const remap = (i) => (i >= firstRo ? i + 1 : i);
  const patched = new msg.constructor({ header: msg.header, staticAccountKeys: keys, recentBlockhash: msg.recentBlockhash,
    compiledInstructions: msg.compiledInstructions.map((ix) => ({ ...ix, programIdIndex: remap(ix.programIdIndex), accountKeyIndexes: ix.accountKeyIndexes.map(remap) })), addressTableLookups: [] });
  const tx = new VersionedTransaction(patched);
  tx.sign([rider]);
  assert.throws(() => inspectTransaction(tx.serialize(), relayer.publicKey, {}), (e) => e.code === "BAD_TX" && /referenced/.test(e.message));
});

test("#10 relay: nonce account not owned by the System program is refused before signing", async () => {
  const keypair = Keypair.generate();
  const rider = Keypair.generate();
  const nonce = kp();
  const value = kp().toBase58();
  const store = nonceStore();
  store.add(rider.publicKey.toBase58(), [nonce.toBase58()]);
  const chain = setupChain(keypair);
  chain.accounts.set(nonce.toBase58(), { lamports: 1, owner: PROGRAM_ID, data: nonceData(keypair.publicKey, value) });
  const r = createRelayer({ keypair, chain, nonces: store, rules: { passRentLamports: 1 } });
  const tx = Buffer.from(wire([advance(nonce, keypair.publicKey), payFare(rider.publicKey, { ref: fareRef(nonce, value) })], keypair.publicKey, value, [rider])).toString("base64");
  await assert.rejects(r.relay(tx, "9.9.9.9"), (e) => e.code === "NONCE");
});
