// Offline-signature commands (OFFLINE_FIRMA_PARCIAL.md). Parsed on the RAW text, before parser.mjs normalises it
// (normalising would uppercase the base58 signature and destroy it).
//   PSJ <unidad> <k> <firma base58>   -> partial-signing fare (the rider's own Ed25519 signature, made offline)
//   PSJ <unidad> D<k> <firma base58>  -> same, signed by the pass's SMS DELEGATE (device key an external wallet
//                                        authorised online); the API checks it against the delegate on-chain
//   SALDO                             -> fares left + offline slots, answered only to the enrolled number
// Anything else returns null and falls through to the delegate/OTP grammar (parser.mjs).
const B58 = '[1-9A-HJ-NP-Za-km-z]';
const PSJ_RE = new RegExp(`^\\s*PSJ\\s+([A-Za-z0-9 -]{1,32}?)\\s+(D?)(\\d)\\s+(${B58}{80,90})\\s*$`, 'i');

export function parseOfflineCmd(text) {
  const t = String(text ?? '');
  if (t.length > 200) return null;
  const m = PSJ_RE.exec(t);
  if (m) return { cmd: 'PSJ', unit: m[1].trim().replace(/ +/g, ' '), k: Number(m[3]), signature: m[4], ...(m[2] ? { mode: 'delegate' } : {}) };
  if (/^\s*SALDO\s*\??\s*$/i.test(t)) return { cmd: 'SALDO_SIMPLE' };
  return null;
}
