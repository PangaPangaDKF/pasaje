# pasaje program — CHANGELOG

## 0.2.0 — 2026-11-27 · security fixes (Gemini review `revisiones/agy-pasaje.md`, findings 1-8)

Instruction names and existing argument order are unchanged. New accounts/arguments are appended at the END.
Account layouts changed (Config, RateFeed, FarePass grew): a fresh deploy + `init_config` is required (nothing was deployed yet).

### Changed instructions (appended arguments / accounts)
| Instruction | Change | Finding |
|---|---|---|
| `init_config` | + arg `cluster: String` (1-16 chars `[a-z0-9-]`, e.g. `"devnet"`, `"localnet"`); + accounts `program` (= pasaje program id), `program_data` (its ProgramData PDA); signer `admin` must be the program upgrade authority; `treasury` must not be the vault nor owned by the Config PDA | 3, 7, 5 |
| `update_config` | `treasury` must not be owned by the Config PDA (this also excludes the vault) | 5 |
| `register_unit` | + signer account `approver` (the admin or an allowlisted unit registrar); name charset is strict; route refuses control chars | 1, 2 |
| `set_rate` | after the first rate: >= 60 s between updates (`RateTooSoon`) and at most ±25 % per update (`RateJumpTooLarge`) unless the admin armed `allow_rate_jump` (one shot) | 4 |
| `credit_pack` | + account `receipt` = PDA `["rail_ref", operator, rail_ref]` (`init`, paid by the operator); a repeated `rail_ref` fails ("already in use"); zero `rail_ref` refused | 8 |
| `sms_pay_fare` | `fare_ref` must be non-zero and not among the pass's last 4 SMS fare_refs (`DuplicateFareRef`) | 8 |
| `pay_fare_evm` | signed message is now `PASAJE v1|<cluster>|<program>|<pass>|<unit>|<fares>|<nonce>|<expiry>`; CPI refused | 3, 6 |
| `set_sms_delegate_evm` | signed message `PASAJE v1|<cluster>|<program>|<pass>|SMS|<delegate>|<max>|<nonce>|<expiry>`; + account `config` (read-only, last); CPI refused | 3, 6 |

### New instructions
- `set_unit_registrars(registrars: Vec<Pubkey>)` — admin; max 8. Accounts: `admin`, `config`.
- `reassign_unit(active: bool)` — admin only: new driver + payout + active flag. Accounts: `admin`, `config`, `unit`, `new_driver`, `driver_token` (mint = config mint, authority = new_driver).
- `allow_rate_jump()` — admin; arms a one-shot override of the ±25 % limit (not of the 60 s interval). Accounts: `admin`, `config`, `rate_feed`.
- `set_rate_authority(rate_authority: Pubkey)` — admin. Accounts: `admin`, `config`.
- `transfer_admin(new_admin: Pubkey)` — admin proposes (default key cancels). Accounts: `admin`, `config`.
- `accept_admin()` — the proposed admin signs. Accounts: `new_admin`, `config`.

### State
- `Config` + `unit_registrars: Vec<Pubkey>` (max 8), `pending_admin: Pubkey`, `cluster: String` (max 16).
- `RateFeed` + `jump_allowed: bool`.
- `FarePass` + `sms_recent_refs: [[u8; 16]; 4]`, `sms_ref_cursor: u8`.
- New account `RailReceipt { bump }`.

### Events
- `UnitRegistered` + field `approver` (last). New: `UnitReassigned`, `UnitRegistrarsSet`, `RateJumpAllowed`, `RateAuthoritySet`, `AdminProposed`, `AdminChanged`.

### Errors (appended; existing codes keep their numbers)
`NotUnitRegistrar`, `RateTooSoon`, `RateJumpTooLarge`, `InvalidTreasury`, `NotPendingAdmin`, `CpiNotAllowed`, `DuplicateFareRef`, `InvalidCluster`, `NotUpgradeAuthority`.

### Client (`client/index.mjs`)
- `evmFarePayload` / `evmSmsPayload` / `evmFareMessage` / `evmSmsMessage` require `cluster` (throw without it); `fetchCluster(program)` reads `Config.cluster`.
- `builders.initConfig(..., { ..., cluster })`; `builders.registerUnit(driver, driverToken, name, route, approver)` (approver must sign);
  `payFareEvmIxs` / `setSmsDelegateEvmIxs` opts take `cluster`; `creditPack` adds the receipt PDA automatically.
- New builders: `setUnitRegistrars`, `reassignUnit`, `allowRateJump`, `setRateAuthority`, `transferAdmin`, `acceptAdmin`.
- New exports: `PROGRAM_DATA`, `BPF_LOADER_UPGRADEABLE`, `railReceiptPda`, `UNIT_NAME_RE`, `fetchCluster`.
- `normalizeUnitName` throws on anything but ASCII letters, digits, space, hyphen (tabs no longer accepted).

### Notes
- Finding 6: introspection assumes top level. The program now refuses CPI (`get_stack_height() == TRANSACTION_LEVEL_STACK_HEIGHT`)
  and checks that the current top-level instruction is pasaje's. Not unit-tested through a CPI (needs a caller program);
  the top-level paths are covered by the EVM tests.
- Finding 8: credit_pack dedup is permanent (receipt PDA, ~0.0009 SOL rent per deposit, paid by the operator);
  sms_pay_fare dedup is a 4-entry window per pass (no rent per fare), enough for gateway retries.
- Deploy: init_config must be sent by the upgrade authority (the deploy wallet) with `cluster: "devnet"`.
