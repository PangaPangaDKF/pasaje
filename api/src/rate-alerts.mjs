// Rate alerts (owner 2026-11-28): "te notifica cuando baja y sube". Each subscriber picks a threshold (default ±2 %)
// and a source (mercado | oficial). When the rate moves at least that much from the subscriber's baseline, an alert goes
// into their inbox (the page/app polls it and shows a local notification) and the baseline becomes the new value, so one
// move = one alert. No money involved: subscriptions are by public address, no signature needed.
import fs from "node:fs";
import path from "node:path";
import { formatBs } from "./pricing.mjs";

const SOL = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/, EVM = /^0x[0-9a-fA-F]{40}$/;
const INBOX_MAX = 20, SUBS_MAX = 10_000;
export class AlertError extends Error { constructor(msg) { super(msg); this.code = "BAD_ALERT"; this.status = 400; } }

const pctEs = (n) => n.toFixed(2).replace(".", ",");
const bs = (v) => `${formatBs(Math.round(v * 100))} Bs`;

export function createAlertBook({ file = null, nowMs = Date.now } = {}) {
  const subs = new Map(file && fs.existsSync(file) ? Object.entries(JSON.parse(fs.readFileSync(file, "utf8"))) : []);
  const save = () => {
    if (!file) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + ".tmp", JSON.stringify(Object.fromEntries(subs)));
    fs.renameSync(file + ".tmp", file);
  };
  return {
    subscribe({ owner, pct = 2, fuente = "mercado" } = {}, rates) {
      if (typeof owner !== "string" || !(SOL.test(owner) || EVM.test(owner))) throw new AlertError("owner inválido (dirección Solana o 0x…)");
      if (typeof pct !== "number" || !(pct >= 0.5 && pct <= 50)) throw new AlertError("pct debe estar entre 0,5 y 50");
      if (fuente !== "mercado" && fuente !== "oficial") throw new AlertError("fuente debe ser mercado u oficial");
      if (!subs.has(owner) && subs.size >= SUBS_MAX) throw new AlertError("demasiadas suscripciones");
      const base = rates?.[fuente]?.bs_per_usd;
      if (!base) throw new AlertError("todavía no hay tasa para tomar como referencia");
      const s = { owner, pct, fuente, baseline: base, since: new Date(nowMs()).toISOString(), inbox: subs.get(owner)?.inbox ?? [] };
      subs.set(owner, s); save();
      return s;
    },
    unsubscribe(owner) { const had = subs.delete(owner); save(); return had; },
    get(owner) { return subs.get(owner) ?? null; },
    size: () => subs.size,
    /** Compare new rates with every baseline; returns the alerts fired (also stored in each inbox). */
    evaluate(rates) {
      const fired = [];
      for (const s of subs.values()) {
        const now = rates?.[s.fuente]?.bs_per_usd;
        if (!now) continue;
        const change = (now - s.baseline) / s.baseline * 100;
        if (Math.abs(change) < s.pct) continue;
        const direction = change > 0 ? "sube" : "baja";
        const label = s.fuente === "mercado" ? "El dólar (mercado)" : "El dólar BCV";
        const a = {
          at: new Date(nowMs()).toISOString(), fuente: s.fuente, direction, change_pct: Number(change.toFixed(2)),
          from: s.baseline, to: now,
          text: `${label} ${direction === "sube" ? "subió" : "bajó"} ${pctEs(Math.abs(change))} %: ahora ${bs(now)} (antes ${bs(s.baseline)}).`,
        };
        s.inbox = [a, ...s.inbox].slice(0, INBOX_MAX);
        s.baseline = now;
        fired.push({ owner: s.owner, ...a });
      }
      if (fired.length) save();
      return fired;
    },
  };
}
