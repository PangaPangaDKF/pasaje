// OFFLINE FARE (partial signing + durable nonce, OFFLINE_FIRMA_PARCIAL.md) — the PHONE side.
// Source of truth: api/src/offline-builder.mjs. This file must produce BYTE-IDENTICAL messages, SMS bodies and QR
// payloads for the same inputs (tests/offline-parity.test.mjs imports both and compares the bytes).
//
// Contract with the real API (prepared online, cached on the phone):
//   POST /offline/setup {owner, ts, proof}  -> {owner, program, relayer, treasury, cluster, sms_number?, sms_cost_bs?, slots:[{k, address, value}]}
//                                              (proof = base58 ed25519 signature of setupMessage(owner, ts))
//   GET  /units                             -> {units:[{name, route, active, driver_token, ...}]}  (cached for offline)
//   POST /driver/relay-qr {payload}         -> the driver's page relays the rider's signed QR
//   SMS  "PSJ <unidad> <k> <firma>"         -> messaging provider -> sms-gateway -> POST /offline/redeem
// Message (v0): fee payer = relayer (fixed BEFORE signing), recentBlockhash = the slot's durable nonce value,
//   ix0 = AdvanceNonceAccount(slot, authority = relayer), ix1 = pay_fare(fares = 1, fare_ref = sha256(...)[0..16]).
// Mode "delegate" (EXTERNAL wallet: Phantom/Solflare cannot sign without data): the owner authorised a key kept in this
//   browser as the pass's SMS delegate (set_sms_delegate, once online); ix1 = sms_pay_fare(1, same fare_ref) signed by
//   that delegate on the OWNER's pass. SMS / QR carry "D<k>" instead of "<k>".
import { PublicKey, SystemProgram, TransactionInstruction, TransactionMessage, type Keypair } from "@solana/web3.js";
import { ed25519 } from "@noble/curves/ed25519";
import { sha256 } from "@noble/hashes/sha2";
import { b58decode, b58encode } from "./base58.ts";
import { normalizeUnitName } from "./unit.ts";

export const DEFAULT_PROGRAM_ID = "27kAs8SqqeMek7KoZTas5WpDhFtLHCdD6VaXnNhxdTHn";
export const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const OFFLINE_K = 5; // slots per rider (api K_SLOTS)
export const SMS_MAX = 160;

export interface OfflineSlot {
  k: number;
  address: string; // durable nonce account (authority = relayer)
  value: string; // its current nonce value = the message's recentBlockhash
}
export interface OfflineUnit {
  name: string;
  route?: string;
  driver_token: string;
}
/** "owner" = the pass owner's device key signs pay_fare; "delegate" = the pass's SMS delegate (key in this browser) signs sms_pay_fare. */
export type OfflineMode = "owner" | "delegate";
export interface OfflineKit {
  owner: string;
  mode?: OfflineMode; // absent = "owner" (kits saved before the delegate mode)
  delegate?: string; // mode "delegate": the key in this browser the owner authorised on-chain
  max_per_day?: number; // mode "delegate": the owner's on-chain cap (fares per day)
  program: string;
  relayer: string; // fee payer AND nonce authority
  treasury: string;
  cluster?: string;
  sms_number?: string; // provider number / short code for `PSJ ...`
  sms_cost_bs?: string; // what the provider charges per message, shown before use
  slots: OfflineSlot[];
  units: OfflineUnit[];
  prepared_at?: string;
}

export const setupMessage = (owner: string, ts: number) => `PASAJE offline-setup|${owner}|${ts}`;

export class OfflineError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

const enc = new TextEncoder();
const PAY_FARE_DISC = sha256(enc.encode("global:pay_fare")).subarray(0, 8);
const SMS_PAY_FARE_DISC = sha256(enc.encode("global:sms_pay_fare")).subarray(0, 8);
const UNIT_RE = /^[A-Za-z0-9 -]+$/;

