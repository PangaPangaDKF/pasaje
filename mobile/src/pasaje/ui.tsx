// Pasaje UI kit: VERY big buttons, big numbers, Spanish, one decision per screen (UI SPEC 2026-11-28).
import Ionicons from '@expo/vector-icons/Ionicons'
import { CameraView, useCameraPermissions } from 'expo-camera'
import * as Linking from 'expo-linking'
import { useCallback, useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { ActivityIndicator, Modal, Pressable, ScrollView, Text, TextInput, View } from 'react-native'

import { WalletUiConnectButton } from '@/features/wallet/ui/wallet-ui-connect-button'

import { errorText } from './api.ts'
import { explorerTx } from './config.ts'
import { config, useRider } from './runtime.ts'

export const GREEN = '#059669'
type IconName = ComponentProps<typeof Ionicons>['name']

export function Screen({ children }: { children: ReactNode }) {
  return (
    <ScrollView
      className="flex-1 bg-white dark:bg-black"
      contentContainerClassName="gap-4 px-4 py-4"
      contentContainerStyle={{ flexGrow: 1 }}
      keyboardShouldPersistTaps="handled"
    >
      {children}
    </ScrollView>
  )
}

/** Home / primary action: full width, at least 88 dp tall, 24 sp label. */
export function BigButton({
  label,
  hint,
  icon,
  onPress,
  disabled,
  variant = 'primary',
  testID,
}: {
  label: string
  hint?: string
  icon?: IconName
  onPress: () => void
  disabled?: boolean
  variant?: 'primary' | 'secondary' | 'danger'
  testID?: string
}) {
  const bg = { primary: 'bg-emerald-600', secondary: 'bg-neutral-200 dark:bg-neutral-800', danger: 'bg-red-600' }[variant]
  const fg = variant === 'secondary' ? 'text-neutral-900 dark:text-white' : 'text-white'
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
      className={`min-h-[88px] flex-row items-center gap-4 rounded-3xl px-5 py-4 ${bg} ${disabled ? 'opacity-50' : ''}`}
    >
      {icon ? <Ionicons color={variant === 'secondary' ? GREEN : '#FFFFFF'} name={icon} size={36} /> : null}
      <View className="flex-1">
        <Text className={`text-2xl font-bold ${fg}`}>{label}</Text>
        {hint ? <Text className={`text-base ${variant === 'secondary' ? 'text-neutral-600 dark:text-neutral-300' : 'text-emerald-50'}`}>{hint}</Text> : null}
      </View>
    </Pressable>
  )
}

export function Counter({ text, sub }: { text: string | null; sub?: string | null }) {
  return (
    <View className="items-center gap-1 rounded-3xl bg-emerald-50 px-4 py-6 dark:bg-emerald-950">
      <Ionicons color={GREEN} name="ticket" size={40} />
      <Text accessibilityRole="header" className="text-center text-4xl font-extrabold text-emerald-800 dark:text-emerald-100">
        {text ?? '—'}
      </Text>
      {sub ? <Text className="text-center text-base text-emerald-900 dark:text-emerald-200">{sub}</Text> : null}
    </View>
  )
}

export function Title({ children }: { children: ReactNode }) {
  return <Text className="text-3xl font-bold text-neutral-900 dark:text-white">{children}</Text>
}
export function Body({ children }: { children: ReactNode }) {
  return <Text className="text-lg leading-relaxed text-neutral-700 dark:text-neutral-200">{children}</Text>
}

export function Notice({ kind, text }: { kind: 'ok' | 'error' | 'warning' | 'info'; text: string }) {
  const color = {
    error: 'bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-100',
    info: 'bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-100',
    ok: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100',
    warning: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-100',
  }[kind]
  return <Text className={`rounded-2xl p-4 text-lg ${color}`}>{text}</Text>
}

export function Field({
  label,
  value,
  onChange,
  placeholder,
  numeric,
}: {
  label: string
  value: string
  onChange: (t: string) => void
  placeholder?: string
  numeric?: boolean
}) {
  return (
    <View className="gap-1">
      <Text className="text-base text-neutral-600 dark:text-neutral-300">{label}</Text>
      <TextInput
        accessibilityLabel={label}
        autoCapitalize="none"
        autoCorrect={false}
        className="rounded-2xl border border-neutral-300 px-4 py-4 text-2xl text-neutral-900 dark:border-neutral-700 dark:text-white"
        keyboardType={numeric ? 'number-pad' : 'default'}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor="#9CA3AF"
        value={value}
      />
    </View>
  )
}

