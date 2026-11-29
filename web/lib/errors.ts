// API / network failures -> honest Spanish messages. Never turn a failure into a success.
export type FailureKind = "offline" | "http" | "wallet" | "rejected";

export class PasajeError extends Error {
  kind: FailureKind;
  code: string;
  status: number;
  extra: Record<string, unknown>;
  constructor(kind: FailureKind, code: string, message: string, status = 0, extra: Record<string, unknown> = {}) {
    super(message);
    this.kind = kind;
    this.code = code;
    this.status = status;
    this.extra = extra;
  }
}

/** What the rider sees for ANY failure we do not have a friendly sentence for (owner 2026-11-28: no technical text,
 *  codes, lamports or stack on screen; e.g. the relayer refusing a wallet-injected priority fee). */
export const PAY_FAIL = "No se pudo completar el pago. No se te cobró nada. Intenta de nuevo.";

/** What was being done when it failed. Only a fare payment (relayed tx that did not land) may promise "no se cobró";
 *  a purchase can fail AFTER the money moved (e.g. Pollar paid, confirm failed), so it never promises that. */
export type FailContext = "pago" | "compra" | "carga" | "cobro" | "operacion";
export const FAIL_TEXT: Record<FailContext, string> = {
  pago: PAY_FAIL,
  compra: "No se pudo completar la compra. Antes de repetirla, revisa si se te cobró.",
  carga: "No se pudo cargar la información. Intenta de nuevo en un momento.",
  cobro: "No se pudo cobrar ese pago. Intenta de nuevo.",
  operacion: "No se pudo completar la operación. Intenta de nuevo.",
};
/** Codes whose only friendly text is the generic one for the current action. */
const GENERIC = new Set(["PRIORITY_FEE_CAP", "COMPUTE_BUDGET", "INTERNAL"]);

/** A failure whose message is ALREADY plain Spanish written for the rider (shown as is). */
export function userError(text: string): PasajeError {
  return new PasajeError("http", "USER_TEXT", text);
}

const BY_CODE: Record<string, string> = {
  UNIT_NOT_FOUND: "Esa unidad no está registrada en Pasaje.",
  UNIT_INACTIVE: "Esa unidad no está activa ahora mismo.",
  BAD_UNIT_NAME: "El nombre de la unidad no es válido.",
  NO_PASS: "Todavía no tienes plan de pasajes. Compra uno primero.",
  NOT_ENOUGH_FARES: "No te quedan pasajes suficientes. Compra un plan.",
  NO_CONFIG: "El programa de Pasaje aún no está activo en devnet.",
  PAUSED: "Los pagos están en pausa.",
  RELAYER_DISABLED: "El servicio que paga la comisión (relayer) no está disponible. No se cobró nada.",
  RELAY_FAILED: "La red no aceptó la transacción. No se cobró nada.",
  RATE_STALE: "La tasa BCV está vieja; las ventas se reanudan cuando se actualice.",
  RAIL_DISABLED: "Esta forma de pago no está disponible todavía.",
  BAD_OWNER: "La dirección de la billetera no es válida.",
  BAD_FARES: "Cantidad de pasajes no válida.",
  KIND_MISMATCH: "Tu plan no corresponde a esta billetera.",
  NOT_FOUND: "Esta función todavía no está activa en el servidor de Pasaje (próximamente).",
  HTTP_404: "Esta función todavía no está activa en el servidor de Pasaje (próximamente).",
  INTENT_EXPIRED: "La firma venció. Vuelve a intentarlo.",
  INTENT_NOT_FOUND: "Ese pago ya se usó o venció. Vuelve a intentarlo.",
  WRONG_SIGNER: "La firma no corresponde a tu plan. No se cobró nada.",
  NONCE_MOVED: "Otro pago usó este turno. Vuelve a intentarlo.",
  BAD_PROOF: "No se pudo comprobar que esta llave es tuya.",
  BAD_PAYLOAD: "Ese código no es un pago de Pasaje válido.",
  BAD_SIGNATURE: "La firma del pago no es válida. No se cobró nada.",
  SLOT_USED: "Ese pago sin internet ya se cobró antes (no se cobra dos veces).",
  UNKNOWN_SLOT: "Ese turno sin internet no existe o ya se usó.",
};

export function messageFor(e: unknown, ctx: FailContext = "pago"): string {
  const fallback = FAIL_TEXT[ctx];
  if (e instanceof PasajeError) {
    if (e.kind === "offline") return "Sin conexión con el servidor de Pasaje. Revisa tu internet e intenta de nuevo.";
    if (e.kind === "rejected") return "Cancelaste la firma en tu billetera. No se cobró nada.";
    if (e.code === "USER_TEXT" && e.message) return e.message;
    // wallet: Coco's own Spanish copy is shown; a raw wallet error (or a copy that carries a code) is not
    if (e.kind === "wallet") return e.code !== "WALLET_ERROR" && e.message && !e.message.includes(e.code) ? e.message : "Tu billetera no pudo firmar. No se cobró nada.";
    // SPL Token error 1 = insufficient funds (the usual cause: not enough test USDC for the plan)
    if (e.code === "SIMULATION_FAILED" && /"Custom":1\}/.test(e.message)) return "No tienes USDC suficientes para este plan. Reclama tu kit de prueba (🎁) o recarga USDC y vuelve a intentar. No se cobró nada.";
    if (GENERIC.has(e.code)) return fallback;
    return BY_CODE[e.code] ?? fallback;
  }
  return fallback;
}

/** Classify a wallet signing error (user rejection vs other). */
export function walletError(err: unknown): PasajeError {
  const msg = err instanceof Error ? err.message : String(err);
  if (/reject|declin|cancel|denied/i.test(msg)) return new PasajeError("rejected", "USER_REJECTED", msg);
  return new PasajeError("wallet", "WALLET_ERROR", `Tu billetera no pudo firmar: ${msg}`);
}
