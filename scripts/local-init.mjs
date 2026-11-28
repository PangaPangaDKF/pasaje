#!/usr/bin/env node
// Local validator init for the Pasaje demo (localnet only). Run by scripts/local-demo.sh after the validator is up.
// Keys (mode 600, never printed): $PSJ_KEYS/{admin,relayer,driver,rider,operator}.json — admin = program upgrade authority.
// Writes $PSJ_DATA/local.json with PUBLIC addresses only. Exits 0 without changes if Config already exists (demo-up
// keeps the chain between runs) unless PSJ_FORCE_INIT=1.
// Pricing (PROMPT_MAESTRO "PRICING DECISION"): reference rate 1.000,00 Bs/USDC; launch plan 5 USDC = 25 fares
// = 200,00 Bs per fare. The program prices a fare as fare_bs / rate and has no plan discount, so Config.fare_bs_cents
// holds the PLAN value per fare (200,00 Bs -> 0,20 USDC exact); the street fare (230 Bs) is shown off-chain (STREET_FARE_BS).
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import { createMint, getOrCreateAssociatedTokenAccount, mintTo } from "@solana/spl-token";
import anchor from "@coral-xyz/anchor";
import * as C from "../anchor/client/index.mjs";

const KEYS = process.env.PSJ_KEYS || "/mnt/wsl/trabajo/psj-keys";
const DATA = process.env.PSJ_DATA || "/mnt/wsl/trabajo/psj-data";
const RPC = process.env.RPC_URL || "http://127.0.0.1:8899";
const CLUSTER = process.env.PSJ_CLUSTER === "devnet" ? "devnet" : "localnet";
if (/mainnet/.test(RPC)) throw new Error("never mainnet");
if (CLUSTER === "localnet" && !/127\.0\.0\.1|localhost/.test(RPC)) throw new Error("local-init runs on a LOCAL validator only (PSJ_CLUSTER=devnet for devnet)");
if (CLUSTER === "devnet" && !/devnet/.test(RPC)) throw new Error("PSJ_CLUSTER=devnet needs a devnet RPC");
// devnet: smaller SOL amounts (real devnet SOL from the owner wallet); localnet: the validator mints SOL to the admin
const SOL = CLUSTER === "devnet" ? { relayer: 0.5, driver: 0.02, operator: 0.02, gas: 1_000_000_000 } : { relayer: 0.2, driver: 0.05, operator: 0.05, gas: 1_000_000_000 };
const key = (n) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path.join(KEYS, `${n}.json`), "utf8"))));
const [admin, relayer, driver, rider, operator] = ["admin", "relayer", "driver", "rider", "operator"].map(key);

const FARE_BS_CENTS = 20_000; // 200,00 Bs = plan value per fare (5 USDC / 25 fares at 1.000 Bs/USDC)
const RATE_E4 = 10_000_000n; // 1.000,0000 Bs per USDC
// "Unidad 14": the driver QR is /pagar/14 and the web maps a digits-only slug to "Unidad <n>" (web/lib/unit.ts).
const UNIT = "Unidad 14", ROUTE = "Petare–Chacao";

const conn = new Connection(RPC, "confirmed");
const program = C.makeProgram(conn, new anchor.Wallet(admin));
const b = C.builders(program);
const send = async (label, ixs, signers = [admin]) => {
  const sig = await sendAndConfirmTransaction(conn, new Transaction().add(...ixs), signers, { commitment: "confirmed" });
  console.log(`  ok ${label} ${sig.slice(0, 12)}…`);
  return sig;
};
const transfer = (to, sol) => SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: to, lamports: Math.round(sol * 1e9) });

console.log("[local-init] program", C.PROGRAM_ID.toBase58(), "programData", C.PROGRAM_DATA.toBase58());
if (await conn.getAccountInfo(C.CONFIG)) {
  if (process.env.PSJ_FORCE_INIT !== "1") { console.log("[local-init] Config already on chain: nothing to do"); process.exit(0); }
}
const pd = await conn.getAccountInfo(C.PROGRAM_DATA);
if (!pd) throw new Error("ProgramData not found: start the validator with --upgradeable-program");
const upgradeAuthority = new PublicKey(pd.data.subarray(13, 45));
if (!upgradeAuthority.equals(admin.publicKey)) throw new Error("upgrade authority is not the local admin");

