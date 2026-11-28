"use client";
// "Entrar" (owner 2026-11-28). Phones' Chrome has no wallet extensions, so on a phone the main buttons open THIS page
// inside the wallet APP (Phantom / Solflare universal links; not installed = the store). Android Chrome can also use an
// installed wallet app through Mobile Wallet Adapter (the connect button). Inside Coco, Coco signs. After connecting,
// a clear "app de prueba: pon tu billetera en Devnet" note. No accounts, no passwords: the wallet IS the login.
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { useSigner, useSignerCtx } from "./useSigner";
import { shortAddr } from "@/lib/format";
import { pollarEnabled } from "@/lib/pollar";
import { DEVNET_STEPS, detectWalletEnv, walletBrowseLinks, type WalletEnv } from "@/lib/wallet-env";

const WalletMultiButton = dynamic(() => import("@solana/wallet-adapter-react-ui").then((m) => m.WalletMultiButton), { ssr: false });
const COCO_LINK = process.env.NEXT_PUBLIC_COCO_MINIAPP_LINK || "";

function DevnetNote({ wallet }: { wallet: string | null }) {
  return (
    <p className="note note--warn small">
      <b>App de prueba (devnet):</b> los USDC y SOL no tienen valor real. Pon tu billetera en <b>Devnet</b>.{" "}
      {wallet && DEVNET_STEPS[wallet] ? DEVNET_STEPS[wallet] : `${DEVNET_STEPS.Phantom} ${DEVNET_STEPS.Solflare}`}
    </p>
  );
}

export function ConnectWallet({ compact = false }: { compact?: boolean }) {
  const signer = useSigner();
  const { enableDevice, disableDevice, coco } = useSignerCtx();
  const { connected, wallet, disconnect } = useWallet();
  const [env, setEnv] = useState<WalletEnv | null>(null);
  const [here, setHere] = useState("");
  useEffect(() => {
    setEnv(detectWalletEnv(navigator.userAgent, window as unknown as Record<string, unknown>));
    setHere(window.location.href);
  }, []);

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
          <span className="chip chip--device">Billetera de este teléfono · {shortAddr(signer.publicKey!)}</span>
          <button className="btn btn--ghost btn--small" type="button" onClick={disableDevice}>Cambiar</button>
        </div>
        {!compact ? <p className="muted small">Billetera de prueba guardada solo en este navegador (devnet).</p> : null}
      </div>
    );
  }
  if (connected || signer.kind === "wallet") {
    // owner 2026-11-28: a connected wallet must LOOK connected (the adapter button said "Select Wallet" here)
    return (
      <div className="wallet-col">
        <div className="wallet-row">
          <span className="chip chip--device">{signer.label ?? wallet?.adapter.name ?? "Billetera"} · {signer.publicKey ? shortAddr(signer.publicKey) : "conectada"}</span>
          <button className="btn btn--ghost btn--small" type="button" onClick={() => void disconnect()}>Salir</button>
        </div>
        {!compact ? <DevnetNote wallet={wallet?.adapter.name ?? env?.inWalletBrowser ?? null} /> : null}
      </div>
    );
  }

  // not connected
  const phoneWithoutWallet = !!env && env.mobile && !env.injected;
  return (
    <div className={`wallet-col ${compact ? "wallet-col--compact" : ""}`}>
      {coco.state === "error" ? <p className="note note--warn">Estás en Coco pero no respondió: {coco.error}</p> : null}
      {phoneWithoutWallet && here ? (
        <>
          {walletBrowseLinks(here).map((l) => (
            <a key={l.id} className="btn btn--pay btn--block" href={l.href} rel="noopener">{l.label}</a>
          ))}
          {COCO_LINK ? <a className="btn btn--secondary btn--block" href={COCO_LINK} rel="noopener">Entrar con Coco Wallet</a> : null}
          {!compact ? <p className="muted small center">Abre Pasaje dentro de tu billetera. Si no la tienes, te lleva a instalarla (gratis).</p> : null}
          {env.android ? <WalletMultiButton>Usar una billetera instalada</WalletMultiButton> : null}
        </>
      ) : (
        <>
          <WalletMultiButton>{env?.inWalletBrowser ? `Conectar ${env.inWalletBrowser}` : "Conectar billetera Solana"}</WalletMultiButton>
          {!compact && env && !env.mobile && !env.injected ? (
            <p className="muted small center">
              No encontramos una billetera en este navegador. Instala <a href="https://phantom.app/download" target="_blank" rel="noopener">Phantom</a> o{" "}
              <a href="https://solflare.com/download" target="_blank" rel="noopener">Solflare</a> y vuelve.
            </p>
          ) : null}
        </>
      )}
      {pollarEnabled() ? (
        <button className="btn btn--secondary btn--block" type="button" onClick={() => { enableDevice(); setTimeout(() => { window.location.href = "/?comprar=1"; }, 50); }}>
          Entrar con correo o Google (sin instalar nada)
        </button>
      ) : null}
      <button className="btn btn--ghost btn--block" type="button" onClick={enableDevice}>
        Probar sin billetera (billetera de prueba en este teléfono)
      </button>
    </div>
  );
}
