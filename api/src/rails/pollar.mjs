// Rail e) Pollar checkout (pattern: pago-local/pollar — Pollar's sendPayment pays USDC on Solana devnet to a destination).
// order -> checkout link + destination = operator + exact amount; confirm {order_id, signature} -> verify the Solana tx
// moved >= that USDC to the operator -> credit_pack. One tx signature can credit only one order (rail_ref = signature).
import { railRef } from "../operator.mjs";
import { ApiError } from "../intents.mjs";
import { validateOrderInput, disabled, requireEnabled } from "./index.mjs";
import { chainQuote } from "./quote.mjs";
import { orderBook } from "./orders.mjs";

/** Real verifier: token balance delta of (owner, mint) in a confirmed tx. -> { ok, amount_units } */
export function solanaTransferVerifier(conn) {
  return async ({ signature, owner, mint }) => {
    const tx = await conn.getParsedTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    if (!tx || tx.meta?.err) return { ok: false, why: "tx not found or failed" };
    const pick = (arr) => (arr ?? []).filter((b) => b.owner === owner && b.mint === mint).reduce((s, b) => s + BigInt(b.uiTokenAmount.amount), 0n);
    const delta = pick(tx.meta.postTokenBalances) - pick(tx.meta.preTokenBalances);
    return { ok: delta > 0n, amount_units: delta.toString() };
  };
}

export function pollarRail({ reader, operator, verifyTx, publishableKey = process.env.POLLAR_PUBLISHABLE_KEY, checkoutUrl = process.env.POLLAR_CHECKOUT_URL, nowS } = {}) {
  const book = orderBook({ nowS });
  const rail = {
    id: "pollar", label: "Pollar checkout (email/Google → USDC Solana)",
    status() {
      if (!publishableKey) return disabled("missing POLLAR_PUBLISHABLE_KEY (Pollar dashboard account)");
      if (/^(sec_|pub_mainnet_)/.test(publishableKey)) return disabled("POLLAR_PUBLISHABLE_KEY must be a devnet publishable key (not sec_/mainnet)");
      if (!checkoutUrl) return disabled("missing POLLAR_CHECKOUT_URL (deployed pago-local/pollar style page)");
      if (!verifyTx) return disabled("missing Solana tx verifier");
      const op = operator.status();
      if (!op.enabled) return disabled(op.reason.replace(/^disabled: /, ""));
      return { enabled: true, mode: op.mode === "LIVE" ? "LIVE" : "SIMULATED (credit_pack not sent)" };
    },
    async order(input) {
      requireEnabled(rail);
      const { owner, kind, fares } = validateOrderInput(input);
      const q = await chainQuote(reader, fares);
      const destination = operator.publicKey.toBase58();
      const o = book.create({ rail: "pollar", owner, kind, fares, expected_units: q.total_units, mint: q.mint, destination });
      const u = new URL(checkoutUrl);
      u.searchParams.set("dest", destination); u.searchParams.set("amount", q.total_units); u.searchParams.set("mint", q.mint); u.searchParams.set("ref", o.id);
      return { ...o, checkout_url: u.toString(), quote: q };
    },
    async confirm({ order_id, signature } = {}) {
      requireEnabled(rail);
      const o = book.get(String(order_id ?? ""));
      if (!o) throw new ApiError("ORDER_NOT_FOUND", 404, "order not found");
      if (o.status === "credited") return { ok: true, duplicate: true, order: o.id, credit: o.credit };
      if (o.status !== "open") throw new ApiError("ORDER_CLOSED", 409, `order is ${o.status}`);
      if (typeof signature !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(signature)) throw new ApiError("BAD_SIGNATURE", 400, "signature must be a base58 tx signature");
      const v = await verifyTx({ signature, owner: o.destination, mint: o.mint });
      if (!v.ok || BigInt(v.amount_units ?? 0) < BigInt(o.expected_units)) throw new ApiError("PAYMENT_NOT_FOUND", 402, "no veo el pago completo en esa transacción");
      const res = await operator.credit({ rail: "pollar", owner: o.owner, kind: o.kind, fares: o.fares, ref: railRef("pollar", signature) });
      if (res.duplicate) throw new ApiError("SIGNATURE_REUSED", 409, "esa transacción ya acreditó otra orden");
      o.status = "credited"; o.credit = res;
      return { ok: true, order: o.id, credit: res };
    },
    getOrder: (id) => book.get(id),
  };
  return rail;
}
