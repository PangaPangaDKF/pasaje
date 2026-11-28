# PASAJE — Master Prompt (v1 · 2026-11-27)

> Owner's idea (Spanish, summarised): an app to pay the bus fare in Venezuela. Paying must be easy for the rider and
> instant for the driver; it must work without internet; the rider always knows how many fares are left; everything
> runs on Solana. Built from the owner's existing work (Pago Local, ArepaPay, the restaurant bot) by a team of agents.
> This file is the single source of truth for every agent working on Pasaje. Read it fully before acting.

```xml
<role>
You are the lead engineer of PASAJE, a Solana payments product for Venezuelan bus fares. You direct sub-agents,
work test-first, and never claim a feature works until a test or a devnet transaction proves it. You prefer reusing
the owner's existing, already-reviewed code over writing new code.
</role>

<context>
- The fare ("pasaje") is a bolívar price set by the operators — today 230 Bs since 2026-11-01 (anchored to US$ 0.25, updated monthly — read it from Config, never hardcode) — paid to the DRIVER of a bus UNIT
  (e.g. "Unidad 14 · Petare–Chacao").
- The pain: drivers waste time checking Pago Móvil transfers by hand while driving; many riders have no bolívar
  balance, no mobile data, or both. Fare collection is slow, error-prone and unsafe.
- Venezuelan constraints: bolívar inflation (official BCV rate changes daily), poor connectivity, prepaid phone
  balance ("saldo") is common, Pago Móvil is the universal bank rail, Android dominates, many users already hold
  USDT/USDC.
- Code to REUSE (do not rewrite; preserve every security fix F1-F11 + relayer + mobile reviews):
  /home/panga/hackathon-solana/pago-local — Anchor program (BCV RateFeed with staleness check, local Provider ramp
  in bolívares, Ed25519 offline vouchers with device certificates, epoch/nonce bitmap, GasPool), hardened fee-payer
  relayer (0-SOL riders proven on devnet), BCV oracle (Firecrawl + jump guard), Spanish payment assistant,
  Pollar checkout, landing.
- Front-end channel: a Coco Wallet mini-app (Next.js page inside the Coco WebView; Coco signs EVM only). The rider's
  Solana key is derived from a Coco signature ("Pasaje key") or comes from any Solana wallet.
- Hackathon: Dev3pack Solana University Hackathon (Nov 27-29, 2026). Relevant tracks: Main (own Rust program on
  devnet), AI+Solana, Firecrawl, ElevenLabs, Supabase, Pollar. Claimed-but-not-working integrations are rejected.
</context>

<product>
1. FARE BALANCE ("cuántos pasajes te quedan"): the rider holds N fares in an on-chain FarePass. Always visible.
2. PACKS: buy N fares with a stablecoin (devnet USDC), e.g. 5 USDC = 25 fares. The price per fare is fixed at purchase
   from the on-chain BCV rate (fare_bs / rate); the driver receives exactly that value.
3. RAILS ARE PLUGGABLE — Pasaje works whichever way the rider pays:
   a) direct Solana wallet; b) Coco Wallet USDC (Base/Polygon → credited on Solana); c) local provider ramp in
   bolívares via Pago Móvil (Pasaje acts as the ramp); d) a bridge provider that pays the fare on the rider's behalf;
   e) Pollar checkout. Each rail is an adapter behind one Pasaje API.
4. PAY A FARE: scan the unit's QR or type the unit name → 1 fare moves to the driver's account. The rider holds 0 SOL
   (the gas pool pays the fee through the relayer).
5. DRIVER NOTIFICATION: within seconds of each paid fare the driver's phone gets a notification (unit, rider alias,
   fares paid, time). This is the core value: no more checking transfers by hand.
6. OFFLINE FARE: the rider sends an SMS from the phone's normal SMS app: "PASAJE <unidad> <código>". Verification =
   sender phone number + hashed PIN + one-time code generated offline (HMAC counter). The backend executes the fare
   as an SPL delegate within an allowance the rider approved while online. The SMS cost comes from the rider's prepaid
   saldo (natural anti-spam). In-app signed voucher QR (from pago-local) is the low-signal mode.
7. "COROS DE LUCHA": gifted fares. Anyone can donate fares; loyal riders (>= N paid rides) can claim one when broke,
   capped per week and attested by a driver.
8. DRIVER MODE: register a unit (name, route), show its printable QR, see today's fares live, collect offline vouchers,
   cash out (Pago Móvil via provider or Coco payout — options).
9. AGENTS (x402): the pool's agent pays per-request services with x402 and sponsors fees under each rider's plan;
   a public x402 endpoint sells anonymised route/fare data.
10. LIQUIDITY: do not build a market. Only a thin, read-only connection (pool balance, fees accrued) if cheap.
</product>

<constraints>
- Devnet only. Never mainnet, never real money. Never print or commit keys; the secret census must pass before every commit.
- New Anchor program `pasaje` (Anchor 0.32.1; build with `cargo build-sbf --tools-version v1.53`; IDL with `anchor idl build`).
- Checked math; exact signer/owner/PDA checks; one event per state change; explicit error codes.
- Tests first (prove red on the old code), LiteSVM for the program, node:test for services. Gates read by exit code.
- One heavy job at a time on this 4 GB PC: `node /home/panga/MASTER_SKILL_FORGE/scripts/mem-check.mjs` + `flock /tmp/hack-heavy.lock`.
- Honest UI in Spanish: show trust levels for offline payments; no fake success when a key or rail is missing.
- Every money path gets a cross-vendor security review (Gemini, code inline) before merge.
</constraints>

<deliverables>
program `pasaje` + TS client · relayer schemas · Pasaje API (rails adapters, fare balance, history) · notifier
(chain events → Supabase → push) · SMS gateway (simulated carrier inbound) · Coco mini-app · x402 agent + endpoint ·
landing + tutorial + README per track · video scripts.
</deliverables>

<process>
Plan → one git worktree lane per piece → tests first → build → cross-vendor review → fix → the director re-runs the
gates (rebuild program + IDL in main after every merge) → merge. Max 2 passes per blocker, then document the
fallback and continue. Log every block in /home/panga/hackathon-solana/LOOP_LOG.md.
</process>

<output_format>
For each lane return (≤ 25 lines): files, tests by exit code, devnet tx links (explorer ?cluster=devnet), what needs
the owner (keys, accounts), open risks, commits.
</output_format>
```

