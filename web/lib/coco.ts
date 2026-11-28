// Coco Wallet mini-app path ("Coco signs, Solana verifies"). Pure helpers here; the SDK itself is loaded lazily in the
// browser only (components/useSigner.tsx). Outside Coco every SDK call rejects with NO_BRIDGE, so we detect first.

/** True only inside the Coco WebView (the SDK's transport: window.flutter_inappwebview.postMessage). */
export function isCocoWebView(win: unknown): boolean {
  const w = win as { flutter_inappwebview?: { postMessage?: unknown } } | undefined;
  return !!w && typeof w.flutter_inappwebview?.postMessage === "function";
}

/** Chains Coco accepts as a transaction target (SDK CHAIN_IDS). Testnets are NOT accepted by the wallet. */
export const COCO_CHAINS: Record<string, 137 | 8453> = { polygon: 137, base: 8453 };

/** ERC-20 transfer(to, amount) calldata, hand-encoded (no viem needed for one call). */
export function erc20TransferData(to: string, amountUnits: string | bigint): string {
  if (!/^0x[0-9a-fA-F]{40}$/.test(to)) throw new Error("dirección EVM inválida");
  const amt = BigInt(amountUnits);
  if (amt <= 0n) throw new Error("monto inválido");
  return `0xa9059cbb${to.slice(2).toLowerCase().padStart(64, "0")}${amt.toString(16).padStart(64, "0")}`;
}

/** Coco errors arrive as "CODE: text". Spanish copy per code; never turns a failure into success. */
export function cocoErrorText(e: unknown): { code: string; text: string } {
  const msg = e instanceof Error ? e.message : String(e);
  const code = (msg.match(/^([A-Z_]+):/) || [])[1] || "UNKNOWN";
  const T: Record<string, string> = {
    USER_REJECTED: "Cancelaste en Coco. No se cobró nada.",
    NO_BRIDGE: "Esta función solo funciona dentro de Coco Wallet.",
    INSUFFICIENT_FUNDS: "No tienes saldo suficiente en Coco.",
    FUNDING_FAILED: "La conversión de saldo falló. No se cobró nada; intenta de nuevo.",
    FUNDING_PENDING: "Tu conversión de saldo va en camino. Intenta de nuevo en un momento.",
    TX_FAILED: "La transacción falló en la red. Intenta de nuevo.",
    TIMEOUT: "Coco tardó demasiado en responder. Intenta de nuevo.",
    NO_SESSION: "Abre sesión en Coco Wallet e intenta de nuevo.",
    BUSY: "Coco tiene otra ventana abierta. Ciérrala e intenta de nuevo.",
  };
  return { code, text: T[code] ?? `Coco no pudo completar la operación (${code}).` };
}

/** The Coco buy rail is usable only if the API enabled it AND its network is one Coco can send on. */
export function cocoBuyStatus(rail: { enabled: boolean; reason?: string; network?: string } | undefined): { ok: boolean; why: string } {
  if (!rail) return { ok: false, why: "La API aún no ofrece pago con Coco." };
  if (!rail.enabled) return { ok: false, why: `Pago con Coco USDC: próximamente (${rail.reason ?? "no configurado"}).` };
  if (!rail.network || !(rail.network in COCO_CHAINS)) return { ok: false, why: `Pago con Coco USDC: próximamente (la red ${rail.network ?? "?"} no está en Coco).` };
  return { ok: true, why: "" };
}

/** USDC base units -> exact decimal string with 6 places ("5.000123"), for requiredFunds and the exact-amount notice. */
export function usdcExact(units: string | bigint): string {
  const u = BigInt(units);
  return `${u / 1_000_000n}.${(u % 1_000_000n).toString().padStart(6, "0")}`;
}
