// Pasaje support & guide bot. answer(text, ctx) -> { reply, intent, handoff }.
// Rules first (fixed replies, restaurante/bot pattern), KB retrieval for "¿cómo…?" questions, optional LLM classifier,
// and a hand-off to a human for anything unknown, angry or complex. It NEVER moves money and NEVER asks for keys,
// seed phrases or PINs. The only thing it can trigger is the TEST kit on a test network (faucet, once per wallet).
//
// ctx = {
//   owner?:    rider's wallet address (base58 or 0x…), from the page that embeds the widget
//   getPass?:  async (owner) => { fares, offline? }   (prod: GET {PASAJE_API}/pass/:owner)
//   handoff?:  async (summary) => void                 (summary is redacted: no PII, no secrets)
//   kb?:       createKb(...) instance (default: soporte/kb/*.md)
//   classify?: async (text, intents) => intent|null    (optional LLM; default off)
//   claim?:    async (owner) => { ok, message, error }  (test kit; prod: POST {PASAJE_FAUCET}/claim; test networks only)
// }

import { normalize, words } from "./normalize.mjs";
import { detectSecret, redact, shortOwner } from "./redact.mjs";
import { loadKb } from "./kb.mjs";

export const HANDOFF_TEXT = "Te paso con una persona del equipo";

export const INTENTS = [
  "saludo", "ayuda", "consultar_pasajes", "comprar_plan", "pagar_qr", "pagar_sin_camara", "preparar_offline", "pagar_offline",
  "chofer_registrar", "chofer_avisos", "chofer_cobrar", "problema_aviso", "problema_saldo", "problema_telefono",
  "problema_offline", "problema_complejo", "seguridad", "secreto", "humano", "molesto", "despedida", "fuera_de_tema",
  "reclamar_kit", "faq", "desconocido",
];

// test kit (devnet): needs kit/test/free wording — "reclamar un cobro" is a COMPLAINT, not a kit claim
const KIT = /\b(kit|faucet|grifo)\b|\b(usdc|sol|saldo|tokens?|fondos)( de)? (gratis|prueba)\b|\breclam\w* (mi |el |un |los |unos )?(kit|usdc|sol|regalo|prueba)\b/;

// ---------- patterns (on the normalised text: folded, no accents, " w1 w2 … ") ----------
const GREET = /^ (hola|holi|buenas|buenos dias|buen dia|buenas tardes|buenas noches|epa|epale|hey|saludos|que tal|que mas|q tal)\b/;
const GREET_WORDS = new Set("hola holi buenas buenos buen dia dias tardes noches epa epale hey saludos que tal mas pana chamo amigo amiga mano como estas esta usted bien".split(" "));
const BYE_WORDS = new Set("chao chau adios bye hasta luego manana nos vemos gracias muchas mil listo ok okey okay dale perfecto chevere genial excelente pana chamo bueno vale fino de una nada mas eso era todo por ahora".split(" "));
const BYE_CORE = /\b(chao|chau|adios|bye|hasta luego|hasta manana|nos vemos|gracias|listo|perfecto|chevere|fino|dale)\b/;
const HELP = /\b(ayuda|ayudame|ayudar|menu|opciones|que puedes hacer|que haces|como funciona|como se usa|como uso|para que sirve|que es pasaje)\b/;

const HUMAN = /\b(hablar con (una persona|alguien|un humano|un agente|un asesor|el encargado|soporte)|una persona real|persona|humano|agente humano|asesor|operador|encargado|atencion al cliente|representante)\b/;
const ANGRY = /\b(estafa\w*|ladron\w*|basura|porqueria|mierda|cono|verga|carajo|maldit\w*|inutil\w*|sinverguenza\w*|no sirve para nada|que vaina tan mala|denunci\w*|demand\w*|harto|harta|arrech\w*)\b/;
const COMPLEX = /\b(no reconozco|cobro (indebido|raro|extra\w*)|reclam\w* (un |el |este |ese )?(cobro|pago|cargo|descuento)|dos veces|2 veces|doble cobro|cobro doble|cobrado doble|reembols\w*|devolu\w*|devuelv\w*|de mas|me descontaron (dos|2|mas)|no me (llego|devolvieron) (la plata|el dinero|el usdc|mi plata)|pague (y|pero) no (me )?(dieron|cargaron|llegaron|aparecen)|no aparecen? (mis |los )?pasajes)\b/;

