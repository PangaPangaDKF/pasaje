// Fare table by route type (owner 2026-11-28: "una api para saber el precio del pasaje de diferentes vías").
import test from "node:test";
import assert from "node:assert/strict";
import { cotizar, tramoSuburbano, parsePublicado, verificarPublicado, createFareService, parseCotizarQuery, efectivo, TRAMOS_SUBURBANOS, FareError } from "../src/fare-table.mjs";
import { makeServer, buildDeps } from "../server.mjs";
import { chain, fakeRelayer, NOW, OPERATOR } from "./fixtures.mjs";

const rates = (bcv) => ({ oficial: { bs_per_usd: bcv, updated_at: "2026-11-27T04:00:00.000Z" }, mercado: { bs_per_usd: bcv * 1.18 }, source: "firecrawl" });
// Official table (Comando Intergremial + Fedetransporte, 1-sep-2026, BCV 794,67) as published, rounded by the unions.
const PUBLICADA_1SEP = [280, 350, 430, 500, 600, 670, 750, 830, 900, 990];
// Real lines from eldiario.com 31-oct-2026, read with firecrawl-local (markdown).
const MD_NOV = "# Pasaje urbano aumentará a 230 bolívares desde el 1° de noviembre\nPublicado sábado, 31 octubre 2026\nEl pasaje mínimo del transporte urbano en Venezuela aumentará a **230 bolívares** a partir del domingo 1° de noviembre";

test("suburban bands: 10 km steps, US$ 0.35 .. 1.25, edges belong to the lower band", () => {
  assert.equal(tramoSuburbano(10).n, 1);
  assert.equal(tramoSuburbano(10.01).n, 2);
  assert.equal(tramoSuburbano(35).usd, 0.65);
  assert.equal(tramoSuburbano(90).usd, 1.15);
  assert.equal(tramoSuburbano(400).usd, 1.25);
  for (const bad of [0, -3, NaN, 5000, "10"]) assert.throws(() => tramoSuburbano(bad), FareError);
});

test("our US$ x BCV formula reproduces the official 1-sep table within the unions' cash rounding (<= 4 %)", () => {
  TRAMOS_SUBURBANOS.forEach((t, i) => {
    const bs = t.usd * 794.67;
    assert.ok(Math.abs(bs - PUBLICADA_1SEP[i]) / PUBLICADA_1SEP[i] <= 0.04, `tramo ${i + 1}: ${bs} vs ${PUBLICADA_1SEP[i]}`);
  });
  assert.equal(efectivo(0.25 * 794.67), 200, "urban 1-sep = Bs 200 (published)");
});

test("cotizar: urban, suburban, surcharges, student, exonerated, interurban has no invented price", () => {
  const r = rates(926.3592);
  const u = cotizar({ tipo: "urbano" }, r);
  assert.equal(u.usd, 0.25);
  assert.equal(u.bs, 231.59);
  assert.equal(u.bs_efectivo, 230, "matches the published November fare");
  assert.equal(cotizar({ tipo: "urbano", noche: true }, r).usd, 0.3);
  assert.equal(cotizar({ tipo: "suburbano", km: 35, noche: true }, r).usd, 0.65, "night surcharge is urban only");
  const s = cotizar({ tipo: "suburbano", km: 35, domingo: true, estudiante: true }, r);
  assert.equal(s.tramo.n, 4);
  assert.equal(s.usd, 0.39);
  assert.deepEqual(s.reglas, ["recargo 20 % (domingo/feriado)", "estudiante 50 %"]);
  assert.equal(cotizar({ tipo: "urbano", exonerado: true, estudiante: true }, r).bs, 0);
  const i = cotizar({ tipo: "interurbano" }, r);
  assert.equal(i.disponible, false);
  assert.equal(i.bs, undefined);
  assert.throws(() => cotizar({ tipo: "metro" }, r), FareError);
  assert.throws(() => cotizar({ tipo: "urbano" }, { oficial: {} }), /sin tasa BCV/);
});

