# Pasaje — pay the bus fare on Solana

> **Pasaje App elimina el efectivo y el lento Pago Móvil en autobuses: prepaga con Solana y paga por QR, incluso sin internet.**
> *Pasaje App removes cash and slow mobile transfers from buses: prepay on Solana and pay by QR, even offline.*

**Dev3pack Solana Hackathon (27–29 Nov 2026) · Solana devnet**

In Venezuela the urban bus fare (Bs. 230, anchored to US$ 0.25) changes every month, cash is scarce, and drivers verify
mobile bank transfers by hand while driving — fake transfer screenshots are a known scam. **Pasaje** turns a fare plan
into fares already paid in USDC on the rider's phone: the rider scans the bus QR and pays with one tap, and the
driver's phone shows *"Pasaje recibido · Unidad 14"* about a second later, from a confirmed Solana transaction that a
screenshot cannot fake. No internet? The rider pays with a signed **SMS**.

## Try it (devnet, no real money)

- Live app: **https://pasaje-sigma.vercel.app/landing** · judges' guide: **[/jueces](https://pasaje-sigma.vercel.app/jueces)**
- Driver screen (Unit 14): [/chofer/14](https://pasaje-sigma.vercel.app/chofer/14) · pay Unit 14: [/pagar/14](https://pasaje-sigma.vercel.app/pagar/14)
- Program: [`27kAs8SqqeMek7KoZTas5WpDhFtLHCdD6VaXnNhxdTHn`](https://explorer.solana.com/address/27kAs8SqqeMek7KoZTas5WpDhFtLHCdD6VaXnNhxdTHn?cluster=devnet) (devnet)
- Test USDC mint (ours, devnet): `EGKsg3rAe1pnRsSRSwNebVSBZwkQspM8SFrW4ZLgfPkJ`

`/jueces` walks you through 4 steps: **1)** sign in with email or Google (Pollar), **2)** one Pollar button creates
your wallet, claims the one-time test kit (5 devnet USDC) and buys the 25-fare plan, **3)** pay Unit 14, **4)** watch
`/chofer/14` light up. Open the driver page on a second device to see it live. Pasaje is not self-custody: riders buy
their plan through Pollar (email/Google); fares are prepaid in USDC. A Coco Wallet path is built and waits for the mini-app registration.

> The services run on the team's PC behind a Cloudflare tunnel; the Vercel page proxies `/psj/*` to it. If the page says
> the backend is unreachable, the PC is restarting — ping us.

## How it works

```
Rider phone (Next.js on Vercel)                         Driver phone: /chofer/14
   │ scan QR /pagar/14 → sign pay_fare (prepaid)             ▲ SSE card + vibration (poll /today every 4 s as backstop)
   ▼                                                          │
relayer :8787 ── pays the network fee from an on-chain ──► Solana devnet ── FarePaid event ──► notifier :8791
                  gas pool (daily cap, simulated first)      Anchor program `pasaje`            (onLogs → SSE; Telegram opt.,
api :8790   plans, fare table by route type, payment rails (Solana / Pollar / Coco),                                       payments sink)
            quotes, offline (SMS) payment builder, live Bs/USD rate (Firecrawl) + alerts
sms-gateway :8792  carrier simulator: "PSJ unidad 14 <k> <signature>" → sms_pay_fare; bills each SMS via x402
agente-x402        autonomous agent that pays the SMS provider per message in USDC (HTTP 402), within a budget
soporte :8793      Spanish help bot (rules + knowledge base; never moves money, refuses seed phrases/keys)
faucet :8794       one-time test kit per wallet (300/day)
```

### On-chain program (`anchor/programs/pasaje/src/lib.rs`, Rust/Anchor 0.32.1)

- Fares: `buy_pack`, `credit_pack` (rail operators credit plans paid off-chain, e.g. Pollar), `pay_fare`,
  `pay_fare_evm` (an EVM wallet signs, e.g. Coco), `sms_pay_fare` (offline, signed SMS).
- Offline with an external wallet: `set_sms_delegate` / `revoke_sms_delegate` — the owner authorises a delegate key
  with a daily cap enforced on chain (the app sets 4 fares/day; the program allows at most 20).
- Gasless: `init_gas_pool`, `fund_gas_pool`, `set_relayers`, `refill_relayer` (relayers refill from a pool with a
  daily lamport cap).
- Price in bolívares: `set_rate` (oracle with a guard against jumps; `allow_rate_jump` needs the admin).
- Units/admin: `register_unit`, `reassign_unit`, `set_unit_active`, `update_unit_payout`, two-step `transfer_admin`.
- Every action emits an event (`FarePaid`, `PackBought`, `PackCredited`, `SmsDelegateSet`, …).