const SECURITY = /\b(pin|semilla|seed|clave privada|llave privada|private key|frase (secreta|de recuperacion|semilla)|contrasena|palabras secretas|12 palabras|24 palabras)\b/;

const NOTIFY_NOUN = /\b(aviso|avisos|notificacion\w*|alerta\w*|recibido|confirmacion|mensaje)\b/;
const NOT_ARRIVED = /\b(no (me |le |nos )?(llego|llega|llegan|sale|salio|aparece|aparecio|suena|sono|recib\w*|veo|vio|ve)|nunca (llego|salio))\b/;
const PHONE_LOST = /\b(perdi|perdido|se me perdio|robaron|robo|se me dano|dano|danado|rompio|roto|se me cayo|cambie|cambiar|nuevo|otro)\b.*\b(telefono|dispositivo|equipo)\b|\b(telefono|dispositivo) (nuevo|perdido|robado|danado|roto)\b/;
const OFFLINE_EMPTY = /\b(se (me )?acabaron|no (me )?quedan?|no tengo|sin|agote|gaste) (mas |los |mis )?(pagos|espacios|slots)( sin internet| offline)?\b|\b(pagos|espacios) (sin internet|offline) (se acabaron|en cero|0|agotados)\b/;
const NO_BALANCE = /\b(no tengo|no me quedan?|se me acabaron|se acabaron|me quede sin|no hay|sin|me falta) (mas )?(los |las |el |la |mis |mi )?(saldo|pasajes?|plata|credito|real|reales)\b/;

const DRIVER = /\b(chofer|mi unidad|soy (el |la )?chofer|manejo|cooperativa|mi ruta|mi linea|administrador)\b/;
const REGISTER = /\b(registr\w*|inscrib\w*|afili\w*|dar de alta|agregar|anotar|crear|meter|sumar)\b/;
const ENABLE = /\b(activ\w*|prend\w*|encend\w*|recibir|recibo|configur\w*|poner|pongo|habilit\w*|llegue|lleguen|me lleguen)\b/;
const COLLECT = /\b(cobr\w*|escane\w* (el |su |un )?(qr )?(firmado|del pasajero|de un pasajero)|leer (el |su )?qr (firmado|del pasajero))\b/;

const OFF = /\b(sin (internet|datos|senal|conexion|data|megas|cobertura)|offline|fuera de linea|no (tengo|hay|agarra) (internet|datos|senal|megas|conexion|cobertura)|se me acabaron los datos|mensaje de texto|por mensaje|un mensaje|mensaje|psj|qr firmado)\b/;
const PREPARE = /\b(prepar\w*|antes de (salir|viajar|montarme|subirme|irme)|activ\w*|renov\w*|refresc\w*|configur\w*|habilit\w*|dejar listo|dejo listo)\b/;

const PRICE_Q = /\b(cuesta|cuestan|vale|valen|precio|gasta|cobra|cobran|sale)\b/;
const CONSULT = /\b(cuant[oa]s? (pasajes?|viajes?|pagos)|cuant[oa]s? (me |le |nos )?quedan?|(me|le|nos) quedan?|quedan pasajes|mi saldo|ver (el )?saldo|saldo|consultar|consulta|ver mis pasajes|revisar mis pasajes)\b/;

const BUY = /\b(compr\w*|recarg\w*|plan|planes|paquete|adquirir|conseguir (mas )?pasajes|mas pasajes|usdc|coco|precio|cuanto (cuesta|vale|sale)|pago telefono)\b/;

const NOCAM = /\b(sin camara|no tengo camara|(no (me )?(sirve|funciona|abre|lee|escanea|agarra|enfoca|carga|detecta)|falla) (la |el )?(camara|qr|codigo)|(la )?camara (no|danada|rota|mala|falla)|no (puedo|logro|pude) escanear|no (me )?escanea|no (me )?lee|por (el )?numero|por (el )?nombre|escribir (el nombre de )?(la )?unidad|buscar (la )?unidad|elegir (la )?unidad|seleccionar (la )?unidad)\b/;
const PAY = /\b(pag\w*|escane\w*|qr|codigo|montarme|subirme|me subo|me monto)\b/;

