// Judges' guide (owner 2026-11-28): test everything in ~1 minute, no prior knowledge. Pure step logic.
// Pasaje is NOT self-custody: the plan is bought with Pollar (email / Google). The "kit" step (claim test USDC on this
// phone's key, then buy with the plan buttons) exists only in the hidden test mode (?modo=prueba).
export interface JudgeState { connected: boolean; kitClaimed: boolean; fares: number; paid: boolean }
export type JudgeStep = "entrar" | "kit" | "comprar" | "pagar" | "listo";

export function currentStep(s: JudgeState, testMode = false): JudgeStep {
  if (!s.connected) return "entrar";
  if (testMode && s.fares <= 0 && !s.kitClaimed) return "kit";
  if (s.fares <= 0) return "comprar";
  if (!s.paid) return "pagar";
  return "listo";
}

export const STEPS: { id: JudgeStep; title: string; text: string }[] = [
  { id: "entrar", title: "1 · Entra con correo o Google", text: "Con Pollar. Tus pasajes quedan guardados en este teléfono." },
  { id: "comprar", title: "2 · Compra el plan con Pollar", text: "Un botón: crea tu billetera Pollar, recibe el kit de prueba (5 USDC de devnet, sin valor real) y paga el plan de 25 pasajes. Tú no pagas comisión." },
  { id: "pagar", title: "3 · Paga el pasaje de la Unidad 14", text: "Un toque y listo: el pasaje se cobra de tu plan en Solana." },
  { id: "listo", title: "4 · Mira la pantalla del chofer", text: "Abre /chofer/14 en otra pestaña o teléfono: le llega «Pasaje recibido» al instante. Prueba también «Pagar sin internet» (SMS)." },
];

/** Hidden test mode only: the old step 2 (claim the kit on this phone's test key). */
export const TEST_KIT_STEP = { id: "kit" as JudgeStep, title: "Modo prueba · Reclama tu kit", text: "5 USDC de prueba en la llave de este teléfono para comprar con los botones del plan." };

export function stepsFor(testMode: boolean) {
  return testMode ? [STEPS[0], TEST_KIT_STEP, ...STEPS.slice(1)] : STEPS;
}
