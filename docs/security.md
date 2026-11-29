# Offline payment server side — security triage and fixes (2026-11-28)

**En simple:** Gemini revisó el lado servidor del pago sin internet (firma parcial + nonce durable) y encontró 10
puntos. Aquí está cuáles eran verdad, cuáles a medias, y qué se arregló con qué prueba. Nunca hubo riesgo de cobrar
dos veces EN LA CADENA (cada nonce sirve una sola vez); los riesgos reales eran gastar renta del relayer, respuestas
equivocadas al chofer/pasajero, y perder el estado.

Review: `revisiones/agy-offline.md` (its line numbers are from a concatenated dump; the ones below are of the files at
commit `baebbf4`). Threat model: anonymous internet callers, a malicious rider, duplicate carrier deliveries (SMS
retries), two concurrent redeems.

## Triage

| # | Finding | Verdict | Evidence (baebbf4) | Why |
|---|---|---|---|---|
| 1 | setup unauthenticated + concurrent setup orphans nonce accounts | **REAL** | `api/src/offline.mjs:57-64` (no proof), `relayer/src/nonces.mjs:296-311` (`have` read before awaits), `:276` (`.slice(0, MAX_SLOTS)` drops funded addresses) | Anyone could make the relayer fund 5 accounts per active pass; N parallel calls fund 5·N and keep 5. Bounded only by the relayer's 0.1 SOL/day budget and 50 setups/day. |
| 2 | `Promise.all` partial failure leaks funded accounts | **REAL** | `relayer/src/nonces.mjs:301-311` | `store.add` ran only if every send succeeded; 4 funded + 1 failed = 4 addresses forgotten. |
| 3 | concurrent redeem race; receipt persisted after a post-relay RPC read | **REAL** | `api/src/offline.mjs:89-118` | No lock between the checks and `slot.used = true`; `getAccountData` after the relay could throw → 500 although the fare landed, and the retry got `SLOT_USED` ("pay again"). On-chain double charge was already impossible (durable nonce). |
| 4 | idempotency key uses the mutable slot value | **REAL** | `api/src/offline.mjs:91` + `merge` `:45-53` | After any refresh the key changed: a late duplicate SMS got 401 instead of "ya estaba registrado". |
| 5 | GET `/offline/slots/:owner` mutates state and writes disk | **REAL** | `api/src/offline.mjs:31`, `:45-53`, `:67-71` | Anonymous GETs created rider entries and did a synchronous rewrite of the whole file each time. |
| 6 | unbounded signature before base58 decode | **PARTLY** | `api/src/offline.mjs:87`, `offline-builder.mjs:166-175` | Real O(L²), but the API body cap is 8 KB (`api/server.mjs:22`): measured 265 ms of blocked event loop per 8 KB request (21 ms at 2 KB), not minutes. SMS (200 chars) and QR (regex ≤ 90) were already bounded. |
| 7 | JSON parse error silently resets state; fixed `.tmp`, no fsync | **REAL** (parse/fsync) · **PARTLY** (multi-process) | `api/src/offline.mjs:15-20`, `relayer/src/nonces.mjs:261-270` | A corrupt file restarted empty and the next save erased idempotency records / every rider's nonce registry. Multi-process writers are out of scope (single instance, documented). |
| 8 | owner regex accepts non-32-byte strings | **REAL** | `api/src/offline.mjs:34` (`PK_RE`), `offline-builder.mjs:243` | `"z"×44` passed → `farePassPda` threw → HTTP 500; QR accepted k 5-9, 60-63 / 89-90 char signatures, unit `___`. |
| 9 | relayer policy gaps on nonce txs | **PARTLY** | `relayer/src/validate.mjs:135-141`, `:201-206`, `:73-84` | The "advance a nonce with a recent blockhash" part is **OVERSTATED**: `relayer.mjs:341-343` already requires the on-chain nonce value == the tx blockhash. Real but low: sysvar writability not asserted, `fares`/`fare_ref`/reference account not pinned to the canonical offline fare, unreferenced static keys accepted. |
| 10 | `parseNonce` ignores owner program and initialized state | **PARTLY** | `relayer/src/nonces.mjs:281-287` | Only relayer-created addresses are ever looked up and the authority is checked, so not exploitable today; defense in depth. |

## Fixes (tests written first and seen failing)