const OFFTOPIC = /\b(partido|beisbol|futbol|magallanes|leones|clima|lluvia|llover|chiste|tarea|novia|novio|receta|pelicula|serie|musica|cancion|horoscopo|politica|elecciones|loteria|quien gano|cuantos anos tienes|eres (un )?robot|te quiero|cocinar|arepa|empanada)\b/;

const QUESTIONISH = /[?¿]|^\s*(como|que|por que|porque|cuando|donde|cual|puedo|se puede|necesito|hay|sirve|tengo que|debo)\b/i;

const OWNER_RE = /(?<![1-9A-HJ-NP-Za-km-z])[1-9A-HJ-NP-Za-km-z]{32,44}(?![1-9A-HJ-NP-Za-km-z])|\b0x[0-9a-fA-F]{40}\b/;

// ---------- fixed replies ----------
const R = {
  reclamar_kit: "Conecta tu billetera en Pasaje y toca «🎁 Reclama tu kit de prueba», o pégame aquí la dirección PÚBLICA de tu billetera Solana (nunca la clave ni la frase secreta) y te lo envío. Es red de prueba: no tiene valor real.",
  saludo: "¡Epa, hola! 👋 Soy el asistente de Pasaje. Te ayudo a pagar tu pasaje, ver cuántos te quedan, comprar un plan o pagar sin internet. ¿Qué necesitas?",
  ayuda: "Te puedo ayudar con:\n• Pagar pasaje (con el QR o eligiendo la unidad)\n• Consultar pasajes (cuántos te quedan)\n• Preparar pago sin internet\n• Pagar sin internet (SMS o QR firmado)\n• Comprar plan (5 USDC = 25 pasajes)\n• Kit de prueba gratis (devnet): escribe «quiero mi kit de prueba»\nY si eres chofer: registrar tu unidad, activar avisos y cobrar pagos sin internet. ¿Qué quieres hacer?",
  comprar_plan: "Toca «Comprar plan»: 5 USDC = 25 pasajes. El precio de cada pasaje queda fijo cuando compras. Si abriste Pasaje dentro de Coco Wallet, pagas con tu USDC de Coco. No necesitas SOL: la comisión la paga Pasaje. (Es una demo en devnet: no es dinero real.)",
  pagar_qr: "Toca «Pagar pasaje» y escanea el QR de la unidad. Confirmas con un toque y listo: se descuenta 1 pasaje, te digo cuántos te quedan y al chofer le aparece «Pasaje recibido». No necesitas SOL.",
  pagar_sin_camara: "Tranquilo, sin cámara también se puede: en «Pagar pasaje», si la cámara no abre o no lee el QR, elige la unidad por su número o su nombre (por ejemplo «Unidad 14») en la lista o el buscador, y confirmas igual.",
  preparar_offline: "Antes de salir, con internet, toca «Preparar pago sin internet». La app deja listos unos pagos sin internet en tu teléfono (cada uno sirve una sola vez). Hazlo en el navegador del teléfono: dentro de Coco Wallet no funciona sin datos.",
  pagar_offline: "Sin internet: toca «Pagar sin internet» y escanea el QR de la unidad (no necesita datos). Tu teléfono firma el pago y lo entregas de una de dos formas:\n1. Un solo SMS «PSJ <unidad> <k> <firma>»: la app lo arma y abre tus mensajes, tú solo le das enviar. Se cobra de tu saldo del teléfono.\n2. Un QR firmado que el chofer escanea con su teléfono: no gasta saldo.\nAntes tienes que haber tocado «Preparar pago sin internet».",
  chofer_registrar: "Para registrar tu unidad: en la página del chofer pones el nombre (por ejemplo «Unidad 14») y la ruta (por ejemplo «Petare–Chacao»). La cooperativa o el administrador tiene que aprobarla. Cuando la aprueben, te aparece el QR de tu unidad para imprimirlo y pegarlo en la camioneta.",
  chofer_avisos: "Para recibir los avisos: abre la página del chofer de tu unidad y déjala abierta con internet. Cada pasaje pagado te aparece al momento como una tarjeta verde «Pasaje recibido · Unidad 14 · hace 2 s». Si el navegador pregunta por notificaciones, dale «Permitir».",
  chofer_cobrar: "Para cobrar, el pasajero escanea el QR de tu unidad y te llega la tarjeta verde «Pasaje recibido» al instante. Si el pasajero no tiene internet, paga por SMS y a ti te llega la misma tarjeta: no tienes que hacer nada. Nadie puede inventar ese pago: Solana verifica la firma del pasajero.",
  problema_aviso: "Vamos a revisarlo: 1) la página del chofer tiene que estar abierta y con internet, ahí llegan los avisos en vivo. 2) Si el pago fue sin internet, el aviso llega cuando el SMS o el QR firmado llega al sistema. Si pasó un buen rato y nada, escribe «persona» y te atiende alguien del equipo.",
  problema_saldo: "Si se te acabaron los pasajes, toca «Comprar plan» (5 USDC = 25 pasajes). Si lo que no tienes es saldo del teléfono, igual puedes pagar sin internet mostrándole al chofer el QR firmado: eso no gasta saldo.",
  problema_telefono: "Lo siento, pana 😕 Tus pasajes están en la cadena de Solana, a nombre de tu billetera, no dentro del teléfono. En el teléfono nuevo recupera tu billetera con su respaldo (eso lo haces tú; a nosotros nunca nos des tu frase secreta), abre Pasaje y toca otra vez «Preparar pago sin internet». Como en el teléfono perdido pudo quedar algún pago sin internet preparado, te paso con una persona del equipo para bloquear ese dispositivo.",
  problema_offline: "Cada pago sin internet usa un espacio preparado y sirve una sola vez. Conéctate a internet un momento y toca «Preparar pago sin internet» para renovarlos.",
  problema_complejo: "Eso lo tiene que revisar alguien del equipo. Te paso con una persona del equipo y te escribe por aquí. 🙏",
  seguridad: "⚠️ Ojo: Pasaje NUNCA te va a pedir tu frase secreta (las 12 o 24 palabras), tu clave privada ni tu PIN: ni por este chat, ni por SMS, ni por teléfono. Si alguien te los pide, es una estafa. Este chat tampoco mueve dinero.",
  secreto: "⚠️ No me mandes eso: parece una frase secreta, una clave privada o un PIN, y nadie debe verlo, ni nosotros. No lo guardé. Si ya lo compartiste con alguien, mueve tus fondos a una billetera nueva cuanto antes. (Si era la firma de un pago, no hace falta: dime la unidad y la hora.)",
  humano: `Va. ${HANDOFF_TEXT} y te escribe por aquí en un momento. 🙋`,
  molesto: `Disculpa la molestia 🙏 ${HANDOFF_TEXT} para resolverlo contigo.`,
  despedida: "¡A la orden! Buen viaje 🚌",
  fuera_de_tema: "Jaja, de eso no sé mucho 😅 Yo solo te ayudo con Pasaje: pagar, consultar o comprar pasajes, y pagar sin internet.",
  desconocido: `No estoy seguro de haberte entendido. ${HANDOFF_TEXT} para que te ayude mejor. 🙋`,
};
export const REPLIES = R;