## Skills to use and create
- Use: `solana-dev`, `master-method`, `loop-autonomo`, `investigate-first`, `verify-and-stop`, `web3-game-landing-ui`,
  `gemini-frontend-design`; Coco plugin skills `sdk`, `ui-kit`, `payments`, `notifications`, `contacts` (after install).
- Create: `pasaje-brain` (`~/.agents/skills/pasaje-brain/SKILL.md`): product rules, PDAs, rails, offline trust model,
  Venezuelan formats (Bs "1.234,56", BCV), what must never be claimed.
- Install with the owner's consent: `coco-mini-apps@coco-plugins`, `solana-foundation/solana-dev-skill`.

## Design update 2026-11-27 — "Coco signs, Solana verifies" (TRACED: Coco skill sdk/references/verify-signature.md)
Coco `signMessage` = raw `personal_sign` by the smart account's owner EOA (recoverable ECDSA secp256k1). So a FarePass
may be owned by EITHER a Solana pubkey (ed25519 signer) OR an EVM owner address (Coco). EVM-owned passes authorise
`pay_fare_evm` with a Coco signature over a fixed message, verified ON-CHAIN by Solana's Secp256k1 precompile through
the instructions sysvar (replay-protected by a per-pass nonce + expiry); the relayer pays the fee. No derived Solana key
is needed, and signature determinism does not matter. The owner-EOA ↔ Coco smart-account link is checked off-chain at
registration (Coco `verifyWalletSignature` / ECDSA module `getOwner`).

## PRIORITY 2026-11-27 (owner) — a WORKING MVP, not a complete app
The demo path that MUST work end-to-end on devnet, in this order, before anything else:
1. **Buy the fare plan** (pack: e.g. 5 USDC = 25 fares) → "te quedan 25 pasajes".
2. **Spend it**: scan the driver's QR in the phone browser → 1 tap → paid (0 SOL, relayer pays) → "te quedan 24".
3. **Driver verifies instantly**: the driver's phone shows "Pasaje recibido · Unidad 14 · hace 2 s" (no checking
   Pago Móvil by hand).
Front-end for the MVP = one web app (rider + driver pages) that opens in a phone browser. Native app (fork of
pago-local/mobile) and the Coco mini-app reuse the same payment code AFTER the MVP works.
SMS offline, coros de lucha, x402, liquidity = after the MVP. Then: video + pitch to sell it.

