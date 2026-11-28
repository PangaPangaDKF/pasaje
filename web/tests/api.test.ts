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
  await assert.rejects(pasajeApi("http://x", json(400, { error: "WEIRD", message: "algo" })).unit("x"), (e: unknown) => messageFor(e) === "Error: algo");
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
