// HTTP smoke: /health, /chat (CORS, getPass, hand-off), rate limit, redacted logs, human takeover, bad input.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createSoporteServer, apiGetPass, fileHandoff } from "../server.mjs";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
// generated per run: no token-shaped literal lives in the repo (secret-census, L-025)
const TEST_ADMIN_TOKEN = `test-${randomUUID()}`;

const OWNER = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const servers = [];
after(() => servers.forEach((s) => s.close()));

async function start(opts = {}) {
  const logs = [];
  const handoffs = [];
  const server = createSoporteServer({
    getPass: async (o) => ({ fares: o === OWNER ? "24" : "0", offline: 2 }),
    handoff: async (s) => handoffs.push(s),
    adminToken: TEST_ADMIN_TOKEN,
    log: (l) => logs.push(l),
    ...opts,
  });
  servers.push(server);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const chat = (body) => fetch(`${base}/chat`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { base, chat, logs, handoffs };
}

test("GET /health and CORS preflight", async () => {
  const { base } = await start();
  const h = await fetch(`${base}/health`);
  assert.equal(h.status, 200);
  assert.equal(h.headers.get("access-control-allow-origin"), "*");
  const j = await h.json();
  assert.equal(j.ok, true);
  assert.equal(j.getPass, true);
  assert.equal(j.llm, false);
  const o = await fetch(`${base}/chat`, { method: "OPTIONS" });
  assert.equal(o.status, 204);
  assert.match(o.headers.get("access-control-allow-methods"), /POST/);
});

test("POST /chat answers in Spanish and reads the pass for the owner", async () => {
  const { chat } = await start();
  const r = await chat({ text: "¿cuántos pasajes me quedan?", owner: OWNER });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("access-control-allow-origin"), "*");
  const j = await r.json();
  assert.equal(j.intent, "consultar_pasajes");
  assert.match(j.reply, /Te quedan 24 pasajes · pagos sin internet: 2/);
  // an invalid owner string is ignored (never forwarded to the API)
  const bad = await (await chat({ text: "saldo", owner: "../../etc/passwd" })).json();
  assert.match(bad.reply, /dirección PÚBLICA/);
});

test("logs are redacted: no phone, e-mail, name, secret or full owner", async () => {
  const { chat, logs } = await start();
  await chat({ text: "me llamo Carlos, mi tlf 0414-1234567 y correo c@x.com, quiero hablar con una persona", owner: OWNER, session: "sess-abcdef12" });
  await chat({ text: "abandon ability able about above absent absorb abstract absurd abuse access accident" });
  await chat({ text: `mi clave ${"b".repeat(64)}` });
  const all = JSON.stringify(logs);
  for (const leak of ["Carlos", "0414", "1234567", "c@x.com", "abandon", "bbbbbbbb", OWNER]) assert.ok(!all.includes(leak), `${leak} leaked in logs`);
  assert.ok(logs.some((l) => l.intent === "secreto"));
  assert.ok(logs.every((l) => !l.ip || /^[0-9a-f]{10}$/.test(l.ip)), "ip is hashed");
});

test("rate limit per IP returns 429 with Retry-After", async () => {
  const { chat } = await start({ rateLimit: { max: 3, windowMs: 60_000 } });
  for (let i = 0; i < 3; i++) assert.equal((await chat({ text: "hola" })).status, 200);
  const r = await chat({ text: "hola" });
  assert.equal(r.status, 429);
  assert.ok(Number(r.headers.get("retry-after")) > 0);
  assert.match((await r.json()).reply, /Espera/);
});

