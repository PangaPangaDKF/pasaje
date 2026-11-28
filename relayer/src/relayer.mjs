// Pasaje relayer core (copied from pago-local/relayer, hardening kept): validate -> limits -> blockhash -> sign as fee payer -> simulate -> send.
// `chain` is an adapter (RPC in production, LiteSVM in tests):
//   isBlockhashValid(b58) -> bool, simulate(bytes) -> {err, logs}, send(bytes) -> signature,
//   getBalance(pubkey) -> lamports, getAccount(pubkey) -> {lamports, data} | null,
//   rentExempt(size) -> lamports, latestBlockhash() -> b58, nowS() -> unix seconds.
import { TransactionMessage, VersionedTransaction, PublicKey } from "@solana/web3.js";
import { inspectTransaction, RelayError, DEFAULT_RULES } from "./validate.mjs";
import { SlidingWindow, DailyBudget, CircuitBreaker, FailureBan } from "./limits.mjs";
import { decodeGasPool, planRefill, refillRelayerIx } from "./gaspool.mjs";
import { GAS_POOL, FARE_PASS_SIZE, PROGRAM_ID, NONCE_ACCOUNT_SIZE } from "./constants.mjs";
import { nonceStore as memoryNonceStore, setupNonces, readSlots, parseNonce } from "./nonces.mjs";

export const DEFAULT_LIMITS = Object.freeze({
  perIpPerMin: 30,
  perUserPerMin: 6,
  perUserPerDay: 100,
  // fees + FarePass rents sponsored (one rent ~0.0018 SOL per NEW pass, at most maxRentSponsorsPerDay)
  dailyBudgetLamports: 100_000_000, // 0.1 SOL/day
  maxRentSponsorsPerDay: 40,
  refillThresholdLamports: 10_000_000, // refill below 0.01 SOL
  refillTargetLamports: 30_000_000, // refill up to 0.03 SOL (bounded by the on-chain daily cap)
  // global circuit breaker (review finding 1): pause all relaying for `breakerCooldownMs` when
  // fees committed in the last `breakerWindowMs` pass the cap, or the balance drops more than allowed
  breakerWindowMs: 3_600_000,
  maxSpendPerWindowLamports: 30_000_000, // 0.03 SOL/hour (fees + a few new-pass rents)
  maxBalanceDropLamports: 40_000_000, // 0.04 SOL below the hour's peak (refills raise the peak)
  breakerCooldownMs: 600_000,
  // failed simulations / failed sends: N inside the window ban that user AND that IP for a while
  maxSimFailures: 5,
  failWindowMs: 600_000,
  banMs: 900_000,
});

