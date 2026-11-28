// Test kit through the support bot (owner 2026-11-28: "agrégalo al bot de ayuda").
import test from "node:test";
import assert from "node:assert/strict";
import { answer, classify } from "../src/bot.mjs";

const OWNER = "5BKT8PCdkNooyCnaZCpjfDGKDLwCj4GsJPoKEciJhvqs";

test("classify: test-kit requests -> reclamar_kit; a complaint 'reclamar un cobro' is NOT a kit claim", () => {
  for (const t of ["quiero reclamar mi kit de prueba", "dame usdc de prueba", "kit de prueba", "como uso el faucet", "quiero sol gratis", "reclamar usdc"]) {
    assert.equal(classify(t), "reclamar_kit", t);
  }
  assert.equal(classify("quiero reclamar un cobro que no reconozco"), "problema_complejo", "a complaint goes to a human");
  assert.equal(classify("me hicieron un cobro indebido"), "problema_complejo");
});

test("answer: with owner + ctx.claim -> calls the faucet once and relays its message", async () => {
  const calls = [];
  const r = await answer("quiero mi kit de prueba", { owner: OWNER, claim: async (o) => { calls.push(o); return { ok: true, message: "¡Listo! Recibiste 4,00 USDC de prueba (alcanzan para 20 pasajes) y 0.01 SOL para comisiones." }; } });
  assert.equal(r.intent, "reclamar_kit");
  assert.deepEqual(calls, [OWNER]);
  assert.match(r.reply, /20 pasajes/);
  assert.equal(r.handoff, false);
});

test("answer: already claimed / faucet down / no owner -> honest Spanish replies, never a fake success", async () => {
  const dup = await answer("dame usdc de prueba", { owner: OWNER, claim: async () => ({ ok: false, error: "ALREADY_CLAIMED", message: "Esta billetera ya reclamó su kit de prueba." }) });
  assert.match(dup.reply, /ya reclamó/);
  const down = await answer("dame usdc de prueba", { owner: OWNER, claim: async () => { throw new Error("ECONNREFUSED"); } });
  assert.match(down.reply, /no pude/i);
  assert.doesNotMatch(down.reply, /Listo/);
  const anon = await answer("dame usdc de prueba", {});
  assert.match(anon.reply, /dirección PÚBLICA|Reclama tu kit/);
});

test("kb probar: SOL/fee question goes to the FAQ; driver collect reply has no hidden scan button", async () => {
  const sol = await answer("¿necesito SOL para pagar?", {});
  assert.equal(sol.intent, "faq");
  assert.match(sol.reply, /relayer|comisión/);
  const ch = await answer("¿como cobro un pago sin internet?", {});
  assert.doesNotMatch(ch.reply, /Escanear pago sin internet/);
  const t = await answer("¿cómo pruebo pasaje?", {});
  assert.match(t.reply, /\/jueces/);
});
