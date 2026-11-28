// Writes tests/fixtures/offline-vector.json FROM THE SERVER builder (api/src/offline-builder.mjs): fixed public test
// keys derived from fixed seeds (test-only, never funded), the message bytes, the rider signature, SMS body and QR.
// tests/offline-builder.test.mjs checks the app's TS port against this vector on every run (and against the live
// server builder whenever an api/node_modules is available).
import { ed25519 } from '@noble/curves/ed25519.js'
import { writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { loadServerBuilder } from '../tests/helpers/load-server-builder.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const srv = await loadServerBuilder()
if (!srv) {
  console.error('api/node_modules not found (set PASAJE_API_NODE_MODULES)')
  process.exit(1)
}
const seed = (n) => new Uint8Array(32).fill(n)
const pub = (n) => srv.b58encode(ed25519.getPublicKey(seed(n)))
const riderSeed = 7
const vectors = ['14', 'Unidad 14', 'ruta-este 3'].map((unitName, i) => {
  const input = {
    relayer: pub(1 + i * 10),
    rider: pub(riderSeed),
    nonceAccount: pub(3 + i * 10),
    nonceValue: pub(4 + i * 10),
    unitName,
    driverToken: pub(5 + i * 10),
    treasury: pub(6 + i * 10),
  }
  const { bytes } = srv.buildOfflineFare(input)
  const signature = srv.signOffline(bytes, seed(riderSeed))
  const k = i % 5
  return {
    input,
    k,
    message_hex: Buffer.from(bytes).toString('hex'),
    signature,
    sms: srv.smsBody({ unitName, k, signature }),
    qr: srv.qrPayload({ rider: input.rider, unitName, k, signature }),
  }
})
const out = path.join(here, '..', 'tests', 'fixtures', 'offline-vector.json')
mkdirSync(path.dirname(out), { recursive: true })
writeFileSync(out, JSON.stringify({ generated_by: 'api/src/offline-builder.mjs', program: srv.DEFAULT_PROGRAM_ID, rider_seed_byte: riderSeed, vectors }, null, 2) + '\n')
console.log('wrote', out, vectors.length, 'vectors')
