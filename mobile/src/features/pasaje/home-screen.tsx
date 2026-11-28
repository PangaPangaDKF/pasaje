// Rider home: the big counter "Te quedan N pasajes" + exactly 5 very big buttons (HOME_ACTIONS order). The wallet chip
// (MWA connect) sits on top; "Soy chofer" and the MWA test tools are small links at the bottom.
import { useRouter } from 'expo-router'
import { Pressable, Text, View } from 'react-native'

import { WalletUiConnectButton } from '@/features/wallet/ui/wallet-ui-connect-button'
import { ellipsify } from '@/features/wallet/util/ellipsify'
import { faresText, HOME_ACTIONS, HOME_ROUTES } from '@/pasaje/home'
import { usePass, useRider } from '@/pasaje/runtime'
import { C } from '@/pasaje/theme'
import { BigButton, Counter, Screen } from '@/pasaje/ui'

export function HomeScreen() {
  const router = useRouter()
  const { owner, connect, disconnect } = useRider()
  const pass = usePass(owner)
  const text = owner ? (pass.data ? faresText(pass.data.fares) : pass.isError ? 'No pudimos leer tus pasajes' : 'Cargando…') : 'Conecta tu billetera'
  const sub = !owner
    ? 'Tu plan de pasajes vive en Solana (devnet).'
    : pass.data?.stale
      ? `Sin internet: último dato${pass.data.at ? ` (${new Date(pass.data.at).toLocaleString('es-VE')})` : ''}`
      : pass.data
        ? `Pagos sin internet listos: ${pass.data.offlineLocal}`
        : null

  return (
    <Screen>
      <View className="flex-row items-center justify-between gap-2">
        {owner ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Billetera conectada. Mantén presionado para desconectar" onLongPress={() => void disconnect()}>
            <Text
              className="overflow-hidden rounded-full px-4 py-3 text-base font-semibold"
              style={{ backgroundColor: C.surface, borderColor: C.line, borderWidth: 1, color: C.text }}
            >
              {`Billetera ${ellipsify(owner)}`}
            </Text>
          </Pressable>
        ) : (
          <WalletUiConnectButton connect={connect} size="md">
            Conectar billetera
          </WalletUiConnectButton>
        )}
      </View>

      <Counter sub={sub} text={text} />

      {HOME_ACTIONS.map((a) => (
        <BigButton
          hint={a.hint}
          icon={a.icon}
          key={a.id}
          label={a.label}
          onPress={() => router.push(HOME_ROUTES[a.id] as never)}
          testID={`home-${a.id}`}
        />
      ))}

      <View className="mt-2 flex-row justify-between">
        <Pressable accessibilityRole="link" className="min-h-[56px] justify-center" onPress={() => router.push('/chofer' as never)}>
          <Text className="p-3 text-lg font-bold" style={{ color: C.green }}>
            Soy chofer
          </Text>
        </Pressable>
        <Pressable accessibilityRole="link" className="min-h-[56px] justify-center" onPress={() => router.push('/tools/wallet-actions' as never)}>
          <Text className="p-3 text-lg" style={{ color: C.muted }}>
            Pruebas de billetera (MWA)
          </Text>
        </Pressable>
      </View>
    </Screen>
  )
}
