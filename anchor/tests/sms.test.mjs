// SMS delegate (kind-0 owner) + gas pool (copied from pago_local, F6 day rule).
import test from "node:test";
import assert from "node:assert/strict";
import { Env, B, C, USDC, DAY, LAMPORTS_PER_SOL, events, expectOk, expectFail } from "./helpers.mjs";

async function smsSetup(max = 3) {
  const env = await new Env().setup();
  const u = await env.driverUnit();
  const rider = env.user(50n * USDC);
  expectOk(await env.buy(rider, C.KIND_SOLANA, rider.kp.publicKey, 20));
  const backend = env.wallet();
  const pass = C.farePassPda(C.KIND_SOLANA, rider.kp.publicKey);
  expectOk(await env.run(B.setSmsDelegate(rider.kp.publicKey, backend.publicKey, max), [rider.kp]));
  let seq = 0; // each SMS fare has its own fare_ref (same ref = retry, refused)
  const sms = (n, who = backend) => env.run(B.smsPayFare(who.publicKey, pass, u.name, u.ta, env.treasury, n, `sms-${seq++}`), [who]);
  return { env, u, rider, backend, pass, sms };
}

test("sms: delegate pays within the daily cap; FarePaid; cap resets on a strictly newer day", async () => {
  const { env, u, pass, sms } = await smsSetup(3);
  const r = await sms(2);
  expectOk(r);
  assert.equal(events(r.logs).find((x) => x.name === "farePaid").data.fares, 2);
  assert.equal(env.bal(u.ta) + env.bal(env.treasury), 2n * 880_000n);
  expectOk(await sms(1));
  expectFail(await sms(1), "OverSmsDailyCap");
  env.warp(DAY);
  expectOk(await sms(3));
  expectFail(await sms(1), "OverSmsDailyCap");
  assert.equal(env.pass(pass).faresRemaining.toString(), "14");
});

test("sms attack: non-delegate, day rollback does not reset the cap", async () => {
  const { env, rider, sms } = await smsSetup(3);
  const evil = env.wallet();
  expectFail(await sms(1, evil), "NotSmsDelegate");
  // owner itself is not the delegate either
  expectFail(await sms(1, rider.kp), "NotSmsDelegate");
  env.warp(DAY);           // day d+1
  expectOk(await sms(3));  // cap used on d+1
  env.warp(-DAY);          // validator clock steps back to day d
  expectFail(await sms(1), "OverSmsDailyCap");
  env.warp(-DAY);          // further back
  expectFail(await sms(1), "OverSmsDailyCap");
});

test("sms: set/revoke rules (owner only sets; owner or delegate revokes; caps validated)", async () => {
  const { env, rider, backend, pass, sms } = await smsSetup(3);
  const evil = env.wallet();
  // evil cannot set a delegate on the rider's pass (PDA bound to the signer: evil has no pass)
  expectFail(await env.run(B.setSmsDelegate(evil.publicKey, evil.publicKey, 5), [evil]), "AccountNotInitialized");
  expectFail(await env.run(B.setSmsDelegate(rider.kp.publicKey, backend.publicKey, 21), [rider.kp]), "InvalidParam");
  expectFail(await env.run(B.setSmsDelegate(rider.kp.publicKey, backend.publicKey, 0), [rider.kp]), "InvalidParam");
  expectFail(await env.run(B.revokeSmsDelegate(evil.publicKey, pass), [evil]), "Unauthorized");
  // the delegate resigns
  let r = await env.run(B.revokeSmsDelegate(backend.publicKey, pass), [backend]);
  expectOk(r);
  assert.equal(events(r.logs)[0].name, "smsDelegateRevoked");
  expectFail(await sms(1), "NotSmsDelegate");
  // re-set the same day: the used counter is kept (no cap reset by re-delegating)
  expectOk(await env.run(B.setSmsDelegate(rider.kp.publicKey, backend.publicKey, 2), [rider.kp]));
  expectOk(await sms(2));
  expectOk(await env.run(B.setSmsDelegate(rider.kp.publicKey, backend.publicKey, 2), [rider.kp]));
  expectFail(await sms(1), "OverSmsDailyCap");
  // owner revokes
  r = await env.run(B.revokeSmsDelegate(rider.kp.publicKey, pass), [rider.kp]);
  expectOk(r);
  assert.equal(env.pass(pass).smsDelegate.toBase58(), "11111111111111111111111111111111");
});

test("gas pool: whitelisted relayer refills under the daily cap and never below rent", async () => {
  const env = await new Env().setup();
  const relayer = env.wallet(1);
  const cap = LAMPORTS_PER_SOL;
  expectOk(await env.run(B.initGasPool(env.admin.publicKey, cap), [env.admin]));
  expectFail(await env.run(B.setRelayers(relayer.publicKey, [relayer.publicKey], cap), [relayer]), "Unauthorized");
  expectOk(await env.run(B.setRelayers(env.admin.publicKey, [relayer.publicKey], cap), [env.admin]));
  expectOk(await env.run(B.fundGasPool(env.admin.publicKey, 2 * LAMPORTS_PER_SOL), [env.admin]));
  const before = env.lamports(relayer.publicKey);
  expectOk(await env.run(B.refillRelayer(relayer.publicKey, 0.6 * LAMPORTS_PER_SOL), [relayer]));
  assert.ok(env.lamports(relayer.publicKey) > before);
  expectFail(await env.run(B.refillRelayer(relayer.publicKey, 0.5 * LAMPORTS_PER_SOL), [relayer]), "OverDailyCap");
  const evil = env.wallet(1);
  expectFail(await env.run(B.refillRelayer(evil.publicKey, 1000), [evil]), "NotRelayer");
  env.warp(DAY);
  expectOk(await env.run(B.refillRelayer(relayer.publicKey, 0.9 * LAMPORTS_PER_SOL), [relayer]));
  env.warp(DAY);
  // pool now holds ~0.5 SOL + rent: asking 0.6 would dip into rent
  expectFail(await env.run(B.refillRelayer(relayer.publicKey, 0.6 * LAMPORTS_PER_SOL), [relayer]), "PoolEmpty");
});
