// OFFLINE coordinator (OFFLINE_FIRMA_PARCIAL.md): durable-nonce slots per rider + redeem of an offline-signed fare.
// The SAME redeem() serves (a) the SMS gateway command "PSJ <unidad> <k> <firma>" and (b) the signed QR the DRIVER's
// page scans and relays. Neither the driver nor the SMS provider can forge a fare: the rider's Ed25519 signature must
// verify against the message the server rebuilds from the LIVE nonce value; any other bytes are refused.
//
// Hardening (revisiones/agy-offline.md, triage in OFFLINE_SECURITY.md):
// - setup needs the rider's signed challenge (or the internal relayer token), is single-flight per owner and rate-limited;
// - GET slots is read-only (no state, no disk);
// - redeem: one in-flight redeem per (owner, k); idempotency key = (owner, k, rider signature); the record is written
//   (unique temp + fsync + rename) BEFORE relaying and marked done right after, before any other network call;
// - the state file fails CLOSED when it cannot be parsed.
import { existsSync, mkdirSync, readFileSync, openSync, writeSync, fsyncSync, closeSync, renameSync } from "node:fs";
import { randomUUID, timingSafeEqual } from "node:crypto";
import path from "node:path";
import { web3, KIND, farePassPda, configPda, unitPda, decodeAccount, PROGRAM_ID, normalizeUnitName, setSmsDelegateIx, revokeSmsDelegateIx } from "./program-contract.mjs";
import { buildOfflineFare, verifyOffline, decodeSignature, isPubkey, verifySetup, OFFLINE_MODES } from "./offline-builder.mjs";
import { ApiError, pasajesText } from "./intents.mjs";

export const K_SLOTS = 5;
// EXTERNAL wallet (Phantom/Solflare cannot sign without data): the owner authorises a device key as the pass's SMS
// delegate once online (set_sms_delegate, fee payer = relayer); offline, the delegate signs sms_pay_fare.
export const MAX_SMS_FARES_PER_DAY = 20; // lib.rs MAX_SMS_FARES_PER_DAY
const validCap = (n) => Number.isInteger(n) && n >= 1 && n <= MAX_SMS_FARES_PER_DAY;
const envCap = Number(process.env.PASAJE_OFFLINE_DELEGATE_CAP);
export const DELEGATE_DEFAULT_CAP = validCap(envCap) ? envCap : 4; // fares per day (PASAJE_OFFLINE_DELEGATE_CAP)
const DEFAULT_PK = web3.PublicKey.default.toBase58();
const DAY_S = 86_400;
export const SETUP_MAX_SKEW_S = 300;
const REDEEM_TTL_MS = 30 * 86_400_000; // a consumed nonce can never be charged again, so old receipts may be pruned
const NONCE_ACCOUNT_SIZE = 80;

