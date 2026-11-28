// PASAJE program contract — the ONLY place in the API/notifier that knows names, seeds, layouts and discriminators of
// the `pasaje` Anchor program. BOUND to the real IDL (2026-11-27): everything below is read from
// anchor/client/pasaje.json (the IDL the program lane built from programs/pasaje/src/lib.rs); nothing is assumed.
//   - account / event layouts and instruction args  -> decoded/encoded generically from the IDL `types`
//   - instruction account order, signer and writable -> the IDL `instructions[].accounts`
//   - discriminators                                  -> the IDL (alignWithIdl re-derives them with sha256 and compares)
// The API tests prove byte-identity against the program lane's own client (anchor/client/index.mjs `builders`).
//
// Seeds (lib.rs): config ["config"], rate ["rate"], vault ["vault"], gas pool ["gas_pool"],
// unit ["unit", sha256(normalized name)], pass ["farepass", 32-byte Solana key | 20-byte EVM address].
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as web3 from "@solana/web3.js";

const { PublicKey, TransactionInstruction, SystemProgram } = web3;
export { web3 };

const here = path.dirname(fileURLToPath(import.meta.url));
export const IDL_PATH = process.env.PASAJE_IDL || path.join(here, "..", "..", "anchor", "client", "pasaje.json");
export const IDL = JSON.parse(readFileSync(IDL_PATH, "utf8"));

export const PROGRAM_ID = new PublicKey(process.env.PASAJE_PROGRAM_ID || IDL.address);
export const TOKEN_PROGRAM_ID = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
export const ATA_PROGRAM_ID = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
export const SYSVAR_INSTRUCTIONS_ID = new PublicKey("Sysvar1nstructions1111111111111111111111111");
export const SECP256K1_PROGRAM_ID = new PublicKey("KeccakSecp256k11111111111111111111111111111");

export const KIND = Object.freeze({ SOLANA: 0, EVM: 1 });
/** lib.rs MAX_FARES_PER_TX / MAX_FARES_PER_PACK / MAX_NAME_LEN. */
export const MAX_FARES_PER_PAYMENT = 5;
export const MAX_FARES_PER_PACK = 1000;
export const MAX_UNIT_NAME_BYTES = 32;
export const EVM_MESSAGE_VERSION = "PASAJE v1";
/** 8 + FarePass::INIT_SPACE 187 (1+32+5*8+32+4+8+4+1+4*16+1, lib.rs 0.2). Rent the first buy_pack pays from `payer`. */
export const FAREPASS_SPACE = 195;

const sha256 = (data) => createHash("sha256").update(data).digest();
export const ixDisc = (name) => sha256(`global:${name}`).subarray(0, 8);
export const accountDisc = (name) => sha256(`account:${name}`).subarray(0, 8);
export const eventDisc = (name) => sha256(`event:${name}`).subarray(0, 8);

export class ContractError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

// ---------- unit names (same normalisation as lib.rs normalize_name) ----------
/** lib.rs 0.2: strict charset [A-Za-z0-9 -] (anything else refused), trim, collapse spaces, ASCII lowercase. */
export const UNIT_NAME_RE = /^[A-Za-z0-9 -]+$/;
export function normalizeUnitName(name) {
  const str = String(name ?? "");
  if (!UNIT_NAME_RE.test(str)) throw new ContractError("BAD_UNIT_NAME", "unit name: only ASCII letters, digits, space and hyphen");
  const raw = Buffer.from(str, "utf8");
  if (raw.length > MAX_UNIT_NAME_BYTES) throw new ContractError("BAD_UNIT_NAME", `unit name longer than ${MAX_UNIT_NAME_BYTES} bytes`);
  const out = [];
  let space = false;
  for (const b of raw) {
    if (b === 0x20) { space = out.length > 0; continue; }
    if (space) { out.push(0x20); space = false; }
    out.push(b >= 0x41 && b <= 0x5a ? b + 32 : b);
  }
  if (!out.length) throw new ContractError("BAD_UNIT_NAME", "unit name is empty");
  return Buffer.from(out).toString("utf8");
}
export const unitNameHash = (name) => sha256(Buffer.from(normalizeUnitName(name), "utf8"));

