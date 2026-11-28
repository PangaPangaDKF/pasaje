// Pasaje's x402 agent (the CLIENT): pays the SMS provider per message in USDC over HTTP 402.
//   payWithX402(url, opts)  POST url -> 402 { x402Version: 1, accepts } -> pick scheme "exact" on our network ->
//                           REFUSE if amount > budget, asset != our USDC mint, memo/decimals/feePayer mismatch ->
//                           sign SPL TransferChecked(payer ATA -> payTo) + Memo "x402:<messageId>" (payer = fee payer)
//                           -> retry with X-PAYMENT -> parse + check X-PAYMENT-RESPONSE.
//   settlePending(opts)     settles every billed, unsettled provider commission ONCE (no retry loop), within budget.
// Local chain: the agent's own key pays the network fee. In production a facilitator/relayer would be the fee payer
// (requirement.extra.feePayer); this agent refuses that case instead of half-signing (UNSUPPORTED_FEE_PAYER).
import { ataOf, b58decode, b58encode, buildSignedTx, computeUnitLimitIx, computeUnitPriceIx, keyBytes, keyStr, memoIx, signerOf, transferCheckedIx } from './solana.mjs';

export class X402Error extends Error {
  constructor(code, { status = null, error = null, signature = null } = {}) {
    super(`x402: ${code}${status ? ` (HTTP ${status})` : ''}${error && error !== code ? `: ${error}` : ''}`);
    this.code = code; this.status = status; this.error = error; this.signature = signature;
  }
}

/** "0.05" | 0.05 -> base units (BigInt). Plain decimals only, at most `decimals` fraction digits. */
export function parseUnits(v, decimals) {
  const m = /^(\d{1,12})(?:\.(\d+))?$/.exec(String(v));
  if (!m || (m[2] ?? '').length > decimals) throw new X402Error('BAD_BUDGET');
  return BigInt(m[1]) * 10n ** BigInt(decimals) + BigInt((m[2] ?? '').padEnd(decimals, '0') || '0');
}

export function pickRequirement(body, { network }) {
  if (body?.x402Version !== 1 || !Array.isArray(body.accepts)) return null;
  return body.accepts.find((a) => a && a.scheme === 'exact' && a.network === network) ?? null;
}

export const encodePaymentHeader = ({ network, transaction }) =>
  Buffer.from(JSON.stringify({ x402Version: 1, scheme: 'exact', network, payload: { transaction: Buffer.from(transaction).toString('base64') } })).toString('base64');
export const decodePaymentHeader = (h) => JSON.parse(Buffer.from(String(h), 'base64').toString('utf8'));

const isPubkey = (s) => { try { return typeof s === 'string' && b58decode(s).length === 32; } catch { return false; } };
const lastSegment = (url) => decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() ?? '');
const readJson = async (r) => { try { return await r.json(); } catch { return {}; } };

/**
 * payWithX402(url, { fetch, connection, payer, usdcMint, maxUsdc | maxUnits, decimals = 6, network = 'solana-devnet',
 *   memo?, payerTokenAccount?, computeUnitLimit?, computeUnitPrice?, headers? })
 * -> { paid: true, amount (BigInt), payTo, signature, response (decoded X-PAYMENT-RESPONSE), body, requirement }
 * `payer`: a web3.js Keypair (or { publicKey, secretKey }); `connection`: anything with getLatestBlockhash().
 */
