"use client";
// Offline state for the rider: connectivity (navigator.onLine, or ?offline=1 forced for the demo video), the cached
// offline kit (durable-nonce slots from POST /offline/setup + the unit list with payout accounts from GET /units) and
// how many offline fares are left on this phone.
import { useCallback, useEffect, useState } from "react";
import { ed25519 } from "@noble/curves/ed25519";
import type { Keypair } from "@solana/web3.js";
import { API_BASE } from "@/lib/config";
import { pasajeApi } from "@/lib/api";
import { messageFor } from "@/lib/errors";
import { b58encode } from "@/lib/base58";
import { availableSlots, loadKit, markUsed, saveKit, setupMessage, usedSlots, type OfflineKit, type OfflineSlot } from "@/lib/offline";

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
    setKit(loadKit(s, owner));
    setUsed(usedSlots(s, owner));
  }, [owner]);
  useEffect(reload, [reload]);

  /** Online, once: K durable-nonce slots (signed challenge proves we hold the key) + the units and their payout accounts. */
  const prepare = useCallback(
    async () => {
      if (!device || !owner) return;
      setBusy(true);
      setError(null);
      try {
        const api = pasajeApi(API_BASE);
        const ts = Math.floor(Date.now() / 1000);
        const proof = b58encode(ed25519.sign(new TextEncoder().encode(setupMessage(owner, ts)), device.secretKey.slice(0, 32)));
        const k = await api.offlineSetup({ owner, ts, proof });
        if (k.owner !== owner) throw new Error("la API devolvió turnos de otra billetera");
        const units = (await api.units()).filter((u) => u.active !== false && u.driver_token).map((u) => ({ name: u.name, route: u.route, driver_token: u.driver_token! }));
        if (!units.length) throw new Error("no hay unidades activas para pagar sin internet");
        const s = store();
        if (!s) throw new Error("este navegador no deja guardar datos; el modo sin internet no funcionará");
        const kit: OfflineKit = { owner, program: k.program, relayer: k.relayer, treasury: k.treasury, cluster: k.cluster, slots: k.slots, units, prepared_at: new Date().toISOString(),
          ...(k.sms_number ? { sms_number: k.sms_number } : {}), ...(k.sms_cost_bs ? { sms_cost_bs: k.sms_cost_bs } : {}) };
        saveKit(s, kit);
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
    (slot: OfflineSlot) => {
      const s = store();
      if (s && owner) markUsed(s, owner, slot);
      reload();
    },
    [owner, reload],
  );

  const available = kit ? availableSlots(kit, used) : [];
  return { kit, available, busy, error, prepare, consume, reload };
}
