import test from "node:test";
import assert from "node:assert/strict";
import { parseFarePayload, toFareCard, agoText, addCard, totals } from "../lib/fare-event.ts";

// Exactly the shape notifier/src/notifier.mjs publishes on event "pasaje".
const payload = {
  key: "5VERsig:0", signature: "5VERsig", index: 0, name: "FarePaid", unit: "UnitPda111", driver: "Drv", pass: "PassAbcdefXyz9",
  fares: "1", amount: "5500000", ref: "11", slot: null, confirmed_at: "2026-11-27T15:00:00.000Z", unit_name: "Unidad 14",
  rider: "Pass…Xyz9", fares_text: "1 pasaje", amount_usdc: "5,50", hora: "11:00", text: "🚌 Pasaje recibido · Unidad 14",
};

test("SSE payload -> green card (real chain event = verificado en Solana)", () => {
  const p = parseFarePayload(JSON.stringify(payload));
  assert.ok(p);
  const c = toFareCard(p, { simulated: false });
  assert.equal(c.title, "Pasaje recibido");
  assert.equal(c.unitName, "Unidad 14");
  assert.equal(c.alias, "Pass…Xyz9");
  assert.equal(c.amountUsdc, "5,50");
  assert.equal(c.amountUnits, "5500000");
  assert.equal(c.verified, true);
  assert.equal(c.verifiedText, "✓ verificado en Solana");
  assert.equal(c.confirmedAtMs, Date.parse("2026-11-27T15:00:00.000Z"));
});

test("simulated stack never claims verificado en Solana", () => {
  const c = toFareCard(parseFarePayload(JSON.stringify(payload))!, { simulated: true });
  assert.equal(c.verified, false);
  assert.match(c.verifiedText, /Simulado/);
  assert.doesNotMatch(c.verifiedText, /verificado/);
});

test("multi-fare title, missing optional fields fall back", () => {
  const { rider, amount_usdc, unit_name, ...bare } = payload;
  const c = toFareCard(parseFarePayload(JSON.stringify({ ...bare, fares: 3, amount: "16500000" }))!, { simulated: false });
  assert.equal(c.title, "3 pasajes recibidos");
  assert.equal(c.amountUsdc, "16,50");
  assert.equal(c.alias, "Pass…Xyz9");
  assert.equal(c.unitName, "");
});

test("bad frames are dropped, not rendered", () => {
  assert.equal(parseFarePayload("not json"), null);
  assert.equal(parseFarePayload("null"), null);
  assert.equal(parseFarePayload(JSON.stringify({ ...payload, name: "PackBought" })), null);
  assert.equal(parseFarePayload(JSON.stringify({ ...payload, fares: "0" })), null);
  assert.equal(parseFarePayload(JSON.stringify({ ...payload, confirmed_at: "ayer" })), null);
  const { signature, ...noSig } = payload;
  assert.equal(parseFarePayload(JSON.stringify(noSig)), null);
});

test("hace N s / min / h", () => {
  const t = 1_000_000;
  assert.equal(agoText(t, t + 2_400), "hace 2 s");
  assert.equal(agoText(t, t - 5_000), "hace 0 s"); // clock skew never goes negative
  assert.equal(agoText(t, t + 180_000), "hace 3 min");
  assert.equal(agoText(t, t + 2 * 3600_000), "hace 2 h");
});

test("list: dedupe on SSE replay, newest first, totals", () => {
  const a = toFareCard(parseFarePayload(JSON.stringify(payload))!, { simulated: false });
  const b = toFareCard(parseFarePayload(JSON.stringify({ ...payload, key: "s2:0", fares: "2", amount: "11000000" }))!, { simulated: false });
  let list = addCard([], a);
  list = addCard(list, b);
  list = addCard(list, a);
  assert.deepEqual(list.map((c) => c.key), ["s2:0", "5VERsig:0"]);
  assert.deepEqual(totals(list), { fares: 3, usdcUnits: 16_500_000n });
});
