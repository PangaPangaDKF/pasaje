import test from "node:test";
import assert from "node:assert/strict";
import { currentStep, STEPS } from "../lib/judges.ts";

test("judges guide walks entrar -> kit -> comprar -> pagar -> listo", () => {
  assert.equal(currentStep({ connected: false, kitClaimed: false, fares: 0, paid: false }), "entrar");
  assert.equal(currentStep({ connected: true, kitClaimed: false, fares: 0, paid: false }), "kit");
  assert.equal(currentStep({ connected: true, kitClaimed: true, fares: 0, paid: false }), "comprar");
  assert.equal(currentStep({ connected: true, kitClaimed: true, fares: 25, paid: false }), "pagar");
  assert.equal(currentStep({ connected: true, kitClaimed: true, fares: 24, paid: true }), "listo");
  assert.equal(currentStep({ connected: true, kitClaimed: false, fares: 20, paid: false }), "pagar", "Pollar credits fares without the kit step on this key");
  assert.deepEqual(STEPS.map((s) => s.id), ["entrar", "kit", "comprar", "pagar", "listo"]);
});