// ---------- owners ----------
/** owner [u8;32]: Solana = the 32 key bytes; EVM = 12 zero bytes + the 20 address bytes (lib.rs check_owner). */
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
export const rateFeedPda = () => pda(Buffer.from("rate"));
export const vaultPda = () => pda(Buffer.from("vault"));
export const gasPoolPda = () => pda(Buffer.from("gas_pool"));
export const BPF_LOADER_UPGRADEABLE = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
export const programDataPda = () => PublicKey.findProgramAddressSync([PROGRAM_ID.toBuffer()], BPF_LOADER_UPGRADEABLE)[0];
/** Idempotency receipt of a rail deposit (credit_pack): ["rail_ref", operator, rail_ref(32)]. */
export const railReceiptPda = (operator, railRef) => pda(Buffer.from("rail_ref"), new PublicKey(operator).toBuffer(), Buffer.concat([Buffer.from(railRef ?? []), Buffer.alloc(32)]).subarray(0, 32));
export const unitPda = (name) => pda(Buffer.from("unit"), unitNameHash(name));
/** ["farepass", seed]: seed = 32 bytes (Solana) or the 20-byte address (EVM): lib.rs owner_seed. */
export function farePassPda(owner, kind) {
  const b = ownerToBytes32(owner, kind);
  return pda(Buffer.from("farepass"), kind === KIND.EVM ? b.subarray(12) : b);
}
export const ataOf = (owner, mint) =>
  PublicKey.findProgramAddressSync([new PublicKey(owner).toBuffer(), TOKEN_PROGRAM_ID.toBuffer(), new PublicKey(mint).toBuffer()], ATA_PROGRAM_ID)[0];

// ---------- borsh codec driven by the IDL types ----------
const TYPES = new Map((IDL.types ?? []).map((t) => [t.name, t]));
const INTS = { u8: 1, u16: 2, u32: 4, u64: 8, i64: 8 };

class Reader {
  constructor(buf) { this.b = Buffer.from(buf); this.o = 0; }
  need(n) { if (this.o + n > this.b.length) throw new ContractError("SHORT_DATA", "account/event data too short"); }
  take(n) { this.need(n); const v = this.b.subarray(this.o, this.o + n); this.o += n; return Buffer.from(v); }
}
function readType(r, t) {
  if (typeof t === "string") {
    switch (t) {
      case "u8": return r.take(1)[0];
      case "bool": return r.take(1)[0] !== 0;
      case "u16": return r.take(2).readUInt16LE(0);
      case "u32": return r.take(4).readUInt32LE(0);
      case "u64": return r.take(8).readBigUInt64LE(0);
      case "i64": return r.take(8).readBigInt64LE(0);
      case "pubkey": return new PublicKey(r.take(32)).toBase58();
      case "string": { const n = r.take(4).readUInt32LE(0); return r.take(n).toString("utf8"); }
      default: throw new ContractError("IDL_TYPE", `unsupported IDL type ${t}`);
    }
  }
  if (t.array) {
    const [inner, n] = t.array;
    if (inner === "u8") return r.take(n);
    return Array.from({ length: n }, () => readType(r, inner));
  }
  if (t.vec) { const n = r.take(4).readUInt32LE(0); return Array.from({ length: n }, () => readType(r, t.vec)); }
  if (t.option) return r.take(1)[0] ? readType(r, t.option) : null;
  if (t.defined) return readStruct(r, t.defined.name ?? t.defined);
  throw new ContractError("IDL_TYPE", `unsupported IDL type ${JSON.stringify(t)}`);
}
function readStruct(r, name) {
  const def = TYPES.get(name);
  if (!def || def.type.kind !== "struct") throw new ContractError("IDL_TYPE", `no struct ${name} in the IDL`);
  const out = {};
  for (const f of def.type.fields) out[f.name] = readType(r, f.type);
  return out;
}
function writeType(t, x, label) {
  const bad = (why) => { throw new ContractError("BAD_ARG", `${label}: ${why}`); };
  if (typeof t === "string") {
    if (t in INTS) {
      let v;
      try { v = BigInt(x?.toString?.() ?? x); } catch { bad("not an integer"); }
      const b = Buffer.alloc(INTS[t]);
      const max = t === "i64" ? (1n << 63n) - 1n : (1n << BigInt(8 * INTS[t])) - 1n;
      const min = t === "i64" ? -(1n << 63n) : 0n;
      if (v < min || v > max) bad(`${v} out of range for ${t}`);
      if (t === "u8") b[0] = Number(v); else if (t === "u16") b.writeUInt16LE(Number(v)); else if (t === "u32") b.writeUInt32LE(Number(v));
      else if (t === "u64") b.writeBigUInt64LE(v); else b.writeBigInt64LE(v);
      return b;
    }
    if (t === "bool") return Buffer.from([x ? 1 : 0]);
    if (t === "pubkey") { try { return new PublicKey(x).toBuffer(); } catch { bad("not a public key"); } }
    if (t === "string") { const s = Buffer.from(String(x), "utf8"); const l = Buffer.alloc(4); l.writeUInt32LE(s.length); return Buffer.concat([l, s]); }
    bad(`unsupported type ${t}`);
  }
  if (t.array) {
    const [inner, n] = t.array;
    if (inner === "u8") {
      const b = typeof x === "string" ? Buffer.from(x, "hex") : Buffer.from(x ?? []);
      if (b.length !== n) bad(`expected ${n} bytes, got ${b.length}`);
      return b;
    }
    if (!Array.isArray(x) || x.length !== n) bad(`expected array of ${n}`);
    return Buffer.concat(x.map((v, i) => writeType(inner, v, `${label}[${i}]`)));
  }
  if (t.vec) {
    if (!Array.isArray(x)) bad("expected an array");
    const l = Buffer.alloc(4); l.writeUInt32LE(x.length);
    return Buffer.concat([l, ...x.map((v, i) => writeType(t.vec, v, `${label}[${i}]`))]);
  }
  if (t.defined) {
    const def = TYPES.get(t.defined.name ?? t.defined);
    if (!def) bad(`no type ${t.defined.name ?? t.defined} in the IDL`);
    return Buffer.concat(def.type.fields.map((f) => writeType(f.type, x?.[f.name], `${label}.${f.name}`)));
  }
  bad(`unsupported type ${JSON.stringify(t)}`);
}

