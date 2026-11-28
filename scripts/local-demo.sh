#!/usr/bin/env bash
# Pasaje LOCAL demo: solana-test-validator (program as UPGRADEABLE, upgrade authority = local admin) + init + relayer +
# api + notifier + sms-gateway (mock aggregator), then scripts/demo-flow.mjs runs the 6 demo steps FOR REAL.
# Usage (from the repo root):   flock /tmp/hack-heavy.lock scripts/local-demo.sh          # run + stop everything
#                               KEEP=1 flock /tmp/hack-heavy.lock scripts/local-demo.sh   # leave services up (Ctrl-C stops)
# Machine rules: ledger + keys + data live on the work disk (/mnt/wsl/trabajo), never /tmp or C:. Every process this
# script starts is killed BY PID on exit (trap). Keys: mode 600, never printed.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"  # physical path: services check import.meta.url == argv[1]
WORK="${PSJ_WORK:-/mnt/wsl/trabajo}"
export PSJ_KEYS="$WORK/psj-keys" PSJ_DATA="$WORK/psj-data"
LEDGER="$WORK/psj-ledger"
SO="$ROOT/anchor/target/deploy/pasaje.so"
PROGRAM_ID=27kAs8SqqeMek7KoZTas5WpDhFtLHCdD6VaXnNhxdTHn
export RPC_URL=http://127.0.0.1:8899 WS_URL=ws://127.0.0.1:8900 CLUSTER=localnet
LOGS="$PSJ_DATA/logs"
PIDS=()

cleanup() {
  local code=$?
  if [ "${#PIDS[@]}" -gt 0 ]; then
    for p in "${PIDS[@]}"; do kill "$p" 2>/dev/null || true; done
    sleep 1
    for p in "${PIDS[@]}"; do kill -9 "$p" 2>/dev/null || true; done
  fi
  echo "[local-demo] stopped ${#PIDS[@]} processes (by PID); exit $code"
}
trap cleanup EXIT INT TERM

mountpoint -q "$WORK" || { echo "work disk $WORK not mounted (node scripts/disk-check.mjs --montar)"; exit 2; }
[ -f "$SO" ] || { echo "missing $SO (build the program first)"; exit 2; }
mkdir -p "$PSJ_KEYS" && chmod 700 "$PSJ_KEYS"
rm -rf "$PSJ_DATA" "$LEDGER"; mkdir -p "$PSJ_DATA" "$LOGS"; chmod 700 "$PSJ_DATA"

# node_modules: scripts/ resolves through anchor's (hard links / symlink, nothing new on C:)
[ -e "$ROOT/scripts/node_modules" ] || ln -s ../anchor/node_modules "$ROOT/scripts/node_modules"
for svc in relayer; do [ -d "$ROOT/$svc/node_modules" ] || { echo "missing $svc/node_modules (cp -al from main)"; exit 2; }; done
[ -d "$ROOT/api/node_modules" ] || { echo "missing api/node_modules"; exit 2; }

# keys (generated once, mode 600, never printed)
cd "$ROOT/scripts"
node --input-type=module -e '
import { Keypair } from "@solana/web3.js"; import { existsSync, writeFileSync } from "node:fs";
for (const n of ["admin","relayer","driver","rider","operator"]) { const f = `${process.env.PSJ_KEYS}/${n}.json`;
  if (!existsSync(f)) writeFileSync(f, JSON.stringify(Array.from(Keypair.generate().secretKey)), { mode: 0o600, flag: "wx" }); }
' 2>&1 | sed 's/^/[keys] /'
cd "$ROOT/scripts"
node --input-type=module -e '
import { Keypair } from "@solana/web3.js"; import { readFileSync } from "node:fs";
const k = (n) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(`${process.env.PSJ_KEYS}/${n}.json`, "utf8")))).publicKey.toBase58();
console.log(k("admin"));' > "$PSJ_DATA/admin.pub"
ADMIN_PUB="$(cat "$PSJ_DATA/admin.pub")"
cd "$ROOT"

echo "[local-demo] validator: program $PROGRAM_ID upgradeable, authority = local admin; ledger $LEDGER"
solana-test-validator --reset --quiet --ledger "$LEDGER" --limit-ledger-size 10000 \
  --mint "$ADMIN_PUB" --upgradeable-program "$PROGRAM_ID" "$SO" "$PSJ_KEYS/admin.json" \
  --rpc-port 8899 > "$LOGS/validator.log" 2>&1 &
PIDS+=($!)
for i in $(seq 1 60); do
  if curl -s -X POST -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' "$RPC_URL" | grep -q '"ok"'; then break; fi
  sleep 1
  [ "$i" = 60 ] && { echo "validator did not start"; tail -20 "$LOGS/validator.log"; exit 3; }
done
echo "[local-demo] validator up"

node "$ROOT/scripts/local-init.mjs"

ADMIN_TOKEN="$(node -e 'console.log(require("crypto").randomBytes(24).toString("hex"))')"
ENROLL_TOKEN="$(node -e 'console.log(require("crypto").randomBytes(24).toString("hex"))')"
export PSJ_ENROLL_TOKEN="$ENROLL_TOKEN"

RELAYER_KEYPAIR="$PSJ_KEYS/relayer.json" NONCE_STORE="$PSJ_DATA/relayer-nonces.json" RELAYER_ADMIN_TOKEN="$ADMIN_TOKEN" PORT=8787 \
  node "$ROOT/relayer/server.mjs" > "$LOGS/relayer.log" 2>&1 & PIDS+=($!)
RELAYER_URL=http://127.0.0.1:8787 RELAYER_ADMIN_TOKEN="$ADMIN_TOKEN" API_CACHE_MS=0 PASAJE_DATA_DIR="$PSJ_DATA/api" \
  PASAJE_OPERATOR_KEYPAIR="$PSJ_KEYS/operator.json" PORT=8790 node "$ROOT/api/server.mjs" > "$LOGS/api.log" 2>&1 & PIDS+=($!)
PASAJE_DATA_DIR="$PSJ_DATA/notifier" PORT=8791 node "$ROOT/notifier/server.mjs" > "$LOGS/notifier.log" 2>&1 & PIDS+=($!)
PASAJE_SMS_DATA="$PSJ_DATA/sms" PASAJE_SMS_CONFIG="$PSJ_DATA/sms-cfg" PASAJE_API_URL=http://127.0.0.1:8790 AGG_MOCK=1 \
  PASAJE_SMS_ENROLL_TOKEN="$ENROLL_TOKEN" PORT=8792 node "$ROOT/sms-gateway/server.mjs" > "$LOGS/sms.log" 2>&1 & PIDS+=($!)

for url in http://127.0.0.1:8787/health http://127.0.0.1:8790/health http://127.0.0.1:8791/health http://127.0.0.1:8792/health; do
  for i in $(seq 1 30); do curl -sf "$url" >/dev/null && break; sleep 0.5; [ "$i" = 30 ] && { echo "service $url did not start"; tail -n 20 "$LOGS"/*.log; exit 3; }; done
done
echo "[local-demo] relayer :8787  api :8790  notifier :8791  sms :8792  (logs $LOGS)"

set +e
node "$ROOT/scripts/demo-flow.mjs"
FLOW=$?
set -e
if [ "${KEEP:-0}" = 1 ]; then echo "[local-demo] KEEP=1: services stay up; Ctrl-C stops them"; wait; fi
exit $FLOW
