// Durable-nonce slots for OFFLINE fares (OFFLINE_FIRMA_PARCIAL.md): the relayer creates K nonce accounts per rider with
// itself as nonce authority, pays their rent, and remembers nonce -> rider. validate.mjs accepts AdvanceNonceAccount
// only on these accounts, only before exactly one pay_fare signed by that rider.
// Store: JSON file (NONCE_STORE, mode 600) or memory. Nonce keypairs are throwaway (only needed to create the account).
// Hardening (revisiones/agy-offline.md #1 #2 #7 #10): every address is persisted (fsync) BEFORE its funding tx is sent,
// so a funded account is never unknown to us; setup is single-flight per owner; k positions are stable (holes = null);
// a corrupt store refuses to load instead of silently resetting.
import { existsSync, mkdirSync, readFileSync, openSync, writeSync, fsyncSync, closeSync, renameSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { Keypair, NonceAccount, PublicKey, SystemProgram, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { NONCE_ACCOUNT_SIZE } from "./constants.mjs";

export const MAX_SLOTS = 5;
export const PENDING_TTL_MS = 180_000; // a funding tx whose outcome is unknown can no longer land after its blockhash expires

function writeJsonAtomic(file, data) {
  const dir = path.dirname(file);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  const fd = openSync(tmp, "wx", 0o600);
  try { writeSync(fd, JSON.stringify(data)); fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(tmp, file);
  try { const d = openSync(dir, "r"); try { fsyncSync(d); } finally { closeSync(d); } } catch { /* dir fsync unsupported */ }
}
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

export function nonceStore(file = null) {
  // owners: owner -> [nonce base58 | null, ...] (index = k) ; pending: nonce -> { owner, at } (funding not confirmed yet)
  let data = { owners: {}, pending: {} };
  if (file && existsSync(file)) {
    try { data = JSON.parse(readFileSync(file, "utf8")); } catch (e) {
      throw new Error(`nonce store ${file} is corrupt (${e.message}): refusing to start; restore it or move it aside`);
    }
    data.pending ??= {};
    const okList = (l) => Array.isArray(l) && l.length <= MAX_SLOTS && l.every((n) => n === null || typeof n === "string");
    if (!isObj(data) || !isObj(data.owners) || !isObj(data.pending) || !Object.values(data.owners).every(okList)) {
      throw new Error(`nonce store ${file} is corrupt or invalid (expected {owners:{owner:[nonce]}}): refusing to start`);
    }
  }
  const index = () => new Map(Object.entries(data.owners).flatMap(([o, list]) => list.filter((n) => n && !data.pending[n]).map((n) => [n, o])));
  let byNonce = index();
  const save = () => {
    byNonce = index();
    if (file) writeJsonAtomic(file, data);
  };
  const locks = new Map();
  return {
    /** Map(nonce -> owner) of CONFIRMED slots: handed to validate.mjs as rules.nonceOwners. */
    owners: () => byNonce,
    /** Positions k -> nonce (null = free), including still-pending ones. */
    slots: (owner) => [...(data.owners[owner] ?? [])],
    count: (owner) => (data.owners[owner] ?? []).filter(Boolean).length,
    pendingOf: (owner) => Object.entries(data.pending).filter(([, p]) => p.owner === owner).map(([nonce, p]) => ({ nonce, at: p.at })),
    /** Confirmed add (fills free positions first); never drops a nonce: throws past MAX_SLOTS. */
    add(owner, nonces) { this.reserve(owner, nonces, null); },
    /** Records nonces BEFORE their funding tx (at != null = pending until confirm). Persisted with fsync. */
    reserve(owner, nonces, at = Date.now()) {
      const list = [...(data.owners[owner] ?? [])];
      for (const n of nonces) {
        const free = list.indexOf(null);
        if (free >= 0) list[free] = n; else if (list.length < MAX_SLOTS) list.push(n); else throw new Error(`owner already has ${MAX_SLOTS} slots`);
        if (at !== null) data.pending[n] = { owner, at };
      }
      data.owners[owner] = list;
      save();
    },
    confirm(nonce) { if (data.pending[nonce]) { delete data.pending[nonce]; save(); } },
    /** Frees the position of a nonce whose funding definitely did not create the account. */
    release(nonce) {
      const p = data.pending[nonce];
      if (!p) return;
      delete data.pending[nonce];
      const list = data.owners[p.owner] ?? [];
      const i = list.indexOf(nonce);
      if (i >= 0) list[i] = null;
      save();
    },
    /** Single flight per owner: concurrent calls run one after another. */
    async withOwner(owner, fn) {
      const prev = locks.get(owner) ?? Promise.resolve();
      let release;
      const mine = new Promise((r) => { release = r; });
      const tail = prev.then(() => mine);
      locks.set(owner, tail);
      await prev;
      try { return await fn(); } finally { release(); if (locks.get(owner) === tail) locks.delete(owner); }
    },
  };
}

/** Parse a nonce account; null unless it is an INITIALIZED nonce account owned by the System program (#10). */
export function parseNonce(acc) {
  if (!acc || acc.data?.length !== NONCE_ACCOUNT_SIZE || !acc.owner) return null;
  try {
    if (!new PublicKey(acc.owner).equals(SystemProgram.programId)) return null;
    const raw = Buffer.from(acc.data);
    if (raw.readUInt32LE(4) !== 1) return null; // state: 0 = uninitialized, 1 = initialized
    const n = NonceAccount.fromAccountData(raw);
    return { authority: n.authorizedPubkey.toBase58(), value: n.nonce, feeLamportsPerSignature: n.feeCalculator?.lamportsPerSignature };
  } catch { return null; }
}

/**
 * Creates the missing slots (up to `k`, max MAX_SLOTS) for `owner`: one tx per nonce (createAccount + nonceInitialize,
 * fee payer + funder + authority = relayer). Single flight per owner; each address is recorded before it is funded;
 * `charge(missing)` (budget / rate limits) runs inside the lock and may throw to refuse.
 * Returns { created, failed, slots: [{k, address, value}] } for every live slot of the owner.
 */
export async function setupNonces({ keypair, chain, store, owner, k = MAX_SLOTS, charge = null, now = Date.now }) {
  new PublicKey(owner); // throws on a bad key
  const relayer = keypair.publicKey.toBase58();
  const ours = async (addr) => { const n = parseNonce(await chain.getAccount(new PublicKey(addr))); return !!n && n.authority === relayer; };
  return store.withOwner(owner, async () => {
    // reconcile funding txs left pending by a crash or an unknown outcome
    for (const p of store.pendingOf(owner)) {
      if (await ours(p.nonce)) store.confirm(p.nonce);
      else if (now() - p.at > PENDING_TTL_MS) store.release(p.nonce);
    }
    const want = Math.min(Math.max(1, k | 0), MAX_SLOTS);
    const missing = want - store.count(owner);
    let created = 0, failed = 0;
    if (missing > 0) {
      if (charge) await charge(missing);
      const rent = await chain.rentExempt(NONCE_ACCOUNT_SIZE);
      const kps = Array.from({ length: missing }, () => Keypair.generate());
      store.reserve(owner, kps.map((nk) => nk.publicKey.toBase58())); // durable BEFORE any lamport moves
      const results = await Promise.allSettled(kps.map(async (nk) => {
        const ixs = SystemProgram.createNonceAccount({
          fromPubkey: keypair.publicKey, noncePubkey: nk.publicKey, authorizedPubkey: keypair.publicKey, lamports: rent,
        }).instructions;
        const msg = new TransactionMessage({ payerKey: keypair.publicKey, recentBlockhash: await chain.latestBlockhash(), instructions: ixs }).compileToV0Message();
        const tx = new VersionedTransaction(msg);
        tx.sign([keypair, nk]);
        await chain.send(tx.serialize());
      }));
      for (let i = 0; i < kps.length; i++) {
        const addr = kps[i].publicKey.toBase58();
        const r = results[i];
        if (r.status === "fulfilled" || (await ours(addr).catch(() => false))) { store.confirm(addr); created++; continue; }
        failed++;
        if (r.reason?.signature) store.release(addr); // landed and failed atomically: no account was created
        // otherwise unknown: stays pending (it may still land) and is reconciled on the next setup
      }
      if (created === 0 && failed > 0) throw results.find((x) => x.status === "rejected").reason;
    }
    return { created, failed, slots: await readSlots({ chain, store, owner, relayer }) };
  });
}

/** Current nonce values (what the phone needs to sign offline). A slot whose authority is not the relayer is skipped. */
export async function readSlots({ chain, store, owner, relayer }) {
  const out = [];
  const list = store.slots(owner);
  for (let i = 0; i < list.length; i++) {
    if (!list[i]) continue;
    const n = parseNonce(await chain.getAccount(new PublicKey(list[i])));
    if (n && n.authority === relayer) out.push({ k: i, address: list[i], value: n.value });
  }
  return out;
}
