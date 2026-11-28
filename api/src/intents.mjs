// Fare balance + buy/pay intents. Everything the chain decides (price, remaining fares, unit active, nonce, driver payout,
// treasury) is READ from the chain here; the client only says WHICH unit, WHO, HOW MANY fares / WHICH plan.
// Client amounts are refused outright. Every tx is built with fee payer = the relayer (riders hold 0 SOL).
import { randomBytes } from "node:crypto";
import {
  web3, KIND, MAX_FARES_PER_PAYMENT, FAREPASS_SPACE, normalizeUnitName, unitPda, farePassPda, configPda, rateFeedPda, ataOf,
  decodeAccount, accountDiscriminator, PROGRAM_ID, ownerToBytes32, kindOf, payFareIx, payFareEvmIx, buyPackIx, secp256k1VerifyIx, evmFareMessage, ContractError,
} from "./program-contract.mjs";
import { parseSignature65, recoverPersonalSigner } from "./evm.mjs";
import { formatUsdc, quotePack, PricingError } from "./pricing.mjs";

export class ApiError extends Error {
  constructor(code, status, message, extra = {}) { super(message); this.code = code; this.status = status; Object.assign(this, extra); }
}

export const EVM_INTENT_TTL_S = 120;
const CLIENT_MONEY_FIELDS = ["amount", "price", "price_per_fare", "total", "usdc", "lamports"];
/** Launch plan (PROMPT_MAESTRO PRICING DECISION): 5 USDC = 25 fares. PASAJE_PLANS env (JSON array) overrides. */
export const DEFAULT_PLANS = Object.freeze([{ id: "lanzamiento", price_usdc: "5.00", fares: 25 }]);
export function loadPlans(env = process.env.PASAJE_PLANS) {
  if (!env) return DEFAULT_PLANS;
  try {
    const p = JSON.parse(env);
    if (Array.isArray(p) && p.length && p.every((x) => typeof x.id === "string" && Number.isInteger(x.fares) && x.fares > 0)) return p;
  } catch { /* fall through */ }
  return DEFAULT_PLANS;
}

export const pasajesText = (n) => `te quedan ${n} ${BigInt(n) === 1n ? "pasaje" : "pasajes"}`;
export const PK_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/**
 * reader: chain reader (chain.mjs). relayer: relayer-client. offline (optional): { slotsLeft(owner) -> number }.
 */
