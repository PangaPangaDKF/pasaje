// Driver mode ("Soy chofer"): the unit QR riders scan, the live list of paid fares (notifier SSE) with vibration + a
// local notification "Pasaje recibido · Unidad 14", and "Escanear pago sin internet" (the rider's signed QR, relayed
// online by this phone: POST /driver/relay-qr; the API verifies the RIDER's signature, so the driver cannot forge it).
import { useEffect, useRef, useState } from 'react'
import { Text, View } from 'react-native'
import QRCode from 'react-native-qrcode-svg'

import type { FareEvent, RedeemResult, UnitInfo } from '@/pasaje/api'
import { fareCard, haceText, mergeFares } from '@/pasaje/driver'
import { buzz, notifyLocal, prepareNotifications } from '@/pasaje/native'
import { parseQrPayload } from '@/pasaje/offline-builder'
import { api, config, loadDriverUnit, notifier, saveDriverUnit, useRider } from '@/pasaje/runtime'
import { connectSse } from '@/pasaje/sse'
import { C } from '@/pasaje/theme'
import { BigButton, Body, Busy, Field, GREEN, Notice, QrScanner, Screen, Title, useAction } from '@/pasaje/ui'
import { payUrl, resolveUnit, unitLabel } from '@/pasaje/units'

export function ChoferScreen() {
  const [unit, setUnit] = useState<UnitInfo | null>(null)
  const [typed, setTyped] = useState(loadDriverUnit())
  const action = useAction()

  const open = (text: string) =>
    action.run(async () => {
      const r = await resolveUnit(text, api.unit)
      if (!r) throw new Error(`No existe la unidad "${text}".`)
      saveDriverUnit(r.name)
      setUnit(r.info)
      void prepareNotifications()
    })

  useEffect(() => {
    const saved = loadDriverUnit()
    if (saved) void open(saved)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (unit) return <DriverPanel onExit={() => setUnit(null)} unit={unit} />

  return (
    <Screen>
      <Title>Soy chofer</Title>
      <Body>Escribe el número de tu unidad. Verás su QR y cada pasaje pagado al instante.</Body>
      <Field label="Número o nombre de la unidad" numeric={/^\d*$/.test(typed)} onChange={setTyped} placeholder="14" value={typed} />
      {action.busy ? <Busy text="Buscando la unidad…" /> : null}
      <BigButton disabled={!typed.trim() || action.busy} icon="bus" label="Abrir mi unidad" onPress={() => void open(typed)} />
      {action.error ? <Notice kind="error" text={action.error} /> : null}
    </Screen>
  )
}

function DriverPanel({ unit, onExit }: { unit: UnitInfo; onExit: () => void }) {
  const { owner } = useRider()
  const [fares, setFares] = useState<FareEvent[]>([])
  const [status, setStatus] = useState<'conectando' | 'conectado' | 'reconectando'>('conectando')
  const [flash, setFlash] = useState<FareEvent | null>(null)
  const [scan, setScan] = useState(false)
  const [relayed, setRelayed] = useState<RedeemResult | null>(null)
  const [, tick] = useState(0)
  const action = useAction()
  const name = unitLabel(unit.name)
  const seen = useRef(new Set<string>()) // keys already shown: the SSE may replay, /today may overlap

  useEffect(() => {
    let alive = true
    notifier
      .today(unit.normalized_name)
      .then((t) => {
        if (!alive) return
        for (const e of t.fares) seen.current.add(e.key)
        setFares((l) => mergeFares(l, t.fares)[0])
      })
      .catch(() => undefined)
    const h = connectSse(notifier.streamUrl(unit.normalized_name), {
      onStatus: setStatus,
      onMessage: (m) => {
        if (m.event !== 'pasaje') return
        let ev: FareEvent
        try {
          ev = JSON.parse(m.data) as FareEvent
        } catch {
          return
        }
        if (typeof ev.key !== 'string' || seen.current.has(ev.key)) return
        seen.current.add(ev.key)
        buzz()
        const c = fareCard(ev, unit.name)
        void notifyLocal(c.title, c.detail)
        setFlash(ev)
        setFares((l) => mergeFares(l, [ev])[0])
      },
    })
    const t = setInterval(() => tick((x) => x + 1), 1000)
    return () => {
      alive = false
      h.close()
      clearInterval(t)
    }
  }, [unit.normalized_name, unit.name])

  const relay = (raw: string) =>
    action.run(async () => {
      if (!parseQrPayload(raw)) throw new Error('Ese QR no es un pago sin internet de Pasaje.')
      setRelayed(await api.relayQr(raw.trim()))
    })

  const today = fares.reduce((s, e) => s + Number(e.fares ?? 1), 0)
  return (
    <Screen>
      <View className="flex-row items-center justify-between">
        <Title>{name}</Title>
        <Text
          className="overflow-hidden rounded-full px-3 py-1 text-base font-bold"
          style={{
            borderColor: status === 'conectado' ? C.green2 : C.line,
            borderWidth: 1,
            color: status === 'conectado' ? C.green : C.amber,
          }}
        >
          {status === 'conectado' ? '● En vivo' : status === 'reconectando' ? 'Reconectando…' : 'Conectando…'}
        </Text>
      </View>
      {unit.route ? <Body>{unit.route}</Body> : null}
      {owner && owner === unit.driver ? <Notice kind="ok" text="Esta billetera es la del chofer de la unidad." /> : null}

      {flash ? (
        <View className="gap-1 rounded-3xl p-6" style={{ backgroundColor: C.green }}>
          <Text className="text-3xl font-extrabold" style={{ color: C.ink }}>
            {fareCard(flash, unit.name).title}
          </Text>
          <Text className="text-xl font-semibold" style={{ color: C.ink }}>
            {`${fareCard(flash, unit.name).detail} · ${haceText(flash.confirmed_at)}`}
          </Text>
        </View>
      ) : null}

      {/* The unit QR stays black on white: cameras need the contrast. */}
      <View className="items-center gap-2 rounded-3xl bg-white p-4">
        <QRCode color="#000000" quietZone={12} size={260} value={payUrl(config.web, unit.name)} />
        <Text className="text-center text-xl font-extrabold" style={{ color: C.ink }}>
          {`Paga tu pasaje · ${name}`}
        </Text>
      </View>

      <BigButton icon="scan" label="Escanear pago sin internet" hint="El pasajero te muestra su QR firmado" onPress={() => setScan(true)} />
      {action.busy ? <Busy text="Verificando y cobrando…" /> : null}
      {relayed ? <Notice kind="ok" text={`Pago sin internet cobrado${relayed.duplicate ? ' (ya estaba registrado)' : ''}. ${relayed.mensaje ?? ''}`} /> : null}
      {action.error ? <Notice kind="error" text={action.error} /> : null}

      <Text className="text-2xl font-extrabold" style={{ color: C.text }}>
        {`Hoy: ${today} ${today === 1 ? 'pasaje' : 'pasajes'}`}
      </Text>
      {fares.length === 0 ? <Body>Todavía no hay pasajes hoy.</Body> : null}
      {fares.slice(0, 30).map((e) => {
        const c = fareCard(e, unit.name)
        return (
          <View className="rounded-3xl p-4" key={e.key} style={{ backgroundColor: C.surface, borderColor: C.green, borderWidth: 2 }}>
            <Text className="text-xl font-extrabold" style={{ color: GREEN }}>
              {c.title}
            </Text>
            <Text className="text-base" style={{ color: C.muted }}>
              {`${c.detail}${e.hora ? ` · ${e.hora}` : ''} · ${haceText(e.confirmed_at)}`}
            </Text>
          </View>
        )
      })}
      <BigButton label="Cambiar de unidad" onPress={onExit} variant="secondary" />
      <QrScanner onClose={() => setScan(false)} onScan={(t) => void relay(t)} open={scan} title="Escanea el QR del pasajero" />
    </Screen>
  )
}
