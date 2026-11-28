// "Comprar plan": 5 USDC = 25 pasajes (price read from the chain by the API). POST /buy/intent -> MWA signTransactions
// (fee payer = relayer; it also sponsors the FarePass rent once) -> POST /pay/submit -> "Te quedan N pasajes".
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { useState } from 'react'

import { buyPlan } from '@/pasaje/flow'
import { faresText } from '@/pasaje/home'
import { api, useRider } from '@/pasaje/runtime'
import { BigButton, Body, Busy, Counter, Notice, RequireWallet, Screen, Success, Title, useAction } from '@/pasaje/ui'

export function ComprarScreen() {
  return (
    <Screen>
      <RequireWallet why="Conecta tu billetera con USDC de devnet para comprar tu plan.">
        <Inner />
      </RequireWallet>
    </Screen>
  )
}

function Inner() {
  const router = useRouter()
  const qc = useQueryClient()
  const { owner, signTransactions } = useRider()
  const [done, setDone] = useState<{ signature: string; fares: string | null } | null>(null)
  const action = useAction()
  const plans = useQuery({ queryKey: ['pasaje-plans'], queryFn: () => api.plans(), retry: 0 })
  const plan = plans.data?.plans[0]
  const priceText = plan ? `${plan.price_usdc ?? plan.onchain_usdc} USDC = ${plan.fares} pasajes` : '5 USDC = 25 pasajes'

  const buy = () =>
    action.run(async () => {
      const r = await buyPlan({ api, owner: owner!, signTransactions, plan: plan?.id })
      const p = await api.pass(owner!).catch(() => null)
      setDone({ signature: r.signature, fares: p?.fares ?? null })
      void qc.invalidateQueries({ queryKey: ['pasaje-pass'] })
    })

  if (done) {
    return (
      <Success line={done.fares ? faresText(done.fares) : null} signature={done.signature} title="¡Plan comprado!">
        <BigButton icon="home" label="Listo" onPress={() => router.back()} />
      </Success>
    )
  }

  return (
    <>
      <Title>Comprar plan</Title>
      <Counter sub={plan?.price_per_fare_usdc ? `${plan.price_per_fare_usdc} USDC por pasaje` : null} text={priceText} />
      {plan?.street_fare_bs ? <Body>{`El pasaje en la calle cuesta ${plan.street_fare_bs} Bs. Con el plan pagas menos y el chofer cobra en dólares digitales.`}</Body> : null}
      {plan && plan.matches_plan === false ? <Notice kind="warning" text={`Precio en la red hoy: ${plan.onchain_usdc} USDC.`} /> : null}
      <Body>Pagas con USDC de tu billetera (devnet). La comisión de red la paga Pasaje.</Body>
      {action.busy ? <Busy text="Firmando y enviando…" /> : null}
      <BigButton disabled={action.busy} icon="cart" label="Comprar con mi billetera" onPress={() => void buy()} />
      {plans.isError ? <Notice kind="warning" text="No pudimos leer el precio. Revisa tu conexión." /> : null}
      {action.error ? <Notice kind="error" text={action.error} /> : null}
    </>
  )
}
