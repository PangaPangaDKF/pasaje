// >= 40 Spanish questions (typos, no accents, voseo/tú, "pana") mapped to the right intent by the RULES (no LLM).
import { test } from "node:test";
import assert from "node:assert/strict";
import { answer, classify } from "../src/bot.mjs";

const CASES = [
  // saludo / ayuda / despedida
  ["hola", "saludo"],
  ["Buenas tardes", "saludo"],
  ["epa pana", "saludo"],
  ["holaaaa 👋", "saludo"],
  ["¿qué puedes hacer?", "ayuda"],
  ["ayuda", "ayuda"],
  ["gracias pana", "despedida"],
  ["chao, nos vemos", "despedida"],
  ["listo muchas gracias", "despedida"],
  // consultar pasajes
  ["¿cuántos pasajes me quedan?", "consultar_pasajes"],
  ["cuantos pasajes me quedan", "consultar_pasajes"],
  ["saldo", "consultar_pasajes"],
  ["me quedan?", "consultar_pasajes"],
  ["cuantos pasjes me qedan", "consultar_pasajes"],
  ["epa pana cuanto me queda", "consultar_pasajes"],
  ["podés decirme cuántos pasajes tengo?", "consultar_pasajes"],
  ["cual es mi saldo", "consultar_pasajes"],
  ["me quedan pagos sin internet?", "consultar_pasajes"],
  // comprar plan
  ["quiero comprar un plan", "comprar_plan"],
  ["como recargo pasajes", "comprar_plan"],
  ["se puede pagar con coco?", "comprar_plan"],
  ["cuanto cuesta el plan", "comprar_plan"],
  ["kiero conprar mas pasajes", "comprar_plan"],
  // pagar con QR / sin cámara
  ["como pago con el qr", "pagar_qr"],
  ["como pago el pasaje", "pagar_qr"],
  ["quiero pagar", "pagar_qr"],
  ["mi camara no sirve", "pagar_sin_camara"],
  ["no me lee el qr", "pagar_sin_camara"],
  ["no tengo camara como pago", "pagar_sin_camara"],
  ["puedo pagar por el numero de la unidad?", "pagar_sin_camara"],
  // offline
  ["como preparo el pago sin internet", "preparar_offline"],
  ["que hago antes de salir para pagar sin datos", "preparar_offline"],
  ["como activo los pagos offline", "preparar_offline"],
  ["como pago sin internet", "pagar_offline"],
  ["no tengo datos, como pago?", "pagar_offline"],
  ["puedo pagar por mensaje de texto?", "pagar_offline"],
  ["cuanto cuesta el sms", "pagar_offline"],
  // chofer
  ["soy chofer, como registro mi unidad", "chofer_registrar"],
  ["como inscribo mi unidad en la cooperativa", "chofer_registrar"],
  ["como activo los avisos", "chofer_avisos"],
  ["soy chofer y quiero recibir notificaciones", "chofer_avisos"],
  ["como cobro un pago sin internet", "chofer_cobrar"],
  ["el pasajero no tiene internet, como le cobro?", "chofer_cobrar"],
  // problemas
  ["no le llego el aviso al chofer", "problema_aviso"],
  ["pague y no me salio la notificacion", "problema_aviso"],
  ["no tengo saldo", "problema_saldo"],
  ["me quede sin pasajes", "problema_saldo"],
  ["se me acabaron los pasajes", "problema_saldo"],
  ["perdi el celular", "problema_telefono"],
  ["me robaron el telefono", "problema_telefono"],
  ["tengo un telefono nuevo", "problema_telefono"],
  ["se me acabaron los pagos sin internet", "problema_offline"],
  ["me cobraron dos veces", "problema_complejo"],
  ["quiero un reembolso", "problema_complejo"],
  // humano / molesto / seguridad / fuera de tema
  ["quiero hablar con una persona", "humano"],
  ["pasame con un humano", "humano"],
  ["ESTO NO SIRVE PARA NADA!!!", "molesto"],
  ["son unos ladrones", "molesto"],
  ["me piden mi pin por whatsapp, es normal?", "seguridad"],
  ["necesitan mi frase semilla?", "seguridad"],
  ["viste el partido de magallanes?", "fuera_de_tema"],
  ["cuentame un chiste", "fuera_de_tema"],
];

test(`rules map ${CASES.length} Spanish questions to the right intent`, () => {
  assert.ok(CASES.length >= 40);
  const wrong = CASES.map(([q, want]) => [q, want, classify(q)]).filter(([, want, got]) => want !== got);
  assert.deepEqual(wrong, [], `wrong: ${wrong.map(([q, w, g]) => `"${q}" want ${w} got ${g}`).join("; ")}`);
});

test("unknown text hands off to a human with the fixed sentence", async () => {
  const calls = [];
  for (const q of ["asdf qwer", "zxcv", "el gato de mi vecina se llama pepe y tiene ojos verdes"]) {
    const r = await answer(q, { handoff: async (s) => calls.push(s) });
    assert.equal(r.intent, "desconocido", q);
    assert.equal(r.handoff, true);
    assert.match(r.reply, /Te paso con una persona del equipo/);
  }
  assert.equal(calls.length, 3);
});

test("angry, complex, explicit-human and lost-phone messages hand off", async () => {
  for (const q of ["son unos ladrones", "me cobraron dos veces", "quiero hablar con una persona", "perdi el celular"]) {
    const calls = [];
    const r = await answer(q, { handoff: async (s) => calls.push(s) });
    assert.equal(r.handoff, true, q);
    assert.match(r.reply, /Te paso con una persona del equipo|te paso con una persona del equipo/i, q);
    assert.equal(calls.length, 1, q);
  }
});

test("known intents do not hand off and never call the hook", async () => {
  for (const q of ["hola", "como pago sin internet", "quiero comprar un plan", "soy chofer, como registro mi unidad"]) {
    let called = false;
    const r = await answer(q, { handoff: async () => { called = true; } });
    assert.equal(r.handoff, false, q);
    assert.equal(called, false, q);
  }
});

test("greeting + question in one message answers the question", async () => {
  const r = await answer("hola, como pago sin internet?", {});
  assert.equal(r.intent, "pagar_offline");
  assert.match(r.reply, /^¡Hola!/);
  assert.match(r.reply, /PSJ <unidad> <k> <firma>/);
});

test("replies carry the facts from the docs (plan, SMS format, approval)", async () => {
  assert.match((await answer("quiero comprar un plan")).reply, /5 USDC = 25 pasajes/);
  assert.match((await answer("quiero comprar un plan")).reply, /devnet/);
  assert.match((await answer("como pago sin internet")).reply, /un solo SMS/i);
  assert.match((await answer("como pago sin internet")).reply, /QR firmado/);
  assert.match((await answer("soy chofer, como registro mi unidad")).reply, /cooperativa o el administrador/);
  assert.match((await answer("mi camara no sirve")).reply, /número o su nombre/);
});
