// Fare balance + pay intents. Everything the chain decides (price, remaining fares, unit active, nonce) is READ from the
// chain here; the client only says WHICH unit, WHO, HOW MANY fares. Client amounts are refused outright.
import { randomBytes } from "node:crypto";
import {
  web3, KIND, MAX_FARES_PER_PAYMENT, normalizeUnitName, unitPda, farePassPda, configPda, decodeAccount, ownerToBytes32,
  kindOf, payFareIx, payFareEvmIx, secp256k1VerifyIx, evmFareMessage, ContractError,
} from "./program-contract.mjs";
import { parseSignature65, recoverPersonalSigner } from "./evm.mjs";
import { formatUsdc } from "./pricing.mjs";

export class ApiError extends Error {
  constructor(code, status, message, extra = {}) { super(message); this.code = code; this.status = status; Object.assign(this, extra); }
}

export const EVM_INTENT_TTL_S = 120;
const CLIENT_MONEY_FIELDS = ["amount", "price", "price_per_fare", "total", "usdc", "lamports"];

const pasajesText = (n) => `te quedan ${n} ${n === 1n || n === 1 ? "pasaje" : "pasajes"}`;

export function createIntentService({ reader, relayer, nowS = () => Math.floor(Date.now() / 1000), maxOpenIntents = 10_000 }) {
  const evmIntents = new Map(); // intent_id -> stored params (the ONLY source for /pay/evm)

  async function account(name, pk) {
    const data = await reader.getAccountData(pk.toBase58());
    return data ? decodeAccount(name, data) : null;
  }

  async function unitInfo(name) {
    let normalized;
    try { normalized = normalizeUnitName(name); } catch (e) { throw new ApiError("BAD_UNIT_NAME", 400, e.message); }
    const pda = unitPda(normalized);
    const u = await account("Unit", pda);
    if (!u) throw new ApiError("UNIT_NOT_FOUND", 404, `no existe la unidad "${normalized}"`);
    return { unit: pda.toBase58(), normalized_name: normalized, name: u.name, route: u.route, driver: u.driver, active: u.active, rides_total: u.rides_total.toString() };
  }

  async function passInfo(owner, kind = kindOf(owner)) {
    let pda;
    try { pda = farePassPda(owner, kind); } catch (e) { throw new ApiError(e.code || "BAD_OWNER", 400, e.message); }
    const p = await account("FarePass", pda);
    if (!p) return { owner, kind, pass: pda.toBase58(), exists: false, fares: "0", mensaje: pasajesText(0), price_per_fare: null, rides_total: "0" };
    return {
      owner, kind, pass: pda.toBase58(), exists: true, fares: p.fares.toString(), mensaje: pasajesText(p.fares),
      price_per_fare: p.price_per_fare.toString(), price_per_fare_usdc: formatUsdc(p.price_per_fare), rides_total: p.rides_total.toString(), nonce: p.nonce.toString(),
    };
  }

  /** Shared validation for both rails; returns everything needed to build the tx. */
  async function validate(body) {
    if (!body || typeof body !== "object") throw new ApiError("BAD_BODY", 400, "body must be a JSON object");
    for (const f of CLIENT_MONEY_FIELDS) if (f in body) throw new ApiError("CLIENT_AMOUNT_REJECTED", 400, `"${f}" is computed by the server from the chain; do not send it`);
    const { unit, owner } = body;
    const kind = body.kind ?? kindOf(owner);
    const fares = body.fares ?? 1;
    if (kind !== KIND.SOLANA && kind !== KIND.EVM) throw new ApiError("BAD_KIND", 400, "kind must be 0 (Solana) or 1 (EVM/Coco)");
    if (!Number.isInteger(fares) || fares < 1 || fares > MAX_FARES_PER_PAYMENT) throw new ApiError("BAD_FARES", 400, `fares must be an integer 1..${MAX_FARES_PER_PAYMENT}`);
    try { ownerToBytes32(owner, kind); } catch (e) { throw new ApiError(e.code, 400, e.message); }
    const u = await unitInfo(unit);
    if (!u.active) throw new ApiError("UNIT_INACTIVE", 409, `la unidad "${u.normalized_name}" no está activa`);
    const cfg = await account("Config", configPda());
    if (!cfg) throw new ApiError("NO_CONFIG", 503, "program config not found on chain (program not initialised)");
    if (cfg.paused) throw new ApiError("PAUSED", 503, "pagos en pausa");
    const passPda = farePassPda(owner, kind);
    const p = await account("FarePass", passPda);
    if (!p) throw new ApiError("NO_PASS", 409, "no tienes plan de pasajes todavía", { fares_left: "0" });
    if (p.kind !== kind) throw new ApiError("KIND_MISMATCH", 409, "the pass kind does not match the owner kind");
    if (BigInt(fares) > p.fares) throw new ApiError("NOT_ENOUGH_FARES", 409, pasajesText(p.fares), { fares_left: p.fares.toString() });
    const amount = p.price_per_fare * BigInt(fares);
    return { unit: u, kind, fares, owner, passPda, pass: p, mint: cfg.mint, amount };
  }

  async function feePayerOrThrow() {
    const st = relayer.status();
    if (!st.enabled) throw new ApiError("RELAYER_DISABLED", 503, st.reason);
    const fp = await relayer.feePayer();
    if (!fp) throw new ApiError("RELAYER_DISABLED", 503, "relayer did not report its fee payer");
    return new web3.PublicKey(fp);
  }

  const summary = (v) => ({
    unit: v.unit.unit, unit_name: v.unit.name, driver: v.unit.driver, pass: v.passPda.toBase58(), fares: v.fares,
    amount_units: v.amount.toString(), amount_usdc: formatUsdc(v.amount), fares_after: (v.pass.fares - BigInt(v.fares)).toString(),
  });

  async function payIntent(body) {
    const v = await validate(body);
    if (v.kind === KIND.SOLANA) {
      const payerKey = await feePayerOrThrow();
      const ref = randomBytes(16);
      const msg = new web3.TransactionMessage({
        payerKey, recentBlockhash: await reader.latestBlockhash(),
        instructions: [payFareIx({ owner: v.owner, unitName: v.unit.normalized_name, driver: v.unit.driver, mint: v.mint, fares: v.fares, ref })],
      }).compileToV0Message();
      const tx = new web3.VersionedTransaction(msg);
      return { kind: KIND.SOLANA, ...summary(v), ref: ref.toString("hex"), fee_payer: payerKey.toBase58(),
        tx: Buffer.from(tx.serialize()).toString("base64"), next: "sign with the owner key, then POST /pay/submit {tx}" };
    }
    // EVM / Coco: the wallet personal_signs this exact message; /pay/evm rebuilds everything from the stored intent.
    if (evmIntents.size >= maxOpenIntents) sweep();
    if (evmIntents.size >= maxOpenIntents) throw new ApiError("BUSY", 503, "too many open intents, try again");
    const expiry = nowS() + EVM_INTENT_TTL_S;
    const nonce = v.pass.nonce.toString();
    const message = evmFareMessage({ pass: v.passPda, unit: v.unit.unit, fares: v.fares, nonce, expiry });
    const intent_id = randomBytes(16).toString("hex");
    evmIntents.set(intent_id, { ...v, owner: v.owner.toLowerCase(), nonce, expiry, message });
    return { kind: KIND.EVM, ...summary(v), intent_id, message, nonce, expiry, next: "personal_sign(message) in Coco, then POST /pay/evm {intent_id, signature}" };
  }

  function sweep() { const t = nowS(); for (const [k, x] of evmIntents) if (x.expiry < t) evmIntents.delete(k); }

  async function payEvm(body) {
    const { intent_id, signature } = body ?? {};
    const it = typeof intent_id === "string" ? evmIntents.get(intent_id) : null;
    if (!it) throw new ApiError("INTENT_NOT_FOUND", 404, "intent not found or already used");
    if (it.expiry < nowS()) { evmIntents.delete(intent_id); throw new ApiError("INTENT_EXPIRED", 410, "la firma venció; pide una nueva"); }
    const sig = parseSignature65(signature);
    if (!sig) throw new ApiError("BAD_SIGNATURE", 400, "signature must be 65 bytes hex (r||s||v)");
    const signer = recoverPersonalSigner(it.message, sig);
    if (!signer || signer !== it.owner) throw new ApiError("WRONG_SIGNER", 401, "the signature is not from the pass owner");
    // Re-read the pass: the nonce or the balance may have moved since the intent (another payment).
    const fresh = await validate({ unit: it.unit.normalized_name, owner: it.owner, kind: KIND.EVM, fares: it.fares });
    if (fresh.pass.nonce.toString() !== it.nonce) { evmIntents.delete(intent_id); throw new ApiError("NONCE_MOVED", 409, "otro pago usó este turno; pide una nueva firma"); }
    const payerKey = await feePayerOrThrow();
    evmIntents.delete(intent_id); // single use, before any network call
    let ixs;
    try {
      ixs = [
        secp256k1VerifyIx({ evmOwner: it.owner, message: it.message, signature65: sig }),
        payFareEvmIx({ evmOwner: it.owner, unitName: it.unit.normalized_name, driver: it.unit.driver, mint: fresh.mint, fares: it.fares, nonce: it.nonce, expiry: it.expiry }),
      ];
    } catch (e) { if (e instanceof ContractError) throw new ApiError(e.code, 400, e.message); throw e; }
    const msg = new web3.TransactionMessage({ payerKey, recentBlockhash: await reader.latestBlockhash(), instructions: ixs }).compileToV0Message();
    const txb64 = Buffer.from(new web3.VersionedTransaction(msg).serialize()).toString("base64");
    const out = await relayer.relay(txb64);
    return { ok: true, ...summary(fresh), relayer: out };
  }

  async function submitSolana(body) {
    if (typeof body?.tx !== "string") throw new ApiError("BAD_BODY", 400, "tx (base64) required");
    return relayer.relay(body.tx); // the relayer re-validates the whole tx (allowlist, signer, limits)
  }

  return { unitInfo, passInfo, payIntent, payEvm, submitSolana, _evmIntents: evmIntents };
}
