// Redaction for EVERY log line (ideas from restaurante/bot/anonymize.js): phone numbers, PINs and one-time codes never
// reach a log. Phones keep only the country prefix and the last 2 digits so support can still correlate a complaint.
const PHONE_RE = /(?<![\w])(\+?\d[\d\s().-]{8,16}\d)(?![\w])/g;
const SECRET_KEYS = /^(pin|code|codigo|otp|secret|secret_b32|otpauth|pass_pin|text|body|raw|from|to|phone|phone_e164|authorization|token)$/i;

export function maskPhone(p) {
  const d = String(p || '').replace(/[^\d+]/g, '');
  if (d.length < 6) return '[tel]';
  const cc = d.startsWith('+') ? d.slice(0, 3) : '';
  return `${cc}***${d.slice(-2)}`;
}

// An SMS text is reduced to its command word plus placeholders: "PASAJE 14 482913" -> "PASAJE <unidad> [codigo]".
export function redactSmsText(text) {
  const words = String(text || '').trim().split(/\s+/);
  const head = (words[0] || '').replace(/[^\p{L}]/gu, '').toUpperCase().slice(0, 12);
  return words.length ? `${head || '?'} [${Math.max(0, words.length - 1)} palabras]` : '';
}

export function redactString(s) {
  return String(s)
    .replace(PHONE_RE, (m) => maskPhone(m))
    .replace(/\b\d{4,8}\b/g, '[num]');
}

export function redact(value, depth = 0) {
  if (depth > 6) return '[...]';
  if (value == null) return value;
  if (typeof value === 'string') return redactString(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (/^(from|to|phone|phone_e164)$/i.test(k)) out[k] = maskPhone(v);
      else if (/^(text|body)$/i.test(k)) out[k] = redactSmsText(v);
      else if (SECRET_KEYS.test(k)) out[k] = '[oculto]';
      else out[k] = redact(v, depth + 1);
    }
    return out;
  }
  return '[?]';
}

export function makeLogger({ sink = (line) => process.stderr.write(line + '\n'), clock = () => Date.now() } = {}) {
  const lines = [];
  const log = (event, data = {}) => {
    const line = JSON.stringify({ t: new Date(clock()).toISOString(), event, ...redact(data) });
    lines.push(line); if (lines.length > 500) lines.shift();
    sink(line);
  };
  log.lines = lines;
  return log;
}
