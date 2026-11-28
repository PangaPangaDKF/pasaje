// OFFLINE coordinator (OFFLINE_FIRMA_PARCIAL.md): durable-nonce slots per rider + redeem of an offline-signed fare.
// The SAME redeem() serves (a) the SMS gateway command "PSJ <unidad> <k> <firma>" and (b) the signed QR the DRIVER's
// page scans and relays. Neither the driver nor the SMS provider can forge a fare: the rider's Ed25519 signature must
// verify against the message the server rebuilds from ITS stored nonce value; any other bytes are refused.
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import path from "node:path";
import { web3, KIND, farePassPda, configPda, unitPda, decodeAccount, PROGRAM_ID, normalizeUnitName } from "./program-contract.mjs";
import { buildOfflineFare, verifyOffline, b58decode } from "./offline-builder.mjs";
import { ApiError, PK_RE, pasajesText } from "./intents.mjs";

export const K_SLOTS = 5;

function fileStore(file) {
  let data = { riders: {}, redeems: {} };
  if (file && existsSync(file)) { try { data = JSON.parse(readFileSync(file, "utf8")); } catch { /* start clean */ } }
  const save = () => {
    if (!file) return;
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(`${file}.tmp`, JSON.stringify(data), { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
  };
  return { data, save };
}

/**
 * reader: chain reader. relayerApi: { feePayer(), relay(txb64), nonceSetup(owner,k), nonceSlots(owner) }.
 * file: JSON store path (null = memory).
 */
export function createOffline({ reader, relayer, file = null }) {
  const store = fileStore(file);
  const rider = (owner) => (store.data.riders[owner] ??= { slots: [] });

  function checkOwner(owner) {
    if (typeof owner !== "string" || !PK_RE.test(owner)) throw new ApiError("BAD_OWNER", 400, "owner must be a Solana address");
  }
  async function context() {
    const cfgData = await reader.getAccountData(configPda().toBase58());
    if (!cfgData) throw new ApiError("NO_CONFIG", 503, "program config not found on chain");
    const cfg = decodeAccount("Config", cfgData);
    const fp = await relayer.feePayer();
    if (!fp) throw new ApiError("RELAYER_DISABLED", 503, "relayer did not report its fee payer");
    return { treasury: cfg.treasury, relayer: fp, program: PROGRAM_ID.toBase58(), cluster: cfg.cluster };
  }
  /** Refresh stored slots from the relayer (fresh nonce values from chain). A changed value = a fresh, unused slot. */
  function merge(owner, slots) {
    const r = rider(owner);
    r.slots = slots.map((s) => {
      const prev = r.slots.find((p) => p.address === s.address);
      return prev && prev.value === s.value ? prev : { k: s.k, address: s.address, value: s.value, used: false };
    });
    store.save();
    return r.slots;
  }
  const publicSlots = (slots) => slots.filter((s) => !s.used).map(({ k, address, value }) => ({ k, address, value }));

  /** POST /offline/setup {owner}: rider must hold a pass with fares (no free nonce rent for strangers). */
  async function setup({ owner, k = K_SLOTS } = {}) {
    checkOwner(owner);
    const passData = await reader.getAccountData(farePassPda(owner, KIND.SOLANA).toBase58());
    if (!passData || decodeAccount("FarePass", passData).fares_remaining === 0n) throw new ApiError("NO_PASS", 409, "compra un plan antes de activar los pagos sin internet");
    const out = await relayer.nonceSetup(owner, Math.min(K_SLOTS, Math.max(1, k | 0)));
    const slots = merge(owner, out.slots);
    return { owner, created: out.created, ...(await context()), slots: publicSlots(slots) };
  }

  /** GET /offline/slots/:owner: what the phone stores to sign offline (refreshes used slots with their new value). */
  async function slots(owner) {
    checkOwner(owner);
    const fresh = await relayer.nonceSlots(owner);
    return { owner, ...(await context()), slots: publicSlots(merge(owner, fresh)) };
  }
  async function slotsLeft(owner) {
    return (store.data.riders[owner]?.slots ?? []).filter((s) => !s.used).length;
  }

  /**
   * redeem({owner, unit, k, signature, channel}) — idempotent: the same (slot value, signature) returns the first result.
   * Steps: stored slot -> rebuild the IDENTICAL message -> verify the rider's signature on those bytes -> attach it ->
   * relayer co-signs (fee payer + nonce authority), simulates with sigVerify, submits, confirms.
   */
  async function redeem({ owner, unit, k, signature, channel = "api" } = {}) {
    checkOwner(owner);
    let unitName;
    try { unitName = normalizeUnitName(unit); } catch (e) { throw new ApiError("BAD_UNIT_NAME", 400, e.message); }
    if (!Number.isInteger(k) || k < 0 || k >= K_SLOTS) throw new ApiError("BAD_SLOT", 400, `k must be 0..${K_SLOTS - 1}`);
    let sigBytes;
    try { sigBytes = b58decode(String(signature)); } catch { sigBytes = null; }
    if (!sigBytes || sigBytes.length !== 64) throw new ApiError("BAD_SIGNATURE", 400, "signature must be 64 bytes base58");
    const slot = store.data.riders[owner]?.slots.find((s) => s.k === k);
    if (!slot) throw new ApiError("NO_SLOT", 404, "ese pago sin internet no está activado; conéctate una vez para activarlo");
    const key = `${slot.address}|${slot.value}|${signature}`;
    const prev = store.data.redeems[key];
    if (prev) return { ...prev, duplicate: true };
    if (slot.used) throw new ApiError("SLOT_USED", 409, "ese pago sin internet ya se usó; conéctate para renovarlo");

    const unitData = await reader.getAccountData(unitPda(unitName).toBase58());
    if (!unitData) throw new ApiError("UNIT_NOT_FOUND", 404, `no existe la unidad "${unitName}"`);
    const u = decodeAccount("Unit", unitData);
    if (!u.active) throw new ApiError("UNIT_INACTIVE", 409, `la unidad "${unitName}" no está activa`);
    const ctx = await context();
    const { message, bytes } = buildOfflineFare({
      programId: ctx.program, relayer: ctx.relayer, rider: owner, nonceAccount: slot.address, nonceValue: slot.value,
      unitName, driverToken: u.driver_token, treasury: ctx.treasury,
    });
    if (!verifyOffline(bytes, signature, owner)) throw new ApiError("BAD_SIGNATURE", 401, "la firma no corresponde a este pago (otro mensaje u otra persona)");
    const tx = new web3.VersionedTransaction(message);
    tx.signatures[1] = sigBytes; // [relayer (empty; the relayer adds it), rider]
    const t0 = Date.now();
    const out = await relayer.relay(Buffer.from(tx.serialize()).toString("base64"));
    slot.used = true;
    reader.invalidate?.(farePassPda(owner, KIND.SOLANA).toBase58());
    const passData = await reader.getAccountData(farePassPda(owner, KIND.SOLANA).toBase58());
    const left = passData ? decodeAccount("FarePass", passData).fares_remaining : null;
    const rec = { ok: true, owner, unit: unitName, k, channel, signature: out.signature, explorer: out.explorer, relay_ms: Date.now() - t0,
      fares_left: left === null ? null : left.toString(), mensaje: left === null ? null : pasajesText(left),
      offline_slots: await slotsLeft(owner), at: new Date().toISOString() };
    store.data.redeems[key] = rec;
    store.save();
    return { ...rec, duplicate: false };
  }

  return { setup, slots, slotsLeft, redeem };
}
