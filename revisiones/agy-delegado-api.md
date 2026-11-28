### Scope Note
Only **`offline.mjs`** (the Node.js off-chain durable-nonce coordinator) was provided. The on-chain Anchor Rust program (`lib.rs`, Ed25519 sysvar instruction verification, nonce bitmaps, `DepositOrder`, `RateFeed`, `GasPool`, PDA/signer/token checks, arithmetic, reward/fee accounting) and sibling modules (`offline-builder.mjs`, `program-contract.mjs`, relayer) are **not** included below and therefore **cannot be verified** from this file alone. The findings below cover `offline.mjs` line by line.

---

### Findings

#### 1. [HIGH] Idempotency key omits `unitName` and `mode`, allowing a paid receipt for Bus A to be replayed as `ok: true` on Bus B for 30 days
- **Lines:** `239–241`, `246–247`
- **Exploit Scenario:**
  1. A rider pays a single fare on Bus A (`unit = "UNIT-A"`, `k = 0`, `signature = S1`). `redeem()` persists `store.data.redeems["<owner>|0|<S1>"] = { state: "done", result: { ok: true, unit: "UNIT-A", ... } }` for 30 days (`REDEEM_TTL_MS`, line 29).
  2. Within 30 days, the rider boards Bus B (`unit = "UNIT-B"`) and replays the same `(owner, k = 0, signature = S1)` via SMS (`PSJ UNIT-B 0 <S1>`) or QR code.
  3. `redeem({ owner, unit: "UNIT-B", k: 0, signature: S1 })` computes the identical `key = "${owner}|${k}|${signature}"` and immediately returns `{ ok: true, ..., unit: "UNIT-A", duplicate: true }` from lines `240–241` (or `246–247`) **without checking that `rec.result.unit === unitName` or `rec.result.mode === mode`**, and without running `verifyOffline()`.
  4. Because legitimate duplicate retries on the same bus also return `{ ok: true, duplicate: true }`, any driver scanner, SMS gateway, or downstream handler treating `ok: true` as payment proof accepts Bus A's receipt as payment for Bus B, granting free rides across other units for 30 days.
- **Fix:**
  Include `unitName` and `mode` in the idempotency key (and explicitly verify on any cached hit):
  ```js
  const key = `${owner}|${unitName}|${mode}|${k}|${signature}`;
  ```
  A cross-unit or cross-mode replay will then miss the cache, enter `redeemLocked`, fail `verifyOffline()` (since `unitName` and `mode` are part of the signed message), and be rejected with `409 SLOT_USED` / `401 BAD_SIGNATURE`.

---

#### 2. [HIGH] Zero-cost global rate-limit DoS and per-owner single-flight bypass in `setup()`
- **Lines:** `179–187`, `190–192`
- **Exploit Scenario:**
  1. **Platform-wide `setup()` DoS:** `setupTimes` (lines `181–184`) is a single **global** sliding window (`maxSetupsPerMin = 30`) shared across all riders and even internal `adminToken` callers, and `setupTimes.push(t)` runs **before** checking whether `owner` has a `FarePass` with `fares_remaining > 0` (lines `186–187`) or an on-chain delegate (line `190`). An attacker with zero SOL and no `FarePass` can generate 30 random Ed25519 keypairs locally (or use one keypair with 30 distinct dummy `delegate` pubkeys, bypassing `setupsInFlight` because `flight` includes `delegate`), sign `(owner, ts)` themselves, and send 30 requests/minute. All legitimate riders and internal callers are locked out with `429 RATE_LIMITED`.
  2. **Per-owner single-flight bypass:** Line `179` keys `setupsInFlight` on `` `${owner}|${delegate ?? ""}` `` instead of `owner`. Two concurrent requests for the same `owner` (one with `delegate: undefined`, one with `delegate: onChainDelegate`) both bypass single-flight and call `relayer.nonceSetup(owner, want)` simultaneously, risking concurrent nonce initialization races in the relayer.
- **Fix:**
  - Key `setupsInFlight` strictly by `owner` (and serialize concurrent `setup` calls per `owner`).
  - Apply a per-owner/per-IP rate limit up front, only count against the global relayer-rent budget *after* verifying `pass && pass.fares_remaining > 0n` (and delegate match), and exempt authenticated `internal` callers from the public bucket.

---

#### 3. [MEDIUM] `setup()` proof lacks replay protection and does not bind `k` or `delegate` across a 10-minute window
- **Lines:** `28`, `174–178`, `193–194`
- **Exploit Scenario:**
  - `verifySetup(owner, ts, proof)` only authenticates `(owner, ts)` with a symmetric `±300s` (10-minute) skew window and tracks no consumed challenges.
  - Because `k` and `delegate` are not signed, anyone who observes a legitimate `setup` payload (e.g., via logs, proxy, or shared client) can replay `{ owner, ts, proof }` for up to 10 minutes with `k = 5` even if the rider only requested `k = 1` (forcing the relayer to fund rent for 4 extra nonce accounts), or toggle `delegate` to repeatedly trigger `relayer.nonceSetup()` and exhaust the global rate limit.
