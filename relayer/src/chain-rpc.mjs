// Production chain adapter: a JSON-RPC Connection.
import { Connection, PublicKey, VersionedTransaction } from "@solana/web3.js";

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
      // re-broadcast the SAME signed bytes every 2 s until confirmed (a dropped first forward must not lose the fare;
      // same signature = no double spend)
      const sig = await c.sendRawTransaction(bytes, { skipPreflight: true });
      const deadline = Date.now() + 60_000;
      let lastSend = Date.now();
      for (;;) {
        if (Date.now() - lastSend > 2000) { lastSend = Date.now(); c.sendRawTransaction(bytes, { skipPreflight: true }).catch(() => {}); }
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
    getBalance: (pk) => c.getBalance(new PublicKey(pk), "confirmed"),
    getAccount: async (pk) => {
      const a = await c.getAccountInfo(new PublicKey(pk), "confirmed");
      return a && { lamports: a.lamports, owner: a.owner, data: a.data }; // owner: parseNonce requires the System program
    },
    rentExempt: (size) => c.getMinimumBalanceForRentExemption(size),
    latestBlockhash: async () => (await c.getLatestBlockhash("confirmed")).blockhash,
    nowS: async () => {
      const slot = await c.getSlot("confirmed");
      return (await c.getBlockTime(slot)) ?? Math.floor(Date.now() / 1000);
    },
  };
}
