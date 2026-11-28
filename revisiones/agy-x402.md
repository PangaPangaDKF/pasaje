> **Scope note:** The provided source is `x402.mjs` (an off-chain Node.js Solana x402 v1 payment verifier and RPC settler), not an Anchor Rust program. Accordingly, Anchor-specific items from the checklist (instructions-sysvar Ed25519 precompile, nonce bitmap, `DepositOrder`, `GasPool`, `RateFeed`, PDA seeds) are not present in this file; this audit covers all Solana wire-format parsing, Ed25519 verification, SPL `TransferChecked` & Memo validation, replay/concurrency/settlement state transitions, arithmetic, and RPC settlement logic in `x402.mjs`.

---

## Findings

### 1. [HIGH] Permanent per-message settlement DoS via unauthenticated `uncertain` lock
- **Lines:** `x402.mjs:149`, `x402.mjs:162`, `x402.mjs:198-202`, `x402.mjs:249-256`
- **Exploit scenario:** `verifyPayment` accepts any signer/payer keypair (no authentication on `X-PAYMENT`). For any unsettled `messageId`, an attacker with dust USDC (`>= amount`) and minimal SOL constructs a valid `TransferChecked` + `Memo` transaction using a nearly-expired `recentBlockhash` (or concurrently moves their own USDC out right after preflight passes). `sendTransaction` passes preflight and returns `sig`, then validators drop the tx before it lands. After `timeoutMs` (30s), `rpcSender` throws `CONFIRM_TIMEOUT` without `{ landed: false }` (`:256`), causing `createX402Settler` to execute `uncertain.set(id, sig)` (`:200`). Because `uncertain` has no expiry, no status re-check, and no clearing path, line `:162` returns `409 SETTLE_UNCERTAIN` forever until process restart. The attacker spends **zero USDC** and can permanently brick every billed message in the ledger.
- **Fix:**
  1. Persist pending/uncertain `(messageId, sig, lastValidBlockHeight)` state and reconcile it lazily on subsequent requests (or via a background poller) using `getSignatureStatuses([sig], { searchTransactionHistory: true })` plus `getBlockHeight()` against `lastValidBlockHeight` / `isBlockhashValid`.
  2. If the tx is confirmed on-chain, finalize `ledger.markSettled(...)`; if the blockhash has expired and status is `null` (or `err !== null`), release the lock so settlement can be retried.
  3. Require authenticated callers (e.g., Pasaje API key/HMAC or allowlisted payer/authority) on `POST /x402/settle/:messageId` if only Pasaje is expected to settle.

---

### 2. [HIGH] Double-charge / frontrunning via `AlreadyProcessed` treated as `landed: false`
- **Lines:** `x402.mjs:189`, `x402.mjs:193`, `x402.mjs:198-199`, `x402.mjs:246-247`
- **Exploit scenario:** Suppose a payer signs a valid settlement transaction `T` for `messageId` and either (a) retries after a client timeout, or (b) an observer intercepts `X-PAYMENT` and broadcasts `T` directly to Solana RPC first. `T` confirms on-chain and moves USDC to `payTo` with memo `x402:<messageId>`. When `rpcSender` calls `sendTransaction` (`:246`), Solana RPC returns an `AlreadyProcessed` error. Line `:247` unconditionally wraps every `sent.error` with `{ landed: false }`, so line `:199` returns `402 SETTLE_FAILED` without marking the message settled — while line `:193` already added `sig` to `seenSigs` (blocking retries with `409 TX_REPLAY`). The provider keeps the USDC, the message remains unpaid, and the payer is forced to pay a second time.
- **Fix:**
  1. Because `verifyPayment` has already cryptographically verified that `T` (identified by `sig = b58encode(tx.signatures[0])`) pays `amount` of `mint` to `payTo` with unique memo `x402:<messageId>`, check `getSignatureStatuses([sig], { searchTransactionHistory: true })` when `sendTransaction` fails with `AlreadyProcessed` (or before submitting).
  2. If `st && !st.err && ['confirmed', 'finalized'].includes(st.confirmationStatus)`, treat the payment as settled and proceed to `ledger.markSettled(...)` (checking that `sig` was not already recorded for another record, which is also prevented by the unique memo).
  3. Only add `sig` to `seenSigs` (or keep it) appropriately — do not lock out a verified already-confirmed tx from completing settlement.

---

