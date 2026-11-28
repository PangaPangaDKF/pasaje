// OFFLINE with an EXTERNAL wallet (owner's phone test 2026-11-28). Phantom / Solflare cannot sign without data (their
// in-app browser does not even load offline), so this phone keeps a DELEGATE key (lib/device-key.ts slot "delegate")
// and the pass owner authorises it ONCE, online, with the program's existing set_sms_delegate(delegate, cap):
//   1. POST /offline/delegate/intent {owner, delegate, max_fares_per_day} -> unsigned tx (fee payer = relayer)
//   2. the wallet signs it -> POST /pay/submit (the relayer sponsors set_sms_delegate)
//   3. POST /offline/setup {owner, ts, proof, delegate}: proof = the OWNER's signMessage over the existing challenge
//      "PASAJE offline-setup|<owner>|<ts>"; the API checks the delegate against the FarePass on-chain
//   4. offline: the delegate signs [AdvanceNonce, sms_pay_fare] (lib/offline.ts mode "delegate"), SMS "PSJ <u> D<k> <sig>"
// "Quitar" = revoke_sms_delegate signed by the owner (same intent endpoint with revoke: true).
// Pure (no React, no window): the page wires it in components/useOffline.ts; tests/offline-delegate.test.ts drives it.
import { VersionedTransaction } from "@solana/web3.js";
import { b58encode } from "./base58.ts";
import { b64ToBytes } from "./tx.ts";
import { setupMessage, type OfflineKit, type OfflineSlot } from "./offline.ts";
import type { UnitChoice } from "./units.ts";

/** Default per-day cap the owner authorises (NEXT_PUBLIC_PASAJE_OFFLINE_DELEGATE_CAP, 1..20 = program max; default 4). */
const envCap = Number(process.env.NEXT_PUBLIC_PASAJE_OFFLINE_DELEGATE_CAP);
export const DELEGATE_CAP = Number.isInteger(envCap) && envCap >= 1 && envCap <= 20 ? envCap : 4;
/** localStorage key: the last owner that authorised this phone, so "Pagar sin internet" works with the wallet disconnected. */
export const LAST_DELEGATE_OWNER = "pasaje:offline-delegate-owner";
export const DELEGATE_COPY = (cap: number = DELEGATE_CAP) =>
  `Autoriza una vez con tu billetera: este teléfono podrá pagar hasta ${cap} pasajes por día sin internet. Puedes quitarlo cuando quieras.`;

interface SetupAnswer {
  owner: string;
  program: string;
  relayer: string;
  treasury: string;
  cluster?: string;
  sms_number?: string;
  sms_cost_bs?: string;
  mode?: string;
  delegate?: string;
  sms_max_per_day?: number;
  slots: OfflineSlot[];
}
export interface DelegateApi {
  offlineSlots(owner: string): Promise<{ delegate?: string; sms_max_per_day?: number }>;
  offlineDelegateIntent(body: { owner: string; delegate?: string; max_fares_per_day?: number; revoke?: boolean }): Promise<{ tx: string; owner?: string; delegate?: string; fee_payer?: string }>;
  submit(tx: string): Promise<unknown>;
  offlineSetup(body: { owner: string; ts: number; proof: string; delegate?: string }): Promise<SetupAnswer>;
  units(): Promise<UnitChoice[]>;
}

/** wallet-adapter signMessage(bytes) -> (string) => base58 signature over its exact UTF-8 bytes (what verifySetup checks). */
export function messageSignerB58(signBytes: (bytes: Uint8Array) => Promise<Uint8Array>): (message: string) => Promise<string> {
  return async (message) => b58encode(await signBytes(new TextEncoder().encode(message)));
}

