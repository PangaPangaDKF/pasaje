for (const k of ["SUPABASE_URL", "SUPABASE_KEY", "SUPABASE_KEY_FILE", "TELEGRAM_TOKEN_FILE", "TELEGRAM_CHAT_ID", "TELEGRAM_UNIT_CHATS", "COCO_GATEWAY_URL", "COCO_GATEWAY_TOKEN", "COCO_DRIVER_ADDRESSES"]) delete process.env[k];
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { EventEmitter } from "node:events";
import { PROGRAM_ID, encodeEvent, unitPda, encodeAccount, unitNameHash, web3 } from "../../api/src/program-contract.mjs";
import { memoryReader } from "../../api/src/chain.mjs";
import { parseProgramLogs } from "../src/parse-logs.mjs";
import { eventStore } from "../src/store.mjs";
import { sseHub } from "../src/sse.mjs";
import { createNotifier, unitNameResolver } from "../src/notifier.mjs";
import { paymentsSink, supabaseSink, supabaseKey, jsonlSink } from "../src/channels/payments-sink.mjs";
import { telegramChannel } from "../src/channels/telegram.mjs";
import { cocoChannel } from "../src/channels/coco.mjs";
import { makeNotifierServer, resolveUnit } from "../server.mjs";

const PID = PROGRAM_ID.toBase58();
const UNIT = unitPda("Unidad 14").toBase58();
const DRIVER = web3.Keypair.fromSeed(Buffer.alloc(32, 4)).publicKey.toBase58();
const PASS = web3.Keypair.fromSeed(Buffer.alloc(32, 2)).publicKey.toBase58();
const SIG = "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYVCJjBRHCaWRbbBUZsXmULe4kFmQx5khgsEqJBe6wfEgwzVdGUUX3";
const farePaid = (fares = 1n) => encodeEvent("FarePaid", { unit: UNIT, driver: DRIVER, pass: PASS, fares: Number(fares), amount: 5_500_000n * fares, driver_amount: 5_445_000n * fares, fee: 55_000n * fares, fares_remaining: 24n, fare_ref: Buffer.alloc(16, 0x11) });
const txLogs = (data, pid = PID) => [
  `Program ${pid} invoke [1]`, "Program log: Instruction: PayFare",
  "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]", "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
  `Program data: ${data}`, `Program ${pid} success`,
];
const silent = { info() {}, error() {} };

function rig({ channels = [], file = null } = {}) {
  const store = eventStore({ file });
  const hub = sseHub();
  const written = [];
  const payments = { id: "fake", write: async (p) => { written.push(p); return { ok: true }; } };
  const reader = memoryReader({ accounts: new Map([[UNIT, encodeAccount("Unit", { driver: DRIVER, driver_token: DRIVER, name_hash: unitNameHash("Unidad 14"), name: "Unidad 14", route: "Petare–Chacao", active: true, fares_collected: 0n, bump: 1 })]]) });
  const notifier = createNotifier({ programId: PID, store, hub, payments, channels, unitName: unitNameResolver(reader), log: silent });
  return { store, hub, written, payments, notifier };
}

test("parse: only Program data emitted by OUR program counts, with per-tx indexes", () => {
  const evil = web3.Keypair.generate().publicKey.toBase58();
  const logs = [
    ...txLogs(farePaid()),
    `Program ${evil} invoke [1]`, `Program data: ${farePaid()}`, `Program ${evil} success`, // a copycat program
    `Program ${PID} invoke [1]`, `Program ${evil} invoke [2]`, `Program data: ${farePaid()}`, `Program ${evil} success`, // CPI into copycat
    `Program data: ${encodeEvent("PackBought", { pass: PASS, payer: PASS, kind: 0, owner: Buffer.alloc(32, 1), fares: 25, price_per_fare: 5_500_000n, amount: 137_500_000n, rate_e4: 400000n })}`, `Program ${PID} success`,
  ];
  const evs = parseProgramLogs(logs, PID);
  assert.deepEqual(evs.map((e) => [e.index, e.name]), [[0, "FarePaid"], [1, "PackBought"]]);
  assert.equal(evs[0].data.amount, "5500000");
});

test("idempotency: the same event twice -> one notification (also across a restart)", async (t) => {
  const dir = mkdtempSync(`${tmpdir()}/papi-`);
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const sent = [];
  const chan = { id: "fakechan", status: () => ({ enabled: true }), notify: async (p) => { sent.push(p.key); return { ok: true }; } };
  const a = rig({ channels: [chan], file: `${dir}/events.jsonl` });
  const tx = { signature: SIG, err: null, logs: txLogs(farePaid()) };
  assert.deepEqual((await a.notifier.handleLogs(tx)).map((x) => x.new), [true]);
  assert.deepEqual((await a.notifier.handleLogs(tx)).map((x) => x.new), [false]);
  const b = rig({ channels: [chan], file: `${dir}/events.jsonl` }); // restart: same file
  assert.deepEqual((await b.notifier.handleLogs(tx)).map((x) => x.new), [false]);
  assert.deepEqual(sent, [`${SIG}:0`]);
  assert.equal(a.written.length + b.written.length, 1);
  assert.deepEqual(await a.notifier.handleLogs({ signature: "x".repeat(88), err: { InstructionError: [0, 1] }, logs: txLogs(farePaid()) }), [], "failed tx ignored");
  a.hub.close(); b.hub.close();
});

