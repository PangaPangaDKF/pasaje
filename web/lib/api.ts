// The ONLY way the web talks to the chain: the Pasaje API and the notifier. No program instructions are built here.
import { PasajeError } from "./errors.ts";
import type { Quote } from "./format.ts";

export interface PassInfo {
  owner: string;
  kind: number;
  pass: string;
  exists: boolean;
  fares: string;
  mensaje: string;
  price_per_fare: string | null;
  price_per_fare_usdc?: string;
  rides_total: string;
}
export interface UnitInfo {
  unit: string;
  normalized_name: string;
  name: string;
  route: string;
  driver: string;
  active: boolean;
  rides_total: string;
}
export interface Rail {
  id: string;
  label: string;
  enabled: boolean;
  mode?: string;
  reason?: string;
}
export interface Health {
  ok: boolean;
  program: string;
  cluster: string;
  relayer: { enabled: boolean; reason?: string };
  operator: { enabled: boolean; mode?: string; reason?: string };
  rails: Rail[];
  simulated_chain?: boolean;
}
export interface PayIntent {
  unit: string;
  unit_name: string;
  fares: number;
  amount_usdc: string;
  fares_after: string;
  fee_payer: string;
  tx: string;
}
export interface BuyOrder {
  rail: string;
  owner: string;
  fares: number;
  quote: Quote;
  fee_payer: string;
  tx: string;
  next: string;
}
export interface RelayResult {
  signature?: string;
  explorer?: string;
  simulated?: boolean;
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** JSON call with honest failures: network error -> offline; non-2xx -> http with the API's {error, message}. */
export async function call<T>(base: string, path: string, init: RequestInit = {}, fetchImpl: FetchLike = fetch): Promise<T> {
  let r: Response;
  try {
    r = await fetchImpl(`${base}${path}`, {
      ...init,
      headers: init.body ? { "content-type": "application/json", ...(init.headers || {}) } : init.headers,
      cache: "no-store",
    });
  } catch (e) {
    throw new PasajeError("offline", "OFFLINE", e instanceof Error ? e.message : String(e));
  }
  let body: Record<string, unknown> = {};
  try {
    body = (await r.json()) as Record<string, unknown>;
  } catch {
    if (r.ok) throw new PasajeError("http", "BAD_RESPONSE", "respuesta no es JSON", r.status);
  }
  if (!r.ok) {
    const { error, message, ...extra } = body;
    throw new PasajeError("http", String(error || `HTTP_${r.status}`), String(message || ""), r.status, extra);
  }
  return body as T;
}

export function pasajeApi(base: string, fetchImpl: FetchLike = fetch) {
  const post = <T>(path: string, body: unknown) => call<T>(base, path, { method: "POST", body: JSON.stringify(body) }, fetchImpl);
  return {
    health: () => call<Health>(base, "/health", {}, fetchImpl),
    pass: (owner: string) => call<PassInfo>(base, `/pass/${encodeURIComponent(owner)}`, {}, fetchImpl),
    unit: (name: string) => call<UnitInfo>(base, `/units/${encodeURIComponent(name)}`, {}, fetchImpl),
    rails: () => call<{ rails: Rail[] }>(base, "/rails", {}, fetchImpl),
    buyOrder: (owner: string, fares: number) => post<BuyOrder>("/rails/solana-direct/order", { owner, fares }),
    payIntent: (unit: string, owner: string, fares = 1) => post<PayIntent>("/pay/intent", { unit, owner, kind: 0, fares }),
    submit: (tx: string) => post<RelayResult>("/pay/submit", { tx }),
  };
}
