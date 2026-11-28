import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from '../server.mjs';
import { buildApp } from '../src/app.mjs';
import { signBody } from '../src/webhook.mjs';

test('HTTP: /enroll needs the bearer token, /sms/inbound needs a valid fresh HMAC', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'psms-'));
  const sink = []; const log = Object.assign((e, d) => sink.push(e), { lines: sink });
  const app = buildApp({ dataDir: join(dir, 'data'), configDir: join(dir, 'cfg'), executorKind: 'fake', log });
  const srv = createServer(app);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const token = app.enrollToken().toString('base64');
    const post = (path, body, headers = {}) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body });
    assert.equal((await post('/enroll', '{}')).status, 401);
    assert.equal((await post('/units', JSON.stringify({ id: '14', label: 'Unidad 14', number: 14 }), { authorization: `Bearer ${token}` })).status, 200);
    const er = await post('/enroll', JSON.stringify({ phone_e164: '+584121234567', pass: 'PaSAJEtestPass111111111111111111111111111', pin: '4821' }), { authorization: `Bearer ${token}` });
    assert.equal(er.status, 200); assert.equal((await er.json()).status, 'pending');
    assert.equal((await post('/enroll', JSON.stringify({ phone_e164: 'x', pass: 'y', pin: '1' }), { authorization: `Bearer ${token}` })).status, 400);

    const body = JSON.stringify({ id: 'h1', from: '+584121234567', to: '2662', text: 'AYUDA', timestamp: Math.floor(Date.now() / 1000) });
    const now = Math.floor(Date.now() / 1000);
    assert.equal((await post('/sms/inbound', body)).status, 401);
    assert.equal((await post('/sms/inbound', body, { 'x-pasaje-signature': signBody(app.webhookSecret(), Buffer.from(body), now - 400) })).status, 401);
    assert.equal((await post('/sms/inbound', body.replace('AYUDA', 'SALDO'), { 'x-pasaje-signature': signBody(app.webhookSecret(), Buffer.from(body), now) })).status, 401);
    const ok = await post('/sms/inbound', body, { 'x-pasaje-signature': signBody(app.webhookSecret(), Buffer.from(body), now) });
    assert.equal(ok.status, 200); assert.equal((await ok.json()).status, 'help');
    assert.match(app.outbox.sent.at(-1).text, /^Pasaje SMS:/);
    const h = await (await fetch(base + '/health')).json();
    assert.equal(h.executor, 'fake'); assert.equal(h.outbox, 'simulated');
  } finally { await new Promise((r) => srv.close(r)); rmSync(dir, { recursive: true, force: true }); }
});
