// Operator = the backend key that signs credit_pack for off-chain rails (Coco USDC, Bs provider, bridge, Pollar).
// Key: ~/.config/pasaje/operator-keypair.json (mode 600, generated if absent; never printed, logged or returned).
// Every credit is idempotent by rail_ref (local ledger + the on-chain rail_ref in the event).
// Modes: LIVE (PASAJE_LIVE=1: build, sign and send on devnet) or SIMULATED (default: build the ix, send nothing,
// return simulated:true so no UI can show a fake success).
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync, statSync, appendFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { web3, creditPackIx, configPda, decodeAccount, ownerToBytes32 } from "./program-contract.mjs";

export const DEFAULT_OPERATOR_KEY = path.join(homedir(), ".config", "pasaje", "operator-keypair.json");
export const DEFAULT_DATA_DIR = path.join(homedir(), ".local", "share", "pasaje");
export const MAX_FARES_PER_CREDIT = 100;

export function loadOrCreateOperatorKeypair(file = process.env.PASAJE_OPERATOR_KEYPAIR || DEFAULT_OPERATOR_KEY) {
  if (!existsSync(file)) {
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const kp = web3.Keypair.generate();
    writeFileSync(file, JSON.stringify(Array.from(kp.secretKey)), { mode: 0o600, flag: "wx" });
    return { keypair: kp, created: true };
  }
  if (statSync(file).mode & 0o077) chmodSync(file, 0o600);
  return { keypair: web3.Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(file, "utf8")))), created: false };
}

export const railRef = (...parts) => createHash("sha256").update(parts.join("|")).digest();

/** Idempotency ledger of credits (JSONL; file null = memory only). */
export function creditLedger(file = null) {
  const seen = new Map();
  if (file && existsSync(file)) for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try { const r = JSON.parse(line); seen.set(r.rail_ref, r); } catch { /* skip a torn line */ }
  }
  return {
    get: (ref) => seen.get(ref) ?? null,
    put(rec) {
      seen.set(rec.rail_ref, rec);
      if (file) { mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 }); appendFileSync(file, `${JSON.stringify(rec)}\n`, { mode: 0o600 }); }
    },
    size: () => seen.size,
  };
}

/**
 * createOperator({ keypair, reader, send?, live, ledger }):
 *   credit({ rail, owner, kind, fares, ref: Buffer(32) }) -> { ok, duplicate?, simulated, signature?, rail_ref }
 * `send(tx)` -> signature (RPC sendRawTransaction in production; a fake in tests). Only called when live.
 */
export function createOperator({ keypair, reader, send = null, live = false, ledger = creditLedger() }) {
  const operator = keypair?.publicKey ?? null;
  const status = () => {
    if (!keypair) return { enabled: false, reason: "disabled: missing operator key (~/.config/pasaje/operator-keypair.json)" };
    if (!live) return { enabled: true, mode: "SIMULATED", reason: "PASAJE_LIVE!=1: credits are built but not sent" };
    if (!send) return { enabled: false, reason: "disabled: missing RPC sender" };
    return { enabled: true, mode: "LIVE" };
  };
  async function credit({ rail, owner, kind, fares, ref }) {
    if (!Number.isInteger(fares) || fares < 1 || fares > MAX_FARES_PER_CREDIT) throw Object.assign(new Error("fares out of range"), { code: "BAD_FARES", status: 400 });
    ownerToBytes32(owner, kind); // throws on a bad owner
    const key = Buffer.from(ref).toString("hex");
    const prev = ledger.get(key);
    if (prev) return { ...prev, ok: true, duplicate: true };
    const st = status();
    if (!st.enabled) throw Object.assign(new Error(st.reason), { code: "OPERATOR_DISABLED", status: 503 });
    const cfgData = await reader.getAccountData(configPda().toBase58());
    const mint = cfgData ? decodeAccount("Config", cfgData).mint : null;
    const rec = { rail, owner, kind, fares, rail_ref: key, at: new Date().toISOString(), simulated: st.mode !== "LIVE" };
    if (st.mode === "LIVE") {
      if (!mint) throw Object.assign(new Error("program config not found on chain"), { code: "NO_CONFIG", status: 503 });
      const msg = new web3.TransactionMessage({
        payerKey: operator, recentBlockhash: await reader.latestBlockhash(),
        instructions: [creditPackIx({ operator, mint, owner, kind, fares, railRef: ref })],
      }).compileToV0Message();
      const tx = new web3.VersionedTransaction(msg);
      tx.sign([keypair]);
      rec.signature = await send(tx);
    } else {
      rec.would_send = { instruction: "credit_pack", operator: operator.toBase58(), fares, kind };
    }
    ledger.put(rec);
    return { ...rec, ok: true, duplicate: false };
  }
  return { credit, status, publicKey: operator };
}
