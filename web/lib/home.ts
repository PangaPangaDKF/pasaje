// Rider home (UI SPEC 2026-11-28, owner): exactly these 5 big buttons, in this order, nothing else on the home.
// Each one opens its own screen; every secondary detail lives inside that screen.
export const HOME_ACTIONS = [
  { id: "pagar", label: "Pagar pasaje", hint: "Escanea el QR de la unidad o elígela" },
  { id: "consultar", label: "Consultar pasajes", hint: "Cuántos te quedan" },
  { id: "preparar", label: "Preparar pago sin internet", hint: "Antes de salir, con datos" },
  { id: "sin-internet", label: "Pagar sin internet", hint: "Por SMS o con QR al chofer" },
  { id: "comprar", label: "Comprar plan", hint: "5 USDC = 25 pasajes" },
] as const;

export type HomeAction = (typeof HOME_ACTIONS)[number]["id"];

export function homeLabel(id: HomeAction): string {
  return HOME_ACTIONS.find((a) => a.id === id)?.label ?? "";
}

/** "Consultar pasajes" summary: "Te quedan N pasajes · pagos sin internet: K". null while the balance is unknown. */
export function consultaText(fares: string | number | bigint | null | undefined, offlineK: number): string | null {
  if (fares === null || fares === undefined || fares === "") return null;
  let n: bigint;
  try {
    n = BigInt(fares);
  } catch {
    return null;
  }
  const head = n === 1n ? "Te queda 1 pasaje" : `Te quedan ${n} pasajes`;
  return `${head} · pagos sin internet: ${Math.max(0, Math.floor(offlineK))}`;
}
