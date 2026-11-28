// OFFLINE with an EXTERNAL wallet, against the REAL program (LiteSVM): the owner authorises a delegate with
// set_sms_delegate (relayer = fee payer), then the delegate's offline tx built by api/src/offline-builder.mjs
// ([AdvanceNonce(relayer), sms_pay_fare], durable nonce) passes the relayer policy and the program; replay fails;
// after revoke_sms_delegate the delegate can no longer pay. The program is unchanged: this proves the bytes.
import test from "node:test";
import assert from "node:assert/strict";
import { Keypair, NonceAccount, NONCE_ACCOUNT_LENGTH, SystemProgram, TransactionMessage, VersionedMessage, VersionedTransaction } from "@solana/web3.js";
import { FailedTransactionMetadata } from "litesvm";
import { Env, C, USDC, expectOk } from "./helpers.mjs";
import { buildOfflineFare, signOffline, b58decode } from "../../api/src/offline-builder.mjs";
import { setSmsDelegateIx, revokeSmsDelegateIx, farePassPda, KIND } from "../../api/src/program-contract.mjs";
import { inspectTransaction } from "../../relayer/src/validate.mjs";

const send = (env, bytes) => {
  const r = env.svm.sendTransaction(VersionedTransaction.deserialize(bytes));
  if (r instanceof FailedTransactionMetadata) return { ok: false, logs: r.meta().logs(), err: String(r.err()) };
  return { ok: true, logs: r.logs() };
};
/** relayer-paid tx signed by `signers` (owner flows): returns wire bytes with the relayer signature added last. */
function relayerTx(env, relayer, ixs, signers) {
  env.svm.expireBlockhash();
  const tx = new VersionedTransaction(new TransactionMessage({ payerKey: relayer.publicKey, recentBlockhash: env.svm.latestBlockhash(), instructions: ixs }).compileToV0Message());
  tx.sign(signers);
  return tx;
}
const nonceValue = (env, nonce) => NonceAccount.fromAccountData(Buffer.from(env.svm.getAccount(nonce).data)).nonce;

test("delegate offline fare on the real program: authorise -> nonce -> [advance, sms_pay_fare] by the delegate -> fares -1; replay and revoked delegate fail", async () => {
  const env = await new Env().setup();
  const u = await env.driverUnit();
  const owner = env.user(50n * USDC); // the Phantom stand-in (only signs ONLINE)
  expectOk(await env.buy(owner, C.KIND_SOLANA, owner.kp.publicKey, 20));
  const relayer = env.wallet(5);
  const delegate = Keypair.generate(); // key kept in the browser; holds no SOL
  const o = owner.kp.publicKey.toBase58();
  const passPk = C.farePassPda(C.KIND_SOLANA, owner.kp.publicKey);
  assert.equal(farePassPda(o, KIND.SOLANA).toBase58(), passPk.toBase58());

  // ONLINE, once: set_sms_delegate(delegate, 4) — owner signs, relayer pays; the relayer policy sponsors it
  const auth = relayerTx(env, relayer, [setSmsDelegateIx({ owner: o, delegate: delegate.publicKey.toBase58(), maxFaresPerDay: 4 })], [owner.kp]);
  assert.deepEqual(inspectTransaction(auth.serialize(), relayer.publicKey, {}).flows, ["set_sms_delegate"]);
  auth.sign([relayer]);
  expectOk(send(env, auth.serialize()));
  assert.equal(env.pass(passPk).smsDelegate.toBase58(), delegate.publicKey.toBase58());
  assert.equal(env.pass(passPk).smsMaxPerDay, 4);

  // durable nonce slot, authority = relayer (what relayer/src/nonces.mjs creates)
  const nonceKp = Keypair.generate();
  const rent = Number(env.svm.minimumBalanceForRentExemption(BigInt(NONCE_ACCOUNT_LENGTH)));
  env.svm.expireBlockhash();
  const mk = new VersionedTransaction(new TransactionMessage({ payerKey: relayer.publicKey, recentBlockhash: env.svm.latestBlockhash(),
    instructions: SystemProgram.createNonceAccount({ fromPubkey: relayer.publicKey, noncePubkey: nonceKp.publicKey, authorizedPubkey: relayer.publicKey, lamports: rent }).instructions }).compileToV0Message());
  mk.sign([relayer, nonceKp]);
  expectOk(send(env, mk.serialize()));
  const nonce = nonceKp.publicKey.toBase58();

  // OFFLINE: the delegate signs the builder's exact bytes; the relayer checks its policy, co-signs, submits
  const build = (value, d = delegate) => buildOfflineFare({ relayer: relayer.publicKey.toBase58(), rider: o, nonceAccount: nonce, nonceValue: value,
    unitName: u.name, driverToken: u.ta.toBase58(), treasury: env.treasury.toBase58(), mode: "delegate", delegate: d.publicKey.toBase58() });
  const v0 = nonceValue(env, nonceKp.publicKey);
  const fare = build(v0);
  const wire = new VersionedTransaction(VersionedMessage.deserialize(fare.bytes)); // [relayer (empty), delegate]
  wire.signatures[1] = b58decode(signOffline(fare.bytes, delegate.secretKey));
  const rules = { nonceOwners: new Map([[nonce, o]]) };
  const info = inspectTransaction(wire.serialize(), relayer.publicKey, rules);
  assert.equal(info.nonceFlow.mode, "delegate");
  env.warp(60); // durable nonce: no blockhash expiry
  env.svm.expireBlockhash();
  wire.sign([relayer]);
  const r = send(env, wire.serialize());
  expectOk(r);
  assert.equal(env.pass(passPk).faresRemaining.toString(), "19");
  assert.equal(env.pass(passPk).smsUsedToday, 1);
  assert.notEqual(nonceValue(env, nonceKp.publicKey), v0, "nonce advanced");
  // replay of the same co-signed bytes: the nonce moved, the tx is dead
  assert.equal(send(env, wire.serialize()).ok, false);
  assert.equal(env.pass(passPk).faresRemaining.toString(), "19");

  // "Quitar": owner revokes; a fresh delegate fare on the new nonce value is refused by the program
  const rv = relayerTx(env, relayer, [revokeSmsDelegateIx({ signer: o, pass: passPk.toBase58() })], [owner.kp]);
  assert.deepEqual(inspectTransaction(rv.serialize(), relayer.publicKey, {}).flows, ["revoke_sms_delegate"]);
  rv.sign([relayer]);
  expectOk(send(env, rv.serialize()));
  const v1 = nonceValue(env, nonceKp.publicKey);
  const f2 = build(v1);
  const w2 = new VersionedTransaction(VersionedMessage.deserialize(f2.bytes));
  w2.signatures[1] = b58decode(signOffline(f2.bytes, delegate.secretKey));
  w2.sign([relayer]);
  const r2 = send(env, w2.serialize());
  assert.equal(r2.ok, false);
  assert.match(r2.logs.join("\n"), /NotSmsDelegate/);
  assert.equal(env.pass(passPk).faresRemaining.toString(), "19");
});
