// The ONLY way the web talks to the chain: the Pasaje API and the notifier. No program instructions are built here.
import { PasajeError } from "./errors.ts";
import type { Rates, RateSub } from "./rate.ts";
import type { Quote } from "./format.ts";
import type { OfflineSlot } from "./offline.ts";
import { unitListFrom, type UnitChoice } from "./units.ts";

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
  offline_slots?: number;
}
export interface UnitInfo {
  unit: string;
  normalized_name: string;
  name: string;
  route: string;
  driver: string;
  driver_token?: string;
  active: boolean;
  fares_collected?: string;
}
export interface Rail {
  id: string;
  label: string;
  enabled: boolean;
  mode?: string;
  reason?: string;
  network?: string;
  /** coco-usdc only: free devnet test plan for Coco riders (COCO_DEMO_CREDIT=1, devnet/localnet). */
  demo?: { enabled: boolean; reason?: string; fares?: number; cluster?: string; mode?: string };
}
export interface CocoLinkNonce {
  nonce: string;
  expiry: number;
  cluster: string;
  message?: string;
}
export interface CocoLinkResult {
  owner: string;
  smartAccount: string;
  verified: boolean;
  check: string;
}
export interface CocoDemoCredit {
  ok: boolean;
  owner: string;
  fares: number;
  cluster: string;
  simulated: boolean;
  signature: string | null;
  duplicate: boolean;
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
  reference?: string; // Solana Pay reference (read-only account in the tx) -> GET /pay/status/:reference
  ref?: string;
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
  reference?: string;
}
export interface EvmIntent {
  intent_id: string;
  message: string;
  unit_name: string;
  fares: number;
  fares_after: string;
  amount_usdc?: string;
  expiry: number;
}
export interface PayStatus {
  reference: string;
  status: string; // pending | confirmed | finalized | failed (derived from the API's {paid, onchain})
  signature?: string;
  simulated?: boolean;
}
interface RawPayStatus {
  reference: string;
  found?: boolean;
  paid?: boolean;
  signature?: string | null;
  onchain?: { signature: string; confirmation: string | null; err: unknown } | null;
  status?: string;
  simulated?: boolean;
}
/** GET /pay/status body -> {status}: the API answers {found, paid, signature, onchain:{confirmation, err}}. */
export function toPayStatus(r: RawPayStatus): PayStatus {
  const status = r.status ?? (r.onchain?.err ? "failed" : r.paid ? r.onchain?.confirmation || "confirmed" : "pending");
  return { reference: r.reference, status, ...(r.signature ? { signature: r.signature } : {}), ...(r.simulated ? { simulated: true } : {}) };
}
export interface CocoOrder {
  id: string;
  pay_to: string;
  token: string;
  amount_units: string;
  network: string;
  aviso?: string;
  quote: Quote;
}
/** POST /driver/relay-qr and /offline/redeem answer (api/src/offline.mjs redeem). */
export interface RedeemResult {
  ok: boolean;
  owner?: string;
  unit?: string; // normalized unit name
  k?: number;
  mode?: "owner" | "delegate";
  channel?: string;
  signature?: string;
  explorer?: string;
  fares_left?: string | null;
  mensaje?: string | null;
  offline_slots?: number;
  duplicate?: boolean;
  simulated?: boolean;
}

