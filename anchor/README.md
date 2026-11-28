# pasaje — Anchor program (core)

Bus fares for Venezuela on Solana. A rider holds N fares in a `FarePass`; paying moves one fare's
value from the program vault to the unit driver. Owners are a Solana key **or** an EVM address
(Coco Wallet: "Coco signs, Solana verifies"). Program id (devnet, not deployed yet — see
[`DEPLOY.md`](DEPLOY.md)): `27kAs8SqqeMek7KoZTas5WpDhFtLHCdD6VaXnNhxdTHn`.

Reused from `pago-local/anchor` (reviewed, F1–F11): `RateFeed` + max-age check, `GasPool`
(relayer list, daily cap reset only on a strictly newer day, rent floor), instructions-sysvar
precompile reader pattern (here for Secp256k1), checked math, error style, LiteSVM harness.

## Accounts

| Account | PDA seeds | Holds |
|---|---|---|
| `Config` | `["config"]` | admin, mint (+decimals), `fare_bs_cents` (220.00 Bs = 22 000), rate authority, max rate age, `fee_bps` (≤ 1000) + treasury token account, rail operators (≤ 8), counters `total_backing`, `total_fees`, `total_fares_sold`, `total_fares_paid` (thin read-only liquidity view) |
| `RateFeed` | `["rate"]` | Bs per USD × 10⁴, `updated_at`, source hash |
| vault | `["vault"]` | ONE SPL token account (authority = Config PDA) backing every pass |
| `Unit` | `["unit", sha256(normalized name)]` | driver, driver token account, name (≤ 32 B), route (≤ 48 B), active, fares_collected. Normalized = trim, collapse spaces/tabs, ASCII lowercase |
| `FarePass` | `["farepass", owner key bytes]` — 32 B Solana key, or the 20 B EVM address | kind (0 Solana / 1 EVM), owner (32 B, EVM left-padded), fares_remaining, **backing**, price_per_fare (latest pack), rides_total, nonce, SMS delegate (key, max/day, day_index, used_today) |
| `GasPool` | `["gas_pool"]` | relayers (≤ 5), daily lamport cap |

The two owner kinds use seeds of different length, so they can never land on the same PDA.

## Instructions

