// Offline fare (OFFLINE_FIRMA_PARCIAL.md): the app's TS builder must produce the SAME bytes as the server builder
// (api/src/offline-builder.mjs), or the rider's signature made with no internet would never verify on the server.
//   1. golden vector written by the server builder (always runs)
//   2. live comparison with the server builder on random keys (runs when an api/node_modules is found)
//   3. SMS body: one GSM-7 message <= 160 chars; signed QR parsed by the server's parser
//   4. the MWA path: the wallet signs the unsigned wire tx; the signature verifies with the SERVER's verifyOffline
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ed25519 } from '@noble/curves/ed25519.js'
import {
  createKeyPairFromPrivateKeyBytes,
  getAddressFromPublicKey,
  getCompiledTransactionMessageDecoder,
  partiallySignTransaction,
} from '@solana/kit'

import * as app from '../src/pasaje/offline-builder.ts'
import { signOfflineFare } from '../src/pasaje/flow.ts'
import { fitsOneSms, SMS_MAX, smsUri } from '../src/pasaje/sms.ts'
import { loadServerBuilder } from './helpers/load-server-builder.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const fixture = JSON.parse(readFileSync(path.join(here, 'fixtures', 'offline-vector.json'), 'utf8'))
const srv = await loadServerBuilder()
const hex = (b) => Buffer.from(b).toString('hex')
const seed = (n) => new Uint8Array(32).fill(n)
const randomPk = () => app.b58encode(ed25519.getPublicKey(ed25519.utils.randomSecretKey()))

test('golden vector (written by the server builder): byte-identical message, same signature, same SMS and QR', async () => {
  assert.equal(fixture.generated_by, 'api/src/offline-builder.mjs')
  assert.equal(fixture.program, app.DEFAULT_PROGRAM_ID)
  for (const v of fixture.vectors) {
    const { bytes } = await app.buildOfflineFare(v.input)
    assert.equal(hex(bytes), v.message_hex, `message bytes for unit "${v.input.unitName}"`)
    const sig = app.signOffline(bytes, seed(fixture.rider_seed_byte))
    assert.equal(sig, v.signature, 'Ed25519 is deterministic: same bytes -> same signature')
    assert.ok(app.verifyOffline(bytes, sig, v.input.rider))
    assert.equal(app.smsBody({ unitName: v.input.unitName, k: v.k, signature: sig }), v.sms)
    assert.equal(app.qrPayload({ rider: v.input.rider, unitName: v.input.unitName, k: v.k, signature: sig }), v.qr)
  }
})

test(
  'live: app builder == server builder on random inputs (round trip: app signs, server verifies)',
  { skip: srv ? false : 'no api/node_modules found (set PASAJE_API_NODE_MODULES); golden vector still checked' },
  async () => {
    for (let i = 0; i < 25; i++) {
      const riderSecret = ed25519.utils.randomSecretKey()
      const input = {
        relayer: randomPk(),
        rider: app.b58encode(ed25519.getPublicKey(riderSecret)),
        nonceAccount: randomPk(),
        nonceValue: randomPk(),
        unitName: ['14', 'Unidad 14', 'ruta-este 3', 'A1', '  Unidad   9  '][i % 5],
        driverToken: randomPk(),
        treasury: randomPk(),
      }
      const server = srv.buildOfflineFare(input).bytes
      const mine = (await app.buildOfflineFare(input)).bytes
      assert.equal(hex(mine), hex(server), `case ${i}`)
      const sig = app.signOffline(mine, riderSecret)
      assert.equal(srv.verifyOffline(server, sig, input.rider), true, 'server verifies the phone signature')
      assert.equal(srv.verifyOffline(server, sig, input.relayer), false, 'not as another key')
      const k = i % 5
      assert.equal(app.smsBody({ unitName: input.unitName, k, signature: sig }), srv.smsBody({ unitName: input.unitName, k, signature: sig }))
      const qr = app.qrPayload({ rider: input.rider, unitName: input.unitName, k, signature: sig })
      assert.deepEqual(srv.parseQrPayload(qr), app.parseQrPayload(qr))
      assert.equal(srv.parseQrPayload(qr).owner, input.rider)
    }
  },
)

test('message layout: v0, fee payer = relayer, rider = 2nd (readonly) signer, nonce advance first', async () => {
  const v = fixture.vectors[0]
  const { bytes } = await app.buildOfflineFare(v.input)
  const m = getCompiledTransactionMessageDecoder().decode(bytes)
  assert.equal(m.version, 0)
  assert.equal(m.staticAccounts[0], v.input.relayer)
  assert.equal(m.staticAccounts[1], v.input.rider)
  assert.equal(m.header.numSignerAccounts, 2)
  assert.equal(m.header.numReadonlySignerAccounts, 1)
  assert.equal(m.lifetimeToken, v.input.nonceValue, 'recentBlockhash = durable nonce value')
  assert.equal(m.staticAccounts[m.instructions[0].programAddressIndex], app.SYSTEM_PROGRAM)
  assert.deepEqual([...m.instructions[0].data], [4, 0, 0, 0], 'AdvanceNonceAccount')
  assert.equal(m.staticAccounts[m.instructions[1].programAddressIndex], app.DEFAULT_PROGRAM_ID)
  assert.equal(m.instructions[1].data.length, 25, 'disc 8 + fares u8 + fare_ref 16')
  assert.equal(m.instructions[1].data[8], 1, 'one fare')
})

