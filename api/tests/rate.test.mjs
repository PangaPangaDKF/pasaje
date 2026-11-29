// Live USDC/Bs rate (oficial BCV + mercado) and rate alerts (owner 2026-11-28: "te notifica cuando baja y sube").
import test from "node:test";
import assert from "node:assert/strict";
import { parseDolarApi, guardRate, createRateService, RateError } from "../src/rate-feed.mjs";
import { createAlertBook } from "../src/rate-alerts.mjs";
import { makeServer, buildDeps } from "../server.mjs";
import { chain, fakeRelayer, NOW, SOL_OWNER as SOL_KP, OPERATOR } from "./fixtures.mjs";
const SOL_OWNER = SOL_KP.publicKey.toBase58();

// Shape PROVEN live 2026-11-28 via `firecrawl-local scrape https://ve.dolarapi.com/v1/dolares`.
const LIVE = [
  { moneda: "USD", fuente: "oficial", nombre: "Dólar", compra: null, venta: null, promedio: 926.3592, fechaActualizacion: "2026-11-27T00:00:00-04:00" },
  { moneda: "USD", fuente: "paralelo", nombre: "Paralelo", compra: null, venta: null, promedio: 1087.646802, fechaActualizacion: "2026-11-28T04:02:03.330Z" },
];
const withRate = (oficial, paralelo) => [{ ...LIVE[0], promedio: oficial }, { ...LIVE[1], promedio: paralelo }];

test("parseDolarApi: reads oficial + mercado as Bs per USD with dates", () => {
  const r = parseDolarApi(LIVE);
  assert.equal(r.oficial.bs_per_usd, 926.3592);
  assert.equal(r.mercado.bs_per_usd, 1087.646802);
  assert.equal(r.oficial.updated_at, "2026-11-27T04:00:00.000Z");
  assert.equal(r.mercado.bs_per_usd_e4, 10876468);
});

test("parseDolarApi: refuses garbage (missing, zero, negative, text, absurd)", () => {
  for (const bad of [null, {}, [], [{ fuente: "oficial", promedio: 0 }], withRate(-1, 1000), withRate("abc", 1000), withRate(926, 9e9)]) {
    assert.throws(() => parseDolarApi(bad), RateError, JSON.stringify(bad));
  }
});

test("guardRate: refuses a jump > maxJumpPct vs the last accepted value (broken scrape must not reach users)", () => {
  assert.doesNotThrow(() => guardRate(1000, 1100, 15));
  assert.throws(() => guardRate(1000, 1200, 15), /salto/);
  assert.doesNotThrow(() => guardRate(null, 1200, 15));
});

test("rate service: firecrawl first, plain fetch fallback, cache, keeps last good value on a bad read", async () => {
  let t = 0, calls = [];
  const sources = {
    firecrawl: async () => { calls.push("fc"); throw new Error("fc down"); },
    fetch: async () => { calls.push("fetch"); return LIVE; },
  };
  const svc = createRateService({ sources, nowMs: () => t, ttlMs: 600_000 });
  const a = await svc.latest();
  assert.equal(a.mercado.bs_per_usd, 1087.646802);
  assert.equal(a.source, "fetch");
  assert.deepEqual(calls, ["fc", "fetch"]);
  await svc.latest();
  assert.equal(calls.length, 2, "cached inside the TTL");
  t = 700_000;
  sources.fetch = async () => withRate(926, 99999); // +9000 % = broken
  const b = await svc.latest();
  assert.equal(b.mercado.bs_per_usd, 1087.646802, "kept the last good value");
  assert.match(b.warning, /salto/);
});

