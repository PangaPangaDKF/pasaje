"use client";
import { useEffect, useState } from "react";

/** Registers /sw.js (app-shell cache for offline + system notifications). Returns the registration once ready. */
export function useServiceWorker(): ServiceWorkerRegistration | null {
  const [reg, setReg] = useState<ServiceWorkerRegistration | null>(null);
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker
      .register("/sw.js")
      .then(() => navigator.serviceWorker.ready)
      .then(setReg)
      .catch(() => setReg(null)); // insecure origin (plain http on a LAN IP) or blocked: offline shell not available
  }, []);
  return reg;
}
