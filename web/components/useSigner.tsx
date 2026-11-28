"use client";
// One signer for every page, in this order:
//  1. Coco Wallet (only when the page runs inside the Coco WebView): MiniApp.getAddress() (smart account) + a one-time
//     link signature -> /coco/link returns the OWNER EOA that really signs; that EOA is the pass owner. Fares paid with
//     MiniApp.signMessage() of the API's EVM message ("Coco signs, Solana verifies" -> /pay/evm).
//  2. A connected Solana wallet (Wallet Standard / Phantom / Solana Mobile). It cannot sign without data, so offline
//     fares use a DELEGATE key kept in this browser that the wallet authorised once (lib/offline-delegate.ts).
//  3. "Billetera de este teléfono": a devnet key kept in localStorage (lib/device-key.ts); signs offline fares itself.
// The wallet only SIGNS; the relayer is the fee payer and the API/relayer send the transaction.
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { Keypair, VersionedTransaction } from "@solana/web3.js";
import { b64ToBytes, bytesToB64 } from "@/lib/tx";
import { walletError, PasajeError } from "@/lib/errors";
import { createDeviceKey, loadDeviceKey } from "@/lib/device-key";
import { isCocoWebView, cocoErrorText, cocoLinkKey, isExpectedLinkMessage } from "@/lib/coco";
import { pasajeApi } from "@/lib/api";
import { API_BASE } from "@/lib/config";
import { messageSignerB58 } from "@/lib/offline-delegate";
import { ed25519 } from "@noble/curves/ed25519";

const USE_DEVICE = "pasaje:devnet:use-device";

interface Ctx {
  device: Keypair | null;
  enableDevice: () => void;
  disableDevice: () => void;
  /** address = the EOA that signs in Coco (pass owner); smartAccount = what MiniApp.getAddress() shows. */
  coco: { state: "no" | "detecting" | "ready" | "error"; address?: string; smartAccount?: string; verified?: boolean; error?: string };
  /** Retry the Coco link (after an error). */
  relinkCoco: () => void;
}
const SignerCtx = createContext<Ctx>({ device: null, enableDevice: () => {}, disableDevice: () => {}, coco: { state: "no" }, relinkCoco: () => {} });

function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function SignerProvider({ children }: { children: React.ReactNode }) {
  const [device, setDevice] = useState<Keypair | null>(null);
  const [coco, setCoco] = useState<Ctx["coco"]>({ state: "no" });

  useEffect(() => {
    const s = safeStorage();
    if (s && s.getItem(USE_DEVICE) === "1") setDevice(loadDeviceKey(s));
  }, []);

  const linkCoco = useCallback(async () => {
    if (!isCocoWebView(window)) return;
    setCoco({ state: "detecting" });
    let smart: string;
    try {
      const { MiniApp } = await import("@cocowallet/miniapp-sdk");
      smart = (await MiniApp.getAddress()).address.toLowerCase();
    } catch (e) {
      setCoco({ state: "error", error: cocoErrorText(e).text });
      return;
    }
    // getAddress() is the SMART ACCOUNT; signMessage signs with its OWNER EOA. The pass must belong to the EOA, so we
    // link once per session: the API recovers the EOA from a one-time message (and checks ownership on Polygon, read-only).
    const ss = (() => {
      try {
        return window.sessionStorage;
      } catch {
        return null;
      }
    })();
    const cached = ss?.getItem(cocoLinkKey(smart));
    if (cached && /^0x[0-9a-f]{40}$/.test(cached)) {
      setCoco({ state: "ready", address: cached, smartAccount: smart });
      return;
    }
    try {
      const api = pasajeApi(API_BASE);
      const n = await api.cocoLinkNonce(smart);
      if (!n.message || !isExpectedLinkMessage(n.message, smart)) throw new PasajeError("http", "BAD_MESSAGE", "mensaje de vinculación inesperado");
      const { MiniApp } = await import("@cocowallet/miniapp-sdk");
      const { signature } = await MiniApp.signMessage(n.message);
      const r = await api.cocoLink(smart, n.message, signature);
      const eoa = r.owner.toLowerCase();
      ss?.setItem(cocoLinkKey(smart), eoa);
      setCoco({ state: "ready", address: eoa, smartAccount: smart, verified: r.verified });
    } catch (e) {
      const code = e instanceof PasajeError ? e.code : cocoErrorText(e).code;
      setCoco({
        state: "error",
        smartAccount: smart,
        error:
          code === "USER_REJECTED"
            ? "Para pagar con Coco necesitas firmar una vez el mensaje de vinculación (no cobra nada)."
            : "No pudimos vincular tu firma de Coco. Puedes seguir usando Pasaje e intentarlo de nuevo.",
      });
    }
  }, []);

  useEffect(() => {
    void linkCoco();
  }, [linkCoco]);

  const enableDevice = useCallback(() => {
    const s = safeStorage();
    if (!s) return;
    const kp = createDeviceKey(s);
    s.setItem(USE_DEVICE, "1");
    setDevice(kp);
  }, []);
  const disableDevice = useCallback(() => {
    // Only stop USING it; the key stays (its plan holds fares).
    safeStorage()?.removeItem(USE_DEVICE);
    setDevice(null);
  }, []);
  const relinkCoco = useCallback(() => void linkCoco(), [linkCoco]);
  const value = useMemo(() => ({ device, enableDevice, disableDevice, coco, relinkCoco }), [device, enableDevice, disableDevice, coco, relinkCoco]);
  return <SignerCtx.Provider value={value}>{children}</SignerCtx.Provider>;
}

