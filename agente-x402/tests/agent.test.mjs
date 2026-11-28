// Pasaje's x402 agent with fakes: fetch, connection (blockhash only) and the provider's settler with a fake chain.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import * as S from '../src/solana.mjs';
import { payWithX402, settlePending, pickRequirement, encodePaymentHeader, decodePaymentHeader, parseUnits, X402Error } from '../src/agent.mjs';
// the provider side (independent parser + verifier) — used as the "other end" of the wire
import { createX402Settler, parseTransaction } from '../../sms-gateway/src/x402.mjs';
import { createBillingLedger } from '../../sms-gateway/src/billing.mjs';

/** web3.js-shaped Keypair: { publicKey: { toBytes, toBase58 }, secretKey: 64 bytes }. */
function keypair() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const seed = privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32);
  const pub = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  return { publicKey: { toBytes: () => Uint8Array.from(pub), toBase58: () => S.b58encode(pub) }, secretKey: Uint8Array.from(Buffer.concat([seed, pub])) };
}
const addr = () => keypair().publicKey.toBase58();
const MINT = addr(), PAY_TO = addr(), BLOCKHASH = addr();
const NET = 'solana-localnet';
const connection = { getLatestBlockhash: async () => ({ blockhash: BLOCKHASH, lastValidBlockHeight: 100 }) };
const URL1 = 'http://agg.test/x402/settle/m1';

const requirement = (over = {}) => ({
  scheme: 'exact', network: NET, maxAmountRequired: '10000', asset: MINT, payTo: PAY_TO, resource: URL1,
  description: 'SMS commission', mimeType: 'application/json', maxTimeoutSeconds: 60, extra: { memo: 'x402:m1', decimals: 6 }, ...over,
});
const reply = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

/** fetch that answers 402 first; records every request. */
function fake402(accepts) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push({ url, init });
    return reply(402, { x402Version: 1, error: 'X-PAYMENT header is required', accepts });
  };
  return { fetch, calls };
}

test('parseUnits: decimal USDC strings/numbers -> base units; rejects junk', () => {
  assert.equal(parseUnits('0.05', 6), 50_000n);
  assert.equal(parseUnits(0.01, 6), 10_000n);
  assert.equal(parseUnits('1', 6), 1_000_000n);
  assert.throws(() => parseUnits('1e-7', 6)); assert.throws(() => parseUnits('0.0000001', 6)); assert.throws(() => parseUnits('-1', 6));
});

test('pickRequirement: chooses exact + our network among several; none -> null', () => {
  const body = { x402Version: 1, accepts: [requirement({ scheme: 'upto' }), requirement({ network: 'base-sepolia' }), requirement()] };
  assert.equal(pickRequirement(body, { network: NET }).scheme, 'exact');
  assert.equal(pickRequirement({ x402Version: 1, accepts: [requirement({ network: 'solana' })] }, { network: NET }), null);
  assert.equal(pickRequirement({ x402Version: 2, accepts: [requirement()] }, { network: NET }), null);
});

test('X-PAYMENT header round trip', () => {
  const h = encodePaymentHeader({ network: NET, transaction: Buffer.from([1, 2, 3]) });
  assert.deepEqual(decodePaymentHeader(h), { x402Version: 1, scheme: 'exact', network: NET, payload: { transaction: 'AQID' } });
});

test('refuses over budget and wrong mint BEFORE signing anything (only the first request goes out)', async () => {
  const payer = keypair();
  for (const [accepts, code, maxUsdc] of [
    [[requirement({ maxAmountRequired: '60000' })], 'OVER_BUDGET', '0.05'],
    [[requirement({ asset: addr() })], 'WRONG_ASSET', '0.05'],
    [[requirement({ extra: { memo: 'x402:other', decimals: 6 } })], 'MEMO_MISMATCH', '0.05'],
    [[requirement({ extra: { memo: 'x402:m1', decimals: 9 } })], 'WRONG_DECIMALS', '0.05'],
    [[requirement({ extra: { memo: 'x402:m1', decimals: 6, feePayer: addr() } })], 'UNSUPPORTED_FEE_PAYER', '0.05'],
    [[requirement({ network: 'solana' })], 'NO_ACCEPTABLE_REQUIREMENT', '0.05'],
    [[requirement({ maxAmountRequired: '-5' })], 'BAD_REQUIREMENT', '0.05'],
  ]) {
    const f = fake402(accepts);
    await assert.rejects(payWithX402(URL1, { fetch: f.fetch, connection, payer, usdcMint: MINT, maxUsdc, network: NET }),
      (e) => e instanceof X402Error && e.code === code, code);
    assert.equal(f.calls.length, 1, `${code}: a payment was retried`);
  }
});

