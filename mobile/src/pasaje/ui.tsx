// Pasaje UI kit: VERY big buttons, big numbers, Spanish, one decision per screen (UI SPEC 2026-11-28).
// Identity (owner 2026-11-28): Solana purple -> green gradient on AMOLED black, Seeker-app look, haptic tick on press.
import Ionicons from '@expo/vector-icons/Ionicons'
import { CameraView, useCameraPermissions } from 'expo-camera'
import * as Linking from 'expo-linking'
import { useCallback, useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import Svg, { Defs, LinearGradient, Rect, Stop, Text as SvgText } from 'react-native-svg'

import { WalletUiConnectButton } from '@/features/wallet/ui/wallet-ui-connect-button'

import { errorText } from './api.ts'
import { explorerTx } from './config.ts'
import { tap } from './native.ts'
import { config, useRider } from './runtime.ts'
import { C, GRADIENT, splitCount } from './theme.ts'

/** Pasaje green (Solana #14F195): success marks, live status, links on black. */
export const GREEN = C.green
type IconName = ComponentProps<typeof Ionicons>['name']

/** Fills its (relative, overflow-hidden) parent with the Solana gradient. */
export function GradientFill({ radius = 0 }: { radius?: number }) {
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg height="100%" width="100%">
        <Defs>
          <LinearGradient id="psj-fill" x1="0" x2="1" y1="0" y2="1">
            <Stop offset="0" stopColor={GRADIENT[0]} />
            <Stop offset="1" stopColor={GRADIENT[1]} />
          </LinearGradient>
        </Defs>
        <Rect fill="url(#psj-fill)" height="100%" rx={radius} width="100%" />
      </Svg>
    </View>
  )
}

/** A number drawn in gradient text (the big fare counter). Decorative: the parent carries the accessible label. */
export function GradientNumber({ value, size = 104 }: { value: string; size?: number }) {
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ height: Math.round(size * 1.1), width: '100%' }}>
      <Svg height="100%" width="100%">
        <Defs>
          <LinearGradient id="psj-num" x1="0" x2="1" y1="0" y2="1">
            <Stop offset="0" stopColor={GRADIENT[0]} />
            <Stop offset="1" stopColor={GRADIENT[1]} />
          </LinearGradient>
        </Defs>
        <SvgText fill="url(#psj-num)" fontSize={size} fontWeight="900" textAnchor="middle" x="50%" y={Math.round(size * 0.9)}>
          {value}
        </SvgText>
      </Svg>
    </View>
  )
}

export function Screen({ children }: { children: ReactNode }) {
  return (
    <ScrollView
      className="flex-1"
      contentContainerClassName="gap-5 px-5 py-5"
      contentContainerStyle={{ flexGrow: 1 }}
      keyboardShouldPersistTaps="handled"
      style={{ backgroundColor: C.bg }}
    >
      {children}
    </ScrollView>
  )
}

/**
 * Home / primary action: full width, at least 88 dp tall, 24 sp bold label.
 * primary = Solana gradient + black ink · secondary = outline on surface · danger = coral + black ink.
 */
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
  const ink = variant === 'secondary' ? C.text : C.ink
  const hintColor = variant === 'secondary' ? C.muted : C.ink
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={() => {
        tap()
        onPress()
      }}
      testID={testID}
      className={`min-h-[88px] flex-row items-center gap-4 overflow-hidden px-6 py-5 ${disabled ? 'opacity-50' : ''}`}
      style={({ pressed }) => [
        { borderRadius: 28, transform: [{ scale: pressed ? 0.98 : 1 }] },
        variant === 'secondary' && { backgroundColor: C.surface, borderColor: C.purple, borderWidth: 2 },
        variant === 'danger' && { backgroundColor: C.danger },
      ]}
    >
      {variant === 'primary' ? <GradientFill radius={28} /> : null}
      {icon ? <Ionicons color={variant === 'secondary' ? C.green : C.ink} name={icon} size={38} /> : null}
      <View className="flex-1">
        <Text className="text-2xl font-extrabold" style={{ color: ink }}>
          {label}
        </Text>
        {hint ? (
          <Text className="text-base font-semibold" style={{ color: hintColor }}>
            {hint}
          </Text>
        ) : null}
      </View>
    </Pressable>
  )
}

