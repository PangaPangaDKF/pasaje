#!/usr/bin/env bash
# Point the Vercel page (project "pasaje", folder web/) at the CURRENT tunnel of the running stack and redeploy to
# production. Run after `scripts/demo-up.sh --devnet --tunnel` (the quick-tunnel URL changes on every start).
#   scripts/vercel-sync.sh            # reads the URL from the devnet stack log
#   scripts/vercel-sync.sh https://x.trycloudflare.com
# Public values only (paths + tunnel URL + Supabase publishable key); never secrets.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
LOG="${PSJ_UP_LOG:-/mnt/wsl/trabajo/psj-devnet-data/up.log}"
T="${1:-$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$LOG" 2>/dev/null | tail -1 || true)}"
[[ "$T" =~ ^https://[a-z0-9-]+\.trycloudflare\.com$ ]] || { echo "no tunnel URL (start: scripts/demo-up.sh --devnet --tunnel)"; exit 2; }
curl -sf --max-time 30 "$T/psj/api/health" >/dev/null || { echo "the tunnel does not reach the API: $T"; exit 2; }
cd "$ROOT/web"
set_env() { vercel env add "$1" --environment production --value "$2" --force --no-sensitive </dev/null >/dev/null; echo "  env $1"; }
for s in api notifier soporte faucet; do set_env "PASAJE_$(echo "$s" | tr a-z A-Z)_ORIGIN" "$T/psj/$s"; done
# the driver live stream (SSE) goes STRAIGHT to the tunnel: Vercel rewrites to an external origin do not stream (PROVEN
# 2026-11-28: the driver page stayed "Conectando…" behind Vercel). The notifier answers CORS * for its stream.
set_env NEXT_PUBLIC_PASAJE_NOTIFIER "$T/psj/notifier"
echo "[vercel-sync] backend = $T; deploying to production…"
URL="$(vercel deploy --prod --yes 2>/dev/null | node -e 'let b="";process.stdin.on("data",d=>b+=d).on("end",()=>{const d=JSON.parse(b).deployment;console.log(d.productionUrl||d.url)})')"
echo "[vercel-sync] live: $URL"
for i in 1 2 3 4 5 6 7 8; do curl -sf --max-time 30 "$URL/psj/api/health" >/dev/null && break; sleep 10; done   # a new quick tunnel takes a moment to resolve
curl -sf --max-time 60 "$URL/psj/api/health" >/dev/null && echo "[vercel-sync] OK: the Vercel page reaches the PC services" || { echo "[vercel-sync] WARNING: the page is up but /psj/api does not answer"; exit 3; }
