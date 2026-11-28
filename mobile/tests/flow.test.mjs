// Online money flows with fakes (no network, no device): POST /pay/intent -> check -> MWA signTransactions (fake wallet =
// kit partiallySignTransaction, exactly what MWA returns: only the rider slot filled) -> POST /pay/submit.
// Also: the app refuses to sign a tx the API could have tampered with (rider as fee payer, foreign program, lookups).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ed25519 } from '@noble/curves/ed25519.js'
import {
  AccountRole,
  address,
  appendTransactionMessageInstructions,
  compileTransaction,
  createTransactionMessage,
  generateKeyPair,
  getAddressEncoder,
  getAddressFromPublicKey,
  getBase64EncodedWireTransaction,
  partiallySignTransaction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from '@solana/kit'

import { errorText, pasajeApi, PasajeError } from '../src/pasaje/api.ts'
import { buyPlan, checkIntentTx, decodeWireB64, FlowError, payOnline } from '../src/pasaje/flow.ts'
import { DEFAULT_PROGRAM_ID, SYSTEM_PROGRAM } from '../src/pasaje/offline-builder.ts'

const BLOCKHASH = { blockhash: '4uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofM', lastValidBlockHeight: 100n }
const PROGRAM = address(DEFAULT_PROGRAM_ID)
const DUMMY = address('SysvarC1ock11111111111111111111111111111111')

async function actors() {
  const riderKeys = await generateKeyPair()
  const relayerKeys = await generateKeyPair()
  return {
    riderKeys,
    rider: await getAddressFromPublicKey(riderKeys.publicKey),
    relayer: await getAddressFromPublicKey(relayerKeys.publicKey),
  }
}

/** What the API returns in `tx`: unsigned v0 tx, fee payer = feePayer, the given instructions. */
function intentTx(feePayer, instructions) {
  const msg = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(feePayer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(BLOCKHASH, m),
    (m) => appendTransactionMessageInstructions(instructions, m),
  )
  return getBase64EncodedWireTransaction(compileTransaction(msg))
}
const payFareIx = (rider) => ({
  programAddress: PROGRAM,
  accounts: [
    { address: rider, role: AccountRole.READONLY_SIGNER },
    { address: DUMMY, role: AccountRole.WRITABLE },
  ],
  data: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 1]),
})
const transferIx = (from, to, signerRole = AccountRole.WRITABLE_SIGNER) => {
  const data = new Uint8Array(12)
  data[0] = 2
  data[4] = 0x10
  return {
    programAddress: address(SYSTEM_PROGRAM),
    accounts: [
      { address: from, role: signerRole },
      { address: to, role: AccountRole.WRITABLE },
    ],
    data,
  }
}

/** Fake Pasaje API: records calls; /pay/submit checks what the relayer would check (rider signed these bytes, relayer slot empty). */
function fakeApi({ rider, relayer, tx, kind = 'pay' }) {
  const calls = []
  const fetchFn = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : null
    calls.push({ url, body })
    const ok = (j) => ({ ok: true, status: 200, json: async () => j })
    if (url.endsWith('/pay/intent'))
      return ok({ kind: 0, unit: 'U', unit_name: 'Unidad 14', pass: 'P', fares: 1, amount_usdc: '0,20', fares_after: '24', reference: 'R', fee_payer: relayer, tx })
    if (url.endsWith('/buy/intent'))
      return ok({ owner: rider, pass: 'P', fares: 25, plan: 'lanzamiento', quote: { usdc: '5.00' }, fee_payer: relayer, tx })
    if (url.endsWith('/pay/submit')) {
      const signed = decodeWireB64(body.tx)
      assert.equal(signed.signatures[relayer], null, 'relayer slot still empty (the relayer co-signs)')
      const sig = signed.signatures[rider]
      assert.ok(sig && ed25519.verify(sig, signed.messageBytes, getAddressEncoder().encode(rider)), 'rider signed exactly these bytes')
      return ok({ signature: kind === 'pay' ? '5igPay' : '5igBuy', explorer: 'https://explorer.solana.com/tx/x?cluster=devnet' })
    }
    return { ok: false, status: 404, json: async () => ({ error: 'NOT_FOUND' }) }
  }
  return { api: pasajeApi('http://api', fetchFn), calls }
}

test('pay online: intent -> wallet signs (0 SOL, relayer = fee payer) -> submit -> "te quedan N-1"', async () => {
  const { riderKeys, rider, relayer } = await actors()
  const { api, calls } = fakeApi({ rider, relayer, tx: intentTx(relayer, [payFareIx(rider)]) })
  let walletCalls = 0
  const wallet = async (tx) => (walletCalls++, partiallySignTransaction([riderKeys], tx))
  const r = await payOnline({ api, unit: 'unidad 14', owner: rider, signTransactions: wallet })
  assert.deepEqual(r, { signature: '5igPay', explorer: 'https://explorer.solana.com/tx/x?cluster=devnet', unitName: 'Unidad 14', faresAfter: '24', simulated: undefined })
  assert.equal(walletCalls, 1)
  assert.deepEqual(calls.map((c) => c.url), ['http://api/pay/intent', 'http://api/pay/submit'])
  assert.deepEqual(calls[0].body, { unit: 'unidad 14', owner: rider, kind: 0, fares: 1 }, 'the app never sends an amount')
})

