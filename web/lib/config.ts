export const API_BASE = (process.env.NEXT_PUBLIC_PASAJE_API || "http://localhost:8790").replace(/\/+$/, "");
/** Support & guide bot (soporte/). The chat bubble only talks to it when the rider asks something; down = no bubble answers, page unaffected. */
export const SOPORTE_BASE = (process.env.NEXT_PUBLIC_PASAJE_SOPORTE || "http://localhost:8793").replace(/\/+$/, "");
export const NOTIFIER_BASE = (process.env.NEXT_PUBLIC_PASAJE_NOTIFIER || "http://localhost:8791").replace(/\/+$/, "");
/** LOCAL CHAIN ONLY: demo faucet for test USDC (scripts/local-faucet.mjs). Unset = no faucet button (devnet/production). */
export const FAUCET_BASE = (process.env.NEXT_PUBLIC_PASAJE_FAUCET || "").replace(/\/+$/, "");
