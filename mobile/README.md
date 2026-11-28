# Pasaje — native Android app (Solana Mobile track)

Pay the bus fare in Venezuela on Solana **devnet**. Native Expo / React Native app (not a web wrapper), started from the
**official Solana Mobile template `expo-kit-wallet`** (`npx solana-mobile@latest create … --template expo-kit-wallet`:
`@solana/kit` + Mobile Wallet Adapter through `@wallet-ui/react-native-kit`), via the already-proven Pago Local fork.
UI in Spanish. Devnet only, never real money.

| Rider home (5 very big buttons + big counter "Te quedan N pasajes") | What it does |
|---|---|
| **Pagar pasaje** | camera QR of the unit (`https://<host>/pagar/<unidad>`) or **Elegir unidad** by number/name (`GET /units`, falls back to typing) → `POST /pay/intent` → **MWA signTransactions** (fee payer = relayer, rider holds 0 SOL) → `POST /pay/submit` → big check + "Te quedan N-1" + explorer link |
| **Consultar pasajes** | `GET /pass/:owner` — "Te quedan N pasajes · pagos sin internet: K" (last known value, labelled, when offline) |
| **Preparar pago sin internet** | `POST /offline/setup` (durable-nonce slots, authority = relayer) + caches the slots and the units (name + `driver_token`) |
| **Pagar sin internet** | scan the unit QR with no data → build the exact message (`src/pasaje/offline-builder.ts`, byte-identical to `api/src/offline-builder.mjs`) → the wallet signs it **locally over MWA (no internet needed)** → ONE SMS `PSJ <unidad> <k> <firma>` in the native composer, or a big **signed QR** the driver scans, or (weak data) `POST /offline/redeem` |
| **Comprar plan** | `GET /plans` (5 USDC = 25 pasajes, price read from chain) → `POST /buy/intent` → MWA sign → `POST /pay/submit` |
| **Soy chofer** (small link) | unit QR, live list via SSE (`notifier /driver/:unit/stream`) + vibration + local notification "Pasaje recibido · Unidad 14", "Escanear pago sin internet" → `POST /driver/relay-qr` |

## Where MWA connect + sign live (for judges)

| What | File:line |
|---|---|
| `MobileWalletProvider` (devnet cluster, identity "Pasaje") | `src/features/core/data-access/app-providers.tsx:36` |
| **Connect** (`useMobileWallet().connect`, cancel handled) | `src/features/wallet/ui/wallet-ui-connect-button.tsx:51` — used by the home chip `src/features/pasaje/home-screen.tsx:35` and every money screen `src/pasaje/ui.tsx:171` |
| `signTransactions` from the hook | `src/pasaje/runtime.ts:23-26` |
| **Sign** (wallet signs, bytes + signer checked) | `src/pasaje/flow.ts:93-94` (`walletSign`) |
| Pre-sign safety check (fee payer = relayer, only Pasaje program, no lookup tables) | `src/pasaje/flow.ts:57` |
| Online fare: intent → sign → submit | `src/pasaje/flow.ts:111` ← `src/features/pasaje/pagar-screen.tsx:66` |
| Buy plan | `src/pasaje/flow.ts:139` ← `src/features/pasaje/comprar-screen.tsx:34` |
| Offline fare signed over MWA (no internet) | `src/pasaje/flow.ts:176` ← `src/features/pasaje/sin-internet-screen.tsx:61` |
| Template MWA demo kept intact (sign in / sign message / sign tx with a memo) | home → "Pruebas de billetera (MWA)" → `src/features/wallet/util/execute-wallet-sign-transaction.tsx:57` |

MWA needs a **development build** (Expo Go cannot run it) and a wallet app on the device.

## Run on an emulator

```bash
cd mobile
# node_modules: npm install   (or, on the dev PC, hard links from the proven app:
#   node -e "require('child_process').execSync('cp -al /mnt/wsl/trabajo/hackathon-solana/pago-local/mobile/node_modules node_modules',{stdio:'inherit'})")
npx solana-mobile@latest emu start <avd> --tune          # or any running emulator / USB phone
npx solana-mobile@latest device install fakewallet       # an MWA wallet to connect + sign with
npm run android                                          # expo run:android (dev build)
```

