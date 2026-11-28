// Judges' guide (owner 2026-11-28): test everything in ~1 minute, no prior knowledge. Pure step logic.
export interface JudgeState { connected: boolean; kitClaimed: boolean; fares: number; paid: boolean }
export type JudgeStep = "entrar" | "kit" | "comprar" | "pagar" | "listo";

export function currentStep(s: JudgeState): JudgeStep {
  if (!s.connected) return "entrar";
  if (s.fares <= 0 && !s.kitClaimed) return "kit";
  if (s.fares <= 0) return "comprar";
  if (!s.paid) return "pagar";
  return "listo";
}

export const STEPS: { id: JudgeStep; title: string; text: string }[] = [
  { id: "entrar", title: "1 · Entra", text: "Con correo o Google (Pollar), con Phantom/Solflare, o con una billetera de prueba en este teléfono. Sin contraseñas: la billetera es tu cuenta." },
  { id: "kit", title: "2 · Reclama tu kit de prueba", text: "Recibes USDC de prueba para 20 pasajes y un poco de SOL. Es devnet: no tiene valor real." },
  { id: "comprar", title: "3 · Compra el plan", text: "5 USDC = 25 pasajes (o 20 con Pollar). El precio sale de la tasa en Solana; tú no pagas comisión (la paga Pasaje)." },
  { id: "pagar", title: "4 · Paga el pasaje de la Unidad 14", text: "Abre la página del chofer en otra pestaña o teléfono y paga: le llega «Pasaje recibido» al instante." },
  { id: "listo", title: "¡Listo!", text: "Prueba también «Pagar sin internet» (SMS) y pregúntale al bot «¿cuántos pasajes me quedan?»." },
];