const pasajesWord = (n) => (n === 1 ? "pasaje" : "pasajes");
const firstNumber = (...vals) => {
  for (const v of vals) {
    if (v === undefined || v === null || v === "") continue;
    const n = Number(v);
    if (Number.isFinite(n) && n >= 0) return Math.floor(n);
  }
  return null;
};

async function claimReply(owner, ctx) {
  if (!owner) return R.reclamar_kit;
  if (typeof ctx.claim !== "function") return "Ahorita no puedo enviar el kit de prueba desde aquí. Tócalo en la página: «🎁 Reclama tu kit de prueba».";
  let r;
  try { r = await ctx.claim(owner); } catch {
    return "No pude enviar el kit de prueba ahorita (sin conexión con el servicio). Intenta en un momento o tócalo en la página.";
  }
  if (r?.ok) return r.message || "¡Listo! Ya tienes tu kit de prueba: USDC de prueba para 20 pasajes y un poco de SOL.";
  return r?.message || "No pude enviar el kit de prueba ahorita. Intenta en un momento.";
}

async function consultReply(owner, ctx, n) {
  if (!owner) {
    return "Para ver tus pasajes abre Pasaje con tu billetera conectada y toca «Consultar pasajes», o pégame aquí la dirección PÚBLICA de tu billetera (nunca la clave ni la frase secreta).";
  }
  if (typeof ctx.getPass !== "function") return "Ahorita no puedo leer tus pasajes. Míralos en «Consultar pasajes».";
  let p;
  try { p = await ctx.getPass(owner); } catch {
    return "No pude leer tus pasajes ahorita (no hay conexión con la red). Intenta en un momento o míralos en «Consultar pasajes».";
  }
  const fares = firstNumber(p?.fares, p?.pasajes, p?.fares_remaining);
  if (fares === null) return "No pude leer tus pasajes ahorita. Intenta en un momento o míralos en «Consultar pasajes».";
  const off = firstNumber(p?.offline, p?.offline_available, p?.offline_slots);
  let reply = `Te quedan ${fares} ${pasajesWord(fares)} · pagos sin internet: ${off === null ? "sin dato" : off}`;
  if (p?.exists === false || fares === 0) reply += ". Para tener más, toca «Comprar plan» (5 USDC = 25 pasajes).";
  else if (off === 0) reply += ". Antes de salir puedes tocar «Preparar pago sin internet».";
  if (/\b(sin internet|sin datos|mensaje)\b/.test(n)) reply += " Sin datos también puedes mandar SALDO por SMS al número de Pasaje (en la demo el SMS es simulado).";
  return reply;
}

