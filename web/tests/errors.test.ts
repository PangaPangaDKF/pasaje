import test from "node:test";
import assert from "node:assert/strict";
import { PAY_FAIL, PasajeError, messageFor, userError, walletError } from "../lib/errors.ts";
import { testModeFrom } from "../lib/test-mode.ts";

const FRIENDLY = "No se pudo completar el pago. No se te cobró nada. Intenta de nuevo.";

test("the relayer's priority-fee refusal never reaches the screen (owner saw it 2026-11-28)", () => {
  assert.equal(PAY_FAIL, FRIENDLY);
  assert.equal(messageFor(new PasajeError("http", "PRIORITY_FEE_CAP", "compute unit price 375000 > 50000 micro-lamports", 400)), FRIENDLY);
  assert.equal(messageFor(new PasajeError("http", "COMPUTE_BUDGET", "a compute unit price needs an explicit compute unit limit", 400)), FRIENDLY);
  assert.equal(messageFor(new Error("compute unit price 375000 > 50000 micro-lamports")), FRIENDLY);
  assert.equal(messageFor(new PasajeError("http", "SOMETHING_NEW", "compute unit price 375000 > 50000 micro-lamports", 500)), FRIENDLY);
  assert.equal(messageFor("TypeError: x is undefined at foo.js:1:2"), FRIENDLY);
  assert.equal(messageFor(new PasajeError("http", "", "", 502)), FRIENDLY);
});

test("no code, lamports or stack text survives messageFor", () => {
  const raw = [
    new Error("Transaction simulation failed: Error processing Instruction 0: custom program error: 0x1"),
    new PasajeError("http", "SIMULATION_FAILED", 'simulation failed: {"InstructionError":[0,"InvalidAccountData"]}', 400),
    walletError(new Error("WalletSignTransactionError: Unexpected error at e.signTransaction (inpage.js:1:9)")),
    new PasajeError("wallet", "FOO", "Coco no pudo completar la operación (FOO)."),
  ];
  for (const e of raw) {
    const m = messageFor(e);
    assert.doesNotMatch(m, /lamport|0x|\bat \w|Instruction|[A-Z]{3,}_[A-Z]+|Error:/, m);
  }
});

test("known friendly messages are kept", () => {
  assert.match(messageFor(new PasajeError("http", "NOT_ENOUGH_FARES", "x", 400)), /No te quedan pasajes/);
  assert.match(messageFor(walletError(new Error("User rejected"))), /Cancelaste/);
  assert.equal(messageFor(new PasajeError("wallet", "INSUFFICIENT_FUNDS", "No tienes saldo suficiente en Coco.")), "No tienes saldo suficiente en Coco.");
  assert.equal(messageFor(userError("Pollar pide una confirmación extra antes de enviar.")), "Pollar pide una confirmación extra antes de enviar.");
  assert.match(messageFor(new PasajeError("offline", "OFFLINE", "fetch failed")), /Sin conexión/);
});

test("hidden test mode: only ?modo=prueba or this tab's memory turns it on", () => {
  assert.equal(testModeFrom("", null), false);
  assert.equal(testModeFrom("?comprar=1", null), false);
  assert.equal(testModeFrom("?modo=prueba", null), true);
  assert.equal(testModeFrom("comprar=1&modo=prueba", null), true);
  assert.equal(testModeFrom("?comprar=1", "1"), true);
  assert.equal(testModeFrom("?modo=otro", "0"), false);
});

test("only a fare payment may promise 'no se cobró'; a purchase can fail after the money moved (Pollar paid, confirm failed)", () => {
  const unknown = new PasajeError("http", "SOMETHING_NEW", "boom", 500);
  for (const e of [unknown, new PasajeError("http", "INTERNAL", "x", 500), new PasajeError("http", "PRIORITY_FEE_CAP", "x", 400), new Error("x")]) {
    assert.doesNotMatch(messageFor(e, "compra"), /no se (te )?cobró/i);
    assert.match(messageFor(e, "compra"), /compra/);
    assert.doesNotMatch(messageFor(e, "carga"), /pago|cobró/i);
  }
  assert.equal(messageFor(unknown), PAY_FAIL);
  assert.equal(messageFor(new PasajeError("http", "NOT_ENOUGH_FARES", "x", 400), "carga"), "No te quedan pasajes suficientes. Compra un plan.");
});
