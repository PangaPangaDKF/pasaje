// Payments sink: Supabase `payments` (upsert ignore-duplicates on (sig, ix)) when SUPABASE_URL + SUPABASE_KEY exist,
// else a local JSONL under ~/.local/share/pasaje/payments.jsonl. The service key is server-only and never logged.
// The key may come from SUPABASE_KEY_FILE (a 600 file, preferred: the value never sits in the process env).
import { mkdirSync, appendFileSync, readFileSync } from "node:fs";
import path from "node:path";

export const paymentRow = (p) => ({ sig: p.signature, ix: p.index, unit: p.unit, driver: p.driver, pass: p.pass, fares: Number(p.fares), amount_units: p.amount, ref: p.ref, slot: p.slot ?? null, confirmed_at: p.confirmed_at });

/** Server key: SUPABASE_KEY, else the trimmed contents of SUPABASE_KEY_FILE; "" when absent/unreadable (never throws, never logs). */
export function supabaseKey(env = process.env, read = (f) => readFileSync(f, "utf8")) {
  if (env.SUPABASE_KEY) return env.SUPABASE_KEY.trim();
  if (!env.SUPABASE_KEY_FILE) return "";
  try { return read(env.SUPABASE_KEY_FILE).trim(); } catch { return ""; }
}

export function supabaseSink({ url = process.env.SUPABASE_URL, key = supabaseKey(), fetchImpl = globalThis.fetch } = {}) {
  return {
    id: "supabase",
    status: () => (url && key ? { enabled: true } : { enabled: false, reason: "disabled: missing SUPABASE_URL/SUPABASE_KEY(_FILE) (using local JSONL)" }),
    async write(p) {
      const r = await fetchImpl(`${url.replace(/\/$/, "")}/rest/v1/payments?on_conflict=sig,ix`, {
        method: "POST",
        headers: { apikey: key, authorization: `Bearer ${key}`, "content-type": "application/json", prefer: "resolution=ignore-duplicates,return=minimal" },
        body: JSON.stringify(paymentRow(p)),
        signal: AbortSignal.timeout(8_000),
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

/** Supabase when configured (a failed write falls back to the JSONL so the backfill can upload it later), else JSONL. */
export function paymentsSink({ supabase = supabaseSink(), file }) {
  if (!supabase.status().enabled) return jsonlSink({ file });
  const local = jsonlSink({ file });
  return {
    ...supabase,
    async write(p) {
      try { return await supabase.write(p); }
      catch (e) { await local.write(p); return { ok: true, fallback: "jsonl", error: String(e?.message ?? e).slice(0, 80) }; }
    },
  };
}
