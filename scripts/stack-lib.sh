# Pasaje local stack — shared by scripts/local-demo.sh (run the demo steps, then stop) and scripts/demo-up.sh (the
# product for the owner: stays up). Source it; do not run it. Every process is started here and killed BY PID (trap).
# Machine rules: ledger, keys and data live on the work disk (/mnt/wsl/trabajo); keys mode 600, never printed.
# The caller sets PSJ_DATA and LEDGER before sourcing (demo-up keeps its own dirs so local-demo never wipes them).

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"  # physical path: services check import.meta.url == argv[1]
source "$(dirname "${BASH_SOURCE[0]}")/work-dir.sh"
WORK="$PSJ_WORK"
export PSJ_KEYS="${PSJ_KEYS:-$WORK/psj-keys}"
export PSJ_DATA="${PSJ_DATA:-$WORK/psj-data}"
LEDGER="${LEDGER:-$WORK/psj-ledger}"
SO="$ROOT/anchor/target/deploy/pasaje.so"
PROGRAM_ID=27kAs8SqqeMek7KoZTas5WpDhFtLHCdD6VaXnNhxdTHn
# PSJ_CLUSTER=devnet (demo-up.sh --devnet): same stack against Solana DEVNET (never mainnet); admin = ~/.config/solana/id.json
if [ "${PSJ_CLUSTER:-localnet}" = devnet ]; then
  export RPC_URL="${DEVNET_RPC_URL:-https://api.devnet.solana.com}" WS_URL="${DEVNET_WS_URL:-wss://api.devnet.solana.com}" CLUSTER=devnet
  case "$RPC_URL" in *mainnet*) echo "refusing a mainnet RPC"; exit 2 ;; esac
else
  export RPC_URL=http://127.0.0.1:8899 WS_URL=ws://127.0.0.1:8900 CLUSTER=localnet
fi
LOGS="$PSJ_DATA/logs"
PIDS=()
NAMES=()

stack_cleanup() {
  local code=$?
  if [ "${#PIDS[@]}" -gt 0 ]; then
    for p in "${PIDS[@]}"; do kill "$p" 2>/dev/null || true; done
    sleep 1
    for p in "${PIDS[@]}"; do kill -9 "$p" 2>/dev/null || true; done
  fi
  [ "${#PIDS[@]}" -gt 0 ] && echo "[pasaje] stopped ${#PIDS[@]} processes (by PID); exit $code"
  PIDS=()
}

# start <name> <logfile> <cmd...>  (env assignments go before the call: VAR=x start ...)
start() {
  local name="$1" log="$2"; shift 2
  "$@" > "$log" 2>&1 &
  PIDS+=($!); NAMES+=("$name")
}

stack_preflight() {
  if [ "$WORK" = /mnt/wsl/trabajo ]; then mountpoint -q "$WORK" || { echo "work disk $WORK not mounted (node $MSF/disk-check.mjs --montar)"; exit 2; }; fi
  [ -f "$SO" ] || { echo "missing $SO (build the program first)"; exit 2; }
  for svc in relayer api anchor; do [ -d "$ROOT/$svc/node_modules" ] || { echo "missing $svc/node_modules (cp -al from main)"; exit 2; }; done
  # scripts/ resolves @solana/* through anchor's node_modules (a symlink, nothing new on C:)
  [ -e "$ROOT/scripts/node_modules" ] || ln -s ../anchor/node_modules "$ROOT/scripts/node_modules"
  for port in 8899 8787 8790 8791 8792 8793; do
    if (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then echo "port $port is already in use: stop the other Pasaje stack first"; exit 2; fi
  done
}

stack_keys() {
  mkdir -p "$PSJ_KEYS" && chmod 700 "$PSJ_KEYS"
  mkdir -p "$PSJ_DATA" "$LOGS" && chmod 700 "$PSJ_DATA"
  # devnet: the admin MUST be the program upgrade authority = the owner devnet wallet (link, never copied or printed)
  if [ "$CLUSTER" = devnet ] && [ ! -e "$PSJ_KEYS/admin.json" ]; then ln -s "$HOME/.config/solana/id.json" "$PSJ_KEYS/admin.json"; fi
  (cd "$ROOT/scripts" && node --input-type=module -e '
import { Keypair } from "@solana/web3.js"; import { existsSync, writeFileSync } from "node:fs";
for (const n of ["admin","relayer","driver","rider","operator"]) { const f = `${process.env.PSJ_KEYS}/${n}.json`;
  if (!existsSync(f)) writeFileSync(f, JSON.stringify(Array.from(Keypair.generate().secretKey)), { mode: 0o600, flag: "wx" }); }
' 2>&1 | sed 's/^/[keys] /')
  ADMIN_PUB="$(cd "$ROOT/scripts" && node --input-type=module -e '
import { Keypair } from "@solana/web3.js"; import { readFileSync } from "node:fs";
console.log(Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(`${process.env.PSJ_KEYS}/admin.json`, "utf8")))).publicKey.toBase58());')"
  # per-run secrets shared only with the services that need them (files mode 600; never printed)
  ADMIN_TOKEN="$(node -e 'console.log(require("crypto").randomBytes(24).toString("hex"))')"
  ENROLL_TOKEN="$(node -e 'console.log(require("crypto").randomBytes(24).toString("hex"))')"
  export PSJ_ENROLL_TOKEN="$ENROLL_TOKEN"
  (umask 077; printf '%s' "$ENROLL_TOKEN" > "$PSJ_DATA/enroll.token")
}