// ---------- accounts ----------
export const ACCOUNT_NAMES = Object.freeze((IDL.accounts ?? []).map((a) => a.name));
const ACCOUNT_DISC = new Map((IDL.accounts ?? []).map((a) => [a.name, Buffer.from(a.discriminator)]));

/** Decode an Anchor account by its IDL name ("Config", "FarePass", "Unit", "RateFeed", "GasPool"). Field names = IDL (snake_case). */
export function decodeAccount(name, data) {
  const disc = ACCOUNT_DISC.get(name);
  if (!disc) throw new ContractError("WRONG_ACCOUNT", `unknown account ${name}`);
  const buf = Buffer.from(data ?? []);
  if (buf.length < 8 || !buf.subarray(0, 8).equals(disc)) throw new ContractError("WRONG_ACCOUNT", `not a ${name} account`);
  return readStruct(new Reader(buf.subarray(8)), name);
}
/** The 8-byte Anchor discriminator of an account type (for getProgramAccounts memcmp filters). */
export function accountDiscriminator(name) {
  const disc = ACCOUNT_DISC.get(name);
  if (!disc) throw new ContractError("WRONG_ACCOUNT", `unknown account ${name}`);
  return Buffer.from(disc);
}
/** Encode an account exactly as the program stores it (tests / offline fixtures). Every IDL field is required. */
export function encodeAccount(name, v) {
  const disc = ACCOUNT_DISC.get(name);
  if (!disc) throw new ContractError("WRONG_ACCOUNT", `unknown account ${name}`);
  return Buffer.concat([disc, writeType({ defined: { name } }, v, name)]);
}

// ---------- events ----------
const EVENT_BY_DISC = new Map((IDL.events ?? []).map((e) => [Buffer.from(e.discriminator).toString("hex"), e.name]));
const EVENT_DISC = new Map((IDL.events ?? []).map((e) => [e.name, Buffer.from(e.discriminator)]));
export const EVENT_NAMES = Object.freeze([...EVENT_DISC.keys()]);