- **Fix:**
  - Bind `k` and `delegate` (or a server-issued one-time challenge nonce) into the signed setup message in `verifySetup()`.
  - Record used setup proofs/nonces in a TTL cache covering the full validity window (`2 * SETUP_MAX_SKEW_S`) to enforce single-use, and tighten forward clock skew (e.g., `+30s` max).

---

#### 4. [MEDIUM] Unauthenticated `redeem()` head-of-line slot starvation and uncached RPC amplification
- **Lines:** `63–77`, `229–243`, `250–268`, `279–286`
- **Exploit Scenario:**
  - `redeem()` has no rate limiting and acquires `lock("${owner}|${k}")` (an unbounded FIFO promise queue in `keyedLock`) **before** verifying the Ed25519 signature (line `274`).
  - For any known `owner` pubkey (public on-chain / in QRs) and active `unitName`, an attacker can flood `redeem()` with invalid 64-byte base58 signatures. Each request queues behind `lock("${owner}|${k}")`, forces uncached RPC reads (`reader.invalidate` on `slot.address` at line `256` and `FarePass` at line `125` in delegate mode), grows the promise chain unboundedly, and blocks the legitimate rider's real fare on slot `k`.
  - Additionally, `redeemLocked` never checks `pass.fares_remaining === 0n` (in either `owner` or `delegate` mode) before calling `relayer.relay()`, allowing a holder of an empty pass with an unused slot to trigger repeated relayer simulations since 4xx rejections delete `pending` and leave `slot.used = false`.
- **Fix:**
  - Rate-limit `redeem()` per IP and per `(owner, k)` and bound queue depth in `keyedLock()` (reject with `429` if a slot queue exceeds a small limit).
  - Attempt signature verification against the cached `slot.value` first; only invalidate and re-fetch RPC state on mismatch (and throttle per-slot RPC refreshes).
  - Check `pass.fares_remaining > 0n` before calling `relayer.relay()`.

---

#### 5. [MEDIUM] Stale `setup()` write-back race can overwrite newer slot state with an already-spent nonce
- **Lines:** `194–203`, `287`, `308`
- **Exploit Scenario:**
  - `setup()` calls `relayer.nonceSetup(owner, want)` (line `194`) **outside** the per-slot locks.
  - Suppose `setup()` reads nonce `V1` for slot `k`, then pauses on `context()` or another slot's lock while two redemptions occur on slot `k` (advancing `V1 -> V2 -> V3`, leaving `prev = { k, value: V2, used: true }`).
  - When `setup()` acquires `lock("${owner}|${s.k}")`, line `200` checks `prev.value === s.value` (`V2 === V1`, false) and line `201` overwrites `r.slots` with the **stale** `{ k, address, value: V1, used: false }`, returning a spent nonce to the rider as unused. Offline fares signed against `V1` will then fail on the bus.
- **Fix:**
  - Re-read the live nonce (or verify `s.value` against the live on-chain nonce / a monotonic update counter) *inside* `lock("${owner}|${s.k}")` before replacing `prev` and resetting `used: false`.

---

#### 6. [MEDIUM] Unreconciled `"pending"` / `"unknown"` redeems break retry idempotency and leak state permanently
- **Lines:** `54–58`, `240–247`, `275–276`, `289–307`
- **Exploit Scenario:**
  1. If `relayer.relay()` returns a 5xx/timeout (or the process crashes) *after* the transaction actually lands on-chain, `redeems[key]` stays `"unknown"` or `"pending"` while the on-chain nonce rotates (`V1 -> V2`). When the caller retries as instructed (line `306`: `"reintenta: el mismo pago nunca se cobra dos veces"`), `doneResult()` returns `null`, `verifyOffline` fails against `V2`, `forOld` matches `slot.value` (`V1`), and line `276` throws `409 SLOT_USED`. The rider was charged, but the driver gets an error instead of a receipt, and `slot.used` remains `false` (skewing `slotsLeft()`).
  2. Line `56` only prunes records with `r?.state === "done"`. Any `"unknown"` or crashed `"pending"` entries remain in `store.data.redeems` forever, growing disk/memory and slowing every synchronous `store.save()`.
- **Fix:**
  - Pass an idempotency key to `relayer.relay()` so the relayer persists and returns the original tx signature/result on retry, or reconcile `"pending"`/`"unknown"` records on retry by checking recent confirmed signatures for `slot.address`.
  - Expire and prune stale `"unknown"` / `"pending"` entries after `REDEEM_TTL_MS` once reconciled.

---

