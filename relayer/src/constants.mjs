// Fixed addresses, PDAs and instruction schemas the Pasaje relayer checks against.
// Every schema mirrors the real IDL (../anchor/client/pasaje.json); tests/idl-align.test.mjs proves it.
import { createHash } from "node:crypto";
import { PublicKey } from "@solana/web3.js";

export const PROGRAM_ID = new PublicKey(process.env.PASAJE_PROGRAM_ID || "27kAs8SqqeMek7KoZTas5WpDhFtLHCdD6VaXnNhxdTHn");
export const SECP256K1_PROGRAM_ID = new PublicKey("KeccakSecp256k11111111111111111111111111111");
export const COMPUTE_BUDGET_PROGRAM_ID = new PublicKey("ComputeBudget111111111111111111111111111111");
export const TOKEN_PROGRAM_ID = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
export const SYSTEM_PROGRAM_ID = new PublicKey("11111111111111111111111111111111");
export const SYSVAR_INSTRUCTIONS_ID = new PublicKey("Sysvar1nstructions1111111111111111111111111");

const pda = (...seeds) => PublicKey.findProgramAddressSync(seeds, PROGRAM_ID)[0];
export const CONFIG = pda(Buffer.from("config"));
export const RATE = pda(Buffer.from("rate"));
export const VAULT = pda(Buffer.from("vault"));
export const GAS_POOL = pda(Buffer.from("gas_pool"));
export const KIND_SOLANA = 0;
export const KIND_EVM = 1;
/** FarePass PDA = ["farepass", 32-byte Solana key | 20-byte EVM address]; owner32 = the 32-byte owner field. */
export function farePassPda(kind, owner32) {
  const o = Buffer.from(owner32);
  return pda(Buffer.from("farepass"), kind === KIND_EVM ? o.subarray(12) : o);
}
/** FarePass account size: 8 discriminator + INIT_SPACE 122 (rent the program charges the buy_pack payer once). */
export const FARE_PASS_SIZE = 8 + 122;

/** Anchor instruction discriminator: sha256("global:<name>")[0..8]. */
export const disc = (name) => createHash("sha256").update(`global:${name}`).digest().subarray(0, 8);

/**
 * Pasaje instructions the relayer pays the fee for. Admin instructions (init_config, set_rate, register_unit,
 * credit_pack, set_relayers, refill_relayer, ...) are NOT sponsored.
 */
export const SPONSORED = Object.freeze(Object.fromEntries(
  ["buy_pack", "pay_fare", "pay_fare_evm", "sms_pay_fare", "set_sms_delegate", "set_sms_delegate_evm", "revoke_sms_delegate"]
    .map((n) => [n, disc(n)]),
));

const validOwner = (kind, o) => (kind === KIND_SOLANA
  ? o.some((b) => b !== 0)
  : kind === KIND_EVM && o.subarray(0, 12).every((b) => b === 0) && o.subarray(12).some((b) => b !== 0));

/**
 * Exact shape of each sponsored instruction: data = 8-byte discriminator + borsh args; accounts in IDL order.
 * `signer`: "user" = acc[0] is the tx's user signer (keys[1]); "relayer" = acc[0] is the relayer itself (EVM flows:
 * no user signer, the Secp256k1 precompile ix RIGHT BEFORE + the pass's EVM owner check authorise; this is the ONLY
 * place the relayer may appear as an instruction account). `fixed`: position -> address. `derived`: position ->
 * (accounts, data) => address. `writable`: positions the program writes. `args(data, rules)`: returns an error text or null.
 */
const faresArg = (lo, hi) => (d) => (d[8] >= lo && d[8] <= hi ? null : `fares ${d[8]} out of ${lo}..${hi}`);
export const SCHEMAS = Object.freeze({
  // kind u8 + owner [u8;32] + fares u32 ; payer (user) also pays the FarePass rent the first time
  buy_pack: { dataLen: 8 + 1 + 32 + 4, accounts: 8, signer: "user", writable: [0, 1, 3, 4, 5],
    fixed: { 1: CONFIG, 2: RATE, 5: VAULT, 6: TOKEN_PROGRAM_ID, 7: SYSTEM_PROGRAM_ID },
    derived: { 3: (a, d) => farePassPda(d[8], d.subarray(9, 41)) },
    args: (d, rules) => {
      const kind = d[8], owner = Buffer.from(d.subarray(9, 41)), fares = Buffer.from(d).readUInt32LE(41);
      if (!validOwner(kind, owner)) return "invalid pass owner / kind";
      if (fares < 1 || fares > rules.maxPackFares) return `fares ${fares} out of 1..${rules.maxPackFares}`;
      return null;
    } },
  // fares u8 + fare_ref [u8;16]
  pay_fare: { dataLen: 8 + 1 + 16, accounts: 8, signer: "user", writable: [1, 2, 3, 4, 5, 6],
    fixed: { 1: CONFIG, 6: VAULT, 7: TOKEN_PROGRAM_ID }, derived: { 2: (a) => farePassPda(KIND_SOLANA, a[0].toBuffer()) },
    args: faresArg(1, 5) },
  // fares u8 + nonce u64 + expiry i64 ; submitter = relayer
  pay_fare_evm: { dataLen: 8 + 1 + 8 + 8, accounts: 9, signer: "relayer", writable: [1, 2, 3, 4, 5, 6],
    fixed: { 1: CONFIG, 6: VAULT, 7: SYSVAR_INSTRUCTIONS_ID, 8: TOKEN_PROGRAM_ID }, args: faresArg(1, 5) },
  // fares u8 + fare_ref [u8;16] ; signer = the pass's SMS delegate (backend key)
  sms_pay_fare: { dataLen: 8 + 1 + 16, accounts: 8, signer: "user", writable: [1, 2, 3, 4, 5, 6],
    fixed: { 1: CONFIG, 6: VAULT, 7: TOKEN_PROGRAM_ID }, args: faresArg(1, 5) },
  // delegate pubkey + max_fares_per_day u32
  set_sms_delegate: { dataLen: 8 + 32 + 4, accounts: 2, signer: "user", writable: [1],
    derived: { 1: (a) => farePassPda(KIND_SOLANA, a[0].toBuffer()) } },
  // delegate pubkey + max u32 + nonce u64 + expiry i64 ; submitter = relayer
  set_sms_delegate_evm: { dataLen: 8 + 32 + 4 + 8 + 8, accounts: 3, signer: "relayer", writable: [1],
    fixed: { 2: SYSVAR_INSTRUCTIONS_ID } },
  // no args ; signer = pass owner or its delegate
  revoke_sms_delegate: { dataLen: 8, accounts: 2, signer: "user", writable: [1] },
});

export const LAMPORTS_PER_SIGNATURE = 5000;
export const DEFAULT_CU_PER_IX = 200_000;
