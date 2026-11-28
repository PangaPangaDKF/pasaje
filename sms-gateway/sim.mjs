#!/usr/bin/env node
// Demo simulator: plays the carrier. Every SMS goes through the SAME signed-webhook check and gateway as production.
//   node sms-gateway/sim.mjs --setup [--from +584121234567] [--pin 4821]   demo units + rider + approval + ACTIVAR
//   node sms-gateway/sim.mjs "PASAJE 14 auto" --from +584121234567        "auto" = next code from the rider's app
//   node sms-gateway/sim.mjs "SALDO 4821 auto" --from +584121234567
//   node sms-gateway/sim.mjs --code --from +584121234567                   prints the next code (emulates the authenticator)
//   add --url http://127.0.0.1:8790 to send to a running server.js instead of in-process
// Data: ~/.local/share/pasaje-sms/sim/ (fake chain + store), secrets: ~/.config/pasaje-sms/sim/ (never in git).
import { join } from 'node:path';
import { DATA_DIR, CONFIG_DIR, ensureDir } from './src/config.mjs';
import { buildApp } from './src/app.mjs';
import { signBody, verifySignature } from './src/webhook.mjs';
import { hotp, totp } from './src/otp.mjs';
import { normalizePhone } from './src/parser.mjs';

const args = process.argv.slice(2);
const opt = (name, def = null) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
const flag = (name) => args.includes(name);
const from = normalizePhone(opt('--from', '+584120000001'));
const url = opt('--url');
const dataDir = ensureDir(process.env.PASAJE_SMS_DATA || join(DATA_DIR, 'sim'));
const configDir = ensureDir(process.env.PASAJE_SMS_CONFIG || join(CONFIG_DIR, 'sim'));
const app = buildApp({ dataDir, configDir, executorKind: 'fake', log: Object.assign(() => {}, { lines: [] }) });
const saveChain = () => app.executor.persist();
const DEMO_PASS = 'PaSAJEdemoPass1111111111111111111111111111';

function nextCode(phone) {
  const r = app.store.db.riders[app.store.phoneKey(phone)];
  if (!r) throw new Error('rider not enrolled: run --setup first');
  const secret = app.store.decrypt(r.otp.secret);
  return r.otp.type === 'hotp' ? hotp(secret, r.otp.next) : totp(secret, Math.floor(Date.now() / 1000));
}

async function sendSms(text) {
  const body = JSON.stringify({ id: `sim-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`, from, to: '2662', text, timestamp: Math.floor(Date.now() / 1000) });
  const header = signBody(app.webhookSecret(), Buffer.from(body), Math.floor(Date.now() / 1000));
  if (url) {
    const r = await fetch(`${url}/sms/inbound`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-pasaje-signature': header }, body });
    return { http: r.status, ...(await r.json()) };
  }
  const v = verifySignature({ header, raw: Buffer.from(body), secret: app.webhookSecret(), nowSec: Math.floor(Date.now() / 1000) });
  if (!v.ok) return { status: 'webhook_rejected', why: v.why };
  const r = await app.gateway.handleInbound(JSON.parse(body));
  saveChain();
  return r;
}

function show(text, r) {
  console.log(`📱 ${from.slice(0, 7)}*** -> 2662: ${text.replace(/\b\d{6}\b/g, '******')}`);
  const out = app.outbox.sent.at(-1);
  console.log(`   estado: ${r.status}${r.signature ? `  tx: ${r.signature}` : ''}`);
  if (out) console.log(`💬 2662 -> ${from.slice(0, 7)}***: ${out.text}`);
  else if (url) console.log('💬 (la respuesta la envia el servidor por su outbox)');
  const ev = app.notifier.events.at(-1);
  if (ev && r.status === 'paid') console.log(`🚌 chofer (${ev.unit_label}): +${ev.fares} pasaje(s) ${app.notifier.configured ? 'notificado' : '(notifier no configurado: PASAJE_NOTIFIER_URL)'}`);
}

if (flag('--setup')) {
  const pin = opt('--pin', '4821');
  app.gateway.addUnit({ id: '14', number: 14, label: 'Unidad 14', aliases: ['PETARE', 'PETARE CHACAO'], driver: 'chofer-demo-14' });
  app.gateway.addUnit({ id: '7', number: 7, label: 'Unidad 7', aliases: ['LA GUAIRA'], driver: 'chofer-demo-7' });
  app.executor.seedPass(DEMO_PASS, { fares: 10 });
  const e = app.gateway.enroll({ phone_e164: from, pass: DEMO_PASS, pin, max_fares_per_day: 4 });
  console.log('Inscripcion (online): secreto para la app de codigos (se muestra UNA vez):');
  console.log(`  ${e.otpauth}`);
  app.executor.approveDelegate(DEMO_PASS, 4); // = the rider signs set_sms_delegate(delegate, 4) in the app
  saveChain();
  console.log('Limite diario aprobado on-chain (simulado): 4 pasajes/dia. Pasaje con 10 pasajes.');
  const code = nextCode(from);
  show(`ACTIVAR ${code}`, await sendSms(`ACTIVAR ${code}`));
} else if (flag('--code')) {
  console.log(nextCode(from));
} else {
  const raw = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')));
  if (!raw) { console.error('uso: node sms-gateway/sim.mjs "PASAJE 14 auto" --from +584121234567   (o --setup / --code)'); process.exit(2); }
  const text = raw.replace(/\bauto\b/i, () => nextCode(from));
  show(text, await sendSms(text));
}
