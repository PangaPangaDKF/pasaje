// The ONLY way the app talks to Pasaje: the API (api/server.mjs) and the notifier (notifier/server.mjs).
// Response shapes follow api/src/intents.mjs and api/src/offline.mjs (integration lane). Pure + injectable fetch.
import { unitListFrom, type UnitChoice } from './units.ts'

export interface PassInfo {
  owner: string
  kind: number
  pass: string
  exists: boolean
  fares: string
  mensaje: string
  price_per_fare: string | null
  price_per_fare_usdc?: string
  rides_total: string
  offline_slots?: number
}
export interface UnitInfo {
  unit: string
  normalized_name: string
  name: string
  route: string
  driver: string
  driver_token: string
  active: boolean
  fares_collected?: string
}
export interface PayIntent {
  kind: number
  unit: string
  unit_name: string
  route?: string
  pass: string
  fares: number
  amount_usdc: string
  fares_after: string
  reference: string
  fee_payer: string
  tx: string
}
export interface BuyIntent {
  owner: string
  pass: string
  fares: number
  plan: string | null
  quote: { usdc?: string; total_units?: string; price_per_fare?: string } & Record<string, unknown>
  fee_payer: string
  rent_sponsored_lamports?: number
  tx: string
}
export interface RelayResult {
  signature?: string
  explorer?: string
  simulated?: boolean
}
export interface Plan {
  id: string
  price_usdc?: string
  fares: number
  onchain_usdc?: string
  matches_plan?: boolean
  price_per_fare_usdc?: string
  street_fare_bs?: string
}
export interface OfflineSlot {
  k: number
  address: string
  value: string
}
export interface OfflineKit {
  owner: string
  created?: number
  treasury: string
  relayer: string
  program: string
  cluster?: string
  slots: OfflineSlot[]
}
export interface RedeemResult {
  ok: boolean
  unit?: string
  k?: number
  signature?: string
  explorer?: string
  fares_left?: string | null
  mensaje?: string | null
  offline_slots?: number
  duplicate?: boolean
}
export interface FareEvent {
  key: string
  signature: string
  unit: string
  unit_name?: string
  fares?: string | number
  fares_text?: string
  amount_usdc?: string
  rider?: string
  hora?: string
  text?: string
  confirmed_at?: string
}

/** Honest API failure: kind "offline" (no network) or "http" (the API's {error, message}). */
export class PasajeError extends Error {
  kind: 'offline' | 'http'
  code: string
  status: number
  extra: Record<string, unknown>
  constructor(kind: 'offline' | 'http', code: string, message: string, status = 0, extra: Record<string, unknown> = {}) {
    super(message || code)
    this.kind = kind
    this.code = code
    this.status = status
    this.extra = extra
  }
}

export type FetchLike = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>

export async function call<T>(
  base: string,
  path: string,
  init: { method?: string; body?: string } = {},
  fetchImpl: FetchLike = fetch as unknown as FetchLike,
  timeoutMs = 20_000,
): Promise<T> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  let r: Awaited<ReturnType<FetchLike>>
  try {
    r = await fetchImpl(`${base}${path}`, {
      ...init,
      headers: init.body ? { 'content-type': 'application/json' } : {},
      signal: ctrl.signal,
    })
  } catch (e) {
    throw new PasajeError('offline', 'OFFLINE', e instanceof Error ? e.message : String(e))
  } finally {
    clearTimeout(timer)
  }
  let body: Record<string, unknown> = {}
  try {
    body = ((await r.json()) ?? {}) as Record<string, unknown>
  } catch {
    if (r.ok) throw new PasajeError('http', 'BAD_RESPONSE', 'respuesta no es JSON', r.status)
  }
  if (!r.ok) {
    const { error, message, ...extra } = body
    throw new PasajeError('http', String(error || `HTTP_${r.status}`), String(message || ''), r.status, extra)
  }
  return body as T
}

const isNotFound = (e: unknown) => e instanceof PasajeError && e.status === 404