/** The cached kit from a setup answer + the unit list (only active units with a payout account can be paid offline). */
export function kitFromSetup(owner: string, k: SetupAnswer, unitList: UnitChoice[], nowIso = new Date().toISOString()): OfflineKit {
  if (k.owner !== owner) throw new Error("la API devolvió turnos de otra billetera");
  const units = unitList.filter((u) => u.active !== false && u.driver_token).map((u) => ({ name: u.name, route: u.route, driver_token: u.driver_token! }));
  if (!units.length) throw new Error("no hay unidades activas para pagar sin internet");
  return {
    owner, program: k.program, relayer: k.relayer, treasury: k.treasury, cluster: k.cluster, slots: k.slots, units, prepared_at: nowIso,
    ...(k.mode === "delegate" && k.delegate ? { mode: "delegate" as const, delegate: k.delegate, ...(k.sms_max_per_day ? { max_per_day: k.sms_max_per_day } : {}) } : {}),
    ...(k.sms_number ? { sms_number: k.sms_number } : {}), ...(k.sms_cost_bs ? { sms_cost_bs: k.sms_cost_bs } : {}),
  };
}

/** Refuse to hand the wallet anything but what we asked for: one tx, fee payer = relayer (not the owner), owner = signer. */
function checkIntentTx(tx: string, owner: string, feePayer?: string): void {
  const m = VersionedTransaction.deserialize(b64ToBytes(tx)).message;
  const keys = m.staticAccountKeys.map((k) => k.toBase58());
  if (m.header.numRequiredSignatures !== 2 || keys[1] !== owner || keys[0] === owner || (feePayer && keys[0] !== feePayer)) {
    throw new Error("la autorización recibida no es la esperada; no se firmó nada");
  }
}

export interface PrepareDelegateArgs {
  api: DelegateApi;
  owner: string;
  delegate: string;
  cap?: number;
  signTx: (b64: string) => Promise<string>;
  signMessage: (message: string) => Promise<string>;
  sleep?: (ms: number) => Promise<void>;
  nowS?: () => number;
  tries?: number;
}

/**
 * Online, once per renewal. Authorises the delegate on-chain only when it is not already the pass's delegate (one
 * wallet transaction the first time), then prepares the offline slots with the OWNER's signMessage proof.
 * A setup right after the authorisation may still read the old pass (RPC lag): retried with the same proof.
 */
export async function prepareDelegateKit({ api, owner, delegate, cap = DELEGATE_CAP, signTx, signMessage, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), nowS = () => Math.floor(Date.now() / 1000), tries = 5 }: PrepareDelegateArgs): Promise<OfflineKit> {
  const onChain = await api.offlineSlots(owner);
  if (onChain.delegate !== delegate) {
    const it = await api.offlineDelegateIntent({ owner, delegate, max_fares_per_day: cap });
    if (it.delegate !== delegate) throw new Error("la autorización recibida no es la esperada; no se firmó nada");
    checkIntentTx(it.tx, owner, it.fee_payer);
    await api.submit(await signTx(it.tx));
  }
  const ts = nowS();
  const proof = await signMessage(setupMessage(owner, ts));
  let answer: SetupAnswer | null = null;
  for (let i = 0; ; i++) {
    try {
      answer = await api.offlineSetup({ owner, ts, proof, delegate });
      break;
    } catch (e) {
      if ((e as { code?: string })?.code !== "DELEGATE_NOT_SET" || i + 1 >= tries) throw e;
      await sleep(1500);
    }
  }
  if (answer.mode !== "delegate" || answer.delegate !== delegate) throw new Error("la API no confirmó la autorización de este teléfono");
  return kitFromSetup(owner, answer, await api.units());
}

/** "Quitar": the owner signs revoke_sms_delegate; this phone can no longer pay offline for that pass. */
export async function revokeDelegate({ api, owner, signTx }: { api: DelegateApi; owner: string; signTx: (b64: string) => Promise<string> }): Promise<void> {
  const it = await api.offlineDelegateIntent({ owner, revoke: true });
  checkIntentTx(it.tx, owner, it.fee_payer);
  await api.submit(await signTx(it.tx));
}
