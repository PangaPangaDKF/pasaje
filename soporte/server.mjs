// Pasaje support bot HTTP service (Node 24, no dependencies).
//   POST /chat            {text, owner?, session?} -> {reply, intent, handoff, human}
//   GET  /chat/inbox      ?session=…  -> {messages:[{from,text,at}], human}   (widget polls while a human is on)
//   GET  /health
//   Admin (Authorization: Bearer $SOPORTE_ADMIN_TOKEN; disabled when the token is not set):
//   GET  /admin/handoffs  open hand-offs (redacted)
//   POST /admin/reply     {session, text}  a person answers; the bot stops answering that session
//   POST /admin/close     {session}        the person gives the chat back to the bot
// CORS open; per-IP rate limit on /chat; every log line and hand-off summary goes through redact().

import { createServer as httpServer } from "node:http";
import { appendFileSync, mkdirSync } from "node:fs";
import { createHash, timingSafeEqual } from "node:crypto";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { answer } from "./src/bot.mjs";
import { detectSecret, redact } from "./src/redact.mjs";
import { loadKb } from "./src/kb.mjs";
import { llmConfig, createLlmClassifier } from "./src/llm.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const OWNER_OK = /^(?:[1-9A-HJ-NP-Za-km-z]{32,44}|0x[0-9a-fA-F]{40})$/;
const SESSION_OK = /^[A-Za-z0-9_-]{8,64}$/;
const MAX_BODY = 8 * 1024;
const MAX_SESSIONS = 5000;
const SESSION_TTL_MS = 24 * 3600 * 1000;

/** Fixed-window limiter per key. */
export function createRateLimiter({ max = 30, windowMs = 60_000, now = () => Date.now() } = {}) {
  const hits = new Map();
  return function take(key) {
    const t = now();
    let h = hits.get(key);
    if (!h || t - h.start >= windowMs) { h = { start: t, count: 0 }; hits.set(key, h); }
    h.count++;
    if (hits.size > 10_000) for (const [k, v] of hits) if (t - v.start >= windowMs) hits.delete(k);
    return { ok: h.count <= max, retryAfterS: Math.ceil((h.start + windowMs - t) / 1000) };
  };
}

/** Default getPass: GET {PASAJE_API}/pass/:owner (the Pasaje API reads the FarePass on devnet). */
export function apiGetPass(base, fetchImpl = fetch) {
  const root = String(base).replace(/\/+$/, "");
  return async (owner) => {
    const res = await fetchImpl(`${root}/pass/${encodeURIComponent(owner)}`, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(`pass HTTP ${res.status}`);
    return res.json();
  };
}

/** Test kit through the bot: POST {PASAJE_FAUCET}/claim {owner} (test networks only; the faucet enforces once per wallet). */
export function faucetClaim(base, fetchImpl = fetch) {
  const root = String(base).replace(/\/+$/, "");
  return async (owner) => {
    const res = await fetchImpl(`${root}/claim`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ owner }), signal: AbortSignal.timeout(60_000) });
    return res.json();
  };
}

/** Default hand-off sink: JSONL file (+ optional webhook: n8n / Telegram relay). Summary is already redacted. */
export function fileHandoff({ file, webhook, fetchImpl = fetch } = {}) {
  return async (summary) => {
    if (file) { mkdirSync(dirname(file), { recursive: true }); appendFileSync(file, `${JSON.stringify(summary)}\n`, { mode: 0o600 }); }
    if (webhook) await fetchImpl(webhook, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(summary), signal: AbortSignal.timeout(5000) });
  };
}

const hashIp = (ip) => createHash("sha256").update(`pasaje-soporte:${ip}`).digest("hex").slice(0, 10);

