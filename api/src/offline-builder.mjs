// OFFLINE fare builder — ISOMORPHIC (Node + browser): the phone and the server build the SAME message bytes from the
// same inputs, so the rider's Ed25519 signature (made offline) verifies on the server (OFFLINE_FIRMA_PARCIAL.md).
// Imports only @solana/web3.js and @noble/* (no node: modules, no Buffer requirement), so the web lane can import it.
//
// Message (v0): fee payer = relayer (fixed BEFORE signing), recentBlockhash = the durable nonce value,
//   ix0 = SystemProgram.AdvanceNonceAccount(nonce_k, authority = relayer)
//   ix1 = pasaje pay_fare(fares = 1, fare_ref = sha256("pasaje-offline|" + nonce_k + "|" + nonce_value)[0..16])
//         accounts: owner(rider, signer), config, pass, unit, driver_token, treasury, vault, token_program
// mode "delegate" (an EXTERNAL wallet owns the pass and authorised a device key once online with set_sms_delegate):
//   ix1 = pasaje sms_pay_fare(fares = 1, same fare_ref), accounts: delegate (signer), config, pass (of the OWNER), unit,
//         driver_token, treasury, vault, token_program — signed by the delegate; the program enforces
//         pass.sms_delegate == delegate and the owner's per-day cap.
// The phone needs, while offline: rider key, relayer pubkey, nonce_k address + value (GET /offline/slots), treasury
// (same response), and the unit's name + driver_token (cached unit list or the driver's QR; the program checks
// driver_token == unit.driver_token, so a forged QR cannot redirect the fare).
import { PublicKey, SystemProgram, TransactionInstruction, TransactionMessage } from "@solana/web3.js";
import { sha256 } from "@noble/hashes/sha256";
import { ed25519 } from "@noble/curves/ed25519";

export const DEFAULT_PROGRAM_ID = "27kAs8SqqeMek7KoZTas5WpDhFtLHCdD6VaXnNhxdTHn";
export const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const enc = new TextEncoder();
const PAY_FARE_DISC = sha256(enc.encode("global:pay_fare")).subarray(0, 8);
const SMS_PAY_FARE_DISC = sha256(enc.encode("global:sms_pay_fare")).subarray(0, 8);
/** Offline signing modes: "owner" = the pass owner's device key signs pay_fare; "delegate" = its SMS delegate signs sms_pay_fare. */
export const OFFLINE_MODES = Object.freeze(["owner", "delegate"]);
const UNIT_RE = /^[A-Za-z0-9 -]+$/;

/** lib.rs normalize_name: strict charset, trim, collapse spaces, ASCII lowercase. */
export function normalizeUnit(name) {
  const s = String(name ?? "");
  if (!UNIT_RE.test(s)) throw new Error("unit name: only ASCII letters, digits, space and hyphen");
  const n = s.trim().replace(/ +/g, " ").toLowerCase();
  if (!n || n.length > 32) throw new Error("unit name empty or longer than 32");
  return n;
}

// ---------- base58 (Bitcoin alphabet), tiny and dependency-free ----------
const ALPHA = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function b58encode(bytes) {
  const b = Uint8Array.from(bytes);
  let zeros = 0;
  while (zeros < b.length && b[zeros] === 0) zeros++;
  let n = 0n;
  for (const x of b) n = n * 256n + BigInt(x);
  let out = "";
  while (n > 0n) { out = ALPHA[Number(n % 58n)] + out; n /= 58n; }
  return "1".repeat(zeros) + out;
}
/** Strict base58 decode. `maxLen` bounds the INPUT before any BigInt work (agy-offline #6: O(L^2) on huge strings). */
export function b58decode(str, maxLen = 128) {
  if (typeof str !== "string" || str.length === 0 || str.length > maxLen || !/^[1-9A-HJ-NP-Za-km-z]+$/.test(str)) throw new Error("not base58 (or too long)");
  let n = 0n;
  for (const c of str) n = n * 58n + BigInt(ALPHA.indexOf(c));
  const bytes = [];
  while (n > 0n) { bytes.push(Number(n % 256n)); n /= 256n; }
  bytes.reverse();
  let zeros = 0;
  while (zeros < str.length && str[zeros] === "1") zeros++;
  return Uint8Array.from([...new Array(zeros).fill(0), ...bytes]);
}
/** A canonical Solana public key: base58 of EXACTLY 32 bytes that re-encodes to the same string (agy-offline #8). */
export function isPubkey(s) {
  if (typeof s !== "string" || s.length < 32 || s.length > 44) return false;
  try { const b = b58decode(s, 44); return b.length === 32 && b58encode(b) === s; } catch { return false; }
}
/** A 64-byte Ed25519 signature in base58 is 64..88 characters; anything else is refused before decoding. */
export function decodeSignature(s) {
  if (typeof s !== "string" || s.length < 64 || s.length > 88) return null;
  try { const b = b58decode(s, 88); return b.length === 64 ? b : null; } catch { return null; }
}

export function pdas(programId = DEFAULT_PROGRAM_ID) {
  const pid = new PublicKey(programId);
  const pda = (...seeds) => PublicKey.findProgramAddressSync(seeds, pid)[0];
  return {
    programId: pid,
    config: pda(enc.encode("config")),
    vault: pda(enc.encode("vault")),
    pass: (owner) => pda(enc.encode("farepass"), new PublicKey(owner).toBytes()),
    unit: (name) => pda(enc.encode("unit"), sha256(enc.encode(normalizeUnit(name)))),
  };
}

