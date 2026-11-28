// Rider home (UI SPEC 2026-11-28): exactly 5 big buttons in this order, each wired to its own screen; Spanish texts.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { consultaText, faresText, HOME_ACTIONS, HOME_ROUTES } from '../src/pasaje/home.ts'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (p) => readFileSync(path.join(root, p), 'utf8')

test('home: 5 buttons, this order, these labels (same as the web lane)', () => {
  assert.deepEqual(
    HOME_ACTIONS.map((a) => a.label),
    ['Pagar pasaje', 'Consultar pasajes', 'Preparar pago sin internet', 'Pagar sin internet', 'Comprar plan'],
  )
  assert.deepEqual(
    HOME_ACTIONS.map((a) => a.id),
    ['pagar', 'consultar', 'preparar', 'sin-internet', 'comprar'],
  )
  assert.equal(HOME_ACTIONS.find((a) => a.id === 'comprar').hint, '5 USDC = 25 pasajes')
})

test('home: every button opens an existing expo-router screen', () => {
  for (const a of HOME_ACTIONS) {
    const route = HOME_ROUTES[a.id]
    assert.match(route, /^\/[a-z-]+$/)
    assert.ok(existsSync(path.join(root, 'src', 'app', `${route.slice(1)}.tsx`)), `missing src/app${route}.tsx`)
  }
  assert.ok(existsSync(path.join(root, 'src', 'app', 'index.tsx')), 'home route')
  assert.ok(existsSync(path.join(root, 'src', 'app', 'chofer.tsx')), 'driver mode route')
})

test('home screen renders HOME_ACTIONS (no extra big buttons) + the big counter', () => {
  const src = read('src/features/pasaje/home-screen.tsx')
  assert.equal((src.match(/<BigButton\b/g) ?? []).length, 1, 'one BigButton element, mapped over HOME_ACTIONS')
  assert.match(src, /HOME_ACTIONS\.map\(/)
  assert.match(src, /<Counter\b/)
  assert.match(src, /faresText\(/)
})

test('Pago Local screens are gone; MWA template tools are kept', () => {
  for (const f of ['src/app/recargar.tsx', 'src/app/historial.tsx', 'src/app/offline.tsx', 'src/features/pago', 'src/solana']) {
    assert.ok(!existsSync(path.join(root, f)), `${f} should be removed`)
  }
  assert.ok(existsSync(path.join(root, 'src/features/wallet/util/execute-wallet-sign-transaction.tsx')))
  assert.ok(existsSync(path.join(root, 'src/app/tools/wallet-actions.tsx')))
  const appJson = JSON.parse(read('app.json'))
  assert.equal(appJson.expo.name, 'Pasaje')
  assert.ok(!/pago ?local/i.test(read('app.json')))
})

test('counter texts', () => {
  assert.equal(faresText('25'), 'Te quedan 25 pasajes')
  assert.equal(faresText(1), 'Te queda 1 pasaje')
  assert.equal(faresText(0n), 'Te quedan 0 pasajes')
  assert.equal(faresText(null), null)
  assert.equal(faresText('x'), null)
  assert.equal(consultaText('24', 4), 'Te quedan 24 pasajes · pagos sin internet: 4')
  assert.equal(consultaText('1', -2), 'Te queda 1 pasaje · pagos sin internet: 0')
})
