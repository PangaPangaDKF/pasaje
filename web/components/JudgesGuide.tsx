"use client";
// /jueces: the whole product in ~1 minute for a judge. Live state from the chain (GET /pass) decides the current step.
import Link from "next/link";
import { useEffect, useState } from "react";
import { useSigner } from "./useSigner";
import { usePass } from "./usePass";
import { useApiHealth } from "./useHealth";
import { ConnectWallet } from "./ConnectWallet";
import { ClaimCard } from "./ClaimCard";
import { StatusBanners } from "./StatusBanners";
import { FAUCET_BASE } from "@/lib/config";
import { currentStep, stepsFor } from "@/lib/judges";
import { readTestMode } from "@/lib/test-mode";

export function JudgesGuide() {
  const signer = useSigner();
  const health = useApiHealth();
  const { pass, refresh } = usePass(signer.publicKey);
  const [kit, setKit] = useState(false);
  const [testMode, setTestMode] = useState(false);
  useEffect(() => setTestMode(readTestMode()), []);
  useEffect(() => {
    if (!signer.publicKey || !FAUCET_BASE) return;
    fetch(`${FAUCET_BASE}/claim/${signer.publicKey}`).then((r) => r.json()).then((j) => setKit(!!j.claimed), () => {});
  }, [signer.publicKey]);
  useEffect(() => {
    if (!signer.publicKey) return;
    void refresh();
    const t = setInterval(() => void refresh(), 8000);
    return () => clearInterval(t);
  }, [signer.publicKey, refresh]);

  const fares = Number(pass?.fares ?? 0);
  const step = currentStep({ connected: !!signer.publicKey, kitClaimed: kit, fares, paid: Number(pass?.rides_total ?? 0) > 0 }, testMode);
  const cluster = health.state === "up" ? health.data.cluster : "";

  return (
    <main className="page">
      <header className="topbar"><span className="brand">Pasaje · prueba para jueces</span><span className="chip">{cluster || "…"}</span></header>
      <StatusBanners api={health} />
      <p className="muted">Pasaje: pagas el pasaje del autobús con un toque (o sin internet, por SMS) y el chofer lo ve al instante. Todo en Solana devnet; el pasajero no necesita SOL.</p>
      {signer.publicKey ? <p className="consult" aria-live="polite">Te quedan {fares} pasajes · viajes pagados: {pass?.rides_total ?? 0}</p> : null}
      <ol className="judge">
        {stepsFor(testMode).map((s) => (
          <li key={s.id} className={`judge__step ${s.id === step ? "judge__step--on" : ""}`}>
            <h2>{s.title}</h2>
            <p className="muted small">{s.text}</p>
            {s.id === step && s.id === "entrar" ? <ConnectWallet /> : null}
            {s.id === step && s.id === "kit" ? <ClaimCard owner={signer.publicKey} kind={signer.kind} cluster={cluster} onClaimed={() => { setKit(true); void refresh(); }} /> : null}
            {s.id === step && s.id === "comprar" ? <Link className="btn btn--pay btn--block" href="/?comprar=1">{testMode ? "Comprar plan" : "Comprar plan con Pollar"}</Link> : null}
            {s.id === step && s.id === "pagar" ? (
              <>
                <Link className="btn btn--pay btn--block" href="/pagar/14">Pagar Unidad 14</Link>
                <a className="btn btn--secondary btn--block" href="/chofer/14" target="_blank" rel="noopener">Abrir la pantalla del chofer</a>
              </>
            ) : null}
            {s.id === step && s.id === "listo" ? (
              <>
                <a className="btn btn--pay btn--block" href="/chofer/14" target="_blank" rel="noopener">Abrir la pantalla del chofer</a>
                <Link className="btn btn--secondary btn--block" href="/">Ir a Pasaje</Link>
              </>
            ) : null}
          </li>
        ))}
      </ol>
      <p className="muted small center">Código: github.com/PangaPangaDKF/pasaje · programa 27kAs8…dTHn (devnet)</p>
    </main>
  );
}
