#!/usr/bin/env node
// TEST faucet (local validator or devnet test mint) — demo faucet for the browser's "billetera de este teléfono": POST /faucet {owner} gives that wallet
// 10 test USDC of the LOCAL mint (created by local-init.mjs) so it can buy the 5 USDC plan. The local admin pays the
// token-account rent; the rider still holds 0 SOL. Refuses to run against anything but a localhost RPC.
// Env: PSJ_KEYS, PSJ_DATA (local.json), RPC_URL, PORT (8794). Limits: 10 USDC per call, only while the wallet holds < 10.
// POST /claim {owner}: the ONE-TIME test kit (PSJ_CLAIM_USDC_UNITS, PSJ_CLAIM_LAMPORTS, PSJ_CLAIM_MAX_PER_DAY); GET /claim/:owner.
import http from "node:http";
import { readFileSync } from "node:fs";
import path from "node:path";
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import { getOrCreateAssociatedTokenAccount, mintTo, getAccount, createMintToInstruction } from "@solana/spl-token";
import { createClaims } from "./claims.mjs";

const KEYS = process.env.PSJ_KEYS || "/mnt/wsl/trabajo/psj-keys";
const DATA = process.env.PSJ_DATA || "/mnt/wsl/trabajo/psj-data";
const RPC = process.env.RPC_URL || "http://127.0.0.1:8899";
const CLUSTER = process.env.PSJ_CLUSTER === "devnet" ? "devnet" : "localnet";
// TEST USDC only (our own mint): local validator, or devnet when PSJ_CLUSTER=devnet. Never mainnet.
if (/mainnet/.test(RPC) || (CLUSTER === "localnet" && !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(RPC)) || (CLUSTER === "devnet" && !/devnet/.test(RPC))) { console.error("local-faucet: local validator or devnet test mint only"); process.exit(2); }
const DRIP = 10_000_000n; // 10 USDC (6 decimals)
const admin = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path.join(KEYS, "admin.json"), "utf8"))));
const mint = new PublicKey(JSON.parse(readFileSync(path.join(DATA, "local.json"), "utf8")).mint);
const conn = new Connection(RPC, "confirmed");
const busy = new Set();
// Test kit (owner 2026-11-28): once per wallet, test USDC for the launch plan (5 USDC = 25 fares at 0,20) + 0,01 SOL for fees.
const CLAIM_USDC = BigInt(process.env.PSJ_CLAIM_USDC_UNITS || 5_000_000);
const FARES = Number(CLAIM_USDC / 200_000n); // 0,20 USDC per fare
const CLAIM_LAMPORTS = Number(process.env.PSJ_CLAIM_LAMPORTS || 10_000_000);
const claims = createClaims({ file: path.join(DATA, "claims.json"), maxPerDay: Number(process.env.PSJ_CLAIM_MAX_PER_DAY || 300) });

const send = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*", "access-control-allow-headers": "content-type", "access-control-allow-methods": "POST, GET, OPTIONS" });
  res.end(JSON.stringify(body));
};
const usdc = (u) => (Number(u) / 1e6).toFixed(2).replace(".", ",");

http.createServer(async (req, res) => {
  try {
    if (req.method === "OPTIONS") return send(res, 204, {});
    if (req.method === "GET" && req.url === "/health") return send(res, 200, { ok: true, cluster: CLUSTER, mint: mint.toBase58(), drip_usdc: usdc(DRIP) });
    let m;
    if (req.method === "GET" && (m = req.url.match(/^\/claim\/([1-9A-HJ-NP-Za-km-z]{32,44})$/))) {
      const c = claims.get(m[1]);
      return send(res, 200, { claimed: !!c, kit: { usdc: usdc(CLAIM_USDC), sol: CLAIM_LAMPORTS / 1e9, fares: FARES }, ...(c ? { at: c.at } : {}) });
    }
    const isClaim = req.method === "POST" && req.url === "/claim";
    if (!isClaim && (req.method !== "POST" || req.url !== "/faucet")) return send(res, 404, { error: "NOT_FOUND" });
    let raw = "";
    for await (const c of req) { raw += c; if (raw.length > 1024) return send(res, 413, { error: "TOO_LARGE" }); }
    let owner;
    try { owner = new PublicKey(JSON.parse(raw || "{}").owner); } catch { return send(res, 400, { error: "BAD_OWNER", message: "owner must be a Solana address" }); }
    const k = owner.toBase58();
    if (busy.has(k)) return send(res, 429, { error: "BUSY", message: "ya hay un envío en curso" });
    busy.add(k);
    try {
      if (isClaim) {
        const no = claims.check(k);
        if (no) return send(res, 409, { error: no.code, message: no.message });
        const ata = await getOrCreateAssociatedTokenAccount(conn, admin, mint, owner);
        const tx = new Transaction().add(
          createMintToInstruction(mint, ata.address, admin.publicKey, CLAIM_USDC),
          SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: owner, lamports: CLAIM_LAMPORTS }),
        );
        const sig = await sendAndConfirmTransaction(conn, tx, [admin], { commitment: "confirmed" });
        claims.record(k, { usdc: usdc(CLAIM_USDC), sol: CLAIM_LAMPORTS / 1e9, sig });
        console.log(JSON.stringify({ event: "claim", owner: `${k.slice(0, 4)}…${k.slice(-4)}`, sig: sig.slice(0, 12) }));
        return send(res, 200, { ok: true, usdc: usdc(CLAIM_USDC), sol: CLAIM_LAMPORTS / 1e9, fares: FARES, signature: sig, cluster: CLUSTER,
          message: `¡Listo! Recibiste ${usdc(CLAIM_USDC)} USDC de prueba (alcanzan para ${FARES} pasajes) y ${CLAIM_LAMPORTS / 1e9} SOL para comisiones.` });
      }
      const ata = await getOrCreateAssociatedTokenAccount(conn, admin, mint, owner);
      const before = (await getAccount(conn, ata.address, "confirmed")).amount;
      if (before >= DRIP) return send(res, 200, { ok: true, usdc: usdc(before), message: "ya tienes USDC de prueba suficientes" });
      await mintTo(conn, admin, mint, ata.address, admin, DRIP);
      const after = (await getAccount(conn, ata.address, "confirmed")).amount;
      console.log(JSON.stringify({ event: "drip", owner: `${k.slice(0, 4)}…${k.slice(-4)}`, usdc: usdc(after) }));
      return send(res, 200, { ok: true, usdc: usdc(after) });
    } finally { busy.delete(k); }
  } catch (e) {
    console.error("faucet", e.message);
    return send(res, 500, { error: "INTERNAL", message: "no se pudo enviar" });
  }
}).listen(Number(process.env.PORT || 8794), "127.0.0.1", () => console.log(`local-faucet :${process.env.PORT || 8794} (${CLUSTER}, mint ${mint.toBase58()})`));
