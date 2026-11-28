// OFFLINE with an EXTERNAL wallet (owner 2026-11-28): the pass owner (Phantom) authorises a device key as SMS delegate
// once online; offline, that delegate signs [AdvanceNonce, sms_pay_fare]. The relayer must accept exactly that shape
// (or the classic [AdvanceNonce, pay_fare] signed by the owner), with the delegate as the only non-relayer signer and
// the pass of the nonce's registered owner; anything else is refused before signing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Keypair, TransactionInstruction, TransactionMessage, VersionedTransaction, ComputeBudgetProgram } from "@solana/web3.js";
import { inspectTransaction } from "../src/validate.mjs";
import { PROGRAM_ID, CONFIG, VAULT, TOKEN_PROGRAM_ID, SYSTEM_PROGRAM_ID, SYSVAR_RECENT_BLOCKHASHES_ID, farePassPda, disc } from "../src/constants.mjs";

const kp = () => Keypair.generate().publicKey;
const m = (pubkey, isSigner, isWritable) => ({ pubkey, isSigner, isWritable });
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const fareRef = (nonce, value) => createHash("sha256").update(`pasaje-offline|${nonce.toBase58()}|${value}`).digest().subarray(0, 16);
const UNIT = kp(), DRIVER = kp(), TREASURY = kp();
/** sms_pay_fare(fares, fare_ref): delegate, config, pass, unit, driver_token, treasury, vault, token_program (lib.rs SmsPayFare). */
const smsPay = (delegate, passOwner, { fares = 1, ref, name = "sms_pay_fare", extra = null, signer = true } = {}) => new TransactionInstruction({
  programId: PROGRAM_ID, data: Buffer.concat([disc(name), Buffer.from([fares]), ref]), keys: [
    m(delegate, signer, false), m(CONFIG, false, true), m(farePassPda(0, passOwner.toBuffer()), false, true), m(UNIT, false, true),
    m(DRIVER, false, true), m(TREASURY, false, true), m(VAULT, false, true), m(TOKEN_PROGRAM_ID, false, false), ...(extra ? [m(extra, false, false)] : [])] });
const advance = (nonce, authority) => new TransactionInstruction({ programId: SYSTEM_PROGRAM_ID, data: u32(4),
  keys: [m(nonce, false, true), m(SYSVAR_RECENT_BLOCKHASHES_ID, false, false), m(authority, true, false)] });
const wire = (ixs, payer, blockhash, signers) => {
  const tx = new VersionedTransaction(new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message());
  tx.sign(signers);
  return tx.serialize();
};

function rig() {
  const relayer = Keypair.generate(), owner = Keypair.generate(), delegate = Keypair.generate();
  const nonce = kp(), value = kp().toBase58();
  const rules = { nonceOwners: new Map([[nonce.toBase58(), owner.publicKey.toBase58()]]) };
  return { relayer, owner, delegate, nonce, value, rules, ref: fareRef(nonce, value) };
}

test("delegate offline fare: [AdvanceNonce, sms_pay_fare] signed ONLY by the delegate of the nonce owner's pass is accepted", () => {
  const { relayer, owner, delegate, nonce, value, rules, ref } = rig();
  const bytes = wire([advance(nonce, relayer.publicKey), smsPay(delegate.publicKey, owner.publicKey, { ref })], relayer.publicKey, value, [delegate]);
  const info = inspectTransaction(bytes, relayer.publicKey, rules);
  assert.deepEqual(info.flows, ["sms_pay_fare"]);
  assert.equal(info.nonceFlow.nonce, nonce.toBase58());
  assert.equal(info.nonceFlow.owner, owner.publicKey.toBase58());
  assert.equal(info.nonceFlow.mode, "delegate");
  assert.equal(info.nonceFlow.signer, delegate.publicKey.toBase58());
  assert.deepEqual(info.users, [delegate.publicKey.toBase58()]);
});

test("owner offline fare still accepted and reported as mode 'owner'", () => {
  const { relayer, owner, nonce, value, rules, ref } = rig();
  const pay = new TransactionInstruction({ programId: PROGRAM_ID, data: Buffer.concat([disc("pay_fare"), Buffer.from([1]), ref]), keys: [
    m(owner.publicKey, true, false), m(CONFIG, false, true), m(farePassPda(0, owner.publicKey.toBuffer()), false, true), m(UNIT, false, true),
    m(DRIVER, false, true), m(TREASURY, false, true), m(VAULT, false, true), m(TOKEN_PROGRAM_ID, false, false)] });
  const info = inspectTransaction(wire([advance(nonce, relayer.publicKey), pay], relayer.publicKey, value, [owner]), relayer.publicKey, rules);
  assert.equal(info.nonceFlow.mode, "owner");
});

