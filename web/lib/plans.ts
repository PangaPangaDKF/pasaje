// Fare plans offered in the "Comprar plan" sheet. Only the COUNT is chosen here; the price is always the API quote
// (on-chain BCV rate, fixed at purchase). Any client amount would be refused by the API (CLIENT_AMOUNT_REJECTED).
export const PLANS = [
  { fares: 10, label: "Semana", hint: "ida y vuelta, 5 días" },
  { fares: 25, label: "Quincena", hint: "el más usado", featured: true },
  { fares: 50, label: "Mes", hint: "para todo el mes" },
] as const;

export const DEFAULT_RAIL = "solana-direct";

/** Rails list for the sheet: solana-direct first; anything disabled is shown as "próximamente" with its reason. */
export function railChoices(rails: { id: string; label: string; enabled: boolean; reason?: string }[]) {
  const sorted = [...rails].sort((a, b) => (a.id === DEFAULT_RAIL ? -1 : b.id === DEFAULT_RAIL ? 1 : 0));
  return sorted.map((r) => ({
    id: r.id,
    label: r.label,
    // In this MVP only the direct Solana rail is wired in the web; others stay "próximamente" even if enabled server-side.
    selectable: r.id === DEFAULT_RAIL && r.enabled,
    badge: r.id === DEFAULT_RAIL ? (r.enabled ? "recomendado" : "no disponible") : "próximamente",
    reason: r.enabled ? undefined : r.reason,
  }));
}
