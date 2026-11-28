### Audit Scope Notice

Only the off-chain relayer validator (`validate.mjs`, lines 1–266) was provided in this request. The Anchor 0.32 on-chain program(s) referenced in the focus list (Ed25519 offline voucher sysvar verification, nonce bitmap replay, `DepositOrder`, provider collateral, `RateFeed`, `GasPool`, on-chain token/PDA/signer/arithmetic/fee accounting) and `./constants.mjs` (`SPONSORED`, `SCHEMAS`, `farePassPda`) were **not** included and therefore could **not** be audited here. All findings and verified-safe areas below apply strictly to `validate.mjs`.

---

### Findings

#### 1. Unverified Secp256k1 Signature & Unbound Payload in EVM Flows
- **Severity**: `HIGH`
- **Lines**: `validate.mjs:179-188`, `validate.mjs:195-200`, `validate.mjs:260-261`
- **Exploit Scenario**:
  For EVM flows (`schema.signer === "relayer"`), `nSig === 1`, so only the relayer signs the Solana transaction and step 5 performs no user Ed25519 verification. Lines 179–187 check only the binary *layout* of the `Secp256k1` precompile instruction (`count === 1`, inline offsets `32/12/97`, instruction indexes `=== i`, `recovery_id <= 1`). `validate.mjs` never cryptographically verifies the Secp256k1 signature, never checks that the 20-byte `eth_address` (`d[12..32]`) matches the target `FarePass` PDA or instruction data, and never checks that the signed message (`d[97..]`) matches the sponsored Pasaje instruction.
  1. **Victim Pass Rate-Limit / Ban DoS**: Line 261 attributes EVM flows to `users.push(\`pass:${keys[flow.acc[...]].toBase58()}\`)` for rate limiting and bans. An unauthenticated attacker can submit fabricated Secp256k1 instructions referencing any victim's `FarePass` PDA, pass `inspectTransaction`, and exhaust the victim's rate limit or trigger a relayer ban on the victim's pass without possessing the victim's EVM private key.
  2. **Relayer Fee Drain & Rate-Limit Bypass**: An attacker can sign a 1-byte arbitrary message with a fresh throwaway Secp256k1 keypair (so Solana's Secp256k1 precompile succeeds and the transaction lands on-chain), attach max priority fees (`cuLimit = 400_000`, `cuPrice = 50_000` -> 30,000 lamports), and rotate fresh derived pass PDAs to bypass per-pass rate limits. When submitted, the Pasaje program rejects the mismatched address/message while the relayer pays the transaction fee (or suffers unbounded RPC simulation load if simulated first).
- **Fix**:
  - Verify the Secp256k1 signature offline (e.g., via `@noble/curves/secp256k1` with low-S enforcement and Keccak-256 address recovery) against `d.subarray(SECP_ETH_OFF, SECP_ETH_OFF + 20)` and `d.subarray(SECP_MSG_OFF)`.
  - Derive the expected EVM `FarePass` PDA from the recovered 20-byte `eth_address` and verify it equals the pass account in `flow.acc`.
  - Reconstruct the expected domain-separated Secp256k1 message from `flow.data` and `flow.acc` and require exact byte equality with `d.subarray(SECP_MSG_OFF)`.

---

#### 2. Unauthenticated Durable-Nonce Invalidation & Fee Drain via `sms_pay_fare`
- **Severity**: `HIGH`
- **Lines**: `validate.mjs:141-147`, `validate.mjs:206-224`, `validate.mjs:258`
- **Exploit Scenario**:
  In offline delegate mode (`flow.name === "sms_pay_fare"`), lines 211–218 verify that `keys[flow.acc[2]]` is `a.owner`'s `FarePass` PDA, but **do not verify that `keys[USER]` (`keys[1]`) is an authorized SMS delegate for that pass** (deferring delegate validation to on-chain execution).
  On Solana, when a durable-nonce transaction fails in a later instruction, **the runtime still advances the durable nonce account and still deducts the transaction fee from the fee payer (the relayer)**.
  1. **Offline-Fare Invalidation (Persistent DoS)**: Any attacker knowing a victim's public nonce account `a.nonce`, owner pubkey `a.owner`, and current on-chain nonce hash can generate a throwaway Ed25519 keypair, sign `[AdvanceNonceAccount(victim_nonce), sms_pay_fare(victim_pass)]` with the matching `fare_ref`, and pass `inspectTransaction`. If submitted (or if a delegate is revoked between preflight simulation and landing), `sms_pay_fare` fails on-chain while Solana advances `victim_nonce`, permanently invalidating any offline fare the victim pre-signed against that nonce value.
  2. **Rate-Limit Bypass & Fee/RPC Drain**: Because line 258 records `keys[USER]` (the attacker's disposable key) in `users` instead of the nonce/owner, rotating keypairs bypasses per-user rate limits to drain relayer fees (10,000 lamports/tx) or exhaust simulation/RPC capacity.
- **Fix**:
  - Store each nonce's authorized SMS delegate alongside the owner in `rules.nonceOwners` (e.g., `Map<nonce, { owner, delegate }>` synced from on-chain `FarePass` state) and require `a.delegate && keys[USER].equals(new PublicKey(a.delegate))` when `mode === "delegate"`.
  - Require callers to simulate all durable-nonce transactions and refuse signing/broadcasting on any simulation error.
  - Key rate limiting on `nonce:${a.nonce}` / `owner:${a.owner}` in addition to `keys[USER]`.

---

#### 3. TOCTOU Rent-Sponsor Drain via Direct `SystemProgram.transfer` to `USER`
- **Severity**: `MEDIUM`
- **Lines**: `validate.mjs:148-158`, `validate.mjs:226-232`
- **Exploit Scenario**:
  Lines 148–158 allow `SystemProgram.transfer(relayer -> USER, passRentLamports)` immediately before `buy_pack`, delegating the "pass does not exist yet" check to the caller via the returned `rentSponsor.pass`. Because rent SOL is transferred directly into `USER`'s wallet in a separate preceding instruction rather than enforced atomically on-chain, if `buy_pack` succeeds on an already-initialized `FarePass` (e.g., `init_if_needed`), an attacker can race two concurrent rent-sponsored `buy_pack` requests (or self-create the pass in parallel right after the relayer's `getAccountInfo` check). Both pass the off-chain check, the second transaction transfers `passRentLamports` to `USER` and succeeds without paying rent, letting `USER` pocket the relayer's SOL. Additionally, line 151 only checks `rules.passRentLamports != null` and does not reject `0` or non-positive/non-integer misconfigurations.
- **Fix**:
  - Prefer an atomic on-chain design: expose a dedicated initialization path (using Anchor `init`, not `init_if_needed`) where the relayer funds account creation directly or the instruction fails if the pass already exists, removing the standalone `SystemProgram.transfer` to `USER`.
  - In `validate.mjs`, enforce `Number.isSafeInteger(rules.passRentLamports) && rules.passRentLamports > 0`, and require callers to hold a per-`rentSponsor.pass` in-flight mutex from existence check through confirmation.

---

#### 4. Missing Read-Only Enforcement on Non-Writable Accounts (Write-Lock Contention Griefing)
- **Severity**: `MEDIUM`
- **Lines**: `validate.mjs:86-90`, `validate.mjs:137`, `validate.mjs:144-145`
- **Exploit Scenario**:
  Line 137 checks that every account in `s.writable` is marked writable, but never checks that accounts *not* in `s.writable` (such as shared global `Config` PDAs, token mints, registries, or program IDs) are marked read-only. While lines 87–90 prevent write-lock griefing via unused accounts, a malicious client (or an unauthenticated attacker via Finding 1) can set `numReadonlyUnsignedAccounts = 0` so referenced read-only shared accounts acquire write locks on Solana, serializing all concurrent Pasaje transactions that touch those shared PDAs/mints.
- **Fix**:
  - In the `PROGRAM_ID` check (line 137), verify `!isWritable(acc[pos])` for every account index `pos` not in `s.writable` (except where legitimately required writable by a paired instruction in the same tx, e.g., `USER` during the `buy_pack` rent transfer).
  - Also reject `isWritable(ix.programIdIndex)` across all instructions.

---

#### 5. Fragile Hardcoded Account Indexes Outside `SCHEMAS`
- **Severity**: `LOW`
- **Lines**: `validate.mjs:216`, `validate.mjs:231`, `validate.mjs:261`
- **Exploit Scenario**:
  The `FarePass` account index is hardcoded in three separate branches (`flow.acc[2]` for `sms_pay_fare`, `flow.acc[3]` for `buy_pack`, and `flow.acc[1 + (flow.name === "pay_fare_evm" ? 1 : 0)]` for EVM flows) with no bounds checks. If a new EVM instruction is added to `SCHEMAS` whose pass is not at index 1 (e.g., index 1 is a shared global config or mint PDA), line 261 silently keys rate-limiting and bans on that shared PDA, allowing one user to rate-limit or ban all EVM traffic. Similarly, reordering accounts in `buy_pack` or `sms_pay_fare` silently breaks rent-sponsor or nonce-owner verification.
- **Fix**:
  - Define an explicit `passIndex` field on each relevant entry in `SCHEMAS`, validate `Number.isInteger(schema.passIndex) && schema.passIndex < flow.acc.length`, and replace all three hardcoded lookups with `keys[flow.acc[schema.passIndex]]`.

---

#### 6. Uncaught Config Error Path & Unchecked All-Zero Blockhash
- **Severity**: `LOW`
- **Lines**: `validate.mjs:214`, `validate.mjs:220`
- **Exploit Scenario**:
  Line 3 guarantees that failures throw `RelayError`, yet line 214 constructs `new PublicKey(a.owner)` without error wrapping (a malformed `nonceOwners` entry throws an uncaught `Error`). Additionally, `msg.recentBlockhash` is never checked against the all-zero placeholder (`11111111111111111111111111111111`), relying entirely on callers to verify `blockhash` / `nonceFlow.value`.
- **Fix**:
  - Validate `nonceOwners` values (or wrap `new PublicKey(a.owner)` cleanly) and reject the all-zero blockhash (`11111111111111111111111111111111`) with `RelayError("BAD_TX", ...)`.

---

### Verified-Safe Areas (in `validate.mjs`)

- **Canonical wire encoding & packet limit (`validate.mjs:56-71`)**: Enforces `Uint8Array`, non-empty, `<= 1232` bytes, safe deserialization, and exact byte equality on `tx.serialize()` (blocking trailing bytes and non-canonical shortvec encodings).
- **ALT rejection, header bounds, duplicate keys & unused keys (`validate.mjs:74-90`)**: Rejects Address Lookup Tables, validates header bounds (`nSig`, `nRoSig`, `nRoUnsig`), rejects duplicate static keys, checks all instruction program/account indexes `< n`, computes `isWritable` accurately per Solana's account-ordering rules, and requires every non-fee-payer key to be referenced by an instruction.
- **Fee payer & relayer account isolation (`validate.mjs:93-94`, `106`, `116-118`, `159-160`)**: Ensures `keys[0]` is the writable relayer, blocks invoking the relayer as a program, and restricts relayer appearances as an instruction account strictly to EVM `acc[0]`, `AdvanceNonceAccount` authority (`acc[2]`), and the exact `buy_pack` rent transfer source (`acc[0]`).
- **Program allowlist & single-flow cap (`validate.mjs:111-120`, `188-192`)**: Allowlists only `PROGRAM_ID` (exact 8-byte discriminator match), `SYSTEM_PROGRAM_ID` (specific sub-shapes), `COMPUTE_BUDGET_PROGRAM_ID`, and `SECP256K1_PROGRAM_ID`; enforces exactly one sponsored Pasaje instruction per transaction.
- **Optional payment reference account guard (`validate.mjs:122-127`)**: Ensures an optional trailing reference account is non-signer, read-only, and not duplicated in the base account list.
- **Compute budget & priority fee ceiling arithmetic (`validate.mjs:161-178`, `236-240`)**: Restricts `ComputeBudget` to single non-duplicated `SetComputeUnitLimit` (bounded `[minCuLimit, maxCuLimit]`) and `SetComputeUnitPrice` (`<= maxCuPriceMicroLamports`) with 0 accounts; requires an explicit CU limit whenever a CU price is set; computes ceiling priority fees in `BigInt`, includes both `nSig` and `secps.length` in signature fees, and enforces `maxFeeLamports`.
- **Secp256k1 instruction layout & index-spoofing prevention (`validate.mjs:179-187`, `198-202`)**: Enforces at most one `Secp256k1` instruction with 0 accounts, `num_signatures === 1`, exact inline offsets (`32/12/97`), exact `message_data_size === d.length - 97`, all three instruction indexes pointing strictly to itself (`i`), and immediate adjacency (`secps[0] === flow.index - 1`) for EVM flows only.
- **Strict Ed25519 user signature verification (`validate.mjs:243-259`)**: Verifies exact signature vector length, 64-byte slots, empty relayer slot (`signatures[0]` all zeros), non-zero user signatures, and strict RFC 8032 (`zip215: false`) Ed25519 verification over `msg.serialize()`.
- **Offline nonce structural shape (`validate.mjs:141-147`, `212-215`, `220-223`)**: Enforces `AdvanceNonceAccount` at instruction index `0` only, exact 2-instruction transaction `[AdvanceNonceAccount, pay_fare | sms_pay_fare]`, `SYSVAR_RECENT_BLOCKHASHES_ID` read-only at `acc[1]`, relayer authority at `acc[2]`, non-signer writable allowlisted nonce account, `fares === 1`, no reference account, and `fare_ref` bound to `sha256("pasaje-offline|<nonce>|<recentBlockhash>")[0..16]` (and owner signature check for `pay_fare`).

Verdict: FIX_REQUIRED
