// OFFLINE fare builder — ISOMORPHIC (Node + browser): the phone and the server build the SAME message bytes from the
// same inputs, so the rider's Ed25519 signature (made offline) verifies on the server (OFFLINE_FIRMA_PARCIAL.md).
// Imports only @solana/web3.js and @noble/* (no node: modules, no Buffer requirement), so the web lane can import it.
//
// Message (v0): fee payer = relayer (fixed BEFORE signing), recentBlockhash = the durable nonce value,
//   ix0 = SystemProgram.AdvanceNonceAccount(nonce_k, authority = relayer)
//   ix1 = pasaje pay_fare(fares = 1, fare_ref = sha256("pasaje-offline|" + nonce_k + "|" + nonce_value)[0..16])
//         accounts: owner(rider, signer), config, pass, unit, driver_token, treasury, vault, token_program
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
export function b58decode(str) {
  if (typeof str !== "string" || !/^[1-9A-HJ-NP-Za-km-z]+$/.test(str)) throw new Error("not base58");
  let n = 0n;
  for (const c of str) n = n * 58n + BigInt(ALPHA.indexOf(c));
  const bytes = [];
  while (n > 0n) { bytes.unshift(Number(n % 256n)); n /= 256n; }
  let zeros = 0;
  while (zeros < str.length && str[zeros] === "1") zeros++;
  return Uint8Array.from([...new Array(zeros).fill(0), ...bytes]);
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
export function buildOfflineFare({ programId = DEFAULT_PROGRAM_ID, relayer, rider, nonceAccount, nonceValue, unitName, driverToken, treasury }) {
  const P = pdas(programId);
  const relayerPk = new PublicKey(relayer), riderPk = new PublicKey(rider), noncePk = new PublicKey(nonceAccount);
  const advance = SystemProgram.nonceAdvance({ noncePubkey: noncePk, authorizedPubkey: relayerPk });
  const data = new Uint8Array(8 + 1 + 16);
  data.set(PAY_FARE_DISC, 0);
  data[8] = 1;
  data.set(offlineFareRef(noncePk, nonceValue), 9);
  const pay = new TransactionInstruction({
    programId: P.programId,
    keys: [
      { pubkey: riderPk, isSigner: true, isWritable: false },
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
/** Server side: strict RFC 8032 verification against the frozen bytes and the expected rider. */
export function verifyOffline(bytes, signatureB58, rider) {
  try {
    const sig = b58decode(signatureB58);
    if (sig.length !== 64) return false;
    return ed25519.verify(sig, bytes, new PublicKey(rider).toBytes(), { zip215: false });
  } catch { return false; }
}

/** The ONE SMS the phone sends (GSM-7 safe, < 160 chars): "PSJ <unit> <k> <signature base58>" (unit may contain spaces). */
export const smsBody = ({ unitName, k, signature }) => `PSJ ${normalizeUnit(unitName)} ${k} ${signature}`;
/** Signed-QR payload the DRIVER's page scans: "PSJ1.<rider>.<unit with spaces as _>.<k>.<signature>". */
export const qrPayload = ({ rider, unitName, k, signature }) => `PSJ1.${new PublicKey(rider).toBase58()}.${normalizeUnit(unitName).replace(/ /g, "_")}.${k}.${signature}`;
export function parseQrPayload(s) {
  const m = /^PSJ1\.([1-9A-HJ-NP-Za-km-z]{32,44})\.([A-Za-z0-9_-]{1,32})\.(\d)\.([1-9A-HJ-NP-Za-km-z]{60,90})$/.exec(String(s ?? "").trim());
  if (!m) return null;
  return { owner: m[1], unit: m[2].replace(/_/g, " "), k: Number(m[3]), signature: m[4] };
}
