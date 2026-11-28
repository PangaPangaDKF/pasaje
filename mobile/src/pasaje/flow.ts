// Money flows, React-free so tests/flow.test.mjs runs them with fakes:
//   online pay : POST /pay/intent -> check the tx -> MWA signTransactions (fee payer = relayer, rider holds 0 SOL)
//                -> POST /pay/submit -> { signature, faresAfter }
//   buy plan   : POST /buy/intent -> same check/sign/submit
//   offline    : build the exact message (offline-builder.ts) -> MWA signTransactions WITHOUT internet (MWA talks to the
//                wallet app on the same phone) -> verify the rider signature locally -> SMS body / signed QR.
// The wallet only SIGNS (never signAndSend): the relayer adds the fee-payer signature and broadcasts.
import {
  address,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  type Transaction,
} from '@solana/kit'

import type { OfflineKit, OfflineSlot, PasajeApi, UnitInfo } from './api.ts'
import {
  b58encode,
  buildOfflineFare,
  DEFAULT_PROGRAM_ID,
  qrPayload,
  smsBody,
  SYSTEM_PROGRAM,
  unsignedWire,
  verifyOffline,
} from './offline-builder.ts'

/** MWA `signTransactions` from useMobileWallet() (or a fake in tests). */
export type SignTransactions = (tx: Transaction) => Promise<Transaction>

const COMPUTE_BUDGET = 'ComputeBudget111111111111111111111111111111'

export class FlowError extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

