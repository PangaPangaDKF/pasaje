// x402 v1 (scheme "exact", Solana) on the MOCK aggregator: POST /x402/settle/:messageId.
// Transactions are built with the agent's hand-made codec (agente-x402/src/solana.mjs) and really signed (ed25519);
// the settler parses and verifies them with its own independent parser. `send` is a fake (no chain).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import { createBillingLedger } from '../src/billing.mjs';
import { createX402Settler, commissionToUnits, parseTransaction, x402ConfigFromEnv, rpcSender } from '../src/x402.mjs';
import { createServer } from '../server.mjs';
import { buildApp } from '../src/app.mjs';
import * as S from '../../agente-x402/src/solana.mjs';

const kp = () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const seed = privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32);
  const pub = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  return S.signerOf({ secretKey: Buffer.concat([seed, pub]) });
};
const key = () => S.b58encode(kp().publicKey);
const MINT = key(), PAY_TO = key(), BLOCKHASH = key();
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64');
const unb64 = (s) => JSON.parse(Buffer.from(s, 'base64').toString('utf8'));

function setup({ send, status = null, nowMs = Date.now, network = 'solana-localnet', bsPerUsdc = '1000' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'px402-'));
  const file = join(dir, 'provider-commissions.jsonl');
  const ledger = createBillingLedger({ file, supabase: null, floatCents: 100_000 });
  const lines = [];
  const log = (e, d = {}) => lines.push(JSON.stringify({ e, ...d }));
  const sent = [];
  const fakeSend = send ?? (async (bytes) => { sent.push(bytes); return S.b58encode(parseTransaction(bytes).signatures[0]); });
  const settler = createX402Settler({ ledger, mint: MINT, payTo: PAY_TO, decimals: 6, network, bsPerUsdc, send: fakeSend, status, nowMs, log });
  return { dir, file, ledger, settler, sent, lines, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}
const bill = (ledger, id, cents = 1000, status = 'billed') => ledger.record({ message_id: id, command: 'PSJ', status, tariff_cents: 2500, provider_commission_cents: cents, phone_ref: 'abc', billed_at: 'now' });

/** A payment tx; `mut` lets a test break exactly one thing. */
function payTx({ payer = kp(), amount = 10_000n, mint = MINT, dest = PAY_TO, memo = 'x402:m1', decimals = 6, extra = [], cu = [], transfers = 1, signWith = null } = {}) {
  const source = S.ataOf(payer.publicKey, mint);
  const ixs = [...cu];
  for (let i = 0; i < transfers; i++) ixs.push(S.transferCheckedIx({ source, mint, destination: dest, authority: payer.publicKey, amount, decimals }));
  if (memo !== null) ixs.push(S.memoIx(memo));
  ixs.push(...extra);
  if (signWith) {
    const { message } = S.compileMessage({ feePayer: payer.publicKey, recentBlockhash: BLOCKHASH, instructions: ixs });
    const bytes = S.serializeTx(message, [signWith.sign(message)]);
    return { bytes, signature: S.b58encode(parseTransaction(bytes).signatures[0]) };
  }
  return S.buildSignedTx({ feePayer: payer, recentBlockhash: BLOCKHASH, instructions: ixs, signers: [payer] });
}
const header = (tx, over = {}) => b64({ x402Version: 1, scheme: 'exact', network: 'solana-localnet', payload: { transaction: Buffer.from(tx.bytes).toString('base64') }, ...over });
const RES = 'http://127.0.0.1:8792/x402/settle/m1';

test('commission cents -> USDC base units: 10,00 Bs at 1000 Bs/USDC = 0.01 USDC; ceil; decimal rate', () => {
  assert.equal(commissionToUnits(1000, { bsPerUsdc: '1000', decimals: 6 }), 10_000n);
  assert.equal(commissionToUnits(1, { bsPerUsdc: '1000', decimals: 6 }), 10n);
  assert.equal(commissionToUnits(1, { bsPerUsdc: '3000', decimals: 6 }), 4n); // 3.33.. -> ceil 4
  assert.equal(commissionToUnits(1000, { bsPerUsdc: '1234.5', decimals: 6 }), 8101n); // 8100.44 -> 8101
  assert.throws(() => commissionToUnits(1000, { bsPerUsdc: '0' }), /BAD_RATE/);
  assert.throws(() => commissionToUnits(1000, { bsPerUsdc: 'abc' }), /BAD_RATE/);
});

