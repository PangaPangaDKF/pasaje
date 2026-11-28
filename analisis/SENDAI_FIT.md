# SendAI (github.com/sendaifun) — FIT for Pasaje (2026-11-27, READMEs read without cloning)

| Repo | License | What it is (TRACED, README) | Use in Pasaje |
|---|---|---|---|
| **solana-mpp** | ISC | SPL-token payments for the Machine Payments Protocol (HTTP 402), verification via Solana Pay reference keys, npm `solana-mpp` | ⭐ the agent/partner layer: sell `SALDO`/route-data API calls per request to partners and let the pool agent pay per request; same reference-key detection we use for fares |
| **create-solana-agent** | MIT | `npx create-solana-agent` → chat UI (Claude/GPT/DeepSeek) wired to Solana Agent Kit, sessions, markdown | ⭐ UI/flow patterns for the support & guide agent chat widget in the page (do not adopt its custody model) |
| **solana-new ("superstack")** | MIT | 25 "journey" skills for Claude Code (idea → scaffold → build → deploy → funding); installer is `curl … setup.sh | bash` | harvest READ-ONLY the pitch/launch/funding journey skills for the hackathon pitch; never run the curl\|bash installer (clone + review instead) |
| **solana-agent-kit** / **solana-mcp** | Apache-2.0 | agent actions for 30+ protocols / MCP server over it | a small, allowlisted subset (read balance, explain a tx) for the support agent; never give the agent spending keys |
| **solana-app-kit** | Apache-2.0 | React Native scaffold with Privy/Turnkey/Dynamic + MWA | not for the Mobile track (requires the official solana-mobile template); embedded-wallet ideas only |
| **skills** (already cloned: /mnt/wsl/trabajo/cosecha/skills) | Apache-2.0 | 50 protocol skills | imported vulnhunter + zz-code-recon; candidates later: squads, light-protocol, surfpool, solana-kit, phantom-connect, wallet-analysis |
| x-research-x402 | none stated | x402 research skill | idea only |

Next step: when there is disk again, clone solana-mpp + create-solana-agent + solana-new into /mnt/wsl/trabajo/cosecha,
scan (secret-census, invisible unicode, license), and extract (1) the 402/MPP server+client pattern into the Pasaje
agent layer, (2) chat widget patterns into the support agent, (3) pitch/funding journey prompts into pitch/.