#### 7. [LOW] Missing signer-slot & `signer !== relayer` invariant check before mutating `tx.signatures[1]`
- **Lines:** `260–268`, `291–292`
- **Exploit Scenario:**
  - Line `292` unconditionally writes `tx.signatures[1] = sigBytes`, assuming `numRequiredSignatures === 2`, index `0` is `ctx.relayer`, and index `1` is `signer`.
  - While `delegateIntent` forbids `delegate === fp` (line `151`), `setup()` and `redeemLocked()` never forbid `owner === ctx.relayer` or an on-chain `sms_delegate === ctx.relayer`. If `signer === ctx.relayer`, `compileToV0Message()` deduplicates keys so `numRequiredSignatures === 1` and `tx.signatures.length === 1`; writing `tx.signatures[1]` corrupts the serialized transaction.
- **Fix:**
  - Reject `owner === ctx.relayer` and `signer === ctx.relayer` in `setup()` and `redeemLocked()`.
  - Assert `message.header.numRequiredSignatures === 2 && message.staticAccountKeys[0].toBase58() === ctx.relayer && message.staticAccountKeys[1].toBase58() === signer` before setting `tx.signatures[1]`.

---

#### 8. [LOW] `writeJsonAtomic()` does not handle short writes, leaks `.tmp` files on error, and runs 3 synchronous full-store `fsyncSync` calls per redeem
- **Lines:** `33–41`, `290`, `312`, `320`
- **Exploit Scenario:**
  - `writeSync(fd, JSON.stringify(data))` (line `38`) ignores the returned byte count; a partial write on a large state file would persist truncated JSON, causing the coordinator to fail closed on next boot (lines `47–49`).
  - If `writeSync`, `fsyncSync`, or `renameSync` throws (e.g., `ENOSPC`), the `.tmp` file is left orphaned on disk.
  - Writing and `fsync`ing the entire JSON file synchronously 3 times per redeem (`pending`, `done`, `fares_left`) blocks the Node.js event loop under load.
- **Fix:**
  - Convert JSON to a `Buffer` and loop `writeSync` until all bytes are written; `unlinkSync(tmp)` in a `catch` block on error.
  - Consider SQLite (WAL mode) or an append-only WAL with compaction instead of full-file synchronous rewrites.

---

#### 9. [LOW] Stale cached `Unit` and `Config` reads in `redeemLocked()` and missing owner/version validation in `parseNonceData()`
- **Lines:** `80–88`, `112–114`, `250–254`
- **Exploit Scenario:**
  - `redeemLocked()` invalidates `reader` cache for `slot.address` (line `256`) and `FarePass` (line `125`), but not for `unitPda(unitName)` (line `250`) or `configPda()` (line `112`). If a unit is deactivated or rotates `driver_token`, or `Config.treasury` rotates, `redeemLocked` builds transactions using stale accounts until cache expiry (on-chain checks must catch this, causing avoidable relay failures).
  - `parseNonceData()` checks `length === 80` and `state === 1` (bytes `4..7`), but does not check that the account is owned by `SystemProgram` or validate `version` (bytes `0..3`), relying solely on `relayer.nonceSetup` and runtime validation.
- **Fix:**
  - Invalidate or use a short TTL for `unitPda` and `configPda` (or refresh and retry once on relayer account-mismatch errors).
  - Validate `version` (`0` or `1`) in `parseNonceData()` and verify account owner === `SystemProgram` if `reader` exposes owner metadata.

---

### Verified-Safe Areas (within `offline.mjs`)
- **On-chain delegate source of truth (`redeem`, lines `231–232`, `260–268`):** Client-supplied `delegate` is ignored during `redeem()`; delegate pubkey is fetched fresh (cache invalidated) from the on-chain `FarePass` PDA (`KIND.SOLANA`), and `DEFAULT_PK` is treated as unset.
- **Delegate intent validation (`delegateIntent`, lines `22–25`, `147–155`):** Strict `revoke === true` check, blocks `delegate === owner || delegate === fp`, validates `cap` as an integer in `1..20`, and requires an existing `FarePass`.
- **Constant-time admin token check (`tokenOk`, lines `90–94`):** Rejects empty `want` and non-string `got`, checks byte length before `timingSafeEqual`.
- **Fail-closed corrupt state loading (`fileStore`, lines `44–53`):** Refuses to start on unparseable JSON or invalid `{ riders, redeems }` structure rather than wiping state.
- **Input validation before work (`redeem`, lines `230–238`):** Validates `owner` pubkey, `mode` allowlist, `unitName` normalization, `k` bounds (`0..K_SLOTS - 1`), and bounds signature length before decoding.
- **Read-only `slots()` (`lines 212–217`):** Does not mutate in-memory state or write to disk.
- **Nonce authority verification (`redeemLocked`, lines `256–258`):** Invalidates nonce cache and requires `state === 1` and `live.authority === ctx.relayer`.
- **Prototype-pollution resistance (`lines 108–110`, `239`):** Keys into `store.data.riders` are validated 32-byte base58 pubkeys and `store.data.redeems` keys include `|` delimiters.

Verdict: FIX_REQUIRED
