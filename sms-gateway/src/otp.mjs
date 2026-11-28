// One-time codes: HOTP (RFC 4226) and TOTP (RFC 6238), 6 digits, HMAC-SHA1 (the default every authenticator app
// supports). Pure Node crypto. The phone generates codes OFFLINE from the base32 secret shown once at enrollment.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf) {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(str) {
  const clean = String(str).toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0, value = 0; const out = [];
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx < 0) throw new Error('BAD_BASE32');
    value = (value << 5) | idx; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

export function newSecret() { return randomBytes(20); } // 160 bits, RFC 4226 recommendation

export function hotp(secret, counter, { digits = 6, algo = 'sha1' } = {}) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac(algo, secret).update(msg).digest();
  const off = h[h.length - 1] & 0x0f;
  const bin = ((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(bin % 10 ** digits).padStart(digits, '0');
}

export const totpStep = (unixSec, period = 30) => Math.floor(unixSec / period);
export const totp = (secret, unixSec, opts = {}) => hotp(secret, totpStep(unixSec, opts.period || 30), opts);

function same(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

// HOTP: accept counters [next, next + window). Returns the matched counter or -1. The caller stores next = matched + 1,
// so a code is never accepted twice (counters only move forward).
export function verifyHotp(secret, code, nextCounter, window = 10) {
  let found = -1;
  for (let c = nextCounter; c < nextCounter + window; c++) if (same(hotp(secret, c), code) && found < 0) found = c;
  return found;
}

// TOTP: accept steps step-1..step+1 that were not used before. Returns the matched step or -1.
export function verifyTotp(secret, code, unixSec, usedSteps = [], { period = 30, skew = 1 } = {}) {
  const now = totpStep(unixSec, period); let found = -1;
  for (let s = now - skew; s <= now + skew; s++) {
    if (same(hotp(secret, s), code) && !usedSteps.includes(s) && found < 0) found = s;
  }
  return found;
}

export function otpauthUri({ secretB32, label, type = 'hotp', counter = 0, issuer = 'Pasaje' }) {
  const base = `otpauth://${type}/${encodeURIComponent(issuer)}:${encodeURIComponent(label)}?secret=${secretB32}&issuer=${encodeURIComponent(issuer)}&digits=6&algorithm=SHA1`;
  return type === 'hotp' ? `${base}&counter=${counter}` : `${base}&period=30`;
}
