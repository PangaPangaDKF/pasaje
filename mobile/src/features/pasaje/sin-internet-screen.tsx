// "Pagar sin internet": scan the unit QR with no data (or pick a cached unit) -> build the exact offline message ->
// the wallet signs it locally (MWA needs no internet) -> deliver by ONE SMS "PSJ <unidad> <k> <firma>" to the provider
// (native composer, paid from saldo) or a big signed QR the driver's online phone scans. With weak data the same tiny
// payload can go over HTTP (POST /offline/redeem). Neither the driver nor the provider can forge or change the fare.
import { useState } from 'react'
import { View } from 'react-native'
import QRCode from 'react-native-qrcode-svg'

import { signOfflineFare } from '@/pasaje/flow'
import { nativeCapabilities, openSmsComposer } from '@/pasaje/native'
import {
  availableSlots,
  loadKit,
  loadPending,
  loadUnits,
  markUsed,
  savePending,
  unmarkUsed,
  type PendingOffline,
} from '@/pasaje/offline-store'
import { faresText } from '@/pasaje/home'
import { api, config, kv, useRider } from '@/pasaje/runtime'
import { fitsOneSms } from '@/pasaje/sms'
import { BigButton, Body, Busy, Notice, QrScanner, RequireWallet, Screen, Success, Title, useAction } from '@/pasaje/ui'
import { UnitPicker } from '@/pasaje/unit-picker'
import { findCachedUnit, parseUnitQr, unitLabel } from '@/pasaje/units'

export function SinInternetScreen() {
  return (
    <Screen>
      <RequireWallet why="Conecta tu billetera una vez (con datos). Después firma sin internet.">
        <Inner />
      </RequireWallet>
    </Screen>
  )
}

function Inner() {
  const { owner, signTransactions } = useRider()
  const [scan, setScan] = useState(false)
  const [picker, setPicker] = useState(false)
  const [signed, setSigned] = useState<PendingOffline | null>(null)
  const [showQr, setShowQr] = useState(false)
  const [sent, setSent] = useState<string | null>(null)
  const action = useAction()
  const kit = loadKit(kv, owner!)
  const units = loadUnits(kv)
  const free = availableSlots(kit)
  const pending = loadPending(kv, owner!)

  const sign = (text: string) =>
    action.run(async () => {
      setPicker(false)
      if (!kit || !free.length) throw new Error('No tienes pagos sin internet listos. Usa "Preparar pago sin internet" cuando tengas datos.')
      const unit = findCachedUnit(units, text)
      if (!unit) throw new Error(`La unidad "${text}" no está guardada en este teléfono. Prepárala con datos antes de salir.`)
      const slot = free[0]
      markUsed(kv, owner!, slot.k) // write-ahead: never sign two fares with one slot from this phone
      let s
      try {
        s = await signOfflineFare({ kit, slot, unit, owner: owner!, signTransactions })
      } catch (e) {
        unmarkUsed(kv, owner!, slot.k) // no signature exists: the slot is free again
        throw e
      }
      const p: PendingOffline = { k: s.k, unitName: s.unitName, signature: s.signature, sms: s.sms, qr: s.qr, at: new Date().toISOString() }
      savePending(kv, owner!, p)
      setSigned(p)
    })

  const sendSms = (p: PendingOffline) =>
    action.run(async () => {
      if (!config.providerSms) throw new Error('Falta el número del proveedor SMS en esta app. Muestra el QR al chofer.')
      await openSmsComposer(config.providerSms, p.sms)
    })

  const sendHttp = (p: PendingOffline) =>
    action.run(async () => {
      const r = await api.offlineRedeem({ owner: owner!, unit: p.unitName, k: p.k, signature: p.signature })
      setSent(r.mensaje ?? (r.fares_left ? faresText(r.fares_left) : 'Pago registrado'))
    })

  if (sent) {
    return (
      <Success line={sent} title="¡Pagado!">
        <BigButton label="Listo" onPress={() => { setSent(null); setSigned(null) }} />
      </Success>
    )
  }

  if (signed) {
    return (
      <>
        <Title>{`Pago firmado · ${unitLabel(signed.unitName)}`}</Title>
        <Body>Elige cómo entregarlo. Cualquiera de los dos sirve, una sola vez.</Body>
        <BigButton icon="chatbox-ellipses" label="Enviar por SMS" hint={`1 mensaje · ${signed.sms.length} caracteres · lo cobra tu saldo`} onPress={() => void sendSms(signed)} />
        <BigButton icon="qr-code" label={showQr ? 'Ocultar QR' : 'Mostrar QR al chofer'} onPress={() => setShowQr(!showQr)} variant="secondary" />
        {showQr ? (
          <View className="items-center rounded-3xl bg-white p-4">
            <QRCode quietZone={12} size={300} value={signed.qr} />
          </View>
        ) : null}
        <BigButton icon="cellular" label="Tengo un poco de datos: enviar" onPress={() => void sendHttp(signed)} variant="secondary" />
        {!fitsOneSms(signed.sms) ? <Notice kind="warning" text="El SMS no cabe en un mensaje; usa el QR." /> : null}
        {!nativeCapabilities.expoSms ? null : <Notice kind="info" text="Se abrirá tu app de mensajes con el texto listo: solo toca Enviar." />}
        {action.busy ? <Busy text="Enviando…" /> : null}
        {action.error ? <Notice kind="error" text={action.error} /> : null}
        <BigButton label="Volver" onPress={() => setSigned(null)} variant="secondary" />
      </>
    )
  }

  return (
    <>
      <Title>Pagar sin internet</Title>
      <Body>{`Pagos sin internet listos: ${free.length}`}</Body>
      {!kit ? <Notice kind="warning" text='Primero toca "Preparar pago sin internet" cuando tengas datos.' /> : null}
      <BigButton disabled={!free.length} icon="qr-code" label="Escanear QR de la unidad" onPress={() => setScan(true)} />
      <BigButton disabled={!free.length} icon="list" label="Elegir unidad" onPress={() => setPicker(true)} variant="secondary" />
      {action.busy ? <Busy text="Firmando en tu billetera…" /> : null}
      {action.error ? <Notice kind="error" text={action.error} /> : null}
      {picker ? <UnitPicker note={units.length ? null : 'No hay unidades guardadas. Prepara con datos.'} onPick={(t) => void sign(t)} units={units} /> : null}
      {pending.length ? (
        <>
          <Body>Pagos firmados recientes (puedes reenviarlos):</Body>
          {pending.slice(0, 3).map((p) => (
            <BigButton hint={new Date(p.at).toLocaleString('es-VE')} key={`${p.k}-${p.at}`} label={`${unitLabel(p.unitName)} · pago ${p.k + 1}`} onPress={() => setSigned(p)} variant="secondary" />
          ))}
        </>
      ) : null}
      <QrScanner
        onClose={() => setScan(false)}
        onNoCamera={() => setPicker(true)}
        onScan={(raw) => {
          const t = parseUnitQr(raw)
          if (!t) action.setError('Ese QR no es de una unidad de Pasaje.')
          else void sign(t)
        }}
        open={scan}
        title="Escanea el QR de la unidad"
      />
    </>
  )
}
