// Webhook HMAC (ported from restaurante/bot/ycloud-signature.js, same scheme, node:crypto instead of pure JS):
//   header  X-Pasaje-Signature: t=<unix seconds>,s=<64 hex>
//   s = hex(HMAC-SHA256(secret, `${t}.` + exact raw body bytes)); reject if |now - t| > 300 s.
import { createHmac, timingSafeEqual } from 'node:crypto';

export const SIG_HEADER = 'x-pasaje-signature';

export function signBody(secret, raw, nowSec) {
  const s = createHmac('sha256', secret).update(`${nowSec}.`).update(raw).digest('hex');
  return `t=${nowSec},s=${s}`;
}

export function verifySignature({ header, raw, secret, nowSec, toleranceSec = 300 }) {
  if (!secret) return { ok: false, why: 'no_secret' };
  if (!header || typeof header !== 'string') return { ok: false, why: 'no_header' };
  if (raw == null || typeof raw.length !== 'number') return { ok: false, why: 'no_raw_body' };
  const parts = header.split(',').map((p) => p.trim());
  const ts = parts.filter((p) => p.startsWith('t=')).map((p) => p.slice(2));
  const sigs = parts.filter((p) => p.startsWith('s=')).map((p) => p.slice(2).toLowerCase()).filter((s) => /^[0-9a-f]{64}$/.test(s));
  if (ts.length !== 1 || !/^\d+$/.test(ts[0])) return { ok: false, why: 'bad_timestamp' };
  if (!sigs.length) return { ok: false, why: 'bad_signature_format' };
  if (Math.abs(nowSec - Number(ts[0])) > toleranceSec) return { ok: false, why: 'stale_timestamp' };
  const want = createHmac('sha256', secret).update(`${ts[0]}.`).update(raw).digest();
  const ok = sigs.some((s) => { const got = Buffer.from(s, 'hex'); return got.length === want.length && timingSafeEqual(got, want); });
  return ok ? { ok: true } : { ok: false, why: 'bad_signature' };
}
