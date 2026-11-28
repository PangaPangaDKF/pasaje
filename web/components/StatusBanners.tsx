"use client";
import type { Up, NotifierHealth } from "./useHealth";
import type { Health } from "@/lib/api";
import { API_BASE, NOTIFIER_BASE } from "@/lib/config";

/** Honest banners: services down, demo (simulated chain), relayer missing. Shows nothing when all is live. */
export function StatusBanners({ api, notifier }: { api?: Up<Health>; notifier?: Up<NotifierHealth> }) {
  const out: React.ReactNode[] = [];
  if (api?.state === "down") out.push(<div key="api" className="banner banner--bad">Sin conexión con la API de Pasaje ({API_BASE}). No se puede comprar ni pagar ahora.</div>);
  if (notifier?.state === "down") out.push(<div key="n" className="banner banner--bad">Sin conexión con el servicio de avisos ({NOTIFIER_BASE}). Los pasajes no aparecerán en vivo.</div>);
  if (api?.state === "up" && api.data.simulated_chain) out.push(<div key="demo" className="banner banner--demo"><b>MODO DEMO</b> · cadena simulada en este servidor: ningún pago es real ni va a devnet.</div>);
  else if (api?.state === "up" && !api.data.relayer.enabled) out.push(<div key="rel" className="banner banner--warn">El relayer (quien paga la comisión) no está configurado: pagar pasaje no está disponible.</div>);
  return out.length ? <div className="banners">{out}</div> : null;
}