/** Deterministic fare_ref of slot k: the same on phone and server, unique per nonce value. */
export function offlineFareRef(nonceAccount, nonceValue) {
  return sha256(enc.encode(`pasaje-offline|${new PublicKey(nonceAccount).toBase58()}|${nonceValue}`)).subarray(0, 16);
}

/**
 * Builds the exact offline fare message. Returns { message (TransactionMessage v0 compiled), bytes (Uint8Array to sign) }.
 * Inputs are plain strings (base58) so the phone can store them as JSON.
 */
export function buildOfflineFare({ programId = DEFAULT_PROGRAM_ID, relayer, rider, nonceAccount, nonceValue, unitName, driverToken, treasury, mode = "owner", delegate }) {
  if (!OFFLINE_MODES.includes(mode)) throw new Error(`offline mode must be one of ${OFFLINE_MODES.join(", ")}`);
  if (mode === "delegate" && !delegate) throw new Error("mode delegate needs the delegate public key");
  const P = pdas(programId);
  const relayerPk = new PublicKey(relayer), riderPk = new PublicKey(rider), noncePk = new PublicKey(nonceAccount);
  const signerPk = mode === "delegate" ? new PublicKey(delegate) : riderPk;
  const advance = SystemProgram.nonceAdvance({ noncePubkey: noncePk, authorizedPubkey: relayerPk });
  const data = new Uint8Array(8 + 1 + 16);
  data.set(mode === "delegate" ? SMS_PAY_FARE_DISC : PAY_FARE_DISC, 0);
  data[8] = 1;
  data.set(offlineFareRef(noncePk, nonceValue), 9);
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
    data,
  });
  const message = new TransactionMessage({ payerKey: relayerPk, recentBlockhash: String(nonceValue), instructions: [advance, pay] }).compileToV0Message();
  return { message, bytes: message.serialize() };
}

/** Phone side: sign the message bytes with the rider's 64-byte secret key (or a 32-byte seed). Returns base58 signature. */
export function signOffline(bytes, secretKey) {
  const seed = Uint8Array.from(secretKey).subarray(0, 32);
  return b58encode(ed25519.sign(bytes, seed));
}
/** Server side: strict RFC 8032 verification against the frozen bytes and the expected signer (rider, or the on-chain delegate). */
export function verifyOffline(bytes, signatureB58, rider) {
  try {
    const sig = decodeSignature(signatureB58);
    if (!sig) return false;
    return ed25519.verify(sig, bytes, new PublicKey(rider).toBytes(), { zip215: false });
  } catch { return false; }
}

/** Slot token of the SMS / QR: "<k>" (owner mode, the original format) or "D<k>" (delegate mode). */
const slotToken = (k, mode) => `${mode === "delegate" ? "D" : ""}${k}`;
/** The ONE SMS the phone sends (GSM-7 safe, <= 160 chars): "PSJ <unit> [D]<k> <signature base58>" (unit may contain spaces). */
export const smsBody = ({ unitName, k, signature, mode = "owner" }) => `PSJ ${normalizeUnit(unitName)} ${slotToken(k, mode)} ${signature}`;
/** Signed-QR payload the DRIVER's page scans: "PSJ1.<owner>.<unit with spaces as _>.[D]<k>.<signature>". */
export const qrPayload = ({ rider, unitName, k, signature, mode = "owner" }) => `PSJ1.${new PublicKey(rider).toBase58()}.${normalizeUnit(unitName).replace(/ /g, "_")}.${slotToken(k, mode)}.${signature}`;
export const OFFLINE_K = 5; // slots per rider (api/src/offline.mjs K_SLOTS, relayer MAX_SLOTS)
/** -> {owner, unit, k, signature} (owner mode; old payloads) or {..., mode: "delegate"} for "D<k>"; null when malformed. */
export function parseQrPayload(s) {
  const str = String(s ?? "").trim();
  if (str.length > 200) return null;
  const m = /^PSJ1\.([1-9A-HJ-NP-Za-km-z]{32,44})\.([A-Za-z0-9_-]{1,32})\.(D?)(\d)\.([1-9A-HJ-NP-Za-km-z]{64,88})$/.exec(str);
  if (!m) return null;
  const k = Number(m[4]);
  let unit;
  try { unit = normalizeUnit(m[2].replace(/_/g, " ")); } catch { return null; }
  if (!isPubkey(m[1]) || k >= OFFLINE_K || !decodeSignature(m[5])) return null;
  return { owner: m[1], unit, k, signature: m[5], ...(m[3] ? { mode: "delegate" } : {}) };
}

/** Setup challenge (web/lib/offline.ts setupMessage): proves the caller holds the rider key before any rent is spent. */
export const setupMessage = (owner, ts) => `PASAJE offline-setup|${owner}|${ts}`;
export const signSetup = (owner, ts, secretKey) => b58encode(ed25519.sign(enc.encode(setupMessage(owner, ts)), Uint8Array.from(secretKey).subarray(0, 32)));
export function verifySetup(owner, ts, proof) {
  try {
    const sig = decodeSignature(proof);
    if (!sig || !isPubkey(owner) || !Number.isSafeInteger(ts)) return false;
    return ed25519.verify(sig, enc.encode(setupMessage(owner, ts)), new PublicKey(owner).toBytes(), { zip215: false });
  } catch { return false; }
}
