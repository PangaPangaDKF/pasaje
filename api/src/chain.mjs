// Chain access. `reader` interface (RPC in production, a Map in tests):
//   getAccountData(base58) -> Buffer | null ; latestBlockhash() -> base58 ; nowS() -> unix seconds
//   getLamports(base58) -> number (0 when the account does not exist) ; rentExempt(size) -> lamports
//   programAccounts(programId base58, discriminator Buffer) -> [{pubkey base58, data Buffer}] (GET /units list)
// cachedReader wraps it with a 5 s cache per account (API reads; never used to decide a credit).
import { web3 } from "./program-contract.mjs";
import { b58encode } from "./offline-builder.mjs";

export function rpcReader(rpcUrl = process.env.RPC_URL || "https://api.devnet.solana.com") {
  const conn = new web3.Connection(rpcUrl, "confirmed");
  return {
    conn,
    async getAccountData(pk) { const a = await conn.getAccountInfo(new web3.PublicKey(pk), "confirmed"); return a ? Buffer.from(a.data) : null; },
    async signaturesFor(pk) { return conn.getSignaturesForAddress(new web3.PublicKey(pk), { limit: 5 }, "confirmed"); },
    async latestBlockhash() { return (await conn.getLatestBlockhash("confirmed")).blockhash; },
    async getLamports(pk) { return conn.getBalance(new web3.PublicKey(pk), "confirmed"); },
    async rentExempt(size) { return conn.getMinimumBalanceForRentExemption(size); },
    async programAccounts(programId, disc) {
      const list = await conn.getProgramAccounts(new web3.PublicKey(programId), { commitment: "confirmed", filters: [{ memcmp: { offset: 0, bytes: b58encode(disc) } }] });
      return list.map((a) => ({ pubkey: a.pubkey.toBase58(), data: Buffer.from(a.account.data) }));
    },
    nowS: () => Math.floor(Date.now() / 1000),
  };
}

export function cachedReader(reader, { ttlMs = Number(process.env.API_CACHE_MS ?? 2000), now = Date.now } = {}) {
  const cache = new Map();
  return {
    ...reader,
    async getAccountData(pk) {
      const k = String(pk);
      const hit = cache.get(k);
      if (hit && now() - hit.at < ttlMs) return hit.data;
      const data = await reader.getAccountData(k);
      cache.set(k, { at: now(), data });
      if (cache.size > 5000) cache.delete(cache.keys().next().value);
      return data;
    },
    invalidate(pk) { cache.delete(String(pk)); },
    invalidateAll() { cache.clear(); },
  };
}

/** A Map-backed reader for tests and offline demos. */
export function memoryReader({ accounts = new Map(), lamports = new Map(), blockhash = "11111111111111111111111111111111", nowS = () => Math.floor(Date.now() / 1000) } = {}) {
  let reads = 0;
  return {
    accounts,
    lamports,
    get reads() { return reads; },
    async getAccountData(pk) { reads++; return accounts.get(String(pk)) ?? null; },
    async latestBlockhash() { return blockhash; },
    async getLamports(pk) { return lamports.get(String(pk)) ?? 0; },
    // default rent parameters (3480 lamports/byte-year x 2 years, 128 bytes of account overhead)
    async rentExempt(size) { return (size + 128) * 3480 * 2; },
    async programAccounts(_programId, disc) {
      const d = Buffer.from(disc);
      return [...accounts.entries()].filter(([, data]) => data && Buffer.from(data).subarray(0, 8).equals(d)).map(([pubkey, data]) => ({ pubkey, data: Buffer.from(data) }));
    },
    nowS,
  };
}
