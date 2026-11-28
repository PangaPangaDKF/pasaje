import test from "node:test";
import assert from "node:assert/strict";
import { pollarEnabled, paymentParams, outcomeHash, stepText } from "../lib/pollar.ts";

test("only a testnet publishable key enables Pollar in the browser", () => {
  assert.equal(pollarEnabled("pub_testnet_baebb2d48c2f21cd7f7abf14d899ce13"), true);
  assert.equal(pollarEnabled("sec_testnet_abc"), false);
  assert.equal(pollarEnabled("pub_mainnet_abc"), false);
  assert.equal(pollarEnabled(""), false);
});

test("payment params carry the server's exact amount and mint", () => {
  assert.deepEqual(paymentParams({ id: "o", destination: "D", expected_units: "4000000", mint: "M", fares: 20 }), { chain: "SOLANA", destination: "D", amount: "4000000", mint: "M" });
  assert.throws(() => paymentParams({ id: "o", destination: "D", expected_units: "0", mint: "M", fares: 20 }));
});

test("outcome: success needs a hash", () => {
  assert.deepEqual(outcomeHash({ status: "success", hash: "abc" }), { hash: "abc" });
  assert.ok("error" in outcomeHash({ status: "success" }));
  assert.ok("error" in outcomeHash(null));
  assert.match(stepText("done"), /Listo/);
});
