"use client";
// Offline state for the rider: connectivity (navigator.onLine, or ?offline=1 forced for the demo video), the cached
// offline kit (durable-nonce slots from POST /offline/setup + the unit list with payout accounts from GET /units) and
// how many offline fares are left on this phone.
import { useCallback, useEffect, useState } from "react";
import type { Keypair } from "@solana/web3.js";
import { API_BASE } from "@/lib/config";
import { pasajeApi } from "@/lib/api";
import { messageFor, userError } from "@/lib/errors";
import { availableSlots, clearKit, kitMode, loadKit, markUsed, saveKit, setupMessage, usedSlots, type OfflineKit, type OfflineSlot } from "@/lib/offline";
import { createDelegateKey, loadDelegateKey } from "@/lib/device-key";
import { DELEGATE_CAP, LAST_DELEGATE_OWNER, kitFromSetup, prepareDelegateKit, revokeDelegate } from "@/lib/offline-delegate";
import type { Signer } from "./useSigner";

function store(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function useOnline(): { online: boolean; forced: boolean } {
  const [online, setOnline] = useState(true);
  const [forced, setForced] = useState(false);
  useEffect(() => {
    const f = new URLSearchParams(window.location.search).get("offline") === "1";
    setForced(f);
    const upd = () => setOnline(!f && navigator.onLine);
    upd();
    window.addEventListener("online", upd);
    window.addEventListener("offline", upd);
    return () => {
      window.removeEventListener("online", upd);
      window.removeEventListener("offline", upd);
    };
  }, []);
  return { online, forced };
}

/**
 * The offline kit of the current signer:
 *  - "device" (Billetera de este teléfono): the device key owns the pass and signs pay_fare itself (as before);
 *  - "wallet" (Phantom / Solflare / MWA): the wallet authorises once a DELEGATE key kept in this browser
 *    (set_sms_delegate, cap DELEGATE_CAP/day) and the delegate signs sms_pay_fare offline;
 *  - no signer (offline, the external wallet is not connected): the kit of the last owner that authorised this phone,
 *    so "Pagar sin internet" still works.
 */
export function useOfflineKit(signer: Signer) {
  const [lastDelegateOwner, setLastDelegateOwner] = useState<string | null>(null);
  const [delegateKey, setDelegateKey] = useState<Keypair | null>(null);
  useEffect(() => {
    const s = store();
    setLastDelegateOwner(s?.getItem(LAST_DELEGATE_OWNER) || null);
    setDelegateKey(s ? loadDelegateKey(s) : null);
  }, []);
  const owner = signer.kind === "device" || signer.kind === "wallet" ? signer.publicKey : signer.kind === null ? lastDelegateOwner : null;
  const [kit, setKit] = useState<OfflineKit | null>(null);
  const [used, setUsed] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(() => {
    const s = store();
    if (!s || !owner) {
      setKit(null);
      setUsed([]);
      return;
    }
    const k = loadKit(s, owner);
    // without a connected signer only a delegate kit can be used (its key lives in this browser)
    setKit(k && (signer.kind !== null || kitMode(k) === "delegate") ? k : null);
    setUsed(usedSlots(s, owner));
  }, [owner, signer.kind]);
  useEffect(reload, [reload]);

  /** Online, once: K durable-nonce slots (signed challenge proves we hold the key) + the units and their payout accounts. */
  const prepare = useCallback(
    async () => {
      if (!owner || (signer.kind !== "device" && signer.kind !== "wallet")) return;
      setBusy(true);
      setError(null);
      try {
        const s = store();
        if (!s) throw userError("Este navegador no deja guardar datos; el modo sin internet no funcionará.");
        const api = pasajeApi(API_BASE);
        let next: OfflineKit;
        if (signer.kind === "device") {
          const ts = Math.floor(Date.now() / 1000);
          const proof = await signer.signMessage(setupMessage(owner, ts));
          next = kitFromSetup(owner, await api.offlineSetup({ owner, ts, proof }), await api.units());
        } else {
          if (!signer.canSignMessage) throw userError("Tu billetera no permite firmar mensajes. Entra con correo o Google para pagar sin internet.");
          const key = createDelegateKey(s);
          setDelegateKey(key);
          next = await prepareDelegateKit({ api, owner, delegate: key.publicKey.toBase58(), cap: DELEGATE_CAP, signTx: signer.signTx, signMessage: signer.signMessage });
          s.setItem(LAST_DELEGATE_OWNER, owner);
          setLastDelegateOwner(owner);
        }
        saveKit(s, next);
        reload();
      } catch (e) {
        setError(messageFor(e, "operacion"));
      } finally {
        setBusy(false);
      }
    },
    [owner, signer, reload],
  );

  /** "Quitar" (external wallet): revoke the delegate on-chain, then forget the kit on this phone. */
  const revoke = useCallback(async () => {
    if (!owner || signer.kind !== "wallet") return;
    setBusy(true);
    setError(null);
    try {
      await revokeDelegate({ api: pasajeApi(API_BASE), owner, signTx: signer.signTx });
      const s = store();
      if (s) {
        clearKit(s, owner);
        if (s.getItem(LAST_DELEGATE_OWNER) === owner) s.removeItem(LAST_DELEGATE_OWNER);
      }
      setLastDelegateOwner((o) => (o === owner ? null : o));
      reload();
    } catch (e) {
      setError(messageFor(e, "operacion"));
    } finally {
      setBusy(false);
    }
  }, [owner, signer, reload]);

  const consume = useCallback(
    (slot: OfflineSlot) => {
      const s = store();
      if (s && owner) markUsed(s, owner, slot);
      reload();
    },
    [owner, reload],
  );

  const mode = kit ? kitMode(kit) : signer.kind === "wallet" ? "delegate" : "owner";
  // the key that signs offline: the device key (owner mode) or the delegate key the kit was authorised for
  const signingKey = !kit ? null : mode === "delegate" ? (delegateKey && delegateKey.publicKey.toBase58() === kit.delegate ? delegateKey : null) : signer.device;
  const available = kit && signingKey ? availableSlots(kit, used) : [];
  return { kit: signingKey ? kit : null, available, busy, error, prepare, revoke, consume, reload, mode, signingKey, owner };
}