/** POST /offline/setup and GET /offline/slots/:owner answer. */
export interface OfflineSetup {
  owner: string;
  program: string;
  relayer: string;
  treasury: string;
  cluster?: string;
  sms_number?: string;
  sms_cost_bs?: string;
  created?: number;
  mode?: "owner" | "delegate";
  delegate?: string; // the pass's SMS delegate ON-CHAIN (setup with `delegate`, and GET slots when one is set)
  sms_max_per_day?: number;
  slots: OfflineSlot[];
}
/** POST /offline/delegate/intent answer: unsigned set_sms_delegate / revoke_sms_delegate, fee payer = relayer. */
export interface DelegateIntent {
  owner: string;
  delegate?: string;
  max_fares_per_day?: number;
  revoke?: boolean;
  fee_payer: string;
  tx: string;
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
  /** Try the integration lane's endpoint first; on 404 (not shipped yet) use the older rails path. */
  const withFallback = async <T>(first: () => Promise<T>, second: () => Promise<T>): Promise<T> => {
    try {
      return await first();
    } catch (e) {
      if (e instanceof PasajeError && e.status === 404 && (e.code === "NOT_FOUND" || e.code === "HTTP_404")) return second();
      throw e;
    }
  };
  return {
    /** Buy plan (solana-direct): POST /buy/intent, falling back to /rails/solana-direct/order. */
    buyIntent: (owner: string, fares: number) =>
      withFallback(() => post<BuyOrder>("/buy/intent", { owner, fares }), () => post<BuyOrder>("/rails/solana-direct/order", { owner, fares })),
    /** Coco: pay intent kind 1 -> exact personal_sign message; then /pay/evm. */
    payIntentEvm: (unit: string, owner: string, fares = 1) => post<EvmIntent>("/pay/intent", { unit, owner, kind: 1, fares }),
    payEvm: (intent_id: string, signature: string) => post<{ ok: boolean; fares_after?: string; relayer?: RelayResult }>("/pay/evm", { intent_id, signature }),
    payStatus: async (reference: string) => toPayStatus(await call<RawPayStatus>(base, `/pay/status/${encodeURIComponent(reference)}`, {}, fetchImpl)),
    /** Coco link: nonce + exact message, then the EOA that really signs (pass owner). */
    cocoLinkNonce: (smartAccount: string) => call<CocoLinkNonce>(base, `/coco/link/nonce?smartAccount=${encodeURIComponent(smartAccount)}`, {}, fetchImpl),
    cocoLink: (smartAccount: string, message: string, signature: string) => post<CocoLinkResult>("/coco/link", { smartAccount, message, signature }),
    /** Devnet only: free test plan for the Coco EOA (no real money, no EVM chain). */
    cocoDemoCredit: (owner: string) => post<CocoDemoCredit>("/rails/coco-usdc/demo-credit", { owner }),
    cocoOrder: (owner: string, fares: number) => post<CocoOrder>("/rails/coco-usdc/order", { owner, kind: 1, fares }),
    orderStatus: (rail: string, id: string) => call<{ id: string; status: string }>(base, `/rails/${encodeURIComponent(rail)}/order/${encodeURIComponent(id)}`, {}, fetchImpl),
    offlineSetup: (body: { owner: string; ts: number; proof: string; delegate?: string }) => post<OfflineSetup>("/offline/setup", body),
    /** External wallet: authorise (or revoke) this phone's delegate key; the owner signs the tx, then submit(). */
    offlineDelegateIntent: (body: { owner: string; delegate?: string; max_fares_per_day?: number; revoke?: boolean }) => post<DelegateIntent>("/offline/delegate/intent", body),
    offlineSlots: (owner: string) => call<OfflineSetup>(base, `/offline/slots/${encodeURIComponent(owner)}`, {}, fetchImpl),
    /** The DRIVER's page relays the rider's signed offline QR; the API verifies the rider signature, co-signs, submits. */
    relayQr: (payload: string) => post<RedeemResult>("/driver/relay-qr", { payload }),
    health: () => call<Health>(base, "/health", {}, fetchImpl),
    pass: (owner: string) => call<PassInfo>(base, `/pass/${encodeURIComponent(owner)}`, {}, fetchImpl),
    unit: (name: string) => call<UnitInfo>(base, `/units/${encodeURIComponent(name)}`, {}, fetchImpl),
    /** "Elegir unidad": GET /units -> [{name, route, active}] (accepts `[...]` or `{units: [...]}`). */
    units: async (): Promise<UnitChoice[]> => unitListFrom(await call<unknown>(base, "/units", {}, fetchImpl)),
    rails: () => call<{ rails: Rail[] }>(base, "/rails", {}, fetchImpl),
    buyOrder: (owner: string, fares: number) => post<BuyOrder>("/rails/solana-direct/order", { owner, fares }),
    payIntent: (unit: string, owner: string, fares = 1) => post<PayIntent>("/pay/intent", { unit, owner, kind: 0, fares }),
    submit: (tx: string) => post<RelayResult>("/pay/submit", { tx }),
    /** Live dollar (oficial BCV + mercado) and rate alerts (inbox polled by the page). */
    rate: () => call<Rates>(base, "/rate", {}, fetchImpl),
    rateAlert: (owner: string) => call<RateSub>(base, `/rate/alerts/${encodeURIComponent(owner)}`, {}, fetchImpl),
    rateAlertOn: (owner: string, pct = 2) => post<RateSub>("/rate/alerts", { owner, pct, fuente: "mercado" }),
    rateAlertOff: (owner: string) => post<{ off: boolean }>(`/rate/alerts/${encodeURIComponent(owner)}/off`, {}),
  };
}