export function pasajeApi(base: string, fetchImpl: FetchLike = fetch as unknown as FetchLike) {
  const get = <T>(path: string) => call<T>(base, path, {}, fetchImpl)
  const post = <T>(path: string, body: unknown) =>
    call<T>(base, path, { method: 'POST', body: JSON.stringify(body) }, fetchImpl, 60_000)
  return {
    health: () => get<{ ok: boolean; program: string; cluster: string }>('/health'),
    plans: () => get<{ plans: Plan[] }>('/plans'),
    pass: (owner: string) => get<PassInfo>(`/pass/${encodeURIComponent(owner)}`),
    /** GET /units/:name; 404 -> null (lets the caller try the next name candidate). */
    unit: async (name: string): Promise<UnitInfo | null> => {
      try {
        return await get<UnitInfo>(`/units/${encodeURIComponent(name)}`)
      } catch (e) {
        if (isNotFound(e)) return null
        throw e
      }
    },
    /** "Elegir unidad": GET /units -> list. A deployment without the list endpoint (404) -> [] (the picker then lets the rider type the number). */
    units: async (): Promise<UnitChoice[]> => {
      try {
        return unitListFrom(await get<unknown>('/units'))
      } catch (e) {
        if (isNotFound(e)) return []
        throw e
      }
    },
    payIntent: (unit: string, owner: string, fares = 1) =>
      post<PayIntent>('/pay/intent', { unit, owner, kind: 0, fares }),
    buyIntent: (owner: string, plan?: string) => post<BuyIntent>('/buy/intent', plan ? { owner, plan } : { owner }),
    submit: (tx: string) => post<RelayResult>('/pay/submit', { tx }),
    offlineSetup: (owner: string) => post<OfflineKit>('/offline/setup', { owner }),
    offlineSlots: (owner: string) => get<OfflineKit>(`/offline/slots/${encodeURIComponent(owner)}`),
    offlineRedeem: (b: { owner: string; unit: string; k: number; signature: string }) =>
      post<RedeemResult>('/offline/redeem', b),
    /** Driver's phone relays the rider's signed QR (PSJ1.…) made with no internet. */
    relayQr: (payload: string) => post<RedeemResult>('/driver/relay-qr', { payload }),
  }
}
export type PasajeApi = ReturnType<typeof pasajeApi>

export function notifierApi(base: string, fetchImpl: FetchLike = fetch as unknown as FetchLike) {
  return {
    streamUrl: (unit: string) => `${base}/driver/${encodeURIComponent(unit)}/stream`,
    today: (unit: string) =>
      call<{ unit: string; day: string; count: number; fares: FareEvent[] }>(
        base,
        `/driver/${encodeURIComponent(unit)}/today`,
        {},
        fetchImpl,
      ),
  }
}

/** Spanish text for an API error (the API already speaks Spanish for rider-facing errors). */
export function errorText(e: unknown): string {
  if (e instanceof PasajeError) {
    if (e.kind === 'offline') return 'Sin conexión con Pasaje. Revisa tus datos o usa "Pagar sin internet".'
    const known: Record<string, string> = {
      NO_PASS: 'Todavía no tienes plan. Toca "Comprar plan".',
      NOT_ENOUGH_FARES: 'No te quedan pasajes suficientes. Compra un plan.',
      UNIT_NOT_FOUND: 'Esa unidad no está registrada.',
      UNIT_INACTIVE: 'Esa unidad no está activa.',
      RELAYER_DISABLED: 'El servicio que paga la comisión no está disponible ahora.',
      NO_TOKEN_ACCOUNT: 'Tu billetera no tiene cuenta de USDC todavía (devnet).',
      NONCE_USED: 'Ese pago sin internet ya se usó. Conéctate y prepara de nuevo.',
      SLOT_USED: 'Ese pago sin internet ya se usó. Conéctate y prepara de nuevo.',
      BAD_SIGNATURE: 'La firma no corresponde a este pago.',
      BAD_QR: 'Ese QR no es un pago de Pasaje.',
    }
    return known[e.code] ?? (e.message && e.message !== e.code ? e.message : `Error ${e.code}`)
  }
  const msg = e instanceof Error ? e.message : String(e)
  if (/cancel|declined|rejected/i.test(msg)) return 'Cancelaste la firma en la billetera.'
  return msg
}
