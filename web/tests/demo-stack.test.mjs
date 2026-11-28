// End-to-end over the demo stack (real API + notifier handlers, simulated chain): buy 25 -> pay 1 -> SSE card -> 24 left.
// Skips (and says so) when ../api deps are not installed.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const apiDir = path.resolve(here, "../../api");
const hasDeps = existsSync(path.join(apiDir, "node_modules/@solana/web3.js"));

test("demo stack: buy plan, pay one fare with a real signature, driver SSE gets the FarePaid", { skip: hasDeps ? false : "SKIPPED (not run): ../api/node_modules missing" }, async (t) => {
  const apiPort = 20000 + Math.floor(Math.random() * 20000), nPort = apiPort + 1;
  const child = spawn(process.execPath, [path.join(here, "../scripts/demo-stack.mjs")], { env: { ...process.env, API_PORT: String(apiPort), NOTIFIER_PORT: String(nPort) }, stdio: ["ignore", "pipe", "pipe"] });
  t.after(() => child.kill());
  await new Promise((res, rej) => {
    let out = "";
    child.stdout.on("data", (d) => { out += d; if (out.includes("notifier (SIMULATED)") && out.includes("API (SIMULATED")) res(); });
    child.on("exit", (c) => rej(new Error(`demo stack exited ${c}`)));
    setTimeout(() => rej(new Error("timeout")), 15000);
  });
  const API = `http://127.0.0.1:${apiPort}`, N = `http://127.0.0.1:${nPort}`;
  const j = async (url, body) => { const r = await fetch(url, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}); return { status: r.status, body: await r.json() }; };

  const h = await j(`${API}/health`);
  assert.equal(h.body.simulated_chain, true);
  assert.equal((await j(`${N}/health`)).body.simulated, true);
  const units = await j(`${API}/units`);
  assert.equal(units.status, 200);
  assert.deepEqual(units.body.units.map((u) => [u.name, u.route, u.active]), [["Unidad 14", "Petare–Chacao", true]]);

  const req = createRequire(path.join(apiDir, "package.json"));
  const web3 = req("@solana/web3.js");
  const rider = web3.Keypair.generate();
  const owner = rider.publicKey.toBase58();
  const sign = (b64) => { const tx = web3.VersionedTransaction.deserialize(Buffer.from(b64, "base64")); tx.sign([rider]); return Buffer.from(tx.serialize()).toString("base64"); };

  assert.equal((await j(`${API}/pass/${owner}`)).body.fares, "0");
  const order = await j(`${API}/rails/solana-direct/order`, { owner, fares: 25 });
  assert.equal(order.status, 200);
  assert.equal(order.body.quote.usdc, "5,00");
  assert.equal(order.body.quote.fare_bs, "220,00");
  // an unsigned tx is refused by the fake relayer (it checks the rider's signature)
  assert.equal((await j(`${API}/pay/submit`, { tx: order.body.tx })).status, 401);
  const bought = await j(`${API}/pay/submit`, { tx: sign(order.body.tx) });
  assert.equal(bought.body.simulated, true);
  await new Promise((r) => setTimeout(r, 5200)); // API account cache is 5 s
  assert.equal((await j(`${API}/pass/${owner}`)).body.fares, "25");

  const ac = new AbortController();
  const sse = await fetch(`${N}/driver/${encodeURIComponent("Unidad 14")}/stream`, { signal: ac.signal });
  const reader = sse.body.getReader();
  const got = (async () => { let buf = ""; for (;;) { const { value, done } = await reader.read(); if (done) return null; buf += new TextDecoder().decode(value); const m = buf.match(/event: pasaje\ndata: (.+)\n/); if (m) return JSON.parse(m[1]); } })();

  const intent = await j(`${API}/pay/intent`, { unit: "Unidad 14", owner, kind: 0, fares: 1 });
  assert.equal(intent.status, 200);
  assert.equal(intent.body.fares_after, "24");
  const paid = await j(`${API}/pay/submit`, { tx: sign(intent.body.tx) });
  assert.equal(paid.status, 200);
  const ev = await got;
  ac.abort();
  assert.equal(ev.unit_name, "Unidad 14");
  assert.equal(ev.fares, "1");
  assert.equal(ev.amount_usdc, "0,20");
  await new Promise((r) => setTimeout(r, 5200));
  assert.equal((await j(`${API}/pass/${owner}`)).body.fares, "24");
  const today = await j(`${N}/driver/14/today`.replace("/14/", `/${encodeURIComponent("Unidad 14")}/`));
  assert.equal(today.body.count, 1);
});
