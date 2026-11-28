# Mobile + ecosystem research for Pasaje (2026-11-28, Explore agent + director)

## Stack (robust MVP)
- Native Android = copy of pago-local/mobile (official `expo-kit-wallet`: expo ~58.0.20, RN 0.88, @solana/kit ^8.5,
  @wallet-ui/react-native-kit 4.4.1 = MWA, expo-camera, react-native-qrcode-svg, expo-secure-store) + `expo-sms` 58.0.3
  (opens the SMS app pre-filled; no SMS permission) + `expo-notifications` 58.1.10 (local notifications from SSE; skip FCM).
  APK: `eas build -p android --profile preview` (apk, not dev client). Fresh scaffold: `npx solana-mobile@latest create mobile --template expo-kit-wallet`.
- Web stays: next 15.5, web3.js 1.98.4, wallet-adapter 0.15.39, @solana-mobile/wallet-standard-mobile 0.7.1.
- Backend: our relayer/notifier/sms/api. Kora (@solana/kora 0.3.0) = production relayer to cite, not to switch tonight.

## Copy from (verified URLs)
1. Our pago-local/mobile send.ts, relay.ts, pagar-screen.tsx.
2. Solana Pay POS example: github.com/solana-foundation/pay/tree/main/typescript/packages/solana-pay/examples/point-of-sale (usePayment.ts).
3. Solana Pay core findReference/validateTransfer/encodeURL (copy logic, avoid kit-version clash).
4. commerce-kit-store template (solana-foundation/templates, community/).
5. Cookbook durable nonce (kit) + offline/partial signing + fee sponsorship: solana-foundation/solana-com apps/docs/content/... (solanacookbook.com is down).
6. MWA RN example (reference only). 7. blueshift-gg/vector (offline signing via hash chain; pitch reference).

## Pitch lessons (Colosseum history)
- No transit/bus project has won → open niche. SMS/offline payments for emerging markets keep placing (Xelio, Paytos, LocalPay; Ripe for QR merchants).
- Mobile judges score stickiness, UX, innovation, presentation → a rider pays twice a day; live two-phone demo (rider scans, driver phone buzzes < 1 s — PROVEN locally 0.2-0.6 s).
- Our edge: NON-custodial offline (rider's own key, partial signing) vs custodial SMS wallets; 0-SOL riders.

## Rejection risks and how we avoid them
- Signed release APK (no debug, no .aab); keystore/publisher key outside the repo.
- Real native screens (not a webview) — state it in README; show MWA connect + sign in the video with Phantom/Solflare/Fake Wallet.
- Permissions: CAMERA (Spanish rationale), POST_NOTIFICATIONS at runtime; no SEND_SMS/READ_SMS; allowBackup false; privacy note.
- Label devnet/demo tokens; no real transit-authority logos; never fake success.
- Test the release APK on a real device (polyfills/Hermes).

## pay.sh
CLI/MCP/SDK for agents paying HTTP APIs via 402 (x402/MPP) — not for rider→driver fares; fits only the optional
"Pasaje agent pays the SMS provider per message" (x402) stretch. Same monorepo hosts Solana Pay (use that).

## Colosseum skills installed
colosseum-copilot (needs the owner's token) · colosseum-resources (public JSON: tracks solana, ethereum, …; 4 sponsors, 5 RPC).
