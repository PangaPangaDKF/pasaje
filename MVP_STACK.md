# MVP STACK — fastest working path (sweep 2026-11-27)

Demo path: buy plan → pay by QR (0 SOL) → driver notified in seconds. Everything else waits.

## Stack
- Web (rider + driver, phone browser): Next.js 15.5.29, react 19.1.1, `@solana/web3.js` 1.98.4,
  `@solana/wallet-adapter-react` 0.15.39 / `-react-ui` 0.9.39 / `-phantom` 0.9.28 (exact pins from
  `/home/panga/breakpoint-album/package.json`), `@solana-mobile/wallet-standard-mobile` 0.7.1 (Android native wallet in
  Chrome, no extension), `qr-scanner` 1.4.2 (scan), `qrcode.react` 4.2.0 (driver QR), `jsqr` 1.4.0 fallback.
- Server: plain Node (relayer copied from `pago-local/relayer`, `@noble/curves` 1.9.7); `web-push` 4.0.0 optional.
- Money: a devnet test stablecoin with a faucet for demo users (USDL from pago-local, or the pasaje test mint);
  real devnet USDC `4zMMC9…cDU` supported by config.

## Files to copy
1. `breakpoint-album/app/providers.tsx` (wallet providers, devnet) + `components/Scanner.tsx` (camera + typed fallback).
2. `arepapay-clean/frontend/src/components/MerchantQRPage.jsx` + `MerchantPanel.jsx` (driver QR page/panel ideas).
3. `pago-local/relayer/` + `pago-local/mobile/src/solana/relay.ts` (fee payer = relayer; wallet only signs).
4. `restaurante/n8n/build.mjs:467-547` (Telegram alert fallback); `dogeon-sol/server/relay.mjs` (zero-dep server style for SSE).

## QR + detection
- Driver QR = plain URL `https://<app>/pagar/<unit>` (opens in any camera); `solana:` URL secondary.
- Rider tx `pay_fare(unit)` + a fresh Solana Pay `reference` pubkey (read-only, non-signer) for proof/idempotency.
- Driver verification: server `connection.onLogs(PROGRAM_ID, 'confirmed')` → parse `FarePaid` → SSE to `/chofer/<unit>`
  (~1-2 s, no keys, no public URL). Manual "verificar" button = `getSignaturesForAddress(reference)`.
- Helius webhooks only as backup (needs public HTTPS). Skip Actions/Blinks (`@solana/actions` stale since 2024-11).

## Driver notification (no native app)
SSE card (big green "Pasaje recibido · Unidad 14 · hace 2 s") + `navigator.vibrate` + short sound (unlocked by one tap)
+ `serviceWorker.showNotification`; Web Push (VAPID) for screen-off on Android Chrome; Telegram bot fallback.

## Caveats
- `@solana/pay` 1.0.26 needs `@solana/kit ^6.9` (clashes with kit 8.6 used by DOGEON's bridge) → don't bundle both;
  the reference trick needs no library.
- Phantom mobile deep link `https://phantom.app/ul/browse/<url>?ref=<origin>` (from memory; check docs).
