"use client";
// "Comprar plan": choose a COUNT, the API quotes it from the chain (BCV rate), the wallet signs, the relayer pays the fee.
import { useEffect, useState } from "react";
import { API_BASE } from "@/lib/config";
import { pasajeApi, type BuyOrder, type Rail } from "@/lib/api";
import { PLANS, railChoices, DEFAULT_RAIL } from "@/lib/plans";
import { planSummary, explorerTx } from "@/lib/format";
import { messageFor } from "@/lib/errors";
import type { Signer } from "./useSigner";

type Step = { s: "plans" } | { s: "quoting"; fares: number } | { s: "review"; order: BuyOrder } | { s: "signing"; order: BuyOrder } | { s: "done"; order: BuyOrder; sig?: string; simulated?: boolean } | { s: "error"; msg: string };

export function BuySheet({ signer, onClose, onBought }: { signer: Signer; onClose: () => void; onBought: () => void }) {
  const [step, setStep] = useState<Step>({ s: "plans" });
  const [rails, setRails] = useState<Rail[] | null>(null);
  const [railsErr, setRailsErr] = useState<string | null>(null);
  const api = pasajeApi(API_BASE);

  useEffect(() => {
    api.rails().then((r) => setRails(r.rails), (e) => setRailsErr(messageFor(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function choose(fares: number) {
    if (!signer.publicKey) return;
    setStep({ s: "quoting", fares });
    try {
      setStep({ s: "review", order: await api.buyOrder(signer.publicKey, fares) });
    } catch (e) {
      setStep({ s: "error", msg: messageFor(e) });
    }
  }

  async function sign(order: BuyOrder) {
    setStep({ s: "signing", order });
    try {
      if (!order.next.startsWith("sign, then POST /pay/submit")) throw new Error("El relayer no está configurado; esta compra necesitaría SOL para la comisión. No se cobró nada.");
      const signed = await signer.signTx(order.tx);
      const r = await api.submit(signed);
      setStep({ s: "done", order, sig: r.signature, simulated: r.simulated });
      onBought();
    } catch (e) {
      setStep({ s: "error", msg: messageFor(e) });
    }
  }

  const choices = rails ? railChoices(rails) : [];
  const directOk = choices.find((c) => c.id === DEFAULT_RAIL)?.selectable ?? false;

  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-label="Comprar plan">
      <div className="sheet__panel">
        <div className="sheet__head">
          <h2>Comprar plan</h2>
          <button className="icon-btn" type="button" onClick={onClose} aria-label="Cerrar">✕</button>
        </div>

        {step.s === "plans" || step.s === "quoting" ? (
          <>
            <p className="muted">Elige cuántos pasajes quieres. El precio lo fija la tasa BCV en Solana al momento de comprar.</p>
            <div className="plans">
              {PLANS.map((p) => (
                <button key={p.fares} type="button" className={`plan ${"featured" in p && p.featured ? "plan--featured" : ""}`} disabled={step.s === "quoting" || !directOk} onClick={() => choose(p.fares)}>
                  <span className="plan__n">{p.fares}</span>
                  <span className="plan__label">pasajes · {p.label}</span>
                  <span className="plan__hint">{step.s === "quoting" && step.fares === p.fares ? "Cotizando…" : p.hint}</span>
                </button>
              ))}
            </div>
            <h3 className="sheet__sub">Cómo pagas</h3>
            {railsErr ? <p className="note note--bad">{railsErr}</p> : null}
            <ul className="rails">
              {choices.map((c) => (
                <li key={c.id} className={`rail ${c.selectable ? "rail--on" : "rail--off"}`}>
                  <span className="rail__radio" aria-hidden="true">{c.selectable ? "●" : "○"}</span>
                  <span className="rail__label">{c.label}</span>
                  <span className={`badge ${c.selectable ? "badge--ok" : ""}`}>{c.badge}</span>
                </li>
              ))}
            </ul>
          </>
        ) : null}

        {step.s === "review" || step.s === "signing" ? (
          (() => {
            const sum = planSummary(step.order.quote);
            return (
              <>
                <div className="quote">
                  <p className="quote__big">{step.order.fares} pasajes</p>
                  <p className="quote__total">{sum.total} USDC</p>
                  <p className="muted">
                    {sum.perFare} USDC por pasaje · equivale a <b>{sum.perFareBs} Bs</b> por pasaje a la tasa BCV
                  </p>
                  <p className="muted small">Comisión de red: la paga Pasaje (tú necesitas 0 SOL).</p>
                </div>
                <button className="btn btn--primary btn--block btn--big" type="button" disabled={step.s === "signing"} onClick={() => sign(step.order)}>
                  {step.s === "signing" ? "Firmando…" : `Firmar y pagar ${sum.total} USDC`}
                </button>
                <button className="btn btn--ghost btn--block" type="button" disabled={step.s === "signing"} onClick={() => setStep({ s: "plans" })}>Cambiar plan</button>
              </>
            );
          })()
        ) : null}

        {step.s === "done" ? (
          <div className="done">
            <div className="check" aria-hidden="true">✓</div>
            <p className="done__title">¡Plan comprado!</p>
            <p className="muted">+{step.order.fares} pasajes</p>
            {step.simulated ? <p className="note note--demo">Modo demo: transacción simulada, sin enlace al explorador.</p> : step.sig ? <a className="link" href={explorerTx(step.sig)} target="_blank" rel="noreferrer">Ver en el explorador (devnet) ↗</a> : null}
            <button className="btn btn--primary btn--block" type="button" onClick={onClose}>Listo</button>
          </div>
        ) : null}

        {step.s === "error" ? (
          <div className="done">
            <div className="check check--bad" aria-hidden="true">!</div>
            <p className="done__title">No se pudo comprar</p>
            <p className="note note--bad">{step.msg}</p>
            <button className="btn btn--primary btn--block" type="button" onClick={() => setStep({ s: "plans" })}>Intentar de nuevo</button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