function sameBytes(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

export function decodeWireB64(b64: string): Transaction {
  return getTransactionDecoder().decode(new Uint8Array(getBase64Encoder().encode(b64))) as Transaction
}

/**
 * Refuse to sign anything the rider did not ask for, even if the API were compromised:
 * fee payer = the relayer the API announced (never the rider), the rider is a signer, no lookup tables, and only the
 * Pasaje program (+ ComputeBudget, + a System transfer PAID BY THE RELAYER when buying: the FarePass rent sponsor).
 */
export function checkIntentTx(
  tx: Transaction,
  { owner, feePayer, programId = DEFAULT_PROGRAM_ID, allowRentSponsor = false }: {
    owner: string
    feePayer: string
    programId?: string
    allowRentSponsor?: boolean
  },
): void {
  const m = getCompiledTransactionMessageDecoder().decode(tx.messageBytes)
  // the API builds v0 (web3.js compileToV0Message); anything else is not what we expect to sign
  if (m.version !== 0 && m.version !== 'legacy') throw new FlowError('BAD_TX', 'Versión de transacción inesperada.')
  const keys = m.staticAccounts as string[]
  if (keys[0] !== address(feePayer)) throw new FlowError('BAD_TX', 'La transacción no la paga el relayer de Pasaje.')
  if (keys[0] === address(owner)) throw new FlowError('BAD_TX', 'La transacción pide que pagues tú la comisión.')
  const signers = keys.slice(0, m.header.numSignerAccounts)
  if (!signers.includes(address(owner))) throw new FlowError('BAD_TX', 'La transacción no es para tu billetera.')
  if ('addressTableLookups' in m && m.addressTableLookups?.length) throw new FlowError('BAD_TX', 'Transacción con tablas ocultas.')
  let ours = 0
  for (const ix of m.instructions) {
    const prog = keys[ix.programAddressIndex]
    const data = ix.data ?? new Uint8Array()
    if (prog === programId) {
      ours++
      continue
    }
    if (prog === COMPUTE_BUDGET) continue
    const acc = (ix.accountIndices ?? []).map((i: number) => keys[i])
    const isTransfer = prog === SYSTEM_PROGRAM && data.length === 12 && data[0] === 2 && data[1] === 0 && data[2] === 0 && data[3] === 0
    if (allowRentSponsor && isTransfer && acc[0] === keys[0] && acc[1] === address(owner)) continue
    throw new FlowError('BAD_TX', 'La transacción incluye algo que no es de Pasaje.')
  }
  if (ours === 0) throw new FlowError('BAD_TX', 'La transacción no tiene la instrucción de Pasaje.')
}

/** Sign with the wallet and make sure it signed THESE bytes as THIS owner. Returns the signed tx. */
export async function walletSign(tx: Transaction, owner: string, signTransactions: SignTransactions): Promise<Transaction> {
  const signed = await signTransactions(tx)
  if (!sameBytes(signed.messageBytes, tx.messageBytes)) {
    throw new FlowError('WALLET_CHANGED_TX', 'La billetera cambió la transacción; no se envió nada.')
  }
  const sig = signed.signatures[address(owner)]
  if (!sig) throw new FlowError('NOT_SIGNED', 'La billetera no firmó.')
  return signed
}

export interface PayResult {
  signature: string
  explorer?: string
  unitName: string
  faresAfter: string
  simulated?: boolean
}

export async function payOnline({
  api,
  unit,
  owner,
  signTransactions,
  programId,
}: {
  api: PasajeApi
  unit: string
  owner: string
  signTransactions: SignTransactions
  programId?: string
}): Promise<PayResult> {
  const intent = await api.payIntent(unit, owner, 1)
  const tx = decodeWireB64(intent.tx)
  checkIntentTx(tx, { owner, feePayer: intent.fee_payer, programId })
  const signed = await walletSign(tx, owner, signTransactions)
  const out = await api.submit(getBase64EncodedWireTransaction(signed))
  if (!out.signature) throw new FlowError('NO_SIGNATURE', 'El relayer no devolvió la firma de la transacción.')
  return {
    signature: out.signature,
    explorer: out.explorer,
    unitName: intent.unit_name,
    faresAfter: intent.fares_after,
    simulated: out.simulated,
  }
}

export async function buyPlan({
  api,
  owner,
  signTransactions,
  plan,
  programId,
}: {
  api: PasajeApi
  owner: string
  signTransactions: SignTransactions
  plan?: string
  programId?: string
}): Promise<{ signature: string; explorer?: string; fares: number; usdc?: string }> {
  const intent = await api.buyIntent(owner, plan)
  const tx = decodeWireB64(intent.tx)
  checkIntentTx(tx, { owner, feePayer: intent.fee_payer, programId, allowRentSponsor: true })
  const signed = await walletSign(tx, owner, signTransactions)
  const out = await api.submit(getBase64EncodedWireTransaction(signed))
  if (!out.signature) throw new FlowError('NO_SIGNATURE', 'El relayer no devolvió la firma de la transacción.')
  return { signature: out.signature, explorer: out.explorer, fares: intent.fares, usdc: intent.quote?.usdc }
}

export interface OfflineSigned {
  k: number
  unitName: string
  signature: string
  sms: string
  qr: string
  /** The exact message bytes (for the record / debugging; the server rebuilds them itself). */
  bytes: Uint8Array
}

/**
 * Offline fare with the WALLET key (no internet needed: MWA is local). Builds the exact message the server will rebuild,
 * asks the wallet to sign it as a (partially signed) transaction, checks the wallet did not alter the bytes and that
 * the signature verifies (RFC 8032 strict), then returns the SMS body and the signed-QR payload.
 */
export async function signOfflineFare({
  kit,
  slot,
  unit,
  owner,
  signTransactions,
}: {
  kit: Pick<OfflineKit, 'relayer' | 'treasury' | 'program'>
  slot: OfflineSlot
  unit: Pick<UnitInfo, 'normalized_name' | 'driver_token'>
  owner: string
  signTransactions: SignTransactions
}): Promise<OfflineSigned> {
  const { bytes } = await buildOfflineFare({
    programId: kit.program,
    relayer: kit.relayer,
    rider: owner,
    nonceAccount: slot.address,
    nonceValue: slot.value,
    unitName: unit.normalized_name,
    driverToken: unit.driver_token,
    treasury: kit.treasury,
  })
  const tx = getTransactionDecoder().decode(unsignedWire(bytes)) as Transaction
  const signed = await walletSign(tx, owner, signTransactions)
  const sigBytes = signed.signatures[address(owner)] as Uint8Array
  if (!verifyOffline(bytes, sigBytes, owner)) {
    throw new FlowError('BAD_SIGNATURE', 'La firma de la billetera no verifica; no se envió nada.')
  }
  const signature = b58encode(sigBytes)
  return {
    k: slot.k,
    unitName: unit.normalized_name,
    signature,
    sms: smsBody({ unitName: unit.normalized_name, k: slot.k, signature }),
    qr: qrPayload({ rider: owner, unitName: unit.normalized_name, k: slot.k, signature }),
    bytes,
  }
}