export async function payWithX402(url, { fetch = globalThis.fetch, connection, payer, usdcMint, maxUsdc, maxUnits, decimals = 6, network = 'solana-devnet',
  memo, payerTokenAccount, computeUnitLimit, computeUnitPrice, headers = {} } = {}) {
  let budget = maxUnits != null ? BigInt(maxUnits) : null;
  if (maxUsdc != null) { const b = parseUnits(maxUsdc, decimals); budget = budget == null || b < budget ? b : budget; }
  if (budget == null) throw new X402Error('NO_BUDGET');
  const mint = keyStr(usdcMint);

  const r1 = await fetch(url, { method: 'POST', headers: { ...headers } });
  const body1 = await readJson(r1);
  if (r1.status === 200) return { paid: false, status: 200, body: body1 };
  if (r1.status !== 402) throw new X402Error(body1.error && /^[A-Z_]+$/.test(body1.error) ? body1.error : 'UNEXPECTED_STATUS', { status: r1.status, error: body1.error });

  const req = pickRequirement(body1, { network });
  if (!req) throw new X402Error('NO_ACCEPTABLE_REQUIREMENT', { status: 402 });
  if (!/^\d{1,20}$/.test(String(req.maxAmountRequired)) || BigInt(req.maxAmountRequired) <= 0n || !isPubkey(req.payTo) || !isPubkey(req.asset)) {
    throw new X402Error('BAD_REQUIREMENT', { status: 402 });
  }
  const amount = BigInt(req.maxAmountRequired);
  if (req.asset !== mint) throw new X402Error('WRONG_ASSET', { status: 402 });
  if (amount > budget) throw new X402Error('OVER_BUDGET', { status: 402, error: `${amount} > ${budget}` });
  const extra = req.extra ?? {};
  if (extra.decimals != null && extra.decimals !== decimals) throw new X402Error('WRONG_DECIMALS', { status: 402 });
  const signer = signerOf(payer);
  if (!signer.publicKey.equals(keyBytes(payer.publicKey))) throw new X402Error('BAD_PAYER');
  if (extra.feePayer != null && extra.feePayer !== b58encode(signer.publicKey)) throw new X402Error('UNSUPPORTED_FEE_PAYER', { status: 402 });
  const wantMemo = memo ?? `x402:${lastSegment(url)}`;
  if (extra.memo != null && extra.memo !== wantMemo) throw new X402Error('MEMO_MISMATCH', { status: 402 });

  const { blockhash } = await connection.getLatestBlockhash('confirmed');
  const instructions = [];
  if (computeUnitLimit != null) instructions.push(computeUnitLimitIx(computeUnitLimit));
  if (computeUnitPrice != null) instructions.push(computeUnitPriceIx(computeUnitPrice));
  instructions.push(
    transferCheckedIx({ source: payerTokenAccount ?? ataOf(signer.publicKey, mint), mint, destination: req.payTo, authority: signer.publicKey, amount, decimals }),
    memoIx(wantMemo),
  );
  const tx = buildSignedTx({ feePayer: signer, recentBlockhash: blockhash, instructions, signers: [signer] });

  const r2 = await fetch(url, { method: 'POST', headers: { ...headers, 'X-PAYMENT': encodePaymentHeader({ network, transaction: tx.bytes }) } });
  const body2 = await readJson(r2);
  if (r2.status !== 200) {
    throw new X402Error(body2.error && /^[A-Z_]+$/.test(body2.error) ? body2.error : 'PAYMENT_REJECTED', { status: r2.status, error: body2.error, signature: tx.signature });
  }
  let response;
  try { response = decodePaymentHeader(r2.headers.get('x-payment-response')); } catch { throw new X402Error('BAD_PAYMENT_RESPONSE', { status: 200, signature: tx.signature }); }
  if (response?.success !== true || response.transaction !== tx.signature) throw new X402Error('SETTLE_MISMATCH', { status: 200, signature: tx.signature });
  return { paid: true, amount, payTo: req.payTo, signature: tx.signature, response, body: body2, requirement: req };
}

/**
 * settlePending({ ledger | billingUrl + billingHeaders, settleUrl: (id) => url | baseUrl, maxTotalUsdc?, ...payWithX402 opts })
 * -> { settled: [{ message_id, signature, units }], failed: [{ message_id, code, status }], skipped: [...], spent_units }
 * Each billed, unsettled message is attempted exactly once per call; 409 (already settled / in progress) = skipped.
 */
export async function settlePending({ ledger, billingUrl, billingHeaders = {}, settleUrl, maxTotalUsdc, fetch = globalThis.fetch, ...pay } = {}) {
  let records;
  if (ledger) records = ledger.all();
  else {
    const r = await fetch(billingUrl, { method: 'GET', headers: { ...billingHeaders } });
    if (!r.ok) throw new X402Error('BILLING_UNAVAILABLE', { status: r.status });
    records = (await readJson(r)).records ?? [];
  }
  const urlOf = typeof settleUrl === 'function' ? settleUrl : (id) => `${String(settleUrl).replace(/\/$/, '')}/x402/settle/${encodeURIComponent(id)}`;
  const decimals = pay.decimals ?? 6;
  const total = maxTotalUsdc != null ? parseUnits(maxTotalUsdc, decimals) : null;
  const out = { settled: [], failed: [], skipped: [], spent_units: 0n };
  const pending = records.filter((r) => r.status === 'billed' && Number(r.provider_commission_cents) > 0 && !r.settled_tx);
  for (const rec of pending) {
    const id = rec.message_id;
    const remaining = total == null ? undefined : total - out.spent_units;
    try {
      const r = await payWithX402(urlOf(id), { ...pay, fetch, maxUnits: remaining });
      if (!r.paid) { out.skipped.push({ message_id: id, why: 'NOT_PAYMENT_REQUIRED' }); continue; }
      out.spent_units += r.amount;
      out.settled.push({ message_id: id, signature: r.signature, units: r.amount });
    } catch (e) {
      if (e.status === 409) out.skipped.push({ message_id: id, why: e.code });
      else out.failed.push({ message_id: id, code: e.code ?? 'ERROR', status: e.status ?? null });
    }
  }
  return out;
}
