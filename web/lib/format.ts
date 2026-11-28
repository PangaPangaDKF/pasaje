// Venezuelan number formats: thousands with ".", decimals with "," ("1.234,56"). Money is integer base units.

/** cents (bigint | number | numeric string) -> "1.234,56" */
export function formatBs(cents: bigint | number | string): string {
  const c = BigInt(typeof cents === "number" ? Math.round(cents) : cents);
  const neg = c < 0n;
  const a = neg ? -c : c;
  const ent = (a / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${neg ? "-" : ""}${ent},${(a % 100n).toString().padStart(2, "0")}`;
}

/** USDC base units (6 decimals) -> "5,50" (2 decimals, truncated like the API). */
export function formatUsdc(units: bigint | number | string): string {
  const u = BigInt(units);
  const ent = (u / 1_000_000n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${ent},${(u % 1_000_000n).toString().padStart(6, "0").slice(0, 2)}`;
}

/** "1.234,56" (API display string) -> cents bigint, or null. */
export function parseBs(s: string): bigint | null {
  const m = String(s ?? "").trim().match(/^(\d{1,3}(?:\.\d{3})*|\d+),(\d{2})$/);
  if (!m) return null;
  return BigInt(m[1].replace(/\./g, "")) * 100n + BigInt(m[2]);
}

/** "te quedan 1 pasaje" / "te quedan 24 pasajes" */
export function pasajesText(n: number | bigint | string): string {
  const v = BigInt(n);
  return `${v} ${v === 1n ? "pasaje" : "pasajes"}`;
}

/** Fare plan display from the API quote (/rails/solana-direct/order -> quote). */
export interface Quote {
  fares: number;
  price_per_fare: string; // USDC base units
  total_units: string;
  usdc: string; // "137,50"
  fare_bs: string; // "220,00"
}
export function planSummary(q: Quote): { total: string; perFare: string; perFareBs: string; line: string } {
  const total = formatUsdc(q.total_units);
  const perFare = formatUsdc(q.price_per_fare);
  return { total, perFare, perFareBs: q.fare_bs, line: `${q.fares} pasajes · ${total} USDC · ${perFare} USDC (${q.fare_bs} Bs) c/u` };
}

export function shortAddr(a: string): string {
  return a.length > 10 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a;
}

/** Human label of the cluster the API reports (GET /health .cluster): never claim devnet when it is the local chain. */
export function clusterLabel(cluster: string | undefined | null): string {
  const c = String(cluster ?? "").toLowerCase();
  if (c === "localnet" || c === "local") return "red local";
  if (c === "devnet") return "devnet";
  if (c === "mainnet" || c === "mainnet-beta") return "mainnet";
  return c || "…";
}

/** Explorer link for a tx on the API's cluster. Local chain: Solana Explorer's custom-RPC mode (works on the PC running it). */
export function explorerTx(sig: string, cluster = "devnet", localRpc = "http://127.0.0.1:8899"): string {
  const s = encodeURIComponent(sig);
  const c = String(cluster).toLowerCase();
  if (c === "localnet" || c === "local") return `https://explorer.solana.com/tx/${s}?cluster=custom&customUrl=${encodeURIComponent(localRpc)}`;
  return `https://explorer.solana.com/tx/${s}?cluster=${c === "mainnet" ? "mainnet-beta" : "devnet"}`;
}
