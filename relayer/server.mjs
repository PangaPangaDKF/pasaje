#!/usr/bin/env node
// Pasaje relayer: pays the network fee (and a new pass's rent, once) so riders never need SOL.
//   POST /relay  {"tx": "<base64 v0 tx, fee payer = relayer, already signed by the user (none for EVM flows)>"}
//   GET  /health
// Env: PORT (8787), HOST (127.0.0.1), RPC_URL (devnet), RELAYER_KEYPAIR (~/.config/pasaje/relayer-keypair.json),
//      CLUSTER (explorer label: devnet | localnet -> custom URL), PASAJE_PROGRAM_ID, TRUST_PROXY=1 (use X-Forwarded-For).
import http from "node:http";
import { loadOrCreateKeypair } from "./src/keypair.mjs";
import { rpcChain } from "./src/chain-rpc.mjs";
import { createRelayer } from "./src/relayer.mjs";
import { RelayError } from "./src/validate.mjs";
export { createRelayer, rpcChain, loadOrCreateKeypair };

const MAX_BODY = 4096;

export function makeServer(relayer, { trustProxy = false } = {}) {
  const json = (res, status, body) => {
    res.writeHead(status, {
      "content-type": "application/json",
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "content-type",
    });
    res.end(JSON.stringify(body));
  };
  return http.createServer(async (req, res) => {
    try {
      if (req.method === "OPTIONS") return json(res, 204, {});
      if (req.method === "GET" && req.url === "/health") return json(res, 200, await relayer.health());
      if (req.method !== "POST" || req.url !== "/relay") return json(res, 404, { error: "NOT_FOUND" });
      const ip = (trustProxy && String(req.headers["x-forwarded-for"] ?? "").split(",")[0].trim()) || req.socket.remoteAddress;
      let size = 0;
      const chunks = [];
      for await (const c of req) {
        size += c.length;
        if (size > MAX_BODY) return json(res, 413, { error: "TOO_LARGE", message: "body too large" });
        chunks.push(c);
      }
      let body;
      try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return json(res, 400, { error: "BAD_JSON" }); }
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
  const relayer = createRelayer({ keypair, chain: rpcChain(rpc), cluster });
  const port = Number(process.env.PORT || 8787);
  const host = process.env.HOST || "127.0.0.1";
  makeServer(relayer, { trustProxy: process.env.TRUST_PROXY === "1" }).listen(port, host, () => {
    console.log(`[relayer] ${keypair.publicKey.toBase58()}${created ? " (new key)" : ""} on ${host}:${port} rpc=${rpc}`);
  });
  const tick = () => relayer.maybeRefill().then((r) => r.refilled && console.log("[relayer] refilled", r.refilled, r.explorer)).catch((e) => console.error("[relayer] refill:", e.message));
  tick();
  setInterval(tick, 60_000).unref();
}
