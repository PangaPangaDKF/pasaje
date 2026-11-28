import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as C from "../src/program-contract.mjs";
import { recoverPersonalSigner, personalSign } from "../src/evm.mjs";
import { EVM_PRIV, EVM_OWNER } from "./fixtures.mjs";
import * as A from "../../anchor/client/index.mjs";

const { web3 } = C;

test("program id defaults to the program lane's Anchor.toml id", () => {
  assert.equal(C.PROGRAM_ID.toBase58(), "27kAs8SqqeMek7KoZTas5WpDhFtLHCdD6VaXnNhxdTHn");
});

test("unit names normalise like lib.rs 0.2 (strict charset, case, spaces) and hash with sha256", () => {
  assert.equal(C.normalizeUnitName("  Unidad   14 "), "unidad 14");
  assert.equal(C.normalizeUnitName("UNIDAD-14"), "unidad-14");
  assert.throws(() => C.normalizeUnitName("Unidád 14"), /only ASCII/);
  assert.throws(() => C.normalizeUnitName("unidad\t14"), /only ASCII/);
  assert.throws(() => C.normalizeUnitName("   "), /empty/);
  assert.throws(() => C.normalizeUnitName("x".repeat(33)), /32 bytes/);
  assert.deepEqual(C.unitNameHash("Unidad 14"), createHash("sha256").update("unidad 14").digest());
  assert.deepEqual(C.unitNameHash("14"), A.unitNameHash("14"), "same hash as the program lane's client");
});

test("PDA derivation matches the contract seeds", () => {
  const [unit] = web3.PublicKey.findProgramAddressSync([Buffer.from("unit"), createHash("sha256").update("unidad 14").digest()], C.PROGRAM_ID);
  assert.equal(C.unitPda("Unidad 14").toBase58(), unit.toBase58());
  assert.equal(C.unitPda("unidad  14").toBase58(), unit.toBase58(), "same unit whatever the case/spacing");
  const sol = web3.Keypair.generate().publicKey;
  const [fpSol] = web3.PublicKey.findProgramAddressSync([Buffer.from("farepass"), sol.toBuffer()], C.PROGRAM_ID);
  assert.equal(C.farePassPda(sol.toBase58(), C.KIND.SOLANA).toBase58(), fpSol.toBase58());
  const [fpEvm] = web3.PublicKey.findProgramAddressSync([Buffer.from("farepass"), Buffer.from(EVM_OWNER.slice(2), "hex")], C.PROGRAM_ID);
  assert.equal(C.farePassPda(EVM_OWNER, C.KIND.EVM).toBase58(), fpEvm.toBase58());
  assert.equal(C.farePassPda(EVM_OWNER, C.KIND.EVM).toBase58(), A.farePassPda(1, EVM_OWNER).toBase58());
  assert.equal(C.configPda().toBase58(), A.CONFIG.toBase58());
  assert.equal(C.rateFeedPda().toBase58(), A.RATE.toBase58());
  assert.equal(C.vaultPda().toBase58(), A.VAULT.toBase58());
  assert.equal(C.gasPoolPda().toBase58(), A.GAS_POOL.toBase58());
  assert.equal(C.programDataPda().toBase58(), A.PROGRAM_DATA.toBase58());
  assert.equal(C.railReceiptPda(sol, Buffer.alloc(32, 3)).toBase58(), A.railReceiptPda(sol, Buffer.alloc(32, 3)).toBase58());
  assert.throws(() => C.ownerToBytes32("0x1234", C.KIND.EVM), /EVM address/);
  assert.throws(() => C.ownerToBytes32("nope", C.KIND.SOLANA), /Solana address/);
});

test("Anchor discriminators: global:/account:/event:", () => {
  const d = (s) => createHash("sha256").update(s).digest().subarray(0, 8);
  assert.deepEqual(C.ixDisc("pay_fare_evm"), d("global:pay_fare_evm"));
  assert.deepEqual(C.accountDisc("FarePass"), d("account:FarePass"));
  assert.deepEqual(C.eventDisc("FarePaid"), d("event:FarePaid"));
});

