"use client";
// Rider home: wallet, "Te quedan N pasajes", Comprar plan, Pagar pasaje (QR) and the offline mode.
import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useSigner, useSignerCtx } from "./useSigner";
import { usePass } from "./usePass";
import { useApiHealth } from "./useHealth";
import { useOnline, useOfflineKit } from "./useOffline";
import { useServiceWorker } from "./useServiceWorker";
import { StatusBanners } from "./StatusBanners";
import { ConnectWallet } from "./ConnectWallet";
import { BalanceCard } from "./BalanceCard";
import { BuySheet } from "./BuySheet";
import { Scanner } from "./Scanner";
import { OfflinePanel, OfflinePay } from "./Offline";
import { offlineCountText } from "@/lib/offline";

export function RiderHome() {
  useServiceWorker();
  const { online, forced } = useOnline();
  const health = useApiHealth();
  const signer = useSigner();
  const { enableDevice } = useSignerCtx();
  const { pass, stale, error, loading, refresh } = usePass(signer.publicKey);
  const off = useOfflineKit(signer.device);
  const [sheet, setSheet] = useState<"buy" | "scan" | "scan-offline" | null>(null);
  const [offlineUnit, setOfflineUnit] = useState<string | null>(null);
  const params = useSearchParams();
  useEffect(() => {
    if (params.get("comprar") === "1" && signer.publicKey) setSheet("buy");
  }, [params, signer.publicKey]);

  const offline = !online;
  return (
    <main className="page">
      <header className="topbar">
        <span className="brand">Pasaje</span>
        <span className={`chip ${offline ? "chip--off" : ""}`}>{offline ? "sin internet" : "devnet"}</span>
      </header>
      {offline ? (
        <div className="banners">
          <div className="banner banner--warn">
            <b>Sin internet</b>{forced ? " (simulado para la demo)" : ""}. Puedes pagar con tus pagos preparados: se firman en tu teléfono y se envían por SMS o QR.
          </div>
        </div>
      ) : (
        <StatusBanners api={health} />
      )}

      {!signer.publicKey ? (
        <section className="hero">
          <h1>Paga tu pasaje con un toque.</h1>
          <p className="muted">Compra tu plan en USDC, escanea el QR de la unidad y listo. El chofer lo ve al instante. No necesitas SOL.</p>
          <ConnectWallet />
        </section>
      ) : (
        <>
          <BalanceCard pass={pass} loading={loading} error={offline ? null : error} stale={stale} onRefresh={refresh} />
          {offline ? (
            <div className="actions">
              {signer.kind === "device" && off.kit ? (
                <>
                  <button className="btn btn--pay btn--block" type="button" disabled={off.available.length === 0} onClick={() => setSheet("scan-offline")}>
                    Pagar sin internet
                  </button>
                  <p className="muted center">{offlineCountText(off.available.length)}</p>
                </>
              ) : (
                <p className="note note--warn">
                  {signer.kind === "coco"
                    ? "Coco necesita internet. Para pagar sin datos abre Pasaje en el navegador y prepara tus pagos antes."
                    : "No preparaste pagos sin internet en este teléfono. Cuando tengas conexión, toca «Preparar pagos sin internet»."}
                </p>
              )}
            </div>
          ) : (
            <>
              <div className="actions">
                <button className="btn btn--pay btn--block" type="button" onClick={() => setSheet("scan")}>Pagar pasaje</button>
                <button className="btn btn--secondary btn--block" type="button" onClick={() => setSheet("buy")}>Comprar plan</button>
              </div>
              <OfflinePanel signer={signer} off={off} onUseDevice={enableDevice} />
            </>
          )}
          <div className="foot">
            <ConnectWallet compact />
          </div>
        </>
      )}

      {sheet === "buy" && signer.publicKey ? (
        <BuySheet signer={signer} onClose={() => { setSheet(null); void refresh(); }} onBought={() => setTimeout(() => void refresh(), 6000)} />
      ) : null}
      {sheet === "scan" || sheet === "scan-offline" ? (
        <div className="sheet" role="dialog" aria-modal="true" aria-label="Pagar pasaje">
          <div className="sheet__panel">
            <div className="sheet__head">
              <h2>{sheet === "scan" ? "Pagar pasaje" : "Pagar sin internet"}</h2>
            </div>
            <Scanner
              onClose={() => setSheet(null)}
              onUnit={sheet === "scan-offline" ? (u) => { setSheet(null); setOfflineUnit(u); } : undefined}
              sub={sheet === "scan-offline" ? "La cámara funciona sin datos." : undefined}
            />
          </div>
        </div>
      ) : null}
      {offlineUnit && off.kit && signer.device ? (
        <OfflinePay unitName={offlineUnit} kit={off.kit} available={off.available} device={signer.device} onConsume={off.consume} onClose={() => setOfflineUnit(null)} />
      ) : null}
    </main>
  );
}
