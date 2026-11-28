// Config, units, packs (buy/credit), kind-0 fare payment, fee math, mixed prices, invariant.
import test from "node:test";
import assert from "node:assert/strict";
import { SystemProgram, PublicKey } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID as TOKEN } from "@solana/spl-token";
import { Env, B, C, USDC, program, events, expectOk, expectFail, Keypair } from "./helpers.mjs";

const PRICE = 880_000n; // ceil(220.00 Bs / 250 Bs per USD) = 0.88 token

test("config: init stores mint/fare/fee/treasury; only admin/rate authority may change them", async () => {
  const env = await new Env().setup();
  const c = env.config();
  assert.equal(c.mint.toBase58(), env.mint.toBase58());
  assert.equal(c.fareBsCents.toString(), "22000");
  assert.equal(c.feeBps, 100);
  assert.equal(c.mintDecimals, 6);
  assert.equal(c.treasury.toBase58(), env.treasury.toBase58());
  const evil = env.wallet();
  expectFail(await env.setRate(3_000_000, evil), "Unauthorized");
  expectFail(await env.setRate(3_000_000, env.admin), "Unauthorized"); // admin is not the rate authority
  expectFail(await env.run(B.updateConfig(evil.publicKey, env.treasury, { fareBsCents: 1, feeBps: 0, maxRateAgeS: 1 }), [evil]), "Unauthorized");
  expectFail(await env.run(B.setRailOperators(evil.publicKey, [evil.publicKey]), [evil]), "Unauthorized");
  expectFail(await env.run(B.updateConfig(env.admin.publicKey, env.treasury, { fareBsCents: 22_000, feeBps: 1001, maxRateAgeS: 60 }), [env.admin]), "FeeTooHigh");
  const nine = Array.from({ length: 9 }, () => Keypair.generate().publicKey);
  expectFail(await env.run(B.setRailOperators(env.admin.publicKey, nine), [env.admin]), "InvalidParam");
  const r = await env.run(B.updateConfig(env.admin.publicKey, env.treasury, { fareBsCents: 25_000, feeBps: 50, maxRateAgeS: 600 }), [env.admin]);
  expectOk(r);
  assert.equal(events(r.logs)[0].name, "configUpdated");
  assert.equal(env.config().fareBsCents.toString(), "25000");
});

test("units: normalized-name PDA, duplicate refused, wrong hash/owner refused, driver-only updates", async () => {
  const env = await new Env().setup();
  const u = await env.driverUnit("  Unidad 14   PETARE ", "Petare - Chacao");
  assert.equal(C.unitPda("unidad 14 petare").toBase58(), C.unitPda("  Unidad 14   PETARE ").toBase58());
  const acc = env.unit("unidad 14 petare");
  assert.equal(acc.driver.toBase58(), u.kp.publicKey.toBase58());
  assert.equal(acc.active, true);
  // same normalized name by another driver -> PDA already in use
  const d2 = env.user();
  const A = env.admin; // approver (anti-squatting co-signer)
  expectFail(await env.run(B.registerUnit(d2.kp.publicKey, d2.ta, "unidad 14 petare", "x", A.publicKey), [d2.kp, A]), "already in use");
  // hash of a different name
  const bad = await program_registerWithHash(d2, "Unidad 15", C.unitNameHash("Unidad 16"), A.publicKey);
  expectFail(env.send([bad], [d2.kp, A]), "NameHashMismatch");
  // payout token account not owned by the driver
  expectFail(await env.run(B.registerUnit(d2.kp.publicKey, env.treasury, "Unidad 15", "x", A.publicKey), [d2.kp, A]), "ConstraintTokenOwner");
  // name too long
  expectFail(await env.run(B.registerUnit(d2.kp.publicKey, d2.ta, "x".repeat(33), "x", A.publicKey), [d2.kp, A]), "InvalidName");
  // set active / payout: driver only
  expectFail(await env.run(B.setUnitActive(d2.kp.publicKey, u.name, false), [d2.kp]), "Unauthorized");
  const r = await env.run(B.setUnitActive(u.kp.publicKey, u.name, false), [u.kp]);
  expectOk(r);
  assert.equal(events(r.logs)[0].name, "unitActiveSet");
  const ta2 = env.tokenAccount(u.kp.publicKey);
  expectFail(await env.run(B.updateUnitPayout(d2.kp.publicKey, u.name, ta2), [d2.kp]), "Unauthorized");
  expectOk(await env.run(B.updateUnitPayout(u.kp.publicKey, u.name, ta2), [u.kp]));
  assert.equal(env.unit(u.name).driverToken.toBase58(), ta2.toBase58());
});

