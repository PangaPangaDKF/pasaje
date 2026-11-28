// Hidden test mode (owner 2026-11-28): Pasaje is NOT self-custody; riders buy ONLY with Pollar or Coco. The old path
// (phone test key + plan buttons paid with the kit's USDC) stays for automated tests only: open any page with
// `?modo=prueba`. It is remembered for this tab (sessionStorage) so /?comprar=1 keeps it. Not linked anywhere.
export const TEST_MODE_KEY = "pasaje:modo-prueba";

/** Pure rule: the URL turns it on (`modo=prueba`), or this tab already had it on. */
export function testModeFrom(search: string, stored: string | null): boolean {
  const q = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  return q.get("modo") === "prueba" || stored === "1";
}

/** Browser only: read (and remember) the test mode for this tab. Never throws. */
export function readTestMode(): boolean {
  if (typeof window === "undefined") return false;
  let stored: string | null = null;
  try {
    stored = window.sessionStorage.getItem(TEST_MODE_KEY);
  } catch {
    /* storage blocked: URL only */
  }
  const on = testModeFrom(window.location.search, stored);
  if (on) {
    try {
      window.sessionStorage.setItem(TEST_MODE_KEY, "1");
    } catch {
      /* ignore */
    }
  }
  return on;
}
