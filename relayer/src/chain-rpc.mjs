// Production chain adapter: a JSON-RPC Connection.
import { Connection, VersionedTransaction } from "@solana/web3.js"; // eslint-disable-line no-unused-vars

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
      // poll the status (works for recent-blockhash AND durable-nonce transactions)
      const sig = await c.sendRawTransaction(bytes, { skipPreflight: true, maxRetries: 3 });
      const deadline = Date.now() + 60_000;
      for (;;) {
        const st = (await c.getSignatureStatuses([sig])).value[0];
        if (st?.err) {
          const e = new Error(`transaction failed on-chain: ${JSON.stringify(st.err)} (${sig})`);
          e.signature = sig;
          throw e;
        }
        if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) return sig;
        if (Date.now() > deadline) throw new Error(`not confirmed after 60 s (${sig})`);
        await new Promise((r) => setTimeout(r, 150));
      }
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
