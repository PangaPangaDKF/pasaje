#!/usr/bin/env bash
# Pasaje LOCAL demo (automated proof): solana-test-validator (program as UPGRADEABLE, upgrade authority = local admin)
# + init + relayer + api + notifier + sms-gateway (mock aggregator) + soporte, then scripts/demo-flow.mjs runs the demo
# steps FOR REAL (fresh chain every run) and prints PASS/FAIL. For the product the owner uses, see scripts/demo-up.sh.
# Step 8 (x402): Pasaje's agent pays the mock SMS provider's per-message commission in local USDC over HTTP 402.
# Usage (from the repo root):   flock /tmp/hack-heavy.lock scripts/local-demo.sh          # run + stop everything
#                               KEEP=1 flock /tmp/hack-heavy.lock scripts/local-demo.sh   # leave services up (Ctrl-C stops)
set -euo pipefail
source "$(dirname "$0")/work-dir.sh"
WORK="$PSJ_WORK"
export PSJ_DATA="$WORK/psj-data"
LEDGER="$WORK/psj-ledger"
source "$(dirname "$0")/stack-lib.sh"
trap stack_cleanup EXIT INT TERM

stack_preflight
rm -rf "$PSJ_DATA" "$LEDGER"
stack_keys
stack_validator reset
stack_init
# x402 (demo step 8): the mock aggregator bills each SMS commission over HTTP 402 and is paid in USDC of the LOCAL mint
# into its own token account = ATA(aggregator key, mint). Key file mode 600 (never printed); only public addresses here.
# demo-flow.mjs creates that account and funds Pasaje's agent; the sms-gateway inherits these exports.
AGG_X402="$(cd "$ROOT/scripts" && node --input-type=module -e '
import { Keypair, PublicKey } from "@solana/web3.js"; import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const f = `${process.env.PSJ_KEYS}/aggregator.json`;
if (!existsSync(f)) writeFileSync(f, JSON.stringify(Array.from(Keypair.generate().secretKey)), { mode: 0o600, flag: "wx" });
const owner = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(f, "utf8")))).publicKey;
const mint = new PublicKey(JSON.parse(readFileSync(`${process.env.PSJ_DATA}/local.json`, "utf8")).mint);
console.log(`${mint.toBase58()} ${getAssociatedTokenAddressSync(mint, owner).toBase58()}`);')"
read -r AGG_USDC_MINT AGG_USDC_ATA <<< "$AGG_X402"
export AGG_USDC_MINT AGG_USDC_ATA AGG_X402_NETWORK=solana-localnet AGG_BS_PER_USDC="${AGG_BS_PER_USDC:-1000}"
echo "[local-demo] x402: aggregator USDC account $AGG_USDC_ATA (rate $AGG_BS_PER_USDC Bs/USDC)"
stack_services

set +e
node "$ROOT/scripts/demo-flow.mjs"
FLOW=$?
set -e
if [ "${KEEP:-0}" = 1 ]; then echo "[local-demo] KEEP=1: services stay up; Ctrl-C stops them"; wait; fi
exit $FLOW
