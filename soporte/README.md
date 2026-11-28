# Pasaje · soporte (support & guide bot)

A Spanish chat bot for riders and drivers. Rules and fixed replies come first (the pattern from the restaurant bot).
A small FAQ knowledge base answers "¿cómo…?" questions. Anything unknown, angry or complex goes to a human. Node 24,
**zero dependencies**, no `npm install`.

The bot **never moves money**. It **never asks for keys, seed phrases or PINs**, and it refuses them if a user sends
one (12/24-word seed, 64-hex key, 0x key, 88-char base58, `id.json` byte array, "mi pin es …").

## Run
```bash
cd soporte
node --test test/*.test.mjs          # 38 tests, read by exit code
PASAJE_API=http://localhost:8790 SOPORTE_ADMIN_TOKEN=<random> PORT=8792 node server.mjs
```
| Env | Default | What |
|---|---|---|
| `PORT` | 8792 | HTTP port |
| `PASAJE_API` | unset | base URL of the Pasaje API; "¿cuántos pasajes me quedan?" calls `GET {PASAJE_API}/pass/:owner`. Unset = the bot says it cannot read the fares right now (it never invents a number) |
| `SOPORTE_ADMIN_TOKEN` | unset | enables `/admin/*` (human takeover). Unset = admin endpoints answer 503 |
| `SOPORTE_HANDOFF_FILE` | `soporte/data/handoffs.jsonl` | redacted hand-off queue (git-ignored) |
| `SOPORTE_HANDOFF_WEBHOOK` | unset | each hand-off is also POSTed here as JSON (n8n, a Telegram relay…) |
| `SOPORTE_RATE_MAX` / `SOPORTE_RATE_WINDOW_MS` | 30 / 60000 | `/chat` limit per IP |
| `TRUST_PROXY` | unset | `1` = take the client IP from `X-Forwarded-For` |
| `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY_FILE` | unset = **off** | optional OpenAI-compatible classifier for messages the rules miss. It only picks one of the intents below; the reply is still the fixed text. It gets redacted text and never sees secrets. A key file under `~/.config/deepseek` is refused (that key pays the live restaurant bot) |

## Endpoints
| Method | Path | Body / query | Answer |
|---|---|---|---|
| POST | `/chat` | `{text, owner?, session?}`; `owner` = the rider's PUBLIC address (base58 or 0x…), `session` = random id from the widget | `{reply, intent, handoff, human}` |
| GET | `/chat/inbox` | `?session=` | `{messages:[{from:"equipo",text,at}], human}` (the widget polls this while a person has the chat) |
| GET | `/health` | | `{ok, getPass, llm, handoff, admin, kb_entries}` |
| GET | `/admin/handoffs` | `Authorization: Bearer $SOPORTE_ADMIN_TOKEN` | open hand-offs with their redacted messages |
| POST | `/admin/reply` | `{session, text}` + auth | a person answers; from now on the bot stays quiet in that session |
| POST | `/admin/close` | `{session}` + auth | the person gives the chat back to the bot |

CORS is open (`*`). Bodies are capped at 8 KB. Logs are one JSON line per request with the **redacted** text: phones,
e-mails, cédulas, long numbers, names after "me llamo", addresses after "vivo en", and links are masked; wallet
addresses are shortened (`7xKX…gAsU`). A message that holds a secret is logged as `[secreto omitido]`. IPs are hashed.

## Intents
| Intent | Example | Reply / action | Hand-off |
|---|---|---|---|
| `saludo` | "hola", "epa pana" | greeting + what the bot does | no |
| `ayuda` | "¿qué puedes hacer?" | the 5 options + driver options | no |
| `consultar_pasajes` | "¿cuántos pasajes me quedan?", "saldo", "me quedan?", a pasted public address | `ctx.getPass(owner)` → "Te quedan N pasajes · pagos sin internet: K". No owner → asks for the PUBLIC address | no |
| `comprar_plan` | "quiero comprar un plan", "¿con Coco?" | 5 USDC = 25 pasajes, also inside Coco Wallet; 0 SOL; devnet demo | no |
| `pagar_qr` | "¿cómo pago?" | Pagar pasaje → scan the unit's QR → 1 tap | no |
| `pagar_sin_camara` | "mi cámara no sirve", "por el número de la unidad" | pick the unit by number or name | no |
| `preparar_offline` | "¿cómo preparo el pago sin internet?" | prepare the offline slots online, in the browser (not in Coco) | no |
| `pagar_offline` | "no tengo datos, ¿cómo pago?", "¿por SMS?" | ONE SMS `PSJ <unidad> <k> <firma>` paid from saldo, or a signed QR the driver scans | no |
| `chofer_registrar` | "soy chofer, ¿cómo registro mi unidad?" | name + route; the cooperative/admin must approve it; then the printable QR | no |
| `chofer_avisos` | "¿cómo activo los avisos?" | keep the driver page open → green "Pasaje recibido" cards | no |
| `chofer_cobrar` | "¿cómo cobro un pago sin internet?" | scan the rider's signed QR from the driver page | no |
| `problema_aviso` | "no le llegó el aviso al chofer" | checklist; write "persona" if it persists | no |
| `problema_saldo` | "no tengo saldo", "se me acabaron los pasajes" | buy a plan; no phone saldo → signed QR (no SMS cost) | no |
| `problema_offline` | "se me acabaron los pagos sin internet" | go online once → Preparar pago sin internet | no |
| `problema_telefono` | "perdí el celular" | fares live on-chain; restore the wallet, prepare again on the new phone; a person blocks the old device | **yes** |
| `problema_complejo` | "me cobraron dos veces", "reembolso" | "Te paso con una persona del equipo" | **yes** |
| `seguridad` | "¿me van a pedir el PIN?" | warning: Pasaje never asks for keys / seed / PIN | no |
| `secreto` | a seed phrase, a 64-hex or 88-char base58 secret, "mi pin es 1234" | refuse + warn, never echoed, never logged, never handed off | no |
| `humano` | "quiero hablar con una persona" | "Te paso con una persona del equipo" | **yes** |
| `molesto` | insults, "ESTO NO SIRVE!!!" | apology + hand-off | **yes** |
| `despedida` | "gracias pana", "chao" | "¡A la orden! Buen viaje 🚌" | no |
| `fuera_de_tema` | "¿viste el partido?" | "I only help with Pasaje" (in Spanish) | no |
| `faq` | "¿necesito SOL?", "¿es dinero real?" | best entry from `kb/*.md` (BM25-lite); never a guess below the threshold | no |
| `desconocido` | anything else | "No estoy seguro… Te paso con una persona del equipo" | **yes** |

