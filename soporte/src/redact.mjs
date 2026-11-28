// Secret detection + PII redaction for logs and hand-off summaries.
// Pattern from restaurante/bot/anonymize.js (mechanical redaction, order matters: links/e-mails first, then digits,
// then name cues). Pure, no I/O.

import { fold } from "./normalize.mjs";

// ---------- secrets (never stored, never echoed, never logged) ----------
const HEX64_RE = /\b(?:0x)?[0-9a-fA-F]{64}\b/;                       // ed25519 seed / EVM private key
const B58_LONG_RE = /(?<![1-9A-HJ-NP-Za-km-z])[1-9A-HJ-NP-Za-km-z]{80,90}(?![1-9A-HJ-NP-Za-km-z])/; // 64-byte keypair (88 chars) or a tx signature
const KEYPAIR_JSON_RE = /\[\s*\d{1,3}(?:\s*,\s*\d{1,3}){31,}\s*\]/;  // solana-keygen id.json
const SECRET_CUE_RE = /\b(mi|la|esta es mi|aqui esta mi|te paso mi|te mando mi|ahi va mi)\s+(frase\s+semilla|semilla|seed(\s+phrase)?|clave\s+privada|llave\s+privada|private\s+key|frase\s+de\s+recuperacion|palabras\s+secretas)\s*(es|son|:)/;
const PIN_CUE_RE = /\b(mi\s+)?(pin|contrasena|clave)\s*(es|:)\s*\d{4,8}\b/;

// Spanish words that do not appear in English BIP-39 seeds: a 12/24-word run with almost none of them is a seed.
const ES_COMMON = new Set("de la el que y a en los las un una por con para mi me es no se lo como mas pero su al del le ya o si hola pasaje pasajes cuanto cuantos quedan".split(" "));

function looksLikeSeed(text) {
  const runs = String(text).toLowerCase().split(/[\n,;.]+|\s{2,}/).map((s) => s.trim()).filter(Boolean);
  const all = String(text).toLowerCase().replace(/[^a-z\s]/g, " ").split(/\s+/).filter(Boolean);
  const check = (ws) => {
    if (ws.length < 12) return false;
    // find a window of 12 consecutive plain words (3-8 letters) with at most one Spanish common word
    for (let i = 0; i + 12 <= ws.length; i++) {
      const win = ws.slice(i, i + 12);
      if (win.every((w) => /^[a-z]{3,8}$/.test(w)) && win.filter((w) => ES_COMMON.has(fold(w))).length <= 1) return true;
    }
    return false;
  };
  return check(all) || runs.some((r) => check(r.split(/\s+/)));
}

/** "seed" | "hex_key" | "base58_secret" | "keypair_json" | "pin" | "cue" | null */
export function detectSecret(text) {
  const raw = String(text ?? "");
  const n = fold(raw);
  if (KEYPAIR_JSON_RE.test(raw)) return "keypair_json";
  if (HEX64_RE.test(raw)) return "hex_key";
  if (B58_LONG_RE.test(raw)) return "base58_secret";
  if (SECRET_CUE_RE.test(n)) return "cue";
  if (PIN_CUE_RE.test(n)) return "pin";
  if (looksLikeSeed(raw)) return "seed";
  return null;
}

// ---------- PII redaction ----------
const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const URL_RE = /\b(?:https?:\/\/|www\.)\S+/gi;
const CEDULA_RE = /\b[VEJGvejg]\s*-?\s*\d{1,2}\.?\d{3}\.?\d{3}\b/g;
const DIGITS_RE = /(?:\+\s?)?\(?\d+(?:(?:\s*-\s*|\.|\)\s?|(?<=\d\d)\s+(?=\(?\d\d))\(?\d+)*\)?/g;
const PHONE_DIGITS = /^(?:58)?0?[24]\d{9}$/;
const NAME_CUE_RE = /\b(me llamo|mi nombre es|a nombre de|soy el chofer|soy la chofer)\s+([A-Za-zÁÉÍÓÚÑÜáéíóúñü]+(?:\s+[A-Za-zÁÉÍÓÚÑÜáéíóúñü]+)?)/gi;
const ADDR_CUE_RE = /\b(vivo en|mi direcci[oó]n es|mi casa (?:queda|est[aá]) en)\s+[^.!?\n]+/gi;
const PUBKEY_RE = /(?<![1-9A-HJ-NP-Za-km-z])[1-9A-HJ-NP-Za-km-z]{32,44}(?![1-9A-HJ-NP-Za-km-z])/g;
const EVM_RE = /\b0x[0-9a-fA-F]{40}\b/g;

function redactDigits(m) {
  const d = m.replace(/\D/g, "");
  if (d.length < 6) return m;
  if (PHONE_DIGITS.test(d) || (m.startsWith("+") && d.length >= 8)) return "[tel]";
  return "[num]";
}

/** Text safe for logs / hand-off: secrets removed whole, PII masked, wallet addresses shortened. */
export function redact(text) {
  let s = String(text ?? "");
  if (detectSecret(s)) return "[secreto omitido]";
  s = s.replace(EMAIL_RE, "[correo]").replace(URL_RE, "[enlace]");
  s = s.replace(EVM_RE, (a) => `${a.slice(0, 6)}…${a.slice(-4)}`);
  s = s.replace(PUBKEY_RE, (a) => (/\d/.test(a) && /[A-Za-z]/.test(a) ? `${a.slice(0, 4)}…${a.slice(-4)}` : a));
  s = s.replace(CEDULA_RE, "[cedula]");
  s = s.replace(DIGITS_RE, redactDigits);
  s = s.replace(NAME_CUE_RE, (_, cue) => `${cue} [nombre]`);
  s = s.replace(ADDR_CUE_RE, (_, cue) => `${cue} [dirección]`);
  return s.slice(0, 500);
}

/** Shorten an owner for logs (never the full address). */
export const shortOwner = (o) => (o ? `${String(o).slice(0, 4)}…${String(o).slice(-4)}` : null);
