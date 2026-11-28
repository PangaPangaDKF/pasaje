import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { signWebhook, verifyWebhook, verifyCocoWebhook } from "../src/hmac.mjs";
import { redact } from "../src/redact.mjs";

const secret = "whsec_test_only";
const raw = Buffer.from('{"order_id":"abc","status":"confirmed"}');
const NOW = 1_800_000_000;

test("webhook HMAC: valid", () => {
  const header = signWebhook({ secret, raw, nowSec: NOW });
  const s = createHmac("sha256", secret).update(`${NOW}.${raw}`).digest("hex");
  assert.equal(header, `t=${NOW},s=${s}`, "same scheme as ycloud-signature.js");
  assert.deepEqual(verifyWebhook({ header, raw, secret, nowSec: NOW + 299 }), { ok: true });
});

test("webhook HMAC: expired / future timestamp", () => {
  const header = signWebhook({ secret, raw, nowSec: NOW });
  assert.deepEqual(verifyWebhook({ header, raw, secret, nowSec: NOW + 301 }), { ok: false, why: "stale_timestamp" });
  assert.deepEqual(verifyWebhook({ header, raw, secret, nowSec: NOW - 301 }), { ok: false, why: "stale_timestamp" });
});

test("webhook HMAC: tampered body, wrong secret, malformed headers", () => {
  const header = signWebhook({ secret, raw, nowSec: NOW });
  assert.equal(verifyWebhook({ header, raw: Buffer.from(raw.toString().replace("abc", "abd")), secret, nowSec: NOW }).why, "signature_mismatch");
  assert.equal(verifyWebhook({ header, raw, secret: "other", nowSec: NOW }).why, "signature_mismatch");
  assert.equal(verifyWebhook({ header: header.replace(/t=\d+/, `t=${NOW + 1}`), raw, secret, nowSec: NOW }).why, "signature_mismatch");
  assert.equal(verifyWebhook({ header: "s=zz", raw, secret, nowSec: NOW }).why, "bad_timestamp");
  assert.equal(verifyWebhook({ header: `t=${NOW},s=12`, raw, secret, nowSec: NOW }).why, "bad_signature_format");
  assert.equal(verifyWebhook({ header: undefined, raw, secret, nowSec: NOW }).why, "no_header");
  assert.equal(verifyWebhook({ header, raw, secret: "", nowSec: NOW }).why, "no_secret");
});

test("Coco gateway webhook signature (sha256=… over ts.raw)", () => {
  const sig = `sha256=${createHmac("sha256", secret).update(`${NOW}.${raw}`).digest("hex")}`;
  assert.equal(verifyCocoWebhook({ raw, signature: sig, timestamp: String(NOW), secret, nowSec: NOW }), true);
  assert.equal(verifyCocoWebhook({ raw, signature: sig, timestamp: String(NOW), secret, nowSec: NOW + 400 }), false);
  assert.equal(verifyCocoWebhook({ raw: Buffer.from("x"), signature: sig, timestamp: String(NOW), secret, nowSec: NOW }), false);
});

test("redaction: phones, PINs, SMS codes, e-mails; keeps base58 ids, addresses and amounts", () => {
  const sig = "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYVCJjBRHCaWRbbBUZsXmULe4kFmQx5khgsEqJBe6wfEgwzVdGUUX3";
  const line = `SMS de +58 412-555 1234 (0414.555.66.77): "PASAJE unidad14 839201" pin 4321 clave: 987654 correo ana@x.com tx ${sig} owner 0x${"ab".repeat(20)} monto 5,50 USDC fares 25`;
  const out = redact(line);
  assert.ok(!/555/.test(out), out);
  assert.ok(out.includes("[tel]"));
  assert.ok(out.includes("PASAJE unidad14 [código]"));
  assert.ok(out.includes("pin [pin]") && out.includes("clave: [pin]"));
  assert.ok(out.includes("[correo]"));
  assert.ok(out.includes(sig), "tx signature kept");
  assert.ok(out.includes(`0x${"ab".repeat(20)}`));
  assert.ok(out.includes("5,50 USDC") && out.includes("fares 25"));
  assert.equal(redact("cédula 12345678"), "cédula [num]");
});
