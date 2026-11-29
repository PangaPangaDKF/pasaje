"use client";
// "Comprar plan" (owner 2026-11-28: Pasaje is NOT self-custody):
//  - this phone's fare key ("device") -> ONLY the Pollar block (email/Google, Pollar wallet pays, fares credited here);
//  - a connected external wallet -> a note + "Entrar con correo o Google" (disconnects it, opens Pollar);
//  - Coco -> the Coco buy below; while the real Coco rail is off (it would need real USDC on Polygon) and the API enables
//    the devnet demo (COCO_DEMO_CREDIT=1), ONE button gives a free devnet test plan to the Coco EOA instead.
// The plan buttons that buy with the user's own USDC exist ONLY in the hidden test mode (?modo=prueba):
//  - test mode: the device key signs the API's tx (fee payer = relayer, 0 SOL) -> /pay/submit;
//  - Coco: USDC transfer of the EXACT quoted amount to the rail's deposit address via MiniApp.sendTransaction, then the
//    API's watcher credits the plan on Solana. If the API does not expose the Coco rail (or its network is not one Coco
//    can send on), the sheet says "próximamente" honestly.
import { useEffect, useState } from "react";
import { API_BASE } from "@/lib/config";
import { pasajeApi, type BuyOrder, type CocoOrder, type Rail } from "@/lib/api";
import { PLANS, railChoices, DEFAULT_RAIL, COCO_RAIL } from "@/lib/plans";
import { planSummary, explorerTx, clusterLabel, shortAddr } from "@/lib/format";
import { FAUCET_BASE } from "@/lib/config";
import { messageFor, PasajeError, userError } from "@/lib/errors";
import { readTestMode } from "@/lib/test-mode";
import { usePollarEntry } from "./ConnectWallet";
import { COCO_CHAINS, cocoBuyStatus, cocoDemoOffer, cocoErrorText, erc20TransferData, usdcExact } from "@/lib/coco";
import type { Signer } from "./useSigner";
import dynamic from "next/dynamic";
import { pollarEnabled } from "@/lib/pollar";

const PollarBuy = dynamic(() => import("./PollarBuy"), { ssr: false, loading: () => <p className="muted small">Cargando Pollar…</p> });

type Order = { rail: "solana"; o: BuyOrder } | { rail: "coco"; o: CocoOrder };
type Step =
  | { s: "plans" }
  | { s: "quoting"; fares: number }
  | { s: "review"; order: Order }
  | { s: "signing"; order: Order; label: string }
  | { s: "done"; order: Order; sig?: string; simulated?: boolean; pending?: boolean; evmHash?: string }
  | { s: "error"; msg: string }
  | { s: "demo-working" }
  | { s: "demo-done"; fares: number; sig: string | null; simulated: boolean; duplicate: boolean; cluster: string };

const fares = (o: Order) => (o.rail === "solana" ? o.o.fares : o.o.quote.fares);

/** Local chain only: the demo faucet gives the phone's wallet 10 test USDC (nothing like this exists on devnet). */
function LocalFaucet({ owner }: { owner: string }) {
  const [st, setSt] = useState<{ s: "idle" | "working" } | { s: "ok" | "error"; text: string }>({ s: "idle" });
  async function ask() {
    setSt({ s: "working" });
    try {
      const r = await fetch(`${FAUCET_BASE}/faucet`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ owner }) });
      const j = (await r.json().catch(() => ({}))) as { usdc?: string; message?: string; error?: string };
      if (!r.ok) throw new Error(j.message || j.error || `HTTP ${r.status}`);
      setSt({ s: "ok", text: `Listo: tienes ${j.usdc ?? "10"} USDC de prueba (red local).` });
    } catch (e) {
      setSt({ s: "error", text: "No se pudo enviar el USDC de prueba. Intenta de nuevo." });
    }
  }
  return (
    <div className="faucet">
      <button className="btn btn--ghost btn--block" type="button" disabled={st.s === "working"} onClick={ask}>
        {st.s === "working" ? "Enviando…" : "Recibir 10 USDC de prueba (red local)"}
      </button>
      {st.s === "ok" || st.s === "error" ? <p className={`note ${st.s === "ok" ? "note--ok" : "note--bad"}`}>{st.text}</p> : null}
    </div>
  );
}

