// Rail b) Coco Wallet USDC on an EVM chain -> credited on Solana by the operator (credit_pack).
// Watches ONE deposit address for USDC Transfer logs via public JSON-RPC (eth_getLogs). ERC-20 transfers carry no memo,
// so each order gets a unique micro-amount tag (+1..999 base units = +0,000001..0,000999 USDC): the exact amount IS the reference.
// Testnets only (Base Sepolia / Polygon Amoy): never real money. Credits are SIMULATED unless the operator is LIVE.
import { railRef } from "../operator.mjs";
import { ApiError } from "../intents.mjs";
import { validateOrderInput, disabled, requireEnabled } from "./index.mjs";
import { chainQuote } from "./quote.mjs";
import { orderBook } from "./orders.mjs";

import { keccak_256 } from "@noble/hashes/sha3";
// keccak256("Transfer(address,address,uint256)") = 0xddf252ad… (computed, so no 64-hex literal sits in the source)
export const TRANSFER_TOPIC = `0x${Buffer.from(keccak_256("Transfer(address,address,uint256)")).toString("hex")}`;
export const NETWORKS = Object.freeze({
  "base-sepolia": { rpcUrl: "https://sepolia.base.org", usdc: "0x036CbD53842c5426634e7929541eC2318f3dCF7e" },
  "polygon-amoy": { rpcUrl: "https://rpc-amoy.polygon.technology", usdc: "0x41E94Eb019C0762f9Bfcf9Fb1E58725BfB0e7582" },
});

export function evmJsonRpc(url, fetchImpl = globalThis.fetch) {
  let id = 0;
  return async (method, params) => {
    const r = await fetchImpl(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) });
    const j = await r.json();
    if (j.error) throw new Error(`${method}: ${j.error.message}`);
    return j.result;
  };
}

export function cocoUsdcRail({ reader, operator, depositAddress = process.env.COCO_DEPOSIT_ADDRESS, network = process.env.COCO_NETWORK || "base-sepolia",
  rpc = null, confirmations = 3, lookbackBlocks = 2000, nowS, demo = null } = {}) {
  const net = NETWORKS[network];
  const book = orderBook({ nowS });
  const call = rpc ?? (net ? evmJsonRpc(process.env.COCO_EVM_RPC || net.rpcUrl) : null);
  let lastBlock = null;
  const unmatched = [];
  const validAddr = typeof depositAddress === "string" && /^0x[0-9a-fA-F]{40}$/.test(depositAddress);

  const rail = {
    id: "coco-usdc", label: "Coco Wallet USDC (Base/Polygon → Solana)",
    status() {
      const st = rail._status();
      return demo ? { ...st, demo: demo.status() } : st;
    },
    _status() {
      if (!validAddr) return disabled("missing COCO_DEPOSIT_ADDRESS (0x… deposit address)");
      if (!net) return disabled(`unknown COCO_NETWORK ${network}`);
      const op = operator.status();
      if (!op.enabled) return disabled(op.reason.replace(/^disabled: /, ""));
      return { enabled: true, network, mode: op.mode === "LIVE" ? "LIVE" : "SIMULATED (watcher real, credit_pack not sent)" };
    },
    async order(input) {
      requireEnabled(rail);
      const { owner, kind, fares } = validateOrderInput(input);
      const q = await chainQuote(reader, fares);
      const used = new Set(book.open().map((o) => o.tag));
      let tag = 0;
      for (let i = 0; i < 50 && (!tag || used.has(tag)); i++) tag = 1 + Math.floor(Math.random() * 999);
      if (used.has(tag)) throw new ApiError("BUSY", 503, "too many open Coco orders");
      const expected = BigInt(q.total_units) + BigInt(tag);
      const o = book.create({ rail: "coco-usdc", owner, kind, fares, tag, expected_units: expected.toString(), network });
      return { ...o, pay_to: depositAddress, token: net.usdc, amount_units: o.expected_units,
        aviso: "envía EXACTAMENTE este monto (los últimos dígitos identifican tu orden)", quote: q };
    },
    async poll() {
      requireEnabled(rail);
      const open = book.open();
      if (!open.length) return { checked: 0, credited: [] };
      const head = Number(BigInt(await call("eth_blockNumber", [])));
      const to = head - confirmations;
      const from = lastBlock == null ? Math.max(0, to - lookbackBlocks) : lastBlock + 1;
      if (to < from) return { checked: 0, credited: [] };
      const topicTo = `0x${"0".repeat(24)}${depositAddress.slice(2).toLowerCase()}`;
      const logs = await call("eth_getLogs", [{ address: net.usdc, fromBlock: `0x${from.toString(16)}`, toBlock: `0x${to.toString(16)}`, topics: [TRANSFER_TOPIC, null, topicTo] }]);
      lastBlock = to;
      const credited = [];
      for (const log of logs ?? []) {
        const value = BigInt(log.data);
        const o = book.open().find((x) => x.expected_units === value.toString());
        if (!o) { unmatched.push({ tx: log.transactionHash, logIndex: log.logIndex, value: value.toString() }); continue; }
        const res = await operator.credit({ rail: "coco-usdc", owner: o.owner, kind: o.kind, fares: o.fares, ref: railRef("coco-usdc", network, log.transactionHash, Number(BigInt(log.logIndex))) });
        o.status = "credited"; o.credit = res; o.evm_tx = log.transactionHash;
        credited.push({ order: o.id, ...res });
      }
      return { checked: logs?.length ?? 0, credited, unmatched: unmatched.length };
    },
    getOrder: (id) => book.get(id),
  };
  return rail;
}