/** EXACTLY api offline-builder normalizeUnit (= lib.rs normalize_name): strict charset, trim, collapse spaces, lowercase. */
export function normalizeUnit(name: string): string {
  const s = String(name ?? "");
  if (!UNIT_RE.test(s)) throw new OfflineError("BAD_UNIT", "unit name: only ASCII letters, digits, space and hyphen");
  const n = s.trim().replace(/ +/g, " ").toLowerCase();
  if (!n || n.length > 32) throw new OfflineError("BAD_UNIT", "unit name empty or longer than 32");
  return n;
}
/** Lenient match key for what the camera/typed field gave ("Unidad 14", "unidad-14"): strict rule first, display rule as fallback. */
function unitKey(name: string): string {
  try {
    return normalizeUnit(name);
  } catch {
    return normalizeUnitName(name);
  }
}

function pdas(programId: string) {
  const pid = new PublicKey(programId);
  const pda = (...seeds: Uint8Array[]) => PublicKey.findProgramAddressSync(seeds, pid)[0];
  return {
    programId: pid,
    config: pda(enc.encode("config")),
    vault: pda(enc.encode("vault")),
    pass: (owner: PublicKey) => pda(enc.encode("farepass"), owner.toBytes()),
    unit: (name: string) => pda(enc.encode("unit"), sha256(enc.encode(normalizeUnit(name)))),
  };
}

/** Deterministic fare_ref of a slot: the same on phone and server, unique per nonce value. */
export function offlineFareRef(nonceAccount: string, nonceValue: string): Uint8Array {
  return sha256(enc.encode(`pasaje-offline|${new PublicKey(nonceAccount).toBase58()}|${nonceValue}`)).subarray(0, 16);
}

export interface OfflineFareInput {
  programId?: string;
  relayer: string;
  rider: string;
  nonceAccount: string;
  nonceValue: string;
  unitName: string;
  driverToken: string;
  treasury: string;
  mode?: OfflineMode;
  delegate?: string;
}

/** The exact v0 message bytes both sides sign / verify (mirror of api buildOfflineFare().bytes). */
export function buildOfflineMessage({ programId = DEFAULT_PROGRAM_ID, relayer, rider, nonceAccount, nonceValue, unitName, driverToken, treasury, mode = "owner", delegate }: OfflineFareInput): Uint8Array {
  if (mode !== "owner" && mode !== "delegate") throw new OfflineError("BAD_MODE", "offline mode must be owner or delegate");
  if (mode === "delegate" && !delegate) throw new OfflineError("NO_DELEGATE", "mode delegate needs the delegate public key");
  const P = pdas(programId);
  const relayerPk = new PublicKey(relayer);
  const riderPk = new PublicKey(rider);
  const signerPk = mode === "delegate" ? new PublicKey(delegate!) : riderPk;
  const noncePk = new PublicKey(nonceAccount);
  const advance = SystemProgram.nonceAdvance({ noncePubkey: noncePk, authorizedPubkey: relayerPk });
  const data = new Uint8Array(8 + 1 + 16);
  data.set(mode === "delegate" ? SMS_PAY_FARE_DISC : PAY_FARE_DISC, 0);
  data[8] = 1;
  data.set(offlineFareRef(noncePk.toBase58(), nonceValue), 9);
  const pay = new TransactionInstruction({
    programId: P.programId,
    keys: [
      { pubkey: signerPk, isSigner: true, isWritable: false },
      { pubkey: P.config, isSigner: false, isWritable: true },
      { pubkey: P.pass(riderPk), isSigner: false, isWritable: true },
      { pubkey: P.unit(unitName), isSigner: false, isWritable: true },
      { pubkey: new PublicKey(driverToken), isSigner: false, isWritable: true },
      { pubkey: new PublicKey(treasury), isSigner: false, isWritable: true },
      { pubkey: P.vault, isSigner: false, isWritable: true },
      { pubkey: new PublicKey(TOKEN_PROGRAM), isSigner: false, isWritable: false },
    ],
    // web3.js types want a Buffer; a Uint8Array serialises identically
    data: data as unknown as Buffer,
  });
  const message = new TransactionMessage({ payerKey: relayerPk, recentBlockhash: String(nonceValue), instructions: [advance, pay] }).compileToV0Message();
  return message.serialize();
}

