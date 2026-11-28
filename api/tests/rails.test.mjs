import test from "node:test";
import assert from "node:assert/strict";
import { web3, KIND, ixDisc } from "../src/program-contract.mjs";
import { createOperator, creditLedger } from "../src/operator.mjs";
import { solanaDirectRail } from "../src/rails/solana-direct.mjs";
import { cocoUsdcRail, TRANSFER_TOPIC } from "../src/rails/coco-usdc.mjs";
import { providerBsRail } from "../src/rails/provider-bs.mjs";
import { bridgeProviderRail } from "../src/rails/bridge-provider.mjs";
import { pollarRail } from "../src/rails/pollar.mjs";
import { signWebhook } from "../src/hmac.mjs";
import { chain, fakeRelayer, NOW, SOL_OWNER, EVM_OWNER, OPERATOR, RELAYER } from "./fixtures.mjs";

const sol = SOL_OWNER.publicKey.toBase58();
const nowS = () => NOW;
const rejects = (p, code) => assert.rejects(p, (e) => { assert.equal(e.code, code); return true; });
const simOperator = (reader = chain()) => createOperator({ keypair: OPERATOR, reader, live: false });
const noOperator = (reader = chain()) => createOperator({ keypair: null, reader });

test("operator: SIMULATED by default, idempotent by rail_ref, LIVE sends once, disabled without key", async () => {
  const reader = chain();
  const op = simOperator(reader);
  assert.equal(op.status().mode, "SIMULATED");
  const ref = Buffer.alloc(32, 1);
  const a = await op.credit({ rail: "t", owner: sol, kind: 0, fares: 5, ref });
  assert.equal(a.simulated, true); assert.equal(a.duplicate, false);
  const b = await op.credit({ rail: "t", owner: sol, kind: 0, fares: 5, ref });
  assert.equal(b.duplicate, true);
  const sent = [];
  const live = createOperator({ keypair: OPERATOR, reader, live: true, send: async (tx) => { sent.push(tx); return "livesig"; } });
  const c = await live.credit({ rail: "t", owner: EVM_OWNER, kind: 1, fares: 25, ref });
  assert.equal(c.signature, "livesig"); assert.equal(c.simulated, false);
  await live.credit({ rail: "t", owner: EVM_OWNER, kind: 1, fares: 25, ref });
  assert.equal(sent.length, 1, "same rail_ref never sent twice");
  assert.deepEqual(Buffer.from(sent[0].message.compiledInstructions[0].data).subarray(0, 8), ixDisc("credit_pack"));
  assert.match(noOperator().status().reason, /^disabled: missing operator key/);
  await rejects(noOperator().credit({ rail: "t", owner: sol, kind: 0, fares: 1, ref }), "OPERATOR_DISABLED");
  await rejects(op.credit({ rail: "t", owner: sol, kind: 0, fares: 101, ref: Buffer.alloc(32, 2) }), "BAD_FARES");
});

test("credit ledger persists across restarts (JSONL)", async (t) => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const dir = mkdtempSync(`${tmpdir()}/papi-`);
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = `${dir}/rail-credits.jsonl`;
  const op1 = createOperator({ keypair: OPERATOR, reader: chain(), ledger: creditLedger(file) });
  await op1.credit({ rail: "t", owner: sol, kind: 0, fares: 2, ref: Buffer.alloc(32, 3) });
  const op2 = createOperator({ keypair: OPERATOR, reader: chain(), ledger: creditLedger(file) });
  assert.equal((await op2.credit({ rail: "t", owner: sol, kind: 0, fares: 2, ref: Buffer.alloc(32, 3) })).duplicate, true);
});

