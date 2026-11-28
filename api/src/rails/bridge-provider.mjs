// Rail d) bridge provider that pays the pack/fare on the rider's behalf (generic signed webhook):
//   body {provider_ref, owner, kind, fares} -> operator credit_pack, idempotent by provider_ref.
// The provider pre-funds the operator's USDC float off-chain; the backing still moves in credit_pack (R4).
import { railRef } from "../operator.mjs";
import { verifyWebhook } from "../hmac.mjs";
import { ApiError } from "../intents.mjs";
import { validateOrderInput, disabled, requireEnabled } from "./index.mjs";

export function bridgeProviderRail({ operator, secret = process.env.BRIDGE_WEBHOOK_SECRET, nowS = () => Math.floor(Date.now() / 1000) } = {}) {
  const rail = {
    id: "bridge-provider", label: "Proveedor puente (paga por ti)",
    status() {
      if (!secret) return disabled("missing BRIDGE_WEBHOOK_SECRET (bridge provider account)");
      const op = operator.status();
      if (!op.enabled) return disabled(op.reason.replace(/^disabled: /, ""));
      return { enabled: true, mode: op.mode === "LIVE" ? "LIVE" : "SIMULATED (credit_pack not sent)" };
    },
    async order(input) {
      requireEnabled(rail);
      const v = validateOrderInput(input);
      return { rail: "bridge-provider", ...v, next: "the provider confirms by POST /rails/bridge-provider/webhook (signed)" };
    },
    async webhook(raw, header) {
      requireEnabled(rail);
      const ok = verifyWebhook({ header, raw, secret, nowSec: nowS() });
      if (!ok.ok) throw new ApiError("BAD_SIGNATURE", 401, ok.why);
      let body; try { body = JSON.parse(Buffer.from(raw).toString("utf8")); } catch { throw new ApiError("BAD_JSON", 400, "bad json"); }
      const ref = String(body.provider_ref ?? "");
      if (!/^[\w.:-]{4,128}$/.test(ref)) throw new ApiError("BAD_REF", 400, "provider_ref 4..128 chars [A-Za-z0-9_.:-]");
      const v = validateOrderInput({ owner: body.owner, kind: body.kind, fares: body.fares });
      const res = await operator.credit({ rail: "bridge-provider", ...v, ref: railRef("bridge-provider", ref) });
      return { ok: true, provider_ref: ref, credit: res };
    },
  };
  return rail;
}
