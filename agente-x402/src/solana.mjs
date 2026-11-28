// Minimal Solana wire format for Pasaje's x402 agent, built by hand (like api/src does for SPL instructions) so the
// agent needs no npm dependency: base58, PDA/ATA derivation, SPL TransferChecked, Memo, ComputeBudget, legacy message
// compile, ed25519 signing with node:crypto. Accepts @solana/web3.js objects by duck typing (Keypair.secretKey,
// PublicKey.toBytes()/toBase58()) so the demo can pass its real Keypair/Connection.
import { createHash, createPrivateKey, createPublicKey, sign as edSign } from 'node:crypto';

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const MAP = Object.fromEntries([...ALPHABET].map((c, i) => [c, BigInt(i)]));

export function b58encode(bytes) {
  const b = Buffer.from(bytes);
  let n = BigInt(`0x${b.toString('hex') || '0'}`);
  let out = '';
  while (n > 0n) { out = ALPHABET[Number(n % 58n)] + out; n /= 58n; }
  for (const x of b) { if (x !== 0) break; out = `1${out}`; }
  return out;
}

export function b58decode(str) {
  if (typeof str !== 'string' || !str.length || str.length > 128) throw new Error('BAD_BASE58');
  let n = 0n;
  for (const c of str) { const v = MAP[c]; if (v === undefined) throw new Error('BAD_BASE58'); n = n * 58n + v; }
  let hex = n === 0n ? '' : n.toString(16);
  if (hex.length % 2) hex = `0${hex}`;
  let zeros = 0;
  for (const c of str) { if (c !== '1') break; zeros += 1; }
  return Buffer.concat([Buffer.alloc(zeros), Buffer.from(hex, 'hex')]);
}

/** 32-byte public key from a base58 string, bytes, or a web3.js PublicKey. */
export function keyBytes(k) {
  let b;
  if (typeof k === 'string') b = b58decode(k);
  else if (k instanceof Uint8Array) b = Buffer.from(k);
  else if (k && typeof k.toBytes === 'function') b = Buffer.from(k.toBytes());
  else if (k && typeof k.toBuffer === 'function') b = Buffer.from(k.toBuffer());
  else throw new Error('BAD_PUBKEY');
  if (b.length !== 32) throw new Error('BAD_PUBKEY');
  return b;
}
export const keyStr = (k) => b58encode(keyBytes(k));

