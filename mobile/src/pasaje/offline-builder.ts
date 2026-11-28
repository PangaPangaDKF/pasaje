// OFFLINE fare builder — TypeScript port of api/src/offline-builder.mjs (OFFLINE_FIRMA_PARCIAL.md).
// The phone and the server must build the SAME message bytes from the same inputs, so the rider's Ed25519 signature
// (made with no internet) verifies on the server, which rebuilds the message from ITS stored nonce value.
// The server compiles with @solana/web3.js `TransactionMessage.compileToV0Message()`; @solana/kit orders accounts
// differently, so this file compiles the v0 message BY HAND with web3.js' exact rules (CompiledKeys insertion order,
// then writable signers / readonly signers / writable / readonly). tests/offline-builder.test.mjs proves byte equality
// against the real api/src/offline-builder.mjs.
//
// Message (v0): fee payer = relayer (fixed BEFORE signing), recentBlockhash = the durable nonce value,
//   ix0 = SystemProgram.AdvanceNonceAccount(nonce_k, authority = relayer)
//   ix1 = pasaje pay_fare(fares = 1, fare_ref = sha256("pasaje-offline|" + nonce_k + "|" + nonce_value)[0..16])
// Pure: only @solana/kit (addresses, PDAs, base58) and @noble/* (sha256, ed25519). No React, no network.
import { ed25519 } from '@noble/curves/ed25519.js'
import { sha256 } from '@noble/hashes/sha2.js'
import {
  address,
  getAddressEncoder,
  getBase58Decoder,
  getBase58Encoder,
  getProgramDerivedAddress,
  type Address,
} from '@solana/kit'

export const DEFAULT_PROGRAM_ID = '27kAs8SqqeMek7KoZTas5WpDhFtLHCdD6VaXnNhxdTHn'
export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
export const SYSTEM_PROGRAM = '11111111111111111111111111111111'
export const SYSVAR_RECENT_BLOCKHASHES = 'SysvarRecentB1ockHashes11111111111111111111'

const enc = new TextEncoder()
const PAY_FARE_DISC = sha256(enc.encode('global:pay_fare')).subarray(0, 8)
const UNIT_RE = /^[A-Za-z0-9 -]+$/
const addrEnc = getAddressEncoder()

/** lib.rs normalize_name: strict charset, trim, collapse spaces, ASCII lowercase (same as the server builder). */
export function normalizeUnit(name: string): string {
  const s = String(name ?? '')
  if (!UNIT_RE.test(s)) throw new Error('unit name: only ASCII letters, digits, space and hyphen')
  const n = s.trim().replace(/ +/g, ' ').toLowerCase()
  if (!n || n.length > 32) throw new Error('unit name empty or longer than 32')
  return n
}

export const b58encode = (bytes: Uint8Array): string => getBase58Decoder().decode(bytes)
export function b58decode(str: string): Uint8Array {
  if (typeof str !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]+$/.test(str)) throw new Error('not base58')
  return new Uint8Array(getBase58Encoder().encode(str))
}
const pk = (a: string): Uint8Array => new Uint8Array(addrEnc.encode(address(a)))

export async function pdas(programId: string = DEFAULT_PROGRAM_ID) {
  const programAddress = address(programId)
  const pda = async (...seeds: Uint8Array[]) => (await getProgramDerivedAddress({ programAddress, seeds }))[0]
  return {
    programId: programAddress,
    config: await pda(enc.encode('config')),
    vault: await pda(enc.encode('vault')),
    pass: (owner: string) => pda(enc.encode('farepass'), pk(owner)),
    unit: (name: string) => pda(enc.encode('unit'), sha256(enc.encode(normalizeUnit(name)))),
  }
}

/** Deterministic fare_ref of slot k: the same on phone and server, unique per nonce value. */
export function offlineFareRef(nonceAccount: string, nonceValue: string): Uint8Array {
  return sha256(enc.encode(`pasaje-offline|${address(nonceAccount)}|${nonceValue}`)).subarray(0, 16)
}

