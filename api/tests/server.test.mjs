import test from "node:test";
import assert from "node:assert/strict";
import { makeServer, buildDeps } from "../server.mjs";
import { signWebhook } from "../src/hmac.mjs";
import { chain, fakeRelayer, NOW, SOL_OWNER, OPERATOR } from "./fixtures.mjs";

async function withServer(fn) {
  const deps = buildDeps({ reader: chain(), relayer: fakeRelayer(), operatorKeypair: OPERATOR, dataDir: null, nowS: () => NOW });
  const srv = makeServer(deps).listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try { await fn(base, deps); } finally { srv.close(); }
}
const post = (url, body, headers = {}) => fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });

test("HTTP: health lists rails with honest disabled reasons", () => withServer(async (base) => {
  const h = await (await fetch(`${base}/health`)).json();
  assert.ok(h.cluster);
  const byId = Object.fromEntries(h.rails.map((r) => [r.id, r]));
  assert.equal(byId["solana-direct"].enabled, true);
  assert.match(byId["coco-usdc"].reason, /^disabled: missing COCO_DEPOSIT_ADDRESS/);
  assert.match(byId["provider-bs"].reason, /^disabled: missing PROVIDER_WEBHOOK_SECRET/);
  assert.match(byId["bridge-provider"].reason, /^disabled: missing BRIDGE_WEBHOOK_SECRET/);
  assert.match(byId.pollar.reason, /^disabled: missing POLLAR_PUBLISHABLE_KEY/);
}));

test("HTTP: units, pass, pay intent, errors as JSON with codes", () => withServer(async (base) => {
  const u = await fetch(`${base}/units/${encodeURIComponent("Unidad 14")}`);
  assert.equal(u.status, 200);
  assert.equal((await u.json()).normalized_name, "unidad 14");
  assert.equal((await fetch(`${base}/units/nada`)).status, 404);
  const p = await (await fetch(`${base}/pass/${SOL_OWNER.publicKey.toBase58()}`)).json();
  assert.equal(p.mensaje, "te quedan 25 pasajes");
  const i = await post(`${base}/pay/intent`, { unit: "Unidad 14", owner: SOL_OWNER.publicKey.toBase58(), fares: 1 });
  assert.equal(i.status, 200);
  assert.ok((await i.json()).tx.length > 100);
  const bad = await post(`${base}/pay/intent`, { unit: "Unidad 14", owner: SOL_OWNER.publicKey.toBase58(), fares: 1, amount: 0 });
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).error, "CLIENT_AMOUNT_REJECTED");
  const five = await (await post(`${base}/pay/intent`, { unit: "Unidad 14", owner: SOL_OWNER.publicKey.toBase58(), fares: 5, kind: 0 })).json();
  assert.equal(five.error ?? "ok", "ok", "5 (MAX_FARES_PER_TX) of 25 fares is allowed");
  const st = await (await fetch(`${base}/pay/status/${five.reference}`)).json();
  assert.equal(st.found, false);
  const plans = await (await fetch(`${base}/plans`)).json();
  assert.equal(plans.plans[0].fares, 25);
  assert.equal((await post(`${base}/pay/intent`, "{nope")).status, 400);
  assert.equal((await post(`${base}/pay/intent`, "x".repeat(9000))).status, 413);
  assert.equal((await post(`${base}/rails/provider-bs/webhook`, {})).status, 503, "disabled rail is 503, not a fake ok");
}));

test("HTTP: provider webhook over the wire with Pasaje-Signature", async () => {
  process.env.PROVIDER_WEBHOOK_SECRET = "prov_http_test";
  try {
    await withServer(async (base) => {
      const o = await (await post(`${base}/rails/provider-bs/order`, { owner: SOL_OWNER.publicKey.toBase58(), fares: 5 })).json();
      assert.equal(o.monto_bs, "Bs 1.100,00");
      const raw = JSON.stringify({ order_id: o.id, status: "confirmed" });
      const r = await post(`${base}/rails/provider-bs/webhook`, raw, { "pasaje-signature": signWebhook({ secret: "prov_http_test", raw: Buffer.from(raw), nowSec: NOW }) });
      assert.equal(r.status, 200);
      assert.equal((await r.json()).credit.simulated, true);
      assert.equal((await (await fetch(`${base}/rails/provider-bs/order/${o.id}`)).json()).status, "credited");
      const unsigned = await post(`${base}/rails/provider-bs/webhook`, raw);
      assert.equal(unsigned.status, 401);
    });
  } finally { delete process.env.PROVIDER_WEBHOOK_SECRET; }
});

test("HTTP: GET /units lists every registered unit with its driver_token (picker + offline cache)", () => withServer(async (base) => {
  const r = await fetch(`${base}/units`);
  assert.equal(r.status, 200);
  const { units } = await r.json();
  assert.deepEqual(units.map((u) => [u.name, u.active]), [["Unidad 9", false], ["Unidad 14", true]].sort((a, b) => a[0].localeCompare(b[0], "es", { numeric: true })));
  for (const u of units) {
    assert.match(u.unit, /^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
    assert.match(u.driver_token, /^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
    assert.equal(u.route, "Petare–Chacao");
  }
}));