const jsonable = (v) => {
  if (Buffer.isBuffer(v)) return v.toString("hex");
  if (typeof v === "bigint") return v.toString();
  if (Array.isArray(v)) return v.map(jsonable);
  return v;
};
/** Decode one "Program data:" payload; null when it is not a Pasaje event. u64 -> decimal string, [u8;N] -> hex. */
export function decodeEvent(base64) {
  let buf;
  try { buf = Buffer.from(String(base64), "base64"); } catch { return null; }
  if (buf.length < 8) return null;
  const name = EVENT_BY_DISC.get(buf.subarray(0, 8).toString("hex"));
  if (!name) return null;
  let raw;
  try { raw = readStruct(new Reader(buf.subarray(8)), name); } catch { return null; }
  const data = {};
  for (const [k, v] of Object.entries(raw)) data[k] = jsonable(v);
  return { name, data };
}
/** Test helper: encode an event as the program logs it (base64 of disc + borsh). */
export function encodeEvent(name, v) {
  const disc = EVENT_DISC.get(name);
  if (!disc) throw new ContractError("WRONG_EVENT", `unknown event ${name}`);
  return Buffer.concat([disc, writeType({ defined: { name } }, v, name)]).toString("base64");
}

// ---------- instructions (IDL account order, signer/writable flags and arg layout) ----------
const IX = new Map((IDL.instructions ?? []).map((x) => [x.name, x]));
export const IX_NAMES = Object.freeze(["buy_pack", "credit_pack", "pay_fare", "pay_fare_evm", "sms_pay_fare", "set_sms_delegate", "set_sms_delegate_evm", "revoke_sms_delegate"]);

/**
 * Generic builder: `args` keyed by IDL arg names, `accounts` keyed by IDL account names (snake_case).
 * A missing or unknown account is an error (no silent defaults).
 */
export function buildIx(name, args, accounts) {
  const def = IX.get(name);
  if (!def) throw new ContractError("UNKNOWN_IX", `instruction ${name} is not in the IDL`);
  const extra = Object.keys(accounts).filter((k) => !def.accounts.some((a) => a.name === k));
  if (extra.length) throw new ContractError("BAD_ACCOUNTS", `${name}: unknown accounts ${extra.join(", ")}`);
  const keys = def.accounts.map((a) => {
    const v = a.address ?? accounts[a.name];
    if (v === undefined || v === null) throw new ContractError("BAD_ACCOUNTS", `${name}: missing account ${a.name}`);
    return { pubkey: new PublicKey(v), isSigner: !!a.signer, isWritable: !!a.writable };
  });
  const data = Buffer.concat([Buffer.from(def.discriminator), ...def.args.map((a) => writeType(a.type, args[a.name], `${name}.${a.name}`))]);
  return new TransactionInstruction({ programId: PROGRAM_ID, keys, data });
}

const ref = (r, n) => Buffer.concat([Buffer.from(r ?? []), Buffer.alloc(n)]).subarray(0, n);
const payAccounts = ({ unitName, driverToken, treasury }) => ({
  config: configPda(), unit: unitPda(unitName), driver_token: driverToken, treasury, vault: vaultPda(), token_program: TOKEN_PROGRAM_ID,
});

