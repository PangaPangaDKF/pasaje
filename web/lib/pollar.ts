// Pollar (owner 2026-11-28): "Entrar con correo o Google" for riders and judges without a wallet app.
// Pollar's embedded wallet can only SEND payments (sendPayment), not sign Pasaje's program instructions (SDK 0.12:
// signSolanaTransaction needs an EXTERNAL wallet). So: Pollar = login + payment; the fares are credited by the API's
// pollar rail to this phone's Pasaje key, which pays fares (0 SOL, relayer) and also works offline.
export const POLLAR_KEY = (process.env.NEXT_PUBLIC_POLLAR_PUBLISHABLE_KEY || "").trim();
export const POLLAR_FARES = 25; // the test kit (5 test USDC) pays exactly the launch plan: 25 fares at 0,20

/** Only a TESTNET publishable key may reach the browser. */
export function pollarEnabled(key: string = POLLAR_KEY): boolean {
  return /^pub_testnet_[a-z0-9]+$/i.test(key);
}

export interface PollarOrder { id: string; destination: string; expected_units: string; mint: string; fares: number }

/** Exact sendPayment params (types of @pollar/core 0.12: chain, destination, amount in base units, mint). */
export function paymentParams(o: PollarOrder): { chain: "SOLANA"; destination: string; amount: string; mint: string } {
  if (!/^\d+$/.test(o.expected_units) || o.expected_units === "0") throw new Error("monto inválido");
  return { chain: "SOLANA", destination: o.destination, amount: o.expected_units, mint: o.mint };
}

/** Never report success without a tx hash. */
export function outcomeHash(outcome: unknown): { hash: string } | { error: string } {
  const o = outcome as { status?: string; hash?: string; details?: string; message?: string } | null;
  if (o && (o.status === "success" || o.status === "pending") && o.hash) return { hash: o.hash };
  if (o?.status === "cosign_pending") return { error: "Pollar pide una confirmación extra antes de enviar." };
  return { error: o?.details || o?.message || "Pollar no envió el pago." };
}

export type PollarStep = "login" | "wallet" | "kit" | "pay" | "confirm" | "done";
export function stepText(s: PollarStep): string {
  return {
    login: "1/4 · Entra con tu correo o Google",
    wallet: "2/4 · Creando tu billetera (sin frase secreta)",
    kit: "3/4 · Recibiendo tu kit de prueba",
    pay: "4/4 · Pagando el plan con Pollar",
    confirm: "Verificando el pago en Solana…",
    done: "¡Listo! Tus pasajes ya están en este teléfono.",
  }[s];
}
