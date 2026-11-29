// Live Bs-per-USD rate: oficial (BCV) + mercado (paralelo). Read with Firecrawl Local (no key, our machine) from the
// public ve.dolarapi.com JSON (valid TLS; bcv.org.ve's own certificate chain fails verification — PROVEN 2026-11-28,
// and we never skip TLS checks). Plain fetch is the fallback. Every value passes guards before anyone sees it: a broken
// scrape (shifted decimal, wrong field) keeps the last good value and reports a warning instead.
// Informational + alerts only: on-chain pricing still uses RateFeed (set_rate), published by the oracle with its guard.
import { execFile } from "node:child_process";
import { formatBs } from "./pricing.mjs";

export const RATE_URL = process.env.PASAJE_RATE_URL || "https://ve.dolarapi.com/v1/dolares";
export const MIN_BS = 1, MAX_BS = 1_000_000;
export class RateError extends Error { constructor(msg) { super(msg); this.code = "RATE_BAD"; this.status = 502; } }

const FUENTES = { oficial: "oficial", paralelo: "mercado" };

function one(row) {
  const v = row?.promedio;
  if (typeof v !== "number" || !Number.isFinite(v) || v < MIN_BS || v > MAX_BS) throw new RateError(`tasa ${row?.fuente} fuera de rango: ${v}`);
  const d = new Date(row.fechaActualizacion);
  return {
    bs_per_usd: v,
    bs_per_usd_e4: Math.round(v * 1e4),
    texto: `${formatBs(Math.round(v * 100))} Bs`,
    updated_at: Number.isNaN(d.getTime()) ? null : d.toISOString(),
  };
}

/** dolarapi /v1/dolares array -> { oficial, mercado }. Throws RateError on anything unexpected. */
export function parseDolarApi(rows) {
  if (!Array.isArray(rows)) throw new RateError("respuesta de tasa inválida");
  const out = {};
  for (const r of rows) if (r && r.moneda === "USD" && FUENTES[r.fuente]) out[FUENTES[r.fuente]] = one(r);
  if (!out.oficial || !out.mercado) throw new RateError("faltan la tasa oficial o la de mercado");
  return out;
}

/** Refuse a jump bigger than maxJumpPct vs the last accepted value (null = first read, accepted). */
export function guardRate(last, next, maxJumpPct = 15) {
  if (last == null) return;
  const pct = Math.abs(next - last) / last * 100;
  if (pct > maxJumpPct) throw new RateError(`salto de ${pct.toFixed(2)} % (máximo ${maxJumpPct} %): se mantiene la última tasa buena`);
}

/** Default sources: firecrawl-local CLI (spawned, rawHtml = the JSON body) then plain fetch. */
export function defaultSources({ url = RATE_URL, bin = process.env.FIRECRAWL_LOCAL_BIN || "firecrawl-local", fetchImpl = fetch } = {}) {
  return {
    firecrawl: () => new Promise((resolve, reject) => {
      execFile(bin, ["scrape", "--browser", "never", "--format", "rawHtml", "--public-only", url], { timeout: 45_000, maxBuffer: 1 << 20 }, (err, stdout) => {
        if (err) return reject(err);
        try {
          const env = JSON.parse(stdout);
          if (!env.success) return reject(new Error(env.code || "firecrawl failed"));
          resolve(JSON.parse(env.data.rawHtml));
        } catch (e) { reject(e); }
      });
    }),
    fetch: async () => {
      const r = await fetchImpl(url, { signal: AbortSignal.timeout(20_000), headers: { accept: "application/json" } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    },
  };
}

/** Cached rate with guards. latest() never throws once a good value exists; onUpdate(rates) runs after each good read. */
/** Public text when no source answered. The raw cause (execFile command line, stderr, HTTP codes) goes to the log only:
 *  it reached /rate and /tarifas before (audit H4, 2026-11-28). */
export const RATE_FAIL_TEXT = "no pude leer la tasa ahora; se usa la última buena";

export function createRateService({ sources = defaultSources(), nowMs = Date.now, ttlMs = 600_000, maxJumpPct = 15, onUpdate = null, log = null } = {}) {
  let good = null, at = -Infinity, warning = null, inflight = null;
  async function read() {
    const errors = [];
    for (const [name, fn] of Object.entries(sources)) {
      try {
        const rates = parseDolarApi(await fn());
        if (good) { guardRate(good.oficial.bs_per_usd, rates.oficial.bs_per_usd, maxJumpPct); guardRate(good.mercado.bs_per_usd, rates.mercado.bs_per_usd, maxJumpPct); }
        return { ...rates, source: name };
      } catch (e) {
        errors.push(`${name}: ${e.message}`);
        if (e instanceof RateError && /salto/.test(e.message)) throw e; // a guard refusal is final, not a reason to try another source
      }
    }
    const err = new RateError(RATE_FAIL_TEXT);
    err.detail = errors.join("; ");
    throw err;
  }
  async function refresh() {
    try {
      const r = await read();
      good = r; warning = null;
      if (onUpdate) { try { await onUpdate(r); } catch { /* alerts must never break the rate */ } }
    } catch (e) {
      const guard = e instanceof RateError && /salto/.test(e.message); // our own plain-Spanish refusal: safe to show
      if (log) { try { log(e.detail || e.message); } catch { /* logging must never break the rate */ } }
      warning = guard ? e.message : RATE_FAIL_TEXT;
      if (!good) throw guard ? e : Object.assign(new RateError(RATE_FAIL_TEXT), { detail: e.detail || e.message });
    } finally { at = nowMs(); }
  }
  return {
    async latest() {
      if (nowMs() - at >= ttlMs) { inflight ??= refresh().finally(() => { inflight = null; }); await inflight; }
      return { ...good, fetched_at: new Date(at).toISOString(), ...(warning ? { warning } : {}) };
    },
    refresh,
    peek: () => good,
  };
}
