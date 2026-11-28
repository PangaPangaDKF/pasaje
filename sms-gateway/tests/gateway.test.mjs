import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setup, setupActive, PHONE, PASS, PIN } from './helpers.mjs';
import { REPLIES } from '../src/gateway.mjs';

test('enrollment returns the secret once, stores no raw phone/PIN/secret, starts pending', async () => {
  const c = setup();
  assert.equal(c.enr.status, 'pending');
  assert.match(c.enr.secret_b32, /^[A-Z2-7]{32}$/);
  assert.equal(c.enr.set_sms_delegate.instruction, 'set_sms_delegate');
  const disk = readFileSync(join(c.dir, 'store.json'), 'utf8');
  for (const s of [PHONE, PHONE.slice(1), c.enr.secret_b32, `"${PIN}"`]) assert.ok(!disk.includes(s), `store leaks ${s.slice(0, 4)}...`);
  const r = await c.sms(`PASAJE 14 ${c.code()}`);
  assert.equal(r.status, 'pending'); assert.equal(c.executor.calls.length, 0);
  c.cleanup();
});

test('enrollment validation: weak PIN, bad phone, bad pass, bad cap, unknown unit', () => {
  const c = setup();
  const base = { phone_e164: '+584149999999', pass: PASS, pin: '7395' };
  assert.throws(() => c.gw.enroll({ ...base, pin: '1234' }), /WEAK_PIN/);
  assert.throws(() => c.gw.enroll({ ...base, pin: '1111' }), /WEAK_PIN/);
  assert.throws(() => c.gw.enroll({ ...base, phone_e164: '123' }), /BAD_PHONE/);
  assert.throws(() => c.gw.enroll({ ...base, pass: 'not-a-pubkey' }), /BAD_PASS/);
  assert.throws(() => c.gw.enroll({ ...base, max_fares_per_day: 50 }), /BAD_MAX_FARES/);
  assert.throws(() => c.gw.enroll({ ...base, units: ['99'] }), /BAD_UNITS/);
  c.cleanup();
});

test('ACTIVAR before the on-chain approval is refused; after it, activates', async () => {
  const c = setup({ approve: false });
  assert.equal((await c.sms(`ACTIVAR ${c.code()}`)).status, 'not_approved');
  c.executor.approveDelegate(PASS, 4);
  assert.equal((await c.sms(`ACTIVAR ${c.code()}`)).status, 'activated');
  c.cleanup();
});

test('valid PASAJE pays: exactly one executor call, rider reply, driver event', async () => {
  const c = await setupActive();
  const r = await c.sms(`PASAJE 14 ${c.code()}`);
  assert.equal(r.status, 'paid');
  assert.equal(c.executor.calls.length, 1);
  assert.deepEqual({ ...c.executor.calls[0], ref: undefined }, { pass: PASS, unit: '14', n: 1, ref: undefined });
  assert.equal(c.outbox.sent.at(-1).text, 'Pasaje pagado a Unidad 14. Te quedan 9.');
  assert.equal(c.notifier.events.at(-1).type, 'fare.paid.sms');
  assert.ok(!JSON.stringify(c.notifier.events).includes(PHONE.slice(4)), 'driver event carries no phone');
  c.cleanup();
});

test('executor fake receives exactly one call per VALID SMS over a mixed sequence', async () => {
  const c = await setupActive({ max: 10, config: { rate10Min: 100 } });
  await c.sms(`PASAJE 14 ${c.code()}`);           // valid
  await c.sms('PASAJE 14 000000');                 // bad code
  await c.sms('AYUDA');                            // help
  await c.sms(`pasaje petare ${c.code()} 2`);      // valid (alias, n=2)
  await c.sms(`PASAJE 99 ${c.code()}`);            // unknown unit
  await c.sms(`pasaje la guaira ${c.code()}`);     // valid
  assert.deepEqual(c.executor.calls.map((x) => [x.unit, x.n]), [['14', 1], ['14', 2], ['7', 1]]);
  c.cleanup();
});

test('replayed code is rejected (HOTP) and costs no fare', async () => {
  const c = await setupActive();
  const code = c.code();
  assert.equal((await c.sms(`PASAJE 14 ${code}`)).status, 'paid');
  assert.equal((await c.sms(`PASAJE 14 ${code}`)).status, 'bad_code');
  assert.equal(c.executor.calls.length, 1);
  c.cleanup();
});

