// Runtime config (React Native only). EXPO_PUBLIC_* are inlined by Metro at build time.
import Constants from 'expo-constants'

import { resolveConfig } from './config.ts'

export const config = resolveConfig(
  {
    EXPO_PUBLIC_PASAJE_API: process.env.EXPO_PUBLIC_PASAJE_API,
    EXPO_PUBLIC_PASAJE_NOTIFIER: process.env.EXPO_PUBLIC_PASAJE_NOTIFIER,
    EXPO_PUBLIC_PROVIDER_SMS: process.env.EXPO_PUBLIC_PROVIDER_SMS,
    EXPO_PUBLIC_PASAJE_WEB: process.env.EXPO_PUBLIC_PASAJE_WEB,
    EXPO_PUBLIC_PASAJE_CLUSTER: process.env.EXPO_PUBLIC_PASAJE_CLUSTER,
  },
  Constants.expoConfig?.hostUri ?? null,
)
