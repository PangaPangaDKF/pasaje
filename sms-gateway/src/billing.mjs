// Provider billing ledger. The messaging provider (premium short code / MO billing) charges each incoming message to the
// rider's prepaid saldo and sends Pasaje a SIGNED billing callback. Pasaje NEVER touches the rider's saldo: it records
// the provider's charge and the provider_commission it owes, paid from Pasaje's bolivar float (record only).
//   ledger: JSONL file (mode 600) + Supabase table provider_commissions when SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY exist.
// Idempotent by provider message id. Amounts in bolivar cents (integers).
// x402 (src/x402.mjs): when Pasaje's agent pays a commission in USDC, markSettled() appends a
// {type:'x402_settle', message_id, settled_tx, settled_usdc, settled_at} line; on load it is merged into its record and
// that commission no longer comes out of the bolivar float (paid_from 'x402_usdc').
// Supabase: provider_commissions has no settled_* columns yet, so settlements stay in the JSONL ledger (open item).
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { ensureDir } from './config.mjs';
import { verifySignature } from './webhook.mjs';

const CENTS_RE = /^\d{1,12}$/;

export function createBillingLedger({ file = null, floatCents = Number(process.env.PASAJE_BS_FLOAT_CENTS ?? 10_000_00), supabase = supabaseFromEnv(), log = () => {} } = {}) {
  const byId = new Map();
  if (file && existsSync(file)) for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line);
      if (r.type === 'x402_settle') { const prev = byId.get(r.message_id); if (prev) applySettle(prev, r); } else byId.set(r.message_id, r);
    } catch { /* torn line */ }
  }
  const spent = () => [...byId.values()].reduce((s, r) => s + (r.settled_tx ? 0 : r.provider_commission_cents), 0);
  return {
    /** Marks a billed commission as paid in USDC over x402 (settled_tx = Solana signature, settled_usdc = "0.010000"). */
    async markSettled(messageId, { settled_tx, settled_usdc }) {
      const rec = byId.get(String(messageId));
      if (!rec) throw new Error('UNKNOWN_MESSAGE');
      if (rec.settled_tx) throw new Error('ALREADY_SETTLED');
      if (!/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(String(settled_tx))) throw new Error('BAD_SETTLED_TX');
      if (!/^\d{1,12}\.\d{1,12}$/.test(String(settled_usdc))) throw new Error('BAD_SETTLED_USDC');
      const line = { type: 'x402_settle', message_id: rec.message_id, settled_tx, settled_usdc, settled_at: new Date().toISOString() };
      if (file) { ensureDir(dirname(file)); appendFileSync(file, `${JSON.stringify(line)}\n`, { mode: 0o600 }); }
      applySettle(rec, line);
      log('billing.settled', { message_id: rec.message_id, usdc: settled_usdc });
      return rec;
    },
    get size() { return byId.size; },
    get: (id) => byId.get(id) ?? null,
    balanceCents: () => floatCents - spent(),
    all: () => [...byId.values()],
    /** Records one verified billing callback; returns { record, duplicate }. */
    async record(cb) {
      const id = String(cb.message_id ?? '');
      if (!/^[\w.-]{1,64}$/.test(id)) throw new Error('BAD_MESSAGE_ID');
      if (!CENTS_RE.test(String(cb.tariff_cents)) || !CENTS_RE.test(String(cb.provider_commission_cents))) throw new Error('BAD_AMOUNT');
      if (!['billed', 'failed'].includes(cb.status)) throw new Error('BAD_STATUS');
      const prev = byId.get(id);
      if (prev) return { record: prev, duplicate: true };
      const rec = {
        message_id: id, command: String(cb.command ?? '').slice(0, 16), status: cb.status, phone_ref: String(cb.phone_ref ?? '').slice(0, 64),
        tariff_cents: Number(cb.tariff_cents), // charged by the provider to the rider's saldo (not by Pasaje)
        provider_commission_cents: cb.status === 'billed' ? Number(cb.provider_commission_cents) : 0, // Pasaje owes the provider
        paid_from: 'pasaje_bs_float', billed_at: String(cb.billed_at ?? ''), recorded_at: new Date().toISOString(),
      };
      byId.set(id, rec);
      rec.float_after_cents = floatCents - spent();
      if (file) { ensureDir(dirname(file)); appendFileSync(file, `${JSON.stringify(rec)}\n`, { mode: 0o600 }); }
      if (supabase) {
        try {
          const r = await supabase.insert(rec);
          log('billing.supabase', { status: r.status });
        } catch (e) { log('billing.supabase.error', { error: e.message }); }
      }
      return { record: rec, duplicate: false };
    },
  };
}

function applySettle(rec, s) {
  rec.settled_tx = s.settled_tx; rec.settled_usdc = s.settled_usdc; rec.settled_at = s.settled_at; rec.paid_from = 'x402_usdc';
}

export function supabaseFromEnv(env = process.env, fetchImpl = globalThis.fetch) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return null;
  const url = `${env.SUPABASE_URL.replace(/\/$/, '')}/rest/v1/provider_commissions`;
  return {
    insert: (rec) => fetchImpl(url, {
      method: 'POST',
      headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, 'content-type': 'application/json', prefer: 'resolution=ignore-duplicates' },
      body: JSON.stringify(rec),
    }),
  };
}

/** Verifies the provider's billing callback signature (same t=,s= HMAC scheme, provider's own secret). */
export function verifyBilling({ header, raw, secret, nowSec }) { return verifySignature({ header, raw, secret, nowSec }); }
