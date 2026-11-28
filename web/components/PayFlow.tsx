"use client";
// Pay one fare to a unit: confirmation card -> ONE tap -> wallet signs (fee payer = relayer, 0 SOL) -> /pay/submit.
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { API_BASE } from "@/lib/config";
import { pasajeApi, type UnitInfo, type PayIntent } from "@/lib/api";
import { messageFor, PasajeError } from "@/lib/errors";
import { explorerTx, pasajesText } from "@/lib/format";
import { useSigner } from "./useSigner";
import { usePass } from "./usePass";
import { useApiHealth, isSimulated } from "./useHealth";
import { StatusBanners } from "./StatusBanners";
import { ConnectWallet } from "./ConnectWallet";

type State =
  | { s: "ready" }
  | { s: "working"; label: string }
  | { s: "done"; intent: PayIntent; sig?: string; simulated?: boolean }
  | { s: "error"; msg: string; needsPlan?: boolean };

export function PayFlow({ unitName }: { unitName: string }) {
  const health = useApiHealth();
  const signer = useSigner();
  const { pass, refresh } = usePass(signer.publicKey);
  const [unit, setUnit] = useState<UnitInfo | null>(null);
  const [unitErr, setUnitErr] = useState<string | null>(null);
  const [st, setSt] = useState<State>({ s: "ready" });
  const api = pasajeApi(API_BASE);

  const loadUnit = useCallback(() => {
    setUnitErr(null);
    pasajeApi(API_BASE).unit(unitName).then(setUnit, (e) => setUnitErr(messageFor(e)));
  }, [unitName]);
  useEffect(loadUnit, [loadUnit]);

  async function pay() {
    if (!signer.publicKey || !unit) return;
    try {
      setSt({ s: "working", label: "Preparando…" });
      const intent = await api.payIntent(unit.name, signer.publicKey, 1);
      setSt({ s: "working", label: "Firma en tu billetera…" });
      const signed = await signer.signTx(intent.tx);
      setSt({ s: "working", label: "Enviando a Solana…" });
      const r = await api.submit(signed);
      setSt({ s: "done", intent, sig: r.signature, simulated: r.simulated });
      // The API caches account reads ~5 s: re-read after that so the balance shown is the chain's, not our guess.
      setTimeout(() => void refresh(), 6000);
    } catch (e) {
      const code = e instanceof PasajeError ? e.code : "";
      setSt({ s: "error", msg: messageFor(e), needsPlan: code === "NO_PASS" || code === "NOT_ENOUGH_FARES" });
    }
  }

  const simulated = isSimulated(health);

  if (st.s === "done") {
    const left = pass && Number(pass.fares) <= Number(st.intent.fares_after) ? pass.fares : st.intent.fares_after;
    return (
      <main className="page page--success">
        <div className="success">
          <div className="check check--huge" aria-hidden="true">✓</div>
          <h1 className="success__title">¡Pasaje pagado!</h1>
          <p className="success__unit">{st.intent.unit_name}{unit?.route ? ` · ${unit.route}` : ""}</p>
          <p className="success__left">Te quedan <b>{pasajesText(left)}</b></p>
          {st.simulated ? (
            <p className="note note--demo">Modo demo: transacción simulada (no va a devnet).</p>
          ) : st.sig ? (
            <a className="link" href={explorerTx(st.sig)} target="_blank" rel="noreferrer">Ver en el explorador (devnet) ↗</a>
          ) : (
            <p className="note note--warn">El relayer no devolvió la firma de la transacción.</p>
          )}
          <p className="muted small">El chofer ya recibió el aviso en su teléfono.</p>
          <Link className="btn btn--primary btn--block btn--big" href="/">Listo</Link>
        </div>
      </main>
    );
  }

  return (
    <main className="page">
      <header className="topbar">
        <Link href="/" className="brand">Pasaje</Link>
        <span className="chip">devnet</span>
      </header>
      <StatusBanners api={health} />

      <section className="confirm">
        <span className="confirm__kicker">Vas a pagar</span>
        {unit ? (
          <>
            <h1 className="confirm__unit">{unit.name}</h1>
            <p className="confirm__route">{unit.route}</p>
            <p className="confirm__fare">1 pasaje</p>
            {!unit.active ? <p className="note note--bad">Esta unidad no está activa.</p> : null}
          </>
        ) : unitErr ? (
          <>
            <h1 className="confirm__unit">{unitName}</h1>
            <p className="note note--bad">{unitErr}</p>
            <button className="btn btn--ghost btn--small" type="button" onClick={loadUnit}>Reintentar</button>
          </>
        ) : (
          <h1 className="confirm__unit confirm__unit--muted">{unitName}…</h1>
        )}
      </section>

      {!signer.publicKey ? (
        <section className="card">
          <p>Conecta tu billetera para pagar.</p>
          <ConnectWallet allowDemo={simulated} />
        </section>
      ) : (
        <section className="paybox">
          {pass ? <p className="muted center">Tienes {pasajesText(pass.fares)}</p> : null}
          <button className="btn btn--pay btn--block" type="button" disabled={!unit || !unit.active || st.s === "working"} onClick={pay}>
            {st.s === "working" ? st.label : "Pagar 1 pasaje"}
          </button>
          <p className="muted small center">Tú no pagas comisión (0 SOL). Firma con {signer.label}.</p>
          {st.s === "error" ? (
            <div className="note note--bad" role="alert">
              {st.msg} {st.needsPlan ? <Link href="/?comprar=1" className="link">Comprar plan →</Link> : null}
            </div>
          ) : null}
        </section>
      )}
    </main>
  );
}
