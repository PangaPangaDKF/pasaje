// PASAJE program contract — the ONLY place that knows names, seeds, layouts and discriminators of the `pasaje`
// Anchor program. Binding to the real IDL later is a one-file change: edit LAYOUTS / IX / EVENTS below.
//
// STATUS (2026-11-27): the program lane (pasaje-lane-programa) has NOT committed an IDL yet; only the program id
// in its anchor/Anchor.toml (TRACED). Everything marked "ASSUMED" must be checked against anchor/target/idl/pasaje.json
// once it exists (`alignWithIdl(idl)` reports mismatches of names/discriminators mechanically).
//
// Conventions (Anchor 0.32): ix discriminator = sha256("global:<name>")[0..8]; account = sha256("account:<Name>")[0..8];
// event = sha256("event:<Name>")[0..8], logged as "Program data: <base64(disc + borsh)>".
import { createHash } from "node:crypto";
import * as web3 from "@solana/web3.js";

const { PublicKey, TransactionInstruction, SystemProgram, Secp256k1Program } = web3;
export { web3 };

export const PROGRAM_ID = new PublicKey(process.env.PASAJE_PROGRAM_ID || "27kAs8SqqeMek7KoZTas5WpDhFtLHCdD6VaXnNhxdTHn");
export const TOKEN_PROGRAM_ID = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
export const ATA_PROGRAM_ID = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
export const SYSVAR_INSTRUCTIONS_ID = new PublicKey("Sysvar1nstructions1111111111111111111111111");
export const SECP256K1_PROGRAM_ID = Secp256k1Program.programId;

export const KIND = Object.freeze({ SOLANA: 0, EVM: 1 });
export const MAX_FARES_PER_PAYMENT = 10;
export const MAX_UNIT_NAME_BYTES = 32;
export const EVM_MESSAGE_VERSION = "PASAJE v1";

const sha256 = (data) => createHash("sha256").update(data).digest();
export const ixDisc = (name) => sha256(`global:${name}`).subarray(0, 8);
export const accountDisc = (name) => sha256(`account:${name}`).subarray(0, 8);
export const eventDisc = (name) => sha256(`event:${name}`).subarray(0, 8);

// ---------- unit names ----------
/** "Unidad 14 · Petare–Chacao" style names: strip accents, lowercase, every run of non [a-z0-9] -> one space, trim. */
export function normalizeUnitName(name) {
  const n = String(name ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, " ").trim();
  if (!n) throw new ContractError("BAD_UNIT_NAME", "unit name is empty");
  if (Buffer.byteLength(n) > MAX_UNIT_NAME_BYTES) throw new ContractError("BAD_UNIT_NAME", `unit name longer than ${MAX_UNIT_NAME_BYTES} bytes`);
  return n;
}
export const unitNameHash = (name) => sha256(normalizeUnitName(name));

// ---------- owners ----------
/** owner32: Solana = the 32 pubkey bytes; EVM = 12 zero bytes + 20 address bytes (ABI-style left pad). ASSUMED. */
export function ownerToBytes32(owner, kind) {
  if (kind === KIND.SOLANA) {
    let pk;
    try { pk = new PublicKey(owner); } catch { throw new ContractError("BAD_OWNER", "owner is not a Solana address"); }
    return Buffer.from(pk.toBytes());
  }
  if (kind === KIND.EVM) {
    if (typeof owner !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(owner)) throw new ContractError("BAD_OWNER", "owner is not an EVM address");
    return Buffer.concat([Buffer.alloc(12), Buffer.from(owner.slice(2), "hex")]);
  }
  throw new ContractError("BAD_KIND", "kind must be 0 (Solana) or 1 (EVM)");
}
/** Guess the kind from the owner string (0x… = EVM). */
export const kindOf = (owner) => (typeof owner === "string" && owner.startsWith("0x") ? KIND.EVM : KIND.SOLANA);