export function Busy({ text }: { text: string }) {
  return (
    <View className="flex-row items-center gap-3 p-2">
      <ActivityIndicator color={GREEN} size="large" />
      <Text className="text-lg text-neutral-700 dark:text-neutral-200">{text}</Text>
    </View>
  )
}

/** Big green check + main line ("Te quedan 24 pasajes") + explorer link. */
export function Success({ title, line, signature, children }: { title: string; line?: string | null; signature?: string; children?: ReactNode }) {
  return (
    <View className="items-center gap-4 py-4">
      <Ionicons color={GREEN} name="checkmark-circle" size={140} />
      <Text className="text-center text-3xl font-extrabold text-neutral-900 dark:text-white">{title}</Text>
      {line ? <Text className="text-center text-4xl font-extrabold text-emerald-700 dark:text-emerald-300">{line}</Text> : null}
      {signature ? <TxLink signature={signature} /> : null}
      {children}
    </View>
  )
}

export function TxLink({ signature }: { signature: string }) {
  return (
    <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(explorerTx(signature, config))}>
      <View className="flex-row items-center gap-2 p-2">
        <Ionicons color={GREEN} name="open-outline" size={20} />
        <Text className="text-lg underline" style={{ color: GREEN }}>
          Ver la transacción en el explorador
        </Text>
      </View>
    </Pressable>
  )
}

/** Renders children only with a connected wallet (MWA); otherwise the big connect button. */
export function RequireWallet({ children, why }: { children: ReactNode; why: string }) {
  const { owner, connect } = useRider()
  if (owner) return <>{children}</>
  return (
    <View className="gap-4">
      <Notice kind="info" text={why} />
      <WalletUiConnectButton connect={connect} size="lg">
        Conectar billetera
      </WalletUiConnectButton>
    </View>
  )
}

/** Single-flight async action with busy flag + Spanish error (a double tap never signs twice). */
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const running = useRef(false)
  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    if (running.current) return undefined
    running.current = true
    setBusy(true)
    setError(null)
    try {
      return await fn()
    } catch (e) {
      setError(errorText(e))
      return undefined
    } finally {
      running.current = false
      setBusy(false)
    }
  }, [])
  return { busy, error, run, setError }
}

/** Full-screen QR scanner (expo-camera). Calls onScan once with the raw text. Works with no internet. */
export function QrScanner({
  open,
  title,
  onScan,
  onClose,
  onNoCamera,
}: {
  open: boolean
  title: string
  onScan: (text: string) => void
  onClose: () => void
  /** "No tengo cámara / no funciona" -> the unit picker. */
  onNoCamera?: () => void
}) {
  const [permission, requestPermission] = useCameraPermissions()
  const done = useRef(false) // a ref: the camera fires many frames before React commits state
  useEffect(() => {
    if (open) done.current = false
  }, [open])
  return (
    <Modal animationType="slide" onRequestClose={onClose} visible={open}>
      <View className="flex-1 gap-4 bg-black p-4 pt-12">
        <Text className="text-2xl font-bold text-white">{title}</Text>
        {!permission?.granted ? (
          <View className="gap-4">
            <Text className="text-lg text-white">Necesitamos la cámara para leer el código QR.</Text>
            <BigButton icon="camera" label="Permitir cámara" onPress={() => void requestPermission()} />
          </View>
        ) : (
          <CameraView
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={({ data }) => {
              if (done.current) return
              done.current = true
              onScan(data)
              onClose()
            }}
            onMountError={() => onNoCamera?.()}
            style={{ flex: 1, borderRadius: 24 }}
          />
        )}
        {onNoCamera ? (
          <BigButton
            icon="list"
            label="No puedo escanear: elegir unidad"
            onPress={() => {
              onClose()
              onNoCamera()
            }}
            variant="secondary"
          />
        ) : null}
        <BigButton label="Cerrar" onPress={onClose} variant="secondary" />
      </View>
    </Modal>
  )
}
