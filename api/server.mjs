#!/usr/bin/env node
// Pasaje API (devnet). Endpoints: see README.md. Env: PORT (8790), RPC_URL, RELAYER_URL, PASAJE_PROGRAM_ID, PASAJE_LIVE,
// PASAJE_OPERATOR_KEYPAIR, PASAJE_DATA_DIR, COCO_*, PROVIDER_*, BRIDGE_WEBHOOK_SECRET, POLLAR_*.
import http from "node:http";
import path from "node:path";
import { PROGRAM_ID } from "./src/program-contract.mjs";
import { rpcReader, cachedReader } from "./src/chain.mjs";
import { createIntentService, ApiError } from "./src/intents.mjs";
import { httpRelayer } from "./src/relayer-client.mjs";
import { createOperator, loadOrCreateOperatorKeypair, creditLedger, DEFAULT_DATA_DIR } from "./src/operator.mjs";
import { createRailRegistry } from "./src/rails/index.mjs";
import { solanaDirectRail } from "./src/rails/solana-direct.mjs";
import { cocoUsdcRail } from "./src/rails/coco-usdc.mjs";
import { cocoDemoCredit } from "./src/rails/coco-demo.mjs";
import { createCocoLink } from "./src/coco-link.mjs";
import { providerBsRail } from "./src/rails/provider-bs.mjs";
import { bridgeProviderRail } from "./src/rails/bridge-provider.mjs";
import { pollarRail, solanaTransferVerifier } from "./src/rails/pollar.mjs";
import { SIGNATURE_HEADER } from "./src/hmac.mjs";
import { logger } from "./src/redact.mjs";
import { createOffline } from "./src/offline.mjs";
import { parseQrPayload } from "./src/offline-builder.mjs";
import { createRateService, defaultSources } from "./src/rate-feed.mjs";
import { createAlertBook } from "./src/rate-alerts.mjs";
import { createFareService, parseCotizarQuery } from "./src/fare-table.mjs";

export const MAX_BODY = 8192;
const log = logger("pasaje-api");

async function readRaw(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw new ApiError("TOO_LARGE", 413, "body too large");
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}
const parseJson = (raw) => { try { return JSON.parse(raw.toString("utf8") || "{}"); } catch { throw new ApiError("BAD_JSON", 400, "body is not JSON"); } };

/**
 * The rider's IP for the relayer's per-client limits. Path: phone -> Vercel (sets x-forwarded-for to the real client)
 * -> Cloudflare tunnel -> Next proxy -> here, so the LEFTMOST x-forwarded-for entry is the rider. Malformed = socket.
 */
export function clientIp(req) {
  const first = String(req.headers["x-forwarded-for"] ?? "").split(",")[0].trim().replace(/^::ffff:/, "");
  if (/^[0-9A-Fa-f:.]{2,45}$/.test(first)) return first;
  const cf = String(req.headers["cf-connecting-ip"] ?? "").trim();
  if (/^[0-9A-Fa-f:.]{2,45}$/.test(cf)) return cf;
  return String(req.socket?.remoteAddress ?? "").replace(/^::ffff:/, "") || null;
}