export function BuySheet({ signer, cluster = "", onClose, onBought }: { signer: Signer; cluster?: string; onClose: () => void; onBought: () => void }) {
  const [step, setStep] = useState<Step>({ s: "plans" });
  const [rails, setRails] = useState<Rail[] | null>(null);
  const [railsErr, setRailsErr] = useState<string | null>(null);
  const api = pasajeApi(API_BASE);
  const inCoco = signer.kind === "coco";
  const [testMode, setTestMode] = useState(false);
  useEffect(() => setTestMode(readTestMode()), []);
  const enterPollar = usePollarEntry();
  // the UI may buy with plan buttons only inside Coco, or in the hidden test mode
  const planButtons = inCoco || testMode;

  useEffect(() => {
    api.rails().then((r) => setRails(r.rails), (e) => setRailsErr(messageFor(e, "carga")));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const preferred = inCoco ? COCO_RAIL : DEFAULT_RAIL;
  const choices = rails ? railChoices(rails, preferred) : [];
  const coco = cocoBuyStatus(rails?.find((r) => r.id === COCO_RAIL));
  const canBuy = inCoco ? coco.ok : choices.find((c) => c.id === DEFAULT_RAIL)?.selectable ?? false;
  const demo = inCoco ? cocoDemoOffer(rails?.find((r) => r.id === COCO_RAIL)) : { show: false, fares: 0 };

  async function demoCredit() {
    if (!signer.publicKey || !inCoco) return;
    setStep({ s: "demo-working" });
    try {
      const r = await api.cocoDemoCredit(signer.publicKey);
      setStep({ s: "demo-done", fares: r.fares, sig: r.signature, simulated: r.simulated, duplicate: r.duplicate, cluster: r.cluster || cluster });
      onBought();
    } catch (e) {
      setStep({ s: "error", msg: messageFor(e, "compra") });
    }
  }

  async function choose(n: number) {
    if (!signer.publicKey || !planButtons) return;
    setStep({ s: "quoting", fares: n });
    try {
      const order: Order = inCoco ? { rail: "coco", o: await api.cocoOrder(signer.publicKey, n) } : { rail: "solana", o: await api.buyIntent(signer.publicKey, n) };
      setStep({ s: "review", order });
    } catch (e) {
      setStep({ s: "error", msg: messageFor(e, "compra") });
    }
  }

  async function sign(order: Order) {
    try {
      if (order.rail === "solana") {
        if (!testMode) throw userError("Para comprar tu plan entra con correo o Google.");
        setStep({ s: "signing", order, label: "Firma en tu billetera…" });
        if (!order.o.next.startsWith("sign")) throw userError("El servicio que paga la comisión no está disponible. No se cobró nada.");
        const signed = await signer.signTx(order.o.tx);
        setStep({ s: "signing", order, label: "Enviando a Solana…" });
        const r = await api.submit(signed);
        setStep({ s: "done", order, sig: r.signature, simulated: r.simulated });
        onBought();
        return;
      }
      const chainId = COCO_CHAINS[order.o.network];
      if (!chainId) throw new PasajeError("http", "RAIL_DISABLED", `la red ${order.o.network} no está en Coco`);
      setStep({ s: "signing", order, label: "Confirma el pago en Coco…" });
      const { MiniApp } = await import("@cocowallet/miniapp-sdk");
      let hash: string;
      try {
        ({ hash } = await MiniApp.sendTransaction({ to: order.o.token, data: erc20TransferData(order.o.pay_to, order.o.amount_units), value: "0x0", chainId, requiredFunds: { token: "USDC", amount: usdcExact(order.o.amount_units) } }));
      } catch (e) {
        const { code, text } = cocoErrorText(e);
        throw new PasajeError(code === "USER_REJECTED" ? "rejected" : "wallet", code, text);
      }
      MiniApp.recordTransaction({ txHash: hash, amount: Number(order.o.amount_units) / 1e6, tokenSymbol: "USDC", chainId, comment: `Pasaje: ${fares(order)} pasajes` }).catch(() => {});
      setStep({ s: "signing", order, label: "Pago enviado. Acreditando tus pasajes en Solana…" });
      // The API watcher needs confirmations; poll the order up to ~90 s, then show it as pending (honest).
      for (let i = 0; i < 18; i++) {
        await new Promise((r) => setTimeout(r, 5000));
        const st = await api.orderStatus(COCO_RAIL, order.o.id).catch(() => null);
        if (st && /credited|done|confirmed/i.test(st.status)) {
          setStep({ s: "done", order, evmHash: hash });
          onBought();
          return;
        }
      }
      setStep({ s: "done", order, evmHash: hash, pending: true });
    } catch (e) {
      setStep({ s: "error", msg: messageFor(e, "compra") });
    }
  }

  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-label="Comprar plan">
      <div className="sheet__panel">
        <div className="sheet__head">
          <h2>Comprar plan</h2>
          <button className="icon-btn" type="button" onClick={onClose} aria-label="Cerrar">✕</button>
        </div>

        {(step.s === "plans" || step.s === "quoting") && !planButtons ? (
          signer.kind === "device" ? (
            pollarEnabled() && signer.publicKey ? (
              <>
                <p className="muted small">Entra con tu correo o Google: se crea tu billetera Pollar, recibes el kit de prueba y pagas el plan. Los pasajes quedan en este teléfono.</p>
                <PollarBuy owner={signer.publicKey} onDone={onBought} />
              </>
            ) : (
              <p className="note note--warn">La compra con correo o Google no está disponible ahora mismo. Intenta más tarde.</p>
            )
          ) : (
            <>
              <p className="note note--warn">Para comprar tu plan entra con correo o Google.</p>
              <button className="btn btn--pay btn--block" type="button" onClick={() => void enterPollar()}>Entrar con correo o Google</button>
            </>
          )
        ) : null}

        {(step.s === "plans" || step.s === "demo-working") && demo.show ? (
          <>
            <p className="muted small">Prueba Pasaje sin dinero real: te damos un plan de prueba en la red de pruebas de Solana (devnet) y pagas tus pasajes firmando con Coco.</p>
            <button className="btn btn--primary btn--block btn--big" type="button" disabled={step.s === "demo-working"} onClick={() => void demoCredit()}>
              {step.s === "demo-working" ? "Acreditando en Solana…" : "Recibir plan de prueba gratis (devnet)"}
            </button>
          </>
        ) : null}

        {step.s === "demo-done" ? (
          <div className="done">
            <div className="check" aria-hidden="true">✓</div>
            <p className="done__title">{step.duplicate ? "Ya tienes tu plan de prueba" : "¡Plan de prueba listo!"}</p>
            <p className="muted">+{step.fares} pasajes · {clusterLabel(step.cluster)}</p>
            {step.simulated ? (
              <p className="note note--demo">Modo demo: transacción simulada, no va a devnet.</p>
            ) : step.sig ? (
              <>
                <p className="muted small mono" data-testid="tx-signature" title={step.sig}>tx {shortAddr(step.sig)} · {clusterLabel(step.cluster)}</p>
                <a className="link" href={explorerTx(step.sig, step.cluster)} target="_blank" rel="noreferrer">Ver en el explorador ({clusterLabel(step.cluster)}) ↗</a>
              </>
            ) : null}
            <p className="muted small">Sin dinero real. Ahora paga un pasaje: Coco firma y Solana verifica la firma.</p>
            <button className="btn btn--primary btn--block" type="button" onClick={onClose}>Listo</button>
          </div>
        ) : null}

        {(step.s === "plans" || step.s === "quoting") && planButtons && !demo.show ? (
          <>
            <div className="plans">
              {PLANS.map((p) => (
                <button key={p.fares} type="button" className="plan plan--featured" disabled={step.s === "quoting" || !canBuy} onClick={() => choose(p.fares)}>
                  <span className="plan__label">{p.label}</span>
                  <span className="plan__n">{p.fares} <small>pasajes</small></span>
                  <span className="plan__price">{p.advertised}</span>
                  <span className="plan__hint">{step.s === "quoting" && step.fares === p.fares ? "Cotizando…" : p.hint}</span>
                </button>
              ))}
            </div>
            <p className="muted small">El monto exacto lo calcula Solana con la tasa del día y lo ves antes de firmar.</p>
            {signer.kind === "device" && pollarEnabled() && signer.publicKey ? (
              <>
                <h3 className="sheet__sub">Sin billetera: entra con correo o Google</h3>
                <PollarBuy owner={signer.publicKey} onDone={onBought} />
              </>
            ) : null}
            {FAUCET_BASE && cluster === "localnet" && signer.kind !== "coco" && signer.publicKey ? <LocalFaucet owner={signer.publicKey} /> : null}
            {inCoco && !coco.ok && rails ? <p className="note note--warn">{coco.why}</p> : null}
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
            const q = step.order.o.quote;
            const sum = planSummary(q);
            const total = step.order.rail === "coco" ? usdcExact(step.order.o.amount_units).replace(".", ",") : sum.total;
            return (
              <>
                <div className="quote">
                  <p className="quote__big">{fares(step.order)} pasajes</p>
                  <p className="quote__total">{total} USDC</p>
                  <p className="muted">
                    {sum.perFare} USDC por pasaje · equivale a <b>{sum.perFareBs} Bs</b> por pasaje
                  </p>
                  {step.order.rail === "coco" ? (
                    <p className="muted small">Pagas con tu USDC de Coco ({step.order.o.network}). {step.order.o.aviso ?? ""}</p>
                  ) : (
                    <p className="muted small">Comisión de red: la paga Pasaje (tú necesitas 0 SOL).</p>
                  )}
                </div>
                <button className="btn btn--primary btn--block btn--big" type="button" disabled={step.s === "signing"} onClick={() => sign(step.order)}>
                  {step.s === "signing" ? step.label : `${step.order.rail === "coco" ? "Pagar con Coco" : "Firmar y pagar"} ${total} USDC`}
                </button>
                <button className="btn btn--ghost btn--block" type="button" disabled={step.s === "signing"} onClick={() => setStep({ s: "plans" })}>Volver</button>
              </>
            );
          })()
        ) : null}

        {step.s === "done" ? (
          <div className="done">
            <div className={`check ${step.pending ? "check--wait" : ""}`} aria-hidden="true">{step.pending ? "…" : "✓"}</div>
            <p className="done__title">{step.pending ? "Pago enviado" : "¡Plan comprado!"}</p>
            <p className="muted">{step.pending ? `Tus ${fares(step.order)} pasajes aparecen cuando Solana confirme el depósito.` : `+${fares(step.order)} pasajes`}</p>
            {step.evmHash ? <p className="muted small mono">tx Coco: {step.evmHash.slice(0, 10)}…</p> : null}
            {step.simulated ? (
              <p className="note note--demo">Modo demo: transacción simulada{step.sig ? ` (tx local ${step.sig.slice(0, 8)}…)` : ""}, no va a devnet.</p>
            ) : step.sig ? (
              <>
                <p className="muted small mono" data-testid="tx-signature" title={step.sig}>tx {shortAddr(step.sig)} · {clusterLabel(cluster)}</p>
                <a className="link" href={explorerTx(step.sig, cluster)} target="_blank" rel="noreferrer">Ver en el explorador ({clusterLabel(cluster)}) ↗</a>
              </>
            ) : null}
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