| # | Fix | Test |
|---|---|---|
| 1 | `POST /offline/setup` needs `{owner, ts, proof}` = rider's Ed25519 signature of `PASAJE offline-setup|<owner>|<ts>` (same string as `web/lib/offline.ts:47`), `|now-ts| ≤ 300 s`, or header `x-relayer-token` = `RELAYER_ADMIN_TOKEN` (internal). Single flight per owner (API coalesces; relayer `store.withOwner` serialises), API global cap 30 setups/min, relayer cap K = 5 + 50 setups/day + budget charged **inside** the lock and only for missing slots. | api `offline-security` #1 ×2, relayer `nonce-security` #1 |
| 2 | Each nonce address is persisted (pending, fsync) **before** its funding tx; `Promise.allSettled`; success or "exists on chain with our authority" → confirmed; "failed on-chain" → released; unknown → stays pending and is reconciled on the next setup (TTL 180 s). k positions are stable (freed = `null`). | relayer #2 |
| 3 | Per-(owner,k) mutex; record `pending` written (unique temp + fsync + rename + dir fsync) **before** relaying; `done` written right after the relay, before the balance read (which is now best-effort); relayer 4xx → record removed, 5xx/network → `unknown` kept, reply `502 RELAY_UNCERTAIN`; a retry re-sends the identical bytes (safe). | api #3 ×4 |
| 4 | Idempotency key = `owner|k|riderSignature`, looked up before any slot check; persisted across restarts. | api #4 |
| 5 | GET slots returns the relayer's live values and writes nothing. Stored slots are written only by authenticated paths (setup proof, redeem with a valid rider signature). | api #5 |
| 6 | Signature length 64-88 checked before decoding; `b58decode(str, maxLen)` bounds the input and uses push+reverse. | api #6 (200 KB → < 50 ms) |
| 7 | Both stores refuse to load a corrupt/invalid file (clear error, file untouched); durable atomic writes; done receipts pruned after 30 days (a consumed nonce cannot be charged again anyway). | api #7, relayer #7 |
| 8 | `isPubkey` = base58 of exactly 32 bytes that re-encodes identically (setup, slots, redeem, QR); QR also checks unit normalisation, k < 5, 64-byte signature, length ≤ 200. | api #8 |
| — | Coordinator reads the **live** nonce account (cache invalidated) right before co-signing: must be initialized with authority = relayer; signature verified against the live value; a signature for the consumed value → `409 SLOT_USED` without calling the relayer. | api "LIVE nonce" |
| 9 | Nonce tx: nonce account not a signer, sysvar read-only, pay_fare with exactly 8 accounts (no reference), `fares == 1`, `fare_ref == sha256("pasaje-offline|nonce|value")[0..16]`; exactly 2 instructions (so no compute-budget ix); every static key must be referenced (all flows). | relayer #9 ×2 |
| 10 | `parseNonce` requires owner = System program and state = initialized; `chain-rpc.getAccount` now returns `owner`. | relayer #10 ×2 |

Red proof: before the fixes `api/tests/offline-security.test.mjs` = 11/11 failing + the #6 test blocked the event loop
for > 100 s (killed by `timeout`); `relayer/tests/nonce-security.test.mjs` = 7/7 failing.

## Behaviour changes callers must know

- `POST /offline/setup` without a valid proof → `401 UNAUTHORIZED`. The web already sends `{owner, ts, proof}`;
  `scripts/demo-flow.mjs` now signs it too and checks that an anonymous setup is refused.
- `GET /offline/slots/:owner` is read-only, so `SALDO` / `offline_slots` count the slots not used since the last
  setup; the phone refreshes by calling setup again (idempotent: creates nothing new).
- New error `502 RELAY_UNCERTAIN` (retry is safe; the same signature is never charged twice).

## Not done (honest)

- Multi-process / multi-instance writers on the same JSON files (needs SQLite or a lock file).
- Reclaiming rent of nonce accounts of riders who stop using the app (close + withdraw).
- Per-IP limits on the API (the relayer has them on `/relay`; setup is now authenticated and capped).

## Cross-vendor reviews 2026-11-28 (agy-pro) — triage by the director

Reviews: `revisiones/agy-x402.md`, `revisiones/agy-delegado-relayer.md`, `revisiones/agy-delegado-api.md`.

| Finding | Verdict | Action |
|---|---|---|
| x402 #1 HIGH uncertain lock forever | CONFIRMED | FIXED: uncertain payments reconciled by `status(sig)`; failed/expired released (test) |
| x402 #2 HIGH "already processed" asks to pay twice | CONFIRMED | FIXED: verified tx checked on chain and settled (test) |
| x402 #3/#5 MEDIUM replay set growth, RPC without timeouts | CONFIRMED | FIXED: failed sig leaves the set; request timeouts, tolerant polling, history search |
| x402 #4 MEDIUM in-memory uncertain lost on restart | PLAUSIBLE | OPEN (mock aggregator; production keeps a persisted pending_tx) |
| x402 #6 mainnet guard by URL text | PLAUSIBLE | OPEN: add a genesis-hash check before a real deployment |
| relayer #2 HIGH fake delegate burns a nonce | MITIGATED | the relayer simulates every tx before co-signing (relayer.mjs: simulate -> send): a non-delegate fails simulation, nothing is sent, the nonce does not advance |
| relayer #1 HIGH EVM secp payload not verified off-chain | PRE-EXISTING | the program verifies on chain; simulation blocks bad ones before sending. OPEN: verify secp256k1 off-chain to save RPC |
| relayer #3/#4 rent race, read-only accounts | PRE-EXISTING | OPEN (low impact on devnet) |
| api #1 HIGH receipt of Bus A replayed as ok for Bus B | CONFIRMED | FIXED: idempotency key binds unit + mode (test: cross-unit replay refused, nothing relayed) |
| api #2 HIGH global setup bucket DoS / single-flight per mode | CONFIRMED | FIXED: single flight per owner; bucket only after the pass check; internal callers exempt |
| api #3–#9 MEDIUM/LOW | PLAUSIBLE | OPEN, listed in the review file |
