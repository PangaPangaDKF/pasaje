// Production chain adapter: a JSON-RPC Connection.
import { Connection, VersionedTransaction } from "@solana/web3.js";

export function rpcChain(url) {
  const c = new Connection(url, "confirmed");
  return {
    connection: c,
    isBlockhashValid: async (b) => (await c.isBlockhashValid(b, { commitment: "confirmed" })).value,
    simulate: async (bytes) => {
      const r = await c.simulateTransaction(VersionedTransaction.deserialize(bytes), { sigVerify: true, commitment: "confirmed" });
      return { err: r.value.err, logs: r.value.logs };
    },
    send: async (bytes) => {
      const sig = await c.sendRawTransaction(bytes, { skipPreflight: true, maxRetries: 3 });
      const bh = VersionedTransaction.deserialize(bytes).message.recentBlockhash;
      const { lastValidBlockHeight } = await c.getLatestBlockhash("confirmed");
      const res = await c.confirmTransaction({ signature: sig, blockhash: bh, lastValidBlockHeight }, "confirmed");
      if (res.value.err) {
        const e = new Error(`transaction failed on-chain: ${JSON.stringify(res.value.err)} (${sig})`);
        e.signature = sig;
        throw e;
      }
      return sig;
    },
    getBalance: (pk) => c.getBalance(pk, "confirmed"),
    getAccount: async (pk) => {
      const a = await c.getAccountInfo(pk, "confirmed");
      return a && { lamports: a.lamports, data: a.data };
    },
    rentExempt: (size) => c.getMinimumBalanceForRentExemption(size),
    latestBlockhash: async () => (await c.getLatestBlockhash("confirmed")).blockhash,
    nowS: async () => {
      const slot = await c.getSlot("confirmed");
      return (await c.getBlockTime(slot)) ?? Math.floor(Date.now() / 1000);
    },
  };
}
