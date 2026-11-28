// PSJ (offline partial-signing fare) + SALDO for enrolled numbers + the MOCK aggregator with signed billing callbacks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseOfflineCmd } from '../src/offline-cmd.mjs';
import { createBillingLedger } from '../src/billing.mjs';
import { createServer } from '../server.mjs';
import { buildApp } from '../src/app.mjs';
import { signBody } from '../src/webhook.mjs';
import { setup, PHONE } from './helpers.mjs';

const SIG = '5'.repeat(44) + 'Kx'.repeat(22); // 88 base58 chars
const OWNER = '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin';

function fakeApi({ fail = null } = {}) {
  const calls = [];
  return {
    configured: true, calls,
    async redeem(a) {
      calls.push(a);
      if (fail) throw Object.assign(new Error(fail), { code: fail });
      return { ok: true, unit: a.unit, fares_left: '22', offline_slots: 4, signature: 'sigX', explorer: 'x' };
    },
    async pass() { return { fares: '21', offline_slots: 3 }; },
  };
}

test('parser: PSJ keeps the base58 case; SALDO alone; anything else falls through', () => {
  assert.deepEqual(parseOfflineCmd(`PSJ 14 3 ${SIG}`), { cmd: 'PSJ', unit: '14', k: 3, signature: SIG });
  assert.deepEqual(parseOfflineCmd(`  psj  unidad   14  0  ${SIG} `), { cmd: 'PSJ', unit: 'unidad 14', k: 0, signature: SIG });
  assert.deepEqual(parseOfflineCmd('saldo'), { cmd: 'SALDO_SIMPLE' });
  assert.equal(parseOfflineCmd('SALDO 4821 123456'), null, 'PIN+code SALDO stays on the OTP grammar');
  assert.equal(parseOfflineCmd('PSJ 14 482913'), null, 'old delegate code form falls through');
  assert.equal(parseOfflineCmd(`PSJ 14 12 ${SIG}`), null, 'k is one digit');
  assert.equal(parseOfflineCmd(`PSJ 14 1 ${SIG.replace('K', '0')}`), null, 'not base58');
  assert.equal(parseOfflineCmd('x'.repeat(300)), null);
});

test('gateway: PSJ from an enrolled number -> coordinator redeem -> reply with fares left + offline slots', async () => {
  const c = setup({ approve: false, activate: false });
  const api = fakeApi();
  const { createGateway } = await import('../src/gateway.mjs');
  const gw = createGateway({ store: c.store, executor: c.executor, outbox: c.outbox, notifier: c.notifier, api, clock: c.clock });
  let n = 0;
  const sms = (text, from = PHONE) => gw.handleInbound({ id: `o${++n}`, from, to: 'PASAJE', text, timestamp: c.t.now });
  assert.equal((await sms(`PSJ 14 1 ${SIG}`)).status, 'unknown_phone', 'not linked yet');
  gw.enrollOffline({ phone_e164: '0412-1234567', owner: OWNER });
  const r = await sms(`PSJ 14 1 ${SIG}`);
  assert.equal(r.status, 'paid');
  assert.equal(r.reply, 'Pasaje pagado a Unidad 14. Te quedan 22. Pagos sin internet disponibles: 4.');
  assert.deepEqual(api.calls[0], { owner: OWNER, unit: '14', k: 1, signature: SIG });
  assert.ok(r.reply.length <= 160 && /^[\x20-\x7e]+$/.test(r.reply), 'GSM-7 safe, one SMS');
  const { unitLabel } = await import('../src/gateway.mjs');
  assert.equal(unitLabel('unidad 14'), 'Unidad 14', 'on-chain name "Unidad 14" is not doubled');
  assert.equal(unitLabel('14'), 'Unidad 14');
  const s = await sms('SALDO');
  assert.equal(s.reply, 'Te quedan 21 pasajes. Pagos sin internet disponibles: 3.');
  // same carrier id twice -> no second redeem
  await gw.handleInbound({ id: 'dup', from: PHONE, to: 'PASAJE', text: `PSJ 14 2 ${SIG}`, timestamp: c.t.now });
  const d = await gw.handleInbound({ id: 'dup', from: PHONE, to: 'PASAJE', text: `PSJ 14 2 ${SIG}`, timestamp: c.t.now });
  assert.equal(d.duplicate, true);
  assert.equal(api.calls.length, 2);
  assert.throws(() => gw.enrollOffline({ phone_e164: 'x', owner: OWNER }), /BAD_PHONE/);
  assert.throws(() => gw.enrollOffline({ phone_e164: PHONE, owner: 'nope' }), /BAD_OWNER/);
  c.cleanup();
});

test('gateway: coordinator refusals become honest replies (nothing charged)', async () => {
  const { createGateway } = await import('../src/gateway.mjs');
  for (const [code, re] of [['BAD_SIGNATURE', /Firma invalida/], ['SLOT_USED', /ya se uso/], ['NO_SLOT', /no esta activo/], ['API_UNAVAILABLE', /No se cobro nada/]]) {
    const c = setup({ approve: false });
    const gw = createGateway({ store: c.store, executor: c.executor, outbox: c.outbox, notifier: c.notifier, api: fakeApi({ fail: code }), clock: c.clock });
    gw.enrollOffline({ phone_e164: PHONE, owner: OWNER });
    const r = await gw.handleInbound({ id: code, from: PHONE, to: 'P', text: `PSJ 14 0 ${SIG}`, timestamp: c.t.now });
    assert.equal(r.status, 'failed');
    assert.match(r.reply, re);
    c.cleanup();
  }
});