export function createRelayer({ keypair, chain, rules = DEFAULT_RULES, limits = DEFAULT_LIMITS, cluster = "devnet", now = Date.now, nonces = memoryNonceStore() }) {
  limits = { ...DEFAULT_LIMITS, ...limits };
  rules = { ...DEFAULT_RULES, ...rules };
  const relayer = keypair.publicKey;
  const ipLimit = new SlidingWindow(limits.perIpPerMin, 60_000, now);
  const userMin = new SlidingWindow(limits.perUserPerMin, 60_000, now);
  const userDay = new SlidingWindow(limits.perUserPerDay, 86_400_000, now);
  const budget = new DailyBudget(limits.dailyBudgetLamports, now);
  const breaker = new CircuitBreaker({
    maxSpendLamports: limits.maxSpendPerWindowLamports, maxDropLamports: limits.maxBalanceDropLamports,
    windowMs: limits.breakerWindowMs, cooldownMs: limits.breakerCooldownMs,
  }, now);
  const bans = new FailureBan({ maxFailures: limits.maxSimFailures, windowMs: limits.failWindowMs, banMs: limits.banMs }, now);
  const banned = () => new RelayError("TEMP_BANNED", "too many failed transactions, try again later", 429);
  const circuitOpen = () => new RelayError("CIRCUIT_OPEN", "relayer paused: spending above the safety limit, try later", 503);
  const explorer = (sig) => `https://explorer.solana.com/tx/${sig}?cluster=${cluster}`; // localnet: "custom&customUrl=http://127.0.0.1:8899"
  const rentDay = new SlidingWindow(limits.maxRentSponsorsPerDay, 86_400_000, now);
  const pendingPasses = new Set(); // passes with a rent-sponsored buy in flight (no double rent)
  let passRent = rules.passRentLamports ?? null;
  const effectiveRules = async () => {
    if (passRent == null) passRent = await chain.rentExempt(FARE_PASS_SIZE);
    return { ...rules, passRentLamports: passRent, nonceOwners: nonces.owners() };
  };
  let refilling = null;

  async function relay(txBase64, ip = "unknown") {
    if (bans.isBanned(`ip:${ip}`)) throw banned();
    if (!ipLimit.take(ip)) throw new RelayError("RATE_LIMITED", "too many requests from this IP", 429);
    if (typeof txBase64 !== "string" || txBase64.length > Math.ceil((rules.maxTxBytes * 4) / 3) + 4) {
      throw new RelayError("TOO_LARGE", "tx missing or larger than the limit");
    }
    const bytes = new Uint8Array(Buffer.from(txBase64, "base64"));
    const info = inspectTransaction(bytes, relayer, await effectiveRules());
    if (info.users.some((u) => bans.isBanned(`user:${u}`))) throw banned();
    const failed = () => { bans.fail(`ip:${ip}`); for (const u of info.users) bans.fail(`user:${u}`); };
    for (const u of info.users) {
      if (!userMin.take(u) || !userDay.take(u)) throw new RelayError("RATE_LIMITED", `too many requests for ${u}`, 429);
    }
    const rent = info.rentSponsor?.lamports ?? 0;
    const cost = info.feeLamports + rent;
    if (info.rentSponsor) {
      const { pass, user } = info.rentSponsor;
      if (pendingPasses.has(pass)) throw new RelayError("RENT_SPONSOR", "a sponsored first purchase for this pass is already in flight", 409);
      if (await chain.getAccount(pass)) throw new RelayError("RENT_SPONSOR", "the pass already exists: buy without the rent transfer");
      if ((await chain.getBalance(user)) !== 0) throw new RelayError("RENT_SPONSOR", "rent is only sponsored for a payer with 0 SOL");
      if (!rentDay.take("rent")) throw new RelayError("OVER_BUDGET", "daily limit of sponsored new passes reached, try tomorrow", 503);
      pendingPasses.add(pass);
    }
    try {
      return await commit(info, cost, failed);
    } finally {
      if (info.rentSponsor) pendingPasses.delete(info.rentSponsor.pass);
    }
  }

  async function commit(info, cost, failed) {
    if (!budget.canSpend(cost)) throw new RelayError("OVER_BUDGET", "relayer daily budget exhausted, try tomorrow", 503);
    if (!breaker.observeBalance(await chain.getBalance(relayer)) || !breaker.allows(cost)) throw circuitOpen();
    if (info.nonceFlow) {
      // durable nonce: the "blockhash" is the nonce value; it must be the CURRENT value and the relayer the authority
      const n = parseNonce(await chain.getAccount(new PublicKey(info.nonceFlow.nonce)));
      if (!n || n.authority !== relayer.toBase58()) throw new RelayError("NONCE", "nonce account missing or not controlled by this relayer");
      if (n.value !== info.blockhash) throw new RelayError("NONCE_USED", "this offline slot was already used or refreshed: refresh online and sign again", 409);
    } else if (!(await chain.isBlockhashValid(info.blockhash))) {
      throw new RelayError("STALE_BLOCKHASH", "recent blockhash expired: rebuild and sign again");
    }
    // Sign, simulate WITH signature verification, and broadcast ourselves: the co-signed bytes never
    // leave this process (a client holding them could replay or race them).
    const tx = info.tx;
    tx.sign([keypair]);
    const wire = tx.serialize();
    const sim = await chain.simulate(wire);
    if (sim.err) {
      failed();
      const e = new RelayError("SIMULATION_FAILED", `simulation failed: ${JSON.stringify(sim.err)}`);
      e.logs = (sim.logs ?? []).slice(-8);
      throw e;
    }
    budget.spend(cost);
    breaker.record(cost);
    let signature;
    try {
      signature = await chain.send(wire);
    } catch (e) {
      if (e.signature) failed(); // landed and failed on-chain: the fee was paid
      throw e;
    }
    maybeRefill().catch(() => {}); // fire and forget; /health reports the state
    return { signature, explorer: explorer(signature), feeLamports: info.feeLamports, rentSponsoredLamports: info.rentSponsor?.lamports ?? 0, flows: info.flows };
  }

  async function poolState() {
    const acc = await chain.getAccount(GAS_POOL);
    if (!acc) return null;
    return { pool: decodeGasPool(acc.data), lamports: acc.lamports, rent: await chain.rentExempt(acc.data.length) };
  }

  /** Calls refill_relayer when the balance is under the threshold (one refill at a time). */
  async function maybeRefill() {
    if (refilling) return refilling;
    refilling = (async () => {
      const balance = await chain.getBalance(relayer);
      const st = await poolState();
      if (!st) return { refilled: 0, reason: "no GasPool" };
      if (!st.pool.relayers.some((r) => r.equals(relayer))) return { refilled: 0, reason: "relayer not in the on-chain list" };
      const amount = planRefill({
        balance, threshold: limits.refillThresholdLamports, target: limits.refillTargetLamports,
        pool: st.pool, poolLamports: st.lamports, poolRent: st.rent, nowS: await chain.nowS(),
      });
      if (!amount) return { refilled: 0, reason: balance >= limits.refillThresholdLamports ? "balance ok" : "cap or pool exhausted" };
      const msg = new TransactionMessage({
        payerKey: relayer, recentBlockhash: await chain.latestBlockhash(), instructions: [refillRelayerIx(relayer, amount)],
      }).compileToV0Message();
      const tx = new VersionedTransaction(msg);
      tx.sign([keypair]);
      const signature = await chain.send(tx.serialize());
      return { refilled: amount, signature, explorer: explorer(signature) };
    })();
    try { return await refilling; } finally { refilling = null; }
  }

  async function health() {
    const balance = await chain.getBalance(relayer);
    const st = await poolState().catch(() => null);
    const today = BigInt(Math.floor((await chain.nowS()) / 86_400));
    return {
      ok: true,
      relayer: relayer.toBase58(),
      cluster,
      balanceLamports: balance,
      budgetLeftLamports: budget.left(),
      circuitOpen: breaker.isOpen(),
      spentLastWindowLamports: breaker.spentInWindow(),
      dailyBudgetLamports: limits.dailyBudgetLamports,
      registered: st ? st.pool.relayers.some((r) => r.equals(relayer)) : false,
      gasPool: st && {
        address: GAS_POOL.toBase58(),
        lamports: st.lamports,
        dailyCapLamports: Number(st.pool.dailyCap),
        spentTodayLamports: today > st.pool.dayIndex ? 0 : Number(st.pool.spentToday),
      },
      refillThresholdLamports: limits.refillThresholdLamports,
      passRentLamports: passRent,
      program: PROGRAM_ID.toBase58(),
    };
  }

  /** Offline slots: create up to K durable-nonce accounts for `owner` (authority = relayer). Budgeted like fees. */
  const setupDay = new SlidingWindow(limits.maxNonceSetupsPerDay ?? 50, 86_400_000, now);
  async function nonceSetup(owner, k) {
    // budget + daily setup cap are charged INSIDE the per-owner lock, only for the slots actually missing
    const charge = async (missing) => {
      if (!setupDay.take("setup")) throw new RelayError("OVER_BUDGET", "daily limit of offline setups reached", 503);
      const cost = (await chain.rentExempt(NONCE_ACCOUNT_SIZE)) * missing;
      if (!budget.canSpend(cost)) throw new RelayError("OVER_BUDGET", "relayer daily budget exhausted, try tomorrow", 503);
      budget.spend(cost);
    };
    try { return await setupNonces({ keypair, chain, store: nonces, owner, k, charge }); }
    catch (e) { if (e instanceof RelayError) throw e; throw new RelayError("NONCE_SETUP_FAILED", e.message, 502); }
  }
  const nonceSlots = (owner) => readSlots({ chain, store: nonces, owner, relayer: relayer.toBase58() });

  return { relay, health, maybeRefill, nonceSetup, nonceSlots, publicKey: relayer };
}
