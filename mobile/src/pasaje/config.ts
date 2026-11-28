// Where the app finds the Pasaje services. Pure: the runtime wrapper (config-runtime.ts) passes process.env and the
// Metro dev-server host (Constants.expoConfig.hostUri, e.g. "192.168.1.20:8081"), so a dev build on a real phone talks
// to the local demo on the developer's PC (INTEGRACION.md ports: API 8790, notifier 8791) without editing anything.
// An Android emulator reaches the PC as 10.0.2.2.
export interface PasajeConfig {
  api: string
  notifier: string
  /** Messaging provider number / short code for "PSJ <unidad> <k> <firma>" (empty = SMS button explains it is missing). */
  providerSms: string
  /** Origin printed in the driver's unit QR: <web>/pagar/<unidad> (any phone camera opens the web page). */
  web: string
  cluster: 'devnet' | 'localnet'
}

export const EMULATOR_HOST = '10.0.2.2'

const trimSlash = (s: string) => s.replace(/\/+$/, '')

/** "192.168.1.20:8081" -> "192.168.1.20"; junk / missing -> the emulator alias. */
export function devHostFrom(hostUri: string | null | undefined): string {
  const h = String(hostUri ?? '')
    .replace(/^[a-z]+:\/\//i, '')
    .split('/')[0]
    .replace(/:\d+$/, '')
  return /^[A-Za-z0-9.-]+$/.test(h) && h !== 'localhost' && h !== '127.0.0.1' ? h : EMULATOR_HOST
}

export function resolveConfig(env: Record<string, string | undefined>, hostUri?: string | null): PasajeConfig {
  const host = devHostFrom(hostUri)
  const api = trimSlash(env.EXPO_PUBLIC_PASAJE_API || `http://${host}:8790`)
  return {
    api,
    notifier: trimSlash(env.EXPO_PUBLIC_PASAJE_NOTIFIER || `http://${host}:8791`),
    providerSms: (env.EXPO_PUBLIC_PROVIDER_SMS || '').replace(/[^0-9+]/g, ''),
    web: trimSlash(env.EXPO_PUBLIC_PASAJE_WEB || `http://${host}:3000`),
    cluster: env.EXPO_PUBLIC_PASAJE_CLUSTER === 'localnet' ? 'localnet' : 'devnet',
  }
}

/** Explorer link for a signature (devnet by default; localnet = custom RPC on the PC). */
export function explorerTx(signature: string, cfg: Pick<PasajeConfig, 'cluster'> = { cluster: 'devnet' }): string {
  const q = cfg.cluster === 'localnet' ? 'cluster=custom&customUrl=http%3A%2F%2Flocalhost%3A8899' : 'cluster=devnet'
  return `https://explorer.solana.com/tx/${encodeURIComponent(signature)}?${q}`
}
