# Pasaje API (devnet)

HTTP service for the rider and driver pages: fare balance, pay intents (Solana wallet or Coco/EVM signature) and the
pluggable payment rails. Node 24, two deps (`@solana/web3.js`, `@noble/curves`/`hashes`). Devnet only, never real money.

## Run
```bash
cd api && npm install            # (PC rule: mem-check + flock /tmp/hack-heavy.lock)
npm test                         # node:test, no network
RELAYER_URL=http://localhost:8787 PORT=8790 npm start
```
The operator key `~/.config/pasaje/operator-keypair.json` is generated on first start (mode 600, never printed).
Credits are **SIMULATED** unless `PASAJE_LIVE=1` (and the operator holds devnet SOL + USDC float).

## Endpoints
| Method | Path | What |
|---|---|---|
| GET | `/health` | program id, relayer/operator status, every rail with `enabled` / `disabled: missing X` |
| GET | `/units/:name` | unit PDA, normalized name, driver, route, active, rides |
| GET | `/pass/:owner` | `"te quedan N pasajes"`, price_per_fare (USDC units + "5,50"), rides_total (owner = base58 or 0x…) |
| POST | `/pay/intent` | `{unit, owner, kind, fares}` → kind 0: unsigned v0 tx (fee payer = relayer, owner = 2nd signer); kind 1: exact `personal_sign` message + `intent_id` (expires 120 s) |
| POST | `/pay/evm` | `{intent_id, signature}` → recovers the signer off-chain, rebuilds the tx from the STORED intent (Secp256k1 precompile ix + `pay_fare_evm`), hands it to the relayer; single use |
| POST | `/pay/submit` | `{tx}` signed Solana tx → relayer (the relayer re-validates everything) |
| GET | `/rails` | rails matrix (live status) |
| POST | `/rails/:id/order` | `{owner, kind?, fares}` start a pack purchase on that rail |
| GET | `/rails/:id/order/:oid` | order status |
| POST | `/rails/:id/webhook` | provider confirmation, header `Pasaje-Signature: t=<unix>,s=<hex hmac>` (±300 s) |
| POST | `/rails/:id/confirm` | Pollar: `{order_id, signature}` → verifies the Solana USDC transfer |

Server-side rules: price, remaining fares, unit active, nonce and mint are read from the chain; any client
`amount/price/total` field is refused (`CLIENT_AMOUNT_REJECTED`); fares 1..10 per payment, ≤ remaining; account reads
cached 5 s. Errors are JSON `{error, message}` with real HTTP codes (no fake success).

EVM message (Coco signs, Solana verifies): `PASAJE v1|<program>|<pass>|<unit>|<n>|<nonce>|<expiry>` (base58, decimal).

## Rails matrix
| Rail | Works now (tests, fakes) | Needs for live devnet |
|---|---|---|
| `solana-direct` (buy_pack) | builds the unsigned tx with on-chain quote; stale BCV rate refused | program deployed + `RELAYER_URL` (else the buyer pays the fee) |
| `coco-usdc` (Base Sepolia / Polygon Amoy → credit_pack) | watcher (eth_getLogs, confirmations, micro-amount tag) + SIMULATED credit | `COCO_DEPOSIT_ADDRESS`, `PASAJE_LIVE=1` + funded operator |
| `provider-bs` (Pago Móvil → credit_pack) | order in Bs "1.234,56", signed confirm, credit once | `PROVIDER_WEBHOOK_SECRET` + a provider account, `PROVIDER_PAGO_MOVIL` |
| `bridge-provider` (generic webhook → credit_pack) | signed webhook, idempotent by provider_ref | `BRIDGE_WEBHOOK_SECRET` + a provider account |
| `pollar` (checkout → verify tx → credit_pack) | checkout link, amount check, signature reuse blocked | `POLLAR_PUBLISHABLE_KEY` (devnet), `POLLAR_CHECKOUT_URL` |

## Binding to the real program
Everything about the program lives in `src/program-contract.mjs` (seeds, layouts, discriminators, ix account order,
events). Layouts marked ASSUMED must be aligned with `anchor/target/idl/pasaje.json` once the program lane commits it:
`alignWithIdl(idl)` lists mismatched names/discriminators. The relayer lane must allowlist `pay_fare`, `buy_pack` and
`pay_fare_evm` (the last has NO user signer: fee payer only + Secp256k1 ix at index 0).
