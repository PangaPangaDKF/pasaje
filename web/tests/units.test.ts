// "Elegir unidad" (no camera / camera failed): GET /units, searchable by unit number and by name.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { searchUnits, unitListFrom, type UnitChoice } from "../lib/units.ts";
import { pasajeApi } from "../lib/api.ts";
import { PasajeError } from "../lib/errors.ts";

const LIST: UnitChoice[] = [
  { name: "Unidad 140", route: "La Guaira–Caracas", active: true },
  { name: "Unidad 14", route: "Petare–Chacao", active: true },
  { name: "Unidad 3", route: "Catia–Silencio", active: true },
  { name: "Ruta Éste 3", route: "Palo Verde–Altamira", active: true },
  { name: "La Bandera Express", route: "La Bandera–El Valle", active: false },
];
const names = (l: UnitChoice[]) => l.map((u) => u.name);

test("search by unit NUMBER: exact number first, then prefixes; 'unidad 14' works too", () => {
  assert.deepEqual(names(searchUnits(LIST, "14")), ["Unidad 14", "Unidad 140"]);
  assert.deepEqual(names(searchUnits(LIST, " Unidad 14 ")), ["Unidad 14", "Unidad 140"]);
  assert.equal(searchUnits(LIST, "3")[0].name, "Unidad 3");
  assert.ok(names(searchUnits(LIST, "3")).includes("Ruta Éste 3"), "a named unit ending in 3 matches its number too");
  assert.deepEqual(names(searchUnits(LIST, "999")), []);
});

test("search by NAME: accents/case ignored, prefix and word matches, then route", () => {
  assert.deepEqual(names(searchUnits(LIST, "ruta este")), ["Ruta Éste 3"]);
  assert.deepEqual(names(searchUnits(LIST, "ÉSTE")), ["Ruta Éste 3"]);
  assert.deepEqual(names(searchUnits(LIST, "bandera")), ["La Bandera Express"]);
  assert.deepEqual(names(searchUnits(LIST, "express")), ["La Bandera Express"]);
  assert.deepEqual(names(searchUnits(LIST, "petare")), ["Unidad 14"], "route match");
  assert.deepEqual(names(searchUnits(LIST, "zzz")), []);
});

test("empty query lists every unit, naturally sorted", () => {
  assert.deepEqual(names(searchUnits(LIST, "")), ["La Bandera Express", "Ruta Éste 3", "Unidad 3", "Unidad 14", "Unidad 140"]);
});

test("GET /units body: array or {units}, junk and duplicates dropped, active kept", () => {
  assert.deepEqual(unitListFrom({ units: [{ name: "Unidad 14", route: "Petare–Chacao", active: true, driver: "D" }, { name: "unidad 14" }, { route: "x" }, null, { name: "  " }] }), [
    { name: "Unidad 14", route: "Petare–Chacao", active: true },
  ]);
  assert.deepEqual(unitListFrom([{ name: "Unidad 3", active: false }]), [{ name: "Unidad 3", active: false }]);
  assert.deepEqual(unitListFrom({ error: "x" }), []);
  assert.deepEqual(unitListFrom(null), []);
});

test("api.units() calls GET /units; 404 / offline stay honest errors (the picker then lets you type the unit)", async () => {
  const seen: string[] = [];
  const api = pasajeApi("http://api", async (url) => { seen.push(url); return new Response(JSON.stringify({ units: [{ name: "Unidad 14", route: "Petare–Chacao", active: true }] })); });
  assert.deepEqual(await api.units(), [{ name: "Unidad 14", route: "Petare–Chacao", active: true }]);
  assert.deepEqual(seen, ["http://api/units"]);
  await assert.rejects(pasajeApi("http://api", async () => new Response(JSON.stringify({ error: "NOT_FOUND" }), { status: 404 })).units(), (e: unknown) => e instanceof PasajeError && e.status === 404);
  await assert.rejects(pasajeApi("http://api", async () => { throw new TypeError("Failed to fetch"); }).units(), (e: unknown) => e instanceof PasajeError && e.kind === "offline");
});

test("scanner: no camera or camera failure opens 'Elegir unidad' with the searchable picker (rider mode)", () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const s = readFileSync(path.join(here, "../components/Scanner.tsx"), "utf8");
  assert.match(s, /if \(!navigator\.mediaDevices\?\.getUserMedia\) \{[\s\S]{0,120}setPicking\(true\)/, "no getUserMedia -> picker");
  assert.match(s, /hasCamera\(\)[\s\S]{0,200}setPicking\(true\)/, "no camera device -> picker");
  assert.match(s, /catch \(err\) \{[\s\S]{0,400}if \(unitMode\) setPicking\(true\)/, "camera start failure -> picker");
  assert.match(s, /Elegir unidad/);
  assert.match(s, /<UnitPicker onPick=\{pickUnit\} units=\{units\} \/>/);
  const p = readFileSync(path.join(here, "../components/UnitPicker.tsx"), "utf8");
  assert.match(p, /\.units\(\)/, "picker loads GET /units");
  assert.match(p, /searchUnits\(list, q\)/);
  assert.match(p, /Número o nombre de la unidad/);
});