/** Inputs for one fare from the cached kit. */
export function fareInput(kit: OfflineKit, slot: OfflineSlot, unit: OfflineUnit): OfflineFareInput {
  const base = { programId: kit.program, relayer: kit.relayer, rider: kit.owner, nonceAccount: slot.address, nonceValue: slot.value, unitName: unit.name, driverToken: unit.driver_token, treasury: kit.treasury };
  return kitMode(kit) === "delegate" ? { ...base, mode: "delegate", delegate: kit.delegate } : base;
}
export const kitMode = (kit: OfflineKit): OfflineMode => (kit.mode === "delegate" ? "delegate" : "owner");
/** The key that must sign this kit's fares: the owner (device wallet) or the authorised delegate. */
export const kitSigner = (kit: OfflineKit): string => (kitMode(kit) === "delegate" ? kit.delegate! : kit.owner);

/** Find the cached unit by whatever the camera/typed field gave. */
export function findUnit(kit: OfflineKit, unitName: string): OfflineUnit | null {
  const want = unitKey(unitName);
  return kit.units.find((u) => unitKey(u.name) === want) ?? null;
}

/** Build + sign with the device key, fully offline. One call = one signature (base58). */
export function signOffline(kit: OfflineKit, slot: OfflineSlot, unit: OfflineUnit, key: Keypair): { message: Uint8Array; signature: string } {
  if (key.publicKey.toBase58() !== kitSigner(kit)) {
    throw new OfflineError("WRONG_KEY", kitMode(kit) === "delegate" ? "esta llave no es la autorizada en este teléfono" : "esta llave no es la dueña del plan offline");
  }
  const message = buildOfflineMessage(fareInput(kit, slot, unit));
  return { message, signature: b58encode(ed25519.sign(message, key.secretKey.slice(0, 32))) };
}

// ---------- transports (formats = api offline-builder smsBody / qrPayload) ----------
/** Slot token of SMS / QR: "<k>" (owner mode, the original format) or "D<k>" (delegate mode). */
const slotToken = (k: number, mode: OfflineMode) => `${mode === "delegate" ? "D" : ""}${k}`;
/** ONE SMS to the provider: `PSJ <unidad normalizada> [D]<k> <firma>` (the sender number identifies the enrolled rider). */
export function smsBody(unitName: string, k: number, signature: string, mode: OfflineMode = "owner"): string {
  return `PSJ ${normalizeUnit(unitName)} ${slotToken(k, mode)} ${signature}`;
}
/** Mirror of the sms-gateway parser (sms-gateway/src/offline-cmd.mjs), for tests and the on-screen check. */
export function parseSmsBody(body: string): { unit: string; k: number; signature: string; mode?: "delegate" } | null {
  const t = String(body ?? "");
  if (t.length > 200) return null;
  const m = /^\s*PSJ\s+([A-Za-z0-9 -]{1,32}?)\s+(D?)(\d)\s+([1-9A-HJ-NP-Za-km-z]{80,90})\s*$/i.exec(t);
  if (!m) return null;
  const sig = b58decode(m[4]);
  return sig && sig.length === 64 ? { unit: m[1].trim().replace(/ +/g, " "), k: Number(m[3]), signature: m[4], ...(m[2] ? { mode: "delegate" as const } : {}) } : null;
}
/** Conservative GSM-7 check: our alphabet is ASCII letters, digits, space and '-', all in the GSM basic set. */
export const isGsm7Safe = (s: string) => /^[A-Za-z0-9 \-]*$/.test(s);
export function smsHref(number: string, body: string): string {
  return `sms:${encodeURIComponent(number)}?body=${encodeURIComponent(body)}`;
}

