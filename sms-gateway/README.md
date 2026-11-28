# Pasaje SMS gateway — the offline fare

A rider with **no mobile data** pays the bus fare by sending a normal SMS:

```
PASAJE 14 482913        ->  "Pasaje pagado a Unidad 14. Te quedan 9."
```

`14` is the bus unit, `482913` is a one-time code that the rider's phone generates **offline**. The backend pays the
fare on Solana as the rider's **delegate**, inside a daily limit that the rider approved earlier while online.

Status: **hackathon prototype, devnet only.** The carrier side is simulated (signed HTTP webhook). The chain side is
behind one module (`src/executor.mjs`): a fake for tests and the demo, and a real Solana implementation that reads the
`pasaje` IDL. Until the program lane ships `set_sms_delegate` / `sms_pay_fare`, the real executor answers
`EXECUTOR_UNAVAILABLE` and the rider gets "Pasaje SMS no disponible ahora. No se cobro nada." — never a fake success.

## Commands (Spanish, one SMS each)

| SMS | Effect |
|---|---|
| `PASAJE <unidad> <codigo> [1-3]` | pays 1-3 fares to the unit. Unit by number (`14`, `U14`, `#14`, `unidad 14`) or alias (`petare`, `la guaira`). Also `x2`, `2 pasajes`, code split as `482 913` / `482-913`. |
| `SALDO <pin> <codigo>` | remaining fares + today's SMS usage |
| `ACTIVAR <codigo>` | first SMS after enrollment (proves this phone has the SIM **and** the code generator) |
| `CAMBIAR PIN <viejo> <nuevo> <codigo>` | changes the PIN |
| `AYUDA` | the list above |

Replies use only GSM-7 characters (no á/í/ó/ú) so each fits one 160-character SMS.

## Flow

```
ONLINE (Coco mini-app / web, once)                           OFFLINE (any phone, any day)
  POST /enroll {phone_e164, pass, pin, units?, otp_type?,      rider SMS "PASAJE 14 482913" --> carrier/aggregator
                max_fares_per_day?}  (Bearer: Pasaje API)          --> POST /sms/inbound  (X-Pasaje-Signature t=,s=)
  <- secret_b32 + otpauth:// (shown ONCE, rendered as QR)          --> verify: HMAC, idempotency, rate limit, phone,
  <- set_sms_delegate(delegate, max_fares_per_day) built                lockout, unit allowlist, one-time code,
     by the executor; the OWNER signs it in the app                     daily cap (local mirror + on-chain allowance)
  rider adds the QR to an authenticator app (HOTP/TOTP)            --> executor: sms_pay_fare(unit, n) signed by the
  rider sends "ACTIVAR <codigo>"  -> status active                     delegate (fee payer = delegate or relayer)
                                                                   --> SMS reply to the rider + notifier event to driver
```

## Verification design

1. **Webhook HMAC** (`src/webhook.mjs`, ported from `restaurante/bot/ycloud-signature.js`): `s = HMAC-SHA256(secret,
   "t." + raw body)`, timing-safe compare, `|now - t| <= 300 s`. Anything else is 401 before the body is parsed.
2. **Idempotency**: the carrier message id (or `sha256(from|timestamp|text)` when the carrier sends none) is recorded
   *before* any await, per-phone work is serialised, ids are kept 7 days. A redelivered SMS never pays twice and never
   gets a second reply.
3. **Rate limit** per phone (also unknown numbers): 6 SMS / 10 min, 40 / day; one "espera" notice per window.
4. **Sender phone** must be enrolled (lookup by `HMAC(master, phone)`; the number itself is never stored).
5. **Lockout**: 5 consecutive failures (wrong PIN *or* wrong code) lock the phone for 1, 2, 4, 8 ... minutes (max 24 h).
   While locked nothing is evaluated, so there is no oracle. A 6-digit code + 5 tries per lock window makes guessing
   ~1 in 20 000 per window, and the window keeps doubling.
6. **One-time code**: HOTP (RFC 4226, default) with a 10-code look-ahead (lost SMS do not desync); the counter only moves
   forward, so a code is never accepted twice. TOTP (RFC 6238) is optional: ±1 step, used steps are stored, and the
   carrier's *send* timestamp is used when it is within 10 min of our clock (late SMS still verify).
   HOTP is the default because SMS delivery can be minutes late and a printed code card works on a basic phone.
7. **Unit allowlist** from enrollment; the unit is checked before the code, so a typo does not burn a code.
8. **Daily cap before sending**: `min(enrolled cap, on-chain max_fares_per_day)` against `max(local mirror, on-chain
   used today)`, plus fares left. The count is reserved before the chain call, so two parallel SMS cannot pass the cap.
   The program enforces the cap again on-chain; the gateway check only avoids paying fees for doomed transactions.

### Why the PIN is not in the `PASAJE` SMS (decision)

