// "Pagar pasaje" (online): scan the unit QR (https://<host>/pagar/<unidad>) or "Elegir unidad" (GET /units) ->
// confirm -> POST /pay/intent -> MWA signTransactions (fee payer = relayer, 0 SOL) -> POST /pay/submit -> big check.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { useState } from 'react'

import type { UnitInfo } from '@/pasaje/api'
import { payOnline, type PayResult } from '@/pasaje/flow'
import { faresText } from '@/pasaje/home'
import { loadUnits, saveUnits } from '@/pasaje/offline-store'
import { api, kv, useRider } from '@/pasaje/runtime'
import { BigButton, Body, Busy, Notice, QrScanner, RequireWallet, Screen, Success, Title, useAction } from '@/pasaje/ui'
import { UnitPicker } from '@/pasaje/unit-picker'
import { parseUnitQr, resolveUnit, unitLabel } from '@/pasaje/units'

export function PagarScreen() {
  return (
    <Screen>
      <RequireWallet why="El pasaje lo firma tu billetera. No necesitas SOL: Pasaje paga la comisión.">
        <PagarInner />
      </RequireWallet>
    </Screen>
  )
}

function PagarInner() {
  const router = useRouter()
  const qc = useQueryClient()
  const { owner, signTransactions } = useRider()
  const [scan, setScan] = useState(false)
  const [picker, setPicker] = useState(false)
  const [unit, setUnit] = useState<UnitInfo | null>(null)
  const [done, setDone] = useState<PayResult | null>(null)
  const action = useAction()

  const list = useQuery({
    enabled: picker,
    queryKey: ['pasaje-units'],
    queryFn: async () => {
      const fromApi = await api.units()
      return fromApi.length ? fromApi : loadUnits(kv)
    },
  })

  const choose = (text: string) =>
    action.run(async () => {
      setPicker(false)
      const found = await resolveUnit(text, api.unit)
      if (!found) throw new Error(`No encontramos la unidad "${text}".`)
      if (!found.info.active) throw new Error(`${unitLabel(found.info.name)} no está activa.`)
      saveUnits(kv, [found.info]) // so "Pagar sin internet" knows this unit later
      setUnit(found.info)
    })

  const onScan = (raw: string) => {
    const text = parseUnitQr(raw)
    if (!text) {
      action.setError('Ese QR no es de una unidad de Pasaje.')
      return
    }
    void choose(text)
  }

  const pay = () =>
    action.run(async () => {
      const r = await payOnline({ api, unit: unit!.normalized_name, owner: owner!, signTransactions })
      setDone(r)
      void qc.invalidateQueries({ queryKey: ['pasaje-pass'] })
    })

  if (done) {
    return (
      <Success line={faresText(done.faresAfter)} signature={done.signature} title={`¡Pagado! ${unitLabel(done.unitName)}`}>
        <Body>El chofer ya recibió el aviso en su teléfono.</Body>
        <BigButton icon="home" label="Listo" onPress={() => router.back()} />
      </Success>
    )
  }

  if (unit) {
    return (
      <>
        <Title>{`¿Pagar 1 pasaje a ${unitLabel(unit.name)}?`}</Title>
        {unit.route ? <Body>{`Ruta: ${unit.route}`}</Body> : null}
        <Body>Tu billetera te pedirá firmar. La comisión de red la paga Pasaje.</Body>
        {action.busy ? <Busy text="Firmando y enviando…" /> : null}
        <BigButton disabled={action.busy} icon="checkmark-circle" label="Sí, pagar" onPress={() => void pay()} />
        <BigButton disabled={action.busy} label="No, volver" onPress={() => setUnit(null)} variant="secondary" />
        {action.error ? <Notice kind="error" text={action.error} /> : null}
      </>
    )
  }

  return (
    <>
      <Title>Pagar pasaje</Title>
      <Body>Escanea el QR de la unidad. Si no tienes cámara, elige la unidad por su número o nombre.</Body>
      <BigButton icon="qr-code" label="Escanear QR de la unidad" onPress={() => setScan(true)} />
      <BigButton icon="list" label="Elegir unidad" onPress={() => setPicker(true)} variant="secondary" />
      {action.busy ? <Busy text="Buscando la unidad…" /> : null}
      {action.error ? <Notice kind="error" text={action.error} /> : null}
      {picker ? (
        list.isLoading ? (
          <Busy text="Cargando unidades…" />
        ) : (
          <UnitPicker
            note={list.isError ? 'No pudimos cargar la lista. Escribe el número de la unidad.' : !list.data?.length ? 'Escribe el número de la unidad.' : null}
            onPick={(t) => void choose(t)}
            units={list.data ?? []}
          />
        )
      ) : null}
      <QrScanner
        onClose={() => setScan(false)}
        onNoCamera={() => setPicker(true)}
        onScan={onScan}
        open={scan}
        title="Escanea el QR de la unidad"
      />
    </>
  )
}