Normalisation (`src/normalize.mjs`) folds accents, drops emoji, expands chat shortcuts (`q`, `xq`, `tlf`, `cel`,
`buseta` → `unidad`, `sms` → `mensaje`), and snaps typos to the bot's vocabulary ("pasjes" → "pasajes",
"qedan" → "quedan"). A protected list keeps real words like "salgo", "salió" and "puedo" unchanged.

The knowledge base is in `kb/*.md`, one `## question` per entry. Its facts come only from `PROMPT_MAESTRO.md` and
`OFFLINE_FIRMA_PARCIAL.md`. Edit the markdown to change an answer, and the next start picks it up.

## Embed the widget (rider and driver pages)
```html
<script src="http://localhost:8792-or-your-cdn/soporte-widget.js" data-api="http://localhost:8792"></script>
<script>
  // once the wallet connects (optional: lets "¿cuántos pasajes me quedan?" read the chain)
  window.PasajeSoporte.setOwner(publicKeyBase58OrCocoAddress);
</script>
```
`widget/soporte-widget.js` is a single file with no dependencies (vanilla JS + inline CSS, dark-mode aware):
- a 60 px chat bubble and a panel sized for phones (`min(360px, 100vw-32px)`);
- `role="dialog"`, `aria-expanded`, a `role="log"` live region, Escape closes, visible focus, 44 px touch targets;
- quick chips ("¿Cuántos pasajes me quedan?", "Comprar plan", "Pagar sin internet", "Hablar con una persona");
- server text is inserted with `textContent` only (never HTML);
- API: `PasajeSoporte.open() / close() / ask(text) / setOwner(addr)`.

To try it locally, run `node server.mjs`, then open `widget/demo.html` in a browser.

## How a human takes over
1. The bot hands off (`handoff: true`). The server marks that session as **with a person**, stores a redacted
   summary `{intent, text, owner: "7xKX…gAsU", session, at}`, appends it to `SOPORTE_HANDOFF_FILE`, and POSTs it to
   `SOPORTE_HANDOFF_WEBHOOK` if that is set. Point the webhook at n8n or a Telegram relay to alert the team group.
2. The person sees the open chats with
   `curl -H "Authorization: Bearer $SOPORTE_ADMIN_TOKEN" localhost:8792/admin/handoffs`.
3. The person answers with
   `curl -X POST -H "Authorization: Bearer $SOPORTE_ADMIN_TOKEN" -H 'Content-Type: application/json' -d '{"session":"<id>","text":"Hola, soy Ana del equipo…"}' localhost:8792/admin/reply`.
   The widget polls `/chat/inbox` every 5 s and shows the message as **Equipo**. While a person has the chat, the bot
   does not answer; it only replies "Ya le pasé tu mensaje a la persona del equipo". Secrets are still refused and are
   never forwarded.
4. The person closes with `POST /admin/close {"session":"<id>"}`, and the bot takes over again.

Embedding the bot: `answer(text, ctx)` in `src/bot.mjs` takes `ctx = {owner, getPass, handoff, kb, classify, session}`.
`getPass` and `handoff` are injected, so another service (the Pasaje API, a Telegram or WhatsApp adapter) can reuse
the bot without this HTTP server.

## Limits (honest)
- Sessions and the human inbox are kept in memory, so they are lost on restart. The hand-off JSONL file survives.
- Pending offline payments ("pagos sin internet: K") show as "sin dato" until the Pasaje API returns `offline`,
  `offline_available` or `offline_slots` in `/pass/:owner`.
- The SMS provider is simulated in the demo. The bot says so.
