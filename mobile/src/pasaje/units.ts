// Units: the driver's QR (https://<host>/pagar/<unidad>), the "Elegir unidad" picker (no camera) and the unit-name
// conventions. Deployments name units either "14" (INTEGRACION.md local demo) or "Unidad 14" (web lane); the QR slug of
// both is "14". So the app never guesses one name: it tries the candidates in order against the API (GET /units/:name)
// or, offline, against the cached unit list. Pure; used by the screens and the tests.
import { normalizeUnit } from './offline-builder.ts'

export interface UnitChoice {
  name: string
  route?: string
  active?: boolean
  /** From GET /units/:name; needed to sign an offline fare for this unit. */
  normalized_name?: string
  driver?: string
  driver_token?: string
}

const MAX_TEXT = 64

/** Loose normalization for SEARCH only (accents, case, punctuation ignored). The program name rules are normalizeUnit. */
export function searchKey(s: string): string {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/** "Unidad 14" -> "14"; "Ruta Este 3" -> "ruta-este-3" (the QR / URL slug). */
export function unitSlug(name: string): string {
  const n = searchKey(name)
  const m = /^unidad ([a-z0-9]+)$/.exec(n)
  return m ? m[1] : n.replace(/ /g, '-')
}

/** Driver QR content (what the driver's phone shows and prints). */
export function payUrl(origin: string, unitName: string): string {
  return `${origin.replace(/\/+$/, '')}/pagar/${encodeURIComponent(unitSlug(unitName))}`
}

function fromSlug(slug: string): string | null {
  let s: string
  try {
    s = decodeURIComponent(slug)
  } catch {
    return null
  }
  s = s.replace(/[_+]+/g, ' ').trim()
  if (!s || s.length > 32 || !/^[A-Za-z0-9 -]+$/.test(s)) return null
  return s
}

/**
 * Whatever the camera (or the typed field) gave -> the unit text, or null.
 * Accepts any http(s) URL whose path ends in /pagar/<unidad> (any host: a QR printed for another deployment still
 * works), a bare "/pagar/14", or a typed "Unidad 14" / "14". Anything else (a payment QR "PSJ1.…", junk) -> null.
 */
export function parseUnitQr(value: string): string | null {
  const t = String(value ?? '').trim()
  if (!t || t.length > 512) return null
  let p: string | null = null
  if (/^[a-z][a-z0-9+.-]*:/i.test(t)) {
    const m = /^(https?):\/\/[^/?#\s]+(\/[^?#\s]*)?/i.exec(t)
    if (!m) return null
    p = m[2] ?? '/'
  } else if (t.startsWith('/')) {
    p = t
  }
  if (p !== null) {
    const m = /\/pagar\/([^/?#]+)\/?$/i.exec(p)
    return m ? fromSlug(m[1]) : null
  }
  if (t.length > MAX_TEXT) return null
  return fromSlug(t)
}

/**
 * Program-valid names to try, most specific first: as written, hyphens as spaces, and the "14" <-> "unidad 14" pair.
 * Every candidate passes normalizeUnit (the PDA seed rule), so the API and the offline builder accept it.
 */
export function unitCandidates(text: string): string[] {
  const out: string[] = []
  const add = (s: string) => {
    try {
      const n = normalizeUnit(s)
      if (!out.includes(n)) out.push(n)
    } catch {
      /* not a valid program name: skip */
    }
  }
  const base = String(text ?? '').trim()
  add(base)
  add(base.replace(/-/g, ' '))
  const n = out[0] ?? ''
  const num = /^(?:unidad )?([0-9]+[a-z]?)$/.exec(n.replace(/-/g, ' '))?.[1]
  if (num) {
    add(num)
    add(`unidad ${num}`)
  }
  return out
}

/** Resolve the unit against the API: first candidate that exists wins. Network errors propagate (honest offline). */
export async function resolveUnit<T>(
  text: string,
  lookup: (name: string) => Promise<T | null>,
): Promise<{ name: string; info: T } | null> {
  for (const c of unitCandidates(text)) {
    const info = await lookup(c)
    if (info) return { name: c, info }
  }
  return null
}

/** Offline: the cached unit matching the scanned/typed text (same candidate rules). */
export function findCachedUnit<T extends UnitChoice>(cache: readonly T[], text: string): T | null {
  const want = unitCandidates(text)
  for (const c of want) {
    const hit = cache.find((u) => {
      try {
        return (u.normalized_name ?? normalizeUnit(u.name)) === c
      } catch {
        return false
      }
    })
    if (hit) return hit
  }
  return null
}

/** GET /units body -> clean list. Accepts `[...]` or `{units: [...]}`; drops junk and duplicates. */
export function unitListFrom(body: unknown): UnitChoice[] {
  const raw = Array.isArray(body)
    ? body
    : body && typeof body === 'object' && Array.isArray((body as { units?: unknown }).units)
      ? (body as { units: unknown[] }).units
      : []
  const seen = new Set<string>()
  const out: UnitChoice[] = []
  for (const u of raw) {
    if (!u || typeof u !== 'object') continue
    const r = u as Record<string, unknown>
    if (typeof r.name !== 'string' || !searchKey(r.name)) continue
    const key = searchKey(r.name)
    if (seen.has(key)) continue
    seen.add(key)
    const str = (k: string) => (typeof r[k] === 'string' && r[k] ? { [k]: r[k] as string } : {})
    out.push({
      name: r.name,
      ...str('route'),
      ...(typeof r.active === 'boolean' ? { active: r.active } : {}),
      ...str('normalized_name'),
      ...str('driver'),
      ...str('driver_token'),
    })
  }
  return out
}

const byName = (a: UnitChoice, b: UnitChoice) =>
  a.name.localeCompare(b.name, 'es', { numeric: true, sensitivity: 'base' })

/**
 * "Elegir unidad" search by NUMBER ("14") or NAME/route ("petare"). Ranking: exact number/name, name prefix (or the
 * number as a word), word prefix, anywhere in the name, then the route. Empty query -> whole list sorted.
 */
export function searchUnits(list: readonly UnitChoice[], query: string): UnitChoice[] {
  const q = searchKey(query)
  if (!q) return [...list].sort(byName)
  const num = /^(?:unidad )?([0-9]+[a-z]?)$/.exec(q)?.[1] ?? null
  const scored: { u: UnitChoice; s: number }[] = []
  for (const u of list) {
    const name = searchKey(u.name)
    const slug = unitSlug(u.name)
    const route = searchKey(u.route ?? '')
    const words = name.split(' ')
    let s = -1
    if (name === q || (num !== null && slug === num)) s = 0
    else if (name.startsWith(q) || (num !== null && (slug.startsWith(num) || words.includes(num)))) s = 1
    else if (words.some((w) => w.startsWith(q)) || (num !== null && words.some((w) => w.startsWith(num)))) s = 2
    else if (name.includes(q)) s = 3
    else if (route && route.includes(q)) s = 4
    if (s >= 0) scored.push({ u, s })
  }
  return scored.sort((a, b) => a.s - b.s || byName(a.u, b.u)).map((x) => x.u)
}

/** "Unidad 14" for a bare number, the name as given otherwise (display only). */
export function unitLabel(name: string): string {
  const n = String(name ?? '').trim()
  return /^[0-9]+[A-Za-z]?$/.test(n) ? `Unidad ${n.toUpperCase()}` : n.replace(/^unidad /i, 'Unidad ')
}