/** Durable JSON write: unique temp file, fsync, rename, fsync the directory. */
export function writeJsonAtomic(file, data) {
  const dir = path.dirname(file);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  const fd = openSync(tmp, "wx", 0o600);
  try { writeSync(fd, JSON.stringify(data)); fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(tmp, file);
  try { const d = openSync(dir, "r"); try { fsyncSync(d); } finally { closeSync(d); } } catch { /* some filesystems refuse dir fsync */ }
}

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
function fileStore(file) {
  let data = { riders: {}, redeems: {} };
  if (file && existsSync(file)) {
    try { data = JSON.parse(readFileSync(file, "utf8")); } catch (e) {
      throw new Error(`offline state ${file} is corrupt (${e.message}): refusing to start; restore it or move it aside`);
    }
    if (!isObj(data) || !isObj(data.riders) || !isObj(data.redeems) || !Object.values(data.riders).every((r) => isObj(r) && Array.isArray(r.slots))) {
      throw new Error(`offline state ${file} is corrupt or invalid (expected {riders:{}, redeems:{}}): refusing to start`);
    }
  }
  const save = () => {
    const cut = Date.now() - REDEEM_TTL_MS;
    for (const [k, r] of Object.entries(data.redeems)) if (r?.state === "done" && Date.parse(r.at) < cut) delete data.redeems[k];
    if (file) writeJsonAtomic(file, data);
  };
  return { data, save };
}

/** Serialises async work per key (a per-(owner,k) mutex). */
function keyedLock() {
  const tails = new Map();
  return async (key, fn) => {
    const prev = tails.get(key) ?? Promise.resolve();
    let release;
    const mine = new Promise((r) => { release = r; });
    const tail = prev.then(() => mine);
    tails.set(key, tail);
    await prev;
    try { return await fn(); } finally {
      release();
      if (tails.get(key) === tail) tails.delete(key);
    }
  };
}

/** Initialised nonce account (state 1) -> {authority, value}; anything else -> null. */
function parseNonceData(data) {
  if (!data || data.length !== NONCE_ACCOUNT_SIZE) return null;
  const b = Buffer.from(data);
  if (b.readUInt32LE(4) !== 1) return null;
  try {
    const n = web3.NonceAccount.fromAccountData(b);
    return { authority: n.authorizedPubkey.toBase58(), value: n.nonce };
  } catch { return null; }
}

const tokenOk = (got, want) => {
  if (!want || typeof got !== "string") return false;
  const a = Buffer.from(got), b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
};

/**
 * reader: chain reader. relayerApi: { feePayer(), relay(txb64), nonceSetup(owner,k), nonceSlots(owner) }.
 * file: JSON store path (null = memory). adminToken: internal callers (RELAYER_ADMIN_TOKEN) may set up without a proof.
 */
export function createOffline({ reader, relayer, file = null, nowS = () => Math.floor(Date.now() / 1000),
  adminToken = process.env.RELAYER_ADMIN_TOKEN || "", maxSetupsPerMin = 30, now = Date.now,
  smsNumber = process.env.PASAJE_SMS_NUMBER || "", smsCostBs = process.env.PASAJE_SMS_COST_BS || "" } = {}) {
  const store = fileStore(file);
  const lock = keyedLock();
  const setupsInFlight = new Map();
  const setupTimes = [];

  function checkOwner(owner) {
    if (!isPubkey(owner)) throw new ApiError("BAD_OWNER", 400, "owner must be a Solana address (32-byte base58 key)");
  }
  async function context() {
    const cfgData = await reader.getAccountData(configPda().toBase58());
    if (!cfgData) throw new ApiError("NO_CONFIG", 503, "program config not found on chain");
    const cfg = decodeAccount("Config", cfgData);
    const fp = await relayer.feePayer();
    if (!fp) throw new ApiError("RELAYER_DISABLED", 503, "relayer did not report its fee payer");
    // where the phone sends `PSJ <unidad> <k> <firma>` (the messaging provider's number / short code) and what it costs
    const sms = smsNumber ? { sms_number: smsNumber, ...(smsCostBs ? { sms_cost_bs: smsCostBs } : {}) } : {};
    return { treasury: cfg.treasury, relayer: fp, program: PROGRAM_ID.toBase58(), cluster: cfg.cluster, ...sms };
  }
  const publicSlots = (slots) => slots.filter((s) => !s.used).map(({ k, address, value }) => ({ k, address, value }));
  /** The owner's kind-0 FarePass, read fresh (cache invalidated), or null. */
  async function readPass(owner) {
    const pk = farePassPda(owner, KIND.SOLANA).toBase58();
    reader.invalidate?.(pk);
    const data = await reader.getAccountData(pk);
    if (!data) return null;
    const p = decodeAccount("FarePass", data);
    return p.kind === KIND.SOLANA ? p : null;
  }
  /** The SMS delegate recorded ON-CHAIN (never a client-sent one) + its cap, or null when none is set. */
  const delegateOf = (p) => (p && p.sms_delegate !== DEFAULT_PK ? { delegate: p.sms_delegate, sms_max_per_day: p.sms_max_per_day } : null);
  const checkDelegateKey = (delegate) => {
    if (!isPubkey(delegate)) throw new ApiError("BAD_DELEGATE", 400, "delegate must be a Solana address (32-byte base58 key)");
  };

  /**
   * POST /offline/delegate/intent {owner, delegate, max_fares_per_day?} -> unsigned set_sms_delegate tx (fee payer = relayer)
   * the OWNER signs with its wallet and sends through POST /pay/submit (the relayer sponsors set_sms_delegate).
   * {owner, revoke: true} -> unsigned revoke_sms_delegate signed by the owner ("Quitar").
   */
  async function delegateIntent({ owner, delegate, max_fares_per_day: cap = DELEGATE_DEFAULT_CAP, revoke = false } = {}) {
    checkOwner(owner);
    const fp = await relayer.feePayer();
    if (!fp) throw new ApiError("RELAYER_DISABLED", 503, "relayer did not report its fee payer");
    let ix;
    if (revoke === true) {
      ix = revokeSmsDelegateIx({ signer: owner, pass: farePassPda(owner, KIND.SOLANA) });
    } else {
      checkDelegateKey(delegate);
      if (delegate === owner || delegate === fp) throw new ApiError("BAD_DELEGATE", 400, "el delegado debe ser una llave de este teléfono, no tu billetera ni el relayer");
      if (!validCap(cap)) throw new ApiError("BAD_CAP", 400, `max_fares_per_day must be an integer 1..${MAX_SMS_FARES_PER_DAY}`);
      ix = setSmsDelegateIx({ owner, delegate, maxFaresPerDay: cap });
    }
    if (!(await readPass(owner))) throw new ApiError("NO_PASS", 409, "compra un plan antes de activar los pagos sin internet");
    const payerKey = new web3.PublicKey(fp);
    const msg = new web3.TransactionMessage({ payerKey, recentBlockhash: await reader.latestBlockhash(), instructions: [ix] }).compileToV0Message();
    return {
      owner, ...(revoke === true ? { revoke: true } : { delegate, max_fares_per_day: cap }), fee_payer: fp,
      tx: Buffer.from(new web3.VersionedTransaction(msg).serialize()).toString("base64"),
      next: "sign with the owner wallet, then POST /pay/submit {tx}",
    };
  }

  /**
   * POST /offline/setup {owner, ts, proof, delegate?}: owner-signed challenge (or internal token) + a pass with fares.
   * With `delegate` (external wallet): the pass's on-chain SMS delegate must be exactly that key, else 409 (authorise first).
   */
  async function setup({ owner, ts, proof, k = K_SLOTS, delegate } = {}, { token } = {}) {
    checkOwner(owner);
    if (delegate !== undefined) checkDelegateKey(delegate);
    const internal = tokenOk(token, adminToken);
    if (!internal) {
      const fresh = Number.isSafeInteger(ts) && Math.abs(nowS() - ts) <= SETUP_MAX_SKEW_S;
      if (!fresh || typeof proof !== "string" || proof.length > 88 || !verifySetup(owner, ts, proof)) {
        throw new ApiError("UNAUTHORIZED", 401, "firma de activación inválida o vencida: firma de nuevo con tu llave");
      }
    }
    const flight = owner; // review #2: single flight per owner (any mode)
    if (setupsInFlight.has(flight)) return setupsInFlight.get(flight);
    const p = (async () => {
      const pass = await readPass(owner);
      if (!pass || pass.fares_remaining === 0n) throw new ApiError("NO_PASS", 409, "compra un plan antes de activar los pagos sin internet");
      if (!internal) {
        // review #2: only riders WITH a pass reach the shared bucket (it guards the relayer's nonce rent)
        const t = now();
        while (setupTimes.length && t - setupTimes[0] > 60_000) setupTimes.shift();
        if (setupTimes.length >= maxSetupsPerMin) throw new ApiError("RATE_LIMITED", 429, "demasiadas activaciones ahora; intenta en un minuto");
        setupTimes.push(t);
      }
      const onChain = delegateOf(pass);
      // checked BEFORE any nonce rent is spent: a kit whose delegate is not on-chain could never pay
      if (delegate !== undefined && onChain?.delegate !== delegate) {
        throw new ApiError("DELEGATE_NOT_SET", 409, "autoriza primero este teléfono con tu billetera (la autorización no está en la cadena)");
      }
      const want = Math.min(K_SLOTS, Math.max(1, Number.isInteger(k) ? k : K_SLOTS));
      const out = await relayer.nonceSetup(owner, want);
      const ctx = await context();
      // authenticated write: refresh stored slots (a changed value = a fresh, unused slot), each under its slot lock
      await Promise.all(out.slots.map((s) => lock(`${owner}|${s.k}`, async () => {
        const r = (store.data.riders[owner] ??= { slots: [] });
        const prev = r.slots.find((x) => x.k === s.k);
        if (prev && prev.address === s.address && prev.value === s.value) return;
        r.slots = [...r.slots.filter((x) => x.k !== s.k), { k: s.k, address: s.address, value: s.value, used: false }].sort((a, b) => a.k - b.k);
      })));
      store.save();
      const mode = delegate !== undefined ? { mode: "delegate", ...onChain } : { mode: "owner" };
      return { owner, created: out.created, ...ctx, ...mode, slots: publicSlots(store.data.riders[owner]?.slots ?? []) };
    })();
    setupsInFlight.set(flight, p);
    try { return await p; } finally { setupsInFlight.delete(flight); }
  }

  /** GET /offline/slots/:owner: current nonce values + the on-chain SMS delegate, if any (read-only: never writes state or disk). */
  async function slots(owner) {
    checkOwner(owner);
    const fresh = await relayer.nonceSlots(owner);
    const d = delegateOf(await readPass(owner).catch(() => null));
    return { owner, ...(await context()), ...(d ?? {}), slots: publicSlots(fresh) };
  }
  async function slotsLeft(owner) {
    return (store.data.riders[owner]?.slots ?? []).filter((s) => !s.used).length;
  }

  const doneResult = (rec) => (rec?.state === "done" ? { ...rec.result, duplicate: true } : null);

  /**
   * redeem({owner, unit, k, signature, channel}) — idempotent on (owner, k, signature): a duplicate SMS / QR returns the
   * first result and never charges twice. Steps (under the (owner,k) lock): live nonce value -> rebuild the IDENTICAL
   * message -> verify the rider's signature -> persist "pending" -> relayer co-signs, simulates, submits -> persist "done".
   */
  async function redeem({ owner, unit, k, signature, channel = "api", mode = "owner" } = {}) {
    checkOwner(owner);
    // mode comes from the SMS / QR ("D<k>" = delegate). A client-sent `delegate` is ignored on purpose: the signer of a
    // delegate fare is read from the FarePass on-chain right before co-signing.
    if (!OFFLINE_MODES.includes(mode)) throw new ApiError("BAD_MODE", 400, `mode must be ${OFFLINE_MODES.join(" or ")}`);
    let unitName;
    try { unitName = normalizeUnitName(unit); } catch (e) { throw new ApiError("BAD_UNIT_NAME", 400, e.message); }
    if (!Number.isInteger(k) || k < 0 || k >= K_SLOTS) throw new ApiError("BAD_SLOT", 400, `k must be 0..${K_SLOTS - 1}`);
    const sigBytes = decodeSignature(signature); // length bounded BEFORE decoding
    if (!sigBytes) throw new ApiError("BAD_SIGNATURE", 400, "signature must be 64 bytes base58");
    const key = `${owner}|${unitName}|${mode}|${k}|${signature}`; // review #1: unit + mode bound
    const fast = doneResult(store.data.redeems[key]);
    if (fast) return fast;
    return lock(`${owner}|${k}`, () => redeemLocked({ owner, unitName, k, signature, sigBytes, channel, key, mode }));
  }

  async function redeemLocked({ owner, unitName, k, signature, sigBytes, channel, key, mode }) {
    const dup = doneResult(store.data.redeems[key]);
    if (dup) return dup;
    const slot = store.data.riders[owner]?.slots.find((s) => s.k === k);
    if (!slot) throw new ApiError("NO_SLOT", 404, "ese pago sin internet no está activado; conéctate una vez para activarlo");
    const unitData = await reader.getAccountData(unitPda(unitName).toBase58());
    if (!unitData) throw new ApiError("UNIT_NOT_FOUND", 404, `no existe la unidad "${unitName}"`);
    const u = decodeAccount("Unit", unitData);
    if (!u.active) throw new ApiError("UNIT_INACTIVE", 409, `la unidad "${unitName}" no está activa`);
    const ctx = await context();
    // the LIVE nonce value, read fresh right before co-signing (same rule as the relayer's NONCE_USED)
    reader.invalidate?.(slot.address);
    const live = parseNonceData(await reader.getAccountData(slot.address));
    if (!live || live.authority !== ctx.relayer) throw new ApiError("NO_SLOT", 409, "ese pago sin internet ya no es válido; conéctate para renovarlo");
    // who must have signed: the owner (device key) or the pass's SMS delegate AS RECORDED ON-CHAIN right now
    let signer = owner;
    let pass = null;
    if (mode === "delegate") {
      pass = await readPass(owner);
      if (!pass) throw new ApiError("NO_PASS", 409, "no tienes plan de pasajes todavía");
      const d = delegateOf(pass);
      if (!d) throw new ApiError("NO_DELEGATE", 409, "este teléfono ya no está autorizado para pagar sin internet; autorízalo de nuevo con tu billetera");
      signer = d.delegate;
    }
    const build = (value) => buildOfflineFare({
      programId: ctx.program, relayer: ctx.relayer, rider: owner, nonceAccount: slot.address, nonceValue: value,
      unitName, driverToken: u.driver_token, treasury: ctx.treasury, mode, ...(mode === "delegate" ? { delegate: signer } : {}),
    });
    const { message, bytes } = build(live.value);
    if (!verifyOffline(bytes, signature, signer)) {
      const forOld = slot.value !== live.value && verifyOffline(build(slot.value).bytes, signature, signer);
      if (forOld || slot.used) throw new ApiError("SLOT_USED", 409, "ese pago sin internet ya se usó; conéctate para renovarlo");
      throw new ApiError("BAD_SIGNATURE", 401, "la firma no corresponde a este pago (otro mensaje u otra persona)");
    }
    if (pass) {
      // the program's per-day cap (lib.rs sms_pay_fare): refuse before relaying instead of failing in simulation
      const today = BigInt(Math.floor(nowS() / DAY_S));
      const usedToday = today > pass.sms_day_index ? 0 : pass.sms_used_today;
      if (usedToday + 1 > pass.sms_max_per_day) {
        throw new ApiError("SMS_CAP", 409, `llegaste al límite de ${pass.sms_max_per_day} pasajes por día sin internet; mañana se renueva`);
      }
    }
    if (slot.value !== live.value) { slot.value = live.value; slot.used = false; } // valid signature on the refreshed value
    const at = new Date().toISOString();
    store.data.redeems[key] = { state: "pending", at, value: live.value };
    store.save(); // durable BEFORE the fare can land
    const tx = new web3.VersionedTransaction(message);
    tx.signatures[1] = sigBytes; // [relayer (empty; the relayer adds it), rider | delegate]
    const t0 = Date.now();
    let out;
    try {
      out = await relayer.relay(Buffer.from(tx.serialize()).toString("base64"));
    } catch (e) {
      if (e.status >= 400 && e.status < 500) { // refused by the relayer before broadcasting: nothing landed
        delete store.data.redeems[key];
        store.save();
        if (e.code === "NONCE_USED") throw new ApiError("SLOT_USED", 409, "ese pago sin internet ya se usó; conéctate para renovarlo");
        throw e;
      }
      store.data.redeems[key] = { state: "unknown", at, value: live.value, error: String(e.code ?? e.name ?? "ERROR") };
      store.save();
      throw new ApiError("RELAY_UNCERTAIN", 502, "no sabemos si el pago llegó; reintenta: el mismo pago nunca se cobra dos veces");
    }
    slot.used = true;
    const rec = { ok: true, owner, unit: unitName, k, mode, channel, signature: out.signature, explorer: out.explorer, relay_ms: Date.now() - t0,
      fares_left: null, mensaje: null, offline_slots: await slotsLeft(owner), at };
    store.data.redeems[key] = { state: "done", at, result: rec };
    store.save(); // receipt durable before any further network call
    try {
      reader.invalidate?.(farePassPda(owner, KIND.SOLANA).toBase58());
      const passData = await reader.getAccountData(farePassPda(owner, KIND.SOLANA).toBase58());
      const left = passData ? decodeAccount("FarePass", passData).fares_remaining : null;
      if (left !== null) {
        rec.fares_left = left.toString();
        rec.mensaje = pasajesText(left);
        store.save();
      }
    } catch { /* the fare landed; the balance is informative only */ }
    return { ...rec, duplicate: false };
  }

  return { setup, slots, slotsLeft, redeem, delegateIntent };
}
