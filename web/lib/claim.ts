// Test kit (owner 2026-11-28): after connecting, a wallet can claim ONCE test USDC for 20 fares + a little SOL.
export interface ClaimStatus { claimed: boolean; kit: { usdc: string; sol: number; fares: number } }
export interface ClaimResult { ok?: boolean; message?: string; error?: string; signature?: string }

/** Show the card only for a Solana wallet (Coco is an EVM pass) on a test network with a faucet, before claiming. */
export function showClaim(o: { faucet: string; owner: string | null; kind: string | null; cluster: string; status: ClaimStatus | null }): boolean {
  if (!o.faucet || !o.owner || o.kind === "coco") return false;
  if (o.cluster === "mainnet" || o.cluster === "mainnet-beta") return false;
  return !o.status?.claimed;
}

export function claimTitle(s: ClaimStatus | null): string {
  const k = s?.kit;
  return k ? `🎁 Reclama tu kit de prueba: ${k.usdc} USDC de prueba (${k.fares} pasajes) + SOL para comisiones` : "🎁 Reclama tu kit de prueba";
}

/** Spanish message for a claim answer (server message first). */
export function claimMessage(r: ClaimResult): string {
  if (r.ok) return r.message || "¡Listo! Ya tienes tu kit de prueba.";
  return r.message || "No se pudo reclamar ahora. Intenta de nuevo.";
}
