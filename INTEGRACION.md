# Pasaje — integración local (MVP core)

**En simple:** con un solo comando se levanta una blockchain Solana local con el programa `pasaje`, el relayer (paga
el gas), la API, el notificador del chofer y la pasarela SMS con un agregador simulado. Después un script hace la demo
de verdad (transacciones reales en el validador local) y imprime PASS/FAIL con tiempos. Devnet se activa cuando haya SOL.

## How to run

```bash
cd pasaje-lane-integracion
node /home/panga/MASTER_SKILL_FORGE/scripts/mem-check.mjs && node /home/panga/MASTER_SKILL_FORGE/scripts/disk-check.mjs --montar
flock /tmp/hack-heavy.lock scripts/local-demo.sh            # run the 6 steps, then stop everything (exit 0 = all PASS)
KEEP=1 flock /tmp/hack-heavy.lock scripts/local-demo.sh     # same, but leave the services up for the web lane (Ctrl-C stops)
```

Needs: `anchor/target/deploy/pasaje.so` (program 0.2, 542 152 bytes), `node_modules` in `anchor/`, `api/`, `relayer/`
(hard links from main). Everything heavy lives on the work disk: ledger `/mnt/wsl/trabajo/psj-ledger`
(`--limit-ledger-size 10000`), keys `/mnt/wsl/trabajo/psj-keys` (mode 600, generated once, never printed), run data and
logs `/mnt/wsl/trabajo/psj-data` (wiped each run). Every process is started by the script and killed by PID (trap).

| Service | Port | Started with |
|---|---|---|
| solana-test-validator | 8899 / 8900 | `--upgradeable-program 27kAs8… pasaje.so psj-keys/admin.json` (upgrade authority = local admin, so `init_config` passes the 0.2 upgrade-authority check) |
| relayer | 8787 | `RELAYER_KEYPAIR`, `NONCE_STORE`, `RELAYER_ADMIN_TOKEN` (random per run, shared with the API only) |
| api | 8790 | `RELAYER_URL`, `RELAYER_ADMIN_TOKEN`, `CLUSTER=localnet`, `API_CACHE_MS=0` |
| notifier | 8791 | `RPC_URL`, `WS_URL` → `onLogs(program, "confirmed")` → SSE `/driver/:unit/stream` |
| sms-gateway | 8792 | `PASAJE_API_URL`, `AGG_MOCK=1` (mock aggregator ON; off by default) |

`scripts/local-init.mjs` (admin = upgrade authority): local 6-decimal USDC-like mint, `init_config(cluster "localnet",
fee 1 %)`, `set_rate 1.000,00 Bs/USDC`, gas pool + relayer allowlisted + funded, rail operator (Coco USDC deposits),
unit **"14" · Petare–Chacao** approved by admin, rider with 10 test USDC and **0 SOL**.

**Pricing (PROMPT_MAESTRO "PRICING DECISION"):** the program prices a fare as `fare_bs / rate` and has no plan discount,
so `Config.fare_bs_cents = 20 000` (200,00 Bs = the launch plan value per fare) with rate 1.000,00 Bs/USDC →
0,20 USDC per fare → **5 USDC = 25 fares exactly** (`GET /plans` → `matches_plan: true`). The street fare (230 Bs) is
shown off-chain (`STREET_FARE_BS`). Driver gets 0,198 USDC per fare (1 % fee to treasury).

## What each demo step proves (last run 2026-11-28, all PASS)

| # | Step | Proves | Measured |
|---|---|---|---|
| 1 | Buy plan → "te quedan 25 pasajes" | `POST /buy/intent` builds `[transfer(relayer→rider, exact FarePass rent), buy_pack]` at the ON-CHAIN price; rider signs; relayer validates + co-signs as fee payer; rider SOL stays 0 | 6,4 s (see issue 1) |
| 2 | Pay by the unit QR URL → "te quedan 24" | `/pagar/14` → `POST /pay/intent` (pay_fare + Solana Pay `reference` as read-only account) → rider signs → `/pay/submit`; `GET /pay/status/:reference` finds the tx; rider SOL 0 | confirm 487 ms; **driver SSE 491 ms** after submit (arrives ~50 ms before the HTTP reply) |
| 3 | Coco-style EVM payment | operator `credit_pack` (receipt PDA) credits an EVM-owned pass; Coco personal_sign over `PASAJE v1|localnet|…`; API puts the secp256k1 ix at index 0 right before `pay_fare_evm`; relayer is the only signer | **driver SSE 393 ms**; Coco pass 25 → 24 |
| 4 | OFFLINE by SMS → "te quedan 23" | `/offline/setup` creates 5 durable-nonce accounts (authority = relayer); phone builds + signs OFFLINE (`api/src/offline-builder.mjs`); SMS `PSJ 14 0 <firma>` (97 chars) → mock aggregator (tariff 25,00 Bs to saldo) → signed MO → coordinator rebuilds the identical bytes, verifies the Ed25519 signature, relayer co-signs (fee payer + nonce authority) → signed billing callback → provider commission 10,00 Bs recorded | **driver SSE 470 ms** after the SMS; reply "Pasaje pagado a Unidad 14. Te quedan 23. Pagos sin internet disponibles: 4." |
| 4b | Replayed SMS | a second delivery (new provider id) hits the redeem idempotency: no second charge | "Ese pago … ya estaba registrado. No se cobro de nuevo." |
| 5 | OFFLINE signed QR via the driver's page → "te quedan 22" | `POST /driver/relay-qr {payload}` (143-char QR); a QR signed by another key → 401 | **driver SSE 164 ms** after the scan |
| 6 | `SALDO` by SMS | enrolled number only; reads chain + coordinator | "Te quedan 22 pasajes. Pagos sin internet disponibles: 3." (tariff 15,00 Bs) |

