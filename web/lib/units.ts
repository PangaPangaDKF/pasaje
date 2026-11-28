// "Elegir unidad" (no camera, or the camera failed): the list from GET /units, searchable by unit NUMBER ("14") or by
// NAME/route ("ruta este", "petare"), accents and case ignored. Pure: used by the picker and the tests.
import { normalizeUnitName, unitSlug } from "./unit.ts";

export interface UnitChoice {
  name: string;
  route?: string;
  active?: boolean;
  driver_token?: string; // payout account: cached for offline fares (the program checks it against the unit)
}

/** GET /units body -> clean list. Accepts `[...]` or `{units: [...]}`; drops junk and duplicates (same normalized name). */
export function unitListFrom(body: unknown): UnitChoice[] {
  const raw = Array.isArray(body) ? body : body && typeof body === "object" && Array.isArray((body as { units?: unknown }).units) ? (body as { units: unknown[] }).units : [];
  const seen = new Set<string>();
  const out: UnitChoice[] = [];
  for (const u of raw) {
    if (!u || typeof u !== "object") continue;
    const name = (u as { name?: unknown }).name;
    if (typeof name !== "string" || !normalizeUnitName(name)) continue;
    const key = normalizeUnitName(name);
    if (seen.has(key)) continue;
    seen.add(key);
    const route = (u as { route?: unknown }).route;
    const active = (u as { active?: unknown }).active;
    const dt = (u as { driver_token?: unknown }).driver_token;
    out.push({ name, ...(typeof route === "string" && route ? { route } : {}), ...(typeof active === "boolean" ? { active } : {}),
      ...(typeof dt === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(dt) ? { driver_token: dt } : {}) });
  }
  return out;
}

const byName = (a: UnitChoice, b: UnitChoice) => a.name.localeCompare(b.name, "es", { numeric: true, sensitivity: "base" });

/**
 * Search by number or name. Ranking: exact unit number/name, then name prefix (or the number as a word), then a word
 * prefix, then anywhere in the name, then the route. Empty query -> the whole list (sorted). No match -> [].
 */
export function searchUnits(list: readonly UnitChoice[], query: string): UnitChoice[] {
  const q = normalizeUnitName(query);
  if (!q) return [...list].sort(byName);
  const num = q.match(/^(?:unidad )?([0-9]+[a-z]?)$/)?.[1] ?? null;
  const scored: { u: UnitChoice; s: number }[] = [];
  for (const u of list) {
    const name = normalizeUnitName(u.name);
    const slug = unitSlug(u.name);
    const route = normalizeUnitName(u.route ?? "");
    const words = name.split(" ");
    let s = -1;
    if (name === q || (num !== null && slug === num)) s = 0;
    else if (name.startsWith(q) || (num !== null && (slug.startsWith(num) || words.includes(num)))) s = 1;
    else if (words.some((w) => w.startsWith(q)) || (num !== null && words.some((w) => w.startsWith(num)))) s = 2;
    else if (name.includes(q)) s = 3;
    else if (route && route.includes(q)) s = 4;
    if (s >= 0) scored.push({ u, s });
  }
  return scored.sort((a, b) => a.s - b.s || byName(a.u, b.u)).map((x) => x.u);
}