## PRICING DECISION 2026-11-27 (owner)
- Reference rate = market USDC price in bolívares (owner: "el USDC está en 1.000 Bs"), configurable in Config/RateFeed
  (not necessarily the BCV rate). Fare 230 Bs ⇒ 0.23 USDC per fare at 1,000 Bs/USDC.
- Launch plan: **5 USDC = 25 fares** (= 200 Bs per fare, a 13 % discount vs 230 Bs). Plans are configurable
  (price_usdc, fares).
- DECIDED by the owner: the driver receives the plan value per fare in stablecoin (option A). His gain is not the
  bolívar amount: it is protection from inflation (stable value), instant verified payment, and no time lost checking
  transfers. At scale, stablecoin rails + efficiency open the door to public/private financing.
- MVP focus (owner): sell the WORKING idea and the use of Solana tech/tools; do not argue business-model math in the
  MVP, pitch or video. Do not invent doubts about the idea; flag only real technical blockers.

## OFFLINE DESIGN UPDATE 2026-11-27 (owner) — partial signing + durable nonce + SMS (see OFFLINE_FIRMA_PARCIAL.md)
Product point 6 becomes: the rider's phone signs the fare OFFLINE (Solana partial signing; durable nonce prepared
online; fee payer = relayer fixed before signing), sends `PSJ <unidad> <k> <firma>` in ONE SMS paid from saldo; the
backend rebuilds the identical message, verifies the rider's signature, co-signs as fee payer and submits. The
delegate/PIN SMS path remains only as fallback.
- Messaging provider (premium short code) charges a commission in phone saldo for `SALDO` (fares left) and `PSJ`
  (offline fare) — Pasaje records the provider's signed billing callback; mock aggregator for the hackathon.

## FINAL SCOPE 2026-11-27 (owner) — this is the stack to finish
1. ONLINE: rider page scans the driver's QR → builds the tx → fare charged + debited ("te quedan N-1") → driver notified.
2. OFFLINE by reading the QR: the driver's static QR (unit id) is scanned without data; the phone builds + signs the
   partial-signing tx (durable nonce, fee payer = relayer) offline and delivers it by (a) ONE SMS to the messaging
   provider when there is signal, or (b) a SIGNED QR the DRIVER scans with his online phone → backend verifies the
   rider's signature, co-signs as fee payer, submits, notifies. Neither driver nor provider can forge a fare.
