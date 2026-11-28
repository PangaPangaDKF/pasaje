// HTTP front of the SMS gateway (no framework).
//   POST /enroll        Authorization: Bearer <enroll token>   {phone_e164, pass, pin, units?, otp_type?, max_fares_per_day?}
//   POST /units         Authorization: Bearer <enroll token>   {id, label, number?, aliases?, address?, accounts?, driver?}
//   POST /sms/inbound   X-Pasaje-Signature: t=..,s=..          {id?, from, to, text, timestamp}   (carrier/aggregator webhook)
//   GET  /health
import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { buildApp } from './src/app.mjs';
import { verifySignature, SIG_HEADER } from './src/webhook.mjs';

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

export function createServer(app = buildApp(), { clock = () => Math.floor(Date.now() / 1000) } = {}) {
  const { gateway, executor, outbox, notifier, log } = app;
  return http.createServer(async (req, res) => {
    try {
      if (req.method === 'GET' && req.url === '/health') return json(res, 200, { ok: true, executor: executor.kind, executorReady: executor.kind === 'fake' || !!executor.ready, executorStatus: executor.status || null, outbox: outbox.channel, notifier: notifier.configured });
      if (req.method !== 'POST') return json(res, 404, { error: 'NOT_FOUND' });
      const raw = await readRaw(req);
      if (req.url === '/sms/inbound') {
        const v = verifySignature({ header: req.headers[SIG_HEADER], raw, secret: app.webhookSecret(), nowSec: clock() });
        if (!v.ok) { log('webhook.rejected', { why: v.why }); return json(res, 401, { error: 'BAD_SIGNATURE', why: v.why }); }
        const body = JSON.parse(raw.toString('utf8'));
        const r = await gateway.handleInbound(body);
        return json(res, 200, { status: r.status, duplicate: !!r.duplicate, signature: r.signature || null });   // the reply itself goes out by SMS, not in this body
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
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.PORT || 8790);
  createServer().listen(port, '127.0.0.1', () => process.stderr.write(`pasaje-sms listening on 127.0.0.1:${port} (pid ${process.pid})\n`));
}
