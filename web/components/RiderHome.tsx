"use client";
import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useSigner } from "./useSigner";
import { usePass } from "./usePass";
import { useApiHealth, isSimulated } from "./useHealth";
import { StatusBanners } from "./StatusBanners";
import { ConnectWallet } from "./ConnectWallet";
import { BalanceCard } from "./BalanceCard";
import { BuySheet } from "./BuySheet";
import { Scanner } from "./Scanner";

export function RiderHome() {
  const health = useApiHealth();
  const signer = useSigner();
  const { pass, error, loading, refresh } = usePass(signer.publicKey);
  const [sheet, setSheet] = useState<"buy" | "scan" | null>(null);
  const params = useSearchParams();
  useEffect(() => {
    if (params.get("comprar") === "1" && signer.publicKey) setSheet("buy");
  }, [params, signer.publicKey]);

  const simulated = isSimulated(health);
  return (
    <main className="page">
      <header className="topbar">
        <span className="brand">Pasaje</span>
        <span className="chip">devnet</span>
      </header>
      <StatusBanners api={health} />

      {!signer.publicKey ? (
        <section className="hero">
          <h1>Paga tu pasaje con un toque.</h1>
          <p className="muted">Compra tu plan en USDC, escanea el QR de la unidad y listo. El chofer lo ve al instante. No necesitas SOL.</p>
          <ConnectWallet allowDemo={simulated} />
        </section>
      ) : (
        <>
          <BalanceCard pass={pass} loading={loading} error={error} onRefresh={refresh} />
          <div className="actions">
            <button className="btn btn--pay btn--block" type="button" onClick={() => setSheet("scan")}>Pagar pasaje</button>
            <button className="btn btn--secondary btn--block" type="button" onClick={() => setSheet("buy")}>Comprar plan</button>
          </div>
          <ConnectWallet allowDemo={simulated} />
        </>
      )}

      {sheet === "buy" && signer.publicKey ? (
        <BuySheet signer={signer} onClose={() => { setSheet(null); void refresh(); }} onBought={() => setTimeout(() => void refresh(), 6000)} />
      ) : null}
      {sheet === "scan" ? (
        <div className="sheet" role="dialog" aria-modal="true" aria-label="Pagar pasaje">
          <div className="sheet__panel">
            <div className="sheet__head">
              <h2>Pagar pasaje</h2>
            </div>
            <Scanner onClose={() => setSheet(null)} />
          </div>
        </div>
      ) : null}
    </main>
  );
}