Step 3 uses a **separate EVM-owned pass** (the program keys passes by owner kind: a Coco address cannot spend a Solana
key's pass). So the Solana rider goes 25 → 24 → 23 → 22 and the Coco pass 25 → 24; the brief's "23 / 22 / 21"
sequence is not possible with two owner kinds. Results JSON: `/mnt/wsl/trabajo/psj-data/demo-results.json`.

## Endpoints added / changed

API (`api/server.mjs`): `GET /plans`, `POST /buy/intent`, `GET /pay/status/:reference`, `POST /offline/setup`,
`GET /offline/slots/:owner`, `POST /offline/redeem`, `POST /driver/relay-qr`; `GET /pass/:owner` adds `offline_slots`;
`/pay/intent` returns a `reference`; EVM messages carry the cluster tag. `program-contract.mjs` is bound to
`anchor/client/pasaje.json` (`alignWithIdl()` → `[]`) and its instructions are byte-identical to `anchor/client` builders (test).

Relayer: exact per-instruction schemas for program 0.2 (`set_sms_delegate_evm` + config), optional read-only
`reference` on pay_fare / pay_fare_evm, strict secp256k1 layout (offsets 32/12/97, own index, exact length, adjacency),
**AdvanceNonceAccount only as ix 0, only on a relayer-owned nonce registered to that rider, followed by exactly one
pay_fare signed by that rider**, nonce value checked against the chain before signing (`NONCE_USED`), `POST /nonce/setup`
(admin token) + `GET /nonce/:owner`, re-broadcast until confirmed.

SMS gateway: `PSJ <unidad> <k> <firma>` (parsed on the raw text: base58 is case-sensitive), `SALDO`,
`POST /enroll-offline`, `POST /sms/billing` (signed callbacks, idempotent, JSONL + Supabase `provider_commissions`),
`POST /aggregator/mo` (mock, `AGG_MOCK=1` only), `GET /billing` (commissions + Pasaje bolívar float).

## Offline hardening (agy-offline review, 2026-11-28)

Triage + fixes + tests: `OFFLINE_SECURITY.md`. Contract changes: `POST /offline/setup {owner, ts, proof}` where
`proof` = base58 Ed25519 signature of `PASAJE offline-setup|<owner>|<ts>` (unix s, ±300 s) — or header
`x-relayer-token` for internal callers; anonymous → 401. `GET /offline/slots/:owner` is read-only. Redeem is idempotent
on (owner, k, rider signature), one in flight per slot, persisted before relaying; new `502 RELAY_UNCERTAIN` (retry is
safe). Both JSON stores refuse to start when corrupt. Relayer: nonce txs must be the canonical offline fare (1 fare,
fare_ref of the nonce, no reference account, sysvar read-only), unreferenced account keys refused, nonce account must
be System-owned and initialized; setup single-flight per owner, addresses recorded before funding, `allSettled`.
Demo re-run 2026-11-28: ALL PASS (step 4 now also checks that an anonymous setup gets 401).

## Tests (exit codes)

`api` 53/53 · `relayer` 18/18 (incl. ~2 000-case fuzz) · `sms-gateway` 89/89 · `notifier` 10/10 · local demo exit 0.
Run: `cd <svc> && node --test tests/*.test.mjs`.

## Switch to devnet

1. Deploy per `anchor/DEPLOY.md` (needs ~2,5 devnet SOL in the deploy wallet = upgrade authority).
2. `node anchor/scripts/devnet-init.mjs 1000.0000` with `fareBsCents: 20_000` (launch plan) and `cluster: "devnet"`;
   then set_relayers/fund_gas_pool, register units (admin or registrar approves), set_rail_operators.
3. Env: `RPC_URL=https://api.devnet.solana.com`, `WS_URL=wss://api.devnet.solana.com`, `CLUSTER=devnet` for relayer /
   api / notifier; keep `API_CACHE_MS` default (2 s); real `RELAYER_ADMIN_TOKEN`, `PASAJE_SMS_ENROLL_TOKEN`;
   `AGG_MOCK` unset (real aggregator posts to `/sms/inbound` and `/sms/billing` with its own secrets).
4. Re-run `scripts/demo-flow.mjs` with `PSJ_DATA/local.json` written for devnet (mint = devnet USDC or the test mint).

## Open issues

1. The first relayed tx after the validator boots is sometimes dropped by the RPC forward; the relayer now re-broadcasts
   the same signed bytes every 2 s, so step 1 confirms in ~6 s instead of failing. Later txs confirm in ~0,5 s.
2. Offline slots: 5 per setup (each nonce account costs ~0,00145 SOL of relayer rent, not reclaimed yet); a used slot
   needs one online refresh (`GET /offline/slots`).
3. Coordinator and relayer stores are JSON files (single instance). Supabase write of provider commissions is coded
   but not exercised against a live project.
4. Not done here: web pages (web lane), Telegram/Coco notifier channels live. The cross-vendor review of the relayer
   nonce rule and offline coordinator is done and fixed (`OFFLINE_SECURITY.md`).
