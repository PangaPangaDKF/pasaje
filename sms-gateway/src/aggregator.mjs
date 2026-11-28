// MOCK messaging AGGREGATOR (premium short code with MO billing) for the hackathon demo. In production this is a
// contracted provider (Movistar/Digitel/Movilnet short code); here it is simulated so the demo shows the whole chain:
//   rider SMS -> aggregator applies its tariff to the rider's saldo -> delivers the MO to Pasaje (signed webhook)
//   -> sends Pasaje a SIGNED billing callback (message id, tariff, commission, status) -> Pasaje records the commission.
// The aggregator holds its own secrets (webhook secret shared with Pasaje's inbound; billing secret for callbacks).
import { createHash, randomBytes } from 'node:crypto';
import { signBody } from './webhook.mjs';

/** Tariff per command in bolivar cents (configurable: AGG_TARIFFS='{"PSJ":2500,"SALDO":1500,"AYUDA":0,"*":2500}'). */
export function loadTariffs(env = process.env.AGG_TARIFFS) {
  const def = { PSJ: 2500, SALDO: 1500, AYUDA: 0, '*': 2500 };
  if (!env) return def;
  try { return { ...def, ...JSON.parse(env) }; } catch { return def; }
}
export const commandOf = (text) => {
  const w = String(text ?? '').trim().split(/\s+/)[0]?.toUpperCase() ?? '';
  return ['PSJ', 'SALDO', 'AYUDA', 'PASAJE', 'ACTIVAR', 'CAMBIAR'].includes(w) ? w : 'OTRO';
};

/**
 * createAggregator({ inboundUrl, billingUrl, webhookSecret, billingSecret, tariffs, commissionPct, outbox, fetchImpl, clock })
 *   mo({ from, text }) -> { message_id, command, tariff_cents, provider_commission_cents, inbound, billing, reply }
 */
export function createAggregator({ inboundUrl, billingUrl, webhookSecret, billingSecret, tariffs = loadTariffs(), commissionPct = Number(process.env.AGG_COMMISSION_PCT ?? 40),
  outbox = null, fetchImpl = globalThis.fetch, clock = () => Math.floor(Date.now() / 1000) }) {
  const post = async (url, obj, secret) => {
    const raw = JSON.stringify(obj);
    const r = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-pasaje-signature': signBody(secret, raw, clock()) }, body: raw });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  return {
    async mo({ from, text, id = null }) {
      const message_id = id ?? `agg-${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;
      const command = commandOf(text);
      const tariff = Number(tariffs[command] ?? tariffs['*']);
      const commission = Math.round((tariff * commissionPct) / 100);
      const sentBefore = outbox ? outbox.sent.length : 0;
      const t0 = Date.now();
      const inbound = await post(inboundUrl, { id: message_id, from, to: 'PASAJE', text, timestamp: clock() }, webhookSecret);
      const delivered = inbound.status === 200;
      const billing = await post(billingUrl, {
        message_id, command, status: delivered ? 'billed' : 'failed', tariff_cents: delivered ? tariff : 0,
        provider_commission_cents: delivered ? commission : 0, phone_ref: createHash('sha256').update(String(from)).digest('hex').slice(0, 16),
        billed_at: new Date().toISOString(),
      }, billingSecret);
      const reply = outbox ? outbox.sent.slice(sentBefore).filter((m) => m.to === from).map((m) => m.text).pop() ?? null : null;
      return { message_id, command, tariff_cents: tariff, provider_commission_cents: commission, inbound, billing, reply, ms: Date.now() - t0 };
    },
  };
}
