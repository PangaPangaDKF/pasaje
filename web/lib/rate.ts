// Live dollar rate on the home + rate alerts (owner 2026-11-28: "te notifica cuando baja y sube"). Pure helpers.
export interface RateSide { bs_per_usd: number; texto: string; updated_at: string | null }
export interface Rates { oficial: RateSide; mercado: RateSide; source?: string; fetched_at?: string; warning?: string }
export interface RateAlert { at: string; fuente: "mercado" | "oficial"; direction: "sube" | "baja"; change_pct: number; text: string }
export interface RateSub { owner: string; pct: number; fuente: "mercado" | "oficial"; baseline: number; inbox: RateAlert[] }

/** "Dólar hoy: 1.087,65 Bs · BCV 926,36 Bs" (null when no rate). */
export function rateLine(r: Rates | null | undefined): string | null {
  if (!r?.mercado?.texto || !r?.oficial?.texto) return null;
  return `Dólar hoy: ${r.mercado.texto} · BCV ${r.oficial.texto}`;
}

/** Alerts newer than the last one already shown (inbox is newest first). */
export function newAlerts(inbox: RateAlert[] | undefined, lastSeenAt: string | null): RateAlert[] {
  if (!inbox?.length) return [];
  if (!lastSeenAt) return inbox.slice(0, 1);
  return inbox.filter((a) => a.at > lastSeenAt);
}

export function alertButtonText(sub: RateSub | null): string {
  return sub ? `🔔 Aviso activo: ±${String(sub.pct).replace(".", ",")} % · Quitar` : "🔔 Avísame si el dólar cambia";
}
