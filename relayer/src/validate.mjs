// Pure, offline checks on a transaction the Pasaje relayer is asked to pay for.
// Nothing here touches the network or the relayer key: it only decides "would I sign this?".
// Every refusal is a RelayError (HTTP 400 unless stated); malformed input never throws anything else.
import { VersionedTransaction, PublicKey } from "@solana/web3.js";
import { ed25519 } from "@noble/curves/ed25519";
import { createHash } from "node:crypto";
import {
  PROGRAM_ID, SECP256K1_PROGRAM_ID, COMPUTE_BUDGET_PROGRAM_ID, SYSTEM_PROGRAM_ID, SPONSORED, SCHEMAS,
  LAMPORTS_PER_SIGNATURE, DEFAULT_CU_PER_IX, SYSVAR_RECENT_BLOCKHASHES_ID, SYSTEM_ADVANCE_NONCE, KIND_SOLANA, farePassPda,
} from "./constants.mjs";

export class RelayError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}
const refuse = (code, msg, status) => { throw new RelayError(code, msg, status); };

export const DEFAULT_RULES = Object.freeze({
  maxTxBytes: 1232, // Solana packet limit
  maxSigners: 2, // relayer + one user (rider / SMS delegate)
  minCuLimit: 5_000, // a smaller explicit limit can only fail on-chain (and still cost the fee)
  maxCuLimit: 400_000,
  maxCuPriceMicroLamports: 50_000, // priority fee cap: 400k CU * 50k micro-lamports = 20 000 lamports
  maxFeeLamports: 50_000,
  maxPackFares: 200, // relayer-side cap per sponsored buy_pack (program cap: 1000)
  // Exact FarePass rent the relayer may hand the buy_pack payer (System transfer right before buy_pack).
  // null = rent sponsoring disabled; relayer.mjs sets it from the chain (rentExempt(FARE_PASS_SIZE)).
  passRentLamports: null,
  // Durable-nonce accounts this relayer created and is the authority of: Map(nonce base58 -> rider base58).
  // AdvanceNonceAccount is accepted ONLY as instruction 0, ONLY on one of these, ONLY before exactly one pay_fare
  // signed by that same rider, or one sms_pay_fare on that rider's pass signed by one key (its SMS delegate, checked
  // on-chain) (offline fares, OFFLINE_FIRMA_PARCIAL.md). Empty = offline fares disabled.
  nonceOwners: new Map(),
});

// Secp256k1 precompile, one signature, everything inline, EXACT layout of our builders (anchor/client secp256k1Ix):
// count=1 | sig_off=32 sig_ix | eth_off=12 eth_ix | msg_off=97 msg_len msg_ix | eth(20)@12 | sig(64)+rec@32 | msg@97.
const SECP_ETH_OFF = 12, SECP_SIG_OFF = 32, SECP_MSG_OFF = 97;

const sponsoredName = (data) => {
  if (data.length < 8) return null;
  const head = Buffer.from(data.subarray(0, 8));
  for (const [name, d] of Object.entries(SPONSORED)) if (head.equals(d)) return name;
  return null;
};

/**
 * Decodes and checks `bytes` against the relayer policy. Returns a summary used for limits and fees.
 * Throws RelayError with a stable `code` on the first violation.
 */