// ---------- v0 message compiler with @solana/web3.js ordering ----------
export interface AccountMetaLike {
  pubkey: string
  isSigner: boolean
  isWritable: boolean
}
export interface InstructionLike {
  programId: string
  keys: AccountMetaLike[]
  data: Uint8Array
}

function shortVec(n: number): number[] {
  const out: number[] = []
  let rem = n
  for (;;) {
    let elem = rem & 0x7f
    rem >>= 7
    if (rem === 0) {
      out.push(elem)
      return out
    }
    elem |= 0x80
    out.push(elem)
  }
}

/**
 * Mirrors web3.js CompiledKeys.compile + MessageV0.serialize (no address lookup tables):
 * keys in first-seen order (payer, then per instruction: programId, then its metas), flags OR-ed, then grouped as
 * writable signers, readonly signers, writable non-signers, readonly non-signers.
 */
export function compileV0Message(payer: string, recentBlockhash: string, instructions: InstructionLike[]) {
  const metas = new Map<string, { isSigner: boolean; isWritable: boolean }>()
  const get = (k: string) => {
    const key = address(k) as string
    let m = metas.get(key)
    if (!m) {
      m = { isSigner: false, isWritable: false }
      metas.set(key, m)
    }
    return m
  }
  const p = get(payer)
  p.isSigner = true
  p.isWritable = true
  for (const ix of instructions) {
    get(ix.programId)
    for (const a of ix.keys) {
      const m = get(a.pubkey)
      m.isSigner ||= a.isSigner
      m.isWritable ||= a.isWritable
    }
  }
  const entries = [...metas.entries()]
  const ws = entries.filter(([, m]) => m.isSigner && m.isWritable).map(([k]) => k)
  const rs = entries.filter(([, m]) => m.isSigner && !m.isWritable).map(([k]) => k)
  const wn = entries.filter(([, m]) => !m.isSigner && m.isWritable).map(([k]) => k)
  const rn = entries.filter(([, m]) => !m.isSigner && !m.isWritable).map(([k]) => k)
  if (ws[0] !== address(payer)) throw new Error('fee payer must be the first writable signer')
  const staticKeys = [...ws, ...rs, ...wn, ...rn]
  const index = (k: string) => {
    const i = staticKeys.indexOf(address(k))
    if (i < 0) throw new Error(`unknown key ${k}`)
    return i
  }
  const blockhash = b58decode(recentBlockhash)
  if (blockhash.length !== 32) throw new Error('recentBlockhash must be 32 bytes')
  const out: number[] = [0x80, ws.length + rs.length, rs.length, rn.length, ...shortVec(staticKeys.length)]
  for (const k of staticKeys) out.push(...pk(k))
  out.push(...blockhash, ...shortVec(instructions.length))
  for (const ix of instructions) {
    const idx = ix.keys.map((a) => index(a.pubkey))
    out.push(index(ix.programId), ...shortVec(idx.length), ...idx, ...shortVec(ix.data.length), ...ix.data)
  }
  out.push(...shortVec(0)) // no address table lookups
  return { bytes: Uint8Array.from(out), staticKeys: staticKeys as Address[], numSigners: ws.length + rs.length }
}

export interface OfflineFareInput {
  programId?: string
  relayer: string
  rider: string
  nonceAccount: string
  nonceValue: string
  unitName: string
  driverToken: string
  treasury: string
}