Backend for the demo: the local stack from `INTEGRACION.md` (`KEEP=1 scripts/local-demo.sh`: API :8790, notifier :8791,
relayer, SMS gateway, local validator). With no env vars the app talks to the **machine that runs Metro** (the dev-server
host, e.g. `http://192.168.1.20:8790`), or `10.0.2.2` (the emulator's alias for the PC). Override at build time:

| Env | Default | Use |
|---|---|---|
| `EXPO_PUBLIC_PASAJE_API` | `http://<dev host>:8790` | Pasaje API |
| `EXPO_PUBLIC_PASAJE_NOTIFIER` | `http://<dev host>:8791` | driver SSE |
| `EXPO_PUBLIC_PROVIDER_SMS` | empty (SMS button explains it is missing; QR still works) | messaging provider number / short code |
| `EXPO_PUBLIC_PASAJE_WEB` | `http://<dev host>:3000` | origin printed in the driver's unit QR |
| `EXPO_PUBLIC_PASAJE_CLUSTER` | `devnet` | `localnet` makes explorer links point at the local validator |

`plugins/with-cleartext-traffic.js` allows plain HTTP to those local services in the preview APK too (debug builds
already allow it). For a public deployment use https URLs and drop the plugin.

## APK for judges

```bash
cd mobile
eas build -p android --profile preview      # eas.json "preview": internal distribution, buildType apk
```

EAS cloud builds do not read your shell: put the `EXPO_PUBLIC_*` values in `eas.json → build.preview.env` (empty =
defaults above, which only make sense on the dev network) or in EAS environment variables. Install the APK + a wallet
(`npx solana-mobile@latest device install ./app.apk` and `… install fakewallet`).

## Optional native extras (not installed in this lane)

`expo-sms`, `expo-haptics` and `expo-notifications` are wired as **optional** requires (`src/pasaje/native.ts`; Metro
treats a `require` directly inside `try` as optional): without them the SMS opens through the `sms:` link (the same
native composer), vibration uses React Native `Vibration` (`android.permission.VIBRATE`), and the driver gets the big
green card + vibration but **no system notification**. To enable them (needs network; then rebuild):

```bash
npx expo install expo-sms expo-haptics expo-notifications
```

## Tests (gate)

```bash
npm test && npx tsc --noEmit        # both exit 0
```

`node:test`, no device, no network (32 tests): 5-button home order/labels/routes · unit QR URL parsing + name
candidates ("14" ↔ "Unidad 14") · picker search · SMS body ≤ 160 chars GSM-7 · offline message **byte-identical** with
`api/src/offline-builder.mjs` (golden vector `tests/fixtures/offline-vector.json` written by the server builder, plus a
live 25-case comparison whenever an `api/node_modules` is found — this lane uses the main checkout's) and the server's
`verifyOffline` accepts the phone's signature · intent → sign → submit with a fake wallet + fake API · the app refuses
txs where the rider pays the fee / foreign programs / altered bytes · SSE parser + reconnecting client · offline store.
Regenerate the vector: `node scripts/make-offline-vector.mjs`. Icons: `npm run icons` (`scripts/make-icons.mjs`, PNG
from code). Metro bundle check: `npx expo export --platform android` (passes).

## 90-second demo script

1. **0-10 s** — Open Pasaje (green bus icon). Home: big counter + 5 big buttons. Tap **Conectar billetera** → Fake Wallet
   / Phantom authorizes (MWA). Counter: "Te quedan 0 pasajes".
2. **10-25 s** — **Comprar plan** → "5 USDC = 25 pasajes" → *Comprar con mi billetera* → wallet asks to sign (fee paid
   by Pasaje's relayer; the rider has 0 SOL) → big check, "Te quedan 25 pasajes", explorer link.
3. **25-45 s** — Second phone: **Soy chofer** → "14" → unit QR + "● En vivo". Rider: **Pagar pasaje** → scan the QR →
   "¿Pagar 1 pasaje a Unidad 14?" → *Sí, pagar* → sign → "Te quedan 24". Driver phone vibrates: green card
   "Pasaje recibido · Unidad 14 · hace 1 s".
4. **45-55 s** — Rider (with data): **Preparar pago sin internet** → "5 pagos sin internet listos".
5. **55-80 s** — Airplane mode on the rider phone. **Pagar sin internet** → scan the unit QR → the wallet signs locally
   → *Enviar por SMS* opens the SMS app with `PSJ 14 0 <firma>` (97 chars, one SMS) — or *Mostrar QR al chofer*: the
   driver taps **Escanear pago sin internet** → "Pago sin internet cobrado. te quedan 23 pasajes" + driver card.
6. **80-90 s** — **Consultar pasajes**: "Te quedan 23 pasajes · pagos sin internet: 4". Close on the explorer link.

## Honest limits

- The rider key stays in the wallet app; the offline fare is signed by that wallet over MWA (local, no internet).
  A wallet that alters the transaction is refused before anything is shown (`WALLET_CHANGED_TX`).
- SMS delivery needs the rider's number enrolled in the SMS gateway and a provider number in the build
  (`EXPO_PUBLIC_PROVIDER_SMS`); hackathon = mock aggregator (`sms-gateway`, `AGG_MOCK=1`).
- `GET /units` (list) is not in the integration API yet: the picker then asks for the unit number and resolves it
  with `GET /units/:name`.
- Not run on a physical device or emulator in this lane (no Android toolchain here): verified by tests, `tsc` and the
  Metro Android export.