export const TOKEN_PROGRAM = keyBytes('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
export const ATA_PROGRAM = keyBytes('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
export const MEMO_PROGRAM = keyBytes('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
export const COMPUTE_BUDGET_PROGRAM = keyBytes('ComputeBudget111111111111111111111111111111');

// ── ed25519 on-curve check (PDAs must be OFF the curve) ── RFC 8032 point decompression, BigInt.
const P = 2n ** 255n - 19n;
const mod = (a) => ((a % P) + P) % P;
const pow = (b, e) => { let r = 1n; b = mod(b); while (e > 0n) { if (e & 1n) r = mod(r * b); b = mod(b * b); e >>= 1n; } return r; };
const D = mod(-121665n * pow(121666n, P - 2n));
const SQRT_M1 = pow(2n, (P - 1n) / 4n);

export function isOnCurve(bytes) {
  const b = Buffer.from(bytes);
  if (b.length !== 32) return false;
  const sign = b[31] >> 7;
  const yb = Buffer.from(b); yb[31] &= 0x7f;
  const y = BigInt(`0x${Buffer.from(yb).reverse().toString('hex')}`);
  if (y >= P) return false;
  const y2 = mod(y * y);
  const u = mod(y2 - 1n);
  const v = mod(D * y2 + 1n);
  const v3 = mod(v * v * v);
  let x = mod(u * v3 * pow(u * v3 * v3 * v, (P - 5n) / 8n));
  const vx2 = mod(v * x * x);
  if (vx2 === u) { /* root found */ } else if (vx2 === mod(-u)) x = mod(x * SQRT_M1);
  else return false;
  if (x === 0n && sign === 1) return false;
  return true;
}

export function findProgramAddress(seeds, programId) {
  const pid = keyBytes(programId);
  for (let bump = 255; bump >= 0; bump -= 1) {
    const h = createHash('sha256');
    for (const s of seeds) h.update(Buffer.from(s));
    const out = h.update(Buffer.from([bump])).update(pid).update('ProgramDerivedAddress').digest();
    if (!isOnCurve(out)) return [out, bump];
  }
  throw new Error('NO_PDA');
}
export const ataOf = (owner, mint) => findProgramAddress([keyBytes(owner), TOKEN_PROGRAM, keyBytes(mint)], ATA_PROGRAM)[0];

// ── instructions: { programId: Buffer, keys: [{ pubkey: Buffer, isSigner, isWritable }], data: Buffer } ──
const u64le = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
export function transferCheckedIx({ source, mint, destination, authority, amount, decimals }) {
  const amt = BigInt(amount);
  if (amt <= 0n || amt >= 2n ** 64n) throw new Error('BAD_AMOUNT');
  return {
    programId: TOKEN_PROGRAM,
    keys: [
      { pubkey: keyBytes(source), isSigner: false, isWritable: true },
      { pubkey: keyBytes(mint), isSigner: false, isWritable: false },
      { pubkey: keyBytes(destination), isSigner: false, isWritable: true },
      { pubkey: keyBytes(authority), isSigner: true, isWritable: false },
    ],
    data: Buffer.concat([Buffer.from([12]), u64le(amt), Buffer.from([decimals])]),
  };
}
export const memoIx = (text) => ({ programId: MEMO_PROGRAM, keys: [], data: Buffer.from(String(text), 'utf8') });
export const computeUnitLimitIx = (units) => { const d = Buffer.alloc(5); d[0] = 2; d.writeUInt32LE(units, 1); return { programId: COMPUTE_BUDGET_PROGRAM, keys: [], data: d }; };
export const computeUnitPriceIx = (microLamports) => ({ programId: COMPUTE_BUDGET_PROGRAM, keys: [], data: Buffer.concat([Buffer.from([3]), u64le(microLamports)]) });

function compactU16(n) {
  const out = [];
  for (;;) { let b = n & 0x7f; n >>= 7; if (n) b |= 0x80; out.push(b); if (!n) return Buffer.from(out); }
}

/** Legacy message: fee payer first; signers-writable, signers-readonly, writable, readonly. */
export function compileMessage({ feePayer, recentBlockhash, instructions }) {
  const metas = new Map();
  const add = (pubkey, isSigner, isWritable) => {
    const k = keyStr(pubkey);
    const m = metas.get(k) ?? { key: keyBytes(pubkey), isSigner: false, isWritable: false };
    m.isSigner ||= isSigner; m.isWritable ||= isWritable;
    metas.set(k, m);
  };
  add(feePayer, true, true);
  for (const ix of instructions) { for (const a of ix.keys) add(a.pubkey, a.isSigner, a.isWritable); add(ix.programId, false, false); }
  const payerKey = keyStr(feePayer);
  const all = [...metas.entries()];
  const rank = ([k, m]) => (k === payerKey ? -1 : m.isSigner ? (m.isWritable ? 0 : 1) : (m.isWritable ? 2 : 3));
  all.sort((a, b) => rank(a) - rank(b));
  const keys = all.map(([k]) => k);
  const ordered = all.map(([, m]) => m);
  const numSigners = ordered.filter((m) => m.isSigner).length;
  const header = Buffer.from([
    numSigners,
    ordered.filter((m) => m.isSigner && !m.isWritable).length,
    ordered.filter((m) => !m.isSigner && !m.isWritable).length,
  ]);
  const ixBufs = instructions.map((ix) => Buffer.concat([
    Buffer.from([keys.indexOf(keyStr(ix.programId))]),
    compactU16(ix.keys.length), Buffer.from(ix.keys.map((a) => keys.indexOf(keyStr(a.pubkey)))),
    compactU16(ix.data.length), Buffer.from(ix.data),
  ]));
  const message = Buffer.concat([
    header, compactU16(ordered.length), ...ordered.map((m) => m.key), keyBytes(recentBlockhash),
    compactU16(instructions.length), ...ixBufs,
  ]);
  return { message, signerKeys: keys.slice(0, numSigners) };
}

/** Signer from a web3.js Keypair (or anything with a 64-byte secretKey = seed || pubkey). Never logged. */
export function signerOf(payer) {
  const sk = payer?.secretKey;
  if (!sk || sk.length !== 64) throw new Error('BAD_PAYER');
  const seed = Buffer.from(sk).subarray(0, 32);
  const priv = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' });
  const pub = createPublicKey(priv).export({ format: 'der', type: 'spki' }).subarray(-32);
  if (!pub.equals(Buffer.from(sk).subarray(32))) throw new Error('BAD_PAYER');
  return { publicKey: Buffer.from(pub), sign: (msg) => edSign(null, msg, priv) };
}

export const serializeTx = (message, signatures) => Buffer.concat([compactU16(signatures.length), ...signatures.map((s) => Buffer.from(s)), message]);

/** Compiles, signs with every signer (fee payer first) and serializes. Returns { bytes, signature (base58) }. */
export function buildSignedTx({ feePayer, recentBlockhash, instructions, signers }) {
  const { message, signerKeys } = compileMessage({ feePayer: feePayer.publicKey, recentBlockhash, instructions });
  const byKey = new Map(signers.map((s) => [b58encode(s.publicKey), s]));
  const sigs = signerKeys.map((k) => { const s = byKey.get(k); if (!s) throw new Error('MISSING_SIGNER'); return s.sign(message); });
  return { bytes: serializeTx(message, sigs), signature: b58encode(sigs[0]) };
}
