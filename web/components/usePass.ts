"use client";
import { useCallback, useEffect, useState } from "react";
import { API_BASE } from "@/lib/config";
import { pasajeApi, type PassInfo } from "@/lib/api";
import { messageFor } from "@/lib/errors";

const lastKey = (owner: string) => `pasaje:devnet:last-pass:${owner}`;

/** The rider's fare balance from GET /pass/:owner; refresh() after every action. Without internet it shows the last
 *  balance read from the chain, labelled as such (`stale`), never a guess. */
export function usePass(owner: string | null) {
  const [pass, setPass] = useState<PassInfo | null>(null);
  const [stale, setStale] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const refresh = useCallback(async () => {
    if (!owner) return;
    setLoading(true);
    try {
      const p = await pasajeApi(API_BASE).pass(owner);
      setPass(p);
      setStale(null);
      setError(null);
      try {
        localStorage.setItem(lastKey(owner), JSON.stringify({ at: new Date().toISOString(), pass: p }));
      } catch {
        /* storage blocked */
      }
    } catch (e) {
      setError(messageFor(e, "carga"));
      try {
        const raw = localStorage.getItem(lastKey(owner));
        if (raw) {
          const { at, pass: p } = JSON.parse(raw) as { at: string; pass: PassInfo };
          setPass(p);
          setStale(at);
        }
      } catch {
        /* nothing cached */
      }
    } finally {
      setLoading(false);
    }
  }, [owner]);
  useEffect(() => {
    setPass(null);
    setError(null);
    setStale(null);
    if (owner) void refresh();
  }, [owner, refresh]);
  return { pass, stale, error, loading, refresh };
}
