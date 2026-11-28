// consultar pasajes via the injected getPass, secret refusal, never asking for keys, KB answers, optional LLM.
import { test } from "node:test";
import assert from "node:assert/strict";
import { answer, REPLIES, INTENTS } from "../src/bot.mjs";
import { llmConfig, createLlmClassifier } from "../src/llm.mjs";
import { loadKb } from "../src/kb.mjs";

const OWNER = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";

test("consultar pasajes calls the injected getPass with the owner and reads N and K", async () => {
  const seen = [];
  const getPass = async (o) => { seen.push(o); return { fares: "24", offline: 3, exists: true }; };
  const r = await answer("¿cuántos pasajes me quedan?", { owner: OWNER, getPass });
  assert.deepEqual(seen, [OWNER]);
  assert.equal(r.intent, "consultar_pasajes");
  assert.equal(r.handoff, false);
  assert.match(r.reply, /^Te quedan 24 pasajes · pagos sin internet: 3/);
});

test("consultar pasajes: singular, zero (suggests a plan), unknown K, API shape from GET /pass/:owner", async () => {
  assert.match((await answer("saldo", { owner: OWNER, getPass: async () => ({ fares: "1", offline: 2 }) })).reply, /Te quedan 1 pasaje · /);
  const zero = await answer("me quedan?", { owner: OWNER, getPass: async () => ({ owner: OWNER, exists: false, fares: "0", mensaje: "te quedan 0 pasajes" }) });
  assert.match(zero.reply, /Te quedan 0 pasajes · pagos sin internet: sin dato/);
  assert.match(zero.reply, /Comprar plan/);
  const noOff = await answer("saldo", { owner: OWNER, getPass: async () => ({ fares: "25", offline_slots: 0 }) });
  assert.match(noOff.reply, /pagos sin internet: 0\. .*Preparar pago sin internet/);
});

test("consultar pasajes without owner asks for the PUBLIC address (never a key) and does not call getPass", async () => {
  let called = false;
  const r = await answer("cuantos pasajes me quedan", { getPass: async () => { called = true; return { fares: 1 }; } });
  assert.equal(called, false);
  assert.match(r.reply, /dirección PÚBLICA/);
  assert.match(r.reply, /nunca la clave/);
});

test("a pasted public address reads that pass", async () => {
  const seen = [];
  const r = await answer(OWNER, { getPass: async (o) => { seen.push(o); return { fares: 7, offline: 1 }; } });
  assert.equal(r.intent, "consultar_pasajes");
  assert.deepEqual(seen, [OWNER]);
  assert.match(r.reply, /Te quedan 7 pasajes · pagos sin internet: 1/);
});

test("getPass failing gives an honest reply, never a made-up number", async () => {
  const r = await answer("cuantos pasajes me quedan", { owner: OWNER, getPass: async () => { throw new Error("rpc down"); } });
  assert.equal(r.intent, "consultar_pasajes");
  assert.doesNotMatch(r.reply, /\d+ pasajes/);
  assert.match(r.reply, /No pude leer tus pasajes/);
  const bad = await answer("saldo", { owner: OWNER, getPass: async () => ({ nada: true }) });
  assert.match(bad.reply, /No pude leer tus pasajes/);
});

const SEED = "abandon ability able about above absent absorb abstract absurd abuse access accident";
const HEX = "a".repeat(32) + "0123456789abcdef0123456789abcdef";
const ALPH = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const B58_88 = Array.from({ length: 88 }, (_, i) => ALPH[(i * 13 + 5) % 58]).join("");
const KEYPAIR = `[${Array.from({ length: 64 }, (_, i) => (i * 7) % 256).join(",")}]`;

