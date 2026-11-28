// Offline policy tests for inspectTransaction (pure: no network). One accept + refusals per sponsored schema,
// the durable-nonce offline rule, the secp256k1 layout/adjacency rule, and a fuzz pass.
import { test } from "node:test";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import {
  Keypair, PublicKey, Connection, TransactionInstruction, TransactionMessage, VersionedTransaction, SystemProgram, ComputeBudgetProgram,
} from "@solana/web3.js";
import { inspectTransaction, RelayError, DEFAULT_RULES } from "../src/validate.mjs";
import {
  PROGRAM_ID, CONFIG, RATE, VAULT, TOKEN_PROGRAM_ID, SYSTEM_PROGRAM_ID, SYSVAR_INSTRUCTIONS_ID, SECP256K1_PROGRAM_ID,
  SYSVAR_RECENT_BLOCKHASHES_ID, farePassPda, disc, FARE_PASS_SIZE,
} from "../src/constants.mjs";
import * as A from "../../anchor/client/index.mjs";

const relayerKp = Keypair.generate();
const relayer = relayerKp.publicKey;
const user = Keypair.generate();
const delegate = Keypair.generate();
const BLOCKHASH = Keypair.generate().publicKey.toBase58();
const RENT = 2_248_080;
const EVM = "0x" + "ab".repeat(20);
const kp = () => Keypair.generate().publicKey;
const unit = A.unitPda("14");
const driverToken = kp(), treasury = kp(), payerToken = kp();
const m = (pubkey, isSigner, isWritable) => ({ pubkey, isSigner, isWritable });
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const pix = (name, keys, ...args) => new TransactionInstruction({ programId: PROGRAM_ID, keys, data: Buffer.concat([disc(name), ...args]) });
const evm32 = Buffer.concat([Buffer.alloc(12), Buffer.from(EVM.slice(2), "hex")]);

// Hand builders in IDL order (byte-identity with anchor/client is asserted in the first test).
const payAcc = () => [m(CONFIG, false, true), null, m(unit, false, true), m(driverToken, false, true), m(treasury, false, true), m(VAULT, false, true), m(TOKEN_PROGRAM_ID, false, false)];
const payFare = (owner = user.publicKey, { fares = 1, reference = null, keys = null, ref = Buffer.alloc(16, 7) } = {}) => {
  const a = payAcc(); a[1] = m(farePassPda(0, owner.toBuffer()), false, true);
  const k = keys ?? [m(owner, true, false), ...a];
  if (reference) k.push(reference);
  return pix("pay_fare", k, Buffer.from([fares]), ref);
};
const buyPack = (payer = user.publicKey, { fares = 25, kind = 0, owner = payer.toBuffer() } = {}) => pix("buy_pack", [
  m(payer, true, true), m(CONFIG, false, true), m(RATE, false, false), m(farePassPda(kind, Buffer.from(owner)), false, true),
  m(payerToken, false, true), m(VAULT, false, true), m(TOKEN_PROGRAM_ID, false, false), m(SYSTEM_PROGRAM_ID, false, false),
], Buffer.from([kind]), Buffer.from(owner), u32(fares));
const payFareEvm = ({ submitter = relayer, reference = null } = {}) => {
  const a = payAcc(); a[1] = m(farePassPda(1, evm32), false, true);
  const k = [m(submitter, true, true), a[0], a[1], a[2], a[3], a[4], a[5], m(SYSVAR_INSTRUCTIONS_ID, false, false), a[6]];
  if (reference) k.push(reference);
  return pix("pay_fare_evm", k, Buffer.from([1]), u64(0), u64(1_900_000_000));
};
const secp = (ixIndex = 0, mutate = null) => {
  const ix = A.secp256k1Ix({ ethAddress: EVM, signature: Buffer.alloc(65, 1).fill(0, 64), message: Buffer.from("PASAJE v1|localnet|x"), ixIndex });
  const d = Buffer.from(ix.data);
  if (mutate) mutate(d);
  return new TransactionInstruction({ programId: SECP256K1_PROGRAM_ID, keys: [], data: d });
};
const smsPay = (sig = delegate.publicKey, fares = 1) => {
  const a = payAcc(); a[1] = m(farePassPda(0, user.publicKey.toBuffer()), false, true);
  return pix("sms_pay_fare", [m(sig, true, false), ...a], Buffer.from([fares]), Buffer.alloc(16, 3));
};
const nonceAcc = kp();
const advance = (nonce = nonceAcc, authority = relayer) => new TransactionInstruction({
  programId: SYSTEM_PROGRAM_ID, data: u32(4),
  keys: [m(nonce, false, true), m(SYSVAR_RECENT_BLOCKHASHES_ID, false, false), m(authority, true, false)],
});

