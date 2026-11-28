# AGENTS.md — read this before touching Pasaje (any agent, any brain)

## Load first (in this order)
1. `PROMPT_MAESTRO.md` — product, priority, UI spec, decisions (the law of this repo).
2. Skills: `~/.agents/skills/pasaje-brain/SKILL.md` (rules R1-R12) · `~/.agents/skills/solana-casa/SKILL.md` (house
   Solana facts + security checklist) · `~/.agents/skills/solana-dev/` (official v2.8.0: payments, kora, keychain,
   concepts, testing) · `~/.agents/skills/solana-mobile*` (native app) · Coco plugin skills (sdk, payments, ui-kit).
3. `INTEGRACION.md`, `OFFLINE_FIRMA_PARCIAL.md`, `OFFLINE_SECURITY.md`, `analisis/*.md` (research, FIT reports).

## Map
anchor/ (program `pasaje`, LiteSVM tests) · api/ · relayer/ (fee payer) · notifier/ (driver SSE) · sms-gateway/
(PSJ/SALDO + mock aggregator) · soporte/ (support bot + widget) · web/ (rider/driver page, Coco) · mobile/ (native
Android, official template + MWA) · supabase/ (CLI config + migrations) · scripts/ (local-demo.sh, demo-flow.mjs).

## Rules (hard)
- Devnet/local only; never mainnet, never real money; never print or commit keys.
- Heavy work under the D: work disk; before heavy steps: `node /home/panga/MASTER_SKILL_FORGE/scripts/mem-check.mjs`
  and `node /home/panga/MASTER_SKILL_FORGE/scripts/disk-check.mjs --montar`, then `flock /tmp/hack-heavy.lock <cmd>`.
- Tests first for every fix; money paths get a cross-vendor review (`/home/panga/hackathon-solana/revisiones/review-inline.sh`).
- Census before every commit: `node /home/panga/MASTER_SKILL_FORGE/scripts/secret-census.mjs <dir> --block-unignored` (L-074).
- Commit only after green gates, chained with `&&` (L-037); explicit paths; never `git add -A`, stash, reset --hard.
- After merging a program change, rebuild binary + IDL before trusting tests (L-071).

## Verify
```bash
bash /home/panga/hackathon-solana/gates.sh          # all projects, exit 0 only
flock /tmp/hack-heavy.lock bash scripts/local-demo.sh   # end-to-end, must print ALL PASS
```
