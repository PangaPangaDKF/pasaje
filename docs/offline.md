# Offline fare by SMS with PARTIAL SIGNING (owner 2026-11-27)

Owner: apply Solana "Partial Signing" (docs: https://solana.com/developers/docs — build one immutable message, collect
signatures from independent signers, verify, merge, submit) together with a provider/service so the rider pays the
fare with NO internet, using the phone's prepaid balance (saldo) to send the message.

## Why this beats the delegate design
The rider's OWN key signs the fare offline (non-custodial). The backend only adds the fee-payer signature; it can never
pay a fare the rider did not sign. The delegate/PIN path (sms-gateway) stays as a fallback for phones without a key.

## Flow
1. **Online, once (setup):** the app creates K durable-nonce accounts for the rider (e.g. K = 5), nonce authority =
   the RELAYER, rent sponsored by the gas pool. The phone stores, per k: nonce account address + current nonce value.
2. **Offline, on the bus:** the phone builds the EXACT message with the shared builder:
   `[AdvanceNonceAccount(nonce_k, authority = relayer), pay_fare(unit, n=1)]`, fee payer = relayer (fixed BEFORE
   signing, as the docs require), recentBlockhash = nonce_k value (durable nonce: no expiry). It signs the serialized
   message bytes (Ed25519, 64 bytes) with the rider key.
3. **Transport = SMS paid from saldo:** `PSJ <unidad> <k> <firma base58>` (~100 chars → ONE SMS, GSM-7 safe) to the
   provider's number / short code (simulated gateway for the hackathon; real aggregator later). `sms:` link with the
   body pre-filled opens the native SMS app (works without mobile data).
4. **Backend (coordinator):** looks up rider + nonce_k (its stored nonce value), rebuilds the SAME message bytes,
   verifies the rider's signature against those bytes (never accepts a different message), adds the relayer
   signature (fee payer + nonce authority), checks `verifySignatures()`, submits, confirms.
5. **Notify:** driver gets the FarePaid notification (notifier SSE; Telegram/Coco optional); rider gets an SMS "Pasaje pagado a
   Unidad 14. Te quedan N. Pagos offline disponibles: K-1." The used nonce advanced → that slot must be refreshed
   online (new nonce value) before reuse.

## Rules (from the docs)
- Signatures authorize bytes: fee payer, nonce, accounts, order, data must be identical on phone and server → one
  shared deterministic builder module, byte-equality tests phone ↔ server.
- Verify each signature against the frozen bytes and the expected signer before attaching; never append arbitrary keys.
- If the nonce was consumed/advanced, do not retry a modified tx: refresh online and re-sign.

## Changes needed
- Program `pasaje`: none (pay_fare already requires the owner signer; durable nonce is native).
- Relayer: allow `SystemProgram.AdvanceNonceAccount` ONLY as instruction 0, ONLY on nonce accounts it created/owns
  for registered riders, plus exactly one pay_fare; keep every other hardening.
- API: setup endpoint (create/refresh nonce slots), offline status ("pagos offline disponibles: K").
- SMS gateway: new command `PSJ <unidad> <k> <firma>` → coordinator (verify + co-sign + submit).
- Web/app: offline screen (service-worker cached) that builds + signs + opens `sms:` with the body.

## Limits (honest)
- K offline fares per setup (each consumes one nonce); then the rider must go online once.
- A real deployment needs an SMS aggregator/short code in Venezuela; the SMS cost is paid from the rider's saldo.
- Double spend is impossible on-chain (each nonce works once; fares_remaining is checked), but the driver only gets
  the on-chain confirmation once the SMS reaches the backend.

