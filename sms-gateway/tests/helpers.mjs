import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from '../src/store.mjs';
import { createGateway } from '../src/gateway.mjs';
import { createFakeExecutor } from '../src/executor.mjs';
import { createOutbox, createNotifier } from '../src/outbox.mjs';
import { makeLogger } from '../src/redact.mjs';
import { hotp, totp } from '../src/otp.mjs';

export const PHONE = '+584121234567';
export const PASS = 'PaSAJEtestPass111111111111111111111111111';
export const PIN = '4821';

export function setup({ otp_type = 'hotp', max = 4, fares = 10, approve = true, activate = true, config = {}, units = null } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'psms-'));
  const t = { now: 1_800_000_000 };
  const clock = () => t.now;
  const lines = [];
  const log = makeLogger({ sink: (l) => lines.push(l), clock: () => t.now * 1000 });
  const store = createStore({ file: join(dir, 'store.json'), masterKey: Buffer.from('psms-test-master-key-0123456789abcdef') });
  const executor = createFakeExecutor({ clock });
  const outbox = createOutbox({ log });
  const notifier = createNotifier({ log, clock, url: null });
  const gw = createGateway({ store, executor, outbox, notifier, log, clock, config });
  gw.addUnit({ id: '14', number: 14, label: 'Unidad 14', aliases: ['PETARE', 'PETARE CHACAO'] });
  gw.addUnit({ id: '7', number: 7, label: 'Unidad 7', aliases: ['LA GUAIRA'] });
  executor.seedPass(PASS, { fares });
  const enr = gw.enroll({ phone_e164: PHONE, pass: PASS, pin: PIN, otp_type, max_fares_per_day: max, units });
  if (approve) executor.approveDelegate(PASS, max);
  const rider = () => store.db.riders[store.phoneKey(PHONE)];
  const code = (offset = 0) => {
    const secret = store.decrypt(rider().otp.secret);
    return rider().otp.type === 'hotp' ? hotp(secret, rider().otp.next + offset) : totp(secret, t.now + offset * 30);
  };
  let seq = 0;
  const sms = (text, extra = {}) => gw.handleInbound({ id: `m${++seq}`, from: PHONE, to: '2662', text, timestamp: t.now, ...extra });
  const ctx = { dir, t, clock, lines, store, executor, outbox, notifier, gw, enr, rider, code, sms, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
  return ctx;
}

export async function setupActive(opts) {
  const c = setup(opts);
  const r = await c.sms(`ACTIVAR ${c.code()}`);
  if (r.status !== 'activated') throw new Error(`activation failed: ${r.status}`);
  return c;
}
