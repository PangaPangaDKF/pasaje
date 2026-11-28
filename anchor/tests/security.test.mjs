// Fixes for the Gemini security review (revisiones/agy-pasaje.md, findings 1-8).
import test from "node:test";
import assert from "node:assert/strict";
import { SystemProgram, PublicKey } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { sha256 } from "@noble/hashes/sha256";
import { Env, B, C, BN, USDC, program, events, evmWallet, expectOk, expectFail, Keypair } from "./helpers.mjs";

/** register_unit with an arbitrary (even non-normalisable) name: bypasses the client's checks. */
async function registerRaw(env, d, name, approver, route = "x") {
  const hash = Buffer.from(sha256(Buffer.from(name, "utf8")));
  const unit = PublicKey.findProgramAddressSync([Buffer.from("unit"), hash], C.PROGRAM_ID)[0];
  const ix = await program.methods.registerUnit(Array.from(hash), name, route).accountsStrict({
    driver: d.kp.publicKey, config: C.CONFIG, unit, driverToken: d.ta, systemProgram: SystemProgram.programId, approver: approver.publicKey,
  }).instruction();
  return env.send([ix], [d.kp, approver]);
}

/** Env with a mint + treasury but NO config yet (to test init_config itself). */
function bare() {
  const env = new Env();
  env.mint = env.createMint(6);
  env.treasury = env.tokenAccount(env.wallet().publicKey);
  return env;
}
function initIx(env, signer, { treasury = env.treasury, cluster = "localnet", programData = C.PROGRAM_DATA } = {}) {
  return program.methods.initConfig(new BN(22_000), 100, env.rateAuth.publicKey, new BN(3600), cluster).accountsStrict({
    admin: signer.publicKey, config: C.CONFIG, rateFeed: C.RATE, mint: env.mint, vault: C.VAULT, treasury,
    tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId, program: C.PROGRAM_ID, programData,
  }).instruction();
}

// ── 1 (HIGH) unit squatting ──
test("F1 squatting: a stranger cannot register '14' alone; admin/registrar approval works; registrars admin-only", async () => {
  const env = await new Env().setup();
  const s = env.user();
  expectFail(await env.run(B.registerUnit(s.kp.publicKey, s.ta, "14", "x", s.kp.publicKey), [s.kp]), "NotUnitRegistrar");
  const rando = env.wallet();
  expectFail(await env.run(B.registerUnit(s.kp.publicKey, s.ta, "14", "x", rando.publicKey), [s.kp, rando]), "NotUnitRegistrar");
  assert.equal(env.exists(C.unitPda("14")), false);
  // a cooperative registrar is allowlisted by the admin (only)
  const coop = env.wallet();
  expectFail(await env.run(B.setUnitRegistrars(coop.publicKey, [coop.publicKey]), [coop]), "Unauthorized");
  const nine = Array.from({ length: 9 }, () => Keypair.generate().publicKey);
  expectFail(await env.run(B.setUnitRegistrars(env.admin.publicKey, nine), [env.admin]), "InvalidParam");
  const r0 = await env.run(B.setUnitRegistrars(env.admin.publicKey, [coop.publicKey]), [env.admin]);
  expectOk(r0);
  assert.equal(events(r0.logs)[0].name, "unitRegistrarsSet");
  const r = await env.run(B.registerUnit(s.kp.publicKey, s.ta, "14", "Petare - Chacao", coop.publicKey), [s.kp, coop]);
  expectOk(r);
  const e = events(r.logs).find((x) => x.name === "unitRegistered");
  assert.equal(e.data.approver.toBase58(), coop.publicKey.toBase58());
  assert.equal(env.unit("14").driver.toBase58(), s.kp.publicKey.toBase58());
  // the admin can approve too
  await env.driverUnit("Unidad 15", "x", env.admin);
  // a removed registrar can no longer approve
  expectOk(await env.run(B.setUnitRegistrars(env.admin.publicKey, []), [env.admin]));
  const s2 = env.user();
  expectFail(await env.run(B.registerUnit(s2.kp.publicKey, s2.ta, "16", "x", coop.publicKey), [s2.kp, coop]), "NotUnitRegistrar");
});

