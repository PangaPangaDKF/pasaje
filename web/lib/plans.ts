// Fare plans offered in the "Comprar plan" sheet. Only the COUNT is chosen here; the amount signed is ALWAYS the API
// quote (on-chain rate, fixed at purchase). Any client amount would be refused by the API (CLIENT_AMOUNT_REJECTED).
// Launch plan decided by the owner (2026-11-27): 5 USDC = 25 pasajes. `advertised` is display copy only.
export const PLANS = [{ fares: 25, label: "Plan de lanzamiento", advertised: "5 USDC = 25 pasajes", hint: "unos 200 Bs por pasaje", featured: true }] as const;

export const DEFAULT_RAIL = "solana-direct";
export const COCO_RAIL = "coco-usdc";

/** Rails list for the sheet. `preferred` is the rail this channel can use (solana-direct in a browser, coco-usdc in
 *  Coco); anything else, or anything disabled, is shown as "próximamente" with its reason. */
export function railChoices(rails: { id: string; label: string; enabled: boolean; reason?: string }[], preferred: string = DEFAULT_RAIL) {
  const sorted = [...rails].sort((a, b) => (a.id === preferred ? -1 : b.id === preferred ? 1 : 0));
  return sorted.map((r) => ({
    id: r.id,
    label: r.label,
    selectable: r.id === preferred && r.enabled,
    badge: r.id === preferred ? (r.enabled ? "recomendado" : "no disponible") : "próximamente",
    reason: r.enabled ? undefined : r.reason,
  }));
}

/** Big balance card copy: "Te quedan" / N / "pasajes". */
export function balanceLines(fares: string | number | bigint): { top: string; n: string; unit: string } {
  const v = BigInt(fares);
  return { top: "Te quedan", n: v.toString(), unit: v === 1n ? "pasaje" : "pasajes" };
}

/** After paying n fares from N: "Te quedan N−n" (never below zero; the chain is re-read afterwards). */
export function afterPay(faresBefore: string | number | bigint, paid = 1): string {
  const v = BigInt(faresBefore) - BigInt(paid);
  return (v < 0n ? 0n : v).toString();
}
