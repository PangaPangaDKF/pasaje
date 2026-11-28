// App wiring (React Native only): one API client, the MMKV store and the hooks every screen uses.
import { useQuery } from '@tanstack/react-query'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { useCallback } from 'react'
import { createMMKV } from 'react-native-mmkv'

import { notifierApi, pasajeApi, PasajeError, type PassInfo } from './api.ts'
import { config } from './config-runtime.ts'
import type { SignTransactions } from './flow.ts'
import { availableSlots, loadKit, loadLastFares, saveLastFares, type KV } from './offline-store.ts'

export const kv: KV = createMMKV({ id: 'pasaje' })
export const api = pasajeApi(config.api)
export const notifier = notifierApi(config.notifier)
export { config }

const DRIVER_UNIT = 'pasaje.driver.unit'
export const loadDriverUnit = () => kv.getString(DRIVER_UNIT) ?? ''
export const saveDriverUnit = (u: string) => kv.set(DRIVER_UNIT, u)

/** Connected wallet + MWA signTransactions typed for flow.ts. MWA connect/sign live in @wallet-ui/react-native-kit. */
export function useRider() {
  const wallet = useMobileWallet()
  const owner = wallet.account ? String(wallet.account.address) : null
  const { signTransactions } = wallet
  const sign: SignTransactions = useCallback((tx) => signTransactions(tx), [signTransactions])
  return { wallet, owner, signTransactions: sign, connect: wallet.connect, disconnect: wallet.disconnect }
}

export interface PassView {
  fares: string | null
  /** true = the number comes from the phone's last copy (no internet). */
  stale: boolean
  at?: string
  info?: PassInfo
  offlineLocal: number
}

/** "Te quedan N pasajes": live from GET /pass/:owner, or the last known value when offline (labelled). */
export function usePass(owner: string | null) {
  return useQuery<PassView>({
    enabled: !!owner,
    queryKey: ['pasaje-pass', config.api, owner],
    refetchInterval: 20_000,
    retry: 0,
    queryFn: async () => {
      const offlineLocal = availableSlots(loadKit(kv, owner!)).length
      try {
        const info = await api.pass(owner!)
        saveLastFares(kv, owner!, info.fares)
        return { fares: info.fares, stale: false, info, offlineLocal }
      } catch (e) {
        const last = loadLastFares(kv, owner!)
        if (e instanceof PasajeError && e.kind === 'offline') {
          return { fares: last?.fares ?? null, stale: true, at: last?.at, offlineLocal }
        }
        throw e
      }
    },
  })
}