The PIN is required at enrollment, for `SALDO` and for `CAMBIAR`, but **not** in every fare SMS. The reason: an SMS is
stored in clear in the phone's history, at the carrier and at the aggregator. A static PIN typed in every fare SMS would
leak to anyone who reads that history, and after that it is worthless. A one-time code leaks nothing reusable. Paying
therefore needs **SIM possession + code-generator possession**, and the worst case is bounded by the on-chain daily
allowance (default 4 fares/day, max 10). `SALDO`/`CAMBIAR` are rare, so the PIN appears in few SMS. The code is only
consumed when the PIN matched, and wrong PINs feed the same lockout.

## Storage (no secrets in git)

- Data: `~/.local/share/pasaje-sms/store.json` (or `PASAJE_SMS_DATA`), mode 600, atomic writes.
  Riders keyed by `HMAC(master, phone)`; PIN = scrypt (N=2^15, r=8, p=1, 16-byte salt); OTP secret = AES-256-GCM.
- Secrets: `~/.config/pasaje-sms/` (or `PASAJE_SMS_CONFIG`), created mode 600 on first run, never printed:
  `master.key`, `webhook.secret`, `enroll.token`, `delegate-keypair.json` (real executor), optional `twilio.json`.
  Env overrides: `PASAJE_SMS_MASTER_KEY`, `SMS_WEBHOOK_SECRET`, `PASAJE_SMS_ENROLL_TOKEN`.
- Logs: every line goes through `src/redact.mjs` (ideas from `restaurante/bot/anonymize.js`): phones become `+58***67`,
  SMS text becomes `PASAJE [2 palabras]`, PIN/code/secret keys become `[oculto]`, stray 4-8 digit numbers `[num]`.

## Run

```bash
node --test sms-gateway/tests/*.test.mjs        # 83 tests, zero dependencies (Node >= 20)
node sms-gateway/server.mjs                      # 127.0.0.1:8790 (PORT); PASAJE_SMS_EXECUTOR=solana for the real one
```

Simulator for the demo video (plays the carrier through the same signed webhook and gateway):

```bash
node sms-gateway/sim.mjs --setup --from +584121234567       # demo units 14/7, rider, approval, ACTIVAR
node sms-gateway/sim.mjs "PASAJE 14 auto" --from +584121234567   # "auto" = next code from the rider's app
node sms-gateway/sim.mjs "pasaje petare auto 2" --from +584121234567
node sms-gateway/sim.mjs "SALDO 4821 auto" --from +584121234567
node sms-gateway/sim.mjs --code --from +584121234567        # just print the next code
# add --url http://127.0.0.1:8790 to send to a running server instead of in-process
```