test("message: unit name from chain, Spanish copy, rider alias, Caracas time", async () => {
  const seen = [];
  const r = rig({ channels: [{ id: "c", status: () => ({ enabled: true }), notify: async (p) => seen.push(p) }] });
  await r.notifier.handleLogs({ signature: SIG, err: null, logs: txLogs(farePaid(2n)) });
  assert.match(seen[0].text, /^🚌 Pasaje recibido · Unidad 14 · 2 pasajes · 11,00 USDC · \d\d:\d\d · pasajero \w{4}…\w{4}$/);
  r.hub.close();
});

test("a failing channel does not block the others", async () => {
  const ok = [];
  const r = rig({ channels: [{ id: "boom", status: () => ({ enabled: true }), notify: async () => { throw new Error("down"); } }, { id: "ok", status: () => ({ enabled: true }), notify: async (p) => ok.push(p.key) }] });
  await r.notifier.handleLogs({ signature: SIG, err: null, logs: txLogs(farePaid()) });
  assert.equal(ok.length, 1);
  assert.equal(r.written.length, 1);
  r.hub.close();
});

test("payments sink: Supabase upsert (ignore duplicates on sig,ix) when configured, else JSONL", async (t) => {
  assert.equal(paymentsSink({ supabase: supabaseSink({}), file: "/tmp/x" }).id, "jsonl");
  const calls = [];
  const sb = supabaseSink({ url: "https://sb.example", key: "service_test", fetchImpl: async (u, o) => { calls.push([u, o]); return { ok: true }; } });
  assert.equal(paymentsSink({ supabase: sb, file: "/tmp/x" }).id, "supabase");
  await sb.write({ signature: SIG, index: 0, unit: UNIT, driver: DRIVER, pass: PASS, fares: "1", amount: "5500000", ref: "11", confirmed_at: "2026-11-27T00:00:00Z" });
  assert.equal(calls[0][0], "https://sb.example/rest/v1/payments?on_conflict=sig,ix");
  assert.match(calls[0][1].headers.prefer, /ignore-duplicates/);
  assert.equal(JSON.parse(calls[0][1].body).sig, SIG);
  const dir = mkdtempSync(`${tmpdir()}/papi-`);
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  await jsonlSink({ file: `${dir}/payments.jsonl` }).write({ signature: SIG, index: 0, fares: "1" });
  assert.equal(JSON.parse(readFileSync(`${dir}/payments.jsonl`, "utf8")).sig, SIG);
});

test("payments sink: server key from SUPABASE_KEY, else SUPABASE_KEY_FILE (trimmed); missing file = off, never throws", () => {
  assert.equal(supabaseKey({}), "");
  assert.equal(supabaseKey({ SUPABASE_KEY: " k1 " }), "k1");
  assert.equal(supabaseKey({ SUPABASE_KEY_FILE: "/f" }, () => "k2\n"), "k2");
  assert.equal(supabaseKey({ SUPABASE_KEY_FILE: "/nope" }, () => { throw new Error("ENOENT"); }), "");
  const dir = mkdtempSync(`${tmpdir()}/pkey-`);
  try {
    writeFileSync(`${dir}/k`, "file_key\n", { mode: 0o600 });
    assert.equal(supabaseKey({ SUPABASE_KEY_FILE: `${dir}/k` }), "file_key");
  } finally { rmSync(dir, { recursive: true, force: true }); }
  assert.equal(supabaseSink({ url: "https://sb.example", key: supabaseKey({ SUPABASE_KEY_FILE: "/nope" }, () => { throw new Error("x"); }) }).status().enabled, false);
});

test("payments sink: a failed Supabase write falls back to the local JSONL (backfill can upload it)", async (t) => {
  const dir = mkdtempSync(`${tmpdir()}/pfb-`);
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const sb = supabaseSink({ url: "https://sb.example", key: "k", fetchImpl: async () => ({ ok: false, status: 503 }) });
  const sink = paymentsSink({ supabase: sb, file: `${dir}/payments.jsonl` });
  assert.equal(sink.id, "supabase");
  const r = await sink.write({ signature: SIG, index: 0, fares: "1" });
  assert.equal(r.fallback, "jsonl");
  assert.equal(JSON.parse(readFileSync(`${dir}/payments.jsonl`, "utf8")).sig, SIG);
});

