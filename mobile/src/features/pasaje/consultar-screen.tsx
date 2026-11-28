// "Consultar pasajes": the big number from the chain (GET /pass/:owner) + offline payments ready on this phone.
import { consultaText, faresText } from '@/pasaje/home'
import { usePass, useRider } from '@/pasaje/runtime'
import { BigButton, Body, Busy, Counter, Notice, RequireWallet, Screen } from '@/pasaje/ui'

export function ConsultarScreen() {
  return (
    <Screen>
      <RequireWallet why="Conecta tu billetera para ver cuántos pasajes te quedan.">
        <Inner />
      </RequireWallet>
    </Screen>
  )
}

function Inner() {
  const { owner } = useRider()
  const pass = usePass(owner)
  const d = pass.data
  return (
    <>
      {pass.isLoading ? <Busy text="Leyendo tu plan en Solana…" /> : null}
      <Counter sub={d ? consultaText(d.fares, d.offlineLocal) : null} text={d ? faresText(d.fares) : null} />
      {d?.stale ? (
        <Notice kind="warning" text={`Sin internet: este es el último dato guardado${d.at ? ` (${new Date(d.at).toLocaleString('es-VE')})` : ''}.`} />
      ) : null}
      {d?.info && !d.info.exists ? <Notice kind="info" text='Todavía no tienes plan. Toca "Comprar plan" en el inicio.' /> : null}
      {d?.info?.price_per_fare_usdc ? <Body>{`Cada pasaje de tu plan vale ${d.info.price_per_fare_usdc} USDC.`}</Body> : null}
      {d?.info ? <Body>{`Viajes pagados en total: ${d.info.rides_total}`}</Body> : null}
      {typeof d?.info?.offline_slots === 'number' ? (
        <Body>{`Pagos sin internet activos en el servidor: ${d.info.offline_slots}`}</Body>
      ) : null}
      {pass.isError ? <Notice kind="error" text="No pudimos leer tus pasajes. Intenta de nuevo." /> : null}
      <BigButton icon="refresh" label="Actualizar" onPress={() => void pass.refetch()} variant="secondary" />
    </>
  )
}