// ---------- PDAs ----------
const pda = (...seeds) => PublicKey.findProgramAddressSync(seeds, PROGRAM_ID)[0];
export const configPda = () => pda(Buffer.from("config"));
export const rateFeedPda = () => pda(Buffer.from("rate_feed")); // ASSUMED seed
export const vaultPda = () => pda(Buffer.from("vault")); // ASSUMED seed (token account owned by config)
export const unitPda = (name) => pda(Buffer.from("unit"), unitNameHash(name));
export const farePassPda = (owner, kind) => pda(Buffer.from("farepass"), ownerToBytes32(owner, kind));
export const ataOf = (owner, mint) =>
  PublicKey.findProgramAddressSync([new PublicKey(owner).toBuffer(), TOKEN_PROGRAM_ID.toBuffer(), new PublicKey(mint).toBuffer()], ATA_PROGRAM_ID)[0];

// ---------- borsh (tiny) ----------
const u8 = (n) => Buffer.from([n]);
const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const i64 = (n) => { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(n)); return b; };
const fixed = (buf, len) => { const b = Buffer.from(buf); if (b.length !== len) throw new ContractError("BAD_ARG", `expected ${len} bytes`); return b; };

class Reader {
  constructor(buf) { this.b = Buffer.from(buf); this.o = 0; }
  need(n) { if (this.o + n > this.b.length) throw new ContractError("SHORT_DATA", "account/event data too short"); }
  u8() { this.need(1); return this.b[this.o++]; }
  bool() { return this.u8() !== 0; }
  u16() { this.need(2); const v = this.b.readUInt16LE(this.o); this.o += 2; return v; }
  u64() { this.need(8); const v = this.b.readBigUInt64LE(this.o); this.o += 8; return v; }
  i64() { this.need(8); const v = this.b.readBigInt64LE(this.o); this.o += 8; return v; }
  bytes(n) { this.need(n); const v = this.b.subarray(this.o, this.o + n); this.o += n; return Buffer.from(v); }
  pubkey() { return new PublicKey(this.bytes(32)).toBase58(); }
  string() { const n = this.b.readUInt32LE((this.need(4), this.o)); this.o += 4; return this.bytes(n).toString("utf8"); }
}

// ---------- accounts (ASSUMED layouts; field order = borsh order) ----------
export const LAYOUTS = Object.freeze({
  Unit: [["driver", "pubkey"], ["name_hash", 32], ["active", "bool"], ["rides_total", "u64"], ["bump", "u8"], ["name", "string"], ["route", "string"]],
  FarePass: [["kind", "u8"], ["owner", 32], ["fares", "u64"], ["price_per_fare", "u64"], ["rides_total", "u64"], ["nonce", "u64"], ["bump", "u8"]],
  Config: [["admin", "pubkey"], ["operator", "pubkey"], ["mint", "pubkey"], ["fee_bps", "u16"], ["fare_bs_cents", "u64"], ["paused", "bool"], ["bump", "u8"]],
  RateFeed: [["bs_per_usd_e4", "u64"], ["updated_at", "i64"], ["max_age_s", "i64"]],
});

function readFields(r, fields) {
  const out = {};
  for (const [k, t] of fields) out[k] = typeof t === "number" ? r.bytes(t) : r[t]();
  return out;
}
export function decodeAccount(name, data) {
  const buf = Buffer.from(data);
  if (!buf.subarray(0, 8).equals(accountDisc(name))) throw new ContractError("WRONG_ACCOUNT", `not a ${name} account`);
  return readFields(new Reader(buf.subarray(8)), LAYOUTS[name]);
}
/** Test helper (and doc of the layout): encode an account exactly as decodeAccount reads it. */
export function encodeAccount(name, v) {
  const parts = [accountDisc(name)];
  for (const [k, t] of LAYOUTS[name]) parts.push(encodeField(t, v[k]));
  return Buffer.concat(parts);
}
function encodeField(t, x) {
  if (typeof t === "number") return fixed(x, t);
  switch (t) {
    case "pubkey": return new PublicKey(x).toBuffer();
    case "u8": return u8(x);
    case "bool": return u8(x ? 1 : 0);
    case "u16": { const b = Buffer.alloc(2); b.writeUInt16LE(x); return b; }
    case "u64": return u64(x);
    case "i64": return i64(x);
    case "string": { const s = Buffer.from(String(x), "utf8"); const l = Buffer.alloc(4); l.writeUInt32LE(s.length); return Buffer.concat([l, s]); }
    default: throw new Error(`unknown type ${t}`);
  }
}

