// Config defaults (local demo ports on the dev machine) and the phone's offline kit store.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { devHostFrom, explorerTx, resolveConfig } from '../src/pasaje/config.ts'
import {
  availableSlots,
  loadKit,
  loadPending,
  loadUnits,
  markUsed,
  saveKit,
  savePending,
  saveUnits,
  unmarkUsed,
} from '../src/pasaje/offline-store.ts'

const memKv = () => {
  const m = new Map()
  return { getString: (k) => m.get(k), set: (k, v) => m.set(k, v), m }
}

test('config: defaults to the dev machine (Metro host) on 8790/8791; emulator alias otherwise; env wins', () => {
  assert.deepEqual(resolveConfig({}, '192.168.1.20:8081'), {
    api: 'http://192.168.1.20:8790',
    notifier: 'http://192.168.1.20:8791',
    providerSms: '',
    web: 'http://192.168.1.20:3000',
    cluster: 'devnet',
  })
  assert.equal(resolveConfig({}, null).api, 'http://10.0.2.2:8790')
  assert.equal(resolveConfig({}, 'localhost:8081').api, 'http://10.0.2.2:8790')
  const c = resolveConfig({ EXPO_PUBLIC_PASAJE_API: 'https://api.pasaje.app/', EXPO_PUBLIC_PASAJE_NOTIFIER: 'https://n.pasaje.app', EXPO_PUBLIC_PROVIDER_SMS: '+58 (412) 555', EXPO_PUBLIC_PASAJE_CLUSTER: 'localnet' }, '1.2.3.4:8081')
  assert.equal(c.api, 'https://api.pasaje.app')
  assert.equal(c.notifier, 'https://n.pasaje.app')
  assert.equal(c.providerSms, '+58412555')
  assert.equal(c.cluster, 'localnet')
  assert.equal(devHostFrom('exp://10.0.0.5:8081/--/x'), '10.0.0.5')
  assert.equal(devHostFrom('evil host'), '10.0.2.2')
  assert.equal(explorerTx('abc'), 'https://explorer.solana.com/tx/abc?cluster=devnet')
  assert.match(explorerTx('abc', { cluster: 'localnet' }), /cluster=custom/)
})

const KIT = (values) => ({
  owner: 'Owner1',
  treasury: 'T',
  relayer: 'R',
  program: 'P',
  slots: values.map((value, k) => ({ k, address: `N${k}`, value })),
})

test('offline kit: write-ahead "used" survives until the server shows a fresh nonce value', () => {
  const kv = memKv()
  saveKit(kv, KIT(['v0', 'v1', 'v2']))
  assert.equal(availableSlots(loadKit(kv, 'Owner1')).length, 3)
  markUsed(kv, 'Owner1', 0)
  markUsed(kv, 'Owner1', 1)
  unmarkUsed(kv, 'Owner1', 1) // wallet cancelled: no signature exists
  assert.deepEqual(availableSlots(loadKit(kv, 'Owner1')).map((s) => s.k), [1, 2])
  // refresh, SMS not delivered yet: slot 0 still has value v0 -> stays used on this phone
  saveKit(kv, KIT(['v0', 'v1', 'v2']))
  assert.deepEqual(loadKit(kv, 'Owner1').used, [0])
  // server consumed slot 0 and the relayer refreshed it -> new value -> usable again
  saveKit(kv, KIT(['v0-new', 'v1', 'v2']))
  assert.deepEqual(loadKit(kv, 'Owner1').used, [])
  assert.equal(availableSlots(null).length, 0)
  assert.equal(loadKit(kv, 'nobody'), null)
})

test('units cache: merges by normalized name, keeps driver_token, ignores incomplete entries', () => {
  const kv = memKv()
  saveUnits(kv, [{ name: '14', normalized_name: '14', driver_token: 'D1', route: 'Petare', active: true, unit: 'U', driver: 'X' }])
  saveUnits(kv, [{ name: '22', normalized_name: '22', driver_token: 'D2' }, { name: 'sin token', normalized_name: 'sin token' }])
  assert.deepEqual(loadUnits(kv).map((u) => [u.normalized_name, u.driver_token]), [['14', 'D1'], ['22', 'D2']])
  savePending(kv, 'Owner1', { k: 0, unitName: '14', signature: 's', sms: 'PSJ 14 0 s', qr: 'q', at: 'now' })
  savePending(kv, 'Owner1', { k: 0, unitName: '14', signature: 's2', sms: 'PSJ 14 0 s2', qr: 'q2', at: 'later' })
  assert.deepEqual(loadPending(kv, 'Owner1').map((p) => p.signature), ['s2'])
  kv.set('pasaje.units.v1', '{broken')
  assert.deepEqual(loadUnits(kv), [])
})
