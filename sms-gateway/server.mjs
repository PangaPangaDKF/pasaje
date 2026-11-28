// HTTP front of the SMS gateway (no framework).
//   POST /enroll        Authorization: Bearer <enroll token>   {phone_e164, pass, pin, units?, otp_type?, max_fares_per_day?}
//   POST /units         Authorization: Bearer <enroll token>   {id, label, number?, aliases?, address?, accounts?, driver?}
//   POST /sms/inbound   X-Pasaje-Signature: t=..,s=..          {id?, from, to, text, timestamp}   (carrier/aggregator webhook)
//   POST /enroll-offline Authorization: Bearer <enroll token>  {phone_e164, owner}   (PSJ / SALDO for this number)
//   POST /sms/billing   X-Pasaje-Signature (provider's billing secret)  {message_id, command, status, tariff_cents, provider_commission_cents}
//   POST /aggregator/mo {from, text}   MOCK aggregator (only when AGG_MOCK=1): tariff -> signed MO -> signed billing callback
//   POST /x402/settle/:messageId   MOCK aggregator (AGG_MOCK=1) bills that message's commission over HTTP 402 (x402 v1,
//        exact, Solana USDC): no X-PAYMENT -> 402 requirements; X-PAYMENT -> verify + settle -> 200 + X-PAYMENT-RESPONSE.
//        Config: AGG_USDC_MINT, AGG_USDC_ATA (payTo), AGG_BS_PER_USDC (1000), AGG_X402_NETWORK, AGG_SOLANA_RPC|RPC_URL.
//   GET  /billing       commissions recorded + Pasaje bolivar float left (Bearer enroll token)
//   GET  /health
import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { buildApp } from './src/app.mjs';
import { verifySignature, SIG_HEADER } from './src/webhook.mjs';
import { verifyBilling } from './src/billing.mjs';
import { createAggregator } from './src/aggregator.mjs';
import { createX402Settler, x402ConfigFromEnv, rpcSender } from './src/x402.mjs';

const MAX_BODY = 8 * 1024;