// ---------- events ----------
export const EVENTS = Object.freeze({
  PackBought: [["pass", "pubkey"], ["fares", "u64"], ["price_per_fare", "u64"]],
  PackCredited: [["pass", "pubkey"], ["fares", "u64"], ["rail_ref", 32]],
  FarePaid: [["unit", "pubkey"], ["driver", "pubkey"], ["pass", "pubkey"], ["fares", "u64"], ["amount", "u64"], ["ref", 16]],
});
const EVENT_BY_DISC = new Map(Object.keys(EVENTS).map((n) => [eventDisc(n).toString("hex"), n]));
/** Decode one "Program data:" payload; null when it is not a Pasaje event. */
export function decodeEvent(base64) {
  let buf;
  try { buf = Buffer.from(base64, "base64"); } catch { return null; }
  if (buf.length < 8) return null;
  const name = EVENT_BY_DISC.get(buf.subarray(0, 8).toString("hex"));
  if (!name) return null;
  const data = readFields(new Reader(buf.subarray(8)), EVENTS[name]);
  for (const [k, v] of Object.entries(data)) if (Buffer.isBuffer(v)) data[k] = v.toString("hex");
  for (const [k, v] of Object.entries(data)) if (typeof v === "bigint") data[k] = v.toString();
  return { name, data };
}
export function encodeEvent(name, v) {
  const parts = [eventDisc(name)];
  for (const [k, t] of EVENTS[name]) parts.push(encodeField(t, typeof t === "number" && typeof v[k] === "string" ? Buffer.from(v[k], "hex") : v[k]));
  return Buffer.concat(parts).toString("base64");
}

// ---------- instructions (ASSUMED account order; args after the 8-byte discriminator) ----------
const meta = (pubkey, isSigner, isWritable) => ({ pubkey: new PublicKey(pubkey), isSigner, isWritable });
const ix = (name, keys, data) => new TransactionInstruction({ programId: PROGRAM_ID, keys, data: Buffer.concat([ixDisc(name), ...data]) });

export const IX_NAMES = Object.freeze(["buy_pack", "credit_pack", "pay_fare", "pay_fare_evm", "sms_pay_fare"]);

/** buy_pack(fares u64): buyer pays USDC into the vault at the on-chain BCV price; creates the pass if needed (payer = fee payer). */
export function buyPackIx({ buyer, payer, mint, fares }) {
  const pass = farePassPda(buyer, KIND.SOLANA);
  return ix("buy_pack", [
    meta(buyer, true, true), meta(payer, true, true), meta(configPda(), false, false), meta(rateFeedPda(), false, false),
    meta(pass, false, true), meta(ataOf(buyer, mint), false, true), meta(vaultPda(), false, true), meta(mint, false, false),
    meta(TOKEN_PROGRAM_ID, false, false), meta(SystemProgram.programId, false, false),
  ], [u64(fares)]);
}

/** credit_pack(owner32 [32], kind u8, fares u64, rail_ref [32]): operator moves backing USDC into the vault in the same ix (R4). */
export function creditPackIx({ operator, mint, owner, kind, fares, railRef }) {
  const pass = farePassPda(owner, kind);
  return ix("credit_pack", [
    meta(operator, true, true), meta(configPda(), false, false), meta(rateFeedPda(), false, false), meta(pass, false, true),
    meta(ataOf(operator, mint), false, true), meta(vaultPda(), false, true), meta(mint, false, false),
    meta(TOKEN_PROGRAM_ID, false, false), meta(SystemProgram.programId, false, false),
  ], [ownerToBytes32(owner, kind), u8(kind), u64(fares), fixed(railRef, 32)]);
}

/** pay_fare(fares u64, ref [16]): Solana-owned pass, owner signs; relayer is the fee payer only. */
export function payFareIx({ owner, unitName, driver, mint, fares, ref }) {
  return ix("pay_fare", [
    meta(owner, true, false), meta(farePassPda(owner, KIND.SOLANA), false, true), meta(unitPda(unitName), false, true),
    meta(configPda(), false, false), meta(vaultPda(), false, true), meta(ataOf(driver, mint), false, true), meta(TOKEN_PROGRAM_ID, false, false),
  ], [u64(fares), fixed(ref, 16)]);
}

