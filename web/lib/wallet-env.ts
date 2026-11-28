// Where is the page running, and how can this person "enter" (owner 2026-11-28: phones' Chrome has no wallet
// extensions; the login must open the wallet APP with Pasaje inside, or send them to install it, or open Coco).
export interface WalletEnv { mobile: boolean; android: boolean; ios: boolean; injected: boolean; inWalletBrowser: string | null }

export function detectWalletEnv(ua: string, w: Record<string, unknown> = {}): WalletEnv {
  const android = /Android/i.test(ua);
  const ios = /iPhone|iPad|iPod/i.test(ua);
  const ph = w.phantom as { solana?: { isPhantom?: boolean } } | undefined;
  const sf = w.solflare as { isSolflare?: boolean } | undefined;
  const sol = w.solana as { isPhantom?: boolean } | undefined;
  const inWalletBrowser = ph?.solana?.isPhantom || sol?.isPhantom ? "Phantom" : sf?.isSolflare ? "Solflare" : null;
  return { mobile: android || ios || /Mobile/i.test(ua), android, ios, injected: !!(ph?.solana || sf || sol), inWalletBrowser };
}

/** Universal links that open THIS page inside the wallet app's browser (or the app store when it is not installed). */
export function walletBrowseLinks(pageUrl: string): { id: string; label: string; href: string }[] {
  const u = encodeURIComponent(pageUrl);
  const ref = encodeURIComponent(new URL(pageUrl).origin);
  return [
    { id: "phantom", label: "Entrar con Phantom", href: `https://phantom.app/ul/browse/${u}?ref=${ref}` },
    { id: "solflare", label: "Entrar con Solflare", href: `https://solflare.com/ul/v1/browse/${u}?ref=${ref}` },
  ];
}

export const DEVNET_STEPS: Record<string, string> = {
  Phantom: "Phantom: Ajustes → Configuración de desarrollador → Modo Testnet → Solana Devnet.",
  Solflare: "Solflare: Ajustes → Red → Devnet.",
};