test("alerts: fire on ±pct vs the subscriber's baseline, both directions, then re-base", () => {
  const book = createAlertBook({ file: null, nowMs: () => 1 });
  book.subscribe({ owner: SOL_OWNER, pct: 2, fuente: "mercado" }, parseDolarApi(withRate(926, 1000)));
  assert.equal(book.evaluate(parseDolarApi(withRate(926, 1015))).length, 0, "+1.5 % < 2 %");
  const up = book.evaluate(parseDolarApi(withRate(926, 1025)));
  assert.equal(up.length, 1);
  assert.equal(up[0].direction, "sube");
  assert.match(up[0].text, /subió 2,50 %/);
  assert.match(up[0].text, /1\.025,00 Bs/);
  assert.equal(book.evaluate(parseDolarApi(withRate(926, 1030))).length, 0, "re-based at 1025: +0.49 %");
  const down = book.evaluate(parseDolarApi(withRate(926, 990)));
  assert.equal(down[0].direction, "baja");
  assert.match(down[0].text, /bajó 3,41 %/);
  assert.equal(book.get(SOL_OWNER).inbox.length, 2);
});

test("alerts: validation (owner format, pct range, fuente) and unsubscribe", () => {
  const book = createAlertBook({ file: null });
  const r = parseDolarApi(LIVE);
  assert.throws(() => book.subscribe({ owner: "nope", pct: 2 }, r), /owner/);
  assert.throws(() => book.subscribe({ owner: SOL_OWNER, pct: 0.1 }, r), /pct/);
  assert.throws(() => book.subscribe({ owner: SOL_OWNER, pct: 2, fuente: "x" }, r), /fuente/);
  const s = book.subscribe({ owner: "0x" + "ab".repeat(20) }, r);
  assert.equal(s.pct, 2, "default ±2 %");
  assert.equal(s.fuente, "mercado");
  book.unsubscribe("0x" + "ab".repeat(20));
  assert.equal(book.get("0x" + "ab".repeat(20)), null);
});

test("HTTP: GET /rate, subscribe, read inbox, turn off", async () => {
  const sources = { firecrawl: async () => LIVE };
  const deps = buildDeps({ reader: chain(), relayer: fakeRelayer(), operatorKeypair: OPERATOR, dataDir: null, nowS: () => NOW, rateSources: sources });
  const srv = makeServer(deps).listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const post = (u, b) => fetch(base + u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
  try {
    const rate = await (await fetch(`${base}/rate`)).json();
    assert.equal(rate.oficial.bs_per_usd, 926.3592);
    assert.equal(rate.mercado.texto, "1.087,65 Bs");
    const sub = await post("/rate/alerts", { owner: SOL_OWNER, pct: 3 });
    assert.equal(sub.status, 200);
    assert.equal((await sub.json()).pct, 3);
    const bad = await post("/rate/alerts", { owner: "x" });
    assert.equal(bad.status, 400);
    const got = await (await fetch(`${base}/rate/alerts/${SOL_OWNER}`)).json();
    assert.equal(got.fuente, "mercado");
    assert.deepEqual(got.inbox, []);
    assert.equal((await post(`/rate/alerts/${SOL_OWNER}/off`, {})).status, 200);
    assert.equal((await fetch(`${base}/rate/alerts/${SOL_OWNER}`)).status, 404);
  } finally { srv.close(); }
});

test("audit H4: a raw source error (command line, stderr) never reaches the public answer; it goes to the log", async () => {
  const raw = "Command failed: firecrawl-local scrape --browser never /home/someone/secret-path stderr: boom";
  const logged = [];
  let t = 0, ok = false;
  const sources = { firecrawl: async () => { if (ok) return LIVE; throw new Error(raw); }, fetch: async () => { throw new Error("HTTP 503"); } };
  const svc = createRateService({ sources, nowMs: () => t, ttlMs: 1000, log: (m) => logged.push(m) });
  await assert.rejects(svc.latest(), (e) => e instanceof RateError && !/Command failed|secret-path|HTTP 503/.test(e.message));
  assert.ok(logged.some((m) => m.includes("Command failed") && m.includes("HTTP 503")), "detail kept in the log");
  ok = true; t = 2000;
  await svc.latest();
  ok = false; t = 4000;
  const b = await svc.latest();
  assert.ok(b.oficial, "last good value still served");
  assert.ok(b.warning && !/Command failed|secret-path|HTTP/.test(b.warning), `public warning is fixed text: ${b.warning}`);
});