/** Rule classifier: normalised text -> intent | null. Order matters (most specific / safest first). */
export function classify(text) {
  const raw = String(text ?? "");
  const n = normalize(raw);
  const ws = words(raw);
  if (!ws.length) return "saludo";
  if (detectSecret(raw)) return "secreto";
  if (SECURITY.test(n)) return PHONE_LOST.test(n) ? "problema_telefono" : "seguridad";
  if (ANGRY.test(n) || shouting(raw)) return "molesto";
  if (PHONE_LOST.test(n)) return "problema_telefono";
  if (NOTIFY_NOUN.test(n) && NOT_ARRIVED.test(n)) return "problema_aviso";
  if (COMPLEX.test(n)) return "problema_complejo";
  if (HUMAN.test(n)) return "humano";
  if (KIT.test(n)) return "reclamar_kit";
  if (OFFLINE_EMPTY.test(n)) return "problema_offline";
  if (NO_BALANCE.test(n)) return "problema_saldo";
  const driver = DRIVER.test(n);
  if (driver && REGISTER.test(n)) return "chofer_registrar";
  if (REGISTER.test(n) && /\b(unidad|ruta|linea)\b/.test(n)) return "chofer_registrar";
  if (/\b(aviso|avisos|notificacion\w*|alerta\w*)\b/.test(n) && (ENABLE.test(n) || driver)) return "chofer_avisos";
  if (/\b(retir\w*|cash ?out|sacar (la plata|el dinero|lo cobrado))\b/.test(n)) return null; // payouts: KB answer (not in the demo)
  if (COLLECT.test(n) ||(driver && /\b(pasajero|qr firmado)\b/.test(n) && OFF.test(n))) return "chofer_cobrar";
  if (CONSULT.test(n) && !PRICE_Q.test(n) && !/\bprepar/.test(n)) return "consultar_pasajes";
  if (OFF.test(n) || /\bpagos? (sin internet|offline)\b/.test(n)) return PREPARE.test(n) ? "preparar_offline" : "pagar_offline";
  if (NOCAM.test(n)) return "pagar_sin_camara";
  if (BUY.test(n)) return "comprar_plan";
  // "¿necesito SOL / pago comisión?" is a FAQ (kb/probar.md), not "how do I pay"
  if (/\b(sol|comision|comisiones|gas|fee)\b/.test(n) && /\b(necesito|hace falta|tengo que|pago|cobran|cuesta)\b/.test(n) && !BUY.test(n)) return null;
  if (PAY.test(n)) return "pagar_qr";
  if (HELP.test(n)) return "ayuda";
  if (GREET.test(n) && ws.every((w) => GREET_WORDS.has(w))) return "saludo";
  if (ws.length <= 7 && BYE_CORE.test(n) && ws.every((w) => BYE_WORDS.has(w) || GREET_WORDS.has(w))) return "despedida";
  if (OFFTOPIC.test(n)) return "fuera_de_tema";
  if (GREET.test(n) && ws.length <= 4) return "saludo";
  return null;
}

