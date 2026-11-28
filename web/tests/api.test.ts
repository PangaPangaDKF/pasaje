import test from "node:test";
import assert from "node:assert/strict";
import { pasajeApi } from "../lib/api.ts";
import { PasajeError, messageFor, walletError } from "../lib/errors.ts";

const json = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("network down -> offline error with an honest message (never success)", async () => {
  const api = pasajeApi("http://x", async () => { throw new TypeError("Failed to fetch"); });
  await assert.rejects(api.pass("abc"), (e: unknown) => e instanceof PasajeError && e.kind === "offline" && /Sin conexión/.test(messageFor(e)));
});

test("API error JSON -> code + Spanish message + extra fields", async () => {
  const api = pasajeApi("http://x", json(409, { error: "NOT_ENOUGH_FARES", message: "te quedan 0 pasajes", fares_left: "0" }));
  await assert.rejects(api.payIntent("Unidad 14", "Own"), (e: unknown) => {
    assert.ok(e instanceof PasajeError);
    assert.equal(e.code, "NOT_ENOUGH_FARES");
    assert.equal(e.status, 409);
    assert.equal(e.extra.fares_left, "0");
    assert.match(messageFor(e), /No te quedan pasajes/);
    return true;
  });
});

test("unknown code keeps the server message; non-JSON 502 still fails", async () => {
  await assert.rejects(pasajeApi("http://x", json(400, { error: "WEIRD", message: "algo" })).unit("x"), (e: unknown) => messageFor(e) === "No se pudo completar el pago. No se te cobró nada. Intenta de nuevo.");
  const api = pasajeApi("http://x", async () => new Response("<html>bad gateway</html>", { status: 502 }));
  await assert.rejects(api.health(), (e: unknown) => e instanceof PasajeError && e.status === 502);
});

test("requests carry only unit/owner/fares (no client amounts) to the right paths", async () => {
  const seen: { url: string; body: unknown }[] = [];
  const api = pasajeApi("http://api", async (url, init) => { seen.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null }); return new Response("{}"); });
  await api.buyOrder("Own", 25);
  await api.payIntent("Unidad 14", "Own");
  await api.submit("BASE64");
  await api.pass("Own/x");
  assert.deepEqual(seen, [
    { url: "http://api/rails/solana-direct/order", body: { owner: "Own", fares: 25 } },
    { url: "http://api/pay/intent", body: { unit: "Unidad 14", owner: "Own", kind: 0, fares: 1 } },
    { url: "http://api/pay/submit", body: { tx: "BASE64" } },
    { url: "http://api/pass/Own%2Fx", body: null },
  ]);
});

test("wallet errors: rejection vs failure", () => {
  assert.equal(walletError(new Error("User rejected the request.")).kind, "rejected");
  assert.match(messageFor(walletError(new Error("User rejected"))), /Cancelaste/);
  assert.equal(walletError(new Error("boom")).kind, "wallet");
});

test("buy plan: POST /buy/intent first, falls back to /rails/solana-direct/order only on 404", async () => {
  const seen: string[] = [];
  const api = pasajeApi("http://api", async (url) => {
    seen.push(url);
    if (url.endsWith("/buy/intent")) return new Response(JSON.stringify({ error: "NOT_FOUND" }), { status: 404 });
    return new Response(JSON.stringify({ tx: "T", fares: 25 }));
  });
  const o = await api.buyIntent("Own", 25);
  assert.equal(o.tx, "T");
  assert.deepEqual(seen, ["http://api/buy/intent", "http://api/rails/solana-direct/order"]);
  const api2 = pasajeApi("http://api", json(409, { error: "RATE_STALE", message: "vieja" }));
  await assert.rejects(api2.buyIntent("Own", 25), (e: unknown) => e instanceof PasajeError && e.code === "RATE_STALE");
});

test("Coco pay = intent kind 1 then /pay/evm; the driver relays the signed offline QR to /driver/relay-qr", async () => {
  const seen: { url: string; body: unknown }[] = [];
  const api = pasajeApi("http://api", async (url, init) => { seen.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null }); return new Response("{}"); });
  await api.payIntentEvm("Unidad 14", "0xabc");
  await api.payEvm("id1", "0xsig");
  await api.relayQr("PSJ1.x");
  assert.deepEqual(seen, [
    { url: "http://api/pay/intent", body: { unit: "Unidad 14", owner: "0xabc", kind: 1, fares: 1 } },
    { url: "http://api/pay/evm", body: { intent_id: "id1", signature: "0xsig" } },
    { url: "http://api/driver/relay-qr", body: { payload: "PSJ1.x" } },
  ]);
});

test("pay status: the API's {paid, onchain} maps to confirmed / failed / pending", async () => {
  const { toPayStatus } = await import("../lib/api.ts");
  assert.equal(toPayStatus({ reference: "R", found: true, paid: true, signature: "S", onchain: { signature: "S", confirmation: "confirmed", err: null } }).status, "confirmed");
  assert.equal(toPayStatus({ reference: "R", found: true, paid: false, signature: "S", onchain: { signature: "S", confirmation: "confirmed", err: { x: 1 } } }).status, "failed");
  assert.equal(toPayStatus({ reference: "R", found: false, paid: false, signature: null, onchain: null }).status, "pending");
});