test("telegram: disabled without token file/chat; happy path posts sendMessage; token never in errors", async () => {
  assert.match(telegramChannel({}).status().reason, /^disabled: missing TELEGRAM_TOKEN_FILE/);
  assert.match(telegramChannel({ token: "123:abc" }).status().reason, /missing TELEGRAM_CHAT_ID/);
  const calls = [];
  const tg = telegramChannel({ token: "123:abc", chatId: "-100", fetchImpl: async (u, o) => { calls.push([u, JSON.parse(o.body)]); return { ok: calls.length === 1, status: 500 }; } });
  assert.equal(tg.status().enabled, true);
  await tg.notify({ unit: UNIT, text: "🚌 Pasaje recibido" });
  assert.equal(calls[0][0], "https://api.telegram.org/bot123:abc/sendMessage");
  assert.deepEqual(calls[0][1], { chat_id: "-100", text: "🚌 Pasaje recibido", disable_web_page_preview: true });
  await assert.rejects(tg.notify({ unit: UNIT, text: "x" }), (e) => !e.message.includes("123:abc"));
});

test("coco: disabled 'needs Coco account'; happy path uses the predefined key and an idempotencyKey", async () => {
  assert.match(cocoChannel({}).status().reason, /^disabled: needs Coco account/);
  assert.match(cocoChannel({ gatewayUrl: "https://gw", token: "t" }).status().reason, /COCO_DRIVER_ADDRESSES/);
  const calls = [];
  const coco = cocoChannel({ gatewayUrl: "https://gw", token: "t", addresses: { [UNIT]: `0x${"c".repeat(40)}` }, fetchImpl: async (u, o) => { calls.push([u, o]); return { ok: true, json: async () => ({ sent: 1 }) }; } });
  await coco.notify({ key: `${SIG}:0`, unit: UNIT, unit_name: "Unidad 14", fares_text: "1 pasaje", amount_usdc: "5,50", hora: "14:32" });
  const body = JSON.parse(calls[0][1].body);
  assert.equal(calls[0][0], "https://gw/notifications/send");
  assert.equal(body.key, "pasaje_recibido");
  assert.equal(body.idempotencyKey, `fare:${SIG}:0`);
  assert.deepEqual(body.to, [{ address: `0x${"c".repeat(40)}` }]);
  assert.equal((await coco.notify({ key: "k", unit: "other" })).skipped, "no Coco address for this unit");
});

test("logs are redacted (phones/PINs never printed)", async () => {
  const lines = [];
  const { logger } = await import("../../api/src/redact.mjs");
  const l = logger("t", { log: (s) => lines.push(s), error: (s) => lines.push(s) });
  l.error("sms from 04125551234 pin 4321 tx", SIG);
  assert.ok(!lines[0].includes("5551234") && !lines[0].includes("4321"));
  assert.ok(lines[0].includes(SIG));
});

test("resolveUnit accepts a name or a PDA", () => {
  assert.equal(resolveUnit(encodeURIComponent("Unidad 14")), UNIT);
  assert.equal(resolveUnit(UNIT), UNIT);
});

async function readSse(url, { until, timeoutMs = 3000 }) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  const res = await fetch(url, { signal: ctl.signal });
  const reader = res.body.getReader();
  let buf = "";
  const events = [];
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += Buffer.from(value).toString("utf8");
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const frame = buf.slice(0, i); buf = buf.slice(i + 2);
        const ev = Object.fromEntries(frame.split("\n").filter((l) => !l.startsWith(":")).map((l) => [l.slice(0, l.indexOf(":")), l.slice(l.indexOf(":") + 1).trim()]));
        events.push(ev);
        if (until(ev, events)) { ctl.abort(); return events; }
      }
    }
  } catch (e) { if (e.name !== "AbortError") throw e; } finally { clearTimeout(timer); }
  return events;
}

test("SSE delivery + e2e: fake log stream -> driver stream receives the fare in < 1 s", async () => {
  const r = rig();
  const srv = makeNotifierServer({ hub: r.hub, store: r.store, payments: r.payments, channels: [] }).listen(0, "127.0.0.1");
  await new Promise((ok) => srv.once("listening", ok));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const stream = new EventEmitter(); // stands in for connection.onLogs
  stream.on("logs", (logs, slot) => r.notifier.handleLogs(logs, slot));
  let sentAt = 0;
  const got = readSse(`${base}/driver/${encodeURIComponent("Unidad 14")}/stream`, {
    until: (ev) => {
      if (ev.event === "hello") { sentAt = performance.now(); stream.emit("logs", { signature: SIG, err: null, logs: txLogs(farePaid()) }, 123); stream.emit("logs", { signature: SIG, err: null, logs: txLogs(farePaid()) }, 123); }
      return ev.event === "pasaje";
    },
  });
  const events = await got;
  const latency = performance.now() - sentAt;
  const fare = JSON.parse(events.find((e) => e.event === "pasaje").data);
  assert.equal(fare.unit, UNIT);
  assert.equal(fare.unit_name, "Unidad 14");
  assert.equal(fare.fares, 1);
  assert.equal(events.find((e) => e.event === "pasaje").id, `${SIG}:0`);
  assert.ok(latency < 1000, `latency ${latency.toFixed(1)} ms`);
  const today = await (await fetch(`${base}/driver/${UNIT}/today`)).json();
  assert.equal(today.count, 1, "duplicate log delivery counted once");
  const health = await (await fetch(`${base}/health`)).json();
  assert.equal(health.channels[0].id, "sse");
  srv.close(); r.hub.close();
});
