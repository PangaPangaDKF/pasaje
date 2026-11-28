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
export const BPF_LOADER_UPGRADEABLE = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
/** ProgramData account of the pasaje program (its upgrade authority is the only one allowed to init_config). */
export const PROGRAM_DATA = PublicKey.findProgramAddressSync([PROGRAM_ID.toBuffer()], BPF_LOADER_UPGRADEABLE)[0];
/** Idempotency receipt of a rail deposit: ["rail_ref", operator, rail_ref (32 bytes)]. */
export const railReceiptPda = (operator, railRef) => pda(Buffer.from("rail_ref"), new PublicKey(operator).toBuffer(), Buffer.from(ref32(railRef)));

/** Unit name charset accepted by the program: ASCII letters, digits, space, hyphen. */
export const UNIT_NAME_RE = /^[A-Za-z0-9 -]+$/;
/**
 * Same normalisation as the program: strict charset (throws on anything else: accents, tabs,
 * zero-width or homoglyph characters), trim, collapse spaces, ASCII lowercase.
 */
export function normalizeUnitName(name) {
  if (!UNIT_NAME_RE.test(name)) throw new Error("unit name: only ASCII letters, digits, space and hyphen");
  const bytes = Buffer.from(name, "utf8");
  const out = [];
  let space = false;
  for (const b of bytes) {
    if (b === 0x20) { space = out.length > 0; continue; }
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
/** Cluster tag = Config.cluster ("devnet", "localnet"...). Required: it binds the signature to one cluster. */
function clusterTag(cluster) {
  if (typeof cluster !== "string" || !/^[a-z0-9-]{1,16}$/.test(cluster)) throw new Error("cluster tag required (Config.cluster, e.g. 'devnet')");
  return cluster;
}
/** Reads the cluster tag stored in Config (use it for evmFarePayload/evmSmsPayload). */
export async function fetchCluster(program) { return (await program.account.config.fetch(CONFIG)).cluster; }
/** Payload the rider signs to pay `fares` on `unit` (all numbers in decimal ASCII). */
export function evmFarePayload({ cluster, pass, unit, fares, nonce, expiry, programId = PROGRAM_ID }) {
  return `PASAJE v1|${clusterTag(cluster)}|${programId.toBase58()}|${new PublicKey(pass).toBase58()}|${new PublicKey(unit).toBase58()}|${fares}|${nonce}|${expiry}`;
}
/** Payload to set the SMS delegate (delegate = 11111111111111111111111111111111 with max 0 revokes). */
export function evmSmsPayload({ cluster, pass, delegate, maxFaresPerDay, nonce, expiry, programId = PROGRAM_ID }) {
  return `PASAJE v1|${clusterTag(cluster)}|${programId.toBase58()}|${new PublicKey(pass).toBase58()}|SMS|${new PublicKey(delegate).toBase58()}|${maxFaresPerDay}|${nonce}|${expiry}`;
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

function ref16(r) { return Array.from(Buffer.concat([Buffer.from(r ?? ""), Buffer.alloc(16)]).subarray(0, 16)); }
function ref32(r) { return Array.from(Buffer.concat([Buffer.from(r ?? ""), Buffer.alloc(32)]).subarray(0, 32)); }

/** Instruction builders (accountsStrict: no RPC lookups). Each returns Promise<TransactionInstruction>. */
export function builders(program) {
  const m = program.methods;
  const T = TOKEN_PROGRAM_ID, S = SystemProgram.programId, I = SYSVAR_INSTRUCTIONS_PUBKEY;
  const payAccounts = (unitName, driverToken, treasury) => ({
    config: CONFIG, unit: unitPda(unitName), driverToken, treasury, vault: VAULT, tokenProgram: T,
  });
  return {
    /** `admin` must be the program's upgrade authority; `cluster` = "devnet" | "localnet" | ... */
    initConfig: (admin, mint, treasury, { fareBsCents, feeBps, rateAuthority, maxRateAgeS, cluster }) =>
      m.initConfig(new BN(fareBsCents), feeBps, rateAuthority, new BN(maxRateAgeS), clusterTag(cluster))
        .accountsStrict({
          admin, config: CONFIG, rateFeed: RATE, mint, vault: VAULT, treasury, tokenProgram: T, systemProgram: S,
          program: PROGRAM_ID, programData: PROGRAM_DATA,
        }).instruction(),
    updateConfig: (admin, treasury, { fareBsCents, feeBps, maxRateAgeS }) =>
      m.updateConfig(new BN(fareBsCents), feeBps, new BN(maxRateAgeS)).accountsStrict({ admin, config: CONFIG, treasury }).instruction(),
    setRailOperators: (admin, operators) => m.setRailOperators(operators).accountsStrict({ admin, config: CONFIG }).instruction(),
    /** bsPerUsdE4 = Bs per USD x 10^4 (integer). */
    setRate: (rateAuthority, bsPerUsdE4, sourceHash = new Array(32).fill(0)) =>
      m.setRate(new BN(bsPerUsdE4.toString()), Array.from(sourceHash)).accountsStrict({ rateAuthority, config: CONFIG, rateFeed: RATE }).instruction(),
    allowRateJump: (admin) => m.allowRateJump().accountsStrict({ admin, config: CONFIG, rateFeed: RATE }).instruction(),
    setRateAuthority: (admin, rateAuthority) => m.setRateAuthority(rateAuthority).accountsStrict({ admin, config: CONFIG }).instruction(),
    transferAdmin: (admin, newAdmin) => m.transferAdmin(newAdmin).accountsStrict({ admin, config: CONFIG }).instruction(),
    acceptAdmin: (newAdmin) => m.acceptAdmin().accountsStrict({ newAdmin, config: CONFIG }).instruction(),
    setUnitRegistrars: (admin, registrars) => m.setUnitRegistrars(registrars).accountsStrict({ admin, config: CONFIG }).instruction(),
    /** `approver` (admin or an allowlisted unit registrar) must also sign the transaction. */
    registerUnit: (driver, driverToken, name, route, approver) =>
      m.registerUnit(Array.from(unitNameHash(name)), name, route)
        .accountsStrict({ driver, config: CONFIG, unit: unitPda(name), driverToken, systemProgram: S, approver }).instruction(),
    /** Admin only: new driver + payout account (owned by newDriver) + active flag. */
    reassignUnit: (admin, unitName, newDriver, driverToken, active) =>
      m.reassignUnit(active).accountsStrict({ admin, config: CONFIG, unit: unitPda(unitName), newDriver, driverToken }).instruction(),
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
        receipt: railReceiptPda(operator, railRef),
      }).instruction(),
    payFare: (owner, unitName, driverToken, treasury, fares, fareRef) =>
      m.payFare(fares, ref16(fareRef)).accountsStrict({ owner, pass: farePassPda(KIND_SOLANA, owner), ...payAccounts(unitName, driverToken, treasury) }).instruction(),
    /** Returns [secp256k1 ix, pay_fare_evm ix]; `ixIndex` = index of the secp ix in the tx. */
    payFareEvmIxs: async (submitter, ethAddress, unitName, driverToken, treasury, { cluster, fares, nonce, expiry, signature, ixIndex = 0 }) => {
      const pass = farePassPda(KIND_EVM, ethAddress);
      const message = evmFareMessage({ cluster, pass, unit: unitPda(unitName), fares, nonce, expiry });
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
    setSmsDelegateEvmIxs: async (submitter, ethAddress, { cluster, delegate, maxFaresPerDay, nonce, expiry, signature, ixIndex = 0 }) => {
      const pass = farePassPda(KIND_EVM, ethAddress);
      const message = evmSmsMessage({ cluster, pass, delegate, maxFaresPerDay, nonce, expiry });
      return [
        secp256k1Ix({ ethAddress, signature, message, ixIndex }),
        await m.setSmsDelegateEvm(delegate, maxFaresPerDay, new BN(nonce.toString()), new BN(expiry.toString()))
          .accountsStrict({ submitter, pass, instructions: I, config: CONFIG }).instruction(),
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