test('buy plan: /buy/intent with the relayer sponsoring the FarePass rent -> sign -> submit', async () => {
  const { riderKeys, rider, relayer } = await actors()
  const tx = intentTx(relayer, [transferIx(relayer, rider), payFareIx(rider)])
  const { api, calls } = fakeApi({ rider, relayer, tx, kind: 'buy' })
  const r = await buyPlan({ api, owner: rider, plan: 'lanzamiento', signTransactions: (t) => partiallySignTransaction([riderKeys], t) })
  assert.equal(r.signature, '5igBuy')
  assert.equal(r.fares, 25)
  assert.deepEqual(calls[0].body, { owner: rider, plan: 'lanzamiento' })
})

test('refuses to sign: rider as fee payer, foreign program, rider-paid transfer, wrong owner', async () => {
  const { rider, relayer } = await actors()
  const other = (await actors()).rider
  const check = (b64, opts = {}) => () => checkIntentTx(decodeWireB64(b64), { owner: rider, feePayer: relayer, ...opts })
  const bad = (e) => e instanceof FlowError && e.code === 'BAD_TX'
  assert.doesNotThrow(check(intentTx(relayer, [payFareIx(rider)])))
  assert.throws(check(intentTx(rider, [payFareIx(rider)]), { feePayer: rider }), bad, 'rider would pay SOL')
  assert.throws(check(intentTx(rider, [payFareIx(rider)])), bad, 'fee payer is not the announced relayer')
  const memo = { programAddress: address('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr'), data: new Uint8Array([1]) }
  assert.throws(check(intentTx(relayer, [payFareIx(rider), memo])), bad, 'foreign program')
  assert.throws(check(intentTx(relayer, [transferIx(rider, other), payFareIx(rider)]), { allowRentSponsor: true }), bad, 'transfer paid by the rider')
  assert.throws(check(intentTx(relayer, [transferIx(relayer, rider), payFareIx(rider)])), bad, 'rent sponsor only allowed when buying')
  assert.throws(check(intentTx(relayer, [payFareIx(other)])), bad, 'tx for another wallet')
  assert.throws(check(intentTx(relayer, [transferIx(relayer, rider)]), { allowRentSponsor: true }), bad, 'no Pasaje instruction')
})

test('nothing is submitted when the wallet cancels or alters the tx', async () => {
  const { riderKeys, rider, relayer } = await actors()
  const { api, calls } = fakeApi({ rider, relayer, tx: intentTx(relayer, [payFareIx(rider)]) })
  await assert.rejects(
    payOnline({ api, unit: '14', owner: rider, signTransactions: async () => { throw new Error('CancellationException: user declined') } }),
    /declined/,
  )
  const alter = async (tx) => {
    const s = await partiallySignTransaction([riderKeys], tx)
    return { ...s, messageBytes: new Uint8Array([...s.messageBytes.slice(0, -1), 9]) }
  }
  await assert.rejects(payOnline({ api, unit: '14', owner: rider, signTransactions: alter }), (e) => e.code === 'WALLET_CHANGED_TX')
  assert.equal(calls.filter((c) => c.url.endsWith('/pay/submit')).length, 0)
  assert.equal(errorText(new Error('CancellationException: user declined')), 'Cancelaste la firma en la billetera.')
})

test('API errors stay honest and Spanish: offline vs http {error, message}', async () => {
  const down = pasajeApi('http://api', async () => { throw new Error('Network request failed') })
  await assert.rejects(down.pass('x'), (e) => e instanceof PasajeError && e.kind === 'offline')
  const api = pasajeApi('http://api', async (url) => ({
    ok: false,
    status: url.includes('/units/') ? 404 : 409,
    json: async () => (url.includes('/units/') ? { error: 'UNIT_NOT_FOUND', message: 'no existe' } : { error: 'NOT_ENOUGH_FARES', message: 'te quedan 0 pasajes', fares_left: '0' }),
  }))
  assert.equal(await api.unit('99'), null, '404 -> next candidate')
  const e = await api.payIntent('14', 'x').catch((x) => x)
  assert.equal(e.code, 'NOT_ENOUGH_FARES')
  assert.equal(e.extra.fares_left, '0')
  assert.equal(errorText(e), 'No te quedan pasajes suficientes. Compra un plan.')
  assert.match(errorText(new PasajeError('offline', 'OFFLINE', 'x')), /Sin conexión/)
  const noList = pasajeApi('http://api', async () => ({ ok: false, status: 404, json: async () => ({ error: 'NOT_FOUND' }) }))
  assert.deepEqual(await noList.units(), [], 'deployment without GET /units -> empty list (picker asks to type)')
})