### 3. [MEDIUM] Unbounded `seenSigs` memory leak and zero-cost RPC preflight flood
- **Lines:** `x402.mjs:150`, `x402.mjs:189-193`, `x402.mjs:198-199`
- **Exploit scenario:** An attacker with **0 SOL and 0 USDC** selects any unsettled `messageId` and loops: generate a fresh random Ed25519 keypair, build a syntactically valid `TransferChecked` + `Memo` transaction, sign it, and POST it. `verifyPayment` succeeds offline (`:190`), line `:193` permanently inserts `sig` into the unbounded in-memory `seenSigs` `Set`, and `send()` submits it to Solana RPC (`:198`), where preflight fails (`landed: false`). Line `:199` returns `402 SETTLE_FAILED` without deleting `sig` from `seenSigs` and leaves `messageId` open. Repeating this exhausts RPC rate limits/quota and grows `seenSigs` until Node.js OOMs.
- **Fix:**
  1. Remove `sig` from `seenSigs` when `e?.landed === false` (unless confirmed on-chain), or bound `seenSigs` with a fixed-size LRU/TTL ring buffer (e.g., 5–10 minutes, exceeding Solana's ~90s blockhash lifetime) while relying on persisted `ledger` records (`settled_tx` uniqueness) for long-term replay protection.
  2. Add per-IP / per-`messageId` rate limiting and/or caller authentication before invoking `send()`.

---

### 4. [MEDIUM] In-memory-only `uncertain` / `seenSigs` allows double-billing across process restarts
- **Lines:** `x402.mjs:149-150`, `x402.mjs:200`, `x402.mjs:206-211`
- **Exploit scenario:** A transaction confirms on-chain (`send()` succeeds), moving USDC to `payTo`, and `ledger.markSettled(...)` fails (`:206`) — or `send()` times out (`:200`) and the tx confirms shortly after. The only guard preventing Pasaje from being billed again is the in-memory `uncertain` `Map`. If the process crashes or restarts before manual reconciliation, `uncertain` and `seenSigs` are lost while `rec.settled_tx` is still null in `ledger`, allowing a second settlement to charge Pasaje twice for the same `messageId`.
- **Fix:** Persist a `pending_tx` / `uncertain_tx` column in `ledger` **before** calling `send()` (or atomically on uncertain outcome), and reconcile any persisted `pending_tx` against Solana RPC on startup or before accepting a new payment for that `messageId`.

---

### 5. [MEDIUM] `rpc()` lacks request timeouts, HTTP status checks, and poll-loop error tolerance
- **Lines:** `x402.mjs:163`, `x402.mjs:193`, `x402.mjs:216`, `x402.mjs:241-255`
- **Exploit scenario:**
  1. `fetchImpl` (`:242`) has no `AbortSignal.timeout`. If the RPC endpoint hangs a TCP connection, `handle()` never resolves and `inflight` (`:193`) holds `id` forever, locking the message in `409 SETTLE_IN_PROGRESS`.
  2. `rpc()` (`:242-243`) neither checks `r.ok` nor catches transient errors inside the `getSignatureStatuses` polling loop (`:250-255`). A single transient HTTP 429/502/503 (returning non-JSON HTML) or brief socket reset aborts polling immediately and throws without `landed: false`, pushing a healthy transaction straight into the permanent `uncertain` state (`:200`).
  3. `getSignatureStatuses` passes `searchTransactionHistory: false` (`:251`), which returns `null` if the RPC node evicted the signature from its short in-memory status cache.
- **Fix:**
  1. Pass `signal: AbortSignal.timeout(rpcRequestTimeoutMs)` (e.g., 5–10s) to `fetchImpl` and check `if (!r.ok) throw new Error(...)`.
  2. Wrap the `getSignatureStatuses` call inside the polling `while` loop in a `try/catch` that logs and continues polling until `deadline`, and use `searchTransactionHistory: true` on fallback/final check before timing out.

---

### 6. [MEDIUM] Mainnet RPC safety guard is trivially bypassed and lacks genesis-hash verification
- **Lines:** `x402.mjs:229`, `x402.mjs:232`, `x402.mjs:239`
- **Exploit scenario:** `x402ConfigFromEnv` enforces `solana-devnet` / `solana-localnet` ("never mainnet") and `rpcSender` relies solely on `if (/mainnet/i.test(rpcUrl))` (`:239`). Many mainnet RPC URLs omit the string `"mainnet"` (e.g., `https://rpc.ankr.com/solana`, Helius/QuickNode/Alchemy/Triton custom hostnames, IPs, or local proxies). A misconfigured `RPC_URL` silently passes startup validation and submits real mainnet USDC transfers while reporting `network: 'solana-devnet'`.
- **Fix:** Perform a startup/first-call `getGenesisHash` check in `rpcSender` (or a startup preflight): explicitly reject the Solana mainnet-beta genesis hash (`5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d`), and when `network === 'solana-devnet'`, require exact match with the devnet genesis hash (`EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG`).

---

### 7. [LOW] Non-canonical `compact-u16` and missing header/writability/duplicate-key validation in `parseTransaction`
- **Lines:** `x402.mjs:66-70`, `x402.mjs:77`, `x402.mjs:96`, `x402.mjs:130-136`
- **Exploit scenario:**
  - `cu16()` (`:66-70`) accepts overlong non-canonical encodings (e.g., `[0x81, 0x00]` for `1`) and 3-byte values exceeding `u16::MAX` (`b2 > 0x03`), diverging from Solana's canonical `short_vec` format.
  - `parseTransaction` does not validate `header.numReadonlySigned < header.numRequiredSignatures` (fee payer index 0 must be writable), `header.numReadonlyUnsigned <= nkeys - header.numRequiredSignatures`, or uniqueness of `accountKeys`.
  - `verifyPayment` does not verify that `src` and `dest` are in writable account ranges. While Solana runtime rejects these on-chain during preflight, accepting them offline lets malformed transactions consume RPC calls and pollute `seenSigs`.
- **Fix:** Enforce canonical `short_vec` rules in `cu16()` (reject trailing zero continuation bytes and `i === 2 && x > 0x03`), validate header readonly counts and unique `accountKeys` in `parseTransaction`, and verify `src` and `dest` are writable in `verifyPayment`.

---

### 8. [LOW] Unvalidated `decimals` / `mint === payTo` in `createX402Settler` and static `bsPerUsdc` rate
- **Lines:** `x402.mjs:142-147`, `x402.mjs:230-231`
- **Exploit scenario:** `createX402Settler` validates `mint` and `payTo` with `isPubkey`, but unlike `x402ConfigFromEnv` (`:227`), does not validate `Number.isInteger(decimals) && decimals >= 0 && decimals <= 12` or reject `mint === payTo` (for direct programmatic callers). Additionally, `bsPerUsdc` is loaded once from `env.AGG_BS_PER_USDC` (`:230`, default `'1000'`) with no freshness/staleness check; outside mock testing, a stale static Bs/USDC rate causes under- or over-billing.
- **Fix:** Validate `decimals` (`0..12` integer) and `mint !== payTo` inside `createX402Settler`, and before production use replace static `bsPerUsdc` with a timestamped rate source enforcing a maximum staleness threshold.

---

## Verified-Safe Areas

- **Ed25519 signature verification & message framing (`x402.mjs:74-76`, `:97`, `:100-103`, `:107`):** The RFC 8410 Ed25519 DER SPKI prefix (`302a300506032b6570032100`) is exact; `tx.message` correctly includes the `0x80` version prefix for v0 messages and excludes signatures; all `numRequiredSignatures` (`=== signatures.length`) are verified against `accountKeys[0..nsig-1]`.
- **Strict program allowlist & ALT/trailing-byte rejection (`x402.mjs:36-39`, `:94-95`, `:111-128`):** Rejects v0 address lookup tables (`cu16() !== 0`), rejects trailing bytes (`o !== b.length`), caps tx size at 1232 bytes, and allows only ComputeBudget (`SetComputeUnitLimit` / capped `SetComputeUnitPrice`), exactly one classic SPL Token `TransferChecked` (excluding Token-2022 transfer-fee/hook mints), and exactly one account-less Memo v2 instruction.
- **`TransferChecked` & Memo field checks (`x402.mjs:118-138`):** Strictly validates instruction discriminator (`12`), length (`10`), exact 4 accounts (disallowing multisig extra accounts), exact `amount` (64-bit LE), exact `decimals`, exact `mint`, exact `payTo`, `src !== payTo` (`SELF_TRANSFER`), `auth < numRequiredSignatures` (signer check), and exact UTF-8 byte match of `memo = x402:<messageId>` (preventing cross-message replay because `ID_RE = /^[\w.-]{1,64}$/`).
- **Commission arithmetic (`x402.mjs:43-56`):** Uses `BigInt` throughout with ceiling division `(num + den - 1n) / den`, preventing precision loss, overflow, or rounding down to zero for any positive `provider_commission_cents`.
- **Synchronous TOCTOU guard before `send()` (`x402.mjs:158-193`):** All checks from `ledger.get(id)` and `inflight.has(id)` through `verifyPayment` to `inflight.add(id)` execute synchronously with no `await` in between, preventing concurrent same-message settlement races within a single Node.js process.
- **Returned signature verification & safe logging (`x402.mjs:152`, `:195`, `:204`):** Verifies `got === sig` after `send()`, and logs only truncated signatures rather than raw transactions or keys.

Verdict: FIX_REQUIRED
