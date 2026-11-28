#!/usr/bin/env node
// Pasaje notifier: program logs -> driver. Endpoints:
//   GET /driver/:unit/stream   SSE ("pasaje" events) — :unit = unit name ("Unidad 14") or unit PDA (base58)
//   GET /driver/:unit/today    today's fares for that unit (from the local store)
//   GET /health                channels and their honest status
// Env: PORT (8791), RPC_URL, WS_URL, PASAJE_PROGRAM_ID, PASAJE_DATA_DIR, SUPABASE_URL/SUPABASE_KEY, TELEGRAM_*, COCO_*.
import http from "node:http";
import path from "node:path";
import { PROGRAM_ID, unitPda, web3 } from "../api/src/program-contract.mjs";
import { rpcReader } from "../api/src/chain.mjs";
import { DEFAULT_DATA_DIR } from "../api/src/operator.mjs";
import { logger } from "../api/src/redact.mjs";
import { eventStore } from "./src/store.mjs";
import { sseHub } from "./src/sse.mjs";
import { createNotifier, unitNameResolver } from "./src/notifier.mjs";
import { rpcLogSource } from "./src/source.mjs";
import { paymentsSink } from "./src/channels/payments-sink.mjs";
import { telegramChannel } from "./src/channels/telegram.mjs";
import { cocoChannel } from "./src/channels/coco.mjs";

const log = logger("pasaje-notifier");

export function resolveUnit(param) {
  const s = decodeURIComponent(param);
  if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)) { try { return new web3.PublicKey(s).toBase58(); } catch { /* fall through: a name */ } }
  return unitPda(s).toBase58();
}

export function makeNotifierServer({ hub, store, payments, channels }) {
  const json = (res, status, body) => { res.writeHead(status, { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*" }); res.end(JSON.stringify(body)); };
  return http.createServer((req, res) => {
    try {
      const url = new URL(req.url, "http://x");
      let m;
      if (req.method === "GET" && url.pathname === "/health") {
        return json(res, 200, { ok: true, program: PROGRAM_ID.toBase58(), payments: payments.id, channels: [{ id: "sse", enabled: true }, ...channels.map((c) => ({ id: c.id, ...c.status() }))], stored: store.size() });
      }
      if (req.method === "GET" && (m = url.pathname.match(/^\/driver\/([^/]+)\/stream$/))) return hub.subscribe(resolveUnit(m[1]), req, res);
      if (req.method === "GET" && (m = url.pathname.match(/^\/driver\/([^/]+)\/today$/))) {
        const unit = resolveUnit(m[1]);
        const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Caracas" }).format(new Date());
        const sameDay = (iso) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Caracas" }).format(new Date(iso)) === day;
        const fares = store.recent((r) => r.name === "FarePaid" && r.unit === unit && sameDay(r.confirmed_at), 500);
        return json(res, 200, { unit, day, count: fares.reduce((s, r) => s + Number(r.fares), 0), fares });
      }
      return json(res, 404, { error: "NOT_FOUND" });
    } catch (e) {
      return json(res, 400, { error: "BAD_REQUEST", message: e.message });
    }
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dataDir = process.env.PASAJE_DATA_DIR || DEFAULT_DATA_DIR;
  const store = eventStore({ file: path.join(dataDir, "events.jsonl") });
  const hub = sseHub();
  const payments = paymentsSink({ file: path.join(dataDir, "payments.jsonl") });
  const channels = [telegramChannel(), cocoChannel()];
  const notifier = createNotifier({ programId: PROGRAM_ID.toBase58(), store, hub, payments, channels, unitName: unitNameResolver(rpcReader()) });
  const source = rpcLogSource({ programId: PROGRAM_ID.toBase58(), onError: (e) => log.error("poll backstop", e.message) });
  source.subscribe((logs, slot) => notifier.handleLogs(logs, slot).catch((e) => log.error("handle", e.message)));
  const port = Number(process.env.PORT || 8791);
  makeNotifierServer({ hub, store, payments, channels }).listen(port, () => {
    log.info(`listening :${port} program ${PROGRAM_ID.toBase58()} payments=${payments.id}`);
    for (const c of channels) { const s = c.status(); log.info(`channel ${c.id}: ${s.enabled ? "enabled" : s.reason}`); }
  });
}