## External wallet (Phantom / Solflare / MWA) — delegate mode (owner phone test 2026-11-28)
An external wallet cannot sign offline (its in-app browser does not even load without data). The program already has
the SMS delegate, so nothing on-chain changes:
1. **Online, once:** the page creates a key in this browser (`web/lib/device-key.ts` slot `delegate`). `POST
   /offline/delegate/intent {owner, delegate, max_fares_per_day=4}` returns an unsigned `set_sms_delegate` (fee payer =
   relayer); the wallet signs it and it goes through `POST /pay/submit`. Then `POST /offline/setup {owner, ts, proof,
   delegate}` with proof = the OWNER's `signMessage` over `PASAJE offline-setup|<owner>|<ts>`; the API refuses
   (`409 DELEGATE_NOT_SET`) unless `FarePass.sms_delegate == delegate` on-chain, before any nonce rent is spent.
2. **Offline:** the delegate signs `[AdvanceNonceAccount(relayer), sms_pay_fare(1, same fare_ref)]` on the OWNER's
   pass (builder `mode: "delegate"`, byte parity api ↔ web). SMS `PSJ <unidad> D<k> <firma>` / QR `PSJ1.<owner>.<unit>.D<k>.<sig>`
   (old `<k>` payloads parse as before).
3. **Redeem:** the API reads `pass.sms_delegate` on-chain (a client-sent delegate is ignored), rebuilds the exact
   bytes, verifies, pre-checks the per-day cap (`409 SMS_CAP`) and a revoked delegate (`409 NO_DELEGATE`).
4. **Relayer:** a nonce tx is `[advance, pay_fare]` signed by the nonce owner, or `[advance, sms_pay_fare]` on the
   nonce owner's pass with exactly one non-relayer signer; the program enforces delegate + cap.
5. **"Quitar":** `revoke_sms_delegate` signed by the owner (same intent endpoint, `revoke: true`).

Honest limits: the delegate key sits unencrypted in localStorage like the device key; whoever steals it can spend up
to the cap per day until the owner presses «Quitar». The pass has ONE SMS delegate: authorising the phone replaces a
backend PIN delegate (sms-gateway `PASAJE <unidad> <código>`) for that pass. The kit lives in the browser where it was
prepared: prepare it in the browser you will open offline (Chrome + MWA on Android), not inside the wallet's in-app
browser; offline, the page uses the last authorised owner's kit even with the wallet disconnected.

## Messaging provider that charges a commission in phone saldo (owner 2026-11-27)
The rider uses ONLY phone signal (no data). A messaging provider (SMS aggregator with a **premium short code**,
a.k.a. MO-billed premium SMS / carrier billing) charges each incoming message to the rider's prepaid saldo at a
tariff and shares the revenue; Pasaje's gateway receives the message by webhook.

| SMS command (to the short code) | What Pasaje does | Charged to saldo |
|---|---|---|
| `SALDO` | replies "Te quedan N pasajes · pagos offline disponibles: K" to the enrolled number only | provider tariff (commission) |
| `PSJ <unidad> <k> <firma>` | partial-signing fare: rebuild message → verify rider signature → co-sign as fee payer → submit → notify driver → reply | provider tariff (commission) |
| `AYUDA` | short help | free or tariff (provider config) |

- **Billing is the provider's job:** the aggregator bills the MO message to saldo and sends Pasaje a SIGNED billing
  callback (message id, tariff, status). Pasaje records `provider_commission` per message (ledger/Supabase) and never
  handles the saldo itself. The rider is told the cost before the first use ("cada mensaje cuesta X Bs de saldo").
- **Identity:** the sender's phone number (as reported by the carrier) must be enrolled; `PSJ` is additionally
  authorised by the rider's own Ed25519 signature (non-custodial). `SALDO` reveals only a count, answered only to the
  enrolled number (optional PIN in config).
- **Idempotency:** the provider message id + the durable nonce make retries/duplicates harmless (one fare per nonce).
- **Hackathon scope:** a MOCK aggregator in sms-gateway applies a configurable tariff, emits the signed billing
  callback and the delivery receipt, so the demo shows: SMS sent → saldo commission recorded → fare paid on Solana →
  driver notified → reply SMS. Real deployment: contract with an aggregator holding premium short codes on Movistar,
  Digitel and Movilnet (8-12 weeks; CONATEL/carrier rules), revenue share per contract. USSD menus are an alternative
  channel with the same backend.
