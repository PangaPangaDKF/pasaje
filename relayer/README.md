# Pago Local relayer — the user never needs SOL

A small Node HTTP service (no framework) that is the **fee payer** for Pago Local payments. The user signs
their own payment; the relayer checks it, adds the fee-payer signature and sends it. The relayer's SOL comes
from the on-chain `GasPool` (`refill_relayer`, whitelisted relayers only, daily cap, never below rent).

```
app (MWA signTransactions, fee payer = relayer) --POST /relay--> relayer: validate -> limits/breaker -> sign -> simulate(sigVerify) -> send
                                                                    |
                                       balance < 0.005 SOL ---> refill_relayer from GasPool (on-chain daily cap)
```

## Devnet proof (2026-11-27)

A **fresh user with 0 SOL** (got only 2 test USDL from the devnet faucet instruction; the admin paid for
its token account) paid 1.25 USDL to the demo merchant through `POST /relay`:

| Item | Value |
|---|---|
| Payment tx (fee payer = relayer) | [5PaiGDat…](https://explorer.solana.com/tx/5PaiGDatdvtLcHnJ98UCaWj6rRBtc1zaUZ8AbWV5r6YhZWdynGEUj3k57mW19pNAC3jyymR3F35T6tziJSEgqaxY?cluster=devnet) — fee 0.00001 SOL paid by the relayer |
| User | [`2XUNtwWgLfJCrrzm5aQtURD8eSwcQAVPGwBmSuKp5Rik`](https://explorer.solana.com/address/2XUNtwWgLfJCrrzm5aQtURD8eSwcQAVPGwBmSuKp5Rik?cluster=devnet) — SOL before **0**, after **0** (`solana balance … --url devnet` → `0 SOL`), USDL 2 → 0.75 |
| Relayer | [`4nzdqakGu4stLtkAk3G7GwPoN6DiN6mf7AFcBYoZ12So`](https://explorer.solana.com/address/4nzdqakGu4stLtkAk3G7GwPoN6DiN6mf7AFcBYoZ12So?cluster=devnet) |
| Added to the GasPool relayer list (`set_relayers`, admin) | [tagUnrB2…](https://explorer.solana.com/tx/tagUnrB2khnbh1v8PDyVLVSk1JjMpMkC7uPnT6j6dobVzmKH4ZS5DG6CkzM9d7k323Ef4NRmqyGyCM6r3aXuhu7?cluster=devnet) |
| Funded from the GasPool (`refill_relayer`, 0.015 SOL) | [2enaSMts…](https://explorer.solana.com/tx/2enaSMtsgQDNvEuKTebLMA3ddZZ55KpM9VkbhMtgHx73onk4rMv1NCi9W787Le8VAfP4jqhcRKJpq4c7F2kGoC6T?cluster=devnet) |
| User's USDL from the faucet (admin paid) | [5GoxmdMp…](https://explorer.solana.com/tx/5GoxmdMpPqCRW5NF858NGSRzpPi5M3fWWxsN4F7Egd1m1kzjvkpWT3eY7UZRTgwCz9vGznPWrNqNj237ZdZbZY3N?cluster=devnet) |

**Re-proof with the hardened validator (2026-11-27, after the security review below):** fresh user
[`4qN8ReG7…`](https://explorer.solana.com/address/4qN8ReG7RDA2MQJob9hBSQNkpTcZ3kTXY39ygWUkeT1G?cluster=devnet), SOL 0 → 0, USDL 2 → 0.75,
payment [5zNbtpiF…](https://explorer.solana.com/tx/5zNbtpiFpzuHHmBmtDAh4t3GYVM1KGvoWjjzkvygaoVCYqJ8k57YzaR4m1JapwTZKMiR4TWvHqBfebBw1oqtr3iQ?cluster=devnet)
(faucet [2NpGHPEw…](https://explorer.solana.com/tx/2NpGHPEwyVphb49goXP3kFMCWz1ePsijSMYNK19rmYz1TqF6ZNkpGfWY1hQJQqRhxaDnt9pnWTcVbmCV6nB4tVuj?cluster=devnet)).

Raw data: [`devnet-proof.json`](devnet-proof.json) (now holds the re-proof). Admin wallet spent ≈ 0.0015 SOL in total (the user's token account rent + fees).
The program on devnet is still v0.1 (see `../DEPLOY.md`); `pay_merchant` has the same accounts and bytes in v0.2.

## Run

```bash
cd relayer
cp -al ../anchor/node_modules node_modules      # or: npm install
node scripts/register.mjs --dry-run              # shows what the admin step would do
node scripts/register.mjs                        # admin (~/.config/solana/id.json): set_relayers + first refill
npm start                                        # PORT=8787, RPC_URL=https://api.devnet.solana.com
node scripts/devnet-proof.mjs                    # repeat the 0-SOL proof above
npm test                                         # 39 tests: 21 LiteSVM (real pago_local.so) + 18 offline validator tests
```

`register.mjs` keeps the relayers already listed (max 5) and the daily cap, and stops if the admin would drop below
0.4 SOL. The first refill uses the **admin as fee payer**: a brand-new relayer has 0 SOL and could not pay its own fee.

- **Key:** `~/.config/pago-local-relayer/relayer-keypair.json`, created on first run with mode 600 (or `RELAYER_KEYPAIR`). Never printed, never returned by `/health`, never in git.
- **Tests** need `../anchor/target/deploy/pago_local.so` + `../anchor/target/idl/pago_local.json` (build in `anchor/`, see its README). Tests that cannot find them are reported as *skipped* — skipped means **not run**.

## API

`POST /relay` `{"tx": "<base64 v0 tx>"}` → `200 {"signature","explorer","feeLamports","flows"}` or `4xx/5xx {"error": CODE, "message"}`.
The tx must have **the relayer as fee payer** (from `GET /health`) and be signed by the user already (wallet `signTransactions`, not `signAndSend`).

`GET /health` → relayer pubkey, `balanceLamports`, `budgetLeftLamports`, `circuitOpen`, `spentLastWindowLamports`, `registered` (on the on-chain list), GasPool lamports / daily cap / spent today.

## Threat model: what the relayer will and will not sign

The relayer's only asset is its SOL. Every rule below exists so that a request can cost it **at most one capped fee**.

**Signs only when ALL of these hold** (`src/validate.mjs`, checked before the key is touched):

| Rule | Error code |
|---|---|
| Fee payer (account 0) is the relayer | `WRONG_FEE_PAYER` |
| The relayer appears **only** as fee payer: not in any instruction's accounts (so never writable elsewhere, never a signer of an instruction, never a `SystemProgram.transfer` source), not as a program | `RELAYER_AS_ACCOUNT`, `RELAYER_AS_PROGRAM`, `RELAYER_REUSED` |
| Wire bytes decode, re-encode to exactly the same bytes (no trailing data), header and every program/account index in bounds, no duplicate keys | `BAD_TX` |
| Every instruction's program is allowlisted: `pago_local` **sponsored** instructions (`pay_merchant`, `redeem_voucher`, `topup_allowance`, `rotate_device_key`, `cancel_deposit` — none creates an account, so no rent), Ed25519 precompile (one, one signature, only with `redeem_voucher`), ComputeBudget (limit/price only), ATA **create-idempotent** for the USDL mint (payer = the user, never the relayer). Admin instructions (`faucet`, `set_relayers`, `refill_relayer`, …), System, SPL Token direct calls, Memo and anything else: refused | `FOREIGN_PROGRAM`, `NOT_SPONSORED`, `ED25519`, `COMPUTE_BUDGET` |
| **Exactly one** sponsored instruction, with its IDL shape (`SCHEMAS` in `src/constants.mjs`): exact data length, exact account count, signer account = the tx's user (`keys[1]`), fixed accounts (config, token program, instructions sysvar), derived PDAs (allowance, allowance vault), writable accounts writable | `TOO_MANY_FLOWS`, `BAD_INSTRUCTION` |
| No address lookup tables (every account is visible to the checks) | `LOOKUP_TABLES` |
| 2 signers max (relayer + one user); signature vector length = header; relayer slot empty; user signature valid over the exact message (strict RFC 8032, `zip215: false`) | `NO_USER_SIGNER`, `TOO_MANY_SIGNERS`, `BAD_TX`, `MISSING_SIGNATURE`, `BAD_SIGNATURE` |
| Compute unit price ≤ 50 000 µlamports **only with an explicit** limit; limit 5 000…400 000; one of each; no accounts; total fee ≤ 50 000 lamports | `PRIORITY_FEE_CAP`, `COMPUTE_BUDGET` |
| Transaction ≤ 1232 bytes, HTTP body ≤ 4 KB | `TOO_LARGE` |
| Recent blockhash still valid (else the user re-signs) | `STALE_BLOCKHASH` |
| Rate limits: 30 req/min per IP, 6/min and 100/day per user pubkey | `RATE_LIMITED` (429) |
| Daily fee budget (default 0.02 SOL ≈ 2 000 payments) | `OVER_BUDGET` (503) |
| Circuit breaker: fees committed in the last hour ≤ 0.005 SOL **and** balance not more than 0.01 SOL under the hour's peak; when tripped, all relaying pauses 10 min | `CIRCUIT_OPEN` (503) |
| Failure bans: 5 failed simulations (or sends that failed on-chain) in 10 min ban that user pubkey **and** that IP for 15 min | `TEMP_BANNED` (429) |
| Simulation (with signature check, `sigVerify: true`) succeeds — a payment that would fail costs nothing. The relayer broadcasts itself; co-signed bytes are never returned | `SIMULATION_FAILED` |

**Will not do:** pay rent for any account (first token account, deposit order, allowance → those flows stay self-paid
in the app), move its own SOL, sign anything but the fee-payer slot, or accept a tx it cannot fully see.

### Cross-vendor security review (agy, `revisiones/agy-relayer.md`) → fix → test

Each test was written first and seen failing on the old code (red), then passing after the fix.
`V:` = `tests/validate.test.mjs` (offline), `R:` = `tests/relayer.test.mjs` (LiteSVM).

| # | Finding (severity) | Fix | Tests |
|---|---|---|---|
| 1 | Sponsored instructions only checked by discriminator; many per tx; fee bleed with throwaway keys (HIGH) | Per-instruction `SCHEMAS` (data length, account count, signer = `keys[1]`, fixed accounts, PDAs, writability); one sponsored ix per tx. Service: sign → simulate with `sigVerify` → broadcast itself (already so, now pinned); global `CircuitBreaker` (hourly spend + balance drop); `FailureBan` per user **and** per IP after failed simulations / failed sends | V: `finding 1: wrong instruction data length…`, `…wrong account count…`, `…fixed accounts…`, `…signer account must be the tx's user signer…`, `…at most one sponsored…`; R: `finding 1: the relayer broadcasts itself…`, `…simulation runs with sigVerify…`, `…circuit breaker … SOL spent…`, `…circuit breaker … balance drops…`, `…failed simulations ban the user and the IP…` |
| 2 | `maxCuLimit` bypass / fee under-estimate when no CU limit is set (MEDIUM) | A CU price now **requires** an explicit CU limit (bounded 5 000…400 000), so the priority fee is exact. Without a price the CU count does not change the fee, so the app's ATA + ed25519 + redeem tx (no budget ixs) stays valid — this is why the limit is not demanded *always* | V: `finding 2: a compute unit price without an explicit compute unit limit is refused` |
| 3 | Out-of-bounds indexes crash with `TypeError` (500) (MEDIUM) | Header + every program/account index bounds-checked before any lookup; re-encode must equal the input (trailing bytes refused); every failure is `RelayError` 400 | V: `finding 3: out-of-bounds…`, `…trailing bytes…`, `…fuzz — 500 randomly mutated transactions never crash…` |
| 4 | Relayer slot / signature vector not checked (MEDIUM) | `signatures.length === numRequiredSignatures` (web3.js already refuses on decode; now explicit too), relayer slot must be all zeros, each signature 64 bytes and verified over the exact message | V: `finding 4: signature count…`, `…relayer signature slot must be empty…`, `finding 4/7: a user signature over a different message, or from a non-canonical key…` |
| 5 | ATA create-idempotent: funder, derivation, count (MEDIUM) | Funder = the user, writable signer; ATA = USDL derivation of its owner, writable, and one of the sponsored instruction's token accounts; at most one per tx | V: `finding 5: ATA funder must be the user…`, `finding 5: the ATA must be the USDL derivation…` |
| 6 | Duplicate `SetComputeUnitPrice(0)` bypass, zero CU limit (LOW) | `cuPrice` starts as `null` (any duplicate refused); limit < 5 000 refused | V: `finding 6: zero CU limit and duplicate compute-budget instructions…` |
| 7 | Hygiene: duplicate keys, short ed25519 data, accounts on builtins, trailing bytes, ZIP-215 leniency (LOW) | All keys unique; ed25519 data ≥ 112 bytes, header `[1, 0]`, no accounts; ComputeBudget takes no accounts; `redeem_voucher` must carry its ed25519 check; `ed25519.verify(…, { zip215: false })` (a non-canonical identity key with a universal signature is now refused) | V: `finding 7: duplicate account keys…`, `finding 7: ed25519 needs a full single-signature payload…`, `finding 4/7: …non-canonical key…` |

**Refills:** when its balance is below 0.005 SOL the relayer calls `refill_relayer` up to 0.015 SOL, never more than the
on-chain daily cap left and never below the pool's rent floor (`planRefill`, same rules as the program).

**Residual risks (honest):**
- A user can race the relayer (move USDL away between simulation and landing): the tx fails on-chain and the relayer loses one fee (≤ 0.00005 SOL). Bounded by the per-user and per-IP rate limits and the daily budget.
- Rate limits, the daily budget, the circuit breaker and the bans are **in memory**: a restart resets them. The hard backstop is the on-chain GasPool daily cap (0.05 SOL/day on devnet): the relayer can never get more than that per day.
- Behind a proxy set `TRUST_PROXY=1` so the per-IP limit uses `X-Forwarded-For`; otherwise every user shares the proxy's IP.
- Per-pubkey limits do not stop an attacker with many fresh keys; the per-IP limit, the failure bans, the hourly circuit breaker and the daily budget do (a sybil with many IPs can burn at most 0.005 SOL/hour before the breaker pauses relaying, and the daily budget overall). The breaker is a pause for everyone: an attacker can cause a 10-minute outage, by design cheaper than losing SOL.
- `cancel_deposit`'s order account cannot be checked offline (its PDA seed is the order id held in the order itself); simulation is the check.
- The relayer key is a hot key on the server; it holds at most ~0.015 SOL by design.

## In the app

`mobile/src/solana/relay.ts` + `usePago().send` (`mobile/src/features/pago/pago-ui.tsx`): when `EXPO_PUBLIC_RELAYER_URL` is set and
every instruction is sponsorable, the app builds the tx with `feePayer = relayer`, the wallet **only signs**, and the app POSTs it.
If the relayer is unreachable, rate-limited or out of budget **before** anything was sent, the app asks in Spanish
("Pago sin SOL no disponible … Puedes pagar tú la comisión") and only then uses the old self-paid path. A network error **after**
posting is treated as "unknown outcome" (check the history) so the user is never charged twice.
Not yet tried on a phone or emulator wallet: it relies on the standard MWA `sign_transactions` method accepting a tx whose fee payer is someone else (unverified on a device).
