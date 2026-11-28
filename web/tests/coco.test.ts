import test from "node:test";
import assert from "node:assert/strict";
import { isCocoWebView, erc20TransferData, cocoErrorText, cocoBuyStatus, usdcExact } from "../lib/coco.ts";
import { balanceLines, afterPay, PLANS, railChoices, COCO_RAIL } from "../lib/plans.ts";

test("Coco detection: only the WebView bridge (flutter_inappwebview.postMessage) counts", () => {
  assert.equal(isCocoWebView({ flutter_inappwebview: { postMessage: () => {} } }), true);
  assert.equal(isCocoWebView({}), false);
  assert.equal(isCocoWebView({ flutter_inappwebview: {} }), false);
  assert.equal(isCocoWebView(undefined), false);
});

test("ERC-20 transfer calldata is exact (selector + padded address + padded amount)", () => {
  const d = erc20TransferData("0x00000000000000000000000000000000000000aB", 5_000_123n);
  assert.equal(d, `0xa9059cbb${"0".repeat(62)}ab${(5_000_123).toString(16).padStart(64, "0")}`);
  assert.throws(() => erc20TransferData("0x12", 1n));
  assert.throws(() => erc20TransferData("0x00000000000000000000000000000000000000aB", 0n));
  assert.equal(usdcExact("5000123"), "5.000123");
});

test("Coco errors -> honest Spanish copy by prefix", () => {
  assert.equal(cocoErrorText(new Error("USER_REJECTED: no")).code, "USER_REJECTED");
  assert.match(cocoErrorText(new Error("NO_BRIDGE: x")).text, /dentro de Coco/);
  assert.match(cocoErrorText(new Error("weird")).text, /UNKNOWN/);
});

test("Coco buy rail: próximamente unless enabled AND on a chain Coco sends on", () => {
  assert.equal(cocoBuyStatus(undefined).ok, false);
  assert.match(cocoBuyStatus({ enabled: false, reason: "missing COCO_DEPOSIT_ADDRESS" }).why, /próximamente/);
  assert.match(cocoBuyStatus({ enabled: true, network: "base-sepolia" }).why, /no está en Coco/);
  assert.equal(cocoBuyStatus({ enabled: true, network: "polygon" }).ok, true);
  const r = railChoices([{ id: "solana-direct", label: "S", enabled: true }, { id: COCO_RAIL, label: "C", enabled: true }], COCO_RAIL);
  assert.equal(r[0].id, COCO_RAIL);
  assert.equal(r[0].selectable, true);
  assert.equal(r[1].selectable, false);
});

test("plan display: launch plan 5 USDC = 25, 'Te quedan N' and N-1 after paying", () => {
  assert.equal(PLANS[0].fares, 25);
  assert.equal(PLANS[0].advertised, "5 USDC = 25 pasajes");
  assert.deepEqual(balanceLines("25"), { top: "Te quedan", n: "25", unit: "pasajes" });
  assert.deepEqual(balanceLines(1), { top: "Te quedan", n: "1", unit: "pasaje" });
  assert.equal(afterPay("25"), "24");
  assert.equal(afterPay(0), "0");
});