export function createSoporteServer({
  getPass, claim = undefined, handoff, kb = loadKb(), classify = null, adminToken = null, rateLimit = {}, trustProxy = false,
  log = (line) => console.log(JSON.stringify(line)), now = () => Date.now(),
} = {}) {
  const limiter = createRateLimiter({ ...rateLimit, now });
  const sessions = new Map(); // session -> {human, inbox[], handoff?, seen}
  const openHandoffs = new Map(); // session|id -> summary + messages

  const session = (id) => {
    if (!id) return null;
    let s = sessions.get(id);
    if (!s) {
      if (sessions.size >= MAX_SESSIONS) for (const [k, v] of sessions) if (now() - v.seen > SESSION_TTL_MS || sessions.size >= MAX_SESSIONS) sessions.delete(k);
      s = { human: false, inbox: [], seen: now() };
      sessions.set(id, s);
    }
    s.seen = now();
    return s;
  };

  const doHandoff = async (summary) => {
    const key = summary.session || `h${openHandoffs.size + 1}-${now()}`;
    const prev = openHandoffs.get(key);
    openHandoffs.set(key, { ...summary, session: key, messages: [...(prev?.messages || []), { from: "usuario", text: summary.text, at: summary.at }] });
    if (summary.session) session(summary.session).human = true;
    if (handoff) {
      try { await handoff(summary); } catch (e) { log({ at: new Date(now()).toISOString(), event: "handoff_error", error: redact(e.message) }); }
    }
  };

  const send = (res, status, body, extra = {}) => {
    res.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...extra,
    });
    res.end(JSON.stringify(body));
  };

  const readJson = (req) => new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on("data", (c) => { size += c.length; if (size > MAX_BODY) { reject(Object.assign(new Error("too big"), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on("end", () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {}); } catch { reject(Object.assign(new Error("bad json"), { status: 400 })); } });
    req.on("error", reject);
  });

  const isAdmin = (req) => {
    if (!adminToken) return false;
    const got = Buffer.from(String(req.headers.authorization || "").replace(/^Bearer\s+/i, ""));
    const want = Buffer.from(adminToken);
    return got.length === want.length && timingSafeEqual(got, want);
  };

  const ipOf = (req) => (trustProxy && req.headers["x-forwarded-for"] ? String(req.headers["x-forwarded-for"]).split(",")[0].trim() : req.socket.remoteAddress || "?");

  async function handle(req, res) {
    const url = new URL(req.url, "http://x");
    const path = url.pathname;
    if (req.method === "OPTIONS") return send(res, 204, {});

    if (req.method === "GET" && path === "/health") {
      return send(res, 200, { ok: true, service: "pasaje-soporte", getPass: typeof getPass === "function", llm: !!classify, handoff: typeof handoff === "function", admin: !!adminToken, kb_entries: kb.entries.length });
    }

    if (req.method === "POST" && path === "/chat") {
      const ip = ipOf(req);
      const rl = limiter(ip);
      if (!rl.ok) {
        log({ at: new Date(now()).toISOString(), event: "rate_limited", ip: hashIp(ip) });
        return send(res, 429, { error: "RATE_LIMIT", reply: "Vas muy rápido 😅 Espera un momentico y me vuelves a escribir." }, { "Retry-After": String(rl.retryAfterS) });
      }
      const body = await readJson(req);
      const text = typeof body.text === "string" ? body.text.slice(0, 2000) : "";
      const owner = typeof body.owner === "string" && OWNER_OK.test(body.owner) ? body.owner : null;
      const sid = typeof body.session === "string" && SESSION_OK.test(body.session) ? body.session : null;
      const s = session(sid);

      let out;
      if (s?.human && !detectSecret(text)) {
        // a person has this chat: the bot stays quiet, the message goes to the person (redacted)
        const h = openHandoffs.get(sid);
        if (h) h.messages.push({ from: "usuario", text: redact(text), at: new Date(now()).toISOString() });
        out = { reply: "Ya le pasé tu mensaje a la persona del equipo 🙏", intent: "con_persona", handoff: true, source: "human" };
      } else {
        out = await answer(text, { owner, getPass, claim, kb, classify, session: sid, handoff: doHandoff });
      }
      log({ at: new Date(now()).toISOString(), event: "chat", ip: hashIp(ip), session: sid ? sid.slice(0, 6) : null, intent: out.intent, handoff: out.handoff, text: redact(text) });
      return send(res, 200, { reply: out.reply, intent: out.intent, handoff: out.handoff, human: !!s?.human });
    }

    if (req.method === "GET" && path === "/chat/inbox") {
      const sid = url.searchParams.get("session");
      if (!sid || !SESSION_OK.test(sid)) return send(res, 400, { error: "BAD_SESSION" });
      const s = sessions.get(sid);
      if (!s) return send(res, 200, { messages: [], human: false });
      const messages = s.inbox.splice(0);
      return send(res, 200, { messages, human: s.human });
    }

    if (path.startsWith("/admin/")) {
      if (!adminToken) return send(res, 503, { error: "ADMIN_DISABLED", hint: "set SOPORTE_ADMIN_TOKEN" });
      if (!isAdmin(req)) return send(res, 401, { error: "UNAUTHORIZED" });
      if (req.method === "GET" && path === "/admin/handoffs") return send(res, 200, { handoffs: [...openHandoffs.values()] });
      if (req.method === "POST" && (path === "/admin/reply" || path === "/admin/close")) {
        const body = await readJson(req);
        const sid = typeof body.session === "string" && SESSION_OK.test(body.session) ? body.session : null;
        if (!sid) return send(res, 400, { error: "BAD_SESSION" });
        const s = session(sid);
        const at = new Date(now()).toISOString();
        if (path === "/admin/reply") {
          const text = typeof body.text === "string" ? body.text.trim().slice(0, 1000) : "";
          if (!text) return send(res, 400, { error: "EMPTY_TEXT" });
          s.human = true;
          s.inbox.push({ from: "equipo", text, at });
          openHandoffs.get(sid)?.messages.push({ from: "equipo", text: redact(text), at });
          log({ at, event: "admin_reply", session: sid.slice(0, 6) });
          return send(res, 200, { ok: true });
        }
        s.human = false;
        s.inbox.push({ from: "equipo", text: "La persona del equipo cerró la conversación. Sigo yo por aquí 🤖", at });
        openHandoffs.delete(sid);
        log({ at, event: "admin_close", session: sid.slice(0, 6) });
        return send(res, 200, { ok: true });
      }
    }
    return send(res, 404, { error: "NOT_FOUND" });
  }

  return httpServer((req, res) => {
    handle(req, res).catch((e) => {
      if (!res.headersSent) send(res, e.status || 500, { error: e.status === 413 ? "TOO_BIG" : e.status === 400 ? "BAD_JSON" : "INTERNAL", reply: "Se me trabó algo 😕 Intenta otra vez." });
      if (!e.status) log({ at: new Date(now()).toISOString(), event: "error", error: redact(e.message) });
    });
  });
}

// ---------- run ----------
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env;
  const cfg = llmConfig(env); // throws if pointed at ~/.config/deepseek
  const server = createSoporteServer({
    getPass: env.PASAJE_API ? apiGetPass(env.PASAJE_API) : undefined,
    claim: env.PASAJE_FAUCET ? faucetClaim(env.PASAJE_FAUCET) : undefined,
    handoff: fileHandoff({ file: env.SOPORTE_HANDOFF_FILE || join(HERE, "data", "handoffs.jsonl"), webhook: env.SOPORTE_HANDOFF_WEBHOOK || null }),
    classify: cfg ? createLlmClassifier(cfg) : null,
    adminToken: env.SOPORTE_ADMIN_TOKEN || null,
    rateLimit: { max: Number(env.SOPORTE_RATE_MAX || 30), windowMs: Number(env.SOPORTE_RATE_WINDOW_MS || 60_000) },
    trustProxy: env.TRUST_PROXY === "1",
  });
  const port = Number(env.PORT || 8793);
  server.listen(port, () => console.log(JSON.stringify({ event: "listening", port, pasaje_api: !!env.PASAJE_API, llm: !!cfg, admin: !!env.SOPORTE_ADMIN_TOKEN })));
}
