// Driver mode helpers (pure): the live card text, "hace 2 s", and de-duplication of SSE + /today events.
import type { FareEvent } from './api.ts'
import { unitLabel } from './units.ts'

export const NOTIFICATION_TITLE = (unitName: string) => `Pasaje recibido · ${unitLabel(unitName)}`

export function fareCard(ev: FareEvent, fallbackUnit: string) {
  const unit = ev.unit_name || fallbackUnit
  const n = Number(ev.fares ?? 1)
  return {
    title: NOTIFICATION_TITLE(unit),
    detail: [ev.fares_text || `${n} ${n === 1 ? 'pasaje' : 'pasajes'}`, ev.amount_usdc ? `${ev.amount_usdc} USDC` : null, ev.rider ? `pasajero ${ev.rider}` : null]
      .filter(Boolean)
      .join(' · '),
  }
}

/** "hace 2 s" / "hace 3 min" / "hace 2 h" (Spanish, short). */
export function haceText(iso: string | undefined, now = Date.now()): string {
  const t = iso ? Date.parse(iso) : NaN
  if (!Number.isFinite(t)) return ''
  const s = Math.max(0, Math.round((now - t) / 1000))
  if (s < 60) return `hace ${s} s`
  if (s < 3600) return `hace ${Math.floor(s / 60)} min`
  return `hace ${Math.floor(s / 3600)} h`
}

/** Merge new events into the list (newest first, unique by key, max 100). Returns [list, addedKeys]. */
export function mergeFares(list: readonly FareEvent[], incoming: readonly FareEvent[]): [FareEvent[], string[]] {
  const keys = new Set(list.map((e) => e.key))
  const added: FareEvent[] = []
  for (const e of incoming) {
    if (!e || typeof e.key !== 'string' || keys.has(e.key)) continue
    keys.add(e.key)
    added.push(e)
  }
  const all = [...added, ...list].sort((a, b) => Date.parse(b.confirmed_at ?? '') - Date.parse(a.confirmed_at ?? '') || 0)
  return [all.slice(0, 100), added.map((e) => e.key)]
}