export function useSignerCtx() {
  return useContext(SignerCtx);
}

export interface Signer {
  publicKey: string | null;
  kind: "coco" | "wallet" | "device" | null;
  label: string;
  /** Solana kinds: sign the API's unsigned tx (fee payer = relayer). */
  signTx: (b64: string) => Promise<string>;
  /**
   * Coco: personal_sign of the API's exact message -> 0x signature.
   * Solana wallet: wallet-adapter signMessage of the exact UTF-8 bytes -> base58 Ed25519 signature (e.g. the offline
   * setup challenge that authorises this phone's delegate key).
   */
  signMessage: (message: string) => Promise<string>;
  /** false when the connected wallet cannot sign messages (then offline needs "Billetera de este teléfono"). */
  canSignMessage: boolean;
  device: Keypair | null;
}

const noSign = async (): Promise<string> => {
  throw walletError(new Error("conecta una billetera"));
};

export function useSigner(): Signer {
  const wallet = useWallet();
  const { device, coco } = useSignerCtx();
  return useMemo<Signer>(() => {
    if (coco.state === "ready" && coco.address) {
      return {
        publicKey: coco.address,
        kind: "coco",
        label: "Coco Wallet",
        device: null,
        canSignMessage: true,
        signTx: async () => {
          throw new PasajeError("wallet", "COCO_NO_SOLANA", "Dentro de Coco se paga con tu firma de Coco.");
        },
        signMessage: async (message) => {
          try {
            const { MiniApp } = await import("@cocowallet/miniapp-sdk");
            return (await MiniApp.signMessage(message)).signature;
          } catch (e) {
            const { code, text } = cocoErrorText(e);
            throw new PasajeError(code === "USER_REJECTED" ? "rejected" : "wallet", code, text);
          }
        },
      };
    }
    if (wallet.connected && wallet.publicKey) {
      return {
        publicKey: wallet.publicKey.toBase58(),
        kind: "wallet",
        label: wallet.wallet?.adapter.name ?? "Billetera",
        device: null,
        canSignMessage: !!wallet.signMessage,
        signMessage: async (message) => {
          if (!wallet.signMessage) throw walletError(new Error("esta billetera no firma mensajes"));
          try {
            return await messageSignerB58(wallet.signMessage)(message);
          } catch (e) {
            throw walletError(e);
          }
        },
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
    if (device) {
      return {
        publicKey: device.publicKey.toBase58(),
        kind: "device",
        label: "Billetera de este teléfono",
        device,
        canSignMessage: true,
        signMessage: async (message) => messageSignerB58(async (b) => ed25519.sign(b, device.secretKey.slice(0, 32)))(message),
        signTx: async (b64) => {
          const tx = VersionedTransaction.deserialize(b64ToBytes(b64));
          tx.sign([device]);
          return bytesToB64(tx.serialize());
        },
      };
    }
    return { publicKey: null, kind: null, label: "", device: null, signTx: noSign, signMessage: noSign, canSignMessage: false };
  }, [coco, wallet.connected, wallet.publicKey, wallet.wallet, wallet.signTransaction, wallet.signMessage, device]);
}
