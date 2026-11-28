// x402 v1 (scheme "exact", network solana*) on the MOCK messaging aggregator: the provider bills Pasaje PER MESSAGE
// over HTTP 402 and is its own facilitator (verifies + settles on chain). Route: POST /x402/settle/:messageId.
//   no X-PAYMENT     -> 402 { x402Version: 1, error, accepts: [requirement] } for that billed message
//   X-PAYMENT        -> base64(JSON{ x402Version, scheme, network, payload: { transaction: base64 signed tx } })
//                       verified STRICTLY (below), sent once, record marked settled -> 200 + X-PAYMENT-RESPONSE
//                       = base64(JSON{ success, transaction, network, payer })
// Strict verification: all signatures valid (ed25519, node:crypto); only ComputeBudget (limit/price, price capped),
// ONE SPL TransferChecked of exactly maxAmountRequired of the configured mint to payTo signed by a tx signer, ONE Memo
// "x402:<messageId>" with no accounts; no other program, no address lookup tables, no trailing bytes.
// Replays: a settled message -> 409; a tx signature already submitted -> 409; concurrent settle -> 409.
// Dependency-free (no @solana/web3.js): the wire format is parsed by hand. Never logs a transaction or a key.
import { createPublicKey, verify as edVerify } from 'node:crypto';

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const B58 = Object.fromEntries([...ALPHABET].map((c, i) => [c, BigInt(i)]));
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
  for (const c of str) { const v = B58[c]; if (v === undefined) throw new Error('BAD_BASE58'); n = n * 58n + v; }
  let hex = n === 0n ? '' : n.toString(16);
  if (hex.length % 2) hex = `0${hex}`;
  let zeros = 0;
  for (const c of str) { if (c !== '1') break; zeros += 1; }
  return Buffer.concat([Buffer.alloc(zeros), Buffer.from(hex, 'hex')]);
}
const isPubkey = (s) => { try { return b58decode(s).length === 32; } catch { return false; } };

export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const MEMO_PROGRAM = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
export const COMPUTE_BUDGET_PROGRAM = 'ComputeBudget111111111111111111111111111111';
const MAX_TX_BYTES = 1232;
const ID_RE = /^[\w.-]{1,64}$/;

/** Provider commission (bolivar cents) -> USDC base units at `bsPerUsdc` (decimal string, ≤ 4 decimals), rounded UP. */
export function commissionToUnits(cents, { bsPerUsdc = '1000', decimals = 6 } = {}) {
  const m = /^(\d{1,9})(?:\.(\d{1,4}))?$/.exec(String(bsPerUsdc));
  if (!m) throw new Error('BAD_RATE');
  const rateE4 = BigInt(m[1]) * 10_000n + BigInt((m[2] ?? '').padEnd(4, '0'));
  if (rateE4 <= 0n) throw new Error('BAD_RATE');
  if (!Number.isSafeInteger(cents) || cents < 0) throw new Error('BAD_AMOUNT');
  const num = BigInt(cents) * 10n ** BigInt(decimals) * 10_000n;
  const den = 100n * rateE4;
  return (num + den - 1n) / den;
}
export const formatUnits = (units, decimals) => {
  const s = BigInt(units).toString().padStart(decimals + 1, '0');
  return decimals ? `${s.slice(0, -decimals)}.${s.slice(-decimals)}` : s;
};

