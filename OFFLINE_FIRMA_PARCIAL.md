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
5. **Notify:** driver gets the FarePaid notification (notifier SSE/Telegram/Coco); rider gets an SMS "Pasaje pagado a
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
