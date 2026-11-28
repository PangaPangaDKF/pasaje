"use client";
import dynamic from "next/dynamic";
import { useWallet } from "@solana/wallet-adapter-react";
import { useSigner, useSignerCtx } from "./useSigner";
import { shortAddr } from "@/lib/format";

// The modal button touches window; load it on the client only.
const WalletMultiButton = dynamic(() => import("@solana/wallet-adapter-react-ui").then((m) => m.WalletMultiButton), { ssr: false });

export function ConnectWallet({ compact = false }: { compact?: boolean }) {
  const signer = useSigner();
  const { enableDevice, disableDevice, coco } = useSignerCtx();
  const { connected } = useWallet();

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
      <div className="wallet-row">
        <span className="chip chip--device">Billetera de este teléfono · {shortAddr(signer.publicKey!)}</span>
        <button className="btn btn--ghost btn--small" type="button" onClick={disableDevice}>Cambiar</button>
      </div>
    );
  }
  return (
    <div className={`wallet-col ${compact ? "wallet-col--compact" : ""}`}>
      {coco.state === "error" ? <p className="note note--warn">Estás en Coco pero no respondió: {coco.error}</p> : null}
      <WalletMultiButton>{connected ? undefined : "Conectar billetera Solana"}</WalletMultiButton>
      {!connected ? (
        <button className="btn btn--secondary btn--block" type="button" onClick={enableDevice}>
          Usar billetera de este teléfono
        </button>
      ) : null}
      {!connected && !compact ? <p className="muted small center">La billetera del teléfono es de prueba (devnet) y también sirve para pagar sin internet.</p> : null}
    </div>
  );
}