/** The big fare counter: the number in Solana-gradient text on black, inside a gradient border. */
export function Counter({ text, sub }: { text: string | null; sub?: string | null }) {
  const parts = splitCount(text)
  return (
    <View className="overflow-hidden p-[2px]" style={{ borderRadius: 32 }}>
      <GradientFill radius={32} />
      <View
        accessible
        accessibilityLabel={[text ?? '—', sub].filter(Boolean).join('. ')}
        accessibilityRole="header"
        className="items-center gap-1 px-4 py-6"
        style={{ backgroundColor: C.bg, borderRadius: 30 }}
      >
        <Ionicons color={C.green} name="ticket" size={36} />
        {parts ? (
          <>
            {parts.before ? <Text className="text-center text-xl font-semibold" style={{ color: C.muted }}>{parts.before}</Text> : null}
            <GradientNumber value={parts.count} />
            {parts.after ? <Text className="text-center text-xl font-semibold" style={{ color: C.muted }}>{parts.after}</Text> : null}
          </>
        ) : (
          <Text className="text-center text-3xl font-extrabold" style={{ color: C.text }}>
            {text ?? '—'}
          </Text>
        )}
        {sub ? <Text className="text-center text-base" style={{ color: C.muted }}>{sub}</Text> : null}
      </View>
    </View>
  )
}

export function Title({ children }: { children: ReactNode }) {
  return (
    <Text className="text-3xl font-extrabold" style={{ color: C.text }}>
      {children}
    </Text>
  )
}
export function Body({ children }: { children: ReactNode }) {
  return (
    <Text className="text-lg leading-relaxed" style={{ color: C.text }}>
      {children}
    </Text>
  )
}

export function Notice({ kind, text }: { kind: 'ok' | 'error' | 'warning' | 'info'; text: string }) {
  const [backgroundColor, color] = {
    error: [C.badBg, C.badText],
    info: [C.infoBg, C.infoText],
    ok: [C.okBg, C.okText],
    warning: [C.warnBg, C.warnText],
  }[kind]
  return (
    <Text className="overflow-hidden rounded-2xl p-4 text-lg" style={{ backgroundColor, color }}>
      {text}
    </Text>
  )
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
    <View className="gap-2">
      <Text className="text-base font-semibold" style={{ color: C.muted }}>
        {label}
      </Text>
      <TextInput
        accessibilityLabel={label}
        autoCapitalize="none"
        autoCorrect={false}
        className="min-h-[64px] rounded-3xl px-5 py-4 text-2xl"
        keyboardType={numeric ? 'number-pad' : 'default'}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor="#8A8AA0"
        selectionColor={C.purple}
        style={{ backgroundColor: C.surface, borderColor: C.line, borderWidth: 2, color: C.text }}
        value={value}
      />
    </View>
  )
}

export function Busy({ text }: { text: string }) {
  return (
    <View className="flex-row items-center gap-3 p-2">
      <ActivityIndicator color={C.green} size="large" />
      <Text className="text-lg" style={{ color: C.text }}>
        {text}
      </Text>
    </View>
  )
}

/** Big green check on a gradient halo + main line ("Te quedan 24 pasajes") + explorer link. */
export function Success({ title, line, signature, children }: { title: string; line?: string | null; signature?: string; children?: ReactNode }) {
  return (
    <View className="items-center gap-4 py-4">
      <View className="items-center justify-center overflow-hidden" style={{ borderRadius: 80, height: 160, width: 160 }}>
        <GradientFill radius={80} />
        <Ionicons color={C.ink} name="checkmark" size={110} />
      </View>
      <Text className="text-center text-3xl font-extrabold" style={{ color: C.text }}>
        {title}
      </Text>
      {line ? (
        <Text className="text-center text-4xl font-extrabold" style={{ color: C.green }}>
          {line}
        </Text>
      ) : null}
      {signature ? <TxLink signature={signature} /> : null}
      {children}
    </View>
  )
}

export function TxLink({ signature }: { signature: string }) {
  return (
    <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(explorerTx(signature, config))}>
      <View className="min-h-[48px] flex-row items-center gap-2 p-2">
        <Ionicons color={C.purpleText} name="open-outline" size={20} />
        <Text className="text-lg font-semibold underline" style={{ color: C.purpleText }}>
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