export function createIntentService({ reader, relayer, nowS = () => Math.floor(Date.now() / 1000), maxOpenIntents = 10_000,
  plans = loadPlans(), streetFareBs = process.env.STREET_FARE_BS || "230", offline = null }) {
  const evmIntents = new Map(); // intent_id -> stored params (the ONLY source for /pay/evm)
  const payRefs = new Map(); // reference -> { unit, owner, fares, created, signature? }

  async function account(name, pk) {
    const data = await reader.getAccountData(new web3.PublicKey(pk).toBase58());
    return data ? decodeAccount(name, data) : null;
  }
  async function configOrThrow() {
    const cfg = await account("Config", configPda());
    if (!cfg) throw new ApiError("NO_CONFIG", 503, "program config not found on chain (program not initialised)");
    return cfg;
  }

  async function unitInfo(name) {
    let normalized;
    try { normalized = normalizeUnitName(name); } catch (e) { throw new ApiError("BAD_UNIT_NAME", 400, e.message); }
    const pda = unitPda(normalized);
    const u = await account("Unit", pda);
    if (!u) throw new ApiError("UNIT_NOT_FOUND", 404, `no existe la unidad "${normalized}"`);
    return { unit: pda.toBase58(), normalized_name: normalized, name: u.name, route: u.route, driver: u.driver,
      driver_token: u.driver_token, active: u.active, fares_collected: u.fares_collected.toString() };
  }

  /** GET /units: every registered unit (the "Elegir unidad" list; the phone also caches it for offline fares). */
  let unitsMemo = null;
  async function listUnits() {
    if (!reader.programAccounts) throw new ApiError("NOT_SUPPORTED", 501, "this chain reader cannot list units");
    if (unitsMemo && Date.now() - unitsMemo.at < 3000) return unitsMemo.body;
    const rows = await reader.programAccounts(PROGRAM_ID.toBase58(), accountDiscriminator("Unit"));
    const units = [];
    for (const { pubkey, data } of rows) {
      let u;
      try { u = decodeAccount("Unit", data); } catch { continue; }
      let normalized;
      try { normalized = normalizeUnitName(u.name); } catch { continue; }
      units.push({ unit: pubkey, name: u.name, normalized_name: normalized, route: u.route, active: u.active, driver_token: u.driver_token,
        fares_collected: u.fares_collected.toString() });
    }
    units.sort((a, b) => a.name.localeCompare(b.name, "es", { numeric: true }));
    const body = { units };
    unitsMemo = { at: Date.now(), body };
    return body;
  }

  async function passInfo(owner, kind = kindOf(owner)) {
    let pda;
    try { pda = farePassPda(owner, kind); } catch (e) { throw new ApiError(e.code || "BAD_OWNER", 400, e.message); }
    const p = await account("FarePass", pda);
    const slots = offline && kind === KIND.SOLANA ? await offline.slotsLeft(owner).catch(() => 0) : undefined;
    const extra = slots === undefined ? {} : { offline_slots: slots };
    if (!p) return { owner, kind, pass: pda.toBase58(), exists: false, fares: "0", mensaje: pasajesText(0), price_per_fare: null, rides_total: "0", ...extra };
    return {
      owner, kind, pass: pda.toBase58(), exists: true, fares: p.fares_remaining.toString(), mensaje: pasajesText(p.fares_remaining),
      price_per_fare: p.price_per_fare.toString(), price_per_fare_usdc: formatUsdc(p.price_per_fare), rides_total: p.rides_total.toString(),
      nonce: p.nonce.toString(), ...extra,
    };
  }

  async function quote(fares) {
    const cfg = await configOrThrow();
    const rate = await account("RateFeed", rateFeedPda());
    if (!rate) throw new ApiError("NO_CONFIG", 503, "rate feed not found on chain");
    try { return { ...quotePack({ config: cfg, rate, fares, nowS: reader.nowS() }), mint: cfg.mint, rate_bs_per_usd: (Number(rate.bs_per_usd_e4) / 1e4).toFixed(2) }; }
    catch (e) { if (e instanceof PricingError) throw new ApiError(e.code, 503, e.message); throw e; }
  }

  async function plansInfo() {
    const out = [];
    for (const p of plans) {
      const q = await quote(p.fares);
      const onchain = Number(BigInt(q.total_units)) / 10 ** 6;
      out.push({ ...p, onchain_usdc: q.usdc, matches_plan: !p.price_usdc || onchain === Number(p.price_usdc),
        price_per_fare_usdc: formatUsdc(BigInt(q.price_per_fare)), street_fare_bs: streetFareBs, rate_bs_per_usd: q.rate_bs_per_usd });
    }
    return { plans: out };
  }

  async function feePayerOrThrow() {
    const st = relayer.status();
    if (!st.enabled) throw new ApiError("RELAYER_DISABLED", 503, st.reason);
    const fp = await relayer.feePayer();
    if (!fp) throw new ApiError("RELAYER_DISABLED", 503, "relayer did not report its fee payer");
    return new web3.PublicKey(fp);
  }

  const rejectMoney = (body) => {
    if (!body || typeof body !== "object") throw new ApiError("BAD_BODY", 400, "body must be a JSON object");
    for (const f of CLIENT_MONEY_FIELDS) if (f in body) throw new ApiError("CLIENT_AMOUNT_REJECTED", 400, `"${f}" is computed by the server from the chain; do not send it`);
  };

  /** POST /buy/intent {owner, plan?: id, fares?}: buy_pack at the ON-CHAIN price; rider signs; relayer pays fee (+ the pass rent once). */
  async function buyIntent(body) {
    rejectMoney(body);
    const { owner } = body;
    if (typeof owner !== "string" || !PK_RE.test(owner)) throw new ApiError("BAD_OWNER", 400, "owner must be a Solana address (Coco buys through the coco-usdc rail)");
    let fares = body.fares;
    let plan = null;
    if (body.plan !== undefined || fares === undefined) {
      plan = plans.find((p) => p.id === (body.plan ?? plans[0].id));
      if (!plan) throw new ApiError("BAD_PLAN", 400, `unknown plan ${body.plan}`);
      fares = plan.fares;
    }
    if (!Number.isInteger(fares) || fares < 1 || fares > 1000) throw new ApiError("BAD_FARES", 400, "fares must be an integer 1..1000");
    const q = await quote(fares);
    const payerKey = await feePayerOrThrow();
    const ownerPk = new web3.PublicKey(owner);
    const pass = farePassPda(owner, KIND.SOLANA);
    const payerToken = ataOf(owner, q.mint);
    if (!(await reader.getAccountData(payerToken.toBase58()))) throw new ApiError("NO_TOKEN_ACCOUNT", 409, "no tienes cuenta de USDC todavía");
    const ixs = [];
    let rentSponsored = 0;
    if (!(await reader.getAccountData(pass.toBase58())) && (await reader.getLamports(owner)) === 0) {
      rentSponsored = await reader.rentExempt(FAREPASS_SPACE);
      ixs.push(web3.SystemProgram.transfer({ fromPubkey: payerKey, toPubkey: ownerPk, lamports: rentSponsored }));
    }
    ixs.push(buyPackIx({ payer: owner, payerToken, kind: KIND.SOLANA, owner, fares }));
    const msg = new web3.TransactionMessage({ payerKey, recentBlockhash: await reader.latestBlockhash(), instructions: ixs }).compileToV0Message();
    return { owner, pass: pass.toBase58(), fares, plan: plan?.id ?? null, quote: q, fee_payer: payerKey.toBase58(), rent_sponsored_lamports: rentSponsored,
      tx: Buffer.from(new web3.VersionedTransaction(msg).serialize()).toString("base64"), next: "sign with the owner key, then POST /pay/submit {tx}" };
  }

  /** Shared validation for both pay paths; returns everything needed to build the tx. */
  async function validate(body) {
    rejectMoney(body);
    const { unit, owner } = body;
    const kind = body.kind ?? kindOf(owner);
    const fares = body.fares ?? 1;
    if (kind !== KIND.SOLANA && kind !== KIND.EVM) throw new ApiError("BAD_KIND", 400, "kind must be 0 (Solana) or 1 (EVM/Coco)");
    if (!Number.isInteger(fares) || fares < 1 || fares > MAX_FARES_PER_PAYMENT) throw new ApiError("BAD_FARES", 400, `fares must be an integer 1..${MAX_FARES_PER_PAYMENT}`);
    try { ownerToBytes32(owner, kind); } catch (e) { throw new ApiError(e.code, 400, e.message); }
    const u = await unitInfo(unit);
    if (!u.active) throw new ApiError("UNIT_INACTIVE", 409, `la unidad "${u.normalized_name}" no está activa`);
    const cfg = await configOrThrow();
    const passPda = farePassPda(owner, kind);
    const p = await account("FarePass", passPda);
    if (!p) throw new ApiError("NO_PASS", 409, "no tienes plan de pasajes todavía", { fares_left: "0" });
    if (p.kind !== kind) throw new ApiError("KIND_MISMATCH", 409, "the pass kind does not match the owner kind");
    if (BigInt(fares) > p.fares_remaining) throw new ApiError("NOT_ENOUGH_FARES", 409, pasajesText(p.fares_remaining), { fares_left: p.fares_remaining.toString() });
    const amount = p.fares_remaining === BigInt(fares) ? p.backing : (p.backing * BigInt(fares)) / p.fares_remaining;
    return { unit: u, kind, fares, owner, passPda, pass: p, cfg, amount };
  }

  const summary = (v) => ({
    unit: v.unit.unit, unit_name: v.unit.name, route: v.unit.route, driver: v.unit.driver, pass: v.passPda.toBase58(), fares: v.fares,
    amount_units: v.amount.toString(), amount_usdc: formatUsdc(v.amount), fares_after: (v.pass.fares_remaining - BigInt(v.fares)).toString(),
  });
  /** Solana Pay reference: a fresh random pubkey added read-only to the pay instruction; GET /pay/status/:reference finds the tx. */
  const newReference = () => web3.Keypair.generate().publicKey;
  const withReference = (ix, reference) => { ix.keys.push({ pubkey: reference, isSigner: false, isWritable: false }); return ix; };
  function rememberRef(reference, rec) {
    if (payRefs.size > 50_000) payRefs.delete(payRefs.keys().next().value);
    payRefs.set(reference.toBase58(), { ...rec, created: nowS() });
  }

  async function payIntent(body) {
    const v = await validate(body);
    const reference = newReference();
    rememberRef(reference, { unit: v.unit.normalized_name, owner: v.owner, fares: v.fares, kind: v.kind });
    if (v.kind === KIND.SOLANA) {
      const payerKey = await feePayerOrThrow();
      const ref = randomBytes(16);
      const ix = withReference(payFareIx({ owner: v.owner, unitName: v.unit.normalized_name, driverToken: v.unit.driver_token, treasury: v.cfg.treasury, fares: v.fares, ref }), reference);
      const msg = new web3.TransactionMessage({ payerKey, recentBlockhash: await reader.latestBlockhash(), instructions: [ix] }).compileToV0Message();
      const tx = new web3.VersionedTransaction(msg);
      return { kind: KIND.SOLANA, ...summary(v), ref: ref.toString("hex"), reference: reference.toBase58(), fee_payer: payerKey.toBase58(),
        tx: Buffer.from(tx.serialize()).toString("base64"), next: "sign with the owner key, then POST /pay/submit {tx}" };
    }
    // EVM / Coco: the wallet personal_signs this exact message; /pay/evm rebuilds everything from the stored intent.
    if (evmIntents.size >= maxOpenIntents) sweep();
    if (evmIntents.size >= maxOpenIntents) throw new ApiError("BUSY", 503, "too many open intents, try again");
    const expiry = nowS() + EVM_INTENT_TTL_S;
    const nonce = v.pass.nonce.toString();
    const message = evmFareMessage({ cluster: v.cfg.cluster, pass: v.passPda, unit: v.unit.unit, fares: v.fares, nonce, expiry });
    const intent_id = randomBytes(16).toString("hex");
    evmIntents.set(intent_id, { ...v, owner: v.owner.toLowerCase(), nonce, expiry, message, reference });
    return { kind: KIND.EVM, ...summary(v), intent_id, reference: reference.toBase58(), message, nonce, expiry, cluster: v.cfg.cluster,
      next: "personal_sign(message) in Coco, then POST /pay/evm {intent_id, signature}" };
  }

  function sweep() { const t = nowS(); for (const [k, x] of evmIntents) if (x.expiry < t) evmIntents.delete(k); }

  async function payEvm(body, clientIp = null) {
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
      // secp256k1 check at index 0, pay_fare_evm at index 1 (the program and the relayer require adjacency)
      ixs = [
        secp256k1VerifyIx({ evmOwner: it.owner, message: it.message, signature65: sig, ixIndex: 0 }),
        withReference(payFareEvmIx({ submitter: payerKey, evmOwner: it.owner, unitName: it.unit.normalized_name, driverToken: fresh.unit.driver_token,
          treasury: fresh.cfg.treasury, fares: it.fares, nonce: it.nonce, expiry: it.expiry }), it.reference),
      ];
    } catch (e) { if (e instanceof ContractError) throw new ApiError(e.code, 400, e.message); throw e; }
    const msg = new web3.TransactionMessage({ payerKey, recentBlockhash: await reader.latestBlockhash(), instructions: ixs }).compileToV0Message();
    const txb64 = Buffer.from(new web3.VersionedTransaction(msg).serialize()).toString("base64");
    const out = await relayer.relay(txb64, clientIp);
    const rec = payRefs.get(it.reference.toBase58());
    if (rec) rec.signature = out.signature;
    reader.invalidate?.(fresh.passPda.toBase58());
    return { ok: true, ...summary(fresh), reference: it.reference.toBase58(), mensaje: pasajesText(fresh.pass.fares_remaining - BigInt(it.fares)), relayer: out };
  }

  async function submitSolana(body, clientIp = null) {
    if (typeof body?.tx !== "string") throw new ApiError("BAD_BODY", 400, "tx (base64) required");
    const out = await relayer.relay(body.tx, clientIp); // the relayer re-validates the whole tx (allowlist, signer, limits)
    // record the signature under any reference we issued that appears in the tx (read-only keys)
    try {
      const tx = web3.VersionedTransaction.deserialize(Buffer.from(body.tx, "base64"));
      for (const k of tx.message.staticAccountKeys) {
        const rec = payRefs.get(k.toBase58());
        if (rec) rec.signature = out.signature;
      }
      const owner = tx.message.staticAccountKeys[1];
      if (owner) reader.invalidate?.(farePassPda(owner.toBase58(), KIND.SOLANA).toBase58());
    } catch { /* the relayer accepted it; bookkeeping only */ }
    return out;
  }

  /** GET /pay/status/:reference -> found + signature (the chain first: getSignaturesForAddress; then the local record). */
  async function payStatus(reference) {
    if (typeof reference !== "string" || !PK_RE.test(reference)) throw new ApiError("BAD_REFERENCE", 400, "reference must be a base58 public key");
    const rec = payRefs.get(reference) ?? null;
    let onchain = null;
    if (reader.signaturesFor) {
      const sigs = await reader.signaturesFor(reference).catch(() => []);
      if (sigs.length) onchain = { signature: sigs[0].signature, confirmation: sigs[0].confirmationStatus ?? null, err: sigs[0].err ?? null };
    }
    const signature = onchain?.signature ?? rec?.signature ?? null;
    return { reference, found: !!signature, paid: !!onchain && !onchain.err, signature, onchain, intent: rec && { unit: rec.unit, fares: rec.fares, created: rec.created } };
  }

  return { unitInfo, listUnits, passInfo, quote, plansInfo, buyIntent, payIntent, payEvm, submitSolana, payStatus, _evmIntents: evmIntents, _payRefs: payRefs };
}