/** buy_pack(kind, owner, fares): `payer` signs, pays the USDC from `payerToken` (and the pass rent the first time). */
export function buyPackIx({ payer, payerToken, kind, owner, fares }) {
  return buildIx("buy_pack", { kind, owner: ownerToBytes32(owner, kind), fares }, {
    payer, config: configPda(), rate_feed: rateFeedPda(), pass: farePassPda(owner, kind), payer_token: payerToken,
    vault: vaultPda(), token_program: TOKEN_PROGRAM_ID, system_program: SystemProgram.programId,
  });
}
/** credit_pack(kind, owner, fares, rail_ref): allowlisted operator moves backing USDC from ITS token account (R4). */
export function creditPackIx({ operator, operatorToken, mint, kind, owner, fares, railRef }) {
  return buildIx("credit_pack", { kind, owner: ownerToBytes32(owner, kind), fares, rail_ref: ref(railRef, 32) }, {
    operator, config: configPda(), rate_feed: rateFeedPda(), pass: farePassPda(owner, kind), operator_token: operatorToken ?? ataOf(operator, mint),
    vault: vaultPda(), token_program: TOKEN_PROGRAM_ID, system_program: SystemProgram.programId, receipt: railReceiptPda(operator, ref(railRef, 32)),
  });
}
/** pay_fare(fares, fare_ref): Solana-owned pass, the owner signs; the relayer is only the fee payer. */
export function payFareIx({ owner, unitName, driverToken, treasury, fares, ref: fareRef }) {
  return buildIx("pay_fare", { fares, fare_ref: ref(fareRef, 16) }, {
    owner, pass: farePassPda(owner, KIND.SOLANA), ...payAccounts({ unitName, driverToken, treasury }),
  });
}
/** pay_fare_evm(fares, nonce, expiry): `submitter` = the relayer (the only signer); needs the secp256k1 ix RIGHT BEFORE it. */
export function payFareEvmIx({ submitter, evmOwner, unitName, driverToken, treasury, fares, nonce, expiry }) {
  return buildIx("pay_fare_evm", { fares, nonce, expiry }, {
    submitter, pass: farePassPda(evmOwner, KIND.EVM), instructions: SYSVAR_INSTRUCTIONS_ID, ...payAccounts({ unitName, driverToken, treasury }),
  });
}
/** sms_pay_fare(fares, fare_ref): the pass's SMS delegate signs, within the owner's daily cap. */
export function smsPayFareIx({ delegate, pass, unitName, driverToken, treasury, fares, ref: fareRef }) {
  return buildIx("sms_pay_fare", { fares, fare_ref: ref(fareRef, 16) }, { delegate, pass, ...payAccounts({ unitName, driverToken, treasury }) });
}
export function setSmsDelegateIx({ owner, delegate, maxFaresPerDay }) {
  return buildIx("set_sms_delegate", { delegate, max_fares_per_day: maxFaresPerDay }, { owner, pass: farePassPda(owner, KIND.SOLANA) });
}
/** set_sms_delegate_evm: relayer submits; secp256k1 ix RIGHT BEFORE (message = evmSmsMessage). */
export function setSmsDelegateEvmIx({ submitter, evmOwner, delegate, maxFaresPerDay, nonce, expiry }) {
  return buildIx("set_sms_delegate_evm", { delegate, max_fares_per_day: maxFaresPerDay, nonce, expiry }, {
    submitter, pass: farePassPda(evmOwner, KIND.EVM), instructions: SYSVAR_INSTRUCTIONS_ID, config: configPda(),
  });
}
export function revokeSmsDelegateIx({ signer, pass }) {
  return buildIx("revoke_sms_delegate", {}, { signer, pass });
}

// ---------- Coco / EVM message ("Coco signs, Solana verifies") ----------
const CLUSTER_RE = /^[a-z0-9-]{1,16}$/;
function clusterTag(cluster) {
  if (typeof cluster !== "string" || !CLUSTER_RE.test(cluster)) throw new ContractError("BAD_CLUSTER", "cluster tag required (Config.cluster, e.g. 'devnet')");
  return cluster;
}
/** lib.rs 0.2 pay_fare_evm: "PASAJE v1|<cluster>|<program>|<pass>|<unit>|<fares>|<nonce>|<expiry>" (cluster = Config.cluster). */
export function evmFareMessage({ cluster, pass, unit, fares, nonce, expiry }) {
  return [EVM_MESSAGE_VERSION, clusterTag(cluster), PROGRAM_ID.toBase58(), new PublicKey(pass).toBase58(), new PublicKey(unit).toBase58(),
    String(fares), String(nonce), String(expiry)].join("|");
}
/** lib.rs 0.2 set_sms_delegate_evm: "PASAJE v1|<cluster>|<program>|<pass>|SMS|<delegate>|<max>|<nonce>|<expiry>". */
export function evmSmsMessage({ cluster, pass, delegate, maxFaresPerDay, nonce, expiry }) {
  return [EVM_MESSAGE_VERSION, clusterTag(cluster), PROGRAM_ID.toBase58(), new PublicKey(pass).toBase58(), "SMS",
    new PublicKey(delegate).toBase58(), String(maxFaresPerDay), String(nonce), String(expiry)].join("|");
}
/** EIP-191 personal_sign bytes: "\x19Ethereum Signed Message:\n" + byteLength + message. */
export function personalSignBytes(message) {
  const m = Buffer.from(message, "utf8");
  return Buffer.concat([Buffer.from(`\x19Ethereum Signed Message:\n${m.length}`, "utf8"), m]);
}
/**
 * Secp256k1 precompile ix, one signature, everything inline, laid out exactly like anchor/client secp256k1Ix:
 * count=1 | sig_off u16=32, sig_ix | eth_off u16=12, eth_ix | msg_off u16=97, msg_len u16, msg_ix | eth(20) @12 | sig(64)+rec @32 | msg @97.
 * `ixIndex` = the index of THIS instruction in the transaction (the program requires it right before pay_fare_evm).
 */