Real executor settings: `PASAJE_IDL` (default: the program's `target/idl/pasaje.json` or `client/pasaje.json`),
`PASAJE_WEB3_DIR` (a folder with `@solana/web3.js`; default reuses `pago-local/relayer`), `RPC_URL` (devnet),
`PASAJE_RELAYER_URL` (relayer path: fee payer = relayer, the delegate signs; the relayer must allowlist
`sms_pay_fare`), `PASAJE_SMS_DELEGATE_KEYPAIR`. Driver hook: `PASAJE_NOTIFIER_URL` (+ `PASAJE_NOTIFIER_SECRET` to sign
with the same `t=,s=` scheme); the event has unit, fares, signature and time, never the rider's phone.
Twilio: only used when `TWILIO_ACCOUNT_SID/TWILIO_AUTH_TOKEN/TWILIO_FROM` or `~/.config/pasaje-sms/twilio.json` exist;
otherwise replies are simulated and logged (redacted).

### What the program lane must match

`set_sms_delegate(delegate: pubkey, max_fares_per_day: u8|u16)` signed by the pass owner, and
`sms_pay_fare(unit, n)` signed by the delegate (`unit` as `pubkey` or an integer — the executor reads the type from the
IDL). Accounts are resolved from the IDL: fixed addresses, PDA seeds (`const`, `account`, `arg`), the delegate signer,
or addresses stored at enrollment (`accounts` field on the rider/unit). The cap is read from an IDL account with
`max_fares_per_day` and `fares_today` (+ `day`); if it cannot be decoded the gateway says the chain is unavailable.

## The honest model: what a real deployment needs

- **An inbound number.** Riders must be able to text a short code (like BDV's Pago Móvil por SMS to 2661/2662). In
  Venezuela that means an SMS aggregator with a short code leased on Movilnet, Movistar and Digitel: commercial
  contracts, roughly **8-12 weeks** and setup plus monthly fees (estimate ~US$1-3k + monthly; to be quoted). A long
  number via an international provider (e.g. Twilio) is a cheaper pilot but local reachability and cost must be tested.
- **Who pays the SMS.** The rider's normal SMS from prepaid *saldo* — that cost is the natural anti-spam. There is **no
  public evidence of premium SMS or carrier billing for third parties in Venezuela**, so Pasaje assumes **no revenue
  share** and does not charge the fare through the carrier. Our replies cost us per SMS.
- **The delegate key** on a hardened server (HSM/KMS in production), with the on-chain allowance as the hard limit.
- **The program** with `set_sms_delegate` / `sms_pay_fare` and the per-day cap enforced on-chain, and the relayer
  schema updated to sponsor `sms_pay_fare`.
- A real database instead of the JSON file, and monitoring of the lockout/rate-limit counters.

## Threat model

| Threat | Mitigation | Residual risk |
|---|---|---|
| **SIM swap / stolen phone** | Needs the code generator too (separate app/printed card). Loss capped by the daily on-chain allowance. The owner revokes the delegate on-chain from the app (any device; needs a revoke / `set_sms_delegate(…, 0)` in the program lane). | Thief with an unlocked phone holding both: up to the daily cap until revoked. |
| **Code theft** (shoulder surfing, SMS history) | Codes are single-use (HOTP forward-only, TOTP used steps). A seen code is already spent. | An unsent code from a stolen code card; mitigated by the look-ahead window being small (10). |
| **PIN brute force** | 4-6 digits, weak PINs refused, scrypt hash, 5 failures → exponential lockout (no oracle while locked), per-phone rate limit, PIN rarely sent. | Slow guessing across many days is visible in the lockout counters. |
| **Code brute force** | Same lockout + rate limit; 6 digits. | ~1/20 000 per lock window, decreasing as the window doubles. |
| **Spoofed carrier webhook** | HMAC over the raw body with ±300 s window, timing-safe compare. | Leak of the webhook secret: rotate it. |
| **Duplicate delivery / replays of the webhook** | Message-id idempotency + single-use codes. | — |
| **Gateway compromise** | It can only spend within each rider's daily allowance, and only via `sms_pay_fare` to registered units. Data at rest has no raw phones/PINs; OTP secrets are encrypted with a key outside the data dir. | Attacker with both the master key and the data could mint codes: keep keys in a KMS. |
| **Enrolling someone else's pass** | `/enroll` is server-to-server (Bearer, called by the Pasaje API after the user's session); activation needs the **owner's on-chain signature** on `set_sms_delegate` and an `ACTIVAR` SMS from the phone. | A compromised Pasaje API token: rotate it. |
| **Phone spoofing (forged sender ID)** | Inbound short-code SMS from local carriers carry the network-verified MSISDN; plus the one-time code. | International SMS routes can spoof senders; accept only the aggregator's local route. |

## x402: the provider bills Pasaje per message in USDC (mock aggregator, `AGG_MOCK=1`)

`POST /x402/settle/<messageId>` (src/x402.mjs) turns a billed SMS commission into an HTTP 402 bill that Pasaje's agent
(`agente-x402/`) pays in USDC on Solana. The mock aggregator is its own facilitator: it verifies and submits the payment.

- **No `X-PAYMENT`** → `402 { x402Version: 1, error, accepts: [{ scheme: "exact", network, maxAmountRequired, asset,
  payTo, resource, description, mimeType, maxTimeoutSeconds, extra: { memo, decimals } }] }`. Amount = commission
  (Bs cents) ÷ `AGG_BS_PER_USDC` (default 1000), in USDC base units, **rounded up**.
- **With `X-PAYMENT`** → the transaction is checked strictly: every signature valid; only ComputeBudget (limit/price,
  price ≤ 5 lamports/CU), **one** SPL `TransferChecked` of exactly the amount of `AGG_USDC_MINT` to `AGG_USDC_ATA`
  signed by the transaction's signer, **one** Memo `x402:<messageId>` with no accounts; no other program, no lookup
  tables. Any mismatch → 402 again with an `error` code. If it passes: submitted once (`sendTransaction` + wait for
  `confirmed`), the ledger line gets `settled_tx` / `settled_usdc`, and the answer is `200` + `X-PAYMENT-RESPONSE`.
- **Replays**: settled message → 409 `ALREADY_SETTLED`; same transaction twice → 409 `TX_REPLAY`; two at once →
  409 `SETTLE_IN_PROGRESS`; unknown message → 404. If the chain rejects the transaction → 402 `SETTLE_FAILED` (pay
  again with a new one). If confirmation times out → 502, and the message stays locked (`SETTLE_UNCERTAIN`) so Pasaje
  is never asked to pay twice for a transaction that may still land (in memory: a restart clears the lock).
- **Config**: `AGG_USDC_MINT`, `AGG_USDC_ATA`, `AGG_BS_PER_USDC`, `AGG_USDC_DECIMALS` (6), `AGG_X402_NETWORK`
  (`solana-devnet` | `solana-localnet`, never mainnet), `AGG_SOLANA_RPC` or `RPC_URL` (a mainnet RPC is refused),
  `AGG_PUBLIC_URL` (for `resource`). Not configured → 503.
- A commission paid this way leaves the bolívar float (`paid_from: "x402_usdc"`). Supabase `provider_commissions` has
  no `settled_*` columns yet, so settlements live in the JSONL ledger for now.
