// Phone features with graceful fallbacks (React Native only).
// expo-sms / expo-haptics / expo-notifications are OPTIONAL: Expo's Metro config allows optional requires inside
// try/catch (allowOptionalDependencies), so the app builds and works without them and uses them when installed
// (`npx expo install expo-sms expo-haptics expo-notifications`, then rebuild):
//   SMS          expo-sms composer            -> fallback: Linking "sms:<n>?body=…" (also the native composer)
//   vibration    expo-haptics success pattern -> fallback: react-native Vibration (android.permission.VIBRATE)
//   notification expo-notifications local     -> fallback: none (the driver screen shows the big green card + vibrates)
import { Linking, Vibration } from 'react-native'

import { smsUri } from './sms.ts'

interface SmsModule {
  isAvailableAsync(): Promise<boolean>
  sendSMSAsync(addresses: string[], message: string): Promise<{ result: string }>
}
interface HapticsModule {
  notificationAsync(type?: unknown): Promise<void>
  NotificationFeedbackType: { Success: unknown }
  impactAsync?(style?: unknown): Promise<void>
  ImpactFeedbackStyle?: { Medium: unknown }
}
interface NotificationsModule {
  getPermissionsAsync(): Promise<{ granted: boolean }>
  requestPermissionsAsync(): Promise<{ granted: boolean }>
  setNotificationHandler(h: { handleNotification: () => Promise<Record<string, boolean>> }): void
  setNotificationChannelAsync?(id: string, c: { name: string; importance: number; vibrationPattern?: number[] }): Promise<unknown>
  AndroidImportance?: { MAX: number }
  scheduleNotificationAsync(r: { content: { title: string; body: string; sound?: boolean }; trigger: null }): Promise<string>
}

// Metro marks a dependency optional ONLY when the require() sits directly inside a try block (not in a helper).
let Sms: SmsModule | null = null
let Haptics: HapticsModule | null = null
let Notifications: NotificationsModule | null = null
try {
  Sms = require('expo-sms')
} catch {
  Sms = null
}
try {
  Haptics = require('expo-haptics')
} catch {
  Haptics = null
}
try {
  Notifications = require('expo-notifications')
} catch {
  Notifications = null
}

export const nativeCapabilities = {
  expoSms: !!Sms,
  haptics: !!Haptics,
  notifications: !!Notifications,
}

/** Opens the phone's SMS composer with the body ready; the rider only taps "send". Works with no mobile data. */
export async function openSmsComposer(number: string, body: string): Promise<'composer' | 'link'> {
  if (Sms) {
    try {
      if (await Sms.isAvailableAsync()) {
        await Sms.sendSMSAsync([number], body)
        return 'composer'
      }
    } catch {
      /* fall back to the sms: link */
    }
  }
  await Linking.openURL(smsUri(number, body))
  return 'link'
}

/** Strong "you got paid" buzz. */
export function buzz() {
  Vibration.vibrate([0, 250, 120, 250]) // long enough to feel while driving
  Haptics?.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined)
}

/** Light haptic tick on every big button press (Seeker-app feel). expo-haptics when installed, else a 12 ms buzz. */
export function tap() {
  if (Haptics?.impactAsync) {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle?.Medium).catch(() => undefined)
    return
  }
  Vibration.vibrate(12)
}

let notifReady: Promise<boolean> | null = null
/** Ask once; true when local notifications can be shown. */
export function prepareNotifications(): Promise<boolean> {
  if (!Notifications) return Promise.resolve(false)
  notifReady ??= (async () => {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
    })
    await Notifications.setNotificationChannelAsync?.('pasajes', {
      name: 'Pasajes recibidos',
      importance: Notifications.AndroidImportance?.MAX ?? 5,
      vibrationPattern: [0, 250, 120, 250],
    })
    const cur = await Notifications.getPermissionsAsync()
    return cur.granted || (await Notifications.requestPermissionsAsync()).granted
  })().catch(() => false)
  return notifReady
}

/** Local notification "Pasaje recibido · Unidad 14" (when expo-notifications is installed and allowed). */
export async function notifyLocal(title: string, body: string): Promise<boolean> {
  if (!Notifications || !(await prepareNotifications())) return false
  try {
    await Notifications.scheduleNotificationAsync({ content: { title, body, sound: true }, trigger: null })
    return true
  } catch {
    return false
  }
}
