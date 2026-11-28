// EVM-owned passes (Coco): pay_fare_evm + set_sms_delegate_evm verified by the Secp256k1
// precompile through the instructions sysvar. Real personal_sign signatures (@noble/curves).
import test from "node:test";
import assert from "node:assert/strict";
import { TransactionInstruction, ComputeBudgetProgram, SYSVAR_INSTRUCTIONS_PUBKEY, PublicKey } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { Env, B, C, BN, USDC, program, events, evmWallet, expectOk, expectFail } from "./helpers.mjs";

const PRICE = 880_000n;

async function evmSetup({ fares = 10 } = {}) {
  const env = await new Env().setup();
  const u = await env.driverUnit();
  const evm = evmWallet();
  const payer = env.user(100n * USDC);
  expectOk(await env.buy(payer, C.KIND_EVM, evm.address, fares));
  const relayer = env.wallet();
  const pass = C.farePassPda(C.KIND_EVM, evm.address);
  const expiry = env.now() + 300n;
  return { env, u, evm, relayer, pass, expiry };
}

test("evm: key derivation matches Ethereum (privkey 1 -> 0x7E5F...5Bdf) and personal_sign prefix", () => {
  const priv = new Uint8Array(32); priv[31] = 1;
  assert.equal(evmWallet(priv).address, "0x7e5f4552091a69125d5dfcb7b8c2659029395bdf");
  assert.equal(C.personalSignBytes("abc").toString("latin1"), "\x19Ethereum Signed Message:\n3abc");
  const msg = C.evmFarePayload({ cluster: "localnet", pass: C.VAULT, unit: C.CONFIG, fares: 1, nonce: 0, expiry: 5 });
  assert.equal(msg, `PASAJE v1|localnet|${C.PROGRAM_ID.toBase58()}|${C.VAULT.toBase58()}|${C.CONFIG.toBase58()}|1|0|5`);
});

test("evm: pay_fare_evm happy path (relayer pays the fee, nonce consumed, FarePaid)", async () => {
  const { env, u, evm, relayer, pass, expiry } = await evmSetup();
  const { ixs } = await env.payEvm(relayer, evm, u, { fares: 2, nonce: 0, expiry });
  const r = env.send(ixs, [relayer]);
  expectOk(r);
  const p = env.pass(pass);
  assert.equal(p.faresRemaining.toString(), "8");
  assert.equal(p.nonce.toString(), "1");
  const value = 2n * PRICE, fee = value / 100n;
  assert.equal(env.bal(u.ta), value - fee);
  assert.equal(env.bal(env.treasury), fee);
  const e = events(r.logs).find((x) => x.name === "farePaid");
  assert.equal(e.data.pass.toBase58(), pass.toBase58());
  assert.equal(e.data.fares, 2);
  // second payment with the next nonce
  const second = await env.payEvm(relayer, evm, u, { fares: 1, nonce: 1, expiry });
  expectOk(env.send(second.ixs, [relayer]));
  assert.equal(env.pass(pass).nonce.toString(), "2");
  console.log(`    pay_fare_evm compute units: ${r.cu}`);
});

test("evm attack: signature by another EVM key -> WrongEvmSigner; forged address -> precompile rejects", async () => {
  const { env, u, evm, relayer, pass, expiry } = await evmSetup();
  const other = evmWallet();
  const { ixs } = await env.payEvm(relayer, evm, u, { fares: 1, nonce: 0, expiry, signer: other });
  expectFail(env.send(ixs, [relayer]), "WrongEvmSigner");
  // the other key's signature presented with the pass owner's address: the precompile fails
  const msg = C.evmFareMessage({ cluster: env.cluster, pass, unit: C.unitPda(u.name), fares: 1, nonce: 0, expiry });
  ixs[0] = C.secp256k1Ix({ ethAddress: evm.address, signature: other.signRaw(msg), message: msg, ixIndex: 0 });
  const r = env.send(ixs, [relayer]);
  expectFail(r, "index: 0"); // fails in the precompile instruction itself
  assert.equal(env.pass(pass).faresRemaining.toString(), "10");
  assert.equal(env.bal(u.ta), 0n);
});