function build(ixs, { signers = [user], payer = relayer, blockhash = BLOCKHASH } = {}) {
  const msg = new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message();
  const tx = new VersionedTransaction(msg);
  if (signers.length) tx.sign(signers);
  return tx.serialize();
}
const rules = { passRentLamports: RENT, nonceOwners: new Map([[nonceAcc.toBase58(), user.publicKey.toBase58()]]) };
const ok = (bytes, r = rules) => inspectTransaction(bytes, relayer, r);
const refused = (bytes, code, r = rules) => assert.throws(() => inspectTransaction(bytes, relayer, r), (e) => {
  assert.ok(e instanceof RelayError, `not a RelayError: ${e}`);
  assert.equal(e.code, code, e.message);
  return true;
});

test("hand builders are byte-identical to the program lane's client (real IDL)", async () => {
  const program = A.makeProgram(new Connection("http://127.0.0.1:1"), { publicKey: relayer });
  const B = A.builders(program);
  const same = (mine, theirs) => {
    assert.deepEqual(Buffer.from(mine.data), Buffer.from(theirs.data));
    assert.deepEqual(mine.keys.map((k) => [k.pubkey.toBase58(), k.isSigner, k.isWritable]), theirs.keys.map((k) => [k.pubkey.toBase58(), k.isSigner, k.isWritable]));
  };
  const theirs = await B.payFare(user.publicKey, "14", driverToken, treasury, 1, Buffer.alloc(16, 7));
  same(payFare(), theirs);
  same(buyPack(), await B.buyPack(user.publicKey, payerToken, 0, user.publicKey, 25));
  same(smsPay(), await B.smsPayFare(delegate.publicKey, farePassPda(0, user.publicKey.toBuffer()), "14", driverToken, treasury, 1, Buffer.alloc(16, 3)));
  assert.equal(FARE_PASS_SIZE, 8 + 187);
});

test("buy_pack: accepted plain and with the exact FarePass rent sponsor right before; refusals", () => {
  assert.deepEqual(ok(build([buyPack()])).flows, ["buy_pack"]);
  const withRent = ok(build([SystemProgram.transfer({ fromPubkey: relayer, toPubkey: user.publicKey, lamports: RENT }), buyPack()]));
  assert.equal(withRent.rentSponsor.lamports, RENT);
  refused(build([SystemProgram.transfer({ fromPubkey: relayer, toPubkey: user.publicKey, lamports: RENT + 1 }), buyPack()]), "RELAYER_AS_ACCOUNT");
  refused(build([buyPack(), SystemProgram.transfer({ fromPubkey: relayer, toPubkey: user.publicKey, lamports: RENT })]), "RENT_SPONSOR");
  refused(build([buyPack(user.publicKey, { fares: 201 })]), "BAD_INSTRUCTION");
  refused(build([buyPack(user.publicKey, { fares: 0 })]), "BAD_INSTRUCTION");
  refused(build([buyPack()], { payer: user.publicKey, signers: [user] }), "WRONG_FEE_PAYER");
  // pass PDA of somebody else
  const bad = buyPack(); bad.keys[3] = m(farePassPda(0, kp().toBuffer()), false, true);
  refused(build([bad]), "BAD_INSTRUCTION");
});

