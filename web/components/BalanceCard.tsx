"use client";
import type { PassInfo } from "@/lib/api";

export function BalanceCard({ pass, loading, error, stale, onRefresh }: { pass: PassInfo | null; loading: boolean; error: string | null; stale?: string | null; onRefresh: () => void }) {
  const n = pass ? Number(pass.fares) : null;
  return (
    <section className="balance" aria-live="polite">
      <span className="balance__kicker">Tu plan</span>
      {error && !(stale && pass) ? (
        <>
          <p className="balance__big balance__big--muted">—</p>
          <p className="note note--bad">{error}</p>
        </>
      ) : n === null ? (
        <p className="balance__big balance__big--muted">{loading ? "…" : "—"}</p>
      ) : (
        <>
          <p className="balance__label">Te quedan</p>
          <p className="balance__big">{n}</p>
          <p className="balance__label">{n === 1 ? "pasaje" : "pasajes"}</p>
          {pass?.price_per_fare_usdc ? <p className="balance__sub">{pass.price_per_fare_usdc} USDC por pasaje · {pass.rides_total} {pass.rides_total === "1" ? "viaje pagado" : "viajes pagados"}</p> : null}
          {pass && !pass.exists ? <p className="balance__sub">Aún no tienes plan. Compra uno para empezar.</p> : null}
          {stale ? <p className="balance__stale">Último saldo leído de Solana · {new Date(stale).toLocaleString("es-VE", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "short" })} (sin conexión)</p> : null}
        </>
      )}
      <button className="balance__refresh" type="button" onClick={onRefresh} disabled={loading} aria-label="Actualizar saldo">
        {loading ? "Actualizando…" : "↻ Actualizar"}
      </button>
    </section>
  );
}
