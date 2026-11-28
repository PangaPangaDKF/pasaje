// Notifier SSE "pasaje" payload -> the driver's green card. Pure: no DOM, testable.
import { formatUsdc } from "./format.ts";

export interface FarePayload {
  key: string;
  signature: string;
  name?: string;
  unit: string;
  unit_name?: string;
  pass?: string;
  rider?: string;
  fares: string | number;
  amount?: string;
  amount_usdc?: string;
  hora?: string;
  confirmed_at: string;
}

export interface FareCard {
  key: string;
  title: string;
  unitName: string;
  faresText: string;
  amountUsdc: string;
  amountUnits: string; // USDC base units ("0" when unknown)
  alias: string;
  confirmedAtMs: number;
  signature: string;
  verified: boolean; // true only for a real chain event (the notifier saw it in confirmed program logs)
  verifiedText: string;
}

export function parseFarePayload(data: string): FarePayload | null {
  let p: unknown;
  try {
    p = JSON.parse(data);
  } catch {
    return null;
  }
  if (!p || typeof p !== "object") return null;
  const o = p as Record<string, unknown>;
  if (typeof o.key !== "string" || typeof o.signature !== "string" || typeof o.unit !== "string" || typeof o.confirmed_at !== "string") return null;
  if (o.name !== undefined && o.name !== "FarePaid") return null;
  const n = Number(o.fares);
  if (!Number.isInteger(n) || n < 1) return null;
  if (Number.isNaN(Date.parse(o.confirmed_at))) return null;
  return o as unknown as FarePayload;
}

export function toFareCard(p: FarePayload, opts: { simulated: boolean }): FareCard {
  const n = Number(p.fares);
  const amountUsdc = p.amount_usdc ?? (p.amount ? formatUsdc(p.amount) : "");
  const alias = p.rider ?? (p.pass ? `${p.pass.slice(0, 4)}…${p.pass.slice(-4)}` : "pasajero");
  return {
    key: p.key,
    title: n === 1 ? "Pasaje recibido" : `${n} pasajes recibidos`,
    unitName: p.unit_name ?? "",
    faresText: `${n} ${n === 1 ? "pasaje" : "pasajes"}`,
    amountUsdc,
    amountUnits: p.amount && /^\d+$/.test(p.amount) ? p.amount : "0",
    alias,
    confirmedAtMs: Date.parse(p.confirmed_at),
    signature: p.signature,
    verified: !opts.simulated,
    verifiedText: opts.simulated ? "Simulado · modo demo (no es una transacción real)" : "✓ verificado en Solana",
  };
}

/** "hace 2 s" / "hace 3 min" / "hace 2 h" */
export function agoText(fromMs: number, nowMs: number): string {
  const s = Math.max(0, Math.floor((nowMs - fromMs) / 1000));
  if (s < 60) return `hace ${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `hace ${m} min`;
  return `hace ${Math.floor(m / 60)} h`;
}

/** Add a card at the top, ignoring duplicates (SSE reconnects may replay), cap the list. */
export function addCard(list: FareCard[], card: FareCard, max = 50): FareCard[] {
  if (list.some((c) => c.key === card.key)) return list;
  return [card, ...list].slice(0, max);
}

/** Totals for the list (today's cards): fares and USDC base units. */
export function totals(list: FareCard[]): { fares: number; usdcUnits: bigint } {
  let fares = 0;
  let usdc = 0n;
  for (const c of list) {
    fares += Number(c.faresText.split(" ")[0]);
    usdc += BigInt(c.amountUnits);
  }
  return { fares, usdcUnits: usdc };
}