test("EVM messages carry the cluster tag and equal the program lane's client bytes", () => {
  const pass = new web3.PublicKey(Buffer.alloc(32, 1)), unit = new web3.PublicKey(Buffer.alloc(32, 2));
  const msg = C.evmFareMessage({ cluster: "localnet", pass, unit, fares: 1, nonce: 7, expiry: 1800000120 });
  const expected = `PASAJE v1|localnet|27kAs8SqqeMek7KoZTas5WpDhFtLHCdD6VaXnNhxdTHn|${pass.toBase58()}|${unit.toBase58()}|1|7|1800000120`;
  assert.equal(msg, expected);
  assert.equal(msg, A.evmFarePayload({ cluster: "localnet", pass, unit, fares: 1, nonce: 7, expiry: 1800000120 }));
  assert.deepEqual(C.personalSignBytes(msg), A.evmFareMessage({ cluster: "localnet", pass, unit, fares: 1, nonce: 7, expiry: 1800000120 }));
  assert.throws(() => C.evmFareMessage({ pass, unit, fares: 1, nonce: 7, expiry: 1 }), /cluster/);
  const d = new web3.PublicKey(Buffer.alloc(32, 5));
  assert.equal(C.evmSmsMessage({ cluster: "devnet", pass, delegate: d, maxFaresPerDay: 3, nonce: 1, expiry: 2 }),
    A.evmSmsPayload({ cluster: "devnet", pass, delegate: d, maxFaresPerDay: 3, nonce: 1, expiry: 2 }));
});

test("secp256k1 precompile ix carries address, signature, recovery id and the prefixed message", () => {
  const msg = "PASAJE v1|test";
  const sig = personalSign(msg, EVM_PRIV);
  assert.equal(recoverPersonalSigner(msg, sig), EVM_OWNER);
  assert.notEqual(recoverPersonalSigner(msg + "x", sig), EVM_OWNER, "tampered message -> other signer");
  const ix = C.secp256k1VerifyIx({ evmOwner: EVM_OWNER, message: msg, signature65: sig });
  assert.equal(ix.programId.toBase58(), C.SECP256K1_PROGRAM_ID.toBase58());
  const d = ix.data;
  assert.equal(d[0], 1, "one signature");
  const ethOff = d.readUInt16LE(4), sigOff = d.readUInt16LE(1), msgOff = d.readUInt16LE(7), msgLen = d.readUInt16LE(9);
  assert.equal(d.subarray(ethOff, ethOff + 20).toString("hex"), EVM_OWNER.slice(2));
  assert.deepEqual(d.subarray(sigOff, sigOff + 64), sig.subarray(0, 64));
  assert.equal(d[sigOff + 64], sig[64] - 27);
  assert.deepEqual(d.subarray(msgOff, msgOff + msgLen), C.personalSignBytes(msg));
});

