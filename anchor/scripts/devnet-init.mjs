// One-time devnet init for `pasaje` (NOT RUN YET: the program is not deployed — see ../DEPLOY.md).
// Usage: node scripts/devnet-init.mjs <bs_per_usd e.g. 250.0000>
// Wallet: ~/.config/solana/id.json (admin + rate authority + gas pool funder; MUST be the program upgrade authority). Mint: devnet USDC.
import { readFileSync } from "node:fs";
import os from "node:os";
import { Connection, Keypair, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import { getOrCreateAssociatedTokenAccount } from "@solana/spl-token";
import anchor from "@coral-xyz/anchor";
import * as C from "../client/index.mjs";

const rate = process.argv[2];
if (!rate || !/^\d+(\.\d{1,4})?$/.test(rate)) throw new Error("usage: node scripts/devnet-init.mjs <bs_per_usd, max 4 decimals>");
const [int, dec = ""] = rate.split(".");
const rateE4 = BigInt(int) * 10_000n + BigInt((dec + "0000").slice(0, 4));

const conn = new Connection("https://api.devnet.solana.com", "confirmed");
const admin = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(`${os.homedir()}/.config/solana/id.json`, "utf8"))));
const wallet = new anchor.Wallet(admin);
const program = C.makeProgram(conn, wallet);
const b = C.builders(program);
const send = async (label, ixs) => {
  const sig = await sendAndConfirmTransaction(conn, new Transaction().add(...ixs), [admin]);
  console.log(`${label}: https://explorer.solana.com/tx/${sig}?cluster=devnet`);
};

const treasury = (await getOrCreateAssociatedTokenAccount(conn, admin, C.DEVNET_USDC, admin.publicKey)).address;
if (!(await conn.getAccountInfo(C.CONFIG))) {
  await send("init_config", [await b.initConfig(admin.publicKey, C.DEVNET_USDC, treasury, {
    fareBsCents: 22_000, feeBps: 100, rateAuthority: admin.publicKey, maxRateAgeS: 26 * 3600, cluster: "devnet",
  })]);
}
await send("set_rate", [await b.setRate(admin.publicKey, rateE4)]);
if (!(await conn.getAccountInfo(C.GAS_POOL))) {
  await send("init_gas_pool", [await b.initGasPool(admin.publicKey, 50_000_000)]);
}
console.log(JSON.stringify({ program: C.PROGRAM_ID.toBase58(), config: C.CONFIG.toBase58(), rate: C.RATE.toBase58(),
  vault: C.VAULT.toBase58(), gasPool: C.GAS_POOL.toBase58(), treasury: treasury.toBase58(), mint: C.DEVNET_USDC.toBase58() }, null, 2));
