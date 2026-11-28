# POLLAR — harvest FIT report (2026-11-27)

Repo: https://github.com/pollar-xyz/pollar · shallow clone at /mnt/wsl/trabajo/cosecha/pollar (9.3 MB) · Apache-2.0
(reuse allowed with attribution + NOTICE) · TypeScript monorepo · secret-census 0 findings · no invisible unicode.
"Payments SDK for Solana and Stellar apps. Wallets, local QR and bank ramps, KYC and sponsored fees in one integration."

## What is there (TRACED)
- `packages/core` (+ `react`, `react-native`): embedded wallets (email/Google/passkey), payments, sponsored fees, ramps.
- `packages/core/src/ramps/adapter.ts`: **custom ramp adapter contract v2** — chains `STELLAR | POLYGON | SOLANA`;
  rails `SPEI | PIX | PSE | ACH | BREB | QR | BANK_TRANSFER | CASH | CARD | HOSTED`; exact decimal strings; quote →
  createOrder (idempotencyKey) → getOrder/findOrder; attempt recorder; provider error codes; fee breakdown.
- `examples/custom-ramp/{adapter,server,client}.ts`: a full provider adapter built with `defineRampAdapter`.
- `packages/solana-wallet-standard-adapter` + `examples/solana-web`: Sign-In-With-Solana with Phantom/Solflare/Backpack
  through `PollarProvider` (`walletAdapters: solanaWalletStandardAdapters()`).
- `skills/pollar-wallet-auth` (Stellar-centred), `skills/pollar-upgrade`.
- MCP Gateway (docs pasted by the owner): `https://mcp.api.pollar.xyz/mcp`, PAT `pat_…` with scopes; tools to read apps,
  wallets, credits, transactions, create API keys, fund testnet wallets (Stellar friendbot), list bridge transfers
  (USDC between a user's own wallets: burn/mint).

## What Pasaje takes (ranked)
1. **Venezuela ramp adapter for Pollar** (`defineRampAdapter`): VES via Pago Móvil (rail BANK_TRANSFER or QR) →
   USDC on SOLANA, backed by Pasaje's local provider flow (api rail `provider-bs`). Fills Pollar's real gap
   (its ramps cover Bolivia/Brazil, not Venezuela) and is a genuine Pollar-track integration.
2. **Embedded wallet login** for riders without Phantom: Pollar email/Google login → Solana wallet, as an alternative
   wallet in the page (needs the owner's Pollar publishable key `pub_testnet_…`).
3. **SIWS wiring** from `examples/solana-web` for wallet login in the page (Phantom/Solflare).
4. **MCP Gateway** in Claude Code for ops (read credits/usage/transactions) — needs the owner's PAT; install command:
   `claude mcp add --transport http pollar https://mcp.api.pollar.xyz/mcp --header "Authorization: Bearer pat_..."`
   (owner adds it: Claude config + secret).

## Not for Pasaje
- Stellar-specific trustlines/friendbot/Soroban parts; the `pollar-wallet-auth` skill is Stellar-centred (read only).

## Caveats
- Live ramp requires registering the adapter/configuration with Pollar (dashboard/partner side); for the hackathon the
  adapter is implemented and tested against the contract types with a simulated provider.
- Keep the Apache-2.0 NOTICE when copying code; prefer depending on `@pollar/core` instead of copying.
