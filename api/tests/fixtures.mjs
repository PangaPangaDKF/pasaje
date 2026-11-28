// Shared fakes: an in-memory chain with Config, RateFeed, one active unit, one inactive unit, a Solana pass and an EVM pass.
for (const k of ["COCO_DEPOSIT_ADDRESS", "COCO_NETWORK", "PROVIDER_WEBHOOK_SECRET", "BRIDGE_WEBHOOK_SECRET", "POLLAR_PUBLISHABLE_KEY", "POLLAR_CHECKOUT_URL", "RELAYER_URL", "RELAYER_PUBKEY", "PASAJE_PROGRAM_ID", "PASAJE_LIVE"]) delete process.env[k]; // tests never read live config
import { web3, encodeAccount, configPda, rateFeedPda, unitPda, unitNameHash, farePassPda, ownerToBytes32, KIND } from "../src/program-contract.mjs";
import { memoryReader } from "../src/chain.mjs";
import { evmAddressOf } from "../src/evm.mjs";

export const NOW = 1_800_000_000;
export const EVM_PRIV = Buffer.alloc(32, 7);
export const EVM_OWNER = evmAddressOf(EVM_PRIV);
export const SOL_OWNER = web3.Keypair.fromSeed(Buffer.alloc(32, 3));
export const DRIVER = web3.Keypair.fromSeed(Buffer.alloc(32, 4)).publicKey;
export const MINT = web3.Keypair.fromSeed(Buffer.alloc(32, 5)).publicKey;
export const RELAYER = web3.Keypair.fromSeed(Buffer.alloc(32, 6));
export const OPERATOR = web3.Keypair.fromSeed(Buffer.alloc(32, 8));
export const PPF = 5_500_000n; // 220 Bs / 40 Bs per USD

export const TREASURY = web3.Keypair.fromSeed(Buffer.alloc(32, 10)).publicKey;
export const DRIVER_TOKEN = web3.Keypair.fromSeed(Buffer.alloc(32, 11)).publicKey;
export const CLUSTER = "localnet";

export function chain({ solFares = 25n, evmFares = 3n, evmNonce = 7n, rateAge = 60 } = {}) {
  const a = new Map();
  a.set(configPda().toBase58(), encodeAccount("Config", {
    admin: OPERATOR.publicKey, mint: MINT, mint_decimals: 6, fare_bs_cents: 22000n, rate_authority: OPERATOR.publicKey, max_rate_age_s: 3600n,
    fee_bps: 100, treasury: TREASURY, rail_operators: [OPERATOR.publicKey], total_backing: 0n, total_fees: 0n, total_fares_sold: 0n,
    total_fares_paid: 0n, bump: 255, vault_bump: 254, unit_registrars: [], pending_admin: web3.PublicKey.default, cluster: CLUSTER,
  }));
  a.set(rateFeedPda().toBase58(), encodeAccount("RateFeed", { bs_per_usd_e4: 400000n, updated_at: BigInt(NOW - rateAge), source_hash: Buffer.alloc(32), bump: 253, jump_allowed: false }));
  const unit = (name, active) => a.set(unitPda(name).toBase58(), encodeAccount("Unit", { driver: DRIVER, driver_token: DRIVER_TOKEN, name_hash: unitNameHash(name), name, route: "Petare–Chacao", active, fares_collected: 12n, bump: 254 }));
  unit("Unidad 14", true);
  unit("Unidad 9", false);
  const pass = (owner, kind, fares, nonce) => a.set(farePassPda(owner, kind).toBase58(), encodeAccount("FarePass", {
    kind, owner: ownerToBytes32(owner, kind), fares_remaining: fares, backing: PPF * fares, price_per_fare: PPF, rides_total: 4n, nonce,
    sms_delegate: web3.PublicKey.default, sms_max_per_day: 0, sms_day_index: 0n, sms_used_today: 0, bump: 253,
    sms_recent_refs: [Buffer.alloc(16), Buffer.alloc(16), Buffer.alloc(16), Buffer.alloc(16)], sms_ref_cursor: 0,
  }));
  pass(SOL_OWNER.publicKey.toBase58(), KIND.SOLANA, solFares, 0n);
  pass(EVM_OWNER, KIND.EVM, evmFares, evmNonce);
  return memoryReader({ accounts: a, blockhash: web3.Keypair.fromSeed(Buffer.alloc(32, 9)).publicKey.toBase58(), nowS: () => NOW });
}

export function fakeRelayer({ enabled = true } = {}) {
  const sent = [];
  return {
    sent,
    status: () => (enabled ? { enabled: true, url: "fake" } : { enabled: false, reason: "disabled: missing RELAYER_URL" }),
    feePayer: async () => (enabled ? RELAYER.publicKey.toBase58() : null),
    relay: async (tx) => { sent.push(tx); return { signature: "fakesig", explorer: "https://explorer.solana.com/tx/fakesig?cluster=devnet" }; },
  };
}
