import test from "node:test";
import assert from "node:assert/strict";
import { parseUnitFromQr, unitFromSlug, unitSlug, payUrl } from "../lib/unit.ts";

test("driver QR URL round-trips to the unit name", () => {
  const url = payUrl("https://pasaje.app/", "Unidad 14");
  assert.equal(url, "https://pasaje.app/pagar/14");
  assert.equal(parseUnitFromQr(url), "Unidad 14");
});

test("QR parsing accepts any host, trailing slash, query and typed forms", () => {
  assert.equal(parseUnitFromQr("http://192.168.1.5:3000/pagar/14/"), "Unidad 14");
  assert.equal(parseUnitFromQr("https://otra.app/pagar/14?x=1#y"), "Unidad 14");
  assert.equal(parseUnitFromQr("/pagar/ruta-este-3"), "ruta este 3");
  assert.equal(parseUnitFromQr("  Unidad 14 "), "unidad 14");
  assert.equal(parseUnitFromQr("14"), "Unidad 14");
  assert.equal(parseUnitFromQr("unidad-14"), "unidad 14");
  assert.equal(parseUnitFromQr("14b"), "Unidad 14B");
});

test("QR parsing refuses junk, other paths, other schemes and over-long names", () => {
  assert.equal(parseUnitFromQr(""), null);
  assert.equal(parseUnitFromQr("https://pasaje.app/chofer/14"), null);
  assert.equal(parseUnitFromQr("https://pasaje.app/"), null);
  assert.equal(parseUnitFromQr("javascript:alert(1)"), null);
  assert.equal(parseUnitFromQr("solana:abc"), null);
  assert.equal(parseUnitFromQr("!!!"), null);
  assert.equal(parseUnitFromQr(`https://x.app/pagar/${"a".repeat(40)}`), null);
  assert.equal(unitFromSlug("%E0%A4%A"), null); // broken percent-encoding
});

test("slugs: Unidad N -> N, other names -> dashed normalized", () => {
  assert.equal(unitSlug("Unidad 14"), "14");
  assert.equal(unitSlug("Ruta Éste 3"), "ruta-este-3");
  assert.equal(unitFromSlug(unitSlug("Ruta Éste 3")), "ruta este 3");
});
