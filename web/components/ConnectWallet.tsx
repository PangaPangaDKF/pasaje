"use client";
import dynamic from "next/dynamic";
import { useWallet } from "@solana/wallet-adapter-react";
import { useBurner, useSigner } from "./useSigner";
import { shortAddr } from "@/lib/format";

// The modal button touches window; load it on the client only.
const WalletMultiButton = dynamic(() => import("@solana/wallet-adapter-react-ui").then((m) => m.WalletMultiButton), { ssr: false });

export function ConnectWallet({ allowDemo }: { allowDemo: boolean }) {
  const signer = useSigner();
  const { burner, enable, disable } = useBurner();
  const { connected } = useWallet();
  if (signer.kind === "demo" && burner) {
    return (
      <div className="wallet-row">
        <span className="chip chip--demo">Billetera de demo · {shortAddr(signer.publicKey!)}</span>
        <button className="btn btn--ghost btn--small" type="button" onClick={disable}>Salir</button>
      </div>
    );
  }
  return (
    <div className="wallet-row">
      <WalletMultiButton>{connected ? undefined : "Conectar billetera"}</WalletMultiButton>
      {allowDemo && !connected ? (
        <button className="btn btn--ghost btn--small" type="button" onClick={enable}>Usar billetera de demo</button>
      ) : null}
    </div>
  );
}
