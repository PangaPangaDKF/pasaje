// Unit QR parsing (https://<host>/pagar/<unidad>), name candidates ("14" <-> "Unidad 14") and the "Elegir unidad" search.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  findCachedUnit,
  parseUnitQr,
  payUrl,
  resolveUnit,
  searchUnits,
  unitCandidates,
  unitLabel,
  unitListFrom,
  unitSlug,
} from '../src/pasaje/units.ts'

test('QR: unit URL on any host, with or without trailing slash/query', () => {
  assert.equal(parseUnitQr('https://pasaje.app/pagar/14'), '14')
  assert.equal(parseUnitQr('http://192.168.1.20:3000/pagar/14/'), '14')
  assert.equal(parseUnitQr('https://x.y/pagar/unidad-14?src=qr#a'), 'unidad-14')
  assert.equal(parseUnitQr('https://x.y/es/pagar/Ruta%20Este%203'), 'Ruta Este 3')
  assert.equal(parseUnitQr('/pagar/22'), '22')
  assert.equal(parseUnitQr('  https://x.y/pagar/14  '), '14')
})

test('QR: typed text works too; junk, other schemes and payment QRs are refused', () => {
  assert.equal(parseUnitQr('14'), '14')
  assert.equal(parseUnitQr('Unidad 14'), 'Unidad 14')
  assert.equal(parseUnitQr(''), null)
  assert.equal(parseUnitQr('https://x.y/otra/14'), null)
  assert.equal(parseUnitQr('https://x.y/pagar/'), null)
  assert.equal(parseUnitQr('javascript:alert(1)'), null)
  assert.equal(parseUnitQr('solana:Abc?amount=1'), null)
  assert.equal(parseUnitQr('https://x.y/pagar/%E0%A4%A'), null, 'bad percent-encoding')
  assert.equal(parseUnitQr('https://x.y/pagar/<script>'), null)
  assert.equal(parseUnitQr(`PSJ1.${'1'.repeat(44)}.14.0.${'2'.repeat(88)}`), null)
  assert.equal(parseUnitQr('https://x.y/pagar/' + 'a'.repeat(40)), null, 'longer than 32')
})

test('payUrl -> parseUnitQr round trip (the driver QR the app shows)', () => {
  for (const n of ['14', 'Unidad 14', 'Ruta Este 3']) {
    const url = payUrl('https://pasaje.app/', n)
    assert.match(url, /^https:\/\/pasaje\.app\/pagar\/[a-z0-9-]+$/)
    const back = parseUnitQr(url)
    assert.ok(unitCandidates(back).length)
  }
  assert.equal(unitSlug('Unidad 14'), '14')
  assert.equal(unitSlug('Ruta Este 3'), 'ruta-este-3')
})

test('name candidates: both deployment conventions, all valid program names', () => {
  assert.deepEqual(unitCandidates('14'), ['14', 'unidad 14'])
  assert.deepEqual(unitCandidates('Unidad 14'), ['unidad 14', '14'])
  assert.deepEqual(unitCandidates('unidad-14'), ['unidad-14', 'unidad 14', '14'])
  assert.deepEqual(unitCandidates('Ruta Este 3'), ['ruta este 3'])
  assert.deepEqual(unitCandidates('ruta-este-3'), ['ruta-este-3', 'ruta este 3'])
  assert.deepEqual(unitCandidates('Unidad ñ'), [], 'non-ASCII is not a program name')
})

test('resolveUnit tries candidates in order; network errors propagate (honest offline)', async () => {
  const seen = []
  const db = { 'unidad 14': { name: 'Unidad 14' } }
  const r = await resolveUnit('14', async (n) => (seen.push(n), db[n] ?? null))
  assert.deepEqual(seen, ['14', 'unidad 14'])
  assert.equal(r.name, 'unidad 14')
  assert.equal(await resolveUnit('99', async () => null), null)
  await assert.rejects(resolveUnit('14', async () => { throw new Error('offline') }), /offline/)
})

const LIST = [
  { name: 'Unidad 14', route: 'Petare – Chacao' },
  { name: 'Unidad 140', route: 'La Urbina – Altamira' },
  { name: 'Unidad 4', route: 'Catia – El Silencio' },
  { name: 'Ruta Este 3', route: 'Petare – Palo Verde' },
  { name: 'Expreso Ñemas', route: 'Valle – Coche' },
]

test('picker search: by number, by name, by route; accents and case ignored', () => {
  assert.deepEqual(searchUnits(LIST, '14').map((u) => u.name), ['Unidad 14', 'Unidad 140'])
  assert.equal(searchUnits(LIST, 'unidad 4')[0].name, 'Unidad 4')
  assert.equal(searchUnits(LIST, '4')[0].name, 'Unidad 4', 'exact number first')
  assert.deepEqual(searchUnits(LIST, 'ruta').map((u) => u.name), ['Ruta Este 3'])
  assert.deepEqual(searchUnits(LIST, 'PETARE').map((u) => u.name), ['Ruta Este 3', 'Unidad 14'], 'by route')
  assert.deepEqual(searchUnits(LIST, 'nemas').map((u) => u.name), ['Expreso Ñemas'])
  assert.equal(searchUnits(LIST, '').length, LIST.length)
  assert.deepEqual(searchUnits(LIST, 'zzz'), [])
})

test('GET /units body: array or {units}; junk and duplicates dropped; driver_token kept', () => {
  const body = {
    units: [
      { name: 'Unidad 14', route: 'Petare', active: true, normalized_name: 'unidad 14', driver_token: 'T1' },
      { name: 'unidad 14' },
      null,
      { route: 'sin nombre' },
      { name: '   ' },
      { name: 'Unidad 22', active: false },
    ],
  }
  assert.deepEqual(unitListFrom(body), [
    { name: 'Unidad 14', route: 'Petare', active: true, normalized_name: 'unidad 14', driver_token: 'T1' },
    { name: 'Unidad 22', active: false },
  ])
  assert.deepEqual(unitListFrom([{ name: '14' }]), [{ name: '14' }])
  assert.deepEqual(unitListFrom('nope'), [])
})

test('offline: cached unit found by the scanned slug, whatever the naming convention', () => {
  const cache = [
    { name: '14', normalized_name: '14', driver_token: 'A' },
    { name: 'Ruta Este 3', normalized_name: 'ruta este 3', driver_token: 'B' },
  ]
  assert.equal(findCachedUnit(cache, 'Unidad 14').driver_token, 'A')
  assert.equal(findCachedUnit(cache, '14').driver_token, 'A')
  assert.equal(findCachedUnit(cache, 'ruta-este-3').driver_token, 'B')
  assert.equal(findCachedUnit(cache, '15'), null)
  assert.equal(unitLabel('14'), 'Unidad 14')
  assert.equal(unitLabel('unidad 14'), 'Unidad 14')
  assert.equal(unitLabel('Ruta Este 3'), 'Ruta Este 3')
})