# stack_validator reset|keep
stack_validator() {
  local mode="$1" reset=()
  if [ "$mode" = reset ] || [ ! -d "$LEDGER" ]; then reset=(--reset); rm -rf "$LEDGER"; fi
  echo "[pasaje] validator: program $PROGRAM_ID upgradeable (authority = local admin); ledger $LEDGER ${reset[*]:-(kept)}"
  start validator "$LOGS/validator.log" solana-test-validator "${reset[@]}" --quiet --ledger "$LEDGER" --limit-ledger-size 10000 \
    --mint "$ADMIN_PUB" --upgradeable-program "$PROGRAM_ID" "$SO" "$PSJ_KEYS/admin.json" --rpc-port 8899
  for i in $(seq 1 90); do
    if curl -s -X POST -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' "$RPC_URL" | grep -q '"ok"'; then break; fi
    sleep 1
    [ "$i" = 90 ] && { echo "validator did not start (log: $LOGS/validator.log)"; tail -20 "$LOGS/validator.log"; [ "$mode" = keep ] && echo "try: scripts/demo-up.sh --fresh"; exit 3; }
  done
  echo "[pasaje] validator up"
}

stack_init() { node "$ROOT/scripts/local-init.mjs"; }

# Pollar PUBLISHABLE testnet key only (never the secret or the PAT): from ~/.config/pollar/env, empty when absent
pollar_pub() { local f="$HOME/.config/pollar/env"; [ -f "$f" ] && sed -n "s/^POLLAR_PUBLISHABLE_KEY=\(pub_testnet_[A-Za-z0-9]*\)$/\1/p" "$f" | head -1; }

# stack_services [faucet]
stack_services() {
  mkdir -p "$PSJ_DATA/soporte"
  RELAYER_KEYPAIR="$PSJ_KEYS/relayer.json" NONCE_STORE="$PSJ_DATA/relayer-nonces.json" RELAYER_ADMIN_TOKEN="$ADMIN_TOKEN" PORT=8787 \
    start relayer "$LOGS/relayer.log" node "$ROOT/relayer/server.mjs"
  RELAYER_URL=http://127.0.0.1:8787 RELAYER_ADMIN_TOKEN="$ADMIN_TOKEN" API_CACHE_MS="$([ "$CLUSTER" = devnet ] && echo 3000 || echo 0)" PASAJE_DATA_DIR="$PSJ_DATA/api" \
    PASAJE_OPERATOR_KEYPAIR="$PSJ_KEYS/operator.json" PASAJE_SMS_NUMBER="${PASAJE_SMS_NUMBER:-2525}" PASAJE_SMS_COST_BS="${PASAJE_SMS_COST_BS:-25,00}" PORT=8790 \
    PASAJE_LIVE="$([ "$CLUSTER" = devnet ] && echo 1 || echo "${PASAJE_LIVE:-}")" \
    COCO_DEMO_CREDIT="$([ "$CLUSTER" = devnet ] && echo 1 || echo "")" \
    POLLAR_PUBLISHABLE_KEY="$(pollar_pub)" POLLAR_CHECKOUT_URL="${POLLAR_CHECKOUT_URL:-https://pasaje-sigma.vercel.app/?comprar=1}" \
    start api "$LOGS/api.log" node "$ROOT/api/server.mjs"
  # Supabase payments sink only on devnet and only when the owner's server key file exists (we pass the PATH; the
  # notifier reads the value). No file = local JSONL as before.
  local sb_key="${SUPABASE_KEY_FILE:-$HOME/.config/pasaje/supabase-server.key}" sb_env=()
  if [ "$CLUSTER" = devnet ] && [ -s "$sb_key" ]; then
    sb_env=(SUPABASE_URL="${SUPABASE_URL:-https://bmsbtwatvtdwnsbedpwo.supabase.co}" SUPABASE_KEY_FILE="$sb_key")
  fi
  PASAJE_DATA_DIR="$PSJ_DATA/notifier" PORT=8791 start notifier "$LOGS/notifier.log" env "${sb_env[@]}" node "$ROOT/notifier/server.mjs"
  PASAJE_SMS_DATA="$PSJ_DATA/sms" PASAJE_SMS_CONFIG="$PSJ_DATA/sms-cfg" PASAJE_API_URL=http://127.0.0.1:8790 AGG_MOCK=1 \
    PASAJE_SMS_ENROLL_TOKEN="$ENROLL_TOKEN" PORT=8792 start sms "$LOGS/sms.log" node "$ROOT/sms-gateway/server.mjs"
  # support bot: "¿cuántos pasajes me quedan?" -> GET {PASAJE_API}/pass/:owner; hand-offs to a local JSONL
  PASAJE_API=http://127.0.0.1:8790 PASAJE_FAUCET=http://127.0.0.1:8794 SOPORTE_HANDOFF_FILE="$PSJ_DATA/soporte/handoffs.jsonl" PORT=8793 \
    start soporte "$LOGS/soporte.log" node "$ROOT/soporte/server.mjs"
  local urls=(http://127.0.0.1:8787/health http://127.0.0.1:8790/health http://127.0.0.1:8791/health http://127.0.0.1:8792/health http://127.0.0.1:8793/health)
  if [ "${1:-}" = faucet ]; then
    PORT=8794 start faucet "$LOGS/faucet.log" node "$ROOT/scripts/local-faucet.mjs"
    urls+=(http://127.0.0.1:8794/health)
  fi
  for url in "${urls[@]}"; do
    for i in $(seq 1 40); do curl -sf "$url" >/dev/null && break; sleep 0.5; [ "$i" = 40 ] && { echo "service $url did not start"; tail -n 20 "$LOGS"/*.log; exit 3; }; done
  done
  echo "[pasaje] relayer :8787  api :8790  notifier :8791  sms :8792  soporte :8793${1:+  faucet :8794}  (logs $LOGS)"
}
