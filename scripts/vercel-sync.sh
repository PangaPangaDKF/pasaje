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
# The PC's resolver (WSL -> Windows) can cache "name not found" for a brand-new tunnel for minutes, while the rest of
# the internet (Vercel) already resolves it (PROVEN 2026-11-28). So: retry, then resolve through Cloudflare DNS-over-HTTPS
# and reach the tunnel by that IP (same TLS name), instead of giving up and leaving the page on a dead tunnel.
tunnel_ok() {
  curl -sf --max-time 20 "$T/psj/api/health" >/dev/null && return 0
  local h="${T#https://}" ip
  ip="$(curl -s --max-time 10 -H 'accept: application/dns-json' "https://1.1.1.1/dns-query?name=$h&type=A" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const a=(JSON.parse(s).Answer||[]).find(x=>x.type===1);console.log(a?a.data:"")}catch{console.log("")}})')"
  [ -n "$ip" ] && curl -sf --max-time 20 --resolve "$h:443:$ip" "$T/psj/api/health" >/dev/null
}
ok=0; for i in 1 2 3 4 5 6; do tunnel_ok && { ok=1; break; }; sleep 10; done
[ "$ok" = 1 ] || { echo "the tunnel does not reach the API: $T"; exit 2; }
cd "$ROOT/web"
set_env() { vercel env add "$1" --environment production --value "$2" --force --no-sensitive </dev/null >/dev/null; echo "  env $1"; }
for s in api notifier soporte faucet; do set_env "PASAJE_$(echo "$s" | tr a-z A-Z)_ORIGIN" "$T/psj/$s"; done
# the driver live stream (SSE) goes STRAIGHT to the tunnel: Vercel rewrites to an external origin do not stream (PROVEN
# 2026-11-28: the driver page stayed "Conectando…" behind Vercel). The notifier answers CORS * for its stream.
set_env NEXT_PUBLIC_PASAJE_NOTIFIER "$T/psj/notifier"
echo "[vercel-sync] backend = $T; deploying to production…"
URL="$(vercel deploy --prod --yes 2>/dev/null | node -e 'let b="";process.stdin.on("data",d=>b+=d).on("end",()=>{let u="";try{const d=JSON.parse(b).deployment;u=d.productionUrl||d.url}catch{const m=b.match(/https:\/\/[^\s"]+\.vercel\.app/g);u=m?m[m.length-1]:""}console.log(u)})')"  # the CLI prints JSON in some shells and a bare URL in others (tmux): accept both
echo "[vercel-sync] live: $URL"
for i in 1 2 3 4 5 6 7 8; do curl -sf --max-time 30 "$URL/psj/api/health" >/dev/null && break; sleep 10; done   # a new quick tunnel takes a moment to resolve
curl -sf --max-time 60 "$URL/psj/api/health" >/dev/null && echo "[vercel-sync] OK: the Vercel page reaches the PC services" || { echo "[vercel-sync] WARNING: the page is up but /psj/api does not answer"; exit 3; }