/** Parses a serialized legacy or v0 transaction. Throws on anything malformed. */
export function parseTransaction(buf) {
  const b = Buffer.from(buf);
  if (b.length > MAX_TX_BYTES) throw new Error('TX_TOO_LARGE');
  let o = 0;
  const need = (n) => { if (o + n > b.length) throw new Error('TRUNCATED'); };
  const u8 = () => { need(1); return b[o++]; };
  const take = (n) => { need(n); const s = Buffer.from(b.subarray(o, o + n)); o += n; return s; };
  const cu16 = () => {
    let v = 0;
    for (let i = 0; i < 3; i++) { const x = u8(); v |= (x & 0x7f) << (7 * i); if (!(x & 0x80)) return v; }
    throw new Error('BAD_COMPACT_U16');
  };
  const nsig = cu16();
  if (nsig < 1 || nsig > 8) throw new Error('BAD_SIGNATURE_COUNT');
  const signatures = Array.from({ length: nsig }, () => take(64));
  const msgStart = o;
  let version = 'legacy';
  if (b[o] & 0x80) { const v = u8() & 0x7f; if (v !== 0) throw new Error('UNSUPPORTED_VERSION'); version = 0; }
  const header = { numRequiredSignatures: u8(), numReadonlySigned: u8(), numReadonlyUnsigned: u8() };
  const nkeys = cu16();
  if (nkeys < 1 || nkeys > 64) throw new Error('BAD_KEY_COUNT');
  const accountKeys = Array.from({ length: nkeys }, () => take(32));
  const recentBlockhash = take(32);
  const nix = cu16();
  if (nix > 16) throw new Error('TOO_MANY_INSTRUCTIONS');
  const instructions = [];
  for (let i = 0; i < nix; i++) {
    const programIdIndex = u8();
    if (programIdIndex >= nkeys) throw new Error('BAD_PROGRAM_INDEX');
    const nacc = cu16();
    const accounts = [...take(nacc)];
    if (accounts.some((a) => a >= nkeys)) throw new Error('BAD_ACCOUNT_INDEX');
    const data = take(cu16());
    instructions.push({ programIdIndex, accounts, data });
  }
  if (version === 0 && cu16() !== 0) throw new Error('LOOKUP_TABLES_NOT_ALLOWED');
  if (o !== b.length) throw new Error('TRAILING_BYTES');
  if (header.numRequiredSignatures !== nsig || header.numRequiredSignatures > nkeys) throw new Error('BAD_SIGNATURE_COUNT');
  return { version, signatures, message: Buffer.from(b.subarray(msgStart)), header, accountKeys, recentBlockhash, instructions };
}

const SPKI_ED25519 = Buffer.from('302a300506032b6570032100', 'hex');
function sigOk(pub, msg, sig) {
  try { return edVerify(null, msg, createPublicKey({ key: Buffer.concat([SPKI_ED25519, pub]), format: 'der', type: 'spki' }), sig); } catch { return false; }
}

/** Returns null when the tx pays exactly `amount` of `mint` to `payTo` with memo `memo`; else an error code. */
export function verifyPayment(tx, { amount, mint, payTo, decimals, memo, maxCuPriceMicroLamports = 5_000_000n }) {
  for (let i = 0; i < tx.signatures.length; i++) if (!sigOk(tx.accountKeys[i], tx.message, tx.signatures[i])) return 'BAD_SIGNATURE';
  const key = (i) => b58encode(tx.accountKeys[i]);
  const transfers = [], memos = [];
  let cuLimit = 0, cuPrice = 0;
  for (const ix of tx.instructions) {
    const program = key(ix.programIdIndex);
    if (program === COMPUTE_BUDGET_PROGRAM) {
      if (ix.accounts.length) return 'COMPUTE_BUDGET_NOT_ALLOWED';
      if (ix.data[0] === 2 && ix.data.length === 5) cuLimit += 1;
      else if (ix.data[0] === 3 && ix.data.length === 9) { cuPrice += 1; if (ix.data.readBigUInt64LE(1) > BigInt(maxCuPriceMicroLamports)) return 'COMPUTE_PRICE_TOO_HIGH'; }
      else return 'COMPUTE_BUDGET_NOT_ALLOWED';
    } else if (program === TOKEN_PROGRAM) {
      if (ix.data[0] !== 12 || ix.data.length !== 10 || ix.accounts.length !== 4) return 'TOKEN_INSTRUCTION_NOT_ALLOWED';
      transfers.push(ix);
    } else if (program === MEMO_PROGRAM) {
      if (ix.accounts.length) return 'MEMO_ACCOUNTS_NOT_ALLOWED';
      memos.push(ix);
    } else return 'PROGRAM_NOT_ALLOWED';
  }
  if (cuLimit > 1 || cuPrice > 1) return 'COMPUTE_BUDGET_NOT_ALLOWED';
  if (transfers.length !== 1) return 'EXACTLY_ONE_TRANSFER';
  if (memos.length !== 1) return 'EXACTLY_ONE_MEMO';
  const t = transfers[0];
  const [src, mintIdx, dest, auth] = t.accounts;
  if (t.data.readBigUInt64LE(1) !== BigInt(amount)) return 'AMOUNT_MISMATCH';
  if (t.data[9] !== decimals) return 'DECIMALS_MISMATCH';
  if (key(mintIdx) !== mint) return 'MINT_MISMATCH';
  if (key(dest) !== payTo) return 'PAYTO_MISMATCH';
  if (key(src) === payTo) return 'SELF_TRANSFER';
  if (auth >= tx.header.numRequiredSignatures) return 'AUTHORITY_NOT_SIGNER';
  if (!memos[0].data.equals(Buffer.from(memo, 'utf8'))) return 'MEMO_MISMATCH';
  return null;
}

