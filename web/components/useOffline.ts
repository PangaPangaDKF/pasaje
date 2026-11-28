"use client";
// Offline state for the rider: connectivity (navigator.onLine, or ?offline=1 forced for the demo video), the cached
// offline kit (nonce slots + unit templates) and how many offline fares are left on this phone.
import { useCallback, useEffect, useState } from "react";
import { ed25519 } from "@noble/curves/ed25519";
import type { Keypair } from "@solana/web3.js";
import { API_BASE } from "@/lib/config";
import { pasajeApi } from "@/lib/api";
import { messageFor } from "@/lib/errors";
import { b58encode } from "@/lib/base58";
import { availableSlots, loadKit, markUsed, saveKit, setupMessage, usedSlots, type OfflineKit } from "@/lib/offline";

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

export function useOfflineKit(device: Keypair | null) {
  const owner = device?.publicKey.toBase58() ?? null;
  const [kit, setKit] = useState<OfflineKit | null>(null);
  const [used, setUsed] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(() => {
    const s = store();
    if (!s || !owner) {
      setKit(null);
      setUsed([]);
      return;
    }
    setKit(loadKit(s, owner));
    setUsed(usedSlots(s, owner));
  }, [owner]);
  useEffect(reload, [reload]);

  /** Online, once: ask the API for K durable-nonce slots + unit templates; prove we hold the key. */
  const prepare = useCallback(
    async (phone?: string) => {
      if (!device || !owner) return;
      setBusy(true);
      setError(null);
      try {
        const ts = Math.floor(Date.now() / 1000);
        const proof = b58encode(ed25519.sign(new TextEncoder().encode(setupMessage(owner, ts)), device.secretKey.slice(0, 32)));
        const k = await pasajeApi(API_BASE).offlineSetup({ owner, ts, proof, ...(phone ? { phone } : {}) });
        if (k.owner !== owner) throw new Error("la API devolvió turnos de otra billetera");
        const s = store();
        if (!s) throw new Error("este navegador no deja guardar datos; el modo sin internet no funcionará");
        saveKit(s, { ...k, prepared_at: k.prepared_at ?? new Date().toISOString() });
        reload();
      } catch (e) {
        setError(messageFor(e));
      } finally {
        setBusy(false);
      }
    },
    [device, owner, reload],
  );

  const consume = useCallback(
    (k: number) => {
      const s = store();
      if (s && owner) markUsed(s, owner, k);
      reload();
    },
    [owner, reload],
  );

  const available = kit ? availableSlots(kit, used) : [];
  return { kit, available, busy, error, prepare, consume, reload };
}