test('replayed code is rejected (TOTP) and a delayed SMS uses the carrier timestamp', async () => {
  const c = await setupActive({ otp_type: 'totp' });
  c.t.now += 60; // next step, the activation step is used
  const code = c.code();
  const sentAt = c.t.now;
  c.t.now += 240; // SMS delivered 4 minutes late: still valid by the carrier's send time
  assert.equal((await c.sms(`PASAJE 14 ${code}`, { timestamp: sentAt })).status, 'paid');
  assert.equal((await c.sms(`PASAJE 14 ${code}`, { timestamp: sentAt })).status, 'bad_code');
  assert.equal(c.executor.calls.length, 1);
  c.cleanup();
});

test('HOTP look-ahead: codes generated but never sent do not break the counter', async () => {
  const c = await setupActive();
  assert.equal((await c.sms(`PASAJE 14 ${c.code(3)}`)).status, 'paid');
  assert.equal((await c.sms(`PASAJE 14 ${c.code(0)}`)).status, 'paid'); // counter moved past the skipped ones
  c.cleanup();
});

test('wrong PIN: lockout after 5 failures, no oracle while locked, exponential backoff', async () => {
  const c = await setupActive({ config: { rate10Min: 100 } });
  for (let i = 0; i < 5; i++) assert.equal((await c.sms(`SALDO 9999 ${c.code()}`)).status, 'bad_pin');
  const locked = await c.sms(`SALDO ${PIN} ${c.code()}`);           // right PIN, still locked
  assert.equal(locked.status, 'locked');
  assert.equal((await c.sms(`PASAJE 14 ${c.code()}`)).status, 'locked'); // locks the whole phone, also payments
  assert.equal(c.executor.calls.length, 0);
  c.t.now += 61;
  assert.equal((await c.sms(`SALDO 9999 ${c.code()}`)).status, 'bad_pin');
  for (let i = 0; i < 4; i++) await c.sms(`SALDO 9999 ${c.code()}`);
  const lu = c.rider().guard.lockedUntil - c.t.now;
  assert.ok(lu > 60 && lu <= 120, `second lockout doubles (got ${lu}s)`);
  c.t.now += 121;
  assert.equal((await c.sms(`SALDO ${PIN} ${c.code()}`)).status, 'saldo');
  assert.equal(c.outbox.sent.at(-1).text, 'Te quedan 10 pasajes. Hoy por SMS: 0/4.');
  c.cleanup();
});

test('wrong one-time codes also lock the phone (code brute force)', async () => {
  const c = await setupActive({ config: { rate10Min: 100 } });
  for (let i = 0; i < 5; i++) await c.sms(`PASAJE 14 ${String(100000 + i)}`);
  assert.equal((await c.sms(`PASAJE 14 ${c.code()}`)).status, 'locked');
  assert.equal(c.executor.calls.length, 0);
  c.cleanup();
});

test('unknown phone gets the enrollment hint and nothing is executed', async () => {
  const c = await setupActive();
  const r = await c.gw.handleInbound({ id: 'x1', from: '+584169999999', to: '2662', text: 'PASAJE 14 123456', timestamp: c.t.now });
  assert.equal(r.status, 'unknown_phone');
  assert.equal(r.reply, REPLIES.unknownPhone);
  assert.equal(c.executor.calls.length, 0);
  c.cleanup();
});

test('per-phone rate limit (6 per 10 min), one notice per window', async () => {
  const c = await setupActive(); // ACTIVAR = message 1
  for (let i = 0; i < 5; i++) assert.equal((await c.sms('AYUDA')).status, 'help');
  const r1 = await c.sms('AYUDA'); const r2 = await c.sms(`PASAJE 14 ${c.code()}`);
  assert.equal(r1.status, 'rate_limited'); assert.equal(r1.reply, REPLIES.rate);
  assert.equal(r2.status, 'rate_limited'); assert.equal(r2.reply, null);
  assert.equal(c.executor.calls.length, 0);
  c.t.now += 601;
  assert.equal((await c.sms(`PASAJE 14 ${c.code()}`)).status, 'paid');
  c.cleanup();
});

test('over the daily cap is refused BEFORE calling the chain; resets next day', async () => {
  const c = await setupActive({ max: 3 });
  assert.equal((await c.sms(`PASAJE 14 ${c.code()} 2`)).status, 'paid');
  const r = await c.sms(`PASAJE 14 ${c.code()} 2`);
  assert.equal(r.status, 'over_cap');
  assert.equal(c.executor.calls.length, 1);
  assert.equal((await c.sms(`PASAJE 14 ${c.code()}`)).status, 'paid');
  assert.equal((await c.sms(`PASAJE 14 ${c.code()}`)).status, 'over_cap');
  c.t.now += 86400;
  assert.equal((await c.sms(`PASAJE 14 ${c.code()}`)).status, 'paid');
  c.cleanup();
});