/** Settler for billed messages of `ledger` (createBillingLedger). `send(bytes) -> signature` submits + confirms. */
export function createX402Settler({ ledger, mint, payTo, decimals = 6, network = 'solana-devnet', bsPerUsdc = '1000', maxTimeoutSeconds = 60,
  maxCuPriceMicroLamports = 5_000_000n, send, status = null, uncertainTtlMs = 150_000, nowMs = Date.now, log = () => {} }) {
  if (!isPubkey(mint)) throw new Error('X402_BAD_MINT');
  if (!isPubkey(payTo)) throw new Error('X402_BAD_PAY_TO');
  if (typeof send !== 'function') throw new Error('X402_NO_SEND');
  commissionToUnits(1, { bsPerUsdc, decimals });
  const inflight = new Set();
  // messageId -> { sig, at }: confirmation timed out (may still land). Reconciled by status(sig): landed -> settle;
  // failed, or unknown after uncertainTtlMs (> blockhash lifetime) -> released (review agy-x402 #1: no permanent lock).
  const uncertain = new Map();
  const seenSigs = new Set();
  const out = (status, body, headers = {}) => ({ status, body, headers });
  const short = (s) => `${String(s).slice(0, 8)}…`;
  const amountOf = (rec) => commissionToUnits(rec.provider_commission_cents, { bsPerUsdc, decimals });
  async function settleLanded(id, rec, sig, payer) {
    const settled_usdc = formatUnits(amountOf(rec), decimals);
    try { await ledger.markSettled(id, { settled_tx: sig, settled_usdc }); } catch (e) {
      uncertain.set(id, { sig, at: nowMs(), unrecorded: true });
      log('x402.unrecorded', { message_id: id, tx: short(sig), why: String(e.message).slice(0, 80) });
      return out(502, { error: 'SETTLE_UNRECORDED', transaction: sig });
    }
    uncertain.delete(id);
    log('x402.settled', { message_id: id, tx: short(sig), usdc: settled_usdc });
    const resp = { success: true, transaction: sig, network, payer };
    return out(200, { ok: true, message_id: id, settled_tx: sig, settled_usdc, network },
      { 'X-PAYMENT-RESPONSE': Buffer.from(JSON.stringify(resp)).toString('base64') });
  }
  async function reconcile(id, rec) {
    const u = uncertain.get(id);
    if (!u || u.unrecorded || typeof status !== 'function') return u ? 'locked' : 'free';
    let st = 'unknown';
    try { st = await status(u.sig); } catch { /* RPC down: stay locked for now */ }
    if (st === 'landed') { await settleLanded(id, rec, u.sig, null); return ledger.get(id)?.settled_tx ? 'settled' : 'locked'; }
    if (st === 'failed' || nowMs() - u.at > uncertainTtlMs) { uncertain.delete(id); seenSigs.delete(u.sig); log('x402.released', { message_id: id, tx: short(u.sig) }); return 'free'; }
    return 'locked';
  }

  return {
    async handle({ messageId, resource, paymentHeader }) {
      const id = String(messageId ?? '');
      if (!ID_RE.test(id)) return out(404, { error: 'UNKNOWN_MESSAGE' });
      const rec = ledger.get(id);
      if (!rec) return out(404, { error: 'UNKNOWN_MESSAGE' });
      if (rec.status !== 'billed' || !(rec.provider_commission_cents > 0)) return out(404, { error: 'NOT_BILLED' });
      if (rec.settled_tx) return out(409, { error: 'ALREADY_SETTLED', settled_tx: rec.settled_tx, settled_usdc: rec.settled_usdc });
      if (uncertain.has(id)) {
        const r = await reconcile(id, rec);
        if (r === 'settled') { const now = ledger.get(id); return out(409, { error: 'ALREADY_SETTLED', settled_tx: now.settled_tx, settled_usdc: now.settled_usdc }); }
        if (r === 'locked') return out(409, { error: 'SETTLE_UNCERTAIN' });
      }
      if (inflight.has(id)) return out(409, { error: 'SETTLE_IN_PROGRESS' });

      const amount = commissionToUnits(rec.provider_commission_cents, { bsPerUsdc, decimals });
      const memo = `x402:${id}`;
      const bs = (rec.provider_commission_cents / 100).toFixed(2).replace('.', ',');
      const requirement = {
        scheme: 'exact', network, maxAmountRequired: amount.toString(), asset: mint, payTo, resource: String(resource),
        description: `Comisión del proveedor SMS por el mensaje ${id}: ${bs} Bs`, mimeType: 'application/json',
        maxTimeoutSeconds, extra: { memo, decimals },
      };
      const need = (error) => out(402, { x402Version: 1, error, accepts: [requirement] });
      if (!paymentHeader) return need('X-PAYMENT header is required');

      let p;
      try {
        if (typeof paymentHeader !== 'string' || paymentHeader.length > 8192) throw new Error();
        p = JSON.parse(Buffer.from(paymentHeader, 'base64').toString('utf8'));
      } catch { return need('INVALID_PAYMENT_HEADER'); }
      if (p?.x402Version !== 1) return need('UNSUPPORTED_X402_VERSION');
      if (p.scheme !== 'exact') return need('UNSUPPORTED_SCHEME');
      if (p.network !== network) return need('WRONG_NETWORK');
      const b64 = p.payload?.transaction;
      if (typeof b64 !== 'string' || b64.length > 2048 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return need('INVALID_TRANSACTION');
      let tx;
      try { tx = parseTransaction(Buffer.from(b64, 'base64')); } catch (e) { return need(`INVALID_TRANSACTION: ${e.message}`); }
      const sig = b58encode(tx.signatures[0]);
      if (seenSigs.has(sig)) return out(409, { error: 'TX_REPLAY' });
      const bad = verifyPayment(tx, { amount, mint, payTo, decimals, memo, maxCuPriceMicroLamports });
      if (bad) { log('x402.rejected', { message_id: id, why: bad }); return need(bad); }

      inflight.add(id); seenSigs.add(sig);
      const payer = b58encode(tx.accountKeys[0]);
      log('x402.submit', { message_id: id, tx: short(sig), units: amount.toString() });
      try {
        let got;
        try { got = await send(Buffer.from(b64, 'base64')); } catch (e) {
          // review #2: "already processed" = this verified tx may have landed by another route -> check it, never drop it
          if (e?.alreadyProcessed && typeof status === 'function' && (await status(sig).catch(() => 'unknown')) === 'landed') return settleLanded(id, rec, sig, payer);
          if (e?.landed === false) {
            seenSigs.delete(sig); // review #3: a tx that surely failed is not kept forever (bounded memory; it cannot land later)
            log('x402.failed', { message_id: id, tx: short(sig), why: String(e.message).slice(0, 80) });
            return need('SETTLE_FAILED');
          }
          uncertain.set(id, { sig, at: nowMs() });
          log('x402.unconfirmed', { message_id: id, tx: short(sig) });
          return out(502, { error: 'SETTLE_UNCONFIRMED', transaction: sig });
        }
        if (got !== sig) { uncertain.set(id, { sig, at: nowMs() }); return out(502, { error: 'SETTLE_UNCONFIRMED', transaction: sig }); }
        // the USDC moved: settleLanded locks the message (unrecorded) if the ledger write fails, so Pasaje is never billed twice
        return settleLanded(id, rec, sig, payer);
      } finally { inflight.delete(id); }
    },
  };
}

/** Config from env; null when x402 is not configured (AGG_USDC_MINT + AGG_USDC_ATA). Devnet/local only. */
export function x402ConfigFromEnv(env = process.env) {
  if (!env.AGG_USDC_MINT && !env.AGG_USDC_ATA) return null;
  if (!isPubkey(env.AGG_USDC_MINT)) throw new Error('AGG_USDC_MINT is not a Solana address');
  if (!isPubkey(env.AGG_USDC_ATA)) throw new Error('AGG_USDC_ATA is not a Solana address');
  const decimals = Number(env.AGG_USDC_DECIMALS ?? 6);
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 12) throw new Error('AGG_USDC_DECIMALS invalid');
  const network = env.AGG_X402_NETWORK || 'solana-devnet';
  if (!/^solana-(devnet|localnet)$/.test(network)) throw new Error('AGG_X402_NETWORK must be solana-devnet or solana-localnet (never mainnet)');
  const bsPerUsdc = env.AGG_BS_PER_USDC || '1000';
  commissionToUnits(1, { bsPerUsdc, decimals });
  return { mint: env.AGG_USDC_MINT, payTo: env.AGG_USDC_ATA, decimals, network, bsPerUsdc, rpcUrl: env.AGG_SOLANA_RPC || env.RPC_URL || 'http://127.0.0.1:8899', publicBase: env.AGG_PUBLIC_URL || null };
}

