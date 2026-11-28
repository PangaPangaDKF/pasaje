# awesome-solana-ai — harvest FIT for Pasaje (2026-11-27)

Repo: https://github.com/solana-foundation/awesome-solana-ai (clone /mnt/wsl/trabajo/cosecha/awesome-solana-ai,
236 KB, 110 links, census 0, no invisible chars, NO license file → we take ideas/links, not code).
Most entries are trading/DeFi (pump.fun, Jupiter, Drift, Meteora, perps): NOT for Pasaje.

## ADOPT now (MVP / hackathon)
| Entry | Why for Pasaje |
|---|---|
| helius-skill (helius-labs/core-ai) | Sender (reliable tx landing) + real-time streams/webhooks → driver notification backup to onLogs/SSE |
| helius-phantom-skill / phantom-connect (Phantom Connect SDK, social login Google/Apple) | riders without a wallet extension: login + embedded Solana wallet in the web page |
| solana-mobile-dev-skill (official) + seeker-skills | native app later: MWA, one-tap approval, haptics, USDC UX conventions |
| vulnhunter-skill + code-recon-skill (sendaifun/skills), Sealevel Guard, Trident Arena | second security review of the pasaje program besides Gemini (PDA integrity, access control, accounts) |
| Solana Developer MCP (mcp.solana.com) | docs/answers inside Claude while coding (needs the owner to add it: Claude config) |

## NEXT (after the MVP works)
| Entry | Why |
|---|---|
| light-protocol-skill (ZK compression, rent-free accounts) | FarePass / rail receipts / offline nonce slots without rent at scale |
| squads-skill (multisig) | admin + rate authority as a Squads multisig (fixes "single admin key" risk) |
| switchboard-skill (on-demand feeds) | decentralise the USDC/Bs rate instead of one oracle key (Firecrawl data → feed) |
| orquestra (Anchor/Codama IDL → hosted REST API + MCP server) | auto-generate a public Pasaje API/MCP for agents and partners |
| x402: Quicknode RPC via x402, x402-proxy (cascade-protocol), OpenDexter | the pool agent pays RPC/data per request with USDC (x402 layer) |
| IntentProof (transaction policy firewall before signing) | pattern for the support agent / relayer: evaluate proposed transfers, tamper-evident log |
| Deside MCP (wallet-to-wallet messaging, Ed25519) | rider ↔ driver messages addressed by pubkey |
| Solana Agent Kit / SAID / SATI (agent identity & reputation) | identity/reputation for drivers and agents; "coros de lucha" eligibility ideas |

## IDEAS only
gmem (typed project memory MCP: programs, PDAs, decisions) — we already have FAILURES_MEMORY + memory JSON; compare later.
Pyth Pro MCP — no VES feed expected; keep Firecrawl/BCV.

## Not for Pasaje
Trading/DeFi/launchpad skills (clawpump, pumpfun, drift, jupiter, kamino, meteora, orca, raydium, sanctum, ranger,
trade-router, DFlow, pnp-markets, trends, arbitrage), games (solana-game-skill, magicblock) unless DOGEON.
