// GasPool account decoding + refill_relayer / set_relayers instruction encoding (no Anchor runtime needed).
import { createHash } from "node:crypto";
import { TransactionInstruction, PublicKey } from "@solana/web3.js";
import { PROGRAM_ID, CONFIG, GAS_POOL, disc } from "./constants.mjs";

/** GasPool layout: disc(8) | daily_cap u64 | spent_today u64 | day_index i64 | relayers Vec<Pubkey> | bump u8 */
export function decodeGasPool(data) {
  const b = Buffer.from(data);
  if (b.length < 8 + 24 + 4 || !b.subarray(0, 8).equals(accountDisc("GasPool"))) throw new Error("not a GasPool account");
  const dailyCap = b.readBigUInt64LE(8);
  const spentToday = b.readBigUInt64LE(16);
  const dayIndex = b.readBigInt64LE(24);
  const n = b.readUInt32LE(32);
  const relayers = [];
  for (let i = 0; i < n; i++) relayers.push(new PublicKey(b.subarray(36 + 32 * i, 68 + 32 * i)));
  return { dailyCap, spentToday, dayIndex, relayers };
}

export const accountDisc = (name) => createHash("sha256").update(`account:${name}`).digest().subarray(0, 8);

const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };

export function refillRelayerIx(relayer, lamports) {
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      { pubkey: relayer, isSigner: true, isWritable: true },
      { pubkey: GAS_POOL, isSigner: false, isWritable: true },
    ],
    data: Buffer.concat([disc("refill_relayer"), u64(lamports)]),
  });
}

export function setRelayersIx(admin, relayers, dailyCapLamports) {
  const len = Buffer.alloc(4);
  len.writeUInt32LE(relayers.length);
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      { pubkey: admin, isSigner: true, isWritable: false },
      { pubkey: CONFIG, isSigner: false, isWritable: false },
      { pubkey: GAS_POOL, isSigner: false, isWritable: true },
    ],
    data: Buffer.concat([disc("set_relayers"), len, ...relayers.map((r) => r.toBuffer()), u64(dailyCapLamports)]),
  });
}

/**
 * How much to refill right now (0 = nothing). Mirrors the program: same-day cap
 * (`spent_today` resets when the UTC day advances) and the pool never goes below rent.
 */
export function planRefill({ balance, threshold, target, pool, poolLamports, poolRent, nowS }) {
  if (balance >= threshold) return 0;
  const today = BigInt(Math.floor(nowS / 86_400));
  const spent = today > pool.dayIndex ? 0n : pool.spentToday;
  const capLeft = pool.dailyCap > spent ? pool.dailyCap - spent : 0n;
  const poolLeft = BigInt(poolLamports) > BigInt(poolRent) ? BigInt(poolLamports) - BigInt(poolRent) : 0n;
  let want = BigInt(target) - BigInt(balance);
  if (want > capLeft) want = capLeft;
  if (want > poolLeft) want = poolLeft;
  return want > 0n ? Number(want) : 0;
}