test('the signed tx has exactly TransferChecked(payer ATA -> payTo, amount, mint) + Memo, payer = fee payer', async () => {
  const payer = keypair();
  let paid = null;
  const fetch = async (url, init = {}) => {
    const h = init.headers?.['X-PAYMENT'];
    if (!h) return reply(402, { x402Version: 1, accepts: [requirement()] });
    paid = decodePaymentHeader(h);
    const tx = parseTransaction(Buffer.from(paid.payload.transaction, 'base64'));
    return reply(200, { ok: true }, { 'X-PAYMENT-RESPONSE': Buffer.from(JSON.stringify({ success: true, transaction: S.b58encode(tx.signatures[0]), network: NET, payer: payer.publicKey.toBase58() })).toString('base64') });
  };
  const out = await payWithX402(URL1, { fetch, connection, payer, usdcMint: MINT, maxUsdc: '0.05', network: NET });
  assert.equal(out.response.success, true);
  const tx = parseTransaction(Buffer.from(paid.payload.transaction, 'base64'));
  const keys = tx.accountKeys.map((k) => S.b58encode(k));
  assert.equal(tx.header.numRequiredSignatures, 1);
  assert.equal(keys[0], payer.publicKey.toBase58(), 'payer is the fee payer');
  assert.equal(S.b58encode(tx.recentBlockhash), BLOCKHASH);
  assert.equal(tx.instructions.length, 2);
  const [t, m] = tx.instructions;
  assert.equal(keys[t.programIdIndex], 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
  assert.equal(t.data[0], 12); assert.equal(t.data.readBigUInt64LE(1), 10_000n); assert.equal(t.data[9], 6);
  assert.deepEqual(t.accounts.map((i) => keys[i]), [S.b58encode(S.ataOf(payer.publicKey, MINT)), MINT, PAY_TO, payer.publicKey.toBase58()]);
  assert.equal(keys[m.programIdIndex], 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
  assert.equal(m.data.toString('utf8'), 'x402:m1'); assert.equal(m.accounts.length, 0);
  assert.equal(out.signature, S.b58encode(tx.signatures[0]));
});

test('200 whose X-PAYMENT-RESPONSE names another tx is not accepted as paid', async () => {
  const payer = keypair();
  const fetch = async (_u, init = {}) => (init.headers?.['X-PAYMENT']
    ? reply(200, {}, { 'X-PAYMENT-RESPONSE': Buffer.from(JSON.stringify({ success: true, transaction: 'x'.repeat(88), network: NET })).toString('base64') })
    : reply(402, { x402Version: 1, accepts: [requirement()] }));
  await assert.rejects(payWithX402(URL1, { fetch, connection, payer, usdcMint: MINT, maxUsdc: 1, network: NET }), (e) => e.code === 'SETTLE_MISMATCH');
});

/** The real provider settler behind a fetch shim; the "chain" is a fake send. */
function provider() {
  const dir = mkdtempSync(join(tmpdir(), 'agx402-'));
  const ledger = createBillingLedger({ file: join(dir, 'b.jsonl'), supabase: null });
  const sent = [];
  const settler = createX402Settler({ ledger, mint: MINT, payTo: PAY_TO, decimals: 6, network: NET, bsPerUsdc: '1000', log: () => {},
    send: async (bytes) => { sent.push(bytes); return S.b58encode(parseTransaction(bytes).signatures[0]); } });
  const fetch = async (url, init = {}) => {
    const id = decodeURIComponent(new URL(url).pathname.split('/').pop());
    const r = await settler.handle({ messageId: id, resource: url, paymentHeader: init.headers?.['X-PAYMENT'] });
    return reply(r.status, r.body, r.headers ?? {});
  };
  const bill = (id, cents) => ledger.record({ message_id: id, command: 'PSJ', status: 'billed', tariff_cents: 2500, provider_commission_cents: cents, phone_ref: 'r', billed_at: 'now' });
  return { ledger, sent, fetch, bill, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test('round trip against the real settler: 402 -> pay -> 200; paying the same message again -> 409', async () => {
  const p = provider();
  try {
    await p.bill('m1', 1000);
    const payer = keypair();
    const out = await payWithX402(URL1, { fetch: p.fetch, connection, payer, usdcMint: MINT, maxUsdc: '0.05', network: NET });
    assert.equal(out.amount, 10_000n); assert.equal(out.payTo, PAY_TO);
    assert.equal(out.response.payer, payer.publicKey.toBase58());
    assert.equal(p.ledger.get('m1').settled_tx, out.signature);
    await assert.rejects(payWithX402(URL1, { fetch: p.fetch, connection, payer, usdcMint: MINT, maxUsdc: '0.05', network: NET }), (e) => e.status === 409);
    assert.equal(p.sent.length, 1);
  } finally { p.cleanup(); }
});

test('settlePending settles every unsettled billed message once, skips settled/failed, respects the total budget', async () => {
  const p = provider();
  try {
    await p.bill('a', 1000); await p.bill('b', 1000); await p.bill('c', 3000);
    await p.ledger.record({ message_id: 'f', command: 'PSJ', status: 'failed', tariff_cents: 0, provider_commission_cents: 0 });
    const payer = keypair();
    const opts = { fetch: p.fetch, connection, payer, usdcMint: MINT, maxUsdc: '0.05', network: NET, settleUrl: (id) => `http://agg.test/x402/settle/${id}` };
    // total budget 0.02 USDC: a (0.01) + b (0.01) fit, c (0.03) does not
    const r1 = await settlePending({ ...opts, ledger: p.ledger, maxTotalUsdc: '0.02' });
    assert.deepEqual(r1.settled.map((s) => s.message_id), ['a', 'b']);
    assert.deepEqual(r1.failed.map((s) => [s.message_id, s.code]), [['c', 'OVER_BUDGET']]);
    assert.equal(r1.spent_units, 20_000n);
    // a second loop only touches what is still unsettled (c), with records read over HTTP like GET /billing
    const billingFetch = async (url, init) => (url === 'http://pasaje.test/billing' ? reply(200, { records: p.ledger.all() }) : p.fetch(url, init));
    const r2 = await settlePending({ ...opts, fetch: billingFetch, billingUrl: 'http://pasaje.test/billing', billingHeaders: { authorization: 'Bearer x' } });
    assert.deepEqual(r2.settled.map((s) => s.message_id), ['c']);
    assert.equal(r2.failed.length, 0);
    const r3 = await settlePending({ ...opts, ledger: p.ledger });
    assert.equal(r3.settled.length + r3.failed.length, 0);
    assert.equal(p.sent.length, 3);
  } finally { p.cleanup(); }
});
