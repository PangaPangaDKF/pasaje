// Log source: connection.onLogs(programId, cb, "confirmed") on devnet. Tests use a fake with the same subscribe().
import { web3 } from "../../api/src/program-contract.mjs";

export function rpcLogSource({ rpcUrl = process.env.RPC_URL || "https://api.devnet.solana.com", wsUrl = process.env.WS_URL, programId }) {
  const conn = new web3.Connection(rpcUrl, { commitment: "confirmed", ...(wsUrl ? { wsEndpoint: wsUrl } : {}) });
  return {
    conn,
    subscribe(cb) {
      const id = conn.onLogs(new web3.PublicKey(programId), (logs, ctx) => cb(logs, ctx.slot), "confirmed");
      return () => conn.removeOnLogsListener(id);
    },
  };
}
