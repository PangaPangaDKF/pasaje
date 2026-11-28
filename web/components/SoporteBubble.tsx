"use client";
// Support & guide bot bubble (soporte/widget/soporte-widget.js, copied to public/). Loaded lazily after the page is
// interactive, so it never blocks the page; if the bot is down the bubble just says it has no connection.
// The rider's PUBLIC address is passed so the bot can read their fares; never keys.
import Script from "next/script";
import { useEffect, useRef } from "react";
import { SOPORTE_BASE } from "@/lib/config";

declare global {
  interface Window {
    PasajeSoporte?: { open: () => void; close: () => void; ask: (t: string) => void; setOwner: (addr: string | null) => void };
  }
}

export const SOPORTE_SCRIPT = "/soporte-widget.js";

export function SoporteBubble({ owner = null }: { owner?: string | null }) {
  const latest = useRef(owner);
  latest.current = owner;
  useEffect(() => {
    window.PasajeSoporte?.setOwner(owner);
  }, [owner]);
  return <Script id="pasaje-soporte" src={SOPORTE_SCRIPT} data-api={SOPORTE_BASE} strategy="lazyOnload" onReady={() => window.PasajeSoporte?.setOwner(latest.current)} />;
}