Admin: `init_config`, `update_config` (fare, fee, max age, treasury), `set_rail_operators`,
`set_rate` (rate authority), `init_gas_pool`, `set_relayers`, `fund_gas_pool`, `refill_relayer`.
Drivers: `register_unit`, `set_unit_active`, `update_unit_payout`.
Fares in: `buy_pack(kind, owner, fares)` (any signer, also gifts), `credit_pack(kind, owner, fares, rail_ref)` (allowlisted rail operator only; the backing USDC moves from the operator's own token account in the same instruction — no unbacked credit).
Fares out: `pay_fare(fares, ref)` (kind 0, owner signs), `pay_fare_evm(fares, nonce, expiry)` (kind 1, relayer submits), `sms_pay_fare(fares, ref)` (SMS delegate signs, per-day cap).
SMS delegate: `set_sms_delegate` (kind 0), `set_sms_delegate_evm` (kind 1, signed action; zero key + max 0 revokes), `revoke_sms_delegate` (kind-0 owner or the delegate).
Every state change emits an event (`ConfigUpdated`, `RailOperatorsSet`, `RateUpdated`, `UnitRegistered`, `UnitActiveSet`, `UnitPayoutUpdated`, `PackBought`, `PackCredited{rail_ref}`, `FarePaid{unit, driver, pass, fares, amount, driver_amount, fee, fares_remaining, fare_ref}`, `SmsDelegateSet`, `SmsDelegateRevoked`, `RelayersSet`, `GasFunded`, `GasRefilled`).

## Design choices

- **One vault, not one ATA per pass.** Simpler and cheaper (no ~0.002 SOL token-account rent per rider, fewer accounts per tx, one authority). Per-pass exactness comes from `FarePass.backing`; the invariant `vault == Σ pass.backing == config.total_backing` is tested over a 100-step random run.
- **Price** = `ceil(fare_bs_cents × 10^(decimals+2) / bs_per_usd_e4)` token units, fixed at purchase; a stale (or never set) rate is refused.
- **Mixed prices** (a top-up after the rate moved): the pass keeps its exact token `backing`; paying `n` fares moves `floor(backing × n / fares_remaining)` and the last fares take the exact remainder, so nothing is stranded and the driver gets the value the rider paid. `price_per_fare` shows the latest pack price.
- **Fee**: `fee = floor(value × fee_bps / 10 000)`, driver gets `value − fee` → driver + treasury == value exactly.
- Caps: ≤ 5 fares per payment, ≤ 1000 per pack, SMS ≤ 20 fares/day.

## EVM (Coco) authorisation

The transaction carries a Secp256k1 precompile instruction **right before** the pasaje instruction:
one signature, and its signature / eth-address / message offsets all point inside that same
instruction (instruction index == its own index). The program reads it through the instructions
sysvar and requires: eth address == pass owner, signed bytes exactly equal to

```
"\x19Ethereum Signed Message:\n" + <payload byte length, decimal> + payload
pay_fare_evm:         PASAJE v1|<cluster>|<program id>|<pass pda>|<unit pda>|<fares>|<nonce>|<expiry>
set_sms_delegate_evm: PASAJE v1|<cluster>|<program id>|<pass pda>|SMS|<delegate>|<max_fares_per_day>|<nonce>|<expiry>
```

(`<cluster>` = `Config.cluster` set at init, e.g. `devnet`: a signature for one cluster fails on another; keys in base58, numbers in decimal ASCII; CPI refused), `now <= expiry`, `nonce == pass.nonce` (then +1).
This is what Coco `signMessage` (= `personal_sign`) produces. Client: `evmFareMessage()`,
`evmSmsMessage()`, `secp256k1Ix()`, `builders().payFareEvmIxs()` in [`client/index.mjs`](client/index.mjs).
`pay_fare_evm` costs ~39k CU.

## Build / test

Toolchain as pago-local: `anchor-cli 0.32.1`, `solana-cli 2.3`, platform-tools **v1.53**.

```bash
cd anchor
cargo build-sbf --tools-version v1.53          # target/deploy/pasaje.so (430 944 bytes)
mkdir -p target/idl target/types
anchor idl build -o target/idl/pasaje.json -t target/types/pasaje.ts
npm install && npm run client:sync              # copies IDL + types into client/
npm test                                        # LiteSVM, 21 tests, no validator
```

Tests (`tests/*.test.mjs`): `core` (config auth, units, buy/credit, pay, attacks, mixed prices, 100-step invariant), `evm` (real personal_sign with @noble/curves: happy path, wrong key, forged address, tampered unit/fares/nonce/expiry, unprefixed message, replay, future nonce, expired, precompile missing / not adjacent / two signatures / offsets into another instruction, wrong pass kind, SMS action via EVM), `sms` (daily cap, strict day advance, clock rollback, set/revoke rules, gas pool). A mutation run (index check, strict-day rule and nonce check removed) turned 4 tests red.

## Extension points (later lanes)

- Gifted fares / "coros": `pay_core()` is the single payment path; a new instruction can draw from a gift pool and call it. `buy_pack` already lets anyone fund any pass.
- New rails: add the operator key with `set_rail_operators`; `rail_ref` carries the off-chain reference.

## Honest risks

- Config admin and rate authority are single keys; no rate max-jump guard on-chain (the oracle has one off-chain).
- The SMS delegate is trusted up to `max_fares_per_day` per day (≤ 20); revoke is immediate.
- A signed EVM message stays valid until `expiry` while its nonce is current — keep expiry short (minutes).
- No refund / close of a pass yet (fares are prepaid rides by design).
- Not deployed; not yet cross-vendor reviewed.
