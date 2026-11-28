// Spanish normalisation for the support bot (pattern from restaurante/bot/conversation.js `norm` + `wordsOf`):
// lower case, no accents, emoji dropped, Venezuelan chat shortcuts expanded, light typo repair toward a vocabulary.
// Pure, no I/O.

const EMOJI_RE = /[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\u{1F1E6}-\u{1F1FF}‍️]/gu;

export const fold = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// Chat shortcuts and synonyms (whole words, after folding).
const SHORT = new Map(Object.entries({
  q: "que", k: "que", ke: "que", xq: "porque", pq: "porque", porq: "porque", xfa: "por favor", porfa: "por favor", plis: "por favor",
  pa: "para", pal: "para el", toy: "estoy", ta: "esta", tas: "estas", tamos: "estamos", tb: "tambien", tmb: "tambien",
  tlf: "telefono", telf: "telefono", tlfn: "telefono", cel: "telefono", celular: "telefono", fono: "telefono",
  bus: "unidad", buseta: "unidad", camioneta: "unidad", autobus: "unidad", carrito: "unidad", micro: "unidad", camionetica: "unidad",
  conductor: "chofer", choferes: "chofer", busetero: "chofer", chofe: "chofer",
  pasage: "pasaje", pasages: "pasajes", pasajito: "pasaje", pasajitos: "pasajes",
  wifi: "internet",
  mensajito: "mensaje", msj: "mensaje", msg: "mensaje", sms: "mensaje",
  usd: "usdc", usdt: "usdc", dolares: "usdc", dolar: "usdc",
  vos: "tu", sos: "eres", ud: "usted",
}));

// Vocabulary the typo repair snaps to (folded). Only words that carry an intent.
const VOCAB = [
  "pasaje", "pasajes", "pasajero", "pasajera", "pasajeros", "quedan", "queda", "quedo", "cuantos", "cuantas", "cuanto", "saldo", "comprar", "compro", "compra",
  "plan", "planes", "paquete", "recargar", "recarga", "pagar", "pago", "pague", "pagos", "escanear", "escaneo", "camara",
  "codigo", "unidad", "numero", "nombre", "internet", "datos", "senal", "preparar", "prepara", "mensaje", "firma", "firmado",
  "chofer", "registrar", "registro", "inscribir", "avisos", "aviso", "notificacion", "notificaciones", "cobrar", "cobro",
  "llego", "perdi", "perdido", "robaron", "telefono", "hola", "buenas", "gracias", "chao", "adios", "persona",
  "humano", "ayuda", "problema", "funciona", "cooperativa", "billetera", "wallet", "semilla", "clave", "privada",
  "activar", "encender", "prender", "dispositivo", "cambiar", "nuevo", "disponibles", "espacios", "slots",
];
const VOCAB_SET = new Set(VOCAB);
// Real words one edit away from a VOCAB word: never "repaired" ("salgo" is not "saldo", "hombre" is not "nombre").
const KEEP = new Set(["salgo", "salga", "salgas", "hombre", "hombres", "plata", "llave", "llaves", "nueva", "nuevas", "pagan",
  "pagas", "pasan", "pasar", "pasas", "quede", "queden", "cuanta", "camino", "datos", "dato", "chamo", "chama", "llega", "llegan",
  "pague", "aviso", "prima", "primo", "clara", "claro", "ayude", "ayudo", "compre", "compras", "planas", "plano", "cobra", "cobre",
  "numeros", "nombres", "firme", "firmo", "privado", "privados", "salio", "salia", "salir", "cuento", "cuenta", "cuentas",
  "masaje", "puedo", "puede", "aprender", "personal", "dados"]);

// Optimal string alignment distance (Damerau-Levenshtein with adjacent transpositions), capped.
export function editDistance(a, b, max = 2) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let rowMin = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      rowMin = Math.min(rowMin, d[i][j]);
    }
    if (rowMin > max) return max + 1;
  }
  return d[a.length][b.length];
}

function repair(w) {
  if (w.length < 5 || VOCAB_SET.has(w) || KEEP.has(w) || /\d/.test(w)) return w;
  const max = w.length >= 8 ? 2 : 1;
  let best = null, bestD = max + 1;
  for (const v of VOCAB) {
    const dist = editDistance(w, v, max);
    if (dist < bestD) { best = v; bestD = dist; }
  }
  return best && bestD <= max ? best : w;
}

/** Folded words (emoji/punctuation removed, shortcuts expanded, typos snapped). */
export function words(text) {
  const base = fold(String(text ?? "").replace(EMOJI_RE, " "))
    .replace(/(.)\1{2,}/g, "$1$1") // "holaaaa" -> "holaa"
    .replace(/[^a-z0-9ñ\s]/g, " ");
  const out = [];
  for (const raw of base.split(/\s+/).filter(Boolean)) {
    const w = raw.length >= 5 ? raw.replace(/(.)\1+$/, "$1") : raw; // "holaa" -> "hola", "pasajess" -> "pasajes" ("lee" stays)
    const exp = SHORT.get(w) ?? SHORT.get(raw);
    if (exp) out.push(...exp.split(" "));
    else out.push(repair(w));
  }
  return out;
}

/** One normalised line: " w1 w2 … " (padded so regexes can use spaces as word edges). */
export const normalize = (text) => ` ${words(text).join(" ")} `;
