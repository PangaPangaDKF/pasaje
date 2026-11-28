// In-memory rate limits (per IP, per user pubkey) and the relayer's own daily SOL budget.
// State is lost on restart: the on-chain GasPool daily cap is the hard backstop (see README).

export class SlidingWindow {
  constructor(max, windowMs, now = Date.now) {
    this.max = max;
    this.windowMs = windowMs;
    this.now = now;
    this.hits = new Map();
  }
  /** Records a hit for `key`; returns false (and records nothing) when the key is over its limit. */
  take(key) {
    const t = this.now();
    const list = (this.hits.get(key) ?? []).filter((x) => t - x < this.windowMs);
    if (list.length >= this.max) {
      this.hits.set(key, list);
      return false;
    }
    list.push(t);
    this.hits.set(key, list);
    if (this.hits.size > 50_000) this.#gc(t);
    return true;
  }
  #gc(t) {
    for (const [k, v] of this.hits) if (!v.some((x) => t - x < this.windowMs)) this.hits.delete(k);
  }
}

export class DailyBudget {
  constructor(lamportsPerDay, now = Date.now) {
    this.limit = lamportsPerDay;
    this.now = now;
    this.day = this.#today();
    this.spent = 0;
  }
  #today() { return Math.floor(this.now() / 86_400_000); }
  #roll() {
    const d = this.#today();
    if (d !== this.day) { this.day = d; this.spent = 0; }
  }
  canSpend(lamports) { this.#roll(); return this.spent + lamports <= this.limit; }
  spend(lamports) { this.#roll(); this.spent += lamports; }
  left() { this.#roll(); return Math.max(0, this.limit - this.spent); }
}

/**
 * Global SOL circuit breaker. Trips (and stays open for `cooldownMs`) when, inside `windowMs`,
 * the fees the relayer committed exceed `maxSpendLamports`, or its balance fell more than
 * `maxDropLamports` below the highest balance seen (catches spend we did not account for).
 */
export class CircuitBreaker {
  constructor({ maxSpendLamports, maxDropLamports, windowMs, cooldownMs }, now = Date.now) {
    Object.assign(this, { maxSpendLamports, maxDropLamports, windowMs, cooldownMs, now });
    this.spends = []; // [t, lamports]
    this.balances = []; // [t, lamports]
    this.openUntil = 0;
  }
  #prune(t) {
    this.spends = this.spends.filter(([x]) => t - x < this.windowMs);
    this.balances = this.balances.filter(([x]) => t - x < this.windowMs);
  }
  #trip(t) { this.openUntil = t + this.cooldownMs; }
  isOpen() { return this.now() < this.openUntil; }
  spentInWindow() { this.#prune(this.now()); return this.spends.reduce((s, [, l]) => s + l, 0); }
  /** True when `lamports` more would stay under the window cap (trips the breaker otherwise). */
  allows(lamports) {
    const t = this.now();
    if (this.isOpen()) return false;
    if (this.spentInWindow() + lamports > this.maxSpendLamports) { this.#trip(t); return false; }
    return true;
  }
  record(lamports) { this.spends.push([this.now(), lamports]); }
  /** Feeds the current relayer balance; returns false (and trips) on a drop above the cap. */
  observeBalance(lamports) {
    const t = this.now();
    this.#prune(t);
    this.balances.push([t, lamports]);
    const peak = Math.max(...this.balances.map(([, b]) => b));
    if (peak - lamports > this.maxDropLamports) { this.#trip(t); return false; }
    return !this.isOpen();
  }
}

/** Counts failures per key (user pubkey or IP); `maxFailures` inside `windowMs` bans the key for `banMs`. */
export class FailureBan {
  constructor({ maxFailures, windowMs, banMs }, now = Date.now) {
    Object.assign(this, { maxFailures, windowMs, banMs, now });
    this.fails = new Map();
    this.bannedUntil = new Map();
  }
  isBanned(key) {
    const until = this.bannedUntil.get(key);
    if (until === undefined) return false;
    if (this.now() < until) return true;
    this.bannedUntil.delete(key);
    return false;
  }
  fail(key) {
    const t = this.now();
    const list = (this.fails.get(key) ?? []).filter((x) => t - x < this.windowMs);
    list.push(t);
    if (list.length >= this.maxFailures) {
      this.bannedUntil.set(key, t + this.banMs);
      this.fails.delete(key);
    } else {
      this.fails.set(key, list);
    }
    if (this.fails.size > 50_000) for (const [k, v] of this.fails) if (!v.some((x) => t - x < this.windowMs)) this.fails.delete(k);
  }
}
