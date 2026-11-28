#!/usr/bin/env bash
# PASAJE — the whole product in ONE command (local chain). Starts: solana-test-validator with the `pasaje` program +
# init (only the first time) + relayer + api + notifier + sms-gateway (mock carrier) + soporte + local USDC faucet +
# the BUILT web (`next start`), prints the URLs and stays up until Ctrl+C, then stops everything by PID.
#
#   flock /tmp/hack-heavy.lock scripts/demo-up.sh            # start (keeps the chain + data of the last run)
#   flock /tmp/hack-heavy.lock scripts/demo-up.sh --fresh    # new chain from zero (wipes psj-demo-ledger + psj-demo-data)
#   flock /tmp/hack-heavy.lock scripts/demo-up.sh --tunnel   # + public https URL for a phone (cloudflared quick tunnel)
#   scripts/demo-up.sh --devnet --tunnel   (NO outer flock: it locks only its build)  same stack against Solana DEVNET (program already deployed; test USDC mint; owner wallet = admin)
#   ... --build                                              # force a new `next build`
# The web proxies /psj/{api,notifier,soporte,faucet} to the local ports, so a phone needs ONE URL. Never commit a tunnel
# URL. Only the SMS carrier and the Pago Móvil provider are simulated; every fare is a real transaction on the local chain.
set -euo pipefail
FRESH=0 TUNNEL=0 BUILD=0 DEVNET=0
for a in "$@"; do
  case "$a" in
    --fresh) FRESH=1 ;; --tunnel) TUNNEL=1 ;; --build) BUILD=1 ;; --devnet) DEVNET=1 ;;
    -h|--help) sed -n 2,12p "$0"; exit 0 ;;
    *) echo "unknown option $a (see --help)"; exit 2 ;;
  esac
done
WORK="${PSJ_WORK:-/mnt/wsl/trabajo}"
export PSJ_DATA="$WORK/psj-demo-data"
LEDGER="$WORK/psj-demo-ledger"
if [ "$DEVNET" = 1 ]; then
  # DEVNET: no local validator; own data + keys dirs (admin.json links to the owner devnet wallet = upgrade authority)
  export PSJ_CLUSTER=devnet PSJ_DATA="$WORK/psj-devnet-data" PSJ_KEYS="$WORK/psj-devnet-keys"
  LEDGER="$WORK/psj-devnet-none"
fi
WEB_PORT="${PASAJE_WEB_PORT:-3000}"
source "$(dirname "$0")/stack-lib.sh"
trap stack_cleanup EXIT INT TERM

