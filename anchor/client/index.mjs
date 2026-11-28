// Pasaje client: PDAs, the exact EVM (Coco personal_sign) message bytes, the Secp256k1
// precompile instruction, and instruction builders for the `pasaje` program.
// Works in Node and in a browser bundle (web3.js v1 + @coral-xyz/anchor 0.32).
// Typed IDL: ./pasaje.ts (for TypeScript apps: `Program<Pasaje>`).
import anchor from "@coral-xyz/anchor";
import { PublicKey, SystemProgram, SYSVAR_INSTRUCTIONS_PUBKEY, TransactionInstruction } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { sha256 } from "@noble/hashes/sha256";
import IDL from "./pasaje.json" with { type: "json" };

const { Program, AnchorProvider, BN } = anchor;
export { IDL, BN };
export const PROGRAM_ID = new PublicKey(IDL.address);
export const SECP256K1_PROGRAM_ID = new PublicKey("KeccakSecp256k11111111111111111111111111111");
/** Devnet USDC (production config mint). Tests create their own 6-decimal mint. */
export const DEVNET_USDC = new PublicKey("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
export const KIND_SOLANA = 0;
export const KIND_EVM = 1;

// ── PDAs ──
const pda = (...seeds) => PublicKey.findProgramAddressSync(seeds, PROGRAM_ID)[0];
export const CONFIG = pda(Buffer.from("config"));
export const RATE = pda(Buffer.from("rate"));
export const VAULT = pda(Buffer.from("vault"));
export const GAS_POOL = pda(Buffer.from("gas_pool"));

/** Same normalisation as the program: trim, collapse spaces/tabs, ASCII lowercase. */
export function normalizeUnitName(name) {
  const bytes = Buffer.from(name, "utf8");
  const out = [];
  let space = false;
  for (const b of bytes) {
    if (b === 0x20 || b === 0x09) { space = out.length > 0; continue; }
    if (space) { out.push(0x20); space = false; }
    out.push(b >= 0x41 && b <= 0x5a ? b + 32 : b);
  }
  return Buffer.from(out);
}
export const unitNameHash = (name) => Buffer.from(sha256(normalizeUnitName(name)));
export const unitPda = (name) => pda(Buffer.from("unit"), unitNameHash(name));

/** 0x-prefixed 20-byte EVM address -> 32-byte owner (left-padded). */
export function evmOwnerBytes(address) {
  const hex = address.toLowerCase().replace(/^0x/, "");
  if (!/^[0-9a-f]{40}$/.test(hex)) throw new Error("bad EVM address");
  return Buffer.concat([Buffer.alloc(12), Buffer.from(hex, "hex")]);
}
/** Owner bytes (32) for a pass: a Solana PublicKey (kind 0) or an EVM address string (kind 1). */
export const ownerBytes = (kind, owner) => (kind === KIND_EVM ? evmOwnerBytes(owner) : new PublicKey(owner).toBuffer());
/** FarePass PDA = ["farepass", owner key bytes]: 32 bytes (Solana) or the 20-byte address (EVM). */
export function farePassPda(kind, owner) {
  const b = ownerBytes(kind, owner);
  return pda(Buffer.from("farepass"), kind === KIND_EVM ? b.subarray(12) : b);
}

// ── EVM messages (what Coco signMessage = personal_sign signs) ──
/** Payload the rider signs to pay `fares` on `unit` (all numbers in decimal ASCII). */
export function evmFarePayload({ pass, unit, fares, nonce, expiry, programId = PROGRAM_ID }) {
  return `PASAJE v1|${programId.toBase58()}|${new PublicKey(pass).toBase58()}|${new PublicKey(unit).toBase58()}|${fares}|${nonce}|${expiry}`;
}
/** Payload to set the SMS delegate (delegate = 11111111111111111111111111111111 with max 0 revokes). */
export function evmSmsPayload({ pass, delegate, maxFaresPerDay, nonce, expiry, programId = PROGRAM_ID }) {
  return `PASAJE v1|${programId.toBase58()}|${new PublicKey(pass).toBase58()}|SMS|${new PublicKey(delegate).toBase58()}|${maxFaresPerDay}|${nonce}|${expiry}`;
}
/** Ethereum personal_sign bytes: "\x19Ethereum Signed Message:\n<len>" + payload. */
export function personalSignBytes(payload) {
  const p = Buffer.from(payload, "utf8");
  return Buffer.concat([Buffer.from(`\x19Ethereum Signed Message:\n${p.length}`, "utf8"), p]);
}
/** Exact bytes the program expects in the precompile for pay_fare_evm. */
export const evmFareMessage = (args) => personalSignBytes(evmFarePayload(args));
export const evmSmsMessage = (args) => personalSignBytes(evmSmsPayload(args));

/**
 * Secp256k1 precompile instruction (one signature, all data inline) that must sit RIGHT BEFORE
 * the pasaje instruction. `ixIndex` = this instruction's index in the transaction.
 * `signature` = 65 bytes r|s|v (v = 27/28 or 0/1) as returned by personal_sign.
 * `message` = the full personal_sign bytes (prefix + payload).
 */
export function secp256k1Ix({ ethAddress, signature, message, ixIndex }) {
  const sig = Buffer.from(signature);
  if (sig.length !== 65) throw new Error("signature must be 65 bytes");
  const rec = sig[64] >= 27 ? sig[64] - 27 : sig[64];
  const eth = evmOwnerBytes(ethAddress).subarray(12);
  const msg = Buffer.from(message);
  const ETH_OFF = 12, SIG_OFF = 32, MSG_OFF = 97;
  const d = Buffer.alloc(MSG_OFF + msg.length);
  d[0] = 1;
  d.writeUInt16LE(SIG_OFF, 1); d[3] = ixIndex;
  d.writeUInt16LE(ETH_OFF, 4); d[6] = ixIndex;
  d.writeUInt16LE(MSG_OFF, 7); d.writeUInt16LE(msg.length, 9); d[11] = ixIndex;
  eth.copy(d, ETH_OFF);
  sig.copy(d, SIG_OFF, 0, 64); d[SIG_OFF + 64] = rec;
  msg.copy(d, MSG_OFF);
  return new TransactionInstruction({ programId: SECP256K1_PROGRAM_ID, keys: [], data: d });
}

/** ceil(fare_bs / rate) in token units (same formula as the program). */
export function farePrice(fareBsCents, decimals, rateE4) {
  const num = BigInt(fareBsCents) * 10n ** BigInt(decimals + 2);
  return (num + BigInt(rateE4) - 1n) / BigInt(rateE4);
}

/** Creates a Program bound to a connection + wallet ({publicKey, signTransaction, signAllTransactions}). */
export function makeProgram(connection, wallet) {
  return new Program(IDL, new AnchorProvider(connection, wallet, { commitment: "confirmed" }));
}

const ref16 = (r) => Array.from(Buffer.concat([Buffer.from(r ?? ""), Buffer.alloc(16)]).subarray(0, 16));
const ref32 = (r) => Array.from(Buffer.concat([Buffer.from(r ?? ""), Buffer.alloc(32)]).subarray(0, 32));

/** Instruction builders (accountsStrict: no RPC lookups). Each returns Promise<TransactionInstruction>. */
export function builders(program) {
  const m = program.methods;
  const T = TOKEN_PROGRAM_ID, S = SystemProgram.programId, I = SYSVAR_INSTRUCTIONS_PUBKEY;
  const payAccounts = (unitName, driverToken, treasury) => ({
    config: CONFIG, unit: unitPda(unitName), driverToken, treasury, vault: VAULT, tokenProgram: T,
  });
  return {
    initConfig: (admin, mint, treasury, { fareBsCents, feeBps, rateAuthority, maxRateAgeS }) =>
      m.initConfig(new BN(fareBsCents), feeBps, rateAuthority, new BN(maxRateAgeS))
        .accountsStrict({ admin, config: CONFIG, rateFeed: RATE, mint, vault: VAULT, treasury, tokenProgram: T, systemProgram: S }).instruction(),
    updateConfig: (admin, treasury, { fareBsCents, feeBps, maxRateAgeS }) =>
      m.updateConfig(new BN(fareBsCents), feeBps, new BN(maxRateAgeS)).accountsStrict({ admin, config: CONFIG, treasury }).instruction(),
    setRailOperators: (admin, operators) => m.setRailOperators(operators).accountsStrict({ admin, config: CONFIG }).instruction(),
    /** bsPerUsdE4 = Bs per USD x 10^4 (integer). */
    setRate: (rateAuthority, bsPerUsdE4, sourceHash = new Array(32).fill(0)) =>
      m.setRate(new BN(bsPerUsdE4.toString()), Array.from(sourceHash)).accountsStrict({ rateAuthority, config: CONFIG, rateFeed: RATE }).instruction(),
    registerUnit: (driver, driverToken, name, route) =>
      m.registerUnit(Array.from(unitNameHash(name)), name, route)
        .accountsStrict({ driver, config: CONFIG, unit: unitPda(name), driverToken, systemProgram: S }).instruction(),
    setUnitActive: (driver, unitName, active) => m.setUnitActive(active).accountsStrict({ driver, unit: unitPda(unitName) }).instruction(),
    updateUnitPayout: (driver, unitName, driverToken) =>
      m.updateUnitPayout().accountsStrict({ driver, config: CONFIG, unit: unitPda(unitName), driverToken }).instruction(),
    buyPack: (payer, payerToken, kind, owner, fares) =>
      m.buyPack(kind, Array.from(ownerBytes(kind, owner)), fares).accountsStrict({
        payer, config: CONFIG, rateFeed: RATE, pass: farePassPda(kind, owner), payerToken, vault: VAULT, tokenProgram: T, systemProgram: S,
      }).instruction(),
    creditPack: (operator, operatorToken, kind, owner, fares, railRef) =>
      m.creditPack(kind, Array.from(ownerBytes(kind, owner)), fares, ref32(railRef)).accountsStrict({
        operator, config: CONFIG, rateFeed: RATE, pass: farePassPda(kind, owner), operatorToken, vault: VAULT, tokenProgram: T, systemProgram: S,
      }).instruction(),
    payFare: (owner, unitName, driverToken, treasury, fares, fareRef) =>
      m.payFare(fares, ref16(fareRef)).accountsStrict({ owner, pass: farePassPda(KIND_SOLANA, owner), ...payAccounts(unitName, driverToken, treasury) }).instruction(),
    /** Returns [secp256k1 ix, pay_fare_evm ix]; `ixIndex` = index of the secp ix in the tx. */
    payFareEvmIxs: async (submitter, ethAddress, unitName, driverToken, treasury, { fares, nonce, expiry, signature, ixIndex = 0 }) => {
      const pass = farePassPda(KIND_EVM, ethAddress);
      const message = evmFareMessage({ pass, unit: unitPda(unitName), fares, nonce, expiry });
      return [
        secp256k1Ix({ ethAddress, signature, message, ixIndex }),
        await m.payFareEvm(fares, new BN(nonce.toString()), new BN(expiry.toString()))
          .accountsStrict({ submitter, pass, instructions: I, ...payAccounts(unitName, driverToken, treasury) }).instruction(),
      ];
    },
    smsPayFare: (delegate, pass, unitName, driverToken, treasury, fares, fareRef) =>
      m.smsPayFare(fares, ref16(fareRef)).accountsStrict({ delegate, pass, ...payAccounts(unitName, driverToken, treasury) }).instruction(),
    setSmsDelegate: (owner, delegate, maxFaresPerDay) =>
      m.setSmsDelegate(delegate, maxFaresPerDay).accountsStrict({ owner, pass: farePassPda(KIND_SOLANA, owner) }).instruction(),
    setSmsDelegateEvmIxs: async (submitter, ethAddress, { delegate, maxFaresPerDay, nonce, expiry, signature, ixIndex = 0 }) => {
      const pass = farePassPda(KIND_EVM, ethAddress);
      const message = evmSmsMessage({ pass, delegate, maxFaresPerDay, nonce, expiry });
      return [
        secp256k1Ix({ ethAddress, signature, message, ixIndex }),
        await m.setSmsDelegateEvm(delegate, maxFaresPerDay, new BN(nonce.toString()), new BN(expiry.toString()))
          .accountsStrict({ submitter, pass, instructions: I }).instruction(),
      ];
    },
    revokeSmsDelegate: (signer, pass) => m.revokeSmsDelegate().accountsStrict({ signer, pass }).instruction(),
    initGasPool: (admin, capLamports) =>
      m.initGasPool(new BN(capLamports)).accountsStrict({ admin, config: CONFIG, gasPool: GAS_POOL, systemProgram: S }).instruction(),
    setRelayers: (admin, relayers, capLamports) =>
      m.setRelayers(relayers, new BN(capLamports)).accountsStrict({ admin, config: CONFIG, gasPool: GAS_POOL }).instruction(),
    fundGasPool: (funder, lamports) =>
      m.fundGasPool(new BN(lamports)).accountsStrict({ funder, gasPool: GAS_POOL, systemProgram: S }).instruction(),
    refillRelayer: (relayer, lamports) => m.refillRelayer(new BN(lamports)).accountsStrict({ relayer, gasPool: GAS_POOL }).instruction(),
  };
}