test("F1 reassignment: only the admin moves a unit to a new driver; the old driver loses control", async () => {
  const env = await new Env().setup();
  const coop = env.wallet();
  expectOk(await env.run(B.setUnitRegistrars(env.admin.publicKey, [coop.publicKey]), [env.admin]));
  const squatter = await env.driverUnit("14", "x", coop);
  const real = env.user();
  // squatter, registrar and the real driver cannot reassign
  for (const who of [squatter.kp, coop, real.kp]) {
    expectFail(await env.run(B.reassignUnit(who.publicKey, "14", real.kp.publicKey, real.ta, true), [who]), "Unauthorized");
  }
  // payout account must belong to the new driver
  expectFail(await env.run(B.reassignUnit(env.admin.publicKey, "14", real.kp.publicKey, squatter.ta, true), [env.admin]), "ConstraintTokenOwner");
  const r = await env.run(B.reassignUnit(env.admin.publicKey, "14", real.kp.publicKey, real.ta, true), [env.admin]);
  expectOk(r);
  assert.equal(events(r.logs)[0].name, "unitReassigned");
  const u = env.unit("14");
  assert.equal(u.driver.toBase58(), real.kp.publicKey.toBase58());
  assert.equal(u.driverToken.toBase58(), real.ta.toBase58());
  expectFail(await env.run(B.setUnitActive(squatter.kp.publicKey, "14", false), [squatter.kp]), "Unauthorized");
  expectFail(await env.run(B.updateUnitPayout(squatter.kp.publicKey, "14", squatter.ta), [squatter.kp]), "Unauthorized");
  // fares now go to the real driver
  const rider = env.user(10n * USDC);
  expectOk(await env.buy(rider, C.KIND_SOLANA, rider.kp.publicKey, 2));
  expectOk(await env.pay(rider, { name: "14", ta: real.ta }, 1));
  assert.ok(env.bal(real.ta) > 0n);
  assert.equal(env.bal(squatter.ta), 0n);
  // admin can also freeze a unit
  expectOk(await env.run(B.reassignUnit(env.admin.publicKey, "14", real.kp.publicKey, real.ta, false), [env.admin]));
  expectFail(await env.pay(rider, { name: "14", ta: real.ta }, 1), "UnitInactive");
});

// ── 2 (MED) strict names ──
test("F2 names: zero-width, homoglyph, accents, tabs, control chars refused; ASCII normalised", async () => {
  const env = await new Env().setup();
  const d = env.user();
  const bad = ["Unidad​12", "Unidаd 12", "Linea Peña", "Unidad\t12", "Unidad 12\n", "Unidad 12", "U.12", "U_12", "\u0000"];
  for (const name of bad) {
    expectFail(await registerRaw(env, d, name, env.admin), "InvalidName");
    assert.throws(() => C.normalizeUnitName(name), /only ASCII/);
  }
  // route: control characters refused
  expectFail(await registerRaw(env, d, "Unidad 12", env.admin, "Petare\nChacao"), "InvalidName");
  // allowed: letters, digits, space, hyphen; case + spaces folded to one PDA
  assert.equal(C.normalizeUnitName("  UNIDAD   14-a ").toString(), "unidad 14-a");
  const u = await env.driverUnit("  UNIDAD   14-a ", "Petare - Chacao");
  assert.equal(C.unitPda("unidad 14-a").toBase58(), C.unitPda(u.name).toBase58());
  const d2 = env.user();
  expectFail(await env.run(B.registerUnit(d2.kp.publicKey, d2.ta, "Unidad 14-A", "x", env.admin.publicKey), [d2.kp, env.admin]), "already in use");
  // a name made only of spaces normalises to empty
  expectFail(await registerRaw(env, d2, "   ", env.admin), "InvalidName");
});

// ── 3 (MED) cross-cluster replay ──
test("F3 cluster: tag stored at init and bound into EVM messages; a devnet signature fails on localnet", async () => {
  const env = await new Env().setup();
  assert.equal(env.config().cluster, "localnet");
  const u = await env.driverUnit();
  const evm = evmWallet();
  const payer = env.user(10n * USDC);
  expectOk(await env.buy(payer, C.KIND_EVM, evm.address, 3));
  const relayer = env.wallet();
  const expiry = env.now() + 300n;
  const pass = C.farePassPda(C.KIND_EVM, evm.address);
  const dev = await env.payEvm(relayer, evm, u, { fares: 1, nonce: 0, expiry, signed: { cluster: "devnet" } });
  expectFail(env.send(dev.ixs, [relayer]), "EvmMessageMismatch");
  assert.ok(dev.msg.toString().includes("PASAJE v1|devnet|"));
  const ok = await env.payEvm(relayer, evm, u, { fares: 1, nonce: 0, expiry });
  expectOk(env.send(ok.ixs, [relayer]));
  // SMS delegate action signed for devnet
  const backend = env.wallet();
  const args = { cluster: "devnet", delegate: backend.publicKey, maxFaresPerDay: 2, nonce: 1, expiry };
  const sig = evm.signRaw(C.evmSmsMessage({ pass, ...args }));
  const ixs = await B.setSmsDelegateEvmIxs(relayer.publicKey, evm.address, { ...args, signature: sig });
  expectFail(env.send(ixs, [relayer]), "EvmMessageMismatch");
  // the client refuses to build a message without a valid cluster tag
  assert.throws(() => C.evmFarePayload({ pass, unit: C.unitPda(u.name), fares: 1, nonce: 0, expiry: 1 }), /cluster/);
  assert.throws(() => C.evmSmsPayload({ cluster: "Devnet", pass, delegate: backend.publicKey, maxFaresPerDay: 1, nonce: 0, expiry: 1 }), /cluster/);
});