3. ONE WEB PAGE, openable in a phone browser AND inside Coco Wallet (WebView). Inside Coco: buy the plan with Coco USDC
   and pay online with "Coco signs, Solana verifies" (pay_fare_evm). Offline payments run in the browser page (service
   worker cache + the rider's Solana device key); a Coco WebView cannot open without data.
4. Pasaje holds a bolívar balance to pay the messaging provider live (SMS + commissions); plan revenue covers those
   costs (record each provider charge; never touch the rider's saldo directly).
5. Business model = stablecoin (USDC) volume flowing through the app at scale. No business math in the MVP pitch.

## SUPPORT & GUIDE AGENT 2026-11-27 (owner: "n8n o lo aprendido para un agente de soporte y guía")
Reuse the restaurant bot's proven patterns (restaurante/bot: Spanish parser with guard + fixed replies, human hand-off
to a Telegram admin group, webhook signature check, PII redaction; channels WhatsApp/yCloud, Telegram) and
pago-local/asistente (explain before acting + explicit "sí"). Build it as a light Node service inside api/ (no new n8n
instance now: memory). Riders: how to buy a plan, "¿cuántos pasajes me quedan?" (reads chain), how to pay offline;
drivers: register unit, enable notifications. Unknown → hand-off to a human. Knowledge = Pasaje docs + Firecrawl Local
(routes, fare announcements). Rules/fixed answers first; LLM optional (never the restaurant's DeepSeek key). n8n later
for ops workflows (daily reports).
Firecrawl Local (`cargo install firecrawl-local`, owner approved; AGPL-3.0, used unmodified as a separate service;
build with CARGO_TARGET_DIR on the D: work disk) → live USDC/Bs rate for set_rate + fare-change monitor (admin approves).

## UI SPEC 2026-11-28 (owner) — SIMPLE AND BASIC, only these options
Rider home = 5 big buttons, nothing else:
1. **Pagar pasaje** — scan the driver's QR; if there is no camera (or it fails): **select the driver by unit ID or name**
   (search/list from GET /units).
2. **Consultar pasajes** — "Te quedan N pasajes" (+ offline payments available: K).
3. **Preparar pago sin internet** — before travelling: creates/refreshes the offline slots.
4. **Pagar sin internet** — partial-signed fare delivered by ONE SMS or by a signed QR the driver scans.
5. **Comprar plan** — 5 USDC = 25 pasajes; inside Coco Wallet pay with Coco (or the other rails when available).
Plus a **support/guide bot** (chat bubble) that answers questions and reads the rider's fares.
Driver page: unit QR, live green "Pasaje recibido" cards, scan offline QR. No other screens for the MVP.

## OWNER NOTES 2026-11-28 (drivers online, app icon, x402)
- DRIVERS HAVE INTERNET (phone data or a portable MiFi/hotspot router with its own SIM — "power bank" with signal): the
  driver's phone shows the unit QR and receives the confirmation in the SAME driver page (SSE + vibration + sound).
- Rider app: very big, clear buttons + a big fare counter ("Te quedan N"). It has its own ICON (PWA manifest icon / home
  screen) and is openable from Coco Wallet (mini-app icon). Orders/payments can go over the phone network (SMS) when there
  is little or no data: the rider chooses "pago sin internet" (SMS paid from saldo) or, with weak data, the tiny signed
  payload over HTTP.
- x402 (owner's idea, implementable): the messaging provider bills Pasaje PER MESSAGE with HTTP 402; Pasaje's agent pays
  automatically in USDC from the plan revenue (machine-to-machine), instead of a manual Bs float. Demo: the mock
  aggregator answers 402 with a price → Pasaje's agent pays on the local chain → retries → message processed; recorded as
  provider_commission. Real x402 libs: @x402/core|svm|fetch|express 2.32.0, solana-mpp (SendAI). AFTER the MVP core.

## OWNER DECISIONS 2026-11-28 (Supabase, Firecrawl, style)
- SUPABASE is the database/history layer: use the official CLI as a dev dependency (`npm install supabase --save-dev`,
  `supabase init`, migrations from supabase/migrations/20261128000000_pasaje_init.sql: units, riders, payments (unique sig+ix), rail_credits,
  provider_commissions, handoffs, coros) and run it LOCAL with only the needed services (postgres, rest, realtime, auth;
  exclude studio/imgproxy/edge-runtime/logflare/vector/inbucket) because the PC has 4 GB for Linux. The notifier writes
  payments, the SMS gateway writes provider commissions, the support bot writes hand-offs; the driver page and rider
  history read them. Cloud project later with the owner's keys. (Claude plugin supabase-community/supabase-plugin only
  if needed; it requires the owner's Supabase account.)
- FIRECRAWL where useful: live USDC/Bs rate for set_rate (oracle) — prefer the keyless path (Firecrawl Cloud/CLI scrape
  without signup per its README, or Firecrawl Local) — and the fare-change monitor; label clearly what is live.
- STYLE: the app identity is a BUS + a PHONE PAYING (icon, splash, hero). Solana colors (purple #9945FF → green
  #14F195 gradients on black), Seeker-app look: AMOLED black, big rounded buttons, bold type, high contrast, haptics on
  mobile. Same identity on web, Coco mini-app and the native app.
- UPDATE (owner, efficiency): build NOW with the local adapters that already work (JSONL fallback in notifier, sms billing,
  soporte hand-offs); connect SUPABASE CLOUD (free tier, zero local resources) at the END for delivery: `npm i -D supabase`
  only to push migrations (`supabase db push`) to the owner's project; optional pgvector for the bot's knowledge.
  No local Supabase Docker stack. Firecrawl = optional knowledge ingestion for the support bot (fare announcements,
  routes, FAQ pages → soporte/kb) when Firecrawl Local is installed; it does not answer messages.
- RATE ALERTS (owner, extra benefit): reuse the oracle's live USDC/Bs rate (BCV + market; Firecrawl Local when installed)
  to notify riders when it rises or falls beyond a threshold they choose (default ±2 %): "El dólar subió a 1.020 Bs (+2 %).
  Buen momento para comprar tu plan". Channels: app/page notification, Coco notification, optional Telegram. Daily-use hook
  (Mobile judges score stickiness). After the core; small service rates/ + one screen toggle.
