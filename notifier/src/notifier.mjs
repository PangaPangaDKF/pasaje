// Core: logs of one tx -> Pasaje events -> idempotent store -> fan-out.
// Order matters for the < 5 s target: the SSE push to the driver page goes FIRST (synchronous write), then Supabase/JSONL,
// Telegram and Coco in parallel; a failing channel never blocks the others or the next tx.
import { parseProgramLogs } from "./parse-logs.mjs";
import { decodeAccount } from "../../api/src/program-contract.mjs";
import { formatUsdc } from "../../api/src/pricing.mjs";
import { logger } from "../../api/src/redact.mjs";

const short = (b58) => `${b58.slice(0, 4)}…${b58.slice(-4)}`;
const hora = (d) => new Intl.DateTimeFormat("es-VE", { timeZone: "America/Caracas", hour: "2-digit", minute: "2-digit", hour12: false }).format(d);

/**
 * createNotifier({ programId, store, hub, payments, channels, unitName?, now?, log? })
 *   handleLogs({ signature, err, logs }, slot?) -> [{ key, name, new }]
 * unitName(unitPda) -> Promise<string|null>  (reads the Unit account; cached by the caller)
 */
export function createNotifier({ programId, store, hub, payments, channels = [], unitName = async () => null, now = () => new Date(), log = logger("pasaje-notifier") }) {
  async function fanOut(p) {
    const jobs = [payments.write(p).then((r) => ["payments", r])];
    for (const c of channels) if (c.status().enabled) jobs.push(c.notify(p).then((r) => [c.id, r]));
    const results = await Promise.allSettled(jobs);
    for (const r of results) if (r.status === "rejected") log.error("channel failed:", r.reason?.message ?? r.reason);
    return results;
  }

  async function handleLogs({ signature, err, logs }, slot = null) {
    if (err || !signature) return []; // failed tx: no state change, nothing to announce
    const out = [];
    for (const ev of parseProgramLogs(logs, programId)) {
      const key = `${signature}:${ev.index}`;
      const at = now();
      const rec = { key, signature, index: ev.index, name: ev.name, ...ev.data, slot, confirmed_at: at.toISOString() };
      if (!store.add(rec)) { out.push({ key, name: ev.name, new: false }); continue; }
      out.push({ key, name: ev.name, new: true });
      if (ev.name !== "FarePaid") continue; // packs are stored; only fares notify drivers
      const name = (await unitName(rec.unit).catch(() => null)) ?? `Unidad ${short(rec.unit)}`;
      const n = Number(rec.fares);
      const p = { ...rec, unit_name: name, rider: short(rec.pass), fares_text: `${n} ${n === 1 ? "pasaje" : "pasajes"}`, amount_usdc: formatUsdc(rec.amount), hora: hora(at) };
      p.text = `🚌 Pasaje recibido · ${name} · ${p.fares_text} · ${p.amount_usdc} USDC · ${p.hora} · pasajero ${p.rider}`;
      hub.publish(rec.unit, "pasaje", p); // first: the driver page sees it now
      await fanOut(p);
      log.info("fare", key, name, p.fares_text);
    }
    return out;
  }
  return { handleLogs };
}

/** unitName resolver from a chain reader (api/src/chain.mjs), cached forever per unit (names do not change). */
export function unitNameResolver(reader) {
  const cache = new Map();
  return async (unit) => {
    if (cache.has(unit)) return cache.get(unit);
    const data = await reader.getAccountData(unit);
    const name = data ? decodeAccount("Unit", data).name : null;
    if (name) cache.set(unit, name);
    return name;
  };
}