test("delegate offline fare refusals: other pass, extra ix, extra signer, wrong fare_ref/fares, other program, wrong signer", () => {
  const { relayer, owner, delegate, nonce, value, rules, ref } = rig();
  const R = relayer.publicKey;
  const refused = (bytes, why) => assert.throws(() => inspectTransaction(bytes, R, rules), (e) => ["NONCE", "BAD_TX", "BAD_INSTRUCTION", "FOREIGN_PROGRAM", "TOO_MANY_SIGNERS", "TOO_MANY_FLOWS", "NOT_SPONSORED"].includes(e.code), why);
  // the pass is not the nonce owner's (someone else's delegate trying to spend this owner's nonce slot, or vice versa)
  const stranger = Keypair.generate();
  refused(wire([advance(nonce, R), smsPay(delegate.publicKey, stranger.publicKey, { ref })], R, value, [delegate]), "pass of another owner");
  // extra instruction (compute budget) after the fare
  refused(wire([advance(nonce, R), smsPay(delegate.publicKey, owner.publicKey, { ref }), ComputeBudgetProgram.setComputeUnitLimit({ units: 100_000 })], R, value, [delegate]), "extra ix");
  // a second sponsored instruction
  refused(wire([advance(nonce, R), smsPay(delegate.publicKey, owner.publicKey, { ref }), smsPay(delegate.publicKey, owner.publicKey, { ref: Buffer.alloc(16, 9) })], R, value, [delegate]), "two fares");
  // a second non-relayer signer (owner co-signs too): the delegate must be the ONLY one
  const twoSigners = smsPay(delegate.publicKey, owner.publicKey, { ref });
  twoSigners.keys.push(m(owner.publicKey, true, false));
  refused(wire([advance(nonce, R), twoSigners], R, value, [delegate, owner]), "extra signer");
  // canonical fare: 1 fare, fare_ref of the nonce, no reference account
  refused(wire([advance(nonce, R), smsPay(delegate.publicKey, owner.publicKey, { ref: Buffer.alloc(16, 1) })], R, value, [delegate]), "fare_ref not of this nonce");
  refused(wire([advance(nonce, R), smsPay(delegate.publicKey, owner.publicKey, { ref, fares: 2 })], R, value, [delegate]), "2 fares");
  refused(wire([advance(nonce, R), smsPay(delegate.publicKey, owner.publicKey, { ref, extra: kp() })], R, value, [delegate]), "reference account");
  // other program after the advance
  const foreign = new TransactionInstruction({ programId: kp(), data: Buffer.from([1]), keys: [m(delegate.publicKey, true, false)] });
  refused(wire([advance(nonce, R), foreign], R, value, [delegate]), "other program");
  // the signer of sms_pay_fare is not the transaction's user signer (delegate not signing; someone else signs)
  const notSigner = smsPay(delegate.publicKey, owner.publicKey, { ref, signer: false });
  refused(wire([advance(nonce, R), notSigner], R, value, []), "no delegate signature");
  // unregistered nonce
  assert.throws(() => inspectTransaction(wire([advance(nonce, R), smsPay(delegate.publicKey, owner.publicKey, { ref })], R, value, [delegate]), R, { nonceOwners: new Map() }), (e) => e.code === "NONCE");
});

test("nonce advance followed by a NON-fare sponsored ix (set_sms_delegate / revoke) is refused", () => {
  const { relayer, owner, nonce, value, rules } = rig();
  const R = relayer.publicKey;
  const setDel = new TransactionInstruction({ programId: PROGRAM_ID, data: Buffer.concat([disc("set_sms_delegate"), kp().toBuffer(), u32(4)]),
    keys: [m(owner.publicKey, true, false), m(farePassPda(0, owner.publicKey.toBuffer()), false, true)] });
  assert.throws(() => inspectTransaction(wire([advance(nonce, R), setDel], R, value, [owner]), R, rules), (e) => e.code === "NONCE");
});