export function secp256k1VerifyIx({ evmOwner, message, signature65, ixIndex = 0 }) {
  const sig = Buffer.from(signature65);
  if (sig.length !== 65) throw new ContractError("BAD_SIGNATURE", "signature must be 65 bytes");
  let v = sig[64];
  if (v >= 27) v -= 27;
  if (v !== 0 && v !== 1) throw new ContractError("BAD_SIGNATURE", "bad recovery id");
  const eth = ownerToBytes32(evmOwner, KIND.EVM).subarray(12);
  const msg = personalSignBytes(message);
  const ETH_OFF = 12, SIG_OFF = 32, MSG_OFF = 97;
  const d = Buffer.alloc(MSG_OFF + msg.length);
  d[0] = 1;
  d.writeUInt16LE(SIG_OFF, 1); d[3] = ixIndex;
  d.writeUInt16LE(ETH_OFF, 4); d[6] = ixIndex;
  d.writeUInt16LE(MSG_OFF, 7); d.writeUInt16LE(msg.length, 9); d[11] = ixIndex;
  eth.copy(d, ETH_OFF);
  sig.copy(d, SIG_OFF, 0, 64); d[SIG_OFF + 64] = v;
  msg.copy(d, MSG_OFF);
  return new TransactionInstruction({ programId: SECP256K1_PROGRAM_ID, keys: [], data: d });
}

// ---------- IDL alignment ----------
/**
 * Mechanical check of THIS module against an IDL (default: the one it loaded): program id, every instruction the API
 * builds exists with a discriminator == sha256("global:<name>") and exactly the account names the builders pass,
 * and the accounts/events it decodes exist with matching discriminators. [] = aligned.
 */
export function alignWithIdl(idl = IDL) {
  const issues = [];
  const byName = (arr) => new Map((arr ?? []).map((x) => [x.name, x]));
  const ixs = byName(idl?.instructions), evs = byName(idl?.events), accs = byName(idl?.accounts);
  if (idl?.address !== PROGRAM_ID.toBase58()) issues.push(`program id ${idl?.address} != ${PROGRAM_ID.toBase58()}`);
  const BUILT = {
    buy_pack: ["payer", "config", "rate_feed", "pass", "payer_token", "vault", "token_program", "system_program"],
    credit_pack: ["operator", "config", "rate_feed", "pass", "operator_token", "vault", "token_program", "system_program", "receipt"],
    pay_fare: ["owner", "config", "pass", "unit", "driver_token", "treasury", "vault", "token_program"],
    pay_fare_evm: ["submitter", "config", "pass", "unit", "driver_token", "treasury", "vault", "instructions", "token_program"],
    sms_pay_fare: ["delegate", "config", "pass", "unit", "driver_token", "treasury", "vault", "token_program"],
    set_sms_delegate: ["owner", "pass"],
    set_sms_delegate_evm: ["submitter", "pass", "instructions", "config"],
    revoke_sms_delegate: ["signer", "pass"],
  };
  for (const n of IX_NAMES) {
    const x = ixs.get(n);
    if (!x) { issues.push(`instruction ${n} missing`); continue; }
    if (!x.discriminator || !Buffer.from(x.discriminator).equals(ixDisc(n))) issues.push(`instruction ${n} discriminator differs`);
    const names = (x.accounts ?? []).map((a) => a.name).join(",");
    if (names !== BUILT[n].join(",")) issues.push(`instruction ${n} accounts ${names} != ${BUILT[n].join(",")}`);
  }
  for (const n of ["FarePaid", "PackBought", "PackCredited"]) {
    const e = evs.get(n);
    if (!e) issues.push(`event ${n} missing`);
    else if (!Buffer.from(e.discriminator).equals(eventDisc(n))) issues.push(`event ${n} discriminator differs`);
  }
  for (const n of ["Config", "FarePass", "Unit", "RateFeed", "GasPool"]) {
    const a = accs.get(n);
    if (!a) issues.push(`account ${n} missing`);
    else if (!Buffer.from(a.discriminator).equals(accountDisc(n))) issues.push(`account ${n} discriminator differs`);
  }
  return issues;
}
