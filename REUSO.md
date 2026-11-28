# REUSO — what Pasaje takes from the owner's existing work (sweep 2026-11-27, read-only)

Licenses: the owner's repos have no LICENSE yet (MIT recommended); `pago-local/mobile` is Apache-2.0 (official template);
Coco plugin skills are MIT. Harvested external repos (EXTERNAL_REPOS.yaml) contain no payment code.

| Pasaje feature | Asset (path) | What it gives | Status |
|---|---|---|---|
| 0-SOL riders | `pago-local/relayer/` (validate, limits, gaspool; 39 tests; devnet proof) | fee payer with hardened validation | CODE: change allowlist/SCHEMAS to pasaje |
| Gas pool | `pago-local/anchor/programs/pago_local/src/lib.rs:515-560` | init_gas_pool, set_relayers, refill_relayer (daily cap) | CODE: copy |
| Offline low-signal | lib.rs:293-512 + `mobile/src/solana/pago-local.ts:418-531` + `offline-trust.ts` + `mobile/SECURITY.md` | Ed25519 vouchers, epoch/nonce, device certificate, trust levels | CODE |
| SMS offline | plan (delegate + PIN + HMAC) | — | IDEA (no SPL delegate/SMS code anywhere) |
| Webhook signature | `restaurante/bot/ycloud-signature.js` | HMAC t=,s= with ±300 s | CODE (template for SMS/Coco webhooks) |
| PII redaction | `restaurante/bot/anonymize.js` | strip phones/PINs from logs | CODE |
| Driver push | Coco plugin `skills/notifications/SKILL.md` | push + in-wallet, signed webhook, predefined copy, opt-in | DOC (MIT) |
| Driver alert | `restaurante/n8n/build.mjs:467-547` (Telegram group alert) · `binance-p2p-agent/notify.py` | "new order → notify" pattern | CODE |
| Bs ramp | lib.rs:101-250 (provider, deposit, confirm, cancel) · `arepaAgent/contracts/reference/OTCMarket.sol:88-176` | Pago Móvil top-up via provider, 30-min timeout | CODE |
| BCV rate | `pago-local/oracle/` (Firecrawl + guard ±15 %) · `restaurante/bot/order-total.js:126-149` | rate feed + Bs formatting | CODE (needs Firecrawl key) |
| Caps / anti-replay | `arepaAgent/contracts/src/ArepaAgent.sol:83,112-116,190-195` | withinBudget, usedNonces | PATTERN |
| QR / UI | `pago-local/mobile/src/features/pago/*` · `arepapay-clean/frontend/src/components/{QRScanner,MerchantQRPage,MerchantPanel}.jsx` · `pago-local/pollar/src` | pay screens, unit QR page, driver panel | CODE (port RN → web where needed) |
| x402 | `arepaAgent/src/x402/{server,client,types}.ts` | 402 loop (EVM) | CODE → port to `@x402/svm` 2.32.0 |
| NL payments | `pago-local/asistente/` · `arepaAgent/src/agent/tools.ts:11-49` | "págale el pasaje a la unidad 14" | CODE |
| Coco | plugin skills sdk/payments/ui-kit/contacts | sendTransaction, signMessage, requestPagoMovilPayout, pickContact | DOC (MIT) |
| Liquidity (thin) | `arepaAgent/contracts/reference/{LiquidityManager,FeeDistributor}.sol` · `arepapay-clean/ECONOMIA_IDEAS.md` | fee split ideas | PATTERN/IDEA |
| Supabase | `dogeon-sol/agent/supabase.sql` + `leaderboard.mjs` · `analisis/RECETAS_PATROCINADORES.md:248-262` | RLS public read / service write | CODE |

Not available: the PaySmart PDF could not be read (no `pdftotext`); no SMS gateway, Twilio, push or Realtime code exists.
