// Spanish SMS command parser. Deterministic grammar (not keyword guessing): normalise -> command word -> fields.
//   PASAJE <unidad> <codigo> [n]      n = 1..3 fares (also "x2", "2 pasajes")
//   SALDO <pin> <codigo>              remaining fares (PIN + code: see README "why the PIN is not in PASAJE")
//   ACTIVAR <codigo>                  first SMS after enrollment: proves the phone holds SIM + code generator
//   CAMBIAR PIN <viejo> <nuevo> <codigo>
//   AYUDA
// Result: { cmd, ...fields } or { cmd: 'ERROR', error: CODE }.
export const MAX_FARES_PER_SMS = 3;

const CMD = new Map([
  ['PASAJE', 'PASAJE'], ['PASAJES', 'PASAJE'], ['PASAGE', 'PASAJE'], ['PSJ', 'PASAJE'], ['PAGAR', 'PASAJE'], ['PAGA', 'PASAJE'], ['PAGO', 'PASAJE'],
  ['SALDO', 'SALDO'], ['QUEDAN', 'SALDO'], ['CUANTOS', 'SALDO'],
  ['ACTIVAR', 'ACTIVAR'], ['ACTIVA', 'ACTIVAR'],
  ['CAMBIAR', 'CAMBIAR'], ['CAMBIO', 'CAMBIAR'],
  ['AYUDA', 'AYUDA'], ['HELP', 'AYUDA'], ['INFO', 'AYUDA'], ['MENU', 'AYUDA'], ['?', 'AYUDA'],
]);
const UNIT_WORDS = new Set(['UNIDAD', 'UNID', 'UND', 'UNI', 'U', 'BUS', 'CARRITO', 'CAMIONETA', 'RUTA', 'NRO', 'NUM', 'NUMERO', 'NO', 'N', 'LA', 'EL', 'A', 'AL', 'DE', 'EN', 'PARA']);
const FARE_WORDS = new Set(['PASAJE', 'PASAJES', 'BOLETO', 'BOLETOS', 'X', 'POR']);
const FILLER = new Set(['MI', 'ME', 'QUEDAN', 'TENGO', 'CODIGO', 'COD', 'CLAVE', 'POR', 'FAVOR', 'PORFA', 'PF', 'GRACIAS', 'PIN']);