test("hand-off: summary is redacted, the person replies, the bot steps aside, then gets the chat back", async () => {
  const { base, chat, handoffs } = await start();
  const session = "sess-handoff-1";
  const r = await (await chat({ text: "son unos ladrones, mi numero es 0412-7654321", session })).json();
  assert.equal(r.handoff, true);
  assert.equal(r.human, true);
  assert.match(r.reply, /Te paso con una persona del equipo/);
  assert.equal(handoffs.length, 1);
  assert.equal(handoffs[0].intent, "molesto");
  assert.ok(!JSON.stringify(handoffs[0]).includes("7654321"));

  // while a person has the chat, the bot does not answer
  const q = await (await chat({ text: "como pago sin internet", session })).json();
  assert.equal(q.intent, "con_persona");

  const auth = { Authorization: `Bearer ${TEST_ADMIN_TOKEN}`, "Content-Type": "application/json" };
  assert.equal((await fetch(`${base}/admin/handoffs`)).status, 401);
  const list = await (await fetch(`${base}/admin/handoffs`, { headers: auth })).json();
  assert.equal(list.handoffs.length, 1);
  assert.equal(list.handoffs[0].messages.length, 2);

  assert.equal((await fetch(`${base}/admin/reply`, { method: "POST", headers: auth, body: JSON.stringify({ session, text: "Hola, soy Ana del equipo. ¿Qué pasó?" }) })).status, 200);
  const inbox = await (await fetch(`${base}/chat/inbox?session=${session}`)).json();
  assert.equal(inbox.human, true);
  assert.deepEqual(inbox.messages.map((m) => [m.from, m.text]), [["equipo", "Hola, soy Ana del equipo. ¿Qué pasó?"]]);

  assert.equal((await fetch(`${base}/admin/close`, { method: "POST", headers: auth, body: JSON.stringify({ session }) })).status, 200);
  const back = await (await chat({ text: "como pago sin internet", session })).json();
  assert.equal(back.intent, "pagar_offline");
  assert.equal(back.human, false);
});

test("a secret sent while a person has the chat is still refused and not forwarded", async () => {
  const { base, chat } = await start();
  const session = "sess-handoff-2";
  await chat({ text: "quiero hablar con una persona", session });
  const r = await (await chat({ text: "abandon ability able about above absent absorb abstract absurd abuse access accident", session })).json();
  assert.equal(r.intent, "secreto");
  const list = await (await fetch(`${base}/admin/handoffs`, { headers: { Authorization: `Bearer ${TEST_ADMIN_TOKEN}` } })).json();
  assert.ok(!JSON.stringify(list).includes("abandon"));
});

test("admin endpoints are disabled without a token; bad JSON and big bodies are rejected", async () => {
  const { base, chat } = await start({ adminToken: null });
  assert.equal((await fetch(`${base}/admin/handoffs`)).status, 503);
  const bj = await fetch(`${base}/chat`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{nope" });
  assert.equal(bj.status, 400);
  const big = await fetch(`${base}/chat`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: "x".repeat(20_000) }) }).catch(() => null);
  assert.ok(!big || big.status === 413);
  assert.equal((await fetch(`${base}/nada`)).status, 404);
  assert.equal((await chat({ text: "hola" })).status, 200);
});

test("apiGetPass calls GET {PASAJE_API}/pass/:owner; fileHandoff writes JSONL", async () => {
  const urls = [];
  const gp = apiGetPass("http://api.local/", async (u) => { urls.push(u); return { ok: true, json: async () => ({ fares: "5" }) }; });
  assert.deepEqual(await gp(OWNER), { fares: "5" });
  assert.deepEqual(urls, [`http://api.local/pass/${OWNER}`]);
  const failing = apiGetPass("http://api.local", async () => ({ ok: false, status: 500 }));
  await assert.rejects(failing(OWNER));

  const file = join(mkdtempSync(join(tmpdir(), "soporte-")), "h.jsonl");
  const hooks = [];
  await fileHandoff({ file, webhook: "http://hook.local", fetchImpl: async (u, i) => hooks.push([u, JSON.parse(i.body)]) })({ intent: "humano", text: "[tel]" });
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8").trim()), { intent: "humano", text: "[tel]" });
  assert.equal(hooks[0][0], "http://hook.local");
});