await send(`fund relayer ${SOL.relayer} SOL + driver ${SOL.driver} + operator ${SOL.operator}`, [transfer(relayer.publicKey, SOL.relayer), transfer(driver.publicKey, SOL.driver), transfer(operator.publicKey, SOL.operator)]);
const mint = await createMint(conn, admin, admin.publicKey, null, 6);
console.log(`  ok mint (6 decimals, TEST USDC on ${CLUSTER}, not Circle USDC)`, mint.toBase58());
const treasury = (await getOrCreateAssociatedTokenAccount(conn, admin, mint, admin.publicKey)).address;
await send(`init_config (cluster ${CLUSTER}, fare 200,00 Bs plan value, fee 1 %)`, [await b.initConfig(admin.publicKey, mint, treasury, {
  fareBsCents: FARE_BS_CENTS, feeBps: 100, rateAuthority: admin.publicKey, maxRateAgeS: CLUSTER === "devnet" ? 30 * 86_400 : 86_400, cluster: CLUSTER,
})]);
await send("set_rate 1.000,00 Bs/USDC", [await b.setRate(admin.publicKey, RATE_E4)]);
await send("init_gas_pool + set_relayers + fund 1 SOL", [
  await b.initGasPool(admin.publicKey, 500_000_000), await b.setRelayers(admin.publicKey, [relayer.publicKey], 500_000_000), await b.fundGasPool(admin.publicKey, SOL.gas),
]);
await send("set_rail_operators [operator] (Coco USDC rail)", [await b.setRailOperators(admin.publicKey, [operator.publicKey])]);
const driverToken = (await getOrCreateAssociatedTokenAccount(conn, admin, mint, driver.publicKey)).address;
await send(`register_unit "${UNIT}" (${ROUTE}) approved by admin`, [await b.registerUnit(driver.publicKey, driverToken, UNIT, ROUTE, admin.publicKey)], [admin, driver]);
const riderToken = (await getOrCreateAssociatedTokenAccount(conn, admin, mint, rider.publicKey)).address;
await mintTo(conn, admin, mint, riderToken, admin, 10_000_000n);
console.log("  ok rider: 10 test USDC, 0 SOL");
const operatorToken = (await getOrCreateAssociatedTokenAccount(conn, admin, mint, operator.publicKey)).address;
await mintTo(conn, admin, mint, operatorToken, admin, 50_000_000n);
console.log("  ok operator: 50 test USDC (backs Coco deposits)");

const riderSol = await conn.getBalance(rider.publicKey);
if (riderSol !== 0) throw new Error(`rider must hold 0 SOL (has ${riderSol})`);
const out = {
  rpc: RPC, cluster: CLUSTER, program: C.PROGRAM_ID.toBase58(), mint: mint.toBase58(), treasury: treasury.toBase58(),
  admin: admin.publicKey.toBase58(), relayer: relayer.publicKey.toBase58(), driver: driver.publicKey.toBase58(), driver_token: driverToken.toBase58(),
  rider: rider.publicKey.toBase58(), rider_token: riderToken.toBase58(), operator: operator.publicKey.toBase58(), operator_token: operatorToken.toBase58(),
  unit: UNIT, unit_pda: C.unitPda(UNIT).toBase58(), route: ROUTE, fare_bs_cents: FARE_BS_CENTS, rate_e4: RATE_E4.toString(),
  price_per_fare_units: C.farePrice(FARE_BS_CENTS, 6, RATE_E4).toString(),
};
writeFileSync(path.join(DATA, "local.json"), JSON.stringify(out, null, 2));
console.log(`[local-init] done; price per fare ${Number(out.price_per_fare_units) / 1e6} USDC -> 25 fares = ${(Number(out.price_per_fare_units) * 25) / 1e6} USDC`);