/** pay_fare_evm(fares u64, nonce u64, expiry i64): authorised by the Secp256k1 precompile ix right before it (instructions sysvar). */
export function payFareEvmIx({ evmOwner, unitName, driver, mint, fares, nonce, expiry }) {
  return ix("pay_fare_evm", [
    meta(farePassPda(evmOwner, KIND.EVM), false, true), meta(unitPda(unitName), false, true), meta(configPda(), false, false),
    meta(vaultPda(), false, true), meta(ataOf(driver, mint), false, true), meta(SYSVAR_INSTRUCTIONS_ID, false, false),
    meta(TOKEN_PROGRAM_ID, false, false),
  ], [u64(fares), u64(nonce), i64(expiry)]);
}

/** sms_pay_fare(owner32 [32], kind u8, fares u64, sms_ref [32]): backend delegate within the rider's daily cap (SMS lane). */
export function smsPayFareIx({ delegate, owner, kind, unitName, driver, mint, fares, smsRef }) {
  return ix("sms_pay_fare", [
    meta(delegate, true, false), meta(farePassPda(owner, kind), false, true), meta(unitPda(unitName), false, true),
    meta(configPda(), false, false), meta(vaultPda(), false, true), meta(ataOf(driver, mint), false, true), meta(TOKEN_PROGRAM_ID, false, false),
  ], [ownerToBytes32(owner, kind), u8(kind), u64(fares), fixed(smsRef, 32)]);
}

// ---------- Coco / EVM message ("Coco signs, Solana verifies") ----------
/** The exact text the Coco wallet personal_signs. Base58 for program/pass/unit; decimal n, nonce, expiry (unix s). */
export function evmFareMessage({ pass, unit, fares, nonce, expiry }) {
  return [EVM_MESSAGE_VERSION, PROGRAM_ID.toBase58(), new PublicKey(pass).toBase58(), new PublicKey(unit).toBase58(),
    String(fares), String(nonce), String(expiry)].join("|");
}
/** EIP-191 personal_sign bytes: "\x19Ethereum Signed Message:\n" + byteLength + message. The precompile keccaks these bytes. */
export function personalSignBytes(message) {
  const m = Buffer.from(message, "utf8");
  return Buffer.concat([Buffer.from(`\x19Ethereum Signed Message:\n${m.length}`, "utf8"), m]);
}
/** Secp256k1 precompile ix for a 65-byte r||s||v personal_sign signature. */
export function secp256k1VerifyIx({ evmOwner, message, signature65 }) {
  const sig = Buffer.from(signature65);
  if (sig.length !== 65) throw new ContractError("BAD_SIGNATURE", "signature must be 65 bytes");
  let v = sig[64];
  if (v >= 27) v -= 27;
  if (v !== 0 && v !== 1) throw new ContractError("BAD_SIGNATURE", "bad recovery id");
  return Secp256k1Program.createInstructionWithEthAddress({
    ethAddress: evmOwner.slice(2), message: personalSignBytes(message), signature: sig.subarray(0, 64), recoveryId: v,
  });
}

// ---------- IDL alignment ----------
/** Mechanical check against a real Anchor IDL: which of our names/discriminators differ. [] = aligned. */
export function alignWithIdl(idl) {
  const issues = [];
  const byName = (arr) => new Map((arr ?? []).map((x) => [x.name, x]));
  const ixs = byName(idl?.instructions), evs = byName(idl?.events), accs = byName(idl?.accounts);
  if (idl?.address && idl.address !== PROGRAM_ID.toBase58()) issues.push(`program id ${idl.address} != ${PROGRAM_ID.toBase58()}`);
  for (const n of IX_NAMES) {
    const x = ixs.get(n);
    if (!x) issues.push(`instruction ${n} missing`);
    else if (x.discriminator && !Buffer.from(x.discriminator).equals(ixDisc(n))) issues.push(`instruction ${n} discriminator differs`);
  }
  for (const n of Object.keys(EVENTS)) if (!evs.has(n)) issues.push(`event ${n} missing`);
  for (const n of Object.keys(LAYOUTS)) if (!accs.has(n)) issues.push(`account ${n} missing`);
  return issues;
}

export class ContractError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
