import test from "node:test";
import assert from "node:assert/strict";
import { rateLine, newAlerts, alertButtonText, type RateAlert } from "../lib/rate.ts";

const side = (v: number, t: string) => ({ bs_per_usd: v, texto: t, updated_at: null });
const a = (at: string): RateAlert => ({ at, fuente: "mercado", direction: "sube", change_pct: 2.5, text: "x" });

test("rateLine: market + BCV in Venezuelan format, null without data", () => {
  assert.equal(rateLine({ oficial: side(926.36, "926,36 Bs"), mercado: side(1087.65, "1.087,65 Bs") }), "Dólar hoy: 1.087,65 Bs · BCV 926,36 Bs");
  assert.equal(rateLine(null), null);
});

test("newAlerts: first time shows only the newest; then only newer ones", () => {
  const inbox = [a("2026-11-28T03:00:00Z"), a("2026-11-28T02:00:00Z")];
  assert.equal(newAlerts(inbox, null).length, 1);
  assert.equal(newAlerts(inbox, "2026-11-28T02:00:00Z").length, 1);
  assert.equal(newAlerts(inbox, "2026-11-28T03:00:00Z").length, 0);
  assert.deepEqual(newAlerts([], null), []);
});

test("alertButtonText: Spanish, shows the threshold when active", () => {
  assert.match(alertButtonText(null), /Avísame/);
  assert.match(alertButtonText({ owner: "o", pct: 2.5, fuente: "mercado", baseline: 1, inbox: [] }), /±2,5 %/);
});