MSF=/home/panga/MASTER_SKILL_FORGE/scripts
if [ -f "$MSF/mem-check.mjs" ]; then node "$MSF/mem-check.mjs" || { echo "not enough memory for the stack now (mem-check)"; exit 2; }; fi
if [ -f "$MSF/disk-check.mjs" ]; then node "$MSF/disk-check.mjs" --montar >/dev/null || { echo "work disk check failed (disk-check.mjs --montar)"; exit 2; }; fi
stack_preflight
for port in "$WEB_PORT" 8794; do
  if (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then echo "port $port is already in use"; exit 2; fi
done
# web/node_modules: hard-link (no extra disk) from a sibling lane that has them; stop only if none exists
if [ ! -d "$ROOT/web/node_modules" ]; then
  for src in "$ROOT"/../pasaje-lane-*/web/node_modules; do
    [ -d "$src" ] && cp -al "$src" "$ROOT/web/node_modules" && echo "web/node_modules linked from $src" && break
  done
fi
[ -d "$ROOT/web/node_modules" ] || { echo "missing web/node_modules (no lane has them: run npm ci in web/)"; exit 2; }

if [ "$DEVNET" = 1 ]; then
  [ "$FRESH" = 1 ] && { echo "--fresh is not allowed with --devnet (the devnet Config is permanent)"; exit 2; }
  stack_keys
else
  if [ "$FRESH" = 1 ]; then rm -rf "$PSJ_DATA" "$LEDGER"; fi
  if [ -d "$LEDGER" ] && [ ! -f "$PSJ_DATA/local.json" ]; then echo "chain kept but $PSJ_DATA/local.json is missing: run with --fresh"; exit 2; fi
  stack_keys
  stack_validator keep
fi
stack_init
stack_services faucet

# ---- web: build once (or when the code / settings changed), then `next start` ----
WEB_ENV=(NEXT_PUBLIC_PASAJE_API=/psj/api NEXT_PUBLIC_PASAJE_NOTIFIER=/psj/notifier NEXT_PUBLIC_PASAJE_SOPORTE=/psj/soporte NEXT_PUBLIC_PASAJE_FAUCET=/psj/faucet)
STAMP="$(cd "$ROOT" && { git rev-parse HEAD; git diff HEAD -- web | sha1sum; git ls-files --others --exclude-standard web | sha1sum; echo "${WEB_ENV[*]}"; } | sha1sum | cut -c1-16)"
if [ "$BUILD" = 1 ] || [ ! -f "$ROOT/web/.next/BUILD_ID" ] || [ "$(cat "$ROOT/web/.next/pasaje-stamp" 2>/dev/null)" != "$STAMP" ]; then
  echo "[pasaje] building the web (next build, ~1-3 min)…"
  # devnet runs NO validator here: start it WITHOUT an outer flock and lock only this build, so a long-running devnet
  # demo never blocks gates.sh. Local mode stays wrapped in flock by the caller (the validator is heavy) -> no inner lock (L-075).
  BUILD_LOCK=(); [ "$DEVNET" = 1 ] && BUILD_LOCK=(flock -w 600 /tmp/hack-heavy.lock)
  (cd "$ROOT/web" && env "${WEB_ENV[@]}" NEXT_TELEMETRY_DISABLED=1 "${BUILD_LOCK[@]}" node_modules/.bin/next build > "$LOGS/web-build.log" 2>&1) \
    || { echo "next build failed (log: $LOGS/web-build.log)"; tail -30 "$LOGS/web-build.log"; exit 3; }
  echo "$STAMP" > "$ROOT/web/.next/pasaje-stamp"
fi
NEXT_TELEMETRY_DISABLED=1 start web "$LOGS/web.log" bash -c "cd '$ROOT/web' && exec node_modules/.bin/next start -p '$WEB_PORT' -H 0.0.0.0"
for i in $(seq 1 60); do curl -sf "http://127.0.0.1:$WEB_PORT/" >/dev/null && break; sleep 0.5; [ "$i" = 60 ] && { echo "web did not start"; tail -20 "$LOGS/web.log"; exit 3; }; done
curl -sf "http://127.0.0.1:$WEB_PORT/psj/api/health" >/dev/null || { echo "web proxy /psj/api does not reach the API"; exit 3; }

PUBLIC=""
if [ "$TUNNEL" = 1 ]; then
  if command -v cloudflared >/dev/null; then
    start tunnel "$LOGS/tunnel.log" cloudflared tunnel --no-autoupdate --url "http://127.0.0.1:$WEB_PORT"
    for i in $(seq 1 40); do
      PUBLIC="$(grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' "$LOGS/tunnel.log" | head -1 || true)"
      [ -n "$PUBLIC" ] && break; sleep 1
    done
    [ -n "$PUBLIC" ] || echo "[pasaje] the tunnel did not give a URL (log: $LOGS/tunnel.log); the PC URLs still work"
  else
    echo "[pasaje] --tunnel: cloudflared is not installed; skipping (the PC URLs still work)"
  fi
fi

L="http://localhost:$WEB_PORT"
cat <<TXT

  ================= PASAJE está corriendo ($([ "$DEVNET" = 1 ] && echo "Solana DEVNET" || echo "red local de Solana")) =================
  Pasajero ............ $L/
  Chofer (Unidad 14) .. $L/chofer/14
  Pagar a la unidad ... $L/pagar/14
  Demo lado a lado .... $L/demo
TXT
[ -n "$PUBLIC" ] && cat <<TXT
  Teléfono (https) .... $PUBLIC/          chofer: $PUBLIC/chofer/14
TXT
cat <<TXT

  SMS sin internet (operadora simulada): copia el texto que muestra la página y corre
    node scripts/sms-mock.mjs "PSJ unidad 14 <k> <firma>" <tu dirección pública>
  Logs: $LOGS        Ctrl+C detiene todo.
  ===============================================================================
TXT
wait
