// Webhook signature for rails (port of restaurante/bot/ycloud-signature.js, same scheme and timing-safe compare):
//   header  Pasaje-Signature: t=<unix seconds>,s=<64 hex>
//   s = hex(HMAC-SHA256(secret, `${t}.` + exact raw body bytes)); reject if |now - t| > 300 s.
// Node service, so node:crypto replaces the pure-JS SHA-256 of the original; the compare stays constant-time.
import { createHmac, timingSafeEqual } from "node:crypto";

export const SIGNATURE_HEADER = "pasaje-signature";

const hmacHex = (secret, t, raw) => createHmac("sha256", secret).update(`${t}.`).update(Buffer.from(raw)).digest("hex");

function sameHex(a, b) { // constant time for equal lengths (timingSafeEqual throws on different lengths)
  if (a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

export function signWebhook({ secret, raw, nowSec = Math.floor(Date.now() / 1000) }) {
  return `t=${nowSec},s=${hmacHex(secret, nowSec, raw)}`;
}

/** -> { ok: true } | { ok: false, why } ; raw = request body bytes exactly as received (never re-serialized JSON). */
export function verifyWebhook({ header, raw, secret, nowSec = Math.floor(Date.now() / 1000), toleranceSec = 300 }) {
  if (!secret) return { ok: false, why: "no_secret" };
  if (!header || typeof header !== "string") return { ok: false, why: "no_header" };
  if (raw == null || typeof raw.length !== "number") return { ok: false, why: "no_raw_body" };
  const parts = header.split(",").map((p) => p.trim());
  const ts = parts.filter((p) => p.startsWith("t=")).map((p) => p.slice(2));
  const sigs = parts.filter((p) => p.startsWith("s=")).map((p) => p.slice(2).toLowerCase()).filter((s) => /^[0-9a-f]{64}$/.test(s));
  if (ts.length !== 1 || !/^\d+$/.test(ts[0])) return { ok: false, why: "bad_timestamp" };
  if (!sigs.length) return { ok: false, why: "bad_signature_format" };
  if (Math.abs(nowSec - Number(ts[0])) > toleranceSec) return { ok: false, why: "stale_timestamp" };
  const expected = hmacHex(secret, ts[0], raw);
  return sigs.some((s) => sameHex(s, expected)) ? { ok: true } : { ok: false, why: "signature_mismatch" };
}

/** Coco notifications gateway webhook: x-coco-signature "sha256=<hex>" over `${ts}.${raw}`, x-coco-timestamp (Coco skill notifications). */
export function verifyCocoWebhook({ raw, signature, timestamp, secret, nowSec = Math.floor(Date.now() / 1000) }) {
  if (!secret || !signature || !timestamp || !/^\d+$/.test(String(timestamp))) return false;
  if (Math.abs(nowSec - Number(timestamp)) > 300) return false;
  const expected = `sha256=${hmacHex(secret, timestamp, raw)}`;
  return sameHex(String(signature), expected);
}
