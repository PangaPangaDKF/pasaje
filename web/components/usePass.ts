"use client";
import { useCallback, useEffect, useState } from "react";
import { API_BASE } from "@/lib/config";
import { pasajeApi, type PassInfo } from "@/lib/api";
import { messageFor } from "@/lib/errors";

/** The rider's fare balance from GET /pass/:owner; refresh() after every action. */
export function usePass(owner: string | null) {
  const [pass, setPass] = useState<PassInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const refresh = useCallback(async () => {
    if (!owner) return;
    setLoading(true);
    try {
      setPass(await pasajeApi(API_BASE).pass(owner));
      setError(null);
    } catch (e) {
      setError(messageFor(e));
    } finally {
      setLoading(false);
    }
  }, [owner]);
  useEffect(() => {
    setPass(null);
    setError(null);
    if (owner) void refresh();
  }, [owner, refresh]);
  return { pass, error, loading, refresh };
}
