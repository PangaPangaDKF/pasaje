"use client";
// Wallet providers (copied from breakpoint-album/app/providers.tsx, devnet) + Solana Mobile Wallet Standard so Android
// Chrome can use an installed wallet app (Phantom, Solflare, Seed Vault) without an extension.
import { useEffect, useMemo } from "react";
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import { PhantomWalletAdapter } from "@solana/wallet-adapter-phantom";
import { clusterApiUrl } from "@solana/web3.js";
import { BurnerProvider } from "@/components/useSigner";

function MobileWallet() {
  useEffect(() => {
    let cancelled = false;
    import("@solana-mobile/wallet-standard-mobile")
      .then(({ registerMwa, createDefaultAuthorizationCache, createDefaultChainSelector, createDefaultWalletNotFoundHandler }) => {
        if (cancelled) return;
        registerMwa({
          appIdentity: { name: "Pasaje", uri: window.location.origin, icon: "/icon.svg" },
          authorizationCache: createDefaultAuthorizationCache(),
          chains: ["solana:devnet"],
          chainSelector: createDefaultChainSelector(),
          onWalletNotFound: createDefaultWalletNotFoundHandler(),
        });
      })
      .catch(() => {
        /* desktop or unsupported browser: the extension wallets still work */
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return null;
}

export function Providers({ children }: { children: React.ReactNode }) {
  const endpoint = process.env.NEXT_PUBLIC_RPC_URL || clusterApiUrl("devnet");
  const wallets = useMemo(() => [new PhantomWalletAdapter()], []);
  return (
    <ConnectionProvider endpoint={endpoint} config={{ commitment: "confirmed" }}>
      <WalletProvider wallets={wallets} autoConnect>
        <WalletModalProvider>
          <BurnerProvider>
            <MobileWallet />
            {children}
          </BurnerProvider>
        </WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}