test('no X-PAYMENT -> 402 with the exact/solana requirement for that billed message', async () => {
  const c = setup();
  try {
    await bill(c.ledger, 'm1', 1000);
    const r = await c.settler.handle({ messageId: 'm1', resource: RES, paymentHeader: undefined });
    assert.equal(r.status, 402);
    assert.equal(r.body.x402Version, 1);
    assert.equal(r.body.accepts.length, 1);
    const a = r.body.accepts[0];
    assert.equal(a.scheme, 'exact'); assert.equal(a.network, 'solana-localnet');
    assert.equal(a.maxAmountRequired, '10000'); assert.equal(a.asset, MINT); assert.equal(a.payTo, PAY_TO);
    assert.equal(a.resource, RES); assert.equal(a.mimeType, 'application/json'); assert.ok(a.maxTimeoutSeconds > 0);
    assert.equal(a.extra.memo, 'x402:m1'); assert.equal(a.extra.decimals, 6);
    assert.equal(c.sent.length, 0);
  } finally { c.cleanup(); }
});

test('unknown message -> 404; failed (nothing owed) -> 404', async () => {
  const c = setup();
  try {
    await bill(c.ledger, 'mf', 0, 'failed');
    assert.equal((await c.settler.handle({ messageId: 'nope', resource: RES })).status, 404);
    assert.equal((await c.settler.handle({ messageId: 'mf', resource: RES })).status, 404);
  } finally { c.cleanup(); }
});

test('valid payment -> sent once, 200 + X-PAYMENT-RESPONSE, record settled (and persisted), replays -> 409', async () => {
  const c = setup();
  try {
    await bill(c.ledger, 'm1', 1000);
    await bill(c.ledger, 'm2', 1000);
    const floatBefore = c.ledger.balanceCents();
    const payer = kp();
    const tx = payTx({ payer });
    const r = await c.settler.handle({ messageId: 'm1', resource: RES, paymentHeader: header(tx) });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(c.sent.length, 1);
    assert.ok(Buffer.from(c.sent[0]).equals(tx.bytes));
    const pr = unb64(r.headers['X-PAYMENT-RESPONSE']);
    assert.deepEqual(pr, { success: true, transaction: tx.signature, network: 'solana-localnet', payer: S.b58encode(payer.publicKey) });
    const rec = c.ledger.get('m1');
    assert.equal(rec.settled_tx, tx.signature); assert.equal(rec.settled_usdc, '0.010000'); assert.equal(rec.paid_from, 'x402_usdc');
    assert.equal(c.ledger.balanceCents(), floatBefore + 1000, 'a commission paid in USDC no longer comes out of the Bs float');
    // reload from the JSONL file: settlement survives a restart, original fields kept
    const again = createBillingLedger({ file: c.file, supabase: null });
    assert.equal(again.get('m1').settled_tx, tx.signature); assert.equal(again.get('m1').provider_commission_cents, 1000);
    // same message again (with or without payment) -> 409
    assert.equal((await c.settler.handle({ messageId: 'm1', resource: RES })).status, 409);
    assert.equal((await c.settler.handle({ messageId: 'm1', resource: RES, paymentHeader: header(payTx()) })).status, 409);
    // same tx signature for another message -> 409 (never sent twice)
    const rep = await c.settler.handle({ messageId: 'm2', resource: RES, paymentHeader: header(tx) });
    assert.equal(rep.status, 409); assert.equal(rep.body.error, 'TX_REPLAY');
    assert.equal(c.sent.length, 1);
    // logs never carry the transaction
    const b64tx = Buffer.from(tx.bytes).toString('base64');
    assert.ok(!c.lines.some((l) => l.includes(b64tx.slice(0, 40))), 'a log line carries the raw tx');
    assert.ok(!readFileSync(c.file, 'utf8').includes(b64tx.slice(0, 40)));
  } finally { c.cleanup(); }
});