/** Builds the exact offline fare message. Returns the bytes the rider signs and the signer order [relayer, rider]. */
export async function buildOfflineFare(input: OfflineFareInput) {
  const { programId = DEFAULT_PROGRAM_ID, relayer, rider, nonceAccount, nonceValue, unitName, driverToken, treasury } =
    input
  const P = await pdas(programId)
  const advance: InstructionLike = {
    programId: SYSTEM_PROGRAM,
    keys: [
      { pubkey: nonceAccount, isSigner: false, isWritable: true },
      { pubkey: SYSVAR_RECENT_BLOCKHASHES, isSigner: false, isWritable: false },
      { pubkey: relayer, isSigner: true, isWritable: false },
    ],
    data: Uint8Array.from([4, 0, 0, 0]), // SystemInstruction::AdvanceNonceAccount (u32 LE)
  }
  const data = new Uint8Array(8 + 1 + 16)
  data.set(PAY_FARE_DISC, 0)
  data[8] = 1
  data.set(offlineFareRef(nonceAccount, nonceValue), 9)
  const pay: InstructionLike = {
    programId: P.programId,
    keys: [
      { pubkey: rider, isSigner: true, isWritable: false },
      { pubkey: P.config, isSigner: false, isWritable: true },
      { pubkey: await P.pass(rider), isSigner: false, isWritable: true },
      { pubkey: await P.unit(unitName), isSigner: false, isWritable: true },
      { pubkey: driverToken, isSigner: false, isWritable: true },
      { pubkey: treasury, isSigner: false, isWritable: true },
      { pubkey: P.vault, isSigner: false, isWritable: true },
      { pubkey: TOKEN_PROGRAM, isSigner: false, isWritable: false },
    ],
    data,
  }
  const m = compileV0Message(relayer, nonceValue, [advance, pay])
  if (m.numSigners !== 2 || m.staticKeys[1] !== address(rider)) throw new Error('unexpected signer layout')
  return m
}

/**
 * Unsigned wire transaction for the wallet (MWA signTransactions): 2 empty signature slots + the message.
 * The wallet fills slot 1 (the rider) only; slot 0 (relayer) stays zero until the server co-signs.
 */
export function unsignedWire(messageBytes: Uint8Array, numSigners = 2): Uint8Array {
  const sv = shortVec(numSigners)
  const out = new Uint8Array(sv.length + 64 * numSigners + messageBytes.length)
  out.set(sv, 0)
  out.set(messageBytes, sv.length + 64 * numSigners)
  return out
}

/** Device-key path (tests, or a phone holding the seed): sign the bytes, base58 signature. */
export function signOffline(bytes: Uint8Array, secretKey: Uint8Array): string {
  return b58encode(ed25519.sign(bytes, Uint8Array.from(secretKey).subarray(0, 32)))
}

/** Strict RFC 8032 verification against the frozen bytes and the expected rider (what the server does too). */
export function verifyOffline(bytes: Uint8Array, signature: string | Uint8Array, rider: string): boolean {
  try {
    const sig = typeof signature === 'string' ? b58decode(signature) : signature
    if (sig.length !== 64) return false
    return ed25519.verify(sig, bytes, pk(rider), { zip215: false })
  } catch {
    return false
  }
}

/** The ONE SMS the phone sends (GSM-7 safe, < 160 chars): "PSJ <unit> <k> <signature base58>". */
export const smsBody = ({ unitName, k, signature }: { unitName: string; k: number; signature: string }) =>
  `PSJ ${normalizeUnit(unitName)} ${k} ${signature}`

/** Signed-QR payload the DRIVER's phone scans: "PSJ1.<rider>.<unit with spaces as _>.<k>.<signature>". */
export const qrPayload = ({
  rider,
  unitName,
  k,
  signature,
}: {
  rider: string
  unitName: string
  k: number
  signature: string
}) => `PSJ1.${address(rider)}.${normalizeUnit(unitName).replace(/ /g, '_')}.${k}.${signature}`

export function parseQrPayload(s: string): { owner: string; unit: string; k: number; signature: string } | null {
  const m =
    /^PSJ1\.([1-9A-HJ-NP-Za-km-z]{32,44})\.([A-Za-z0-9_-]{1,32})\.(\d)\.([1-9A-HJ-NP-Za-km-z]{60,90})$/.exec(
      String(s ?? '').trim(),
    )
  if (!m) return null
  return { owner: m[1], unit: m[2].replace(/_/g, ' '), k: Number(m[3]), signature: m[4] }
}
