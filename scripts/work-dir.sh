# Sourced by demo-up.sh, local-demo.sh and stack-lib.sh: picks WORK (see below). Do not run it.
# Work dir: on the owner's PC (its disk-check exists) keys/data/ledger live on the mounted work disk, as before;
# anywhere else (a judge's clone) they go to .pasaje-work/ inside the repo (gitignored), with no mount check.
MSF="${PSJ_MSF:-/home/panga/MASTER_SKILL_FORGE/scripts}"
if [ -z "${PSJ_WORK:-}" ]; then
  if [ -f "$MSF/disk-check.mjs" ]; then PSJ_WORK=/mnt/wsl/trabajo; else PSJ_WORK="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/.pasaje-work"; mkdir -p "$PSJ_WORK"; fi
fi
export PSJ_WORK