for (const [name, secret] of [["seed phrase", SEED], ["64-hex key", HEX], ["0x EVM key", `0x${HEX}`], ["88-char base58", B58_88], ["keypair json", KEYPAIR],
  ["cue", "mi frase semilla es perro gato casa"], ["pin", "mi pin es 4821"]]) {
  test(`refuses and warns on a ${name}, never echoes it, never hands it off`, async () => {
    const calls = [];
    const r = await answer(`hola, ${secret}`, { owner: OWNER, getPass: async () => ({ fares: 1 }), handoff: async (s) => calls.push(s) });
    assert.equal(r.intent, "secreto");
    assert.equal(r.handoff, false);
    assert.match(r.reply, /No me mandes eso/);
    assert.ok(!r.reply.includes(secret), "reply must not echo the secret");
    assert.equal(calls.length, 0);
  });
}

test("a normal 24-word Spanish question is not mistaken for a seed phrase", async () => {
  const r = await answer("hola buenas tardes quisiera saber como hago para pagar el pasaje de la camioneta cuando no tengo datos en el telefono por favor", {});
  assert.notEqual(r.intent, "secreto");
});

test("no fixed reply ever asks for a key, seed phrase or PIN", () => {
  const ASK = /(env[ií]a|manda|mandame|dame|escribe|p[eé]game|comparte|dime)\w*\s+(tu|la|el)\s+(clave|frase|semilla|pin|contrase)/i;
  for (const [k, v] of Object.entries(REPLIES)) assert.doesNotMatch(v, ASK, k);
  for (const i of INTENTS) if (!["consultar_pasajes", "faq"].includes(i)) assert.ok(REPLIES[i], `missing reply for ${i}`);
});

test("no reply claims to move money", async () => {
  for (const q of ["paga mi pasaje", "transfiereme 5 usdc", "comprame un plan"]) {
    const r = await answer(q, {});
    assert.doesNotMatch(r.reply, /(ya pagu[eé]|transfer[ií]|listo,? pagado|te envi[eé])/i, q);
  }
});

test("KB answers '¿cómo…?' questions the rules do not cover, with the doc text", async () => {
  const kb = loadKb();
  for (const [q, id] of [["¿necesito SOL?", "pasajes#7"], ["¿es dinero real?", "pasajes#10"], ["¿necesito registrarme?", "pasajes#3"], ["¿como retiro lo que cobre?", "chofer#5"]]) {
    const r = await answer(q, { kb });
    assert.equal(r.intent, "faq", q);
    assert.equal(r.kb_id, id, q);
    assert.equal(r.handoff, false);
  }
});

test("optional LLM only picks an intent; the reply stays the fixed text", async () => {
  const classify = async (text, intents) => { assert.ok(intents.includes("comprar_plan")); assert.ok(!intents.includes("secreto")); return "comprar_plan"; };
  const r = await answer("asdf qwer", { classify });
  assert.equal(r.intent, "comprar_plan");
  assert.equal(r.reply, REPLIES.comprar_plan);
  const bad = await answer("asdf qwer", { classify: async () => "inventado", handoff: async () => {} });
  assert.equal(bad.intent, "desconocido");
  const down = await answer("asdf qwer", { classify: async () => { throw new Error("down"); } });
  assert.equal(down.handoff, true);
});

test("LLM is off by default and refuses the restaurant DeepSeek key", async () => {
  assert.equal(llmConfig({}), null);
  assert.throws(() => llmConfig({ LLM_BASE_URL: "http://x", LLM_MODEL: "m", LLM_API_KEY_FILE: "/home/u/.config/deepseek/key" }), /prohibido/);
  // the LLM never sees PII: the classifier sends the redacted text
  let sent = null;
  const fakeFetch = async (_u, init) => { sent = JSON.parse(init.body); return { ok: true, json: async () => ({ choices: [{ message: { content: "{\"intent\":\"humano\"}" } }] }) }; };
  const cls = createLlmClassifier({ baseUrl: "http://x", model: "m", apiKey: null }, fakeFetch);
  assert.equal(await cls("mi numero es 0414-1234567", ["humano"]), "humano");
  assert.ok(!JSON.stringify(sent).includes("1234567"));
});