test("instructions are byte-identical to the program lane's client (anchor/client builders)", async () => {
  const kp = () => web3.Keypair.generate().publicKey;
  const owner = kp(), driverToken = kp(), treasury = kp(), mint = kp(), payerToken = kp(), operator = kp(), relayer = kp(), delegate = kp();
  const program = A.makeProgram(new web3.Connection("http://127.0.0.1:1"), { publicKey: relayer, signTransaction: async (t) => t, signAllTransactions: async (t) => t });
  const B = A.builders(program);
  const same = (a, b) => {
    assert.equal(a.programId.toBase58(), b.programId.toBase58());
    assert.deepEqual(Buffer.from(a.data), Buffer.from(b.data));
    assert.deepEqual(a.keys.map((k) => [k.pubkey.toBase58(), k.isSigner, k.isWritable]), b.keys.map((k) => [k.pubkey.toBase58(), k.isSigner, k.isWritable]));
  };
  const ref16 = Buffer.alloc(16, 9);
  same(C.payFareIx({ owner, unitName: "Unidad 14", driverToken, treasury, fares: 2, ref: ref16 }), await B.payFare(owner, "Unidad 14", driverToken, treasury, 2, ref16));
  same(C.buyPackIx({ payer: owner, payerToken, kind: 0, owner, fares: 25 }), await B.buyPack(owner, payerToken, 0, owner, 25));
  same(C.buyPackIx({ payer: owner, payerToken, kind: 1, owner: EVM_OWNER, fares: 25 }), await B.buyPack(owner, payerToken, 1, EVM_OWNER, 25));
  const rail = Buffer.alloc(32, 4);
  same(C.creditPackIx({ operator, operatorToken: payerToken, kind: 1, owner: EVM_OWNER, fares: 25, railRef: rail }), await B.creditPack(operator, payerToken, 1, EVM_OWNER, 25, rail));
  same(C.smsPayFareIx({ delegate, pass: A.farePassPda(0, owner), unitName: "14", driverToken, treasury, fares: 1, ref: ref16 }),
    await B.smsPayFare(delegate, A.farePassPda(0, owner), "14", driverToken, treasury, 1, ref16));
  const sig = personalSign("x", EVM_PRIV);
  const [secpA, evmA] = await B.payFareEvmIxs(relayer, EVM_OWNER, "14", driverToken, treasury, { cluster: "localnet", fares: 1, nonce: 7, expiry: 99, signature: sig, ixIndex: 0 });
  same(C.payFareEvmIx({ submitter: relayer, evmOwner: EVM_OWNER, unitName: "14", driverToken, treasury, fares: 1, nonce: 7, expiry: 99 }), evmA);
  const msg = C.evmFareMessage({ cluster: "localnet", pass: C.farePassPda(EVM_OWNER, 1), unit: C.unitPda("14"), fares: 1, nonce: 7, expiry: 99 });
  same(C.secp256k1VerifyIx({ evmOwner: EVM_OWNER, message: msg, signature65: sig, ixIndex: 0 }), secpA);
  const [, smsEvmA] = await B.setSmsDelegateEvmIxs(relayer, EVM_OWNER, { cluster: "localnet", delegate, maxFaresPerDay: 3, nonce: 1, expiry: 2, signature: sig });
  same(C.setSmsDelegateEvmIx({ submitter: relayer, evmOwner: EVM_OWNER, delegate, maxFaresPerDay: 3, nonce: 1, expiry: 2 }), smsEvmA);
});

test("alignWithIdl: the real IDL has 0 mismatches", () => {
  assert.deepEqual(C.alignWithIdl(), []);
  assert.deepEqual(C.alignWithIdl(A.IDL), []);
});

test("events round-trip and foreign data is ignored", () => {
  const unit = web3.Keypair.generate().publicKey, driver = web3.Keypair.generate().publicKey, pass = web3.Keypair.generate().publicKey;
  const b64 = C.encodeEvent("FarePaid", { unit, driver, pass, fares: 1, amount: 5_500_000n, driver_amount: 5_445_000n, fee: 55_000n, fares_remaining: 24n, fare_ref: Buffer.from("ab".repeat(16), "hex") });
  const ev = C.decodeEvent(b64);
  assert.equal(ev.name, "FarePaid");
  assert.equal(ev.data.unit, unit.toBase58());
  assert.equal(ev.data.amount, "5500000");
  assert.equal(ev.data.fare_ref, "ab".repeat(16));
  assert.equal(ev.data.fares_remaining, "24");
  assert.equal(C.decodeEvent(Buffer.alloc(40, 1).toString("base64")), null);
  assert.equal(C.decodeEvent("AA=="), null);
});

test("alignWithIdl reports missing names mechanically", () => {
  const issues = C.alignWithIdl({ address: C.PROGRAM_ID.toBase58(), instructions: [{ name: "pay_fare", discriminator: [...C.ixDisc("pay_fare")] }], events: [], accounts: [] });
  assert.ok(issues.includes("instruction buy_pack missing"));
  assert.ok(!issues.includes("instruction pay_fare discriminator differs"));
  assert.ok(issues.some((i) => i.startsWith("instruction pay_fare accounts")), "account list differences are reported");
  assert.ok(issues.includes("event FarePaid missing"));
});
