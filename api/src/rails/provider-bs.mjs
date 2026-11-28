// Rail c) local provider ramp in bolívares (Pago Móvil), concept from pago-local open_deposit/confirm_deposit:
//   order (fares -> Bs amount at fare_bs) -> rider pays the provider by Pago Móvil -> provider's signed webhook confirms
//   -> operator credit_pack (backing USDC from the operator/provider float). 30-minute order timeout.
import { railRef } from "../operator.mjs";
import { verifyWebhook } from "../hmac.mjs";
import { ApiError } from "../intents.mjs";
import { configPda, decodeAccount } from "../program-contract.mjs";
import { formatBs } from "../pricing.mjs";
import { validateOrderInput, disabled, requireEnabled } from "./index.mjs";
import { orderBook } from "./orders.mjs";
import { createHash } from "node:crypto";

export function providerBsRail({ reader, operator, secret = process.env.PROVIDER_WEBHOOK_SECRET, payInfo = process.env.PROVIDER_PAGO_MOVIL || null, nowS = () => Math.floor(Date.now() / 1000) } = {}) {
  const book = orderBook({ nowS });
  const rail = {
    id: "provider-bs", label: "Pago Móvil en bolívares (proveedor local)",
    status() {
      if (!secret) return disabled("missing PROVIDER_WEBHOOK_SECRET (provider account)");
      const op = operator.status();
      if (!op.enabled) return disabled(op.reason.replace(/^disabled: /, ""));
      return { enabled: true, mode: op.mode === "LIVE" ? "LIVE" : "SIMULATED (credit_pack not sent)" };
    },
    async order(input) {
      requireEnabled(rail);
      const { owner, kind, fares } = validateOrderInput(input);
      const c = await reader.getAccountData(configPda().toBase58());
      if (!c) throw new ApiError("NO_CONFIG", 503, "program config not found on chain");
      const cents = BigInt(decodeAccount("Config", c).fare_bs_cents) * BigInt(fares);
      const o = book.create({ rail: "provider-bs", owner, kind, fares, amount_bs_cents: cents.toString() });
      return { ...o, monto_bs: `Bs ${formatBs(cents)}`, pagar_a: payInfo ?? "(datos de Pago Móvil del proveedor: falta PROVIDER_PAGO_MOVIL)",
        concepto: `PASAJE ${o.id}`, vence_en_min: 30 };
    },
    /** body {order_id, status:"confirmed"|"rejected", bank_ref} signed with Pasaje-Signature. */
    async webhook(raw, header) {
      requireEnabled(rail);
      const v = verifyWebhook({ header, raw, secret, nowSec: nowS() });
      if (!v.ok) throw new ApiError("BAD_SIGNATURE", 401, v.why);
      let body; try { body = JSON.parse(Buffer.from(raw).toString("utf8")); } catch { throw new ApiError("BAD_JSON", 400, "bad json"); }
      const o = book.get(String(body.order_id ?? ""));
      if (!o) throw new ApiError("ORDER_NOT_FOUND", 404, "order not found");
      if (o.status === "credited") return { ok: true, duplicate: true, order: o.id, credit: o.credit };
      if (o.status !== "open") throw new ApiError("ORDER_CLOSED", 409, `order is ${o.status}`);
      if (body.status === "rejected") { o.status = "rejected"; return { ok: true, order: o.id, status: "rejected" }; }
      if (body.status !== "confirmed") throw new ApiError("BAD_STATUS", 400, "status must be confirmed|rejected");
      const res = await operator.credit({ rail: "provider-bs", owner: o.owner, kind: o.kind, fares: o.fares, ref: railRef("provider-bs", o.id) });
      o.status = "credited"; o.credit = res;
      o.bank_ref_hash = body.bank_ref ? createHash("sha256").update(String(body.bank_ref)).digest("hex").slice(0, 16) : null; // never the raw reference
      return { ok: true, order: o.id, credit: res };
    },
    getOrder: (id) => book.get(id),
  };
  return rail;
}
