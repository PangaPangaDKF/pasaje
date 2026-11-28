# Browser tests against the PUBLIC page (devnet)

Run from a folder with `playwright-core@1.58` installed (`/mnt/wsl/trabajo/hackathon-solana/tools`), Chromium headless shell 1208:

- `node ui-judge.mjs [url]` — the judge path: /jueces → test wallet → kit → buy plan → pay Unidad 14 → the driver page
  (open in a 2nd tab) must show a NEW "Pasaje recibido" card. PROVEN 2026-11-28: 50 s total, driver card +0.5 s.
- `node ui-pollar.mjs [url]` — "Entrar con correo o Google" opens the Pollar login (email + Google).

Each run claims one test kit for a new device wallet (5 test USDC + 0.01 SOL from the admin devnet wallet).
