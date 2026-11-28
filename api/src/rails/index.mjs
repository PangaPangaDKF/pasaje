// Rail adapter interface. Every rail is one object:
//   id, label                        stable id ("solana-direct") and Spanish label
//   status() -> { enabled, mode?, reason? }   enabled:false ALWAYS carries "disabled: missing X" (R8: no fake success)
//   order(input) -> order             start a purchase of N fares for an owner (validated server-side)
//   webhook?(raw, header) -> result   provider confirmation (HMAC Pasaje-Signature), idempotent by rail_ref
//   confirm?(input) -> result         client-driven confirmation (Pollar: tx signature)
//   poll?() -> result                 watcher tick (Coco USDC deposits)
// Credits always go through operator.credit (credit_pack moves backing USDC in the same ix: R4).
import { KIND, ownerToBytes32, kindOf } from "../program-contract.mjs";
import { ApiError } from "../intents.mjs";

export const MAX_FARES_PER_ORDER = 100;
export const ORDER_TTL_S = 30 * 60;

export function validateOrderInput(input) {
  const owner = input?.owner;
  const kind = input?.kind ?? kindOf(owner);
  const fares = input?.fares;
  for (const f of ["amount", "price", "price_per_fare", "total"]) if (input && f in input) throw new ApiError("CLIENT_AMOUNT_REJECTED", 400, `"${f}" is computed by the server`);
  if (kind !== KIND.SOLANA && kind !== KIND.EVM) throw new ApiError("BAD_KIND", 400, "kind must be 0 or 1");
  if (!Number.isInteger(fares) || fares < 1 || fares > MAX_FARES_PER_ORDER) throw new ApiError("BAD_FARES", 400, `fares must be an integer 1..${MAX_FARES_PER_ORDER}`);
  try { ownerToBytes32(owner, kind); } catch (e) { throw new ApiError(e.code, 400, e.message); }
  return { owner: kind === KIND.EVM ? owner.toLowerCase() : owner, kind, fares };
}

export const disabled = (reason) => ({ enabled: false, reason: `disabled: ${reason}` });
export const requireEnabled = (rail) => {
  const st = rail.status();
  if (!st.enabled) throw new ApiError("RAIL_DISABLED", 503, st.reason);
  return st;
};

export function createRailRegistry(rails) {
  const byId = new Map(rails.map((r) => [r.id, r]));
  return {
    get: (id) => byId.get(id) ?? null,
    list: () => rails.map((r) => ({ id: r.id, label: r.label, ...r.status() })),
  };
}