/** Signed QR the DRIVER scans with his online phone: `PSJ1.<owner>.<unit with spaces as _>.[D]<k>.<signature>`. */
export function qrPayload(owner: string, unitName: string, k: number, signature: string, mode: OfflineMode = "owner"): string {
  return `PSJ1.${new PublicKey(owner).toBase58()}.${normalizeUnit(unitName).replace(/ /g, "_")}.${slotToken(k, mode)}.${signature}`;
}
const isPubkey = (s: string) => {
  const b = s.length >= 32 && s.length <= 44 ? b58decode(s) : null;
  return !!b && b.length === 32 && b58encode(b) === s;
};
/** Mirror of api parseQrPayload: {owner, unit (normalized), k, signature (base58), mode?: "delegate"} or null. */
export function parseQrPayload(s: string): { owner: string; unit: string; k: number; signature: string; mode?: "delegate" } | null {
  const str = String(s ?? "").trim();
  if (str.length > 200) return null;
  const m = /^PSJ1\.([1-9A-HJ-NP-Za-km-z]{32,44})\.([A-Za-z0-9_-]{1,32})\.(D?)(\d)\.([1-9A-HJ-NP-Za-km-z]{64,88})$/.exec(str);
  if (!m) return null;
  const k = Number(m[4]);
  let unit: string;
  try {
    unit = normalizeUnit(m[2].replace(/_/g, " "));
  } catch {
    return null;
  }
  const sig = b58decode(m[5]);
  if (!isPubkey(m[1]) || k >= OFFLINE_K || !sig || sig.length !== 64) return null;
  return { owner: m[1], unit, k, signature: m[5], ...(m[3] ? { mode: "delegate" as const } : {}) };
}

// ---------- local cache (phone) ----------
export interface KVStore {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem?(k: string): void;
}
const kitKey = (owner: string) => `pasaje:offline-kit:${owner}`;
const usedKey = (owner: string) => `pasaje:offline-used:${owner}`;

export function saveKit(s: KVStore, kit: OfflineKit): void {
  s.setItem(kitKey(kit.owner), JSON.stringify(kit));
  s.setItem(usedKey(kit.owner), "[]"); // a fresh setup means fresh nonce values
}
export function loadKit(s: KVStore, owner: string): OfflineKit | null {
  try {
    const raw = s.getItem(kitKey(owner));
    const kit = raw ? (JSON.parse(raw) as OfflineKit) : null;
    // a kit without treasury / driver tokens (older app version) cannot build a valid fare: prepare again;
    // a delegate kit without its delegate key neither
    const ok = kit && kit.treasury && Array.isArray(kit.units) && kit.units.every((u) => u.driver_token) && (kit.mode !== "delegate" || !!kit.delegate);
    return ok ? kit : null;
  } catch {
    return null;
  }
}
/** "Quitar": forget the kit (and its used marks) of this owner on this phone. */
export function clearKit(s: KVStore, owner: string): void {
  if (s.removeItem) {
    s.removeItem(kitKey(owner));
    s.removeItem(usedKey(owner));
  } else {
    s.setItem(kitKey(owner), "");
    s.setItem(usedKey(owner), "[]");
  }
}
/** Slots signed on this phone since the last setup, keyed "k:value" (a renewed slot has a new value and is usable again). */
export const slotId = (slot: OfflineSlot) => `${slot.k}:${slot.value}`;
export function usedSlots(s: KVStore, owner: string): string[] {
  try {
    const v = JSON.parse(s.getItem(usedKey(owner)) || "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}
export function markUsed(s: KVStore, owner: string, slot: OfflineSlot): void {
  const u = new Set(usedSlots(s, owner));
  u.add(slotId(slot));
  s.setItem(usedKey(owner), JSON.stringify([...u]));
}
/** Slots still usable: the server lists only unused ones; minus the ones signed locally since the last setup. */
export function availableSlots(kit: OfflineKit, used: string[]): OfflineSlot[] {
  const u = new Set(used);
  return kit.slots.filter((x) => !u.has(slotId(x)));
}

/** "Pagos offline disponibles: K" */
export const offlineCountText = (k: number) => `Pagos offline disponibles: ${k}`;
