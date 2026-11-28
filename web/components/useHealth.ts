"use client";
// Live status of the API and the notifier, polled. Pages render honest banners from this (never fake success).
import { useEffect, useState } from "react";
import { API_BASE, NOTIFIER_BASE } from "@/lib/config";
import { pasajeApi, type Health } from "@/lib/api";

export type Up<T> = { state: "loading" } | { state: "up"; data: T } | { state: "down"; error: string };

export interface NotifierHealth {
  ok: boolean;
  simulated?: boolean;
  channels: { id: string; enabled: boolean; reason?: string }[];
}

export function useApiHealth(pollMs = 15_000): Up<Health> {
  const [h, setH] = useState<Up<Health>>({ state: "loading" });
  useEffect(() => {
    let alive = true;
    const api = pasajeApi(API_BASE);
    const tick = () =>
      api.health().then(
        (data) => alive && setH({ state: "up", data }),
        (e: unknown) => alive && setH({ state: "down", error: e instanceof Error ? e.message : String(e) }),
      );
    tick();
    const t = setInterval(tick, pollMs);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [pollMs]);
  return h;
}

export function useNotifierHealth(pollMs = 15_000): Up<NotifierHealth> {
  const [h, setH] = useState<Up<NotifierHealth>>({ state: "loading" });
  useEffect(() => {
    let alive = true;
    const tick = () =>
      fetch(`${NOTIFIER_BASE}/health`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
        .then(
          (data: NotifierHealth) => alive && setH({ state: "up", data }),
          (e: unknown) => alive && setH({ state: "down", error: e instanceof Error ? e.message : String(e) }),
        );
    tick();
    const t = setInterval(tick, pollMs);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [pollMs]);
  return h;
}

export const isSimulated = (h: Up<Health>) => h.state === "up" && h.data.simulated_chain === true;