test("solana-direct: buy_pack tx with relayer fee payer and on-chain quote; stale rate refused", async () => {
  const rail = solanaDirectRail({ reader: chain(), relayer: fakeRelayer() });
  assert.equal(rail.status().enabled, true);
  const o = await rail.order({ owner: sol, fares: 25 });
  assert.equal(o.quote.total_units, "137500000");
  assert.equal(o.quote.usdc, "137,50");
  const tx = web3.VersionedTransaction.deserialize(Buffer.from(o.tx, "base64"));
  assert.equal(tx.message.staticAccountKeys[0].toBase58(), RELAYER.publicKey.toBase58());
  assert.deepEqual(Buffer.from(tx.message.compiledInstructions[0].data).subarray(0, 8), ixDisc("buy_pack"));
  const noRelayer = solanaDirectRail({ reader: chain(), relayer: fakeRelayer({ enabled: false }) });
  assert.match(noRelayer.status().mode, /missing RELAYER_URL/);
  assert.equal(web3.VersionedTransaction.deserialize(Buffer.from((await noRelayer.order({ owner: sol, fares: 1 })).tx, "base64")).message.staticAccountKeys[0].toBase58(), sol);
  await rejects(solanaDirectRail({ reader: chain({ rateAge: 4000 }), relayer: fakeRelayer() }).order({ owner: sol, fares: 1 }), "RATE_STALE");
  await rejects(rail.order({ owner: EVM_OWNER, fares: 1 }), "BAD_KIND");
  await rejects(rail.order({ owner: sol, fares: 1, price: 1 }), "CLIENT_AMOUNT_REJECTED");
});

function fakeEvm(logs) {
  const calls = [];
  return { calls, rpc: async (method, params) => { calls.push([method, params]); if (method === "eth_blockNumber") return "0x100"; if (method === "eth_getLogs") return logs(params[0]); throw new Error(method); } };
}

test("coco-usdc: disabled states", () => {
  assert.match(cocoUsdcRail({ reader: chain(), operator: simOperator() }).status().reason, /^disabled: missing COCO_DEPOSIT_ADDRESS/);
  assert.match(cocoUsdcRail({ reader: chain(), operator: noOperator(), depositAddress: `0x${"1".repeat(40)}` }).status().reason, /^disabled: missing operator key/);
  assert.match(cocoUsdcRail({ reader: chain(), operator: simOperator(), depositAddress: `0x${"1".repeat(40)}`, network: "mainnet" }).status().reason, /unknown COCO_NETWORK/);
});

test("coco-usdc: tagged amount -> Transfer log to the deposit address -> one SIMULATED credit_pack", async () => {
  const dep = `0x${"d".repeat(40)}`;
  let order;
  const evm = fakeEvm(() => [
    { transactionHash: "0xaaa", logIndex: "0x1", data: `0x${(5_500_000n * 3n + 999_999n).toString(16)}` }, // unrelated amount
    { transactionHash: "0xbbb", logIndex: "0x2", data: `0x${BigInt(order.expected_units).toString(16)}` },
  ]);
  const rail = cocoUsdcRail({ reader: chain(), operator: simOperator(), depositAddress: dep, rpc: evm.rpc, nowS });
  assert.match(rail.status().mode, /SIMULATED/);
  order = await rail.order({ owner: EVM_OWNER, fares: 3 });
  assert.ok(BigInt(order.expected_units) > 16_500_000n && BigInt(order.expected_units) < 16_501_000n);
  const r = await rail.poll();
  assert.equal(r.credited.length, 1);
  assert.equal(r.credited[0].simulated, true);
  assert.equal(r.unmatched, 1);
  assert.equal(rail.getOrder(order.id).status, "credited");
  const [, [filter]] = evm.calls.find(([m]) => m === "eth_getLogs");
  assert.equal(filter.topics[0], TRANSFER_TOPIC);
  assert.ok(TRANSFER_TOPIC.startsWith("0xddf252ad1be2c89b") && TRANSFER_TOPIC.endsWith("f523b3ef"), "ERC-20 Transfer topic");
  assert.equal(filter.topics[2], `0x${"0".repeat(24)}${"d".repeat(40)}`);
  assert.equal(filter.toBlock, `0x${(0x100 - 3).toString(16)}`, "waits confirmations");
  assert.equal((await rail.poll()).credited.length, 0, "no open orders -> nothing credited twice");
});

