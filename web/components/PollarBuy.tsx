"use client";
// "Entrar con correo o Google" (Pollar). One button runs: login -> Pollar Solana wallet -> test kit -> order on the
// pollar rail (credited to THIS phone's Pasaje key) -> sendPayment -> confirm on Solana. Loaded with ssr:false.
import "@pollar/react/styles.css";
import { useEffect, useRef, useState } from "react";
import { PollarProvider, addressForChain, usePollar } from "@pollar/react";
import { API_BASE, FAUCET_BASE } from "@/lib/config";
import { POLLAR_FARES, POLLAR_KEY, outcomeHash, paymentParams, stepText, type PollarOrder, type PollarStep } from "@/lib/pollar";
import { explorerTx } from "@/lib/format";
import { messageFor, PasajeError, userError } from "@/lib/errors";

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = (await r.json().catch(() => ({}))) as T & { error?: string; message?: string };
  // the API's code maps to plain Spanish in messageFor; its raw message never reaches the screen
  if (!r.ok) throw new PasajeError("http", String(j.error || `HTTP_${r.status}`), String(j.message || ""), r.status);
  return j;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function Flow({ owner, onDone }: { owner: string; onDone: () => void }) {
  const { isAuthenticated, wallets, createWallet, openLoginModal, sendPayment, logout } = usePollar();
  const sol = addressForChain(wallets, "SOLANA") as string | null | undefined;
  const [step, setStep] = useState<PollarStep>("login");
  const [err, setErr] = useState<string | null>(null);
  const [tx, setTx] = useState<string | null>(null);
  const running = useRef(false);

  useEffect(() => {
    if (!isAuthenticated) { setStep("login"); return; }
    if (!sol) {
      setStep("wallet");
      createWallet().catch(() => setErr("No se pudo crear tu billetera en Pollar. Cierra y vuelve a intentar."));
    }
  }, [isAuthenticated, sol, createWallet]);

  async function run() {
    if (!sol || running.current) return;
    running.current = true;
    setErr(null);
    try {
      setStep("kit");
      const st = await fetch(`${FAUCET_BASE}/claim/${sol}`).then((r) => r.json()).catch(() => null);
      if (!st?.claimed) await postJson(`${FAUCET_BASE}/claim`, { owner: sol }).catch(() => null);
      setStep("pay");
      const order = await postJson<PollarOrder>(`${API_BASE}/rails/pollar/order`, { owner, kind: 0, fares: POLLAR_FARES });
      const out = outcomeHash(await sendPayment(paymentParams(order)));
      // Pollar's own wording can be technical: only the cosign notice (ours, plain Spanish) is shown as is
      if ("error" in out) throw out.error.startsWith("Pollar pide") ? userError(out.error) : new Error(out.error);
      setTx(out.hash);
      setStep("confirm");
      let last: unknown = null;
      for (let i = 0; i < 20; i++) {
        try { await postJson(`${API_BASE}/rails/pollar/confirm`, { order_id: order.id, signature: out.hash }); last = null; break; }
        catch (e) { last = e; await sleep(3000); }
      }
      if (last) throw last;
      setStep("done");
      onDone();
    } catch (e) {
      setErr(messageFor(e, "compra"));
    } finally {
      running.current = false;
    }
  }

  return (
    <div className="pollar">
      <p className="small"><b>{stepText(step)}</b></p>
      {!isAuthenticated ? (
        <button className="btn btn--pay btn--block" type="button" onClick={() => openLoginModal()}>Entrar con correo o Google</button>
      ) : step === "done" ? null : (
        <button className="btn btn--pay btn--block" type="button" onClick={run} disabled={!sol || step === "kit" || step === "pay" || step === "confirm"}>
          {step === "kit" || step === "pay" || step === "confirm" ? "Procesando…" : `Comprar ${POLLAR_FARES} pasajes con Pollar`}
        </button>
      )}
      {sol ? <p className="muted small">Tu billetera Pollar: {sol.slice(0, 4)}…{sol.slice(-4)} · devnet</p> : null}
      {tx ? <p className="muted small"><a href={explorerTx(tx)} target="_blank" rel="noopener">Ver el pago en Solana</a></p> : null}
      {err ? <p className="note note--bad small" role="alert">{err}</p> : null}
      {isAuthenticated ? <button className="btn btn--ghost btn--small" type="button" onClick={() => void logout()}>Salir de Pollar</button> : null}
    </div>
  );
}

export default function PollarBuy({ owner, onDone }: { owner: string; onDone: () => void }) {
  return (
    <PollarProvider client={{ apiKey: POLLAR_KEY }}>
      <Flow owner={owner} onDone={onDone} />
    </PollarProvider>
  );
}