test("F3 cluster: init_config refuses an invalid cluster tag", async () => {
  for (const cluster of ["", "Devnet", "dev net", "x".repeat(17)]) {
    const env = bare();
    env.setUpgradeAuthority(env.admin.publicKey);
    expectFail(env.send([await initIx(env, env.admin, { cluster })], [env.admin]), "InvalidCluster");
  }
});

// ── 4 (MED) authority rotation + rate bounds ──
test("F4 rate bounds: min interval, +-25 % per update, one-shot admin override", async () => {
  const env = await new Env().setup(); // rate 2_500_000 at T0
  expectFail(await env.setRate(2_600_000), "RateTooSoon");
  env.warp(60);
  expectFail(await env.setRate(3_125_001), "RateJumpTooLarge"); // +25.00004 %
  expectFail(await env.setRate(10_000_000), "RateJumpTooLarge"); // 4x
  expectOk(await env.setRate(3_125_000)); // exactly +25 %
  env.warp(60);
  expectFail(await env.setRate(2_343_749), "RateJumpTooLarge"); // -25.00003 %
  expectOk(await env.setRate(2_343_750)); // exactly -25 %
  // override: admin only, one shot
  const evil = env.wallet();
  expectFail(await env.run(B.allowRateJump(evil.publicKey), [evil]), "Unauthorized");
  expectFail(await env.run(B.allowRateJump(env.rateAuth.publicKey), [env.rateAuth]), "Unauthorized");
  const r = await env.run(B.allowRateJump(env.admin.publicKey), [env.admin]);
  expectOk(r);
  assert.equal(events(r.logs)[0].name, "rateJumpAllowed");
  expectFail(await env.setRate(9_000_000), "RateTooSoon"); // the override does not skip the interval
  env.warp(60);
  expectOk(await env.setRate(9_000_000));
  env.warp(60);
  expectFail(await env.setRate(2_500_000), "RateJumpTooLarge"); // consumed
  assert.equal(env.account("RateFeed", C.RATE).bsPerUsdE4.toString(), "9000000");
});

test("F4 rotation: admin rotates the rate authority; two-step admin transfer", async () => {
  const env = await new Env().setup();
  const evil = env.wallet();
  const oracle2 = env.wallet();
  expectFail(await env.run(B.setRateAuthority(evil.publicKey, evil.publicKey), [evil]), "Unauthorized");
  expectFail(await env.run(B.setRateAuthority(env.rateAuth.publicKey, oracle2.publicKey), [env.rateAuth]), "Unauthorized");
  expectFail(await env.run(B.setRateAuthority(env.admin.publicKey, PublicKey.default), [env.admin]), "InvalidParam");
  const r = await env.run(B.setRateAuthority(env.admin.publicKey, oracle2.publicKey), [env.admin]);
  expectOk(r);
  assert.equal(events(r.logs)[0].name, "rateAuthoritySet");
  env.warp(60);
  expectFail(await env.setRate(2_600_000), "Unauthorized"); // old oracle key revoked
  expectOk(await env.setRate(2_600_000, oracle2));
  // admin transfer: propose -> only the proposed key accepts
  const admin2 = env.wallet();
  expectFail(await env.run(B.transferAdmin(evil.publicKey, evil.publicKey), [evil]), "Unauthorized");
  expectFail(await env.run(B.acceptAdmin(admin2.publicKey), [admin2]), "NotPendingAdmin"); // nothing proposed
  expectOk(await env.run(B.transferAdmin(env.admin.publicKey, admin2.publicKey), [env.admin]));
  assert.equal(env.config().pendingAdmin.toBase58(), admin2.publicKey.toBase58());
  expectFail(await env.run(B.acceptAdmin(evil.publicKey), [evil]), "NotPendingAdmin");
  const a = await env.run(B.acceptAdmin(admin2.publicKey), [admin2]);
  expectOk(a);
  assert.equal(events(a.logs)[0].name, "adminChanged");
  const c = env.config();
  assert.equal(c.admin.toBase58(), admin2.publicKey.toBase58());
  assert.equal(c.pendingAdmin.toBase58(), PublicKey.default.toBase58());
  const upd = (who) => env.run(B.updateConfig(who.publicKey, env.treasury, { fareBsCents: 23_000, feeBps: 100, maxRateAgeS: 3600 }), [who]);
  expectFail(await upd(env.admin), "Unauthorized");
  expectOk(await upd(admin2));
});