test('billing ledger: idempotent by message id, commission paid from the Pasaje bolivar float, bad input refused', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'psms-b-'));
  const file = join(dir, 'l.jsonl');
  const inserted = [];
  const L = createBillingLedger({ file, floatCents: 100_000, supabase: { insert: async (r) => { inserted.push(r); return { status: 201 }; } } });
  const cb = { message_id: 'agg-1', command: 'PSJ', status: 'billed', tariff_cents: 2500, provider_commission_cents: 1000, phone_ref: 'ab' };
  const a = await L.record(cb);
  assert.equal(a.duplicate, false);
  assert.equal(a.record.float_after_cents, 99_000);
  assert.equal((await L.record(cb)).duplicate, true);
  assert.equal(L.balanceCents(), 99_000);
  assert.equal(inserted.length, 1, 'Supabase gets one row');
  await assert.rejects(L.record({ ...cb, message_id: 'x y' }), /BAD_MESSAGE_ID/);
  await assert.rejects(L.record({ ...cb, message_id: 'agg-2', tariff_cents: -1 }), /BAD_AMOUNT/);
  await assert.rejects(L.record({ ...cb, message_id: 'agg-3', status: 'paid?' }), /BAD_STATUS/);
  const failed = await L.record({ ...cb, message_id: 'agg-4', status: 'failed' });
  assert.equal(failed.record.provider_commission_cents, 0, 'failed delivery owes nothing');
  const reread = createBillingLedger({ file, floatCents: 100_000, supabase: null });
  assert.equal(reread.size, 2, 'ledger survives restarts');
  assert.ok(!readFileSync(file, 'utf8').includes(PHONE), 'no raw phone in the ledger');
  rmSync(dir, { recursive: true, force: true });
});

test('HTTP: mock aggregator -> signed MO -> PSJ redeem -> signed billing callback -> commission recorded; forged callbacks refused', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'psms-agg-'));
  const log = Object.assign(() => {}, { lines: [] });
  const api = fakeApi();
  const app = buildApp({ dataDir: join(dir, 'data'), configDir: join(dir, 'cfg'), executorKind: 'fake', log, api });
  const srv = createServer(app, { aggMock: true });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const post = (path, body, headers = {}) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  try {
    const token = app.enrollToken().toString('base64');
    assert.equal((await post('/enroll-offline', { phone_e164: PHONE, owner: OWNER })).status, 401);
    assert.equal((await post('/enroll-offline', { phone_e164: PHONE, owner: OWNER }, { authorization: `Bearer ${token}` })).status, 200);
    const mo = await (await post('/aggregator/mo', { from: PHONE, text: `PSJ 14 0 ${SIG}` })).json();
    assert.equal(mo.inbound.status, 200);
    assert.equal(mo.inbound.body.status, 'paid');
    assert.equal(mo.billing.status, 200);
    assert.equal(mo.tariff_cents, 2500);
    assert.equal(mo.billing.body.provider_commission_cents, 1000);
    assert.match(mo.reply, /^Pasaje pagado a Unidad 14\. Te quedan 22/);
    const saldo = await (await post('/aggregator/mo', { from: PHONE, text: 'SALDO' })).json();
    assert.equal(saldo.tariff_cents, 1500);
    assert.match(saldo.reply, /Te quedan 21 pasajes\. Pagos sin internet disponibles: 3/);
    const b = await (await fetch(`${base}/billing`, { headers: { authorization: `Bearer ${token}` } })).json();
    assert.equal(b.records.length, 2);
    assert.equal(b.pasaje_bs_float_cents, 1_000_000 - 1000 - 600);
    // a billing callback signed with the wrong secret (or none) is refused
    const raw = JSON.stringify({ message_id: 'evil', command: 'PSJ', status: 'billed', tariff_cents: 1, provider_commission_cents: 999999 });
    assert.equal((await fetch(base + '/sms/billing', { method: 'POST', body: raw })).status, 401);
    assert.equal((await fetch(base + '/sms/billing', { method: 'POST', body: raw, headers: { 'x-pasaje-signature': signBody(app.webhookSecret(), Buffer.from(raw), Math.floor(Date.now() / 1000)) } })).status, 401);
  } finally { await new Promise((r) => srv.close(r)); rmSync(dir, { recursive: true, force: true }); }
});

test('HTTP: the mock aggregator is OFF unless AGG_MOCK=1', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'psms-off-'));
  const app = buildApp({ dataDir: join(dir, 'data'), configDir: join(dir, 'cfg'), executorKind: 'fake', log: Object.assign(() => {}, { lines: [] }), api: fakeApi() });
  const srv = createServer(app, { aggMock: false });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const r = await fetch(`http://127.0.0.1:${srv.address().port}/aggregator/mo`, { method: 'POST', body: '{"from":"x","text":"SALDO"}' });
    assert.equal(r.status, 404);
  } finally { await new Promise((r) => srv.close(r)); rmSync(dir, { recursive: true, force: true }); }
});
