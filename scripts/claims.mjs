// Test kit claims (owner 2026-11-28): every connected wallet can claim ONCE a test kit = test USDC for 20 fares + a
// little SOL for fees. Persisted in $PSJ_DATA/claims.json (public addresses only). Global daily cap against drains.
import { existsSync, readFileSync, writeFileSync, renameSync } from "node:fs";

export function createClaims({ file = null, maxPerDay = 300, nowMs = Date.now } = {}) {
  const db = file && existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { claimed: {}, days: {} };
  const save = () => { if (!file) return; writeFileSync(file + ".tmp", JSON.stringify(db)); renameSync(file + ".tmp", file); };
  const day = () => new Date(nowMs()).toISOString().slice(0, 10);
  return {
    get: (owner) => db.claimed[owner] ?? null,
    /** null = allowed; otherwise { code, message } in Spanish. */
    check(owner) {
      if (db.claimed[owner]) return { code: "ALREADY_CLAIMED", message: "Esta billetera ya reclamó su kit de prueba." };
      if ((db.days[day()] ?? 0) >= maxPerDay) return { code: "DAILY_CAP", message: "Se acabaron los kits de prueba de hoy. Intenta mañana." };
      return null;
    },
    record(owner, rec) {
      db.claimed[owner] = { ...rec, at: new Date(nowMs()).toISOString() };
      db.days[day()] = (db.days[day()] ?? 0) + 1;
      save();
      return db.claimed[owner];
    },
  };
}