/** Production `send`: JSON-RPC sendTransaction (preflight on) + poll getSignatureStatuses until confirmed.
 *  Throws with landed:false when the tx surely did not move funds (RPC/preflight error, tx error); a timeout is uncertain. */
export function rpcSender({ rpcUrl, fetchImpl = globalThis.fetch, timeoutMs = 30_000, pollMs = 500, requestTimeoutMs = 8_000 }) {
  if (!/^https?:\/\//.test(String(rpcUrl))) throw new Error('rpcSender: http(s) RPC URL required');
  if (/mainnet/i.test(rpcUrl)) throw new Error('rpcSender: refusing a mainnet RPC (devnet/local only)');
  let id = 0;
  const rpc = async (method, params) => {
    const r = await fetchImpl(rpcUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }), signal: AbortSignal.timeout(requestTimeoutMs) });
    if (r.ok === false) throw new Error(`RPC_HTTP_${r.status}`);
    return r.json();
  };
  const send = async (bytes) => {
    let sent;
    try { sent = await rpc('sendTransaction', [Buffer.from(bytes).toString('base64'), { encoding: 'base64', preflightCommitment: 'confirmed', maxRetries: 5 }]); }
    catch (e) { throw new Error(`RPC_UNREACHABLE: ${String(e.message).slice(0, 60)}`); } // unknown: may have reached the leader
    if (sent.error && /already ?(been )?processed/i.test(String(sent.error.message))) throw Object.assign(new Error('ALREADY_PROCESSED'), { alreadyProcessed: true, landed: false });
    if (sent.error || typeof sent.result !== 'string') throw Object.assign(new Error(`RPC_REJECTED: ${String(sent.error?.message ?? 'no signature').slice(0, 80)}`), { landed: false });
    const sig = sent.result;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      let st = null;
      try { st = (await rpc('getSignatureStatuses', [[sig], { searchTransactionHistory: true }]))?.result?.value?.[0]; } catch { /* transient: keep polling */ }
      if (st?.err) throw Object.assign(new Error('TX_FAILED'), { landed: false });
      if (st && ['confirmed', 'finalized'].includes(st.confirmationStatus)) return sig;
      await new Promise((ok) => setTimeout(ok, pollMs));
    }
    throw new Error('CONFIRM_TIMEOUT');
  };
  /** 'landed' | 'failed' | 'unknown' for the settler's reconciliation. */
  send.status = async (sig) => {
    const st = (await rpc('getSignatureStatuses', [[sig], { searchTransactionHistory: true }]))?.result?.value?.[0];
    if (!st) return 'unknown';
    if (st.err) return 'failed';
    return ['confirmed', 'finalized'].includes(st.confirmationStatus) ? 'landed' : 'unknown';
  };
  return send;
}