test('not enough fares left', async () => {
  const c = await setupActive({ fares: 1 });
  assert.equal((await c.sms(`PASAJE 14 ${c.code()} 2`)).status, 'no_fares');
  assert.equal(c.executor.calls.length, 0);
  c.cleanup();
});

test('idempotency: the same carrier message id twice -> one fare, no second reply', async () => {
  const c = await setupActive();
  const msg = { id: 'carrier-abc', from: PHONE, to: '2662', text: `PASAJE 14 ${c.code()}`, timestamp: c.t.now };
  const a = await c.gw.handleInbound(msg);
  const sentBefore = c.outbox.sent.length;
  const b = await c.gw.handleInbound({ ...msg });
  assert.equal(a.status, 'paid'); assert.equal(b.duplicate, true); assert.equal(b.status, 'paid');
  assert.equal(c.executor.calls.length, 1); assert.equal(c.outbox.sent.length, sentBefore);
  c.cleanup();
});

test('idempotency under concurrent duplicate delivery, and without a carrier id', async () => {
  const c = await setupActive();
  const msg = { from: PHONE, to: '2662', text: `PASAJE 14 ${c.code()}`, timestamp: c.t.now };
  const rs = await Promise.all([c.gw.handleInbound(msg), c.gw.handleInbound({ ...msg }), c.gw.handleInbound({ ...msg, from: '04121234567' })]);
  assert.equal(rs.filter((r) => r.status === 'paid' && !r.duplicate).length, 1);
  assert.equal(c.executor.calls.length, 1);
  c.cleanup();
});

test('unit allowlist from enrollment is enforced (no code consumed)', async () => {
  const c = await setupActive({ units: ['7'] });
  const before = c.rider().otp.next;
  assert.equal((await c.sms(`PASAJE 14 ${c.code()}`)).status, 'unknown_unit');
  assert.equal(c.rider().otp.next, before);
  assert.equal((await c.sms(`PASAJE 7 ${c.code()}`)).status, 'paid');
  c.cleanup();
});

test('more than 3 fares per SMS is refused', async () => {
  const c = await setupActive();
  const r = await c.sms(`PASAJE 14 ${c.code()} 4`);
  assert.equal(r.status, 'bad_format'); assert.equal(r.reply, REPLIES.max3);
  c.cleanup();
});

test('CAMBIAR PIN needs the old PIN + a code; weak new PIN refused', async () => {
  const c = await setupActive({ config: { rate10Min: 100 } });
  assert.equal((await c.sms(`CAMBIAR PIN ${PIN} 1234 ${c.code()}`)).status, 'weak_pin');
  assert.equal((await c.sms(`CAMBIAR PIN ${PIN} 7395 ${c.code()}`)).status, 'pin_changed');
  assert.equal((await c.sms(`SALDO ${PIN} ${c.code()}`)).status, 'bad_pin');
  assert.equal((await c.sms(`SALDO 7395 ${c.code()}`)).status, 'saldo');
  c.cleanup();
});

test('executor failure -> honest reply, no success claimed, message not retried on redelivery', async () => {
  const c = await setupActive();
  c.executor.payFare = async () => { throw new Error('TIMEOUT'); };
  const msg = { id: 'fail-1', from: PHONE, to: '2662', text: `PASAJE 14 ${c.code()}`, timestamp: c.t.now };
  const r = await c.gw.handleInbound(msg);
  assert.equal(r.status, 'failed'); assert.equal(r.reply, REPLIES.failed);
  assert.equal((await c.gw.handleInbound(msg)).duplicate, true);
  c.cleanup();
});

test('redaction: no phone, PIN or one-time code in any log line', async () => {
  const c = await setupActive();
  const code = c.code();
  await c.sms(`PASAJE 14 ${code}`);
  await c.sms(`SALDO ${PIN} ${c.code()}`);
  await c.sms('PASAJE 14 000000');
  const all = c.lines.join('\n');
  assert.ok(c.lines.length > 5);
  for (const s of [PHONE, PHONE.slice(1), PHONE.slice(4), code, ` ${PIN}`, '000000']) assert.ok(!all.includes(s), `log leaks ${s.slice(0, 3)}...`);
  c.cleanup();
});