test("evm attack: tampered unit / fares / nonce / expiry -> EvmMessageMismatch", async () => {
  const { env, u, evm, relayer, pass, expiry } = await evmSetup();
  const u2 = await env.driverUnit("Unidad 99");
  // signed for unit 99, submitted for unit 14
  let t = await env.payEvm(relayer, evm, u, { fares: 1, nonce: 0, expiry, signed: { unitName: u2.name } });
  expectFail(env.send(t.ixs, [relayer]), "EvmMessageMismatch");
  t = await env.payEvm(relayer, evm, u, { fares: 3, nonce: 0, expiry, signed: { fares: 1 } });
  expectFail(env.send(t.ixs, [relayer]), "EvmMessageMismatch");
  t = await env.payEvm(relayer, evm, u, { fares: 1, nonce: 0, expiry, signed: { nonce: 7 } });
  expectFail(env.send(t.ixs, [relayer]), "EvmMessageMismatch");
  t = await env.payEvm(relayer, evm, u, { fares: 1, nonce: 0, expiry: expiry + 1000n, signed: { expiry } });
  expectFail(env.send(t.ixs, [relayer]), "EvmMessageMismatch");
  // message without the Ethereum prefix (raw payload signed) -> mismatch
  const raw = Buffer.from(C.evmFarePayload({ cluster: env.cluster, pass, unit: C.unitPda(u.name), fares: 1, nonce: 0, expiry }));
  const ixs = (await env.payEvm(relayer, evm, u, { fares: 1, nonce: 0, expiry })).ixs;
  ixs[0] = C.secp256k1Ix({ ethAddress: evm.address, signature: evm.signRaw(raw), message: raw, ixIndex: 0 });
  expectFail(env.send(ixs, [relayer]), "EvmMessageMismatch");
  assert.equal(env.pass(pass).nonce.toString(), "0");
});

test("evm attack: replayed nonce, future nonce, expired signature", async () => {
  const { env, u, evm, relayer, pass, expiry } = await evmSetup();
  const { ixs } = await env.payEvm(relayer, evm, u, { fares: 1, nonce: 0, expiry });
  expectOk(env.send(ixs, [relayer]));
  expectFail(env.send(ixs, [relayer]), "BadNonce"); // exact same signed instructions again
  const fut = await env.payEvm(relayer, evm, u, { fares: 1, nonce: 5, expiry });
  expectFail(env.send(fut.ixs, [relayer]), "BadNonce");
  const late = await env.payEvm(relayer, evm, u, { fares: 1, nonce: 1, expiry });
  env.warp(301);
  expectFail(env.send(late.ixs, [relayer]), "SignatureExpired");
  assert.equal(env.pass(pass).faresRemaining.toString(), "9");
});

test("evm attack: precompile missing / not right before / two signatures / offsets into another ix", async () => {
  const { env, u, evm, relayer, pass, expiry } = await evmSetup();
  const { ixs, msg, signature } = await env.payEvm(relayer, evm, u, { fares: 1, nonce: 0, expiry });
  // missing
  expectFail(env.send([ixs[1]], [relayer]), "MissingSecp256k1Ix");
  // a valid precompile but with another instruction in between
  const cb = ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1 });
  expectFail(env.send([ixs[0], cb, ixs[1]], [relayer], { cu: 0 }), "MissingSecp256k1Ix");
  // two (valid) signatures in one precompile instruction
  const other = evmWallet();
  const two = twoSigIx([{ w: evm, msg }, { w: other, msg }], 0);
  expectFail(env.send([two, ixs[1]], [relayer]), "BadSecp256k1Ix");
  // ix1's offsets point into ix0 (a valid precompile at index 0): precompile passes, program refuses
  const ix0 = C.secp256k1Ix({ ethAddress: evm.address, signature, message: msg, ixIndex: 0 });
  const ix1 = C.secp256k1Ix({ ethAddress: evm.address, signature, message: msg, ixIndex: 0 }); // indexes = 0, it sits at 1
  expectFail(env.send([ix0, ix1, ixs[1]], [relayer]), "BadSecp256k1Ix");
  // the honest layout at index 1 works (indexes = 1)
  const ix1ok = C.secp256k1Ix({ ethAddress: evm.address, signature, message: msg, ixIndex: 1 });
  expectOk(env.send([cb, ix1ok, ixs[1]], [relayer], { cu: 0 }));
  assert.equal(env.pass(pass).nonce.toString(), "1");
});

test("evm attack: kind-0 pass cannot use pay_fare_evm; kind-1 pass cannot use pay_fare", async () => {
  const { env, u, evm, relayer, pass } = await evmSetup();
  const rider = env.user(10n * USDC);
  expectOk(await env.buy(rider, C.KIND_SOLANA, rider.kp.publicKey, 2));
  const sol = C.farePassPda(C.KIND_SOLANA, rider.kp.publicKey);
  const expiry = env.now() + 100n;
  const msg = C.evmFareMessage({ cluster: env.cluster, pass: sol, unit: C.unitPda(u.name), fares: 1, nonce: 0, expiry });
  const pay = await program.methods.payFareEvm(1, new BN(0), new BN(expiry.toString())).accountsStrict({
    submitter: relayer.publicKey, config: C.CONFIG, pass: sol, unit: C.unitPda(u.name), driverToken: u.ta,
    treasury: env.treasury, vault: C.VAULT, instructions: SYSVAR_INSTRUCTIONS_PUBKEY, tokenProgram: TOKEN_PROGRAM_ID,
  }).instruction();
  expectFail(env.send([C.secp256k1Ix({ ethAddress: evm.address, signature: evm.signRaw(msg), message: msg, ixIndex: 0 }), pay], [relayer]), "WrongPassKind");
  // pay_fare with the EVM pass: its PDA is not ["farepass", signer]
  const ix = await program.methods.payFare(1, Array(16).fill(0)).accountsStrict({
    owner: relayer.publicKey, pass, config: C.CONFIG, unit: C.unitPda(u.name), driverToken: u.ta,
    treasury: env.treasury, vault: C.VAULT, tokenProgram: TOKEN_PROGRAM_ID,
  }).instruction();
  expectFail(env.send([ix], [relayer]), "ConstraintSeeds");
});