// register_unit with an arbitrary hash (the client builder always computes the right one)
async function program_registerWithHash(d, name, hash, approver) {
  const unit = PublicKey.findProgramAddressSync([Buffer.from("unit"), hash], C.PROGRAM_ID)[0];
  return program.methods.registerUnit(Array.from(hash), name, "x").accountsStrict({
    driver: d.kp.publicKey, config: C.CONFIG, unit, driverToken: d.ta, systemProgram: SystemProgram.programId, approver,
  }).instruction();
}

test("buy_pack: price = ceil(fare/rate), backing in the vault, PackBought; stale/missing rate refused", async () => {
  const env = await new Env().setup();
  const rider = env.user(100n * USDC);
  const pass = C.farePassPda(C.KIND_SOLANA, rider.kp.publicKey);
  const r = await env.buy(rider, C.KIND_SOLANA, rider.kp.publicKey, 25);
  expectOk(r);
  const p = env.pass(pass);
  assert.equal(p.faresRemaining.toString(), "25");
  assert.equal(p.pricePerFare.toString(), PRICE.toString());
  assert.equal(C.farePrice(22_000, 6, 2_500_000), PRICE);
  assert.equal(env.vault(), 25n * PRICE);
  assert.equal(env.bal(rider.ta), 100n * USDC - 25n * PRICE);
  const e = events(r.logs).find((x) => x.name === "packBought");
  assert.equal(e.data.amount.toString(), (25n * PRICE).toString());
  // ceil: 220.00 Bs at 36.6111 Bs/USD = 6.0091064... token -> 6009107 base units (rounded up)
  assert.equal(C.farePrice(22_000, 6, 366_111), 6_009_107n);
  // the program rounds up the same way (a 7x rate move needs the admin override + interval)
  expectOk(await env.forceRate(366_111));
  const gift = env.wallet();
  expectOk(await env.buy(rider, C.KIND_SOLANA, gift.publicKey, 1));
  assert.equal(env.pass(C.farePassPda(C.KIND_SOLANA, gift.publicKey)).pricePerFare.toString(), "6009107");
  // fares bounds
  expectFail(await env.buy(rider, C.KIND_SOLANA, rider.kp.publicKey, 0), "InvalidFareCount");
  expectFail(await env.buy(rider, C.KIND_SOLANA, rider.kp.publicKey, 1001), "InvalidFareCount");
  // stale rate
  env.warp(3601);
  expectFail(await env.buy(rider, C.KIND_SOLANA, rider.kp.publicKey, 1), "StaleRate");
  // never-set rate
  const env2 = await new Env().setup({ setRate: false });
  const r2 = env2.user(10n * USDC);
  expectFail(await env2.buy(r2, C.KIND_SOLANA, r2.kp.publicKey, 1), "StaleRate");
});

test("buy_pack: gift to an EVM pass; invalid owners refused", async () => {
  const env = await new Env().setup();
  const payer = env.user(10n * USDC);
  const addr = "0x" + "ab".repeat(20);
  expectOk(await env.buy(payer, C.KIND_EVM, addr, 3));
  const p = env.pass(C.farePassPda(C.KIND_EVM, addr));
  assert.equal(p.kind, 1);
  assert.equal(Buffer.from(p.owner).toString("hex"), "00".repeat(12) + "ab".repeat(20));
  // EVM owner with non-zero padding / kind 2 / zero key
  const bad = Buffer.alloc(32, 1);
  const ixFor = (kind, owner, seed) => program.methods.buyPack(kind, Array.from(owner), 1).accountsStrict({
    payer: payer.kp.publicKey, config: C.CONFIG, rateFeed: C.RATE,
    pass: passPdaRaw(seed), payerToken: payer.ta, vault: C.VAULT,
    tokenProgram: TOKEN, systemProgram: SystemProgram.programId,
  }).instruction();
  expectFail(env.send([await ixFor(1, bad, bad.subarray(12))], [payer.kp]), "InvalidOwner");
  expectFail(env.send([await ixFor(2, bad, bad)], [payer.kp]), "InvalidOwner");
  expectFail(env.send([await ixFor(0, Buffer.alloc(32), Buffer.alloc(32))], [payer.kp]), "InvalidOwner");
});
const passPdaRaw = (seed) => PublicKey.findProgramAddressSync([Buffer.from("farepass"), seed], C.PROGRAM_ID)[0];