test('SMS: ONE GSM-7 message <= 160 chars for every unit-name shape; sms: link for the native composer', async () => {
  const longest = 'a'.repeat(32)
  for (const unitName of ['14', 'Unidad 14', longest, 'ruta-este 3']) {
    const sig = app.b58encode(new Uint8Array(64).fill(255)) // the longest possible base58 signature (88 chars)
    const body = app.smsBody({ unitName, k: 4, signature: sig })
    assert.ok(body.length <= SMS_MAX, `${body.length} chars for "${unitName}"`)
    assert.ok(fitsOneSms(body))
    assert.match(body, /^PSJ [a-z0-9 -]+ [0-4] [1-9A-HJ-NP-Za-km-z]{64,88}$/)
  }
  const v = fixture.vectors[0]
  assert.ok(v.sms.length < 110, `real SMS is ${v.sms.length} chars`)
  assert.equal(smsUri('+58 412-555-0000', 'PSJ 14 0 abc'), 'sms:+584125550000?body=PSJ%2014%200%20abc')
  assert.throws(() => app.smsBody({ unitName: 'Unidad ñ', k: 0, signature: 'x' }))
})

test('MWA path: the wallet signs the unsigned wire tx; signature verifies against the frozen bytes (server rules)', async () => {
  const v = fixture.vectors[1]
  const keys = await createKeyPairFromPrivateKeyBytes(seed(fixture.rider_seed_byte))
  const owner = await getAddressFromPublicKey(keys.publicKey)
  assert.equal(owner, v.input.rider)
  const wallet = (tx) => partiallySignTransaction([keys], tx) // what MWA signTransactions returns (rider slot filled)
  const out = await signOfflineFare({
    kit: { relayer: v.input.relayer, treasury: v.input.treasury, program: app.DEFAULT_PROGRAM_ID },
    slot: { k: v.k, address: v.input.nonceAccount, value: v.input.nonceValue },
    unit: { normalized_name: app.normalizeUnit(v.input.unitName), driver_token: v.input.driverToken },
    owner,
    signTransactions: wallet,
  })
  assert.equal(hex(out.bytes), v.message_hex)
  assert.equal(out.signature, v.signature)
  assert.equal(out.sms, v.sms)
  assert.equal(out.qr, v.qr)
  if (srv) assert.equal(srv.verifyOffline(Uint8Array.from(Buffer.from(v.message_hex, 'hex')), out.signature, owner), true)

  // a wallet that changes the bytes (e.g. adds an instruction) is refused before anything is shown
  const tamper = async (tx) => {
    const s = await partiallySignTransaction([keys], tx)
    const mb = new Uint8Array(s.messageBytes)
    mb[mb.length - 2] ^= 1
    return { ...s, messageBytes: mb }
  }
  await assert.rejects(
    signOfflineFare({
      kit: { relayer: v.input.relayer, treasury: v.input.treasury, program: app.DEFAULT_PROGRAM_ID },
      slot: { k: v.k, address: v.input.nonceAccount, value: v.input.nonceValue },
      unit: { normalized_name: app.normalizeUnit(v.input.unitName), driver_token: v.input.driverToken },
      owner,
      signTransactions: tamper,
    }),
    (e) => e.code === 'WALLET_CHANGED_TX',
  )
})

test('verifyOffline is strict: wrong key, wrong bytes, junk signature -> false', async () => {
  const v = fixture.vectors[2]
  const bytes = Uint8Array.from(Buffer.from(v.message_hex, 'hex'))
  assert.equal(app.verifyOffline(bytes, v.signature, v.input.rider), true)
  assert.equal(app.verifyOffline(bytes, v.signature, v.input.relayer), false)
  const other = bytes.slice()
  other[10] ^= 1
  assert.equal(app.verifyOffline(other, v.signature, v.input.rider), false)
  assert.equal(app.verifyOffline(bytes, 'not-base58!', v.input.rider), false)
  assert.equal(app.verifyOffline(bytes, app.b58encode(new Uint8Array(63)), v.input.rider), false)
  assert.equal(app.parseQrPayload('PSJ1.x.14.0.y'), null)
})

test('normalizeUnit matches the program rules', () => {
  assert.equal(app.normalizeUnit('  Unidad   14 '), 'unidad 14')
  assert.throws(() => app.normalizeUnit('Unidad_14'))
  assert.throws(() => app.normalizeUnit(''))
  assert.throws(() => app.normalizeUnit('a'.repeat(33)))
})
