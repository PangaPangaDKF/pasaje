"use client";
// One signer for the pages: the connected wallet (Phantom / Solana Mobile) or, ONLY when the API reports a simulated
// chain, a local demo wallet so the video can run on a laptop without an extension. The wallet only SIGNS; the
// relayer is the fee payer and the API/relayer send the transaction.
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { Keypair, VersionedTransaction } from "@solana/web3.js";
import { b64ToBytes, bytesToB64 } from "@/lib/tx";
import { walletError } from "@/lib/errors";

const KEY = "pasaje-demo-wallet";

interface BurnerCtx {
  burner: Keypair | null;
  enable: () => void;
  disable: () => void;
}
const Ctx = createContext<BurnerCtx>({ burner: null, enable: () => {}, disable: () => {} });

export function BurnerProvider({ children }: { children: React.ReactNode }) {
  const [burner, setBurner] = useState<Keypair | null>(null);
  useEffect(() => {
    try {
      const s = sessionStorage.getItem(KEY);
      if (s) setBurner(Keypair.fromSecretKey(b64ToBytes(s)));
    } catch {
      /* storage blocked: the demo wallet just won't persist */
    }
  }, []);
  const enable = useCallback(() => {
    const kp = Keypair.generate();
    try {
      sessionStorage.setItem(KEY, bytesToB64(kp.secretKey));
    } catch {
      /* ignore */
    }
    setBurner(kp);
  }, []);
  const disable = useCallback(() => {
    try {
      sessionStorage.removeItem(KEY);
    } catch {
      /* ignore */
    }
    setBurner(null);
  }, []);
  const value = useMemo(() => ({ burner, enable, disable }), [burner, enable, disable]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useBurner() {
  return useContext(Ctx);
}

export interface Signer {
  publicKey: string | null;
  kind: "wallet" | "demo" | null;
  label: string;
  signTx: (b64: string) => Promise<string>;
}

export function useSigner(): Signer {
  const wallet = useWallet();
  const { burner } = useBurner();
  return useMemo<Signer>(() => {
    if (wallet.connected && wallet.publicKey) {
      return {
        publicKey: wallet.publicKey.toBase58(),
        kind: "wallet",
        label: wallet.wallet?.adapter.name ?? "Billetera",
        signTx: async (b64) => {
          if (!wallet.signTransaction) throw walletError(new Error("esta billetera no firma transacciones"));
          try {
            const signed = await wallet.signTransaction(VersionedTransaction.deserialize(b64ToBytes(b64)));
            return bytesToB64(signed.serialize());
          } catch (e) {
            throw walletError(e);
          }
        },
      };
    }
    if (burner) {
      return {
        publicKey: burner.publicKey.toBase58(),
        kind: "demo",
        label: "Billetera de demo",
        signTx: async (b64) => {
          const tx = VersionedTransaction.deserialize(b64ToBytes(b64));
          tx.sign([burner]);
          return bytesToB64(tx.serialize());
        },
      };
    }
    return { publicKey: null, kind: null, label: "", signTx: async () => { throw walletError(new Error("conecta una billetera")); } };
  }, [wallet.connected, wallet.publicKey, wallet.wallet, wallet.signTransaction, burner]);
}
