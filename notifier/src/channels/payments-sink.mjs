// Payments sink: Supabase `payments` (upsert ignore-duplicates on (sig, ix)) when SUPABASE_URL + SUPABASE_KEY exist,
// else a local JSONL under ~/.local/share/pasaje/payments.jsonl. The service key is server-only and never logged.
import { mkdirSync, appendFileSync } from "node:fs";
import path from "node:path";

export const paymentRow = (p) => ({ sig: p.signature, ix: p.index, unit: p.unit, driver: p.driver, pass: p.pass, fares: Number(p.fares), amount_units: p.amount, ref: p.ref, slot: p.slot ?? null, confirmed_at: p.confirmed_at });

export function supabaseSink({ url = process.env.SUPABASE_URL, key = process.env.SUPABASE_KEY, fetchImpl = globalThis.fetch } = {}) {
  return {
    id: "supabase",
    status: () => (url && key ? { enabled: true } : { enabled: false, reason: "disabled: missing SUPABASE_URL/SUPABASE_KEY (using local JSONL)" }),
    async write(p) {
      const r = await fetchImpl(`${url.replace(/\/$/, "")}/rest/v1/payments?on_conflict=sig,ix`, {
        method: "POST",
        headers: { apikey: key, authorization: `Bearer ${key}`, "content-type": "application/json", prefer: "resolution=ignore-duplicates,return=minimal" },
        body: JSON.stringify(paymentRow(p)),
      });
      if (!r.ok) throw new Error(`supabase ${r.status}`);
      return { ok: true };
    },
  };
}

export function jsonlSink({ file }) {
  return {
    id: "jsonl",
    status: () => ({ enabled: true, file }),
    async write(p) {
      mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      appendFileSync(file, `${JSON.stringify(paymentRow(p))}\n`, { mode: 0o600 });
      return { ok: true };
    },
  };
}

/** Supabase when configured, else JSONL. */
export function paymentsSink({ supabase = supabaseSink(), file }) {
  return supabase.status().enabled ? supabase : jsonlSink({ file });
}