test("evm: set_sms_delegate_evm (signed action), replay refused, revoke with zero key", async () => {
  const { env, u, evm, relayer, pass, expiry } = await evmSetup();
  const backend = env.wallet();
  const sign = (o) => evm.signRaw(C.evmSmsMessage({ pass, ...o }));
  const args = { cluster: env.cluster, delegate: backend.publicKey, maxFaresPerDay: 3, nonce: 0, expiry };
  const ixs = await B.setSmsDelegateEvmIxs(relayer.publicKey, evm.address, { ...args, signature: sign(args) });
  const r = env.send(ixs, [relayer]);
  expectOk(r);
  assert.equal(events(r.logs)[0].name, "smsDelegateSet");
  assert.equal(env.pass(pass).smsDelegate.toBase58(), backend.publicKey.toBase58());
  expectFail(env.send(ixs, [relayer]), "BadNonce");
  // tampered cap (signed 3, submitted 20)
  // (a) precompile carries the submitted bytes -> the signature does not verify (precompile error)
  const signed1 = { ...args, nonce: 1 };
  const tam = await B.setSmsDelegateEvmIxs(relayer.publicKey, evm.address, { ...signed1, maxFaresPerDay: 20, signature: sign(signed1) });
  expectFail(env.send(tam, [relayer]));
  // (b) precompile carries the bytes really signed (cap 3) while the ix asks for 20 -> program refuses
  const signedMsg = C.evmSmsMessage({ pass, ...signed1 });
  tam[0] = C.secp256k1Ix({ ethAddress: evm.address, signature: sign(signed1), message: signedMsg, ixIndex: 0 });
  expectFail(env.send(tam, [relayer]), "EvmMessageMismatch");
  // (c) a fare-payment signature cannot be reused as an SMS action (different payload)
  const fareMsg = C.evmFareMessage({ cluster: env.cluster, pass, unit: C.unitPda(u.name), fares: 1, nonce: 1, expiry });
  tam[0] = C.secp256k1Ix({ ethAddress: evm.address, signature: evm.signRaw(fareMsg), message: fareMsg, ixIndex: 0 });
  expectFail(env.send(tam, [relayer]), "EvmMessageMismatch");
  assert.equal(env.pass(pass).smsMaxPerDay, 3);
  // delegate pays by SMS
  expectOk(await env.run(B.smsPayFare(backend.publicKey, pass, u.name, u.ta, env.treasury, 2, "sms-1"), [backend]));
  // revoke: zero key + max 0
  const zero = new PublicKey(new Uint8Array(32));
  const rv = { cluster: env.cluster, delegate: zero, maxFaresPerDay: 0, nonce: 1, expiry };
  expectOk(env.send(await B.setSmsDelegateEvmIxs(relayer.publicKey, evm.address, { ...rv, signature: sign(rv) }), [relayer]));
  expectFail(await env.run(B.smsPayFare(backend.publicKey, pass, u.name, u.ta, env.treasury, 1, "sms-2"), [backend]), "NotSmsDelegate");
});

/** Secp256k1 precompile instruction carrying N signatures (all data inline). */
function twoSigIx(items, ixIndex) {
  const n = items.length;
  const head = 1 + 11 * n;
  const blobs = items.map(({ w, msg }) => ({ eth: Buffer.from(w.address.slice(2), "hex"), sig: w.signRaw(msg), msg }));
  const size = head + blobs.reduce((a, b) => a + 20 + 65 + b.msg.length, 0);
  const d = Buffer.alloc(size);
  d[0] = n;
  let off = head;
  blobs.forEach((b, i) => {
    const o = 1 + 11 * i;
    const ethOff = off, sigOff = off + 20, msgOff = off + 85;
    d.writeUInt16LE(sigOff, o); d[o + 2] = ixIndex;
    d.writeUInt16LE(ethOff, o + 3); d[o + 5] = ixIndex;
    d.writeUInt16LE(msgOff, o + 6); d.writeUInt16LE(b.msg.length, o + 8); d[o + 10] = ixIndex;
    b.eth.copy(d, ethOff);
    b.sig.copy(d, sigOff, 0, 64); d[sigOff + 64] = b.sig[64] - 27;
    b.msg.copy(d, msgOff);
    off = msgOff + b.msg.length;
  });
  return new TransactionInstruction({ programId: C.SECP256K1_PROGRAM_ID, keys: [], data: d });
}
