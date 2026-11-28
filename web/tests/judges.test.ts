import test from "node:test";
import assert from "node:assert/strict";
import { currentStep, STEPS, stepsFor } from "../lib/judges.ts";

test("judges guide walks entrar -> comprar (Pollar) -> pagar -> listo", () => {
  assert.equal(currentStep({ connected: false, kitClaimed: false, fares: 0, paid: false }), "entrar");
  assert.equal(currentStep({ connected: true, kitClaimed: false, fares: 0, paid: false }), "comprar", "no kit step: Pollar claims it");
  assert.equal(currentStep({ connected: true, kitClaimed: true, fares: 25, paid: false }), "pagar");
  assert.equal(currentStep({ connected: true, kitClaimed: true, fares: 24, paid: true }), "listo");
  assert.equal(currentStep({ connected: true, kitClaimed: false, fares: 20, paid: false }), "pagar", "Pollar credits fares without the kit step on this key");
  assert.deepEqual(STEPS.map((s) => s.id), ["entrar", "comprar", "pagar", "listo"]);
  for (const s of STEPS) assert.doesNotMatch(s.text + s.title, /Phantom|Solflare|sin billetera/i);
});

test("hidden test mode keeps the old kit step", () => {
  assert.equal(currentStep({ connected: true, kitClaimed: false, fares: 0, paid: false }, true), "kit");
  assert.equal(currentStep({ connected: true, kitClaimed: true, fares: 0, paid: false }, true), "comprar");
  assert.deepEqual(stepsFor(true).map((s) => s.id), ["entrar", "kit", "comprar", "pagar", "listo"]);
});
