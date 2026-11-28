// Log redaction (ideas ported from restaurante/bot/anonymize.js; mechanical only, rule M4): phones, PINs, one-time SMS
// codes, e-mails and long digit runs never reach a log line. Solana base58 ids (>= 32 chars) and 0x addresses are kept,
// so tx signatures and unit/pass addresses stay readable.
const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const KEEP_RE = /\b(?:0x[0-9a-fA-F]{40}|[1-9A-HJ-NP-Za-km-z]{32,88})\b/g;
const PIN_CUE_RE = /\b(pin|clave|contrase(?:n|ñ)a|c(?:o|ó)digo|code|otp)(\s*[:=]?\s*)\d{3,8}\b/gi;
const SMS_RE = /\b(PASAJE\s+\S+\s+)\S+/gi; // "PASAJE <unidad> <código>" -> the code is a one-time secret
const DIGITS_RE = /(?:\+\s?)?\(?\d+(?:(?:\s*-\s*|\.|\)\s?|(?<=\d\d)\s+(?=\(?\d\d))\(?\d+)*\)?/g;
const PHONE_DIGITS = /^(?:58)?0?[24]\d{9}$/;

function redactDigits(m) {
  const digits = m.replace(/\D/g, "");
  if (digits.length < 6) return m;
  if (PHONE_DIGITS.test(digits) || (m.startsWith("+") && digits.length >= 8)) return "[tel]";
  return "[num]";
}

export function redact(text) {
  const kept = [];
  let s = String(text ?? "").replace(KEEP_RE, (m) => `\u0000${kept.push(m) - 1}\u0000`);
  s = s.replace(EMAIL_RE, "[correo]");
  s = s.replace(SMS_RE, "$1[código]");
  s = s.replace(PIN_CUE_RE, "$1$2[pin]");
  s = s.replace(DIGITS_RE, redactDigits);
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => kept[Number(i)]);
}

export const logger = (prefix, sink = console) => ({
  info: (...a) => sink.log(redact(`[${prefix}] ${a.map(String).join(" ")}`)),
  error: (...a) => sink.error(redact(`[${prefix}] ${a.map(String).join(" ")}`)),
});
