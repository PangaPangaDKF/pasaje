"use client";
// Pay one fare to a unit: confirmation card -> ONE tap -> wallet signs (fee payer = relayer, 0 SOL) -> /pay/submit.
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { API_BASE } from "@/lib/config";
import { pasajeApi, type UnitInfo } from "@/lib/api";
import { messageFor, PasajeError } from "@/lib/errors";
import { clusterLabel, explorerTx, pasajesText, shortAddr } from "@/lib/format";
import { useSigner } from "./useSigner";
import { usePass } from "./usePass";
import { useApiHealth, isSimulated } from "./useHealth";
import { StatusBanners } from "./StatusBanners";
import { ConnectWallet } from "./ConnectWallet";
import { SoporteBubble } from "./SoporteBubble";

type State =
  | { s: "ready" }
  | { s: "working"; label: string }
  | { s: "done"; unitName: string; faresAfter: string; sig?: string; simulated?: boolean; reference?: string }
  | { s: "error"; msg: string; needsPlan?: boolean };

export function PayFlow({ unitName }: { unitName: string }) {
  const health = useApiHealth();
  const signer = useSigner();
  const { pass, refresh } = usePass(signer.publicKey);
  const [unit, setUnit] = useState<UnitInfo | null>(null);
  const [unitErr, setUnitErr] = useState<string | null>(null);
  const [st, setSt] = useState<State>({ s: "ready" });
  const [confirm, setConfirm] = useState<{ status: string; simulated: boolean } | null>(null);
  const api = pasajeApi(API_BASE);

  const loadUnit = useCallback(() => {
    setUnitErr(null);
    pasajeApi(API_BASE).unit(unitName).then(setUnit, (e) => setUnitErr(messageFor(e, "carga")));
  }, [unitName]);
  useEffect(loadUnit, [loadUnit]);

  async function pay() {
    if (!signer.publicKey || !unit) return;
    try {
      setSt({ s: "working", label: "Preparando…" });
      if (signer.kind === "coco") {
        // "Coco signs, Solana verifies": Coco personal_signs the API's exact message; the API rebuilds the tx.
        const it = await api.payIntentEvm(unit.name, signer.publicKey, 1);
        setSt({ s: "working", label: "Firma en Coco…" });
        const signature = await signer.signMessage(it.message);
        setSt({ s: "working", label: "Enviando a Solana…" });
        const r = await api.payEvm(it.intent_id, signature);
        setSt({ s: "done", unitName: it.unit_name, faresAfter: r.fares_after ?? it.fares_after, sig: r.relayer?.signature, simulated: r.relayer?.simulated });
      } else {
        const intent = await api.payIntent(unit.name, signer.publicKey, 1);
        setSt({ s: "working", label: "Firma en tu billetera…" });
        const signed = await signer.signTx(intent.tx);
        setSt({ s: "working", label: "Enviando a Solana…" });
        const r = await api.submit(signed);
        setSt({ s: "done", unitName: intent.unit_name, faresAfter: intent.fares_after, sig: r.signature, simulated: r.simulated, reference: r.reference ?? intent.reference ?? intent.ref });
      }
      // The API caches account reads ~5 s: re-read after that so the balance shown is the chain's, not our guess.
      setTimeout(() => void refresh(), 6000);
    } catch (e) {
      const code = e instanceof PasajeError ? e.code : "";
      setSt({ s: "error", msg: messageFor(e), needsPlan: code === "NO_PASS" || code === "NOT_ENOUGH_FARES" });
    }
  }

  // Confirmation from the chain (GET /pay/status/:reference) when the API exposes it; otherwise the relayer's answer stands.
  const ref = st.s === "done" ? st.reference : undefined;
  useEffect(() => {
    if (!ref) return;
    let alive = true;
    (async () => {
      for (let i = 0; i < 15 && alive; i++) {
        try {
          const ps = await pasajeApi(API_BASE).payStatus(ref);
          if (!alive) return;
          setConfirm({ status: ps.status, simulated: ps.simulated === true || st.s === "done" && st.simulated === true });
          if (/confirmed|finalized|failed/.test(ps.status)) return;
        } catch (e) {
          if (e instanceof PasajeError && e.status === 404) return setConfirm(null); // endpoint not shipped yet
        }
        await new Promise((r) => setTimeout(r, 2000));
      }
    })();
    return () => {
      alive = false;
    };
  }, [ref]);

  const simulated = isSimulated(health);
  const cluster = health.state === "up" ? health.data.cluster : "";

  if (st.s === "done") {
    const left = pass && Number(pass.fares) <= Number(st.faresAfter) ? pass.fares : st.faresAfter;
    return (
      <main className="page page--success">
        <div className="success">
          <div className="check check--huge" aria-hidden="true">✓</div>
          <h1 className="success__title">¡Pasaje pagado!</h1>
          <p className="success__unit">{st.unitName}{unit?.route ? ` · ${unit.route}` : ""}</p>
          <p className="success__left">Te quedan <b>{pasajesText(left)}</b></p>
          {st.simulated ? (
            <p className="note note--demo">Modo demo: transacción simulada, no va a devnet{st.sig ? ` · tx local ${st.sig.slice(0, 8)}…` : ""}</p>
          ) : st.sig ? (
            <>
              <p className="muted small mono" data-testid="tx-signature" title={st.sig}>tx {shortAddr(st.sig)} · {clusterLabel(cluster)}</p>
              <a className="link" href={explorerTx(st.sig, cluster)} target="_blank" rel="noreferrer">Ver en el explorador ({clusterLabel(cluster)}) ↗</a>
            </>
          ) : (
            <p className="note note--warn">El relayer no devolvió la firma de la transacción.</p>
          )}
          {confirm ? (
            <p className={`chip ${/confirmed|finalized/.test(confirm.status) ? (confirm.simulated ? "chip--demo" : "chip--ok") : ""}`}>
              {/confirmed|finalized/.test(confirm.status)
                ? confirm.simulated
                  ? "Confirmado por el servidor demo (simulado)"
                  : "✓ Confirmado en Solana"
                : confirm.status === "failed"
                  ? "La red rechazó el pago"
                  : "Confirmando en Solana…"}
            </p>
          ) : null}
          <p className="muted small">El chofer recibe el aviso en su teléfono en segundos.</p>
          <Link className="btn btn--primary btn--block btn--big" href="/">Listo</Link>
        </div>
      </main>
    );
  }

  return (
    <main className="page">
      <header className="topbar">
        <Link href="/" className="brand">Pasaje</Link>
        <span className="chip">{clusterLabel(cluster)}</span>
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
          <p>Entra con correo o Google para pagar.</p>
          <ConnectWallet />
        </section>
      ) : (
        <section className="paybox">
          {pass ? <p className="muted center">Tienes {pasajesText(pass.fares)}</p> : null}
          <button className="btn btn--pay btn--block" type="button" disabled={!unit || !unit.active || st.s === "working"} onClick={pay}>
            {st.s === "working" ? st.label : "Pagar 1 pasaje"}
          </button>
          <p className="muted small center">Tu pasaje ya está pagado: no pagas nada más. Firma con {signer.label}.</p>
          {st.s === "error" ? (
            <div className="note note--bad" role="alert">
              {st.msg} {st.needsPlan ? <Link href="/?comprar=1" className="link">Comprar plan →</Link> : null}
            </div>
          ) : null}
        </section>
      )}
      <SoporteBubble owner={signer.publicKey} />
    </main>
  );
}
