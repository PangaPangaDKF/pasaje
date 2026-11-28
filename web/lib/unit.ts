// Unit names <-> URL slugs <-> QR payloads. The driver QR is a plain URL `https://<host>/pagar/<slug>` so any phone
// camera opens it; the API normalizes names (accents, case, punctuation) the same way the program hashes them.
const MAX_UNIT_NAME_BYTES = 32;

/** Mirror of api normalizeUnitName (display/validation only; the API is the authority). */
export function normalizeUnitName(name: string): string {
  return String(name ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** "Unidad 14" -> "14"; "Ruta Este 3" -> "ruta-este-3". */
export function unitSlug(name: string): string {
  const n = normalizeUnitName(name);
  const m = n.match(/^unidad ([a-z0-9]+)$/);
  return m ? m[1] : n.replace(/ /g, "-");
}

/** URL slug -> unit name the API understands. Digits-only means "Unidad N". Returns null if empty or too long. */
export function unitFromSlug(slug: string): string | null {
  let s: string;
  try {
    s = decodeURIComponent(String(slug ?? ""));
  } catch {
    return null;
  }
  const n = normalizeUnitName(s.replace(/[-_]+/g, " "));
  if (!n) return null;
  const name = /^[0-9]+[a-z]?$/.test(n) ? `Unidad ${n.toUpperCase()}` : n;
  if (new TextEncoder().encode(normalizeUnitName(name)).length > MAX_UNIT_NAME_BYTES) return null;
  return name;
}

/** Driver QR content. */
export function payUrl(origin: string, unitName: string): string {
  return `${origin.replace(/\/+$/, "")}/pagar/${encodeURIComponent(unitSlug(unitName))}`;
}

/**
 * Whatever the camera (or the typed field) gave us -> unit name, or null.
 * Accepts: any URL whose path has /pagar/<slug> (any host: the rider may scan a QR printed for another deployment),
 * a bare "/pagar/14", "Unidad 14", "unidad-14", "14".
 */
export function parseUnitFromQr(value: string): string | null {
  const t = String(value ?? "").trim();
  if (!t) return null;
  let path: string | null = null;
  try {
    const u = new URL(t);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    path = u.pathname;
  } catch {
    if (t.startsWith("/")) path = t;
  }
  if (path !== null) {
    const m = path.match(/\/pagar\/([^/?#]+)\/?$/i);
    return m ? unitFromSlug(m[1]) : null;
  }
  if (t.length > 40) return null;
  return unitFromSlug(t);
}