// "NO SIRVE ESTA VAINA!!!" : mostly capitals and at least two "!".
function shouting(raw) {
  const letters = raw.replace(/[^A-Za-zÁÉÍÓÚÑÜáéíóúñü]/g, "");
  if (letters.length < 10) return false;
  const upper = letters.replace(/[^A-ZÁÉÍÓÚÑÜ]/g, "").length;
  return upper / letters.length > 0.8 && /!{2,}|!.*!/.test(raw);
}

const HANDOFF_INTENTS = new Set(["humano", "molesto", "problema_complejo", "problema_telefono", "desconocido"]);
let defaultKb = null;

export async function answer(text, ctx = {}) {
  const raw = String(text ?? "").slice(0, 2000);
  let intent = classify(raw);
  let reply = null;
  let source = intent ? "rules" : null;

  // owner: from the page (ctx.owner) or a PUBLIC address the user pasted (never a secret: those were caught above)
  const pasted = intent === "secreto" ? null : (raw.match(OWNER_RE) || [null])[0];
  const owner = ctx.owner || pasted || null;
  // a bare pasted address after "pégame tu dirección" means: read my fares
  if (!intent && pasted && words(raw.replace(OWNER_RE, " ")).length <= 4) { intent = "consultar_pasajes"; source = "rules"; }

  if (!intent) {
    const kb = ctx.kb ?? (defaultKb ??= loadKb());
    const hit = kb.best(raw);
    if (hit && (QUESTIONISH.test(raw) || hit.coverage >= 0.75)) {
      intent = "faq"; source = "kb";
      reply = `${hit.text.replace(/\n{2,}/g, "\n")}`;
      return finish({ reply, intent, handoff: false, source, kb_id: hit.id }, raw, ctx, owner);
    }
  }
  if (!intent && typeof ctx.classify === "function") {
    try {
      const got = await ctx.classify(raw, INTENTS.filter((i) => !["faq", "secreto"].includes(i)));
      if (got && got !== "desconocido" && (R[got] !== undefined || got === "consultar_pasajes" || got === "reclamar_kit")) { intent = got; source = "llm"; }
    } catch { /* LLM down: fall through to the human */ }
  }
  if (!intent) { intent = "desconocido"; source = "fallback"; }

  if (intent === "consultar_pasajes") reply = await consultReply(owner, ctx, normalize(raw));
  else if (intent === "reclamar_kit") reply = await claimReply(owner, ctx);
  else reply = R[intent];
  // greeting + question in one message: greet back, then answer
  if (intent !== "saludo" && GREET.test(normalize(raw)) && !["molesto", "secreto"].includes(intent)) reply = `¡Hola! ${reply}`;

  return finish({ reply, intent, handoff: HANDOFF_INTENTS.has(intent), source }, raw, ctx, owner);
}

async function finish(out, raw, ctx, owner) {
  if (out.handoff && typeof ctx.handoff === "function") {
    const summary = {
      intent: out.intent,
      text: redact(raw),
      owner: shortOwner(owner),
      session: ctx.session ?? null,
      at: new Date().toISOString(),
    };
    try { await ctx.handoff(summary); } catch { /* the reply still goes out; the server logs the failure */ }
  }
  return out;
}
