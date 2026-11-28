"use client";
// Rider home (UI SPEC 2026-11-28): header + honest banners + the 5 big buttons + the support bubble. Nothing else.
// Each button opens its screen; wallet choice, balance details, offline slots and plans live inside those screens.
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
import { HomeMenu } from "./HomeMenu";
import { SoporteBubble } from "./SoporteBubble";
import { RateCard } from "./RateCard";
import { ClaimCard } from "./ClaimCard";
import { offlineCountText } from "@/lib/offline";
import { consultaText, homeLabel, type HomeAction } from "@/lib/home";
import { clusterLabel } from "@/lib/format";
import { readTestMode } from "@/lib/test-mode";

function Screen({ id, onClose, children }: { id: HomeAction; onClose: () => void; children: React.ReactNode }) {
  const title = homeLabel(id);
  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-label={title}>
      <div className="sheet__panel">
        <div className="sheet__head">
          <h2>{title}</h2>
          <button className="icon-btn" type="button" onClick={onClose} aria-label="Cerrar">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

function NeedWallet() {
  return (
    <>
      <p className="muted">Primero entra con correo o Google.</p>
      <ConnectWallet />
    </>
  );
}

export function RiderHome() {
  useServiceWorker();
  const { online, forced } = useOnline();
  const health = useApiHealth();
  const signer = useSigner();
  const { enableDevice } = useSignerCtx();
  const { pass, stale, error, loading, refresh } = usePass(signer.publicKey);
  const off = useOfflineKit(signer);
  const [screen, setScreen] = useState<HomeAction | null>(null);
  const [offlineUnit, setOfflineUnit] = useState<string | null>(null);
  const params = useSearchParams();
  // the device key's own test kit only matters in the hidden test mode (plans are bought with Pollar / Coco)
  const [testMode, setTestMode] = useState(false);
  useEffect(() => setTestMode(readTestMode()), []);
  useEffect(() => {
    if (params.get("comprar") === "1") setScreen("comprar");
  }, [params]);

  const offline = !online;
  const close = () => setScreen(null);
  // device wallet (owner signs) or external wallet (its authorised delegate key signs): both count their slots
  const k = off.kit ? off.available.length : 0;

  function open(id: HomeAction) {
    if (id === "consultar") void refresh();
    setScreen(id);
  }

  return (
    <main className="page">
      <header className="topbar">
        <span className="brand">Pasaje</span>
        <span className={`chip ${offline ? "chip--off" : ""}`}>{offline ? "sin internet" : clusterLabel(health.state === "up" ? health.data.cluster : "")}</span>
      </header>
      {offline ? (
        <div className="banners">
          <div className="banner banner--warn">
            <b>Sin internet</b>{forced ? " (simulado para la demo)" : ""}. Usa «Pagar sin internet»: se firma en tu teléfono y se envía por SMS o QR.
          </div>
        </div>
      ) : (
        <StatusBanners api={health} />
      )}

      {online && testMode ? <ClaimCard owner={signer.publicKey ?? null} kind={signer.kind} cluster={health.state === "up" ? health.data.cluster : ""} onClaimed={() => void refresh()} /> : null}
      <HomeMenu onPick={open} />
      {online ? <RateCard owner={signer.publicKey ?? null} /> : null}

      {/* 1. Pagar pasaje: QR, or "Elegir unidad" when there is no camera / it fails. */}
      {screen === "pagar" ? (
        <Screen id="pagar" onClose={close}>
          {offline ? (
            <>
              <p className="note note--warn">Sin internet no se puede pagar en línea. Paga con un pago preparado en este teléfono.</p>
              <button className="btn btn--pay btn--block" type="button" onClick={() => setScreen("sin-internet")}>Pagar sin internet</button>
            </>
          ) : (
            <Scanner onClose={close} />
          )}
        </Screen>
      ) : null}

      {/* 2. Consultar pasajes: "Te quedan N pasajes · pagos sin internet: K". */}
      {screen === "consultar" ? (
        <Screen id="consultar" onClose={close}>
          {!signer.publicKey ? (
            <NeedWallet />
          ) : (
            <>
              <BalanceCard pass={pass} loading={loading} error={offline ? null : error} stale={stale} onRefresh={refresh} />
              {consultaText(pass?.fares, k) ? <p className="consult" aria-live="polite">{consultaText(pass?.fares, k)}</p> : null}
              <div className="foot">
                <ConnectWallet compact />
              </div>
            </>
          )}
        </Screen>
      ) : null}

      {/* 3. Preparar pago sin internet: create/refresh the offline slots (needs internet once). */}
      {screen === "preparar" ? (
        <Screen id="preparar" onClose={close}>
          {!signer.publicKey ? (
            <NeedWallet />
          ) : offline ? (
            <p className="note note--warn">Para preparar tus pagos necesitas internet una vez. {off.kit ? `${offlineCountText(off.available.length)}.` : ""}</p>
          ) : (
            <OfflinePanel signer={signer} off={off} onUseDevice={enableDevice} />
          )}
        </Screen>
      ) : null}

      {/* 4. Pagar sin internet: sign on the phone, deliver by ONE SMS or a signed QR the driver scans. */}
      {screen === "sin-internet" ? (
        <Screen id="sin-internet" onClose={close}>
          {off.kit && off.available.length > 0 ? (
            <>
              <p className="muted small center">{offlineCountText(off.available.length)}</p>
              <Scanner
                onClose={close}
                units={off.kit.units.map((u) => ({ name: u.name, route: u.route }))}
                onUnit={(u) => { setScreen(null); setOfflineUnit(u); }}
                sub="La cámara funciona sin datos."
              />
            </>
          ) : !signer.publicKey && !off.kit ? (
            <NeedWallet />
          ) : (
            <>
              <p className="note note--warn">
                {signer.kind === "coco"
                  ? "Coco necesita internet. Para pagar sin datos abre Pasaje en el navegador de tu teléfono y prepara tus pagos antes."
                  : off.kit
                    ? "Ya usaste todos tus pagos sin internet. Conéctate una vez para renovarlos."
                    : "No preparaste pagos sin internet en este teléfono. Hazlo antes de salir, con datos."}
              </p>
              {signer.kind !== "coco" && !offline ? (
                <button className="btn btn--secondary btn--block" type="button" onClick={() => setScreen("preparar")}>Preparar pago sin internet</button>
              ) : null}
            </>
          )}
        </Screen>
      ) : null}

      {/* 5. Comprar plan: 5 USDC = 25 pasajes (Coco USDC inside Coco Wallet). */}
      {screen === "comprar" ? (
        signer.publicKey && !offline ? (
          <BuySheet signer={signer} cluster={health.state === "up" ? health.data.cluster : ""} onClose={() => { close(); void refresh(); }} onBought={() => setTimeout(() => void refresh(), 6000)} />
        ) : (
          <Screen id="comprar" onClose={close}>
            {offline ? <p className="note note--warn">Para comprar un plan necesitas internet.</p> : <NeedWallet />}
          </Screen>
        )
      ) : null}

      {offlineUnit && off.kit && off.signingKey ? (
        <OfflinePay unitName={offlineUnit} kit={off.kit} available={off.available} signingKey={off.signingKey} onConsume={off.consume} onClose={() => setOfflineUnit(null)} />
      ) : null}

      <SoporteBubble owner={signer.publicKey} />
    </main>
  );
}