test('strict verification: every mismatch -> 402 again with an error, nothing sent', async () => {
  const c = setup();
  try {
    await bill(c.ledger, 'm1', 1000);
    const other = key();
    const sys = { programId: S.keyBytes('11111111111111111111111111111111'), keys: [], data: Buffer.from([2, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0]) };
    // a payer who sends to the aggregator's OWN account as source (payTo -> payTo) pays nothing
    const selfPayer = kp();
    const selfTx = S.buildSignedTx({ feePayer: selfPayer, recentBlockhash: BLOCKHASH, signers: [selfPayer], instructions: [
      S.transferCheckedIx({ source: PAY_TO, mint: MINT, destination: PAY_TO, authority: selfPayer.publicKey, amount: 10_000n, decimals: 6 }), S.memoIx('x402:m1')] });
    const cases = {
      AMOUNT_MISMATCH: [payTx({ amount: 9_999n }), payTx({ amount: 10_001n })],
      MINT_MISMATCH: [payTx({ mint: other })],
      PAYTO_MISMATCH: [payTx({ dest: other })],
      MEMO_MISMATCH: [payTx({ memo: 'x402:m2' })],
      EXACTLY_ONE_MEMO: [payTx({ memo: null }), payTx({ extra: [S.memoIx('x402:m1')] })],
      EXACTLY_ONE_TRANSFER: [payTx({ transfers: 2 })],
      PROGRAM_NOT_ALLOWED: [payTx({ extra: [sys] })],
      DECIMALS_MISMATCH: [payTx({ decimals: 9 })],
      BAD_SIGNATURE: [payTx({ signWith: kp() })],
      COMPUTE_BUDGET_NOT_ALLOWED: [payTx({ cu: [{ programId: S.COMPUTE_BUDGET_PROGRAM, keys: [], data: Buffer.from([1, 0, 0, 0, 0]) }] }),
        payTx({ cu: [S.computeUnitPriceIx(1n), S.computeUnitPriceIx(1n)] })],
      COMPUTE_PRICE_TOO_HIGH: [payTx({ cu: [S.computeUnitPriceIx(50_000_000n)] })],
      SELF_TRANSFER: [selfTx],
    };
    for (const [code, txs] of Object.entries(cases)) for (const tx of txs) {
      const r = await c.settler.handle({ messageId: 'm1', resource: RES, paymentHeader: header(tx) });
      assert.equal(r.status, 402, `${code}: ${r.status} ${JSON.stringify(r.body)}`);
      assert.equal(r.body.error, code);
      assert.equal(r.body.accepts[0].maxAmountRequired, '10000', code);
    }
    for (const bad of ['%%%', b64({ x402Version: 2, scheme: 'exact', network: 'solana-localnet', payload: {} }),
      header(payTx(), { scheme: 'upto' }), header(payTx(), { network: 'solana' }), b64({ x402Version: 1, scheme: 'exact', network: 'solana-localnet', payload: { transaction: 'AAAA' } })]) {
      const r = await c.settler.handle({ messageId: 'm1', resource: RES, paymentHeader: bad });
      assert.equal(r.status, 402, bad.slice(0, 20)); assert.ok(r.body.error);
    }
    assert.equal(c.sent.length, 0);
    assert.equal(c.ledger.get('m1').settled_tx ?? null, null);
    // allowed: compute budget limit + price within the cap
    const ok = await c.settler.handle({ messageId: 'm1', resource: RES, paymentHeader: header(payTx({ cu: [S.computeUnitLimitIx(20_000), S.computeUnitPriceIx(1_000n)] })) });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
  } finally { c.cleanup(); }
});

test('chain rejects the tx -> 402 SETTLE_FAILED, lock released, a new tx settles; unconfirmed -> 502 and the message stays locked', async () => {
  let mode = 'reject';
  const sent = [];
  const send = async (bytes) => {
    sent.push(bytes);
    if (mode === 'reject') throw Object.assign(new Error('insufficient funds'), { landed: false });
    if (mode === 'timeout') throw new Error('confirm timeout');
    return S.b58encode(parseTransaction(bytes).signatures[0]);
  };
  const c = setup({ send });
  try {
    await bill(c.ledger, 'm1', 1000);
    await bill(c.ledger, 'm2', 1000);
    const r1 = await c.settler.handle({ messageId: 'm1', resource: RES, paymentHeader: header(payTx()) });
    assert.equal(r1.status, 402); assert.equal(r1.body.error, 'SETTLE_FAILED');
    mode = 'ok';
    assert.equal((await c.settler.handle({ messageId: 'm1', resource: RES, paymentHeader: header(payTx()) })).status, 200);
    mode = 'timeout';
    const r3 = await c.settler.handle({ messageId: 'm2', resource: RES, paymentHeader: header(payTx({ memo: 'x402:m2' })) });
    assert.equal(r3.status, 502); assert.equal(r3.body.error, 'SETTLE_UNCONFIRMED');
    mode = 'ok';
    const r4 = await c.settler.handle({ messageId: 'm2', resource: RES, paymentHeader: header(payTx({ memo: 'x402:m2' })) });
    assert.equal(r4.status, 409, 'an unconfirmed payment may still land: never ask to pay twice'); assert.equal(r4.body.error, 'SETTLE_UNCERTAIN');
    assert.equal(sent.length, 3);
  } finally { c.cleanup(); }
});