test("credit_pack: only rail operators, backing moved in the same ix (no unbacked credit)", async () => {
  const env = await new Env().setup();
  const op = env.user(50n * USDC);
  const rider = env.wallet();
  expectOk(await env.run(B.setRailOperators(env.admin.publicKey, [op.kp.publicKey]), [env.admin]));
  const r = await env.run(B.creditPack(op.kp.publicKey, op.ta, C.KIND_SOLANA, rider.publicKey, 10, "coco-dep-0001"), [op.kp]);
  expectOk(r);
  const e = events(r.logs).find((x) => x.name === "packCredited");
  assert.equal(Buffer.from(e.data.railRef).subarray(0, 13).toString(), "coco-dep-0001");
  assert.equal(env.vault(), 10n * PRICE);
  assert.equal(env.bal(op.ta), 50n * USDC - 10n * PRICE);
  // not an operator
  const evil = env.user(50n * USDC);
  expectFail(await env.run(B.creditPack(evil.kp.publicKey, evil.ta, C.KIND_SOLANA, rider.publicKey, 1, "x"), [evil.kp]), "NotRailOperator");
  // operator with no funds -> the token transfer fails, nothing credited
  const broke = env.user(0n);
  expectOk(await env.run(B.setRailOperators(env.admin.publicKey, [op.kp.publicKey, broke.kp.publicKey]), [env.admin]));
  const rider2 = env.wallet();
  expectFail(await env.run(B.creditPack(broke.kp.publicKey, broke.ta, C.KIND_SOLANA, rider2.publicKey, 1, "x"), [broke.kp]), "insufficient funds");
  assert.equal(env.exists(C.farePassPda(C.KIND_SOLANA, rider2.publicKey)), false);
  // operator pointing at somebody else's token account
  expectFail(await env.run(B.creditPack(broke.kp.publicKey, evil.ta, C.KIND_SOLANA, rider2.publicKey, 1, "x"), [broke.kp]), "ConstraintTokenOwner");
  assert.equal(env.config().totalBacking.toString(), (10n * PRICE).toString());
});

test("pay_fare: driver + treasury == value exactly, counters, FarePaid event", async () => {
  const env = await new Env().setup({ feeBps: 150 });
  const u = await env.driverUnit();
  const rider = env.user(10n * USDC);
  expectOk(await env.buy(rider, C.KIND_SOLANA, rider.kp.publicKey, 5));
  const r = await env.pay(rider, u, 2, "trip-1");
  expectOk(r);
  const value = 2n * PRICE;
  const fee = (value * 150n) / 10_000n;
  assert.equal(env.bal(u.ta), value - fee);
  assert.equal(env.bal(env.treasury), fee);
  assert.equal(env.bal(u.ta) + env.bal(env.treasury), value);
  const e = events(r.logs).find((x) => x.name === "farePaid");
  assert.equal(e.data.unit.toBase58(), C.unitPda(u.name).toBase58());
  assert.equal(e.data.driver.toBase58(), u.kp.publicKey.toBase58());
  assert.equal(e.data.fares, 2);
  assert.equal(e.data.amount.toString(), value.toString());
  assert.equal(Buffer.from(e.data.fareRef).subarray(0, 6).toString(), "trip-1");
  const p = env.pass(C.farePassPda(C.KIND_SOLANA, rider.kp.publicKey));
  assert.equal(p.faresRemaining.toString(), "3");
  assert.equal(p.ridesTotal.toString(), "2");
  assert.equal(env.unit(u.name).faresCollected.toString(), "2");
  const c = env.config();
  assert.equal(c.totalFees.toString(), fee.toString());
  assert.equal(c.totalBacking.toString(), (3n * PRICE).toString());
  assert.equal(env.vault(), 3n * PRICE);
});

test("pay_fare attacks: wrong signer, inactive unit, n=0, n over cap, overspend, wrong payout/treasury", async () => {
  const env = await new Env().setup();
  const u = await env.driverUnit();
  const rider = env.user(20n * USDC);
  expectOk(await env.buy(rider, C.KIND_SOLANA, rider.kp.publicKey, 7));
  const thief = env.user();
  // thief signs with the rider's pass: PDA seeds bind the pass to the signer
  const ix = await program.methods.payFare(1, Array(16).fill(0)).accountsStrict({
    owner: thief.kp.publicKey, pass: C.farePassPda(C.KIND_SOLANA, rider.kp.publicKey), config: C.CONFIG,
    unit: C.unitPda(u.name), driverToken: u.ta, treasury: env.treasury, vault: C.VAULT, tokenProgram: TOKEN,
  }).instruction();
  expectFail(env.send([ix], [thief.kp]), "ConstraintSeeds");
  expectFail(await env.pay(rider, u, 0), "InvalidFareCount");
  expectFail(await env.pay(rider, u, 6), "InvalidFareCount");
  expectOk(await env.pay(rider, u, 5));
  expectFail(await env.pay(rider, u, 3), "NotEnoughFares");
  // payout redirected to the rider / fake treasury
  expectFail(await env.run(B.payFare(rider.kp.publicKey, u.name, rider.ta, env.treasury, 1, "x"), [rider.kp]), "WrongDriverAccount");
  expectFail(await env.run(B.payFare(rider.kp.publicKey, u.name, u.ta, rider.ta, 1, "x"), [rider.kp]), "WrongTreasury");
  // inactive unit
  expectOk(await env.run(B.setUnitActive(u.kp.publicKey, u.name, false), [u.kp]));
  expectFail(await env.pay(rider, u, 1), "UnitInactive");
  assert.equal(env.pass(C.farePassPda(C.KIND_SOLANA, rider.kp.publicKey)).faresRemaining.toString(), "2");
});

