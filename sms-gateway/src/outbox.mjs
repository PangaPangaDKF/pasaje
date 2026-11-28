// Outbound SMS + driver notifier hook.
//  - Twilio adapter only when credentials exist (env TWILIO_ACCOUNT_SID/TWILIO_AUTH_TOKEN/TWILIO_FROM or
//    ~/.config/pasaje-sms/twilio.json {account_sid, auth_token, from}); otherwise SIMULATED (kept in memory + redacted log).
//  - Notifier: HTTP POST to the API lane's notifier (PASAJE_NOTIFIER_URL), signed with the same t=,s= scheme. Events
//    never carry the rider's phone.
import { join } from 'node:path';
import { CONFIG_DIR, readJsonIfExists } from './config.mjs';
import { signBody } from './webhook.mjs';

export function twilioConfig(env = process.env, dir = CONFIG_DIR) {
  if (env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_FROM) return { account_sid: env.TWILIO_ACCOUNT_SID, auth_token: env.TWILIO_AUTH_TOKEN, from: env.TWILIO_FROM };
  const f = readJsonIfExists(join(dir, 'twilio.json'));
  return f && f.account_sid && f.auth_token && f.from ? f : null;
}

export function createOutbox({ log = () => {}, twilio = null, fetchImpl = globalThis.fetch } = {}) {
  const sent = []; // in memory only (the simulator prints it); never written to disk with the raw number
  return {
    channel: twilio ? 'twilio' : 'simulated',
    sent,
    async send(to, text) {
      const item = { to, text, at: Date.now(), channel: twilio ? 'twilio' : 'simulated' };
      sent.push(item); if (sent.length > 200) sent.shift();
      if (!twilio) { log('sms.out.simulated', { to, chars: text.length }); return { ok: true, channel: 'simulated' }; }
      try {
        const r = await fetchImpl(`https://api.twilio.com/2010-04-01/Accounts/${twilio.account_sid}/Messages.json`, {
          method: 'POST',
          headers: { authorization: 'Basic ' + Buffer.from(`${twilio.account_sid}:${twilio.auth_token}`).toString('base64'), 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ To: to, From: twilio.from, Body: text }),
        });
        log('sms.out.twilio', { to, status: r.status });
        return { ok: r.ok, channel: 'twilio', status: r.status };
      } catch (e) { log('sms.out.error', { to, error: e.message }); return { ok: false, channel: 'twilio', error: e.message }; }
    },
  };
}

export function createNotifier({ url = process.env.PASAJE_NOTIFIER_URL || null, secret = process.env.PASAJE_NOTIFIER_SECRET || null, fetchImpl = globalThis.fetch, log = () => {}, clock = () => Math.floor(Date.now() / 1000) } = {}) {
  const events = [];
  return {
    configured: !!url,
    events,
    async notify(event) {
      events.push(event); if (events.length > 200) events.shift();
      if (!url) { log('notify.skipped', { type: event.type, reason: 'PASAJE_NOTIFIER_URL not set' }); return { ok: false, skipped: true }; }
      const raw = JSON.stringify(event);
      const headers = { 'content-type': 'application/json' };
      if (secret) headers['x-pasaje-signature'] = signBody(secret, raw, clock());
      try {
        const r = await fetchImpl(url, { method: 'POST', headers, body: raw });
        log('notify.sent', { type: event.type, status: r.status });
        return { ok: r.ok, status: r.status };
      } catch (e) { log('notify.error', { type: event.type, error: e.message }); return { ok: false, error: e.message }; }
    },
  };
}
