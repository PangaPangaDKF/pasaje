// OFFLINE with an EXTERNAL wallet: the phone's DELEGATE key signs and the SMS says so with "D<k>"
// ("PSJ <unidad> D<k> <firma>", api/src/offline-builder.mjs smsBody mode "delegate"). The gateway forwards the mode;
// the API verifies against the delegate recorded on-chain. Old "PSJ <unidad> <k> <firma>" keeps working unchanged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseOfflineCmd } from '../src/offline-cmd.mjs';
import { setup, PHONE } from './helpers.mjs';

const SIG = '5'.repeat(44) + 'Kx'.repeat(22); // 88 base58 chars
const OWNER = '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin';

test('parser: "D<k>" = delegate mode (any case); "<k>" stays owner mode with the same shape as before', () => {
  assert.deepEqual(parseOfflineCmd(`PSJ unidad 14 D3 ${SIG}`), { cmd: 'PSJ', unit: 'unidad 14', k: 3, signature: SIG, mode: 'delegate' });
  assert.deepEqual(parseOfflineCmd(`psj 14 d0 ${SIG}`), { cmd: 'PSJ', unit: '14', k: 0, signature: SIG, mode: 'delegate' });
  assert.deepEqual(parseOfflineCmd(`PSJ unidad d 2 ${SIG}`), { cmd: 'PSJ', unit: 'unidad d', k: 2, signature: SIG }, 'a unit ending in "d" is not a mode');
  assert.deepEqual(parseOfflineCmd(`PSJ 14 3 ${SIG}`), { cmd: 'PSJ', unit: '14', k: 3, signature: SIG });
  assert.equal(parseOfflineCmd(`PSJ 14 D12 ${SIG}`), null, 'k is one digit');
  assert.equal(parseOfflineCmd(`PSJ 14 X3 ${SIG}`), null);
});

test('gateway: a delegate SMS is redeemed with mode "delegate"; an owner SMS sends no mode', async () => {
  const c = setup({ approve: false, activate: false });
  const calls = [];
  const api = { configured: true, async redeem(a) { calls.push(a); return { ok: true, unit: a.unit, fares_left: '21', offline_slots: 3, signature: 'sigD', explorer: 'x' }; }, async pass() { return { fares: '21', offline_slots: 3 }; } };
  const { createGateway } = await import('../src/gateway.mjs');
  const gw = createGateway({ store: c.store, executor: c.executor, outbox: c.outbox, notifier: c.notifier, api, clock: c.clock });
  gw.enrollOffline({ phone_e164: '0412-1234567', owner: OWNER });
  const r = await gw.handleInbound({ id: 'd1', from: PHONE, to: 'PASAJE', text: `PSJ 14 D1 ${SIG}`, timestamp: c.t.now });
  assert.equal(r.status, 'paid');
  assert.deepEqual(calls[0], { owner: OWNER, unit: '14', k: 1, signature: SIG, mode: 'delegate' });
  await gw.handleInbound({ id: 'o1', from: PHONE, to: 'PASAJE', text: `PSJ 14 2 ${SIG}`, timestamp: c.t.now });
  assert.deepEqual(calls[1], { owner: OWNER, unit: '14', k: 2, signature: SIG });
});

test('gateway: daily cap / revoked delegate get their own honest reply (one GSM-7 SMS)', async () => {
  const c = setup({ approve: false, activate: false });
  let code = 'SMS_CAP';
  const api = { configured: true, async redeem() { throw Object.assign(new Error(code), { code }); }, async pass() { return { fares: '1' }; } };
  const { createGateway } = await import('../src/gateway.mjs');
  const gw = createGateway({ store: c.store, executor: c.executor, outbox: c.outbox, notifier: c.notifier, api, clock: c.clock });
  gw.enrollOffline({ phone_e164: '0412-1234567', owner: OWNER });
  const cap = await gw.handleInbound({ id: 'c1', from: PHONE, to: 'PASAJE', text: `PSJ 14 D1 ${SIG}`, timestamp: c.t.now });
  assert.match(cap.reply, /limite de pasajes por dia/);
  code = 'NO_DELEGATE';
  const nd = await gw.handleInbound({ id: 'c2', from: PHONE, to: 'PASAJE', text: `PSJ 14 D2 ${SIG}`, timestamp: c.t.now });
  assert.match(nd.reply, /ya no esta autorizado/);
  for (const r of [cap, nd]) assert.ok(r.reply.length <= 160 && /^[\x20-\x7e]+$/.test(r.reply));
});

test('api client forwards the mode to POST /offline/redeem (owner mode body unchanged)', async () => {
  const { createApiClient } = await import('../src/api-client.mjs');
  const bodies = [];
  const fetchImpl = async (_url, init) => { bodies.push(JSON.parse(init.body)); return new Response(JSON.stringify({ ok: true }), { status: 200 }); };
  const api = createApiClient({ url: 'http://api.test', fetchImpl });
  await api.redeem({ owner: OWNER, unit: '14', k: 1, signature: SIG, mode: 'delegate' });
  await api.redeem({ owner: OWNER, unit: '14', k: 1, signature: SIG });
  assert.deepEqual(bodies[0], { owner: OWNER, unit: '14', k: 1, signature: SIG, channel: 'sms', mode: 'delegate' });
  assert.deepEqual(bodies[1], { owner: OWNER, unit: '14', k: 1, signature: SIG, channel: 'sms' });
});