test("published fare: parsed from the real article and cross-checked against 0.25 x BCV", () => {
  const p = parsePublicado(MD_NOV);
  assert.deepEqual(p, { bs: 230, fecha: "2026-10-31" });
  const ok = verificarPublicado(p, 926.3592);
  assert.equal(ok.ok, true);
  assert.ok(ok.diferencia_pct < 1);
  const off = verificarPublicado({ bs: 23, fecha: null }, 926.3592);
  assert.equal(off.ok, false, "a shifted decimal is flagged, not shown as valid");
  assert.equal(parsePublicado("nada que ver"), null);
  assert.equal(verificarPublicado(null, 900).ok, false);
});

test("service: scrape cached, a failing scrape never blocks the table", async () => {
  let calls = 0, t = 0;
  const svc = createFareService({ rate: { latest: async () => rates(926.3592) }, scrape: async () => { calls++; return MD_NOV; }, nowMs: () => t });
  const a = await svc.tabla();
  await svc.tabla();
  assert.equal(calls, 1);
  assert.equal(a.urbano.publicado.bs, 230);
  assert.equal(a.urbano.verificacion.ok, true);
  assert.equal(a.suburbano.tramos.length, 10);
  assert.equal(a.interurbano.disponible, false);
  const broken = createFareService({ rate: { latest: async () => rates(926.3592) }, scrape: async () => { throw new Error("offline"); } });
  const b = await broken.tabla();
  assert.equal(b.urbano.publicado, null);
  assert.equal(b.urbano.verificacion.ok, false);
  assert.equal(b.urbano.bs_efectivo, 230);
});

test("query parsing: flags, comma decimals, bad km", () => {
  assert.deepEqual(parseCotizarQuery("?tipo=suburbano&km=12,5&feriado=1&estudiante=si"), { tipo: "suburbano", km: 12.5, domingo: true, noche: false, estudiante: true, exonerado: false });
  assert.throws(() => parseCotizarQuery("?km=abc"), FareError);
});

test("HTTP: GET /tarifas and /tarifas/cotizar (400 on bad input)", async () => {
  const LIVE = [
    { moneda: "USD", fuente: "oficial", promedio: 926.3592, fechaActualizacion: "2026-11-27T00:00:00-04:00" },
    { moneda: "USD", fuente: "paralelo", promedio: 1087.646802, fechaActualizacion: "2026-11-28T04:02:03.330Z" },
  ];
  const deps = buildDeps({ reader: chain(), relayer: fakeRelayer(), operatorKeypair: OPERATOR, dataDir: null, nowS: () => NOW, rateSources: { firecrawl: async () => LIVE }, fareScrape: async () => MD_NOV });
  const srv = makeServer(deps).listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const t = await (await fetch(`${base}/tarifas`)).json();
    assert.equal(t.urbano.bs_efectivo, 230);
    assert.equal(t.suburbano.tramos[9].usd, 1.25);
    const q = await (await fetch(`${base}/tarifas/cotizar?tipo=suburbano&km=45`)).json();
    assert.equal(q.tramo.n, 5);
    assert.equal(q.bs, 694.77);
    assert.equal((await fetch(`${base}/tarifas/cotizar?tipo=suburbano`)).status, 400);
    assert.equal((await fetch(`${base}/tarifas/cotizar?tipo=avion`)).status, 400);
  } finally { srv.close(); }
});

test("service: a failed scrape is remembered for 5 min (no 60 s Firecrawl run per visit), then retried", async () => {
  let calls = 0, t = 1_000;
  const svc = createFareService({ rate: { latest: async () => rates(926.3592) }, scrape: async () => { calls++; throw new Error("down"); }, nowMs: () => t });
  await svc.tabla(); await svc.tabla();
  assert.equal(calls, 1);
  t += 5 * 60_000 + 1;
  await svc.tabla();
  assert.equal(calls, 2);
});