test('paid on chain but the ledger write fails -> 502 and the message is locked (never asked to pay twice)', async () => {
  const c = setup();
  try {
    await bill(c.ledger, 'm1', 1000);
    c.ledger.markSettled = async () => { throw new Error('EIO'); };
    const r = await c.settler.handle({ messageId: 'm1', resource: RES, paymentHeader: header(payTx()) });
    assert.equal(r.status, 502); assert.equal(r.body.error, 'SETTLE_UNRECORDED'); assert.ok(r.body.transaction);
    const again = await c.settler.handle({ messageId: 'm1', resource: RES });
    assert.equal(again.status, 409); assert.equal(again.body.error, 'SETTLE_UNCERTAIN');
    assert.equal(c.sent.length, 1);
  } finally { c.cleanup(); }
});

test('two concurrent payments for one message: only one is sent', async () => {
  let release;
  const gate = new Promise((ok) => { release = ok; });
  const sent = [];
  const c = setup({ send: async (bytes) => { sent.push(bytes); await gate; return S.b58encode(parseTransaction(bytes).signatures[0]); } });
  try {
    await bill(c.ledger, 'm1', 1000);
    const a = c.settler.handle({ messageId: 'm1', resource: RES, paymentHeader: header(payTx()) });
    const b = await c.settler.handle({ messageId: 'm1', resource: RES, paymentHeader: header(payTx()) });
    assert.equal(b.status, 409);
    release();
    assert.equal((await a).status, 200);
    assert.equal(sent.length, 1);
  } finally { c.cleanup(); }
});

test('config from env: needs mint + ATA; rate default 1000; refuses mainnet RPC', () => {
  assert.equal(x402ConfigFromEnv({}), null);
  const cfg = x402ConfigFromEnv({ AGG_USDC_MINT: MINT, AGG_USDC_ATA: PAY_TO });
  assert.equal(cfg.bsPerUsdc, '1000'); assert.equal(cfg.decimals, 6); assert.equal(cfg.mint, MINT);
  assert.throws(() => x402ConfigFromEnv({ AGG_USDC_MINT: 'not-a-key', AGG_USDC_ATA: PAY_TO }), /AGG_USDC_MINT/);
  assert.throws(() => rpcSender({ rpcUrl: 'https://api.mainnet-beta.solana.com' }), /mainnet/i);
});

test('rpcSender: sendTransaction + confirm; RPC error -> landed:false; tx error -> landed:false', async () => {
  const tx = payTx();
  const sig = tx.signature;
  const calls = [];
  let status = { confirmationStatus: 'confirmed', err: null };
  let sendErr = null;
  const fetchImpl = async (_url, init) => {
    const req = JSON.parse(init.body); calls.push(req.method);
    if (req.method === 'sendTransaction') {
      assert.equal(req.params[1].encoding, 'base64');
      return { json: async () => (sendErr ? { error: { message: sendErr } } : { result: sig }) };
    }
    return { json: async () => ({ result: { value: [status] } }) };
  };
  const send = rpcSender({ rpcUrl: 'http://127.0.0.1:8899', fetchImpl, pollMs: 1, timeoutMs: 200 });
  assert.equal(await send(tx.bytes), sig);
  sendErr = 'Blockhash not found';
  await assert.rejects(send(tx.bytes), (e) => e.landed === false);
  sendErr = null; status = { confirmationStatus: 'confirmed', err: { InstructionError: [0, 'Custom'] } };
  await assert.rejects(send(tx.bytes), (e) => e.landed === false);
  status = null;
  await assert.rejects(send(tx.bytes), (e) => e.landed !== false);
  assert.ok(calls.includes('getSignatureStatuses'));
});