function readRaw(req) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0;
    req.on('data', (c) => { n += c.length; if (n > MAX_BODY) { reject(new Error('TOO_LARGE')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
function bearerOk(req, token) {
  const got = Buffer.from(String(req.headers.authorization || '').replace(/^Bearer\s+/i, ''));
  const want = Buffer.from(token.toString('base64'));
  return got.length === want.length && timingSafeEqual(got, want);
}

export function createServer(app = buildApp(), { clock = () => Math.floor(Date.now() / 1000), aggMock = process.env.AGG_MOCK === '1', selfUrl = null, x402 = undefined } = {}) {
  const { gateway, executor, outbox, notifier, log, billing } = app;
  let settler = null; let x402Cfg = null;
  const x402Settler = () => {
    if (settler) return settler;
    x402Cfg = x402 === undefined ? x402ConfigFromEnv() : x402;
    if (!x402Cfg) return null;
    const sender = x402Cfg.send ?? rpcSender({ rpcUrl: x402Cfg.rpcUrl });
    settler = createX402Settler({ ledger: billing, log, ...x402Cfg, send: sender, status: x402Cfg.status ?? sender.status });
    return settler;
  };
  let aggregator = null;
  const agg = (srv) => (aggregator ??= createAggregator({
    inboundUrl: `${selfUrl ?? `http://127.0.0.1:${srv.address().port}`}/sms/inbound`, billingUrl: `${selfUrl ?? `http://127.0.0.1:${srv.address().port}`}/sms/billing`,
    webhookSecret: app.webhookSecret(), billingSecret: app.billingSecret(), outbox, clock,
  }));
  const server = http.createServer(async (req, res) => {
    try {
      if (req.method === 'GET' && req.url === '/health') return json(res, 200, { ok: true, executor: executor.kind, executorReady: executor.kind === 'fake' || !!executor.ready, executorStatus: executor.status || null, outbox: outbox.channel, notifier: notifier.configured, api: app.api?.configured ?? false, aggregator_mock: aggMock });
      if (req.method === 'GET' && req.url === '/billing') {
        if (!bearerOk(req, app.enrollToken())) return json(res, 401, { error: 'UNAUTHORIZED' });
        return json(res, 200, { records: billing.all(), pasaje_bs_float_cents: billing.balanceCents() });
      }
      if (req.method !== 'POST') return json(res, 404, { error: 'NOT_FOUND' });
      const raw = await readRaw(req);
      if (req.url === '/sms/inbound') {
        const v = verifySignature({ header: req.headers[SIG_HEADER], raw, secret: app.webhookSecret(), nowSec: clock() });
        if (!v.ok) { log('webhook.rejected', { why: v.why }); return json(res, 401, { error: 'BAD_SIGNATURE', why: v.why }); }
        const body = JSON.parse(raw.toString('utf8'));
        const r = await gateway.handleInbound(body);
        return json(res, 200, { status: r.status, duplicate: !!r.duplicate, signature: r.signature || null });   // the reply itself goes out by SMS, not in this body
      }
      if (req.url === '/sms/billing') {
        const v = verifyBilling({ header: req.headers[SIG_HEADER], raw, secret: app.billingSecret(), nowSec: clock() });
        if (!v.ok) { log('billing.rejected', { why: v.why }); return json(res, 401, { error: 'BAD_SIGNATURE', why: v.why }); }
        const r = await billing.record(JSON.parse(raw.toString('utf8')));
        return json(res, 200, { ok: true, duplicate: r.duplicate, provider_commission_cents: r.record.provider_commission_cents, pasaje_bs_float_cents: billing.balanceCents() });
      }
      if (req.url.startsWith('/x402/settle/')) {
        if (!aggMock) return json(res, 404, { error: 'NOT_FOUND' });
        let id = '';
        try { id = decodeURIComponent(req.url.slice('/x402/settle/'.length)); } catch { /* bad escape */ }
        if (!/^[\w.-]{1,64}$/.test(id)) return json(res, 404, { error: 'UNKNOWN_MESSAGE' });
        const s = x402Settler();
        if (!s) return json(res, 503, { error: 'X402_NOT_CONFIGURED' });
        const resource = `${x402Cfg.publicBase ?? selfUrl ?? `http://${req.headers.host}`}${req.url}`;
        const r = await s.handle({ messageId: id, resource, paymentHeader: req.headers['x-payment'] });
        res.writeHead(r.status, { 'content-type': 'application/json', ...r.headers });
        return res.end(JSON.stringify(r.body));
      }
      if (req.url === '/aggregator/mo') {
        if (!aggMock) return json(res, 404, { error: 'NOT_FOUND' });
        const body = JSON.parse(raw.toString('utf8'));
        if (typeof body.from !== 'string' || typeof body.text !== 'string' || body.text.length > 200) return json(res, 400, { error: 'BAD_MO' });
        return json(res, 200, await agg(server).mo({ from: body.from, text: body.text }));
      }
      if (req.url === '/enroll-offline') {
        if (!bearerOk(req, app.enrollToken())) return json(res, 401, { error: 'UNAUTHORIZED' });
        return json(res, 200, gateway.enrollOffline(JSON.parse(raw.toString('utf8'))));
      }
      if (req.url === '/enroll' || req.url === '/units') {
        if (!bearerOk(req, app.enrollToken())) return json(res, 401, { error: 'UNAUTHORIZED' });
        const body = JSON.parse(raw.toString('utf8'));
        if (req.url === '/units') return json(res, 200, gateway.addUnit(body));
        return json(res, 200, gateway.enroll(body));
      }
      return json(res, 404, { error: 'NOT_FOUND' });
    } catch (e) {
      const code = e.message === 'TOO_LARGE' ? 413 : e instanceof SyntaxError ? 400 : /^[A-Z_]+$/.test(e.message) ? 400 : 500;
      log('http.error', { url: req.url, error: e.message });
      return json(res, code, { error: code === 500 ? 'INTERNAL' : e.message });
    }
  });
  return server;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.PORT || 8790);
  createServer().listen(port, '127.0.0.1', () => process.stderr.write(`pasaje-sms listening on 127.0.0.1:${port} (pid ${process.pid})\n`));
}
