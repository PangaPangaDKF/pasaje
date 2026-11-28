// OFFLINE FARE (partial signing + durable nonce, OFFLINE_FIRMA_PARCIAL.md). Pure and isomorphic: the browser uses it to
// build + sign with NO internet, and a server (web/scripts/demo-stack.mjs today, api/src/offline-builder.mjs when the
// integration lane ships it) uses the SAME function to rebuild the identical bytes and verify the rider's signature.
//
// Contract the web expects from the API (prepared online, cached on the phone):
//   POST /offline/setup {owner, ts, proof, phone?}  -> OfflineKit   (proof = base58 ed25519 sig of setupMessage(owner, ts))
//   GET  /offline/slots/:owner                      -> OfflineKit
//   POST /offline/redeem {payload}                  -> {ok, signature?, simulated?, unit_name?, fares_after?}
// OfflineKit.units[].fare_ix is the exact pay_fare instruction for THAT unit and THIS owner (n = 1), built by the server
// from the program contract; the phone never invents accounts. Message = [AdvanceNonce(slot, authority = relayer),
// fare_ix], fee payer = relayer (fixed BEFORE signing), recentBlockhash = the slot's nonce value (durable: no expiry).
import { PublicKey, SystemProgram, Transaction, TransactionInstruction, type Keypair } from "@solana/web3.js";
import { Buffer } from "buffer";
import { b58decode, b58encode } from "./base58.ts";
import { unitSlug, normalizeUnitName } from "./unit.ts";
import { b64ToBytes } from "./tx.ts";

export interface OfflineSlot {
  k: number;
  nonce_account: string;
  nonce_value: string;
  used?: boolean;
}
export interface FareIxTemplate {
  program_id: string;
  keys: { pubkey: string; is_signer: boolean; is_writable: boolean }[];
  data_b64: string;
}
export interface OfflineUnit {
  name: string;
  route?: string;
  fare_ix: FareIxTemplate;
}
export interface OfflineKit {
  owner: string;
  program: string;
  relayer: string; // fee payer AND nonce authority
  sms_number?: string; // provider short code / number for `PSJ ...`
  sms_cost_bs?: string; // what the provider charges per message, shown before the first use
  slots: OfflineSlot[];
  units: OfflineUnit[];
  simulated?: boolean;
  prepared_at?: string;
}

export const SMS_MAX = 160;
export const setupMessage = (owner: string, ts: number) => `PASAJE offline-setup|${owner}|${ts}`;

export class OfflineError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/** Find the cached unit by whatever the camera/typed field gave (name or slug). */
export function findUnit(kit: OfflineKit, unitName: string): OfflineUnit | null {
  const want = normalizeUnitName(unitName);
  return kit.units.find((u) => normalizeUnitName(u.name) === want) ?? null;
}

/** Check the server's template before signing it: right program, the owner is the only user signer, relayer not a signer. */
export function checkTemplate(kit: OfflineKit, fare: FareIxTemplate): void {
  if (fare.program_id !== kit.program) throw new OfflineError("BAD_TEMPLATE", "la instrucción no es del programa Pasaje");
  const signers = fare.keys.filter((k) => k.is_signer).map((k) => k.pubkey);
  if (signers.length !== 1 || signers[0] !== kit.owner) throw new OfflineError("BAD_TEMPLATE", "la instrucción pide firmas que no son tuyas");
  if (fare.keys.some((k) => k.pubkey === kit.relayer && k.is_writable)) throw new OfflineError("BAD_TEMPLATE", "la instrucción toca la cuenta del relayer");
}

function offlineTx(kit: Pick<OfflineKit, "relayer">, slot: OfflineSlot, fare: FareIxTemplate): Transaction {
  const relayer = new PublicKey(kit.relayer);
  const tx = new Transaction({ feePayer: relayer, recentBlockhash: slot.nonce_value });
  tx.add(SystemProgram.nonceAdvance({ noncePubkey: new PublicKey(slot.nonce_account), authorizedPubkey: relayer }));
  tx.add(
    new TransactionInstruction({
      programId: new PublicKey(fare.program_id),
      keys: fare.keys.map((k) => ({ pubkey: new PublicKey(k.pubkey), isSigner: k.is_signer, isWritable: k.is_writable })),
      data: Buffer.from(b64ToBytes(fare.data_b64)),
    }),
  );
  return tx;
}

/** The exact message bytes both sides sign / verify. Deterministic for (relayer, slot, fare_ix). */
export function buildOfflineMessage(kit: Pick<OfflineKit, "relayer">, slot: OfflineSlot, fare: FareIxTemplate): Uint8Array {
  return new Uint8Array(offlineTx(kit, slot, fare).serializeMessage());
}