test('HTTP route POST /x402/settle/:id only with AGG_MOCK=1; 402 carries the resource URL; 200 carries X-PAYMENT-RESPONSE', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'psms-'));
  const app = buildApp({ dataDir: join(dir, 'data'), configDir: join(dir, 'cfg'), executorKind: 'fake', log: () => {} });
  const sent = [];
  const send = async (bytes) => { sent.push(bytes); return S.b58encode(parseTransaction(bytes).signatures[0]); };
  const x402 = { mint: MINT, payTo: PAY_TO, decimals: 6, network: 'solana-localnet', bsPerUsdc: '1000', send };
  const off = createServer(app, { aggMock: false, x402 });
  const on = createServer(app, { aggMock: true, x402 });
  await new Promise((r) => off.listen(0, '127.0.0.1', r));
  await new Promise((r) => on.listen(0, '127.0.0.1', r));
  try {
    await bill(app.billing, 'agg-1', 1000);
    const urlOff = `http://127.0.0.1:${off.address().port}/x402/settle/agg-1`;
    assert.equal((await fetch(urlOff, { method: 'POST' })).status, 404);
    const url = `http://127.0.0.1:${on.address().port}/x402/settle/agg-1`;
    const r = await fetch(url, { method: 'POST' });
    assert.equal(r.status, 402);
    const req = await r.json();
    assert.equal(req.accepts[0].resource, url);
    const ok = await fetch(url, { method: 'POST', headers: { 'X-PAYMENT': header(payTx({ memo: 'x402:agg-1' })) } });
    assert.equal(ok.status, 200);
    assert.equal(unb64(ok.headers.get('x-payment-response')).success, true);
    assert.equal((await fetch(url, { method: 'POST' })).status, 409);
    assert.equal((await fetch(`http://127.0.0.1:${on.address().port}/x402/settle/${'x'.repeat(65)}`, { method: 'POST' })).status, 404);
    assert.equal(sent.length, 1);
  } finally {
    await new Promise((r) => off.close(r)); await new Promise((r) => on.close(r));
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- review agy-x402 (2026-11-28): no permanent lock, no double charge on "already processed" ----
test('review #1: an uncertain payment that LANDED is settled on the next request (no second payment)', async () => {
  let st = 'unknown';
  const c = setup({ send: async () => { throw new Error('confirm timeout'); }, status: async () => st });
  try {
    await bill(c.ledger, 'm1', 1000);
    assert.equal((await c.settler.handle({ messageId: 'm1', resource: RES, paymentHeader: header(payTx()) })).status, 502);
    assert.equal((await c.settler.handle({ messageId: 'm1', resource: RES })).body.error, 'SETTLE_UNCERTAIN', 'still unknown: locked');
    st = 'landed';
    const r = await c.settler.handle({ messageId: 'm1', resource: RES });
    assert.equal(r.status, 409); assert.equal(r.body.error, 'ALREADY_SETTLED'); assert.ok(r.body.settled_tx);
  } finally { c.cleanup(); }
});

test('review #1: an uncertain payment that FAILED or EXPIRED is released (attacker cannot brick a message)', async () => {
  let t = 0, st = 'unknown', mode = 'timeout';
  const c = setup({ send: async (bytes) => { if (mode === 'timeout') throw new Error('confirm timeout'); return S.b58encode(parseTransaction(bytes).signatures[0]); }, status: async () => st, nowMs: () => t });
  try {
    await bill(c.ledger, 'm1', 1000); await bill(c.ledger, 'm2', 1000);
    await c.settler.handle({ messageId: 'm1', resource: RES, paymentHeader: header(payTx()) });
    st = 'failed'; mode = 'ok';
    assert.equal((await c.settler.handle({ messageId: 'm1', resource: RES, paymentHeader: header(payTx()) })).status, 200, 'failed -> released -> a real payment settles');
    st = 'unknown'; mode = 'timeout';
    await c.settler.handle({ messageId: 'm2', resource: RES, paymentHeader: header(payTx({ memo: 'x402:m2' })) });
    t = 200_000; mode = 'ok';
    assert.equal((await c.settler.handle({ messageId: 'm2', resource: RES, paymentHeader: header(payTx({ memo: 'x402:m2' })) })).status, 200, 'unknown after the TTL -> released');
  } finally { c.cleanup(); }
});

test('review #2: "already processed" + the verified tx landed -> settled, never asked to pay twice', async () => {
  const c = setup({ send: async () => { throw Object.assign(new Error('ALREADY_PROCESSED'), { alreadyProcessed: true, landed: false }); }, status: async () => 'landed' });
  try {
    await bill(c.ledger, 'm1', 1000);
    const r = await c.settler.handle({ messageId: 'm1', resource: RES, paymentHeader: header(payTx()) });
    assert.equal(r.status, 200); assert.ok(r.headers['X-PAYMENT-RESPONSE']);
  } finally { c.cleanup(); }
});

test('review #3: a surely-failed tx is not kept in the replay set forever', async () => {
  let mode = 'reject';
  const c = setup({ send: async (bytes) => { if (mode === 'reject') throw Object.assign(new Error('blockhash not found'), { landed: false }); return S.b58encode(parseTransaction(bytes).signatures[0]); } });
  try {
    await bill(c.ledger, 'm1', 1000);
    const tx = payTx();
    assert.equal((await c.settler.handle({ messageId: 'm1', resource: RES, paymentHeader: header(tx) })).body.error, 'SETTLE_FAILED');
    mode = 'ok';
    assert.equal((await c.settler.handle({ messageId: 'm1', resource: RES, paymentHeader: header(tx) })).status, 200, 'same bytes retried after a definite failure');
  } finally { c.cleanup(); }
});
