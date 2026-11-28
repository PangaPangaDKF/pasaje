// Chain access. `reader` interface (RPC in production, a Map in tests):
//   getAccountData(base58) -> Buffer | null ; latestBlockhash() -> base58 ; nowS() -> unix seconds
// cachedReader wraps it with a 5 s cache per account (API reads; never used to decide a credit).
import { web3 } from "./program-contract.mjs";

export function rpcReader(rpcUrl = process.env.RPC_URL || "https://api.devnet.solana.com") {
  const conn = new web3.Connection(rpcUrl, "confirmed");
  return {
    conn,
    async getAccountData(pk) { const a = await conn.getAccountInfo(new web3.PublicKey(pk)); return a ? Buffer.from(a.data) : null; },
    async latestBlockhash() { return (await conn.getLatestBlockhash("confirmed")).blockhash; },
    nowS: () => Math.floor(Date.now() / 1000),
  };
}

export function cachedReader(reader, { ttlMs = 5000, now = Date.now } = {}) {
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
  };
}

/** A Map-backed reader for tests and offline demos. */
export function memoryReader({ accounts = new Map(), blockhash = "11111111111111111111111111111111", nowS = () => Math.floor(Date.now() / 1000) } = {}) {
  let reads = 0;
  return {
    accounts,
    get reads() { return reads; },
    async getAccountData(pk) { reads++; return accounts.get(String(pk)) ?? null; },
    async latestBlockhash() { return blockhash; },
    nowS,
  };
}
