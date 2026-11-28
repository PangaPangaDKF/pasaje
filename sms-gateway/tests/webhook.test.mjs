import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signBody, verifySignature } from '../src/webhook.mjs';

const secret = Buffer.from('psms-test-webhook-secret');
const raw = Buffer.from(JSON.stringify({ from: '+584121234567', to: '2662', text: 'PASAJE 14 482913', timestamp: 1800000000 }));
const now = 1800000000;

test('valid signature', () => assert.deepEqual(verifySignature({ header: signBody(secret, raw, now), raw, secret, nowSec: now + 10 }), { ok: true }));
test('expired (> 300 s) and future timestamps rejected', () => {
  assert.equal(verifySignature({ header: signBody(secret, raw, now - 301), raw, secret, nowSec: now }).why, 'stale_timestamp');
  assert.equal(verifySignature({ header: signBody(secret, raw, now + 301), raw, secret, nowSec: now }).why, 'stale_timestamp');
});
test('tampered body rejected', () => {
  const h = signBody(secret, raw, now);
  const evil = Buffer.from(raw.toString().replace('PASAJE 14', 'PASAJE 15'));
  assert.equal(verifySignature({ header: h, raw: evil, secret, nowSec: now }).why, 'bad_signature');
});
test('tampered signature / timestamp / wrong secret rejected', () => {
  const h = signBody(secret, raw, now);
  const flipped = h.replace(/s=(.)/, (m, c) => `s=${c === 'a' ? 'b' : 'a'}`);
  assert.equal(verifySignature({ header: flipped, raw, secret, nowSec: now }).why, 'bad_signature');
  assert.equal(verifySignature({ header: h.replace(`t=${now}`, `t=${now + 1}`), raw, secret, nowSec: now }).why, 'bad_signature');
  assert.equal(verifySignature({ header: h, raw, secret: Buffer.from('other'), nowSec: now }).why, 'bad_signature');
});
test('missing / malformed header rejected', () => {
  assert.equal(verifySignature({ header: undefined, raw, secret, nowSec: now }).why, 'no_header');
  assert.equal(verifySignature({ header: 't=1,t=2,s=' + 'a'.repeat(64), raw, secret, nowSec: now }).why, 'bad_timestamp');
  assert.equal(verifySignature({ header: `t=${now},s=xyz`, raw, secret, nowSec: now }).why, 'bad_signature_format');
  assert.equal(verifySignature({ header: signBody(secret, raw, now), raw, secret: null, nowSec: now }).why, 'no_secret');
});