test("mixed prices: fares bought at two rates are paid by value; nothing stranded", async () => {
  const env = await new Env().setup({ feeBps: 0 });
  const u = await env.driverUnit();
  const rider = env.user(50n * USDC);
  expectOk(await env.buy(rider, C.KIND_SOLANA, rider.kp.publicKey, 3)); // 0.88
  env.warp(60);                                                           // min rate interval
  expectOk(await env.setRate(3_000_000));                                 // 300 Bs/USD -> 0.733334 (+20 %)
  expectOk(await env.buy(rider, C.KIND_SOLANA, rider.kp.publicKey, 2));
  const p2 = C.farePrice(22_000, 6, 3_000_000);
  const total = 3n * PRICE + 2n * p2;
  assert.equal(env.vault(), total);
  const pass = env.pass(C.farePassPda(C.KIND_SOLANA, rider.kp.publicKey));
  assert.equal(pass.backing.toString(), total.toString());
  assert.equal(pass.pricePerFare.toString(), p2.toString());
  expectOk(await env.pay(rider, u, 1));
  assert.equal(env.bal(u.ta), total / 5n); // floor(backing * 1 / 5)
  expectOk(await env.pay(rider, u, 4));    // last fares take the exact remainder
  assert.equal(env.bal(u.ta), total);
  assert.equal(env.vault(), 0n);
  assert.equal(env.config().totalBacking.toString(), "0");
});

test("invariant: vault == sum(pass.backing) == config.total_backing over a 100-step random run", async () => {
  const env = await new Env().setup({ feeBps: 175 });
  const units = [await env.driverUnit("Unidad 1"), await env.driverUnit("Unidad 2")];
  const riders = [0, 1, 2, 3].map(() => env.user(1_000n * USDC));
  const op = env.user(1_000n * USDC);
  expectOk(await env.run(B.setRailOperators(env.admin.publicKey, [op.kp.publicKey]), [env.admin]));
  let seed = 42;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  let paidOut = 0n;
  for (let step = 0; step < 100; step++) {
    const rider = riders[rnd(riders.length)];
    const k = rnd(10);
    if (k < 3) {
      await env.buy(rider, C.KIND_SOLANA, rider.kp.publicKey, 1 + rnd(6));
    } else if (k < 4) {
      await env.run(B.creditPack(op.kp.publicKey, op.ta, C.KIND_SOLANA, rider.kp.publicKey, 1 + rnd(4), "r" + step), [op.kp]);
    } else if (k < 5) {
      env.warp(600);
      const cur = BigInt(env.account("RateFeed", C.RATE).bsPerUsdE4.toString());
      expectOk(await env.setRate(cur * BigInt(80 + rnd(41)) / 100n)); // rate moves within +-20 %
    } else {
      const r = await env.pay(rider, units[rnd(2)], 1 + rnd(5));
      if (r.ok) paidOut += BigInt(events(r.logs).find((x) => x.name === "farePaid").data.amount.toString());
    }
    let sum = 0n;
    for (const rd of riders) {
      const p = env.pass(C.farePassPda(C.KIND_SOLANA, rd.kp.publicKey));
      if (p) {
        sum += BigInt(p.backing.toString());
        if (BigInt(p.faresRemaining.toString()) === 0n) assert.equal(BigInt(p.backing.toString()), 0n);
      }
    }
    assert.equal(env.vault(), sum, `step ${step}: vault != sum(backing)`);
    assert.equal(BigInt(env.config().totalBacking.toString()), sum, `step ${step}: total_backing`);
  }
  const outs = env.bal(units[0].ta) + env.bal(units[1].ta) + env.bal(env.treasury);
  assert.equal(outs, paidOut);
  assert.equal(BigInt(env.config().totalFees.toString()), env.bal(env.treasury));
});
