// What the phone keeps to pay with NO internet ("Preparar pago sin internet"). Nothing here is secret: nonce account
// addresses + values, the relayer/treasury/program public keys and the public unit list (name + driver_token). The
// rider's key stays in the wallet app. Pure over a tiny KV interface (MMKV at runtime, a Map in tests).
import type { OfflineKit, OfflineSlot, UnitInfo } from './api.ts'
import type { UnitChoice } from './units.ts'

export interface KV {
  getString(k: string): string | undefined
  set(k: string, v: string): void
}

export interface StoredKit extends OfflineKit {
  prepared_at: string
  /** slots signed on THIS phone since the last refresh (may not have reached the server yet). */
  used: number[]
}
export interface CachedUnit extends UnitChoice {
  normalized_name: string
  driver_token: string
}

const kitKey = (owner: string) => `pasaje.offline-kit.${owner}`
const UNITS_KEY = 'pasaje.units.v1'
const LAST_FARES = (owner: string) => `pasaje.fares.${owner}`

function read<T>(kv: KV, key: string): T | null {
  try {
    const s = kv.getString(key)
    return s ? (JSON.parse(s) as T) : null
  } catch {
    return null
  }
}

/** Save a fresh setup / slots refresh: a new nonce value means a fresh slot, so the local "used" list restarts. */
export function saveKit(kv: KV, kit: OfflineKit, now = new Date()): StoredKit {
  const prev = read<StoredKit>(kv, kitKey(kit.owner))
  const used = (prev?.used ?? []).filter((k) => {
    const before = prev?.slots.find((s) => s.k === k)
    const after = kit.slots.find((s) => s.k === k)
    return !!before && !!after && before.value === after.value // same value = the server has not seen it consumed yet
  })
  const stored: StoredKit = {
    owner: kit.owner,
    treasury: kit.treasury,
    relayer: kit.relayer,
    program: kit.program,
    ...(kit.cluster ? { cluster: kit.cluster } : {}),
    slots: kit.slots.map(({ k, address, value }) => ({ k, address, value })),
    prepared_at: now.toISOString(),
    used,
  }
  kv.set(kitKey(kit.owner), JSON.stringify(stored))
  return stored
}

export const loadKit = (kv: KV, owner: string) => read<StoredKit>(kv, kitKey(owner))

export function availableSlots(kit: StoredKit | null): OfflineSlot[] {
  if (!kit) return []
  const used = new Set(kit.used)
  return kit.slots.filter((s) => !used.has(s.k))
}

/** Mark a slot as taken BEFORE asking the wallet to sign (write-ahead: a crash can waste a slot, never reuse one). */
export function markUsed(kv: KV, owner: string, k: number): StoredKit | null {
  const kit = loadKit(kv, owner)
  if (!kit) return null
  if (!kit.used.includes(k)) kit.used.push(k)
  kv.set(kitKey(owner), JSON.stringify(kit))
  return kit
}

/** The wallet refused / was cancelled: no signature exists for that slot, so it is free again. */
export function unmarkUsed(kv: KV, owner: string, k: number): StoredKit | null {
  const kit = loadKit(kv, owner)
  if (!kit) return null
  kit.used = kit.used.filter((x) => x !== k)
  kv.set(kitKey(owner), JSON.stringify(kit))
  return kit
}

/** Signed but maybe not delivered yet: kept so the rider can send the same SMS / show the same QR again (idempotent). */
export interface PendingOffline {
  k: number
  unitName: string
  signature: string
  sms: string
  qr: string
  at: string
}
const pendingKey = (owner: string) => `pasaje.offline-pending.${owner}`
export function savePending(kv: KV, owner: string, p: PendingOffline) {
  const list = loadPending(kv, owner).filter((x) => x.k !== p.k)
  list.unshift(p)
  kv.set(pendingKey(owner), JSON.stringify(list.slice(0, 10)))
}
export const loadPending = (kv: KV, owner: string) => read<PendingOffline[]>(kv, pendingKey(owner)) ?? []

export function saveUnits(kv: KV, units: (UnitInfo | CachedUnit)[]): CachedUnit[] {
  const prev = loadUnits(kv)
  const map = new Map(prev.map((u) => [u.normalized_name, u]))
  for (const u of units) {
    if (!u.normalized_name || !u.driver_token) continue
    map.set(u.normalized_name, {
      name: u.name,
      normalized_name: u.normalized_name,
      driver_token: u.driver_token,
      ...(u.route ? { route: u.route } : {}),
      ...(typeof u.active === 'boolean' ? { active: u.active } : {}),
      ...(u.driver ? { driver: u.driver } : {}),
    })
  }
  const out = [...map.values()]
  kv.set(UNITS_KEY, JSON.stringify(out))
  return out
}
export const loadUnits = (kv: KV): CachedUnit[] => read<CachedUnit[]>(kv, UNITS_KEY) ?? []

/** Last known fare count (shown offline, labelled "último dato"). */
export function saveLastFares(kv: KV, owner: string, fares: string, now = new Date()) {
  kv.set(LAST_FARES(owner), JSON.stringify({ fares, at: now.toISOString() }))
}
export const loadLastFares = (kv: KV, owner: string) => read<{ fares: string; at: string }>(kv, LAST_FARES(owner))