/** Build + sign with the device key, fully offline. Returns the 64-byte rider signature over the message bytes. */
export function signOffline(kit: OfflineKit, slot: OfflineSlot, unit: OfflineUnit, key: Keypair): { message: Uint8Array; signature: Uint8Array } {
  if (key.publicKey.toBase58() !== kit.owner) throw new OfflineError("WRONG_KEY", "esta llave no es la dueña del plan offline");
  checkTemplate(kit, unit.fare_ix);
  const tx = offlineTx(kit, slot, unit.fare_ix);
  tx.partialSign(key);
  const sig = tx.signatures.find((s) => s.publicKey.equals(key.publicKey))?.signature;
  if (!sig) throw new OfflineError("SIGN_FAILED", "no se pudo firmar");
  return { message: new Uint8Array(tx.serializeMessage()), signature: new Uint8Array(sig) };
}

// ---------- transports ----------
const SIG_RE = "([1-9A-HJ-NP-Za-km-z]{64,88})";

/** ONE SMS to the provider: `PSJ <unidad> <k> <firma>` (the sender number identifies the enrolled rider). */
export function smsBody(unitName: string, k: number, signature: Uint8Array): string {
  return `PSJ ${unitSlug(unitName)} ${k} ${b58encode(signature)}`;
}
export function parseSmsBody(body: string): { unit: string; k: number; signature: Uint8Array } | null {
  const m = String(body ?? "").trim().match(new RegExp(`^PSJ ([a-z0-9-]{1,32}) (\\d{1,2}) ${SIG_RE}$`));
  if (!m) return null;
  const sig = b58decode(m[3]);
  return sig && sig.length === 64 ? { unit: m[1], k: Number(m[2]), signature: sig } : null;
}
/** Conservative GSM-7 check: our alphabet is ASCII letters, digits, space and '-', all in the GSM basic set. */
export const isGsm7Safe = (s: string) => /^[A-Za-z0-9 \-]*$/.test(s);
export function smsHref(number: string, body: string): string {
  return `sms:${encodeURIComponent(number)}?body=${encodeURIComponent(body)}`;
}

/** Signed QR the DRIVER scans with his online phone: carries the owner too (the driver does not know the rider). */
export function qrPayload(owner: string, unitName: string, k: number, signature: Uint8Array): string {
  return `PSJ1|${owner}|${unitSlug(unitName)}|${k}|${b58encode(signature)}`;
}
export function parseQrPayload(s: string): { owner: string; unit: string; k: number; signature: Uint8Array } | null {
  const m = String(s ?? "").trim().match(new RegExp(`^PSJ1\\|([1-9A-HJ-NP-Za-km-z]{32,44})\\|([a-z0-9-]{1,32})\\|(\\d{1,2})\\|${SIG_RE}$`));
  if (!m) return null;
  const sig = b58decode(m[4]);
  const owner = b58decode(m[1]);
  return sig && sig.length === 64 && owner && owner.length === 32 ? { owner: m[1], unit: m[2], k: Number(m[3]), signature: sig } : null;
}

// ---------- local cache (phone) ----------
export interface KVStore {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}
const kitKey = (owner: string) => `pasaje:devnet:offline-kit:${owner}`;
const usedKey = (owner: string) => `pasaje:devnet:offline-used:${owner}`;

export function saveKit(s: KVStore, kit: OfflineKit): void {
  s.setItem(kitKey(kit.owner), JSON.stringify(kit));
  s.setItem(usedKey(kit.owner), "[]"); // a fresh setup means fresh nonce values
}
export function loadKit(s: KVStore, owner: string): OfflineKit | null {
  try {
    const raw = s.getItem(kitKey(owner));
    return raw ? (JSON.parse(raw) as OfflineKit) : null;
  } catch {
    return null;
  }
}
export function usedSlots(s: KVStore, owner: string): number[] {
  try {
    const v = JSON.parse(s.getItem(usedKey(owner)) || "[]");
    return Array.isArray(v) ? v.filter((x) => Number.isInteger(x)) : [];
  } catch {
    return [];
  }
}
export function markUsed(s: KVStore, owner: string, k: number): void {
  const u = new Set(usedSlots(s, owner));
  u.add(k);
  s.setItem(usedKey(owner), JSON.stringify([...u]));
}
/** Slots still usable: not consumed on chain (server says used) and not signed locally since the last setup. */
export function availableSlots(kit: OfflineKit, used: number[]): OfflineSlot[] {
  const u = new Set(used);
  return kit.slots.filter((x) => !x.used && !u.has(x.k));
}

/** "Pagos offline disponibles: K" */
export const offlineCountText = (k: number) => `Pagos offline disponibles: ${k}`;
