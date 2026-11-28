import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as C from "../src/program-contract.mjs";
import { recoverPersonalSigner, personalSign } from "../src/evm.mjs";
import { EVM_PRIV, EVM_OWNER } from "./fixtures.mjs";

const { web3 } = C;

test("program id defaults to the program lane's Anchor.toml id", () => {
  assert.equal(C.PROGRAM_ID.toBase58(), "27kAs8SqqeMek7KoZTas5WpDhFtLHCdD6VaXnNhxdTHn");
});

test("unit names normalise (accents, case, separators) and hash with sha256", () => {
  assert.equal(C.normalizeUnitName("  Unidad   14 "), "unidad 14");
  assert.equal(C.normalizeUnitName("UNIDAD-14"), "unidad 14");
  assert.equal(C.normalizeUnitName("Unidád 14 · Petare–Chacao"), "unidad 14 petare chacao");
  assert.throws(() => C.normalizeUnitName("···"), /empty/);
  assert.throws(() => C.normalizeUnitName("x".repeat(33)), /32 bytes/);
  assert.deepEqual(C.unitNameHash("Unidad 14"), createHash("sha256").update("unidad 14").digest());
});

test("PDA derivation matches the contract seeds", () => {
  const [unit] = web3.PublicKey.findProgramAddressSync([Buffer.from("unit"), createHash("sha256").update("unidad 14").digest()], C.PROGRAM_ID);
  assert.equal(C.unitPda("Unidad 14").toBase58(), unit.toBase58());
  assert.equal(C.unitPda("unidad-14").toBase58(), unit.toBase58(), "same unit whatever the spelling");
  const sol = web3.Keypair.generate().publicKey;
  const [fpSol] = web3.PublicKey.findProgramAddressSync([Buffer.from("farepass"), sol.toBuffer()], C.PROGRAM_ID);
  assert.equal(C.farePassPda(sol.toBase58(), C.KIND.SOLANA).toBase58(), fpSol.toBase58());
  const evm32 = Buffer.concat([Buffer.alloc(12), Buffer.from(EVM_OWNER.slice(2), "hex")]);
  const [fpEvm] = web3.PublicKey.findProgramAddressSync([Buffer.from("farepass"), evm32], C.PROGRAM_ID);
  assert.equal(C.farePassPda(EVM_OWNER, C.KIND.EVM).toBase58(), fpEvm.toBase58());
  assert.equal(C.farePassPda(EVM_OWNER.toUpperCase().replace("0X", "0x"), C.KIND.EVM).toBase58(), fpEvm.toBase58(), "EVM case does not matter");
  const [cfg] = web3.PublicKey.findProgramAddressSync([Buffer.from("config")], C.PROGRAM_ID);
  assert.equal(C.configPda().toBase58(), cfg.toBase58());
  assert.throws(() => C.ownerToBytes32("0x1234", C.KIND.EVM), /EVM address/);
  assert.throws(() => C.ownerToBytes32("nope", C.KIND.SOLANA), /Solana address/);
});

test("Anchor discriminators: global:/account:/event:", () => {
  const d = (s) => createHash("sha256").update(s).digest().subarray(0, 8);
  assert.deepEqual(C.ixDisc("pay_fare_evm"), d("global:pay_fare_evm"));
  assert.deepEqual(C.accountDisc("FarePass"), d("account:FarePass"));
  assert.deepEqual(C.eventDisc("FarePaid"), d("event:FarePaid"));
});

test("EVM message has the exact agreed bytes", () => {
  const pass = new web3.PublicKey(Buffer.alloc(32, 1)), unit = new web3.PublicKey(Buffer.alloc(32, 2));
  const msg = C.evmFareMessage({ pass, unit, fares: 1, nonce: 7, expiry: 1800000120 });
  const expected = `PASAJE v1|27kAs8SqqeMek7KoZTas5WpDhFtLHCdD6VaXnNhxdTHn|${pass.toBase58()}|${unit.toBase58()}|1|7|1800000120`;
  assert.equal(msg, expected);
  const bytes = C.personalSignBytes(msg);
  assert.equal(bytes.toString("utf8"), `\x19Ethereum Signed Message:\n${Buffer.byteLength(expected)}${expected}`);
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

test("instructions: discriminator + borsh args and account order", () => {
  const owner = web3.Keypair.generate().publicKey, driver = web3.Keypair.generate().publicKey, mint = web3.Keypair.generate().publicKey;
  const ix = C.payFareIx({ owner, unitName: "Unidad 14", driver, mint, fares: 2, ref: Buffer.alloc(16, 9) });
  assert.deepEqual(ix.data.subarray(0, 8), C.ixDisc("pay_fare"));
  assert.equal(ix.data.readBigUInt64LE(8), 2n);
  assert.equal(ix.data.length, 8 + 8 + 16);
  assert.equal(ix.keys[0].pubkey.toBase58(), owner.toBase58());
  assert.ok(ix.keys[0].isSigner);
  assert.equal(ix.keys[2].pubkey.toBase58(), C.unitPda("Unidad 14").toBase58());
  const evm = C.payFareEvmIx({ evmOwner: EVM_OWNER, unitName: "Unidad 14", driver, mint, fares: 1, nonce: 7, expiry: 99 });
  assert.equal(evm.data.length, 8 + 8 + 8 + 8);
  assert.ok(evm.keys.every((k) => !k.isSigner), "no Solana signer for EVM passes");
  assert.ok(evm.keys.some((k) => k.pubkey.equals(C.SYSVAR_INSTRUCTIONS_ID)));
  const cr = C.creditPackIx({ operator: owner, mint, owner: EVM_OWNER, kind: 1, fares: 25, railRef: Buffer.alloc(32, 1) });
  assert.equal(cr.data.length, 8 + 32 + 1 + 8 + 32);
  assert.throws(() => C.creditPackIx({ operator: owner, mint, owner: EVM_OWNER, kind: 1, fares: 25, railRef: Buffer.alloc(31) }), /32 bytes/);
});

test("events round-trip and foreign data is ignored", () => {
  const unit = web3.Keypair.generate().publicKey, driver = web3.Keypair.generate().publicKey, pass = web3.Keypair.generate().publicKey;
  const b64 = C.encodeEvent("FarePaid", { unit, driver, pass, fares: 1n, amount: 5_500_000n, ref: "ab".repeat(16) });
  const ev = C.decodeEvent(b64);
  assert.equal(ev.name, "FarePaid");
  assert.equal(ev.data.unit, unit.toBase58());
  assert.equal(ev.data.amount, "5500000");
  assert.equal(ev.data.ref, "ab".repeat(16));
  assert.equal(C.decodeEvent(Buffer.alloc(40, 1).toString("base64")), null);
  assert.equal(C.decodeEvent("AA=="), null);
});

test("alignWithIdl reports missing names mechanically", () => {
  const issues = C.alignWithIdl({ address: C.PROGRAM_ID.toBase58(), instructions: [{ name: "pay_fare", discriminator: [...C.ixDisc("pay_fare")] }], events: [], accounts: [] });
  assert.ok(issues.includes("instruction buy_pack missing"));
  assert.ok(!issues.some((i) => i.startsWith("instruction pay_fare ")));
  assert.ok(issues.includes("event FarePaid missing"));
});