export function makeServer({ intents, rails, relayer, operator, offline, rate, alerts, fares, cocoLink, cocoDemo }) {
  const send = (res, status, body) => {
    res.writeHead(status, { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*",
      "access-control-allow-headers": `content-type, ${SIGNATURE_HEADER}`, "access-control-allow-methods": "GET, POST, OPTIONS" });
    res.end(JSON.stringify(body));
  };
  const routes = [
    ["GET", /^\/health$/, async () => ({ ok: true, program: PROGRAM_ID.toBase58(), cluster: process.env.CLUSTER || "devnet", relayer: relayer.status(), operator: operator.status(), rails: rails.list() })],
    ["GET", /^\/plans$/, async () => intents.plansInfo()],
    // live Bs/USD (oficial BCV + mercado) and rate alerts: informational, never used for on-chain pricing
    ["GET", /^\/rate$/, async () => rate.latest()],
    // fare table by route type (urbano / suburbano por tramos de 10 km / interurbano), US$ indexed x live BCV (Firecrawl)
    ["GET", /^\/tarifas$/, async () => fares.tabla()],
    ["GET", /^\/tarifas\/cotizar$/, async (_m, _raw, req) => fares.cotizar(parseCotizarQuery(new URL(req.url, "http://x").search))],
    ["POST", /^\/rate\/alerts$/, async (_m, raw) => { const b = parseJson(raw); return alerts.subscribe({ owner: b.owner, pct: b.pct ?? 2, fuente: b.fuente ?? "mercado" }, await rate.latest()); }],
    ["GET", /^\/rate\/alerts\/([^/]+)$/, async (m) => { const s = alerts.get(decodeURIComponent(m[1])); if (!s) throw new ApiError("NO_ALERT", 404, "sin alerta de tasa"); return s; }],
    ["POST", /^\/rate\/alerts\/([^/]+)\/off$/, async (m) => ({ off: alerts.unsubscribe(decodeURIComponent(m[1])) })],
    ["POST", /^\/buy\/intent$/, async (_m, raw) => intents.buyIntent(parseJson(raw))],
    ["GET", /^\/pay\/status\/([^/]+)$/, async (m) => intents.payStatus(decodeURIComponent(m[1]))],
    // OFFLINE (durable nonce + partial signing): setup K slots, read them, redeem an offline-signed fare
    ["POST", /^\/offline\/setup$/, async (_m, raw, req) => offline.setup(parseJson(raw), { token: req.headers["x-relayer-token"] })],
    ["GET", /^\/offline\/slots\/([^/]+)$/, async (m) => offline.slots(decodeURIComponent(m[1]))],
    // EXTERNAL wallet: unsigned set_sms_delegate / revoke_sms_delegate (fee payer = relayer); the owner signs -> /pay/submit
    ["POST", /^\/offline\/delegate\/intent$/, async (_m, raw) => {
      const b = parseJson(raw);
      return offline.delegateIntent({ owner: b.owner, delegate: b.delegate, revoke: b.revoke === true, ...(b.max_fares_per_day !== undefined ? { max_fares_per_day: b.max_fares_per_day } : {}) });
    }],
    ["POST", /^\/offline\/redeem$/, async (_m, raw) => {
      const b = parseJson(raw);
      return offline.redeem({ owner: b.owner, unit: b.unit, k: b.k, signature: b.signature, channel: b.channel === "sms" ? "sms" : "api", mode: b.mode ?? "owner" });
    }],
    // the DRIVER's page scans the rider's signed QR (made offline) and relays it here; same verification as SMS
    ["POST", /^\/driver\/relay-qr$/, async (_m, raw) => {
      const p = parseQrPayload(parseJson(raw).payload);
      if (!p) throw new ApiError("BAD_QR", 400, "QR de pago offline inválido");
      return offline.redeem({ ...p, channel: "driver-qr" });
    }],
    ["GET", /^\/units$/, async () => intents.listUnits()],
    ["GET", /^\/units\/([^/]+)$/, async (m) => intents.unitInfo(decodeURIComponent(m[1]))],
    ["GET", /^\/pass\/([^/]+)$/, async (m) => intents.passInfo(decodeURIComponent(m[1]))],
    ["POST", /^\/pay\/intent$/, async (_m, raw) => intents.payIntent(parseJson(raw))],
    ["POST", /^\/pay\/evm$/, async (_m, raw, req) => intents.payEvm(parseJson(raw), clientIp(req))],
    ["POST", /^\/pay\/submit$/, async (_m, raw, req) => intents.submitSolana(parseJson(raw), clientIp(req))],
    ["GET", /^\/rails$/, async () => ({ rails: rails.list() })],
    // Coco: the wallet signs with the smart account's OWNER EOA -> link it once (nonce + personal_sign), pass owner = EOA
    ["GET", /^\/coco\/link\/nonce$/, async (_m, _raw, req) => cocoLink.nonce(new URL(req.url, "http://x").searchParams.get("smartAccount"))],
    ["POST", /^\/coco\/link$/, async (_m, raw) => cocoLink.link(parseJson(raw))],
    // devnet/localnet only, COCO_DEMO_CREDIT=1: free test plan for a Coco rider (no EVM chain, no real money)
    ["POST", /^\/rails\/coco-usdc\/demo-credit$/, async (_m, raw, req) => cocoDemo.credit(parseJson(raw), clientIp(req))],
    ["POST", /^\/rails\/([\w-]+)\/order$/, async (m, raw) => rail(m[1]).order(parseJson(raw))],
    ["GET", /^\/rails\/([\w-]+)\/order\/([0-9a-f]{16})$/, async (m) => {
      const o = rail(m[1]).getOrder?.(m[2]);
      if (!o) throw new ApiError("ORDER_NOT_FOUND", 404, "order not found");
      return o;
    }],
    ["POST", /^\/rails\/([\w-]+)\/webhook$/, async (m, raw, req) => {
      const r = rail(m[1]);
      if (!r.webhook) throw new ApiError("NOT_FOUND", 404, "this rail has no webhook");
      return r.webhook(raw, req.headers[SIGNATURE_HEADER]);
    }],
    ["POST", /^\/rails\/([\w-]+)\/confirm$/, async (m, raw) => {
      const r = rail(m[1]);
      if (!r.confirm) throw new ApiError("NOT_FOUND", 404, "this rail has no confirm step");
      return r.confirm(parseJson(raw));
    }],
  ];
  function rail(id) { const r = rails.get(id); if (!r) throw new ApiError("RAIL_NOT_FOUND", 404, `unknown rail ${id}`); return r; }

  return http.createServer(async (req, res) => {
    try {
      if (req.method === "OPTIONS") return send(res, 204, {});
      const url = new URL(req.url, "http://x");
      for (const [method, re, fn] of routes) {
        const m = url.pathname.match(re);
        if (!m || method !== req.method) continue;
        const raw = method === "POST" ? await readRaw(req) : Buffer.alloc(0);
        return send(res, 200, await fn(m, raw, req));
      }
      return send(res, 404, { error: "NOT_FOUND" });
    } catch (e) {
      if (e instanceof ApiError || (e.status && e.code)) return send(res, e.status, { error: e.code, message: e.message, ...(e.fares_left ? { fares_left: e.fares_left } : {}) });
      log.error(req.method, req.url, e.message);
      return send(res, 500, { error: "INTERNAL", message: "internal error" });
    }
  });
}

