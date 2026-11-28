import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createClaims } from "../claims.mjs";

test("claims: once per wallet, persisted across restarts", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "claims-")), "claims.json");
  const a = createClaims({ file });
  assert.equal(a.check("W1"), null);
  a.record("W1", { usdc: "4,00", sol: 0.01 });
  assert.equal(a.check("W1").code, "ALREADY_CLAIMED");
  const b = createClaims({ file });
  assert.equal(b.check("W1").code, "ALREADY_CLAIMED", "survives a restart");
  assert.equal(b.check("W2"), null);
});

test("claims: global daily cap, resets the next day", () => {
  let t = Date.parse("2026-11-28T10:00:00Z");
  const c = createClaims({ maxPerDay: 2, nowMs: () => t });
  c.record("A", {}); c.record("B", {});
  assert.equal(c.check("C").code, "DAILY_CAP");
  t += 86_400_000;
  assert.equal(c.check("C"), null);
});
