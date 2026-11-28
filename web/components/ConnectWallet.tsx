"use client";
// "Entrar" (owner 2026-11-28): Pasaje is NOT self-custody. Riders enter ONLY with Pollar (email / Google; it turns on
// this phone's fare key and opens the buy flow) or Coco Wallet. No Phantom / Solflare / wallet-adapter buttons here.
// The old "Probar sin billetera" stays only in the hidden test mode (?modo=prueba, lib/test-mode.ts).
import { useEffect, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { useSigner, useSignerCtx } from "./useSigner";
import { shortAddr } from "@/lib/format";
import { pollarEnabled } from "@/lib/pollar";
import { readTestMode } from "@/lib/test-mode";

const COCO_LINK = process.env.NEXT_PUBLIC_COCO_MINIAPP_LINK || "";

/** Turn on this phone's fare key and open the Pollar buy sheet (also used when a wallet was already connected). */
export function usePollarEntry() {
  const { enableDevice } = useSignerCtx();
  const { connected, disconnect } = useWallet();
  return async () => {
    if (connected) await disconnect().catch(() => {});
    enableDevice();
    setTimeout(() => { window.location.href = "/?comprar=1"; }, 50);
  };
}

export function ConnectWallet({ compact = false }: { compact?: boolean }) {
  const signer = useSigner();
  const { enableDevice, disableDevice, coco, relinkCoco } = useSignerCtx();
  const { connected, wallet, disconnect } = useWallet();
  const enterPollar = usePollarEntry();
  const [testMode, setTestMode] = useState(false);
  useEffect(() => setTestMode(readTestMode()), []);

  if (coco.state === "detecting") return <p className="muted small">Conectando con Coco Wallet…</p>;
  if (signer.kind === "coco") {
    return (
      <div className="wallet-row">
        <span className="chip chip--coco">Coco Wallet · {shortAddr(signer.publicKey!)}</span>
      </div>
    );
  }
  if (signer.kind === "device") {
    return (
      <div className="wallet-col">
        <div className="wallet-row">
          <span className="chip chip--device">Pasajes de este teléfono · {shortAddr(signer.publicKey!)}</span>
          <button className="btn btn--ghost btn--small" type="button" onClick={disableDevice}>Salir</button>
        </div>
        {!compact ? <p className="muted small">Tus pasajes quedan guardados en este teléfono (red de prueba).</p> : null}
      </div>
    );
  }
  if (connected || signer.kind === "wallet") {
    // someone who connected a wallet before (autoConnect): it may still pay fares, but plans are bought with Pollar
    return (
      <div className="wallet-col">
        <div className="wallet-row">
          <span className="chip chip--device">{signer.label ?? wallet?.adapter.name ?? "Billetera"} · {signer.publicKey ? shortAddr(signer.publicKey) : "conectada"}</span>
          <button className="btn btn--ghost btn--small" type="button" onClick={() => void disconnect()}>Salir</button>
        </div>
      </div>
    );
  }

  // not connected: only Pollar and Coco (+ the hidden test path)
  return (
    <div className={`wallet-col ${compact ? "wallet-col--compact" : ""}`}>
      {coco.state === "error" ? (
        <>
          <p className="note note--warn">{coco.error ?? "Estás en Coco pero no respondió. Cierra y vuelve a abrir Pasaje en Coco."}</p>
          {coco.smartAccount ? (
            <button className="btn btn--ghost btn--block" type="button" onClick={relinkCoco}>Vincular Coco de nuevo</button>
          ) : null}
        </>
      ) : null}
      {pollarEnabled() ? (
        <button className="btn btn--pay btn--block" type="button" onClick={() => void enterPollar()}>
          Entrar con correo o Google
        </button>
      ) : null}
      {COCO_LINK ? <a className="btn btn--secondary btn--block" href={COCO_LINK} rel="noopener">Entrar con Coco Wallet</a> : null}
      {!pollarEnabled() && !COCO_LINK ? <p className="note note--warn">La entrada con correo o Google no está disponible ahora mismo. Intenta más tarde.</p> : null}
      {!compact && pollarEnabled() ? <p className="muted small center">Sin instalar nada y sin contraseñas: tu correo es tu cuenta.</p> : null}
      {testMode ? (
        <button className="btn btn--ghost btn--block" type="button" onClick={enableDevice}>
          Probar sin billetera (modo prueba)
        </button>
      ) : null}
    </div>
  );
}