export function buildDeps({ reader, relayer = httpRelayer(), operatorKeypair = null, live = process.env.PASAJE_LIVE === "1", send = null, dataDir = process.env.PASAJE_DATA_DIR || DEFAULT_DATA_DIR, nowS, verifyTx = null, rateSources = undefined, fareScrape = undefined }) {
  const operator = createOperator({ keypair: operatorKeypair, reader, send, live, ledger: creditLedger(dataDir ? path.join(dataDir, "rail-credits.jsonl") : null) });
  const offline = createOffline({ reader, relayer, file: dataDir ? path.join(dataDir, "offline-slots.json") : null });
  const intents = createIntentService({ reader, relayer, offline, ...(nowS ? { nowS } : {}) });
  const cocoDemo = cocoDemoCredit({ operator, file: dataDir ? path.join(dataDir, "coco-demo-credits.json") : null, ...(nowS ? { nowS } : {}) });
  const cocoLink = createCocoLink({ ...(nowS ? { nowS } : {}) });
  const rails = createRailRegistry([
    solanaDirectRail({ reader, relayer }),
    cocoUsdcRail({ reader, operator, nowS, demo: cocoDemo }),
    providerBsRail({ reader, operator, ...(nowS ? { nowS } : {}) }),
    bridgeProviderRail({ operator, ...(nowS ? { nowS } : {}) }),
    pollarRail({ reader, operator, verifyTx, nowS }),
  ]);
  const alerts = createAlertBook({ file: dataDir ? path.join(dataDir, "rate-alerts.json") : null });
  const rate = createRateService({ sources: rateSources ?? defaultSources(), log: (m) => log.error("rate source", m), onUpdate: (r) => { const f = alerts.evaluate(r); if (f.length) log.info("rate alerts fired", f.length); } });
  const fares = createFareService({ rate, ...(fareScrape ? { scrape: fareScrape } : {}) });
  return { intents, rails, relayer, operator, offline, rate, alerts, fares, cocoLink, cocoDemo };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const base = rpcReader();
  const reader = cachedReader(base);
  const { keypair, created } = loadOrCreateOperatorKeypair();
  const send = async (tx) => base.conn.sendRawTransaction(tx.serialize());
  const deps = buildDeps({ reader, operatorKeypair: keypair, send, verifyTx: solanaTransferVerifier(base.conn) });
  const port = Number(process.env.PORT || 8790);
  makeServer(deps).listen(port, () => {
    log.info(`program ${PROGRAM_ID.toBase58()} on :${port}; operator ${keypair.publicKey.toBase58()}${created ? " (new key)" : ""}; ${deps.operator.status().mode ?? "disabled"}`);
    for (const r of deps.rails.list()) log.info(`rail ${r.id}: ${r.enabled ? `enabled ${r.mode ?? ""}` : r.reason}`);
  });
  // rate alerts: re-read every 10 min (PASAJE_RATE_FEED=0 turns it off, e.g. fully offline demos)
  if (process.env.PASAJE_RATE_FEED !== "0") setInterval(() => deps.rate.latest().catch((e) => log.error("rate", e.message)), 600_000).unref();
  const coco = deps.rails.get("coco-usdc");
  setInterval(() => { if (coco.status().enabled) coco.poll().then((r) => r.credited.length && log.info("coco credits", r.credited.length)).catch((e) => log.error("coco poll", e.message)); }, 15_000).unref();
}
