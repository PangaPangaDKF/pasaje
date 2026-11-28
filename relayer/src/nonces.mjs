// Durable-nonce slots for OFFLINE fares (OFFLINE_FIRMA_PARCIAL.md): the relayer creates K nonce accounts per rider with
// itself as nonce authority, pays their rent, and remembers nonce -> rider. validate.mjs accepts AdvanceNonceAccount
// only on these accounts, only before exactly one pay_fare signed by that rider.
// Store: JSON file (NONCE_STORE, mode 600) or memory. Nonce keypairs are throwaway (only needed to create the account).
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import path from "node:path";
import { Keypair, NonceAccount, PublicKey, SystemProgram, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { NONCE_ACCOUNT_SIZE } from "./constants.mjs";

export const MAX_SLOTS = 5;

export function nonceStore(file = null) {
  let data = { owners: {} }; // owner -> [nonce base58, ...] (index = k)
  if (file && existsSync(file)) {
    try { data = JSON.parse(readFileSync(file, "utf8")); } catch { data = { owners: {} }; }
  }
  const index = () => new Map(Object.entries(data.owners).flatMap(([o, list]) => list.map((n) => [n, o])));
  let byNonce = index();
  const save = () => {
    byNonce = index();
    if (!file) return;
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(`${file}.tmp`, JSON.stringify(data), { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
  };
  return {
    /** Map(nonce -> owner): handed to validate.mjs as rules.nonceOwners. */
    owners: () => byNonce,
    slots: (owner) => [...(data.owners[owner] ?? [])],
    add(owner, nonces) { data.owners[owner] = [...(data.owners[owner] ?? []), ...nonces].slice(0, MAX_SLOTS); save(); },
  };
}

/** Parse a nonce account; null when it is not an initialised nonce account. */
export function parseNonce(acc) {
  if (!acc || acc.data?.length !== NONCE_ACCOUNT_SIZE) return null;
  try {
    const n = NonceAccount.fromAccountData(Buffer.from(acc.data));
    return { authority: n.authorizedPubkey.toBase58(), value: n.nonce, feeLamportsPerSignature: n.feeCalculator?.lamportsPerSignature };
  } catch { return null; }
}

/**
 * Creates the missing slots (up to `k`, max MAX_SLOTS) for `owner`: one tx per nonce (createAccount + nonceInitialize,
 * fee payer + funder + authority = relayer). Returns [{k, address, value}] for every slot of the owner.
 */
export async function setupNonces({ keypair, chain, store, owner, k = MAX_SLOTS }) {
  new PublicKey(owner); // throws on a bad key
  const want = Math.min(Math.max(1, k | 0), MAX_SLOTS);
  const have = store.slots(owner);
  const created = [];
  if (have.length < want) {
    const rent = await chain.rentExempt(NONCE_ACCOUNT_SIZE);
    const kps = Array.from({ length: want - have.length }, () => Keypair.generate());
    await Promise.all(kps.map(async (nk) => {
      const ixs = SystemProgram.createNonceAccount({
        fromPubkey: keypair.publicKey, noncePubkey: nk.publicKey, authorizedPubkey: keypair.publicKey, lamports: rent,
      }).instructions;
      const msg = new TransactionMessage({ payerKey: keypair.publicKey, recentBlockhash: await chain.latestBlockhash(), instructions: ixs }).compileToV0Message();
      const tx = new VersionedTransaction(msg);
      tx.sign([keypair, nk]);
      await chain.send(tx.serialize());
      created.push(nk.publicKey.toBase58());
    }));
    store.add(owner, created);
  }
  return { created: created.length, slots: await readSlots({ chain, store, owner, relayer: keypair.publicKey.toBase58() }) };
}

/** Current nonce values (what the phone needs to sign offline). A slot whose authority is not the relayer is skipped. */
export async function readSlots({ chain, store, owner, relayer }) {
  const out = [];
  const list = store.slots(owner);
  for (let i = 0; i < list.length; i++) {
    const n = parseNonce(await chain.getAccount(new PublicKey(list[i])));
    if (n && n.authority === relayer) out.push({ k: i, address: list[i], value: n.value });
  }
  return out;
}
