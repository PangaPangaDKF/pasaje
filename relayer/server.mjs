#!/usr/bin/env node
// Pasaje relayer: pays the network fee (and a new pass's rent, once) so riders never need SOL.
//   POST /relay  {"tx": "<base64 v0 tx, fee payer = relayer, already signed by the user (none for EVM flows)>"}
//   GET  /health
//   POST /nonce/setup {"owner", "k"}  (header x-relayer-token = RELAYER_ADMIN_TOKEN; the API's offline coordinator only)
//   GET  /nonce/<owner>              -> offline slots [{k, address, value}] (public chain data)
// Env: PORT (8787), HOST (127.0.0.1), RPC_URL (devnet), RELAYER_KEYPAIR (~/.config/pasaje/relayer-keypair.json),
//      CLUSTER (explorer label: devnet | localnet -> custom URL), PASAJE_PROGRAM_ID, TRUST_PROXY=1 (use X-Forwarded-For).
import http from "node:http";
import { timingSafeEqual } from "node:crypto";
import path from "node:path";
import { loadOrCreateKeypair } from "./src/keypair.mjs";
import { nonceStore } from "./src/nonces.mjs";
import { rpcChain } from "./src/chain-rpc.mjs";
import { createRelayer } from "./src/relayer.mjs";
import { RelayError } from "./src/validate.mjs";
export { createRelayer, rpcChain, loadOrCreateKeypair };

const MAX_BODY = 4096;

const PK_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const tokenOk = (got, want) => {
  if (!want || typeof got !== "string") return false;
  const a = Buffer.from(got), b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
};

const CLIENT_RE = /^[0-9A-Fa-f:.]{2,45}$/;
export function makeServer(relayer, { trustProxy = false, adminToken = process.env.RELAYER_ADMIN_TOKEN || "" } = {}) {
  const json = (res, status, body) => {
    res.writeHead(status, {
      "content-type": "application/json",
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "content-type",
      "cache-control": "no-store",
    });
    res.end(JSON.stringify(body));
  };
  return http.createServer(async (req, res) => {
    try {
      if (req.method === "OPTIONS") return json(res, 204, {});
      if (req.method === "GET" && req.url === "/health") return json(res, 200, await relayer.health());
      const slotsM = req.method === "GET" && req.url.match(/^\/nonce\/([1-9A-HJ-NP-Za-km-z]{32,44})$/);
      if (slotsM) return json(res, 200, { owner: slotsM[1], slots: await relayer.nonceSlots(slotsM[1]) });
      const isSetup = req.method === "POST" && req.url === "/nonce/setup";
      if (!isSetup && (req.method !== "POST" || req.url !== "/relay")) return json(res, 404, { error: "NOT_FOUND" });
      if (isSetup && !adminToken) return json(res, 503, { error: "DISABLED", message: "offline setup disabled: missing RELAYER_ADMIN_TOKEN" });
      if (isSetup && !tokenOk(req.headers["x-relayer-token"], adminToken)) return json(res, 401, { error: "UNAUTHORIZED" });
      // The Pasaje API calls us from 127.0.0.1 for EVERY rider: with the shared admin token it tells us the rider's IP
      // (x-pasaje-client), so limits and bans are per rider, not one global "127.0.0.1" bucket anyone could get banned.
      const fwd = String(req.headers["x-pasaje-client"] ?? "");
      const viaApi = adminToken && CLIENT_RE.test(fwd) && tokenOk(req.headers["x-relayer-token"], adminToken);
      const ip = viaApi ? `c:${fwd}` : (trustProxy && String(req.headers["x-forwarded-for"] ?? "").split(",")[0].trim()) || req.socket.remoteAddress;
      let size = 0;
      const chunks = [];
      for await (const c of req) {
        size += c.length;
        if (size > MAX_BODY) return json(res, 413, { error: "TOO_LARGE", message: "body too large" });
        chunks.push(c);
      }
      let body;
      try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return json(res, 400, { error: "BAD_JSON" }); }
      if (isSetup) {
        if (typeof body?.owner !== "string" || !PK_RE.test(body.owner)) return json(res, 400, { error: "BAD_OWNER" });
        const k = Number.isInteger(body.k) ? body.k : 5;
        return json(res, 200, await relayer.nonceSetup(body.owner, k));
      }
      const out = await relayer.relay(body?.tx, ip);
      return json(res, 200, out);
    } catch (e) {
      if (e instanceof RelayError) return json(res, e.status, { error: e.code, message: e.message, logs: e.logs });
      console.error("[relayer]", e.message);
      return json(res, 502, { error: "SEND_FAILED", message: e.message, signature: e.signature });
    }
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { keypair, created } = loadOrCreateKeypair();
  const rpc = process.env.RPC_URL || "https://api.devnet.solana.com";
  const label = process.env.CLUSTER || "devnet";
  const cluster = label === "localnet" ? `custom&customUrl=${encodeURIComponent(rpc)}` : label;
  const nonces = nonceStore(process.env.NONCE_STORE || path.join(path.dirname(process.env.RELAYER_KEYPAIR || "."), "relayer-nonces.json"));
  const relayer = createRelayer({ keypair, chain: rpcChain(rpc), cluster, nonces });
  const port = Number(process.env.PORT || 8787);
  const host = process.env.HOST || "127.0.0.1";
  makeServer(relayer, { trustProxy: process.env.TRUST_PROXY === "1" }).listen(port, host, () => {
    console.log(`[relayer] ${keypair.publicKey.toBase58()}${created ? " (new key)" : ""} on ${host}:${port} rpc=${rpc}`);
  });
  const tick = () => relayer.maybeRefill().then((r) => r.refilled && console.log("[relayer] refilled", r.refilled, r.explorer)).catch((e) => console.error("[relayer] refill:", e.message));
  tick();
  setInterval(tick, 60_000).unref();
}