export function normalize(text) {
  return String(text || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')           // accents
    .toUpperCase()
    .replace(/N[º°]/g, 'N ').replace(/[º°#]/g, ' ')
    .replace(/(\d)[-.](?=\d)/g, '$1')                            // 482-913, 482.913
    .replace(/[^A-Z0-9?]+/g, ' ')                                // punctuation, emoji, newlines
    .replace(/\b(UNIDAD|U|X)(\d)/g, '$1 $2')                     // U14, UNIDAD14, X2
    .replace(/\s+/g, ' ').trim();
}

// merge "482 913" into one 6-digit code when no 6-digit token exists
function mergeSplitCode(tokens) {
  if (tokens.some((t) => /^\d{6}$/.test(t))) return tokens;
  for (let i = tokens.length - 2; i >= 0; i--) {
    if (/^\d{3}$/.test(tokens[i]) && /^\d{3}$/.test(tokens[i + 1])) return [...tokens.slice(0, i), tokens[i] + tokens[i + 1], ...tokens.slice(i + 2)];
  }
  return tokens;
}

function parsePasaje(tokens) {
  tokens = mergeSplitCode(tokens);
  const codes = tokens.map((t, i) => (/^\d{6}$/.test(t) ? i : -1)).filter((i) => i >= 0);
  if (codes.length === 0) return { cmd: 'ERROR', error: 'FALTA_CODIGO' };
  if (codes.length > 1) return { cmd: 'ERROR', error: 'VARIOS_CODIGOS' };
  const ci = codes[0];
  const code = tokens[ci];
  let n = null;
  const before = []; const after = tokens.slice(ci + 1);
  // fare count markers anywhere: "X 2", "2 PASAJES", "POR 2"
  const pre = tokens.slice(0, ci);
  for (let i = 0; i < pre.length; i++) {
    const t = pre[i];
    if ((t === 'X' || t === 'POR') && /^\d{1,2}$/.test(pre[i + 1] || '')) { n = Number(pre[i + 1]); i++; continue; }
    if (/^\d{1,2}$/.test(t) && FARE_WORDS.has(pre[i + 1] || '') && pre[i + 1] !== 'X') { n = Number(t); i++; continue; }
    before.push(t);
  }
  const tail = after.filter((t) => !FARE_WORDS.has(t) && !FILLER.has(t));
  if (tail.length > 1) return { cmd: 'ERROR', error: 'FORMATO' };
  if (tail.length === 1) {
    if (!/^\d{1,2}$/.test(tail[0])) return { cmd: 'ERROR', error: 'FORMATO' };
    if (n != null) return { cmd: 'ERROR', error: 'FORMATO' };
    n = Number(tail[0]);
  }
  if (n == null) n = 1;
  if (n < 1) return { cmd: 'ERROR', error: 'CANTIDAD' };
  if (n > MAX_FARES_PER_SMS) return { cmd: 'ERROR', error: 'MAXIMO_3' };
  const unitWords = before.filter((t) => !UNIT_WORDS.has(t) && !FILLER.has(t));
  if (!unitWords.length) return { cmd: 'ERROR', error: 'FALTA_UNIDAD' };
  const unit = unitWords.join(' ');
  return { cmd: 'PASAJE', unit, code, n };
}

function digitsOnly(tokens) { return tokens.filter((t) => !FILLER.has(t)); }

export function parseSms(text) {
  const norm = normalize(text);
  if (!norm) return { cmd: 'ERROR', error: 'VACIO' };
  const tokens = norm.split(' ');
  const cmd = CMD.get(tokens[0]);
  const rest = tokens.slice(1);
  if (!cmd) return { cmd: 'ERROR', error: 'COMANDO_DESCONOCIDO' };
  if (cmd === 'AYUDA') return { cmd };
  if (cmd === 'PASAJE') return parsePasaje(rest);
  if (cmd === 'SALDO') {
    const r = digitsOnly(rest.filter((t) => t !== 'ME' && t !== 'PASAJES'));
    if (r.length === 2 && /^\d{4,6}$/.test(r[0]) && /^\d{6}$/.test(r[1])) return { cmd, pin: r[0], code: r[1] };
    return { cmd: 'ERROR', error: 'FORMATO_SALDO' };
  }
  if (cmd === 'ACTIVAR') {
    const r = digitsOnly(rest);
    if (r.length === 1 && /^\d{6}$/.test(r[0])) return { cmd, code: r[0] };
    return { cmd: 'ERROR', error: 'FORMATO_ACTIVAR' };
  }
  if (cmd === 'CAMBIAR') {
    const r = rest.filter((t) => t !== 'PIN' && t !== 'CLAVE');
    if (r.length === 3 && /^\d{4,6}$/.test(r[0]) && /^\d{4,6}$/.test(r[1]) && /^\d{6}$/.test(r[2])) return { cmd, oldPin: r[0], newPin: r[1], code: r[2] };
    return { cmd: 'ERROR', error: 'FORMATO_CAMBIAR' };
  }
  return { cmd: 'ERROR', error: 'COMANDO_DESCONOCIDO' };
}

// E.164 normaliser for Venezuelan inputs: 0412-1234567, 584121234567, +58 412 123 4567 -> +584121234567
export function normalizePhone(p) {
  let d = String(p || '').replace(/[\s().-]/g, '');
  if (/^0\d{10}$/.test(d)) d = '+58' + d.slice(1);
  else if (/^58\d{10}$/.test(d)) d = '+' + d;
  return /^\+[1-9]\d{7,14}$/.test(d) ? d : null;
}

// Same normalisation for stored aliases and SMS unit words ("La Guaira" -> "GUAIRA", "Unidad 14" -> "14").
export function unitKey(s) {
  return normalize(s).split(' ').filter((t) => t && !UNIT_WORDS.has(t) && !FILLER.has(t)).join(' ');
}
