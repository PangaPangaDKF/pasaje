// relayer.mjs with a fake chain: nonce-value check for offline fares, rent sponsor guards, failure ban, circuit breaker,
// offline slot setup (authority = relayer).
import { test } from "node:test";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { Keypair, NONCE_ACCOUNT_LENGTH, NonceAccount, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { createRelayer } from "../src/relayer.mjs";
import { nonceStore, parseNonce } from "../src/nonces.mjs";
import { PROGRAM_ID, CONFIG, VAULT, TOKEN_PROGRAM_ID, SYSTEM_PROGRAM_ID, SYSVAR_RECENT_BLOCKHASHES_ID, farePassPda, disc } from "../src/constants.mjs";

const kp = () => Keypair.generate().publicKey;
const m = (pubkey, isSigner, isWritable) => ({ pubkey, isSigner, isWritable });
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const offRef = (nonce, value) => createHash("sha256").update(`pasaje-offline|${nonce.toBase58()}|${value}`).digest().subarray(0, 16);
const payFare = (owner, ref = Buffer.alloc(16, 1)) => new TransactionInstruction({ programId: PROGRAM_ID, data: Buffer.concat([disc("pay_fare"), Buffer.from([1]), ref]), keys: [
  m(owner, true, false), m(CONFIG, false, true), m(farePassPda(0, owner.toBuffer()), false, true), m(kp(), false, true), m(kp(), false, true),
  m(kp(), false, true), m(VAULT, false, true), m(TOKEN_PROGRAM_ID, false, false)] });
const advance = (nonce, authority) => new TransactionInstruction({ programId: SYSTEM_PROGRAM_ID, data: u32(4),
  keys: [m(nonce, false, true), m(SYSVAR_RECENT_BLOCKHASHES_ID, false, false), m(authority, true, false)] });

/** Nonce account bytes (version 1, initialized, authority, nonce value, fee calculator). */
function nonceData(authority, value) {
  const b = Buffer.alloc(NONCE_ACCOUNT_LENGTH);
  b.writeUInt32LE(1, 0); b.writeUInt32LE(1, 4);
  authority.toBuffer().copy(b, 8);
  new PublicKey(value).toBuffer().copy(b, 40);
  b.writeBigUInt64LE(5000n, 72);
  return b;
}

function fakeChain({ balance = 50_000_000, simErr = null } = {}) {
  const accounts = new Map();
  const sent = [];
  return {
    accounts, sent,
    isBlockhashValid: async () => true,
    simulate: async () => ({ err: simErr, logs: [] }),
    send: async (bytes) => { sent.push(bytes); return `sig${sent.length}`; },
    getBalance: async (pk) => accounts.get(new PublicKey(pk).toBase58())?.lamports ?? balance,
    getAccount: async (pk) => accounts.get(new PublicKey(pk).toBase58()) ?? null,
    rentExempt: async (size) => (size + 128) * 6960,
    latestBlockhash: async () => kp().toBase58(),
    nowS: async () => Math.floor(Date.now() / 1000),
  };
}
const build = (ixs, payer, blockhash, signers) => {
  const tx = new VersionedTransaction(new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message());
  tx.sign(signers);
  return Buffer.from(tx.serialize()).toString("base64");
};

test("offline fare: relayed only while the nonce account holds exactly the signed nonce value", async () => {
  const keypair = Keypair.generate();
  const rider = Keypair.generate();
  const nonce = kp();
  const store = nonceStore();
  store.add(rider.publicKey.toBase58(), [nonce.toBase58()]);
  const chain = fakeChain();
  const value = kp().toBase58();
  chain.accounts.set(nonce.toBase58(), { lamports: 1_447_680, owner: SYSTEM_PROGRAM_ID, data: nonceData(keypair.publicKey, value) });
  assert.equal(parseNonce(chain.accounts.get(nonce.toBase58())).value, value);
  const r = createRelayer({ keypair, chain, nonces: store, rules: { passRentLamports: 1 } });
  const out = await r.relay(build([advance(nonce, keypair.publicKey), payFare(rider.publicKey, offRef(nonce, value))], keypair.publicKey, value, [rider]), "1.1.1.1");
  assert.equal(out.signature, "sig1");
  // the nonce advanced on-chain -> the same signed bytes are refused (no retry of a consumed slot)
  chain.accounts.set(nonce.toBase58(), { lamports: 1_447_680, owner: SYSTEM_PROGRAM_ID, data: nonceData(keypair.publicKey, kp().toBase58()) });
  await assert.rejects(r.relay(build([advance(nonce, keypair.publicKey), payFare(rider.publicKey, offRef(nonce, value))], keypair.publicKey, value, [rider]), "1.1.1.1"), (e) => e.code === "NONCE_USED");
  // authority moved away from the relayer -> refused
  chain.accounts.set(nonce.toBase58(), { lamports: 1_447_680, owner: SYSTEM_PROGRAM_ID, data: nonceData(kp(), value) });
  await assert.rejects(r.relay(build([advance(nonce, keypair.publicKey), payFare(rider.publicKey, offRef(nonce, value))], keypair.publicKey, value, [rider]), "1.1.1.1"), (e) => e.code === "NONCE");
});

test("failed simulations ban the user after 5; circuit breaker trips on a balance drop", async () => {
  const keypair = Keypair.generate();
  const rider = Keypair.generate();
  const chain = fakeChain({ simErr: { InstructionError: [0, "x"] } });
  const r = createRelayer({ keypair, chain, rules: { passRentLamports: 1 }, limits: { perUserPerMin: 100 } });
  for (let i = 0; i < 5; i++) await assert.rejects(r.relay(build([payFare(rider.publicKey)], keypair.publicKey, kp().toBase58(), [rider]), "2.2.2.2"), (e) => e.code === "SIMULATION_FAILED");
  await assert.rejects(r.relay(build([payFare(rider.publicKey)], keypair.publicKey, kp().toBase58(), [rider]), "3.3.3.3"), (e) => e.code === "TEMP_BANNED");
  let bal = 100_000_000;
  const c2 = { ...fakeChain(), getBalance: async () => bal };
  const r2 = createRelayer({ keypair, chain: c2, rules: { passRentLamports: 1 } });
  await assert.rejects(r2.relay(build([payFare(Keypair.generate().publicKey)], keypair.publicKey, kp().toBase58(), []), "4.4.4.4"), (e) => e.code === "MISSING_SIGNATURE");
  const u = Keypair.generate();
  await r2.relay(build([payFare(u.publicKey)], keypair.publicKey, kp().toBase58(), [u]), "4.4.4.4");
  bal = 10_000_000; // dropped 0.09 SOL below the peak without our accounting
  const u2 = Keypair.generate();
  await assert.rejects(r2.relay(build([payFare(u2.publicKey)], keypair.publicKey, kp().toBase58(), [u2]), "4.4.4.4"), (e) => e.code === "CIRCUIT_OPEN");
});

test("offline setup creates up to 5 relayer-authority nonce slots once per rider", async () => {
  const keypair = Keypair.generate();
  const chain = fakeChain();
  const store = nonceStore();
  // fake send: materialise the nonce account the tx creates
  chain.send = async (bytes) => {
    const tx = VersionedTransaction.deserialize(bytes);
    const keys = tx.message.staticAccountKeys;
    const created = keys.find((k, i) => i > 0 && i < tx.message.header.numRequiredSignatures);
    chain.accounts.set(created.toBase58(), { lamports: 1, owner: SYSTEM_PROGRAM_ID, data: nonceData(keypair.publicKey, kp().toBase58()) });
    return "sig";
  };
  const r = createRelayer({ keypair, chain, nonces: store });
  const owner = Keypair.generate().publicKey.toBase58();
  const out = await r.nonceSetup(owner, 5);
  assert.equal(out.created, 5);
  assert.equal(out.slots.length, 5);
  assert.deepEqual(out.slots.map((s) => s.k), [0, 1, 2, 3, 4]);
  assert.equal(store.owners().get(out.slots[0].address), owner);
  const again = await r.nonceSetup(owner, 5);
  assert.equal(again.created, 0, "idempotent");
  assert.equal((await r.nonceSlots(owner)).length, 5);
  assert.equal(NonceAccount.fromAccountData(chain.accounts.get(out.slots[0].address).data).authorizedPubkey.toBase58(), keypair.publicKey.toBase58());
});
