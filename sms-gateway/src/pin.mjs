// PIN storage: scrypt (N=2^15, r=8, p=1) with a per-user 16-byte salt; never the raw PIN. Lockout after 5 failures
// with exponential backoff (1, 2, 4, 8 ... minutes, capped at 24 h); the lock is checked BEFORE any code or PIN is
// evaluated, so a locked phone gives an attacker no oracle at all.
import { scryptSync, randomBytes, timingSafeEqual } from 'node:crypto';

const PARAMS = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export const MAX_FAILURES = 5;
export const BASE_LOCK_SEC = 60;
export const MAX_LOCK_SEC = 24 * 3600;

export function validPin(pin) { return /^\d{4,6}$/.test(String(pin)) && !/^(\d)\1+$/.test(String(pin)) && !['1234', '123456', '0000'].includes(String(pin)); }

export function hashPin(pin, salt = randomBytes(16)) {
  const h = scryptSync(String(pin), salt, 32, PARAMS);
  return { alg: 'scrypt-n15-r8-p1', salt: salt.toString('base64'), hash: h.toString('base64') };
}

export function checkPin(pin, rec) {
  if (!rec || !/^\d{4,6}$/.test(String(pin))) return false;
  const h = scryptSync(String(pin), Buffer.from(rec.salt, 'base64'), 32, PARAMS);
  return timingSafeEqual(h, Buffer.from(rec.hash, 'base64'));
}

// guard = { failures, lockouts, lockedUntil } stored per rider
export function isLocked(guard, nowSec) { return (guard?.lockedUntil || 0) > nowSec; }

export function registerFailure(guard, nowSec) {
  const g = { failures: 0, lockouts: 0, lockedUntil: 0, ...guard };
  g.failures += 1;
  if (g.failures >= MAX_FAILURES) {
    g.lockedUntil = nowSec + Math.min(MAX_LOCK_SEC, BASE_LOCK_SEC * 2 ** g.lockouts);
    g.lockouts += 1; g.failures = 0;
  }
  return g;
}

export function registerSuccess(guard) { return { failures: 0, lockouts: guard?.lockouts ? Math.max(0, guard.lockouts - 1) : 0, lockedUntil: 0 }; }
