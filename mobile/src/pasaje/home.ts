// Rider home (PROMPT_MAESTRO UI SPEC 2026-11-28): exactly these 5 big buttons, in this order, plus the big counter.
// Same ids/labels as the web lane (web/lib/home.ts) so the tutorial and the video match on both front-ends.
export const HOME_ACTIONS = [
  { id: 'pagar', label: 'Pagar pasaje', hint: 'Escanea el QR de la unidad o elígela', icon: 'bus' },
  { id: 'consultar', label: 'Consultar pasajes', hint: 'Cuántos te quedan', icon: 'ticket' },
  { id: 'preparar', label: 'Preparar pago sin internet', hint: 'Antes de salir, con datos', icon: 'cloud-download' },
  { id: 'sin-internet', label: 'Pagar sin internet', hint: 'Por SMS o con QR al chofer', icon: 'chatbox-ellipses' },
  { id: 'comprar', label: 'Comprar plan', hint: '5 USDC = 25 pasajes', icon: 'cart' },
] as const

export type HomeAction = (typeof HOME_ACTIONS)[number]['id']

/** Route of each home button (expo-router file under src/app). */
export const HOME_ROUTES: Record<HomeAction, `/${string}`> = {
  pagar: '/pagar',
  consultar: '/consultar',
  preparar: '/preparar',
  'sin-internet': '/sin-internet',
  comprar: '/comprar',
}

const toBig = (v: string | number | bigint | null | undefined): bigint | null => {
  if (v === null || v === undefined || v === '') return null
  try {
    return BigInt(v)
  } catch {
    return null
  }
}

/** Big counter: "Te quedan N pasajes" / "Te queda 1 pasaje". null while the balance is unknown. */
export function faresText(fares: string | number | bigint | null | undefined): string | null {
  const n = toBig(fares)
  if (n === null) return null
  return n === 1n ? 'Te queda 1 pasaje' : `Te quedan ${n} pasajes`
}

/** "Consultar pasajes": "Te quedan N pasajes · pagos sin internet: K". */
export function consultaText(fares: string | number | bigint | null | undefined, offlineK: number): string | null {
  const head = faresText(fares)
  return head === null ? null : `${head} · pagos sin internet: ${Math.max(0, Math.floor(offlineK))}`
}
