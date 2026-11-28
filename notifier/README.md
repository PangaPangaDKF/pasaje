# Pasaje notifier (devnet)

Chain events → driver, within seconds. `connection.onLogs(programId, "confirmed")` → Anchor events parsed by
discriminator (only `Program data:` emitted while the pasaje program is executing) → idempotent store keyed by
`signature:eventIndex` → fan-out. The SSE push goes first (target: driver sees the fare < 5 s after confirmation;
the e2e test measures < 1 s from log to SSE frame).

## Run
```bash
cd ../api && npm install          # the notifier imports ../api/src (contract, redact); no deps of its own
cd ../notifier && npm test
PORT=8791 npm start
```

## Endpoints
| Method | Path | What |
|---|---|---|
| GET | `/driver/:unit/stream` | Server-Sent Events, event `pasaje` with `{unit_name, fares, amount_usdc, hora, rider, text, confirmed_at}`; `:unit` = name ("Unidad 14") or unit PDA |
| GET | `/driver/:unit/today` | today's fares for the unit (Caracas time) from the local store |
| GET | `/health` | channel status (`enabled` / `disabled: missing X`) |

Driver page: `new EventSource(".../driver/Unidad%2014/stream").addEventListener("pasaje", e => …)` and show
"Pasaje recibido · Unidad 14 · hace N s" from `confirmed_at`.

## Channels
| Channel | Works now | Needs |
|---|---|---|
| SSE driver stream | yes (always on) | — |
| Payments store | local JSONL `~/.local/share/pasaje/payments.jsonl` (+ `events.jsonl` for idempotency) | `SUPABASE_URL` + `SUPABASE_KEY` (service role, server only) → table `payments`, upsert ignore-duplicates on `(sig, ix)`; schema in `../supabase/migrations/20261128000000_pasaje_init.sql` |
| Telegram bot | code + tests with fake fetch | `TELEGRAM_TOKEN_FILE` (file, mode 600) + `TELEGRAM_CHAT_ID` or `TELEGRAM_UNIT_CHATS` |
| Coco push | code + tests with fake gateway — **needs Coco account** | definition `pasaje_recibido` via Coco MCP `create_notification` → `COCO_GATEWAY_URL`/`COCO_GATEWAY_TOKEN`; `COCO_DRIVER_ADDRESSES` (unit → 0x). Drivers opt in from the wallet sheet |

Logs pass through `redact()` (phones, PINs, SMS one-time codes, e-mails, long digit runs); tx signatures and addresses stay.
Failed txs are ignored; a failing channel never blocks the others.