test("provider-bs: disabled without secret; order in Bs -> signed confirm -> credit once; bad signature refused", async () => {
  assert.match(providerBsRail({ reader: chain(), operator: simOperator() }).status().reason, /^disabled: missing PROVIDER_WEBHOOK_SECRET/);
  const secret = "prov_test";
  const rail = providerBsRail({ reader: chain(), operator: simOperator(), secret, nowS });
  const o = await rail.order({ owner: sol, fares: 25 });
  assert.equal(o.monto_bs, "Bs 5.500,00");
  const raw = Buffer.from(JSON.stringify({ order_id: o.id, status: "confirmed", bank_ref: "000123456789" }));
  await rejects(rail.webhook(raw, signWebhook({ secret: "wrong", raw, nowSec: NOW })), "BAD_SIGNATURE");
  await rejects(rail.webhook(raw, signWebhook({ secret, raw, nowSec: NOW - 400 })), "BAD_SIGNATURE");
  const ok = await rail.webhook(raw, signWebhook({ secret, raw, nowSec: NOW }));
  assert.equal(ok.credit.fares, 25);
  assert.equal(rail.getOrder(o.id).bank_ref_hash.length, 16);
  assert.ok(!JSON.stringify(rail.getOrder(o.id)).includes("000123456789"), "raw bank reference not kept");
  const again = await rail.webhook(raw, signWebhook({ secret, raw, nowSec: NOW }));
  assert.equal(again.duplicate, true);
});

test("bridge-provider: disabled without secret; signed webhook credits once per provider_ref", async () => {
  assert.match(bridgeProviderRail({ operator: simOperator() }).status().reason, /^disabled: missing BRIDGE_WEBHOOK_SECRET/);
  const secret = "bridge_test";
  const rail = bridgeProviderRail({ operator: simOperator(), secret, nowS });
  const raw = Buffer.from(JSON.stringify({ provider_ref: "bp-001", owner: EVM_OWNER, kind: 1, fares: 10 }));
  const a = await rail.webhook(raw, signWebhook({ secret, raw, nowSec: NOW }));
  assert.equal(a.credit.duplicate, false);
  const b = await rail.webhook(raw, signWebhook({ secret, raw, nowSec: NOW }));
  assert.equal(b.credit.duplicate, true);
  const tampered = Buffer.from(raw.toString().replace('"fares":10', '"fares":99'));
  await rejects(rail.webhook(tampered, signWebhook({ secret, raw, nowSec: NOW })), "BAD_SIGNATURE");
  const bad = Buffer.from(JSON.stringify({ provider_ref: "bp-002", owner: EVM_OWNER, kind: 1, fares: 1000 }));
  await rejects(rail.webhook(bad, signWebhook({ secret, raw: bad, nowSec: NOW })), "BAD_FARES");
});

test("pollar: disabled states; checkout link; confirm verifies amount and blocks signature reuse", async () => {
  assert.match(pollarRail({ reader: chain(), operator: simOperator() }).status().reason, /^disabled: missing POLLAR_PUBLISHABLE_KEY/);
  assert.match(pollarRail({ reader: chain(), operator: simOperator(), publishableKey: "sec_x", checkoutUrl: "https://x" }).status().reason, /devnet publishable key/);
  assert.match(pollarRail({ reader: chain(), operator: simOperator(), publishableKey: "pub_testnet_x" }).status().reason, /missing POLLAR_CHECKOUT_URL/);
  const paid = new Map();
  const verifyTx = async ({ signature, owner }) => { assert.equal(owner, OPERATOR.publicKey.toBase58()); return paid.get(signature) ?? { ok: false }; };
  const rail = pollarRail({ reader: chain(), operator: simOperator(), verifyTx, publishableKey: "pub_testnet_x", checkoutUrl: "https://pay.example/checkout", nowS });
  const o = await rail.order({ owner: sol, fares: 2 });
  assert.match(o.checkout_url, /dest=.*amount=11000000/);
  const sigA = "3".repeat(88), sigB = "4".repeat(88);
  paid.set(sigA, { ok: true, amount_units: "10999999" });
  await rejects(rail.confirm({ order_id: o.id, signature: sigA }), "PAYMENT_NOT_FOUND");
  paid.set(sigB, { ok: true, amount_units: "11000000" });
  const ok = await rail.confirm({ order_id: o.id, signature: sigB });
  assert.equal(ok.credit.fares, 2);
  const o2 = await rail.order({ owner: sol, fares: 2 });
  await rejects(rail.confirm({ order_id: o2.id, signature: sigB }), "SIGNATURE_REUSED");
});