export function inspectTransaction(bytes, relayer, rules = DEFAULT_RULES) {
  rules = { ...DEFAULT_RULES, ...rules };
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) refuse("BAD_TX", "empty transaction");
  if (bytes.length > rules.maxTxBytes) refuse("TOO_LARGE", `transaction is ${bytes.length} bytes (max ${rules.maxTxBytes})`);
  let tx;
  try {
    tx = VersionedTransaction.deserialize(bytes);
  } catch (e) {
    refuse("BAD_TX", `cannot decode transaction: ${e.message}`);
  }
  // 0 · canonical wire: re-encoding must give back exactly the bytes received (no trailing garbage).
  let canonical = false;
  try {
    canonical = Buffer.from(tx.serialize()).equals(Buffer.from(bytes));
  } catch {
    canonical = false;
  }
  if (!canonical) refuse("BAD_TX", "non-canonical transaction encoding (trailing or extra bytes)");

  const msg = tx.message;
  if ((msg.addressTableLookups ?? []).length > 0) refuse("LOOKUP_TABLES", "address lookup tables are not accepted");
  const keys = msg.staticAccountKeys;
  const n = keys.length;
  const { numRequiredSignatures: nSig, numReadonlySignedAccounts: nRoSig, numReadonlyUnsignedAccounts: nRoUnsig } = msg.header;

  // 1 · header and index bounds before any key lookup
  if (n === 0 || nSig === 0 || nSig > n || nSig + nRoUnsig > n || nRoSig > nSig) refuse("BAD_TX", "message header out of bounds");
  if (new Set(keys.map((k) => k.toBase58())).size !== n) refuse("BAD_TX", "duplicate account keys");
  const ixs = msg.compiledInstructions;
  ixs.forEach((ix, i) => {
    if (ix.programIdIndex >= n || ix.accountKeyIndexes.some((k) => k >= n)) refuse("BAD_TX", `instruction ${i}: account index out of bounds`);
  });
  const isWritable = (idx) => (idx < nSig ? idx < nSig - nRoSig : idx < n - nRoUnsig);
  // every account key must be used by some instruction (the fee payer by the fee): no write-lock griefing / bloat
  const used = new Set([0]);
  for (const ix of ixs) { used.add(ix.programIdIndex); for (const k of ix.accountKeyIndexes) used.add(k); }
  if (used.size !== n) refuse("BAD_TX", "an account key is not referenced by any instruction");

  // 2 · fee payer = relayer; the user signer (when the flow has one) is keys[1]
  if (!keys[0].equals(relayer)) refuse("WRONG_FEE_PAYER", "fee payer must be the relayer");
  if (nRoSig >= nSig) refuse("WRONG_FEE_PAYER", "fee payer must be writable");
  const USER = 1;
  const hasUser = nSig >= 2;

  // 3 · every instruction: allowlisted program with its exact shape
  let cuLimit = null;
  let cuPrice = null;
  const flows = []; // [{ name, index, acc, data }]
  const secps = []; // instruction indexes
  const transfers = []; // [{ index, lamports }]
  const advances = []; // [{ index, nonce, owner }] (durable-nonce offline fares)
  ixs.forEach((ix, i) => {
    if (ix.programIdIndex === 0) refuse("RELAYER_AS_PROGRAM", `instruction ${i} invokes the relayer key`);
    const program = keys[ix.programIdIndex];
    const data = ix.data;
    const acc = ix.accountKeyIndexes;
    const relayerAt = acc.reduce((out, k, pos) => (k === 0 ? [...out, pos] : out), []);
    if (program.equals(PROGRAM_ID)) {
      const name = sponsoredName(data);
      if (!name) refuse("NOT_SPONSORED", `instruction ${i}: this pasaje instruction is not sponsored`);
      const s = SCHEMAS[name];
      // the relayer may be an account ONLY as the submitter (acc[0]) of an EVM flow
      if (relayerAt.length && !(s.signer === "relayer" && relayerAt.length === 1 && relayerAt[0] === 0)) {
        refuse("RELAYER_AS_ACCOUNT", `instruction ${i} uses the relayer as an account (only fee payer / EVM submitter allowed)`);
      }
      if (flows.length > 0) refuse("TOO_MANY_FLOWS", "only one sponsored pasaje instruction per transaction");
      const bad = (why) => refuse("BAD_INSTRUCTION", `instruction ${i} (${name}): ${why}`);
      if (data.length !== s.dataLen) bad(`data is ${data.length} bytes, expected ${s.dataLen}`);
      const withRef = s.refOptional && acc.length === s.accounts + 1;
      if (acc.length !== s.accounts && !withRef) bad(`${acc.length} accounts, expected ${s.accounts}${s.refOptional ? ` (+1 reference)` : ""}`);
      if (withRef) {
        const r = acc[s.accounts];
        if (r < nSig || isWritable(r) || acc.slice(0, s.accounts).includes(r)) bad("the payment reference must be a fresh read-only, non-signer account");
      }
      if (s.signer === "relayer" && acc[0] !== 0) bad("its submitter must be the relayer (EVM flows have no user signer)");
      if (s.signer === "user" && (!hasUser || acc[0] !== USER)) bad("its signer account must be the transaction's user signer");
      const a = acc.map((k) => keys[k]);
      for (const [pos, want] of Object.entries(s.fixed ?? {})) if (!a[pos].equals(want)) bad(`account ${pos} must be ${want.toBase58()}`);
      for (const [pos, derive] of Object.entries(s.derived ?? {})) {
        let want = null;
        try { want = derive(a, Buffer.from(data)); } catch { want = null; }
        if (!want || !a[pos].equals(want)) bad(`account ${pos} is not the expected PDA`);
      }
      for (const pos of s.writable) if (!isWritable(acc[pos])) bad(`account ${pos} must be writable`);
      const why = s.args?.(Buffer.from(data), rules);
      if (why) bad(why);
      flows.push({ name, index: i, acc, data: Buffer.from(data) });
    } else if (program.equals(SYSTEM_PROGRAM_ID) && data.length === 4 && Buffer.from(data).readUInt32LE(0) === SYSTEM_ADVANCE_NONCE) {
      // offline fare: AdvanceNonceAccount(nonce, RecentBlockhashes, authority = relayer) as instruction 0 only
      const nonceKey = acc.length === 3 ? keys[acc[0]].toBase58() : null;
      const ok = i === 0 && advances.length === 0 && acc.length === 3 && acc[2] === 0 && acc[0] >= nSig && isWritable(acc[0]) &&
        keys[acc[1]].equals(SYSVAR_RECENT_BLOCKHASHES_ID) && !isWritable(acc[1]) && rules.nonceOwners?.has?.(nonceKey);
      if (!ok) refuse("NONCE", `instruction ${i}: AdvanceNonceAccount only as instruction 0, on a nonce account of this relayer, authority = relayer`);
      advances.push({ index: i, nonce: nonceKey, owner: rules.nonceOwners.get(nonceKey) });
    } else if (program.equals(SYSTEM_PROGRAM_ID)) {
      // only the FarePass rent sponsor: transfer(relayer -> user, exact rent), checked for position after the loop
      const view = Buffer.from(data);
      const ok = rules.passRentLamports != null && transfers.length === 0 && hasUser &&
        data.length === 12 && view.readUInt32LE(0) === 2 && acc.length === 2 && acc[0] === 0 && acc[1] === USER &&
        isWritable(USER) && view.readBigUInt64LE(4) === BigInt(rules.passRentLamports);
      if (!ok) {
        if (relayerAt.length) refuse("RELAYER_AS_ACCOUNT", `instruction ${i}: a System instruction may only move the exact FarePass rent from the relayer to the user`);
        refuse("FOREIGN_PROGRAM", `instruction ${i}: System program allowed only for the FarePass rent sponsor`);
      }
      transfers.push({ index: i, lamports: Number(view.readBigUInt64LE(4)) });
    } else if (relayerAt.length) {
      refuse("RELAYER_AS_ACCOUNT", `instruction ${i} uses the relayer as an account (only fee payer allowed)`);
    } else if (program.equals(COMPUTE_BUDGET_PROGRAM_ID)) {
      if (acc.length !== 0) refuse("COMPUTE_BUDGET", `instruction ${i}: compute budget instructions take no accounts`);
      const tag = data[0];
      const view = Buffer.from(data);
      if (tag === 2 && data.length === 5) {
        if (cuLimit !== null) refuse("COMPUTE_BUDGET", "duplicate compute unit limit");
        cuLimit = view.readUInt32LE(1);
        if (cuLimit < rules.minCuLimit) refuse("COMPUTE_BUDGET", `compute unit limit ${cuLimit} < ${rules.minCuLimit}`);
        if (cuLimit > rules.maxCuLimit) refuse("COMPUTE_BUDGET", `compute unit limit ${cuLimit} > ${rules.maxCuLimit}`);
      } else if (tag === 3 && data.length === 9) {
        if (cuPrice !== null) refuse("COMPUTE_BUDGET", "duplicate compute unit price");
        cuPrice = view.readBigUInt64LE(1);
        if (cuPrice > BigInt(rules.maxCuPriceMicroLamports)) {
          refuse("PRIORITY_FEE_CAP", `compute unit price ${cuPrice} > ${rules.maxCuPriceMicroLamports} micro-lamports`);
        }
      } else {
        refuse("COMPUTE_BUDGET", `instruction ${i}: compute budget instruction not allowed`);
      }
    } else if (program.equals(SECP256K1_PROGRAM_ID)) {
      // one inline signature whose 3 instruction indexes point at THIS instruction (what the program reads)
      const d = Buffer.from(data);
      const rd = (o) => d.readUInt16LE(o);
      const ok = secps.length === 0 && acc.length === 0 && d.length > SECP_MSG_OFF && d[0] === 1 &&
        d[3] === i && d[6] === i && d[11] === i &&
        rd(1) === SECP_SIG_OFF && rd(4) === SECP_ETH_OFF && rd(7) === SECP_MSG_OFF && rd(9) === d.length - SECP_MSG_OFF && d[SECP_SIG_OFF + 64] <= 1;
      if (!ok) refuse("SECP256K1", `instruction ${i}: exactly one inline single-signature Secp256k1 check (indexes = its own, no accounts) is allowed`);
      secps.push(i);
    } else {
      refuse("FOREIGN_PROGRAM", `instruction ${i}: program ${program.toBase58()} is not allowlisted`);
    }
  });
  if (flows.length === 0) refuse("NOT_SPONSORED", "no sponsored pasaje instruction in the transaction");
  const flow = flows[0];
  const schema = SCHEMAS[flow.name];
  const evm = schema.signer === "relayer";
  if (evm) {
    if (nSig !== 1) refuse("TOO_MANY_SIGNERS", `${flow.name} has no user signer: the relayer must be the only signer`);
    if (secps.length !== 1 || secps[0] !== flow.index - 1) {
      refuse("SECP256K1", `${flow.name} needs its Secp256k1 check IMMEDIATELY before it`);
    }
  } else {
    if (secps.length) refuse("SECP256K1", "a Secp256k1 check is only allowed right before an EVM flow");
    if (!hasUser) refuse("NO_USER_SIGNER", "a user signature is required besides the relayer");
    if (nSig > rules.maxSigners) refuse("TOO_MANY_SIGNERS", `at most ${rules.maxSigners} signers`);
  }
  let nonceFlow = null;
  if (advances.length) {
    const a = advances[0];
    // two offline shapes: [advance, pay_fare] signed by the pass OWNER (device key), or [advance, sms_pay_fare] signed by the
    // pass's SMS DELEGATE (a device key an external-wallet owner authorised online); the program checks the delegate.
    const mode = flow.name === "pay_fare" ? "owner" : flow.name === "sms_pay_fare" ? "delegate" : null;
    if (!mode || ixs.length !== 2 || flow.index !== 1) refuse("NONCE", "a nonce advance must be followed by exactly one pay_fare / sms_pay_fare and nothing else");
    if (!hasUser || nSig !== 2) refuse("NONCE", "an offline fare has exactly one signer besides the relayer");
    const ownerPk = new PublicKey(a.owner);
    if (mode === "owner" && !keys[USER].equals(ownerPk)) refuse("NONCE", "this nonce account belongs to another rider");
    if (mode === "delegate" && !keys[flow.acc[2]].equals(farePassPda(KIND_SOLANA, ownerPk.toBuffer()))) {
      refuse("NONCE", "this nonce account belongs to another rider (the fare must spend the nonce owner's pass)");
    }
    // the canonical offline fare (api/src/offline-builder.mjs): 1 fare, no reference account, fare_ref bound to this nonce
    const ref = createHash("sha256").update(`pasaje-offline|${a.nonce}|${msg.recentBlockhash}`).digest().subarray(0, 16);
    if (flow.acc.length !== schema.accounts || flow.data[8] !== 1 || !flow.data.subarray(9, 25).equals(ref)) {
      refuse("NONCE", "an offline fare must be exactly 1 fare with the fare_ref of its nonce and no reference account");
    }
    nonceFlow = { nonce: a.nonce, owner: a.owner, value: msg.recentBlockhash, mode, signer: keys[USER].toBase58() };
  }
  let rentSponsor = null;
  if (transfers.length) {
    if (flow.name !== "buy_pack" || transfers[0].index !== flow.index - 1) {
      refuse("RENT_SPONSOR", "the FarePass rent transfer is only allowed IMMEDIATELY before buy_pack");
    }
    rentSponsor = { lamports: transfers[0].lamports, pass: keys[flow.acc[3]].toBase58(), user: keys[USER].toBase58() };
  }

  // 4 · fee the relayer would pay. A priority fee is only accepted with an explicit, bounded CU limit,
  // so the fee is exactly (signatures * 5000) + ceil(price * limit / 1e6).
  if (cuPrice !== null && cuLimit === null) refuse("COMPUTE_BUDGET", "a compute unit price needs an explicit compute unit limit");
  const units = BigInt(cuLimit ?? Math.min(1_400_000, DEFAULT_CU_PER_IX * ixs.length));
  const priority = ((cuPrice ?? 0n) * units + 999_999n) / 1_000_000n;
  const feeLamports = Number(BigInt(LAMPORTS_PER_SIGNATURE * (nSig + secps.length)) + priority);
  if (feeLamports > rules.maxFeeLamports) refuse("PRIORITY_FEE_CAP", `fee ${feeLamports} lamports > ${rules.maxFeeLamports}`);

  // 5 · signature vector: exactly nSig slots, relayer slot still empty, every user signature valid (strict RFC 8032)
  if (tx.signatures.length !== nSig) refuse("BAD_TX", "signature count does not match the message header");
  if (tx.signatures.some((s) => s.length !== 64)) refuse("BAD_TX", "malformed signature");
  if (!tx.signatures[0].every((b) => b === 0)) refuse("BAD_TX", "the relayer signature slot must be empty");
  const message = msg.serialize();
  const users = [];
  for (let s = 1; s < nSig; s++) {
    const sig = tx.signatures[s];
    if (sig.every((b) => b === 0)) refuse("MISSING_SIGNATURE", `signer ${keys[s].toBase58()} has not signed`);
    let valid = false;
    try {
      valid = ed25519.verify(sig, message, keys[s].toBytes(), { zip215: false });
    } catch {
      valid = false;
    }
    if (!valid) refuse("BAD_SIGNATURE", `invalid signature from ${keys[s].toBase58()}`);
    users.push(keys[s].toBase58());
  }
  // EVM flows have no Solana user: rate limits / bans key on the pass instead
  if (evm) users.push(`pass:${keys[flow.acc[1 + (flow.name === "pay_fare_evm" ? 1 : 0)]].toBase58()}`);

  return { tx, users, flows: [flow.name], feeLamports, rentSponsor, nonceFlow, blockhash: msg.recentBlockhash };
}

export { PublicKey };
