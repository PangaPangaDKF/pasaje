#!/usr/bin/env bash
# Pasaje LOCAL demo (automated proof): solana-test-validator (program as UPGRADEABLE, upgrade authority = local admin)
# + init + relayer + api + notifier + sms-gateway (mock aggregator) + soporte, then scripts/demo-flow.mjs runs the demo
# steps FOR REAL (fresh chain every run) and prints PASS/FAIL. For the product the owner uses, see scripts/demo-up.sh.
# Usage (from the repo root):   flock /tmp/hack-heavy.lock scripts/local-demo.sh          # run + stop everything
#                               KEEP=1 flock /tmp/hack-heavy.lock scripts/local-demo.sh   # leave services up (Ctrl-C stops)
set -euo pipefail
WORK="${PSJ_WORK:-/mnt/wsl/trabajo}"
export PSJ_DATA="$WORK/psj-data"
LEDGER="$WORK/psj-ledger"
source "$(dirname "$0")/stack-lib.sh"
trap stack_cleanup EXIT INT TERM

stack_preflight
rm -rf "$PSJ_DATA" "$LEDGER"
stack_keys
stack_validator reset
stack_init
stack_services

set +e
node "$ROOT/scripts/demo-flow.mjs"
FLOW=$?
set -e
if [ "${KEEP:-0}" = 1 ]; then echo "[local-demo] KEEP=1: services stay up; Ctrl-C stops them"; wait; fi
exit $FLOW