// ── 5 (LOW) treasury != vault / Config-owned account ──
test("F5 treasury: never the vault nor a token account owned by the Config PDA (init and update)", async () => {
  {
    const env = bare();
    env.setUpgradeAuthority(env.admin.publicKey);
    // At init the vault does not exist yet: Anchor refuses treasury = vault as AccountNotInitialized before our
    // InvalidTreasury check runs. Either refusal is the security property (no config is created).
    const r = env.send([await initIx(env, env.admin, { treasury: C.VAULT })], [env.admin]);
    expectFail(r);
    assert.match(r.logs.join("\n") + "\n" + r.err, /InvalidTreasury|AccountNotInitialized/);
    const cfgOwned = env.tokenAccount(C.CONFIG);
    expectFail(env.send([await initIx(env, env.admin, { treasury: cfgOwned })], [env.admin]), "InvalidTreasury");
  }
  const env = await new Env().setup();
  const upd = (treasury) => env.run(B.updateConfig(env.admin.publicKey, treasury, { fareBsCents: 22_000, feeBps: 100, maxRateAgeS: 3600 }), [env.admin]);
  expectFail(await upd(C.VAULT), "InvalidTreasury");
  expectFail(await upd(env.tokenAccount(C.CONFIG)), "InvalidTreasury");
  const t2 = env.tokenAccount(env.wallet().publicKey);
  expectOk(await upd(t2));
  assert.equal(env.config().treasury.toBase58(), t2.toBase58());
});

// ── 7 (LOW) init_config front-running ──
test("F7 init_config: only the program upgrade authority", async () => {
  const env = bare();
  const attacker = env.wallet();
  env.setUpgradeAuthority(env.admin.publicKey);
  expectFail(env.send([await initIx(env, attacker)], [attacker]), "NotUpgradeAuthority");
  // a fake ProgramData account is refused
  const fake = env.tokenAccount(attacker.publicKey);
  expectFail(env.send([await initIx(env, attacker, { programData: fake })], [attacker]));
  // immutable program (no upgrade authority): nobody can init
  env.setUpgradeAuthority(null);
  expectFail(env.send([await initIx(env, env.admin)], [env.admin]), "NotUpgradeAuthority");
  env.setUpgradeAuthority(env.admin.publicKey);
  expectOk(env.send([await initIx(env, env.admin)], [env.admin]));
  assert.equal(env.config().admin.toBase58(), env.admin.publicKey.toBase58());
});

// ── 8 (LOW) idempotency ──
test("F8 credit_pack: a retried rail_ref credits nothing (receipt PDA); zero ref refused", async () => {
  const env = await new Env().setup();
  const op = env.user(50n * USDC);
  const rider = env.wallet();
  expectOk(await env.run(B.setRailOperators(env.admin.publicKey, [op.kp.publicKey]), [env.admin]));
  const credit = (ref) => env.run(B.creditPack(op.kp.publicKey, op.ta, C.KIND_SOLANA, rider.publicKey, 2, ref), [op.kp]);
  expectOk(await credit("pm-ref-123"));
  const before = env.bal(op.ta);
  expectFail(await credit("pm-ref-123"), "already in use");
  assert.equal(env.bal(op.ta), before);
  assert.equal(env.pass(C.farePassPda(C.KIND_SOLANA, rider.publicKey)).faresRemaining.toString(), "2");
  assert.equal(env.exists(C.railReceiptPda(op.kp.publicKey, "pm-ref-123")), true);
  expectOk(await credit("pm-ref-124"));
  expectFail(await credit(""), "InvalidParam");
  assert.equal(env.pass(C.farePassPda(C.KIND_SOLANA, rider.publicKey)).faresRemaining.toString(), "4");
});

test("F8 sms_pay_fare: a retried fare_ref is refused (ring of the last 4); zero ref refused", async () => {
  const env = await new Env().setup();
  const u = await env.driverUnit();
  const rider = env.user(50n * USDC);
  expectOk(await env.buy(rider, C.KIND_SOLANA, rider.kp.publicKey, 20));
  const backend = env.wallet();
  const pass = C.farePassPda(C.KIND_SOLANA, rider.kp.publicKey);
  expectOk(await env.run(B.setSmsDelegate(rider.kp.publicKey, backend.publicKey, 20), [rider.kp]));
  const sms = (ref) => env.run(B.smsPayFare(backend.publicKey, pass, u.name, u.ta, env.treasury, 1, ref), [backend]);
  expectOk(await sms("sms-A"));
  expectFail(await sms("sms-A"), "DuplicateFareRef");
  expectFail(await sms(""), "InvalidParam");
  for (const r of ["sms-B", "sms-C", "sms-D"]) expectOk(await sms(r));
  expectFail(await sms("sms-B"), "DuplicateFareRef");
  expectOk(await sms("sms-E")); // pushes sms-A out of the ring (window = 4 recent refs)
  assert.equal(env.pass(pass).faresRemaining.toString(), "15");
});
