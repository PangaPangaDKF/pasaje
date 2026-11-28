import '../global.css'

import { Stack } from 'expo-router/stack'

import { AppProviders } from '@/features/core/data-access/app-providers'
import { useTheme } from '@/features/shell/data-access/use-theme'

// One stack: the rider home (5 big buttons) and one screen per button; "Soy chofer"; the template's MWA test tools.
export default function Layout() {
  return (
    <AppProviders>
      <AppStack />
    </AppProviders>
  )
}

const TITLES: Record<string, string> = {
  index: 'Pasaje',
  pagar: 'Pagar pasaje',
  consultar: 'Consultar pasajes',
  preparar: 'Preparar pago sin internet',
  'sin-internet': 'Pagar sin internet',
  comprar: 'Comprar plan',
  chofer: 'Modo chofer',
}

function AppStack() {
  const { navigationHeaderOptions } = useTheme()
  return (
    <Stack screenOptions={{ ...navigationHeaderOptions, headerTitleStyle: { ...navigationHeaderOptions.headerTitleStyle, fontSize: 22, fontWeight: '700' } }}>
      {Object.entries(TITLES).map(([name, title]) => (
        <Stack.Screen key={name} name={name} options={{ title }} />
      ))}
      <Stack.Screen name="tools" options={{ headerShown: false }} />
      <Stack.Screen name="settings" options={{ headerShown: false }} />
    </Stack>
  )
}