test("pay_fare: accepted with and without a Solana Pay reference; reference must be read-only non-signer", () => {
  assert.deepEqual(ok(build([payFare()])).flows, ["pay_fare"]);
  assert.deepEqual(ok(build([payFare(user.publicKey, { reference: m(kp(), false, false) })])).flows, ["pay_fare"]);
  refused(build([payFare(user.publicKey, { reference: m(kp(), false, true) })]), "BAD_INSTRUCTION");
  const signerRef = Keypair.generate();
  refused(build([payFare(user.publicKey, { reference: m(signerRef.publicKey, true, false) })], { signers: [user, signerRef] }), "BAD_INSTRUCTION");
  refused(build([payFare(user.publicKey, { reference: m(relayer, false, false) })]), "RELAYER_AS_ACCOUNT");
  refused(build([payFare(user.publicKey, { fares: 6 })]), "BAD_INSTRUCTION");
  refused(build([payFare(user.publicKey, { fares: 0 })]), "BAD_INSTRUCTION");
  refused(build([payFare(), payFare()]), "TOO_MANY_FLOWS");
  refused(build([payFare(relayer)], { signers: [] }), "RELAYER_AS_ACCOUNT");
  refused(build([payFare(), new TransactionInstruction({ programId: kp(), keys: [], data: Buffer.alloc(1) })]), "FOREIGN_PROGRAM");
  refused(build([payFare()], { signers: [] }), "MISSING_SIGNATURE");
  // wrong config account
  const bad = payFare(); bad.keys[1] = m(kp(), false, true);
  refused(build([bad]), "BAD_INSTRUCTION");
  // a signature over different bytes
  const bytes = build([payFare()]);
  const tx = VersionedTransaction.deserialize(bytes);
  tx.signatures[1] = Buffer.from(tx.signatures[1]).fill(9, 0, 8);
  refused(tx.serialize(), "BAD_SIGNATURE");
  // relayer slot pre-filled
  const tx2 = VersionedTransaction.deserialize(build([payFare()]));
  tx2.signatures[0] = Buffer.alloc(64, 1);
  refused(tx2.serialize(), "BAD_TX");
  // compute budget within caps is fine; above the cap refused
  ok(build([ComputeBudgetProgram.setComputeUnitLimit({ units: 100_000 }), payFare()]));
  refused(build([ComputeBudgetProgram.setComputeUnitLimit({ units: 100_000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 60_000 }), payFare()]), "PRIORITY_FEE_CAP");
});

test("pay_fare_evm: secp256k1 ix with our exact layout IMMEDIATELY before; relayer is the only signer", () => {
  assert.deepEqual(ok(build([secp(0), payFareEvm()], { signers: [] })).flows, ["pay_fare_evm"]);
  assert.deepEqual(ok(build([secp(0), payFareEvm({ reference: m(kp(), false, false) })], { signers: [] })).flows, ["pay_fare_evm"]);
  refused(build([payFareEvm()], { signers: [] }), "SECP256K1");
  refused(build([secp(0), ComputeBudgetProgram.setComputeUnitLimit({ units: 100_000 }), payFareEvm()], { signers: [] }), "SECP256K1");
  refused(build([secp(1), payFareEvm()], { signers: [] }), "SECP256K1"); // indexes must point at itself
  refused(build([secp(0, (d) => d.writeUInt16LE(40, 1)), payFareEvm()], { signers: [] }), "SECP256K1"); // sig offset moved
  refused(build([secp(0, (d) => d.writeUInt16LE(d.readUInt16LE(9) - 1, 9)), payFareEvm()], { signers: [] }), "SECP256K1"); // msg len short
  refused(build([secp(0, (d) => { d[0] = 2; }), payFareEvm()], { signers: [] }), "SECP256K1");
  refused(build([secp(0, (d) => { d[96] = 5; }), payFareEvm()], { signers: [] }), "SECP256K1"); // bad recovery id
  refused(build([secp(0), payFareEvm({ submitter: user.publicKey })]), "BAD_INSTRUCTION");
  refused(build([secp(0), payFare()]), "SECP256K1");
});

