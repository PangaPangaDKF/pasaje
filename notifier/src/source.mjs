// Log source: connection.onLogs(programId, cb, "confirmed") + a polling BACKSTOP. The public devnet WebSocket can drop
// events under rate limits (PROVEN 2026-11-28: an offline fare confirmed on devnet but the driver got no event in 10 s).
// Every NOTIFIER_POLL_MS (default 3000 on remote RPCs, off on a local validator) the backstop reads the program's newest
// signatures and feeds any it finds to the same cb; the notifier store dedupes by signature:index, so a tx seen by both
// paths notifies once. Tests use a fake with the same subscribe().
import { web3 } from "../../api/src/program-contract.mjs";

/** One poll: first call only records the newest signature (no history replay); later calls emit newer txs oldest-first. */
export async function pollOnce(conn, programId, state, cb) {
  const sigs = await conn.getSignaturesForAddress(programId, { limit: 25, ...(state.until ? { until: state.until } : {}) }, "confirmed");
  if (!sigs.length) return 0;
  const newest = sigs[0].signature;
  if (!state.until) { state.until = newest; return 0; }
  let n = 0;
  for (const s of [...sigs].reverse()) {
    if (s.err) continue;
    const tx = await conn.getTransaction(s.signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    if (!tx?.meta?.logMessages) continue;
    cb({ signature: s.signature, err: tx.meta.err, logs: tx.meta.logMessages }, s.slot ?? tx.slot ?? null);
    n++;
  }
  state.until = newest;
  return n;
}

export function rpcLogSource({ rpcUrl = process.env.RPC_URL || "https://api.devnet.solana.com", wsUrl = process.env.WS_URL, programId,
  pollMs = Number(process.env.NOTIFIER_POLL_MS ?? (/127\.0\.0\.1|localhost/.test(rpcUrl) ? 0 : 3000)), onError = () => {} }) {
  const conn = new web3.Connection(rpcUrl, { commitment: "confirmed", ...(wsUrl ? { wsEndpoint: wsUrl } : {}) });
  const pid = new web3.PublicKey(programId);
  return {
    conn,
    subscribe(cb) {
      const id = conn.onLogs(pid, (logs, ctx) => cb(logs, ctx.slot), "confirmed");
      let timer = null, busy = false;
      const state = { until: null };
      if (pollMs > 0) {
        timer = setInterval(() => {
          if (busy) return;
          busy = true;
          pollOnce(conn, pid, state, cb).catch(onError).finally(() => { busy = false; });
        }, pollMs);
        timer.unref?.();
      }
      return () => { conn.removeOnLogsListener(id); if (timer) clearInterval(timer); };
    },
  };
}
