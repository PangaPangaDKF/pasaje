// "Preparar pago sin internet" (online, before travelling): POST /offline/setup creates/refreshes K durable-nonce slots
// (authority = relayer) and the phone caches them + the units (name + driver_token) it can pay offline.
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import type { UnitInfo } from '@/pasaje/api'
import { availableSlots, loadKit, loadUnits, saveKit, saveUnits } from '@/pasaje/offline-store'
import { api, config, kv, useRider } from '@/pasaje/runtime'
import { BigButton, Body, Busy, Field, Notice, RequireWallet, Screen, Success, Title, useAction } from '@/pasaje/ui'
import { resolveUnit, unitLabel } from '@/pasaje/units'

const MAX_UNITS = 40

export function PrepararScreen() {
  return (
    <Screen>
      <RequireWallet why="Conecta tu billetera (con internet) para preparar tus pagos sin internet.">
        <Inner />
      </RequireWallet>
    </Screen>
  )
}

function Inner() {
  const qc = useQueryClient()
  const { owner } = useRider()
  const [result, setResult] = useState<{ slots: number; units: number } | null>(null)
  const [extra, setExtra] = useState('')
  const action = useAction()
  const kit = loadKit(kv, owner!)
  const cached = loadUnits(kv)

  const prepare = () =>
    action.run(async () => {
      const k = await api.offlineSetup(owner!)
      const stored = saveKit(kv, k)
      // units: the public list (+ driver_token per unit), the units already cached, and any typed by the rider
      const listed = await api.units().catch(() => [])
      const names = [...new Set([...listed.map((u) => u.normalized_name ?? u.name), ...cached.map((u) => u.normalized_name), ...extra.split(',').map((s) => s.trim()).filter(Boolean)])].slice(0, MAX_UNITS)
      const infos: UnitInfo[] = []
      for (const n of names) {
        const known = listed.find((u) => (u.normalized_name ?? u.name) === n && u.driver_token && u.normalized_name)
        if (known) {
          infos.push(known as UnitInfo)
          continue
        }
        const r = await resolveUnit(n, api.unit).catch(() => null)
        if (r?.info.active) infos.push(r.info)
      }
      const all = saveUnits(kv, infos)
      setResult({ slots: availableSlots(stored).length, units: all.length })
      void qc.invalidateQueries({ queryKey: ['pasaje-pass'] })
    })

  if (result) {
    return (
      <Success line={`${result.slots} pagos sin internet listos`} title="¡Preparado!">
        <Body>{`Unidades guardadas en este teléfono: ${result.units}. Ya puedes pagar sin datos con "Pagar sin internet".`}</Body>
        {!config.providerSms ? <Notice kind="warning" text="Este APK no tiene número del proveedor SMS: usa el QR firmado para el chofer." /> : null}
        <BigButton label="Preparar otra vez" onPress={() => setResult(null)} variant="secondary" />
      </Success>
    )
  }

  return (
    <>
      <Title>Preparar pago sin internet</Title>
      <Body>Hazlo antes de salir, con datos. Tu teléfono guarda unos pagos listos para firmar sin internet.</Body>
      <Body>{`Ahora tienes ${availableSlots(kit).length} listos y ${cached.length} unidades guardadas.`}</Body>
      {cached.length ? <Body>{cached.slice(0, 8).map((u) => unitLabel(u.name)).join(', ')}</Body> : null}
      <Field label="¿Otras unidades donde viajas? (números, separados por coma)" onChange={setExtra} placeholder="14, 22" value={extra} />
      <Notice kind="info" text="Cada SMS de pago lo cobra el proveedor de mensajes de tu saldo. Tu número debe estar inscrito en Pasaje." />
      {action.busy ? <Busy text="Preparando…" /> : null}
      <BigButton disabled={action.busy} icon="cloud-download" label="Preparar ahora" onPress={() => void prepare()} />
      {action.error ? <Notice kind="error" text={action.error} /> : null}
    </>
  )
}