test("sms_pay_fare: the SMS delegate is the user signer; fares capped", () => {
  assert.deepEqual(ok(build([smsPay()], { signers: [delegate] })).flows, ["sms_pay_fare"]);
  refused(build([smsPay(delegate.publicKey, 6)], { signers: [delegate] }), "BAD_INSTRUCTION");
  refused(build([smsPay(relayer)], { signers: [] }), "RELAYER_AS_ACCOUNT");
});

test("durable nonce: AdvanceNonceAccount only as ix 0, only on the relayer's nonce of THAT rider, then exactly one pay_fare", () => {
  // offline fare_ref = sha256("pasaje-offline|" + nonce + "|" + nonce value)[0..16] (api/src/offline-builder.mjs)
  const offRef = createHash("sha256").update(`pasaje-offline|${nonceAcc.toBase58()}|${BLOCKHASH}`).digest().subarray(0, 16);
  const info = ok(build([advance(), payFare(user.publicKey, { ref: offRef })], { blockhash: BLOCKHASH }));
  assert.deepEqual(info.nonceFlow, { nonce: nonceAcc.toBase58(), owner: user.publicKey.toBase58(), value: BLOCKHASH, mode: "owner", signer: user.publicKey.toBase58() });
  refused(build([advance(kp()), payFare()]), "NONCE"); // not a relayer nonce
  refused(build([advance(), payFare()]), "NONCE", { ...rules, nonceOwners: new Map() }); // offline disabled
  const other = Keypair.generate();
  refused(build([advance(), payFare(other.publicKey)], { signers: [other] }), "NONCE"); // nonce of another rider
  refused(build([payFare(), advance()]), "NONCE"); // not ix 0
  refused(build([advance(), payFare(), ComputeBudgetProgram.setComputeUnitLimit({ units: 100_000 })]), "NONCE");
  refused(build([advance(), buyPack()]), "NONCE");
  refused(build([advance(), secp(1), payFareEvm()], { signers: [] }), "NONCE");
  const userAuth = advance(nonceAcc, user.publicKey);
  refused(build([userAuth, payFare()]), "NONCE"); // authority must be the relayer
  refused(build([advance(), advance(), payFare()]), "NONCE");
  // the nonce flow cannot carry the rent sponsor or a second user
  refused(build([advance(), SystemProgram.transfer({ fromPubkey: relayer, toPubkey: user.publicKey, lamports: RENT }), buyPack()]), "NONCE");
});

test("unknown / admin pasaje instructions are never sponsored", () => {
  refused(build([pix("set_rate", [m(user.publicKey, true, false), m(CONFIG, false, false), m(RATE, false, true)], u64(1), Buffer.alloc(32))]), "NOT_SPONSORED");
  refused(build([pix("refill_relayer", [m(user.publicKey, true, true)], u64(1))]), "NOT_SPONSORED");
  refused(build([ComputeBudgetProgram.setComputeUnitLimit({ units: 100_000 })], { signers: [] }), "NOT_SPONSORED");
});

test("fuzz: random bytes and bit flips only ever raise RelayError", () => {
  const seeds = [build([payFare()]), build([secp(0), payFareEvm()], { signers: [] }), build([advance(), payFare()]), build([buyPack()])];
  let n = 0;
  for (const seed of seeds) {
    for (let i = 0; i < 400; i++) {
      const b = Buffer.from(seed);
      const flips = 1 + (i % 4);
      for (let f = 0; f < flips; f++) b[(i * 131 + f * 977) % b.length] ^= 1 << ((i + f) % 8);
      try { inspectTransaction(b, relayer, rules); } catch (e) { assert.ok(e instanceof RelayError, `${e}`); }
      n++;
    }
  }
  for (let i = 0; i < 300; i++) {
    const b = Buffer.alloc(1 + ((i * 37) % 1300));
    for (let j = 0; j < b.length; j++) b[j] = (i * 7 + j * 13) & 0xff;
    try { inspectTransaction(b, relayer, rules); } catch (e) { assert.ok(e instanceof RelayError, `${e}`); }
    n++;
  }
  assert.ok(n > 1800);
  assert.throws(() => inspectTransaction("nope", relayer, DEFAULT_RULES), RelayError);
});
