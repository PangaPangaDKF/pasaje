import test from "node:test";
import assert from "node:assert/strict";
import { formatBs, formatUsdc, parseBs, pasajesText, planSummary, explorerTx } from "../lib/format.ts";
import { PLANS, railChoices } from "../lib/plans.ts";

test("Bs format is Venezuelan: 1.234,56", () => {
  assert.equal(formatBs(123456), "1.234,56");
  assert.equal(formatBs("22000"), "220,00");
  assert.equal(formatBs(5n), "0,05");
  assert.equal(formatBs(123456789012n), "1.234.567.890,12");
  assert.equal(formatBs(-150), "-1,50");
  assert.equal(parseBs("1.234,56"), 123456n);
  assert.equal(parseBs("220,00"), 22000n);
  assert.equal(parseBs("1,234.56"), null);
});

test("USDC base units -> 2 decimals with comma, truncated like the API", () => {
  assert.equal(formatUsdc("5500000"), "5,50");
  assert.equal(formatUsdc(137_500_000n), "137,50");
  assert.equal(formatUsdc(1_234_000_000n), "1.234,00");
  assert.equal(formatUsdc(9_999n), "0,00");
});

test("plan summary uses only the API quote (count chosen by the client, price by the chain)", () => {
  const s = planSummary({ fares: 25, price_per_fare: "5500000", total_units: "137500000", usdc: "137,50", fare_bs: "220,00" });
  assert.deepEqual(s, { total: "137,50", perFare: "5,50", perFareBs: "220,00", line: "25 pasajes · 137,50 USDC · 5,50 USDC (220,00 Bs) c/u" });
  for (const p of PLANS) assert.equal(Object.keys(p).some((k) => /price|amount|usdc|total/i.test(k)), false);
});

test("singular/plural and explorer link on devnet", () => {
  assert.equal(pasajesText(1), "1 pasaje");
  assert.equal(pasajesText("24"), "24 pasajes");
  assert.equal(pasajesText(0), "0 pasajes");
  assert.equal(explorerTx("abc"), "https://explorer.solana.com/tx/abc?cluster=devnet");
});

test("rails: solana-direct first and selectable; others are próximamente with their reason", () => {
  const r = railChoices([
    { id: "coco-usdc", label: "Coco", enabled: false, reason: "disabled: missing COCO_DEPOSIT_ADDRESS" },
    { id: "solana-direct", label: "Billetera Solana", enabled: true },
    { id: "pollar", label: "Pollar", enabled: true },
  ]);
  assert.equal(r[0].id, "solana-direct");
  assert.equal(r[0].selectable, true);
  assert.equal(r[1].selectable, false);
  assert.equal(r[1].badge, "próximamente");
  assert.equal(r[1].reason, "disabled: missing COCO_DEPOSIT_ADDRESS");
  assert.equal(r[2].selectable, false);
  const off = railChoices([{ id: "solana-direct", label: "x", enabled: false, reason: "r" }]);
  assert.equal(off[0].selectable, false);
  assert.equal(off[0].badge, "no disponible");
});