## Stack

| Layer | Tech | Language |
|---|---|---|
| Program | Anchor 0.32.1, anchor-spl | Rust |
| Web (rider, driver, /jueces) | Next.js 15.5, React 19, `@solana/web3.js` 1.98, wallet-adapter (Phantom), Solana Mobile wallet-standard, `@pollar/react` 0.12, `@cocowallet/miniapp-sdk`, qr-scanner | TypeScript |
| Mobile app | Expo 58, React Native 0.88, `@solana/kit` 8.5, `@wallet-ui/react-native-kit`, Seeker `skr-domain` + `skr-genesis-token` | TypeScript |
| Services | Node 24, mostly zero-dependency, `@noble/curves` | JavaScript (ESM) |
| Data | Supabase Postgres (9 tables, RLS on all) | SQL |
| Hosting | Vercel (web) + Cloudflare tunnel (services) | — |

## Partner tracks

| Track | What we built | Code |
|---|---|---|
| **Best App Overall** | The full flow above, on devnet | [`anchor/programs/pasaje/src/lib.rs`](anchor/programs/pasaje/src/lib.rs) |
| **Pollar** | "Sign in with email or Google" → Pollar wallet → pay the operator → `/rails/pollar/confirm` verifies it → `credit_pack` on chain to the rider's key. Backend proven on devnet (idempotent). | [`api/src/rails/pollar.mjs`](api/src/rails/pollar.mjs) |
| **Agentic** | An agent pays the SMS provider per message in USDC over **x402** (HTTP 402 → signed SPL `TransferChecked` + memo → `X-PAYMENT`). It refuses wrong mint, wrong memo or over-budget requests and settles each commission once. | [`agente-x402/src/agent.mjs`](agente-x402/src/agent.mjs), [`sms-gateway/src/billing.mjs`](sms-gateway/src/billing.mjs) |
| **Firecrawl** | **1)** Live official (BCV) and market Bs/USD rate read with Firecrawl Local, guarded (a jump or out-of-range value keeps the last good one), shown on the rider home with an opt-in "tell me if the dollar changes" alert. **2) Fare API by route type:** fares are indexed in US$ (urban US$ 0.25; suburban in 10-km bands from US$ 0.35 to 1.25, official union table of 1-Sep-2026) and converted with the live BCV rate; Firecrawl also scrapes the month's published urban fare from the press and cross-checks it (Nov: published Bs 230 vs computed Bs 231.59, 0.69 %). Surcharges (+20 % Sundays/holidays, urban night), student 50 %, exemptions. Interstate routes return "no verified official table" instead of an invented price. `GET /psj/api/tarifas`, `GET /psj/api/tarifas/cotizar?tipo=suburbano&km=45&domingo=1&estudiante=1` | [`api/src/fare-table.mjs`](api/src/fare-table.mjs), [`api/src/rate-feed.mjs`](api/src/rate-feed.mjs) |
| **Seeker Mobile** | Expo app for Solana Mobile: Mobile Wallet Adapter, `.skr` domain and Seeker Genesis Token detection. | [`mobile/`](mobile/) |
| **Supabase** | Every confirmed fare is written live to Supabase Postgres by the notifier (upsert, idempotent on `(sig, ix)`), proven end to end: a payment on the public page adds a `payments` row. RLS on all 9 tables: the public key reads zero payments; only `units` and `rate_history` are public. One-shot backfill script for earlier payments. | [`notifier/src/channels/payments-sink.mjs`](notifier/src/channels/payments-sink.mjs), [`supabase/migrations/20261128000000_pasaje_init.sql`](supabase/migrations/20261128000000_pasaje_init.sql), [`scripts/supabase-backfill.mjs`](scripts/supabase-backfill.mjs) |

## Run it locally

```bash
scripts/demo-up.sh --devnet --tunnel   # starts relayer, api, notifier, sms, soporte, faucet, web :3000 and a tunnel
scripts/vercel-sync.sh                 # points the Vercel page at the new tunnel
bash scripts/local-demo.sh             # full end-to-end on a local validator (10/10 steps)
```

Tests: Anchor program (core, security, SMS, offline delegate, EVM), api, notifier, sms-gateway, soporte, web, mobile,
x402, plus a browser test of the judges' path (`tests-ui/`) and a secret census before every commit.

## Security notes

Devnet only. The relayer only signs transactions it has simulated and that call our program; per-wallet and daily caps
apply. Review findings and their status: [`docs/security.md`](docs/security.md).

## License

MIT — see [LICENSE](LICENSE).
