import { test } from "node:test";
import assert from "node:assert/strict";
import { redact, detectSecret, shortOwner } from "../src/redact.mjs";
import { loadKb, parseMarkdown } from "../src/kb.mjs";

test("redact masks phones, e-mails, cédulas, long numbers, names, addresses, links", () => {
  const s = redact("me llamo Carlos Pérez, mi tlf es 0414-123.45.67, correo carlos@mail.com, cédula V-12.345.678, ref 99887766, vivo en Petare calle 3. ver https://x.co/a");
  for (const leak of ["Carlos", "Pérez", "0414", "carlos@mail.com", "12.345.678", "99887766", "Petare calle 3", "https://x.co/a"]) assert.ok(!s.includes(leak), `${leak} leaked: ${s}`);
  for (const tag of ["[nombre]", "[tel]", "[correo]", "[cedula]", "[num]", "[dirección]", "[enlace]"]) assert.ok(s.includes(tag), `${tag} missing: ${s}`);
});

test("redact keeps fares, unit names and short numbers; shortens wallet addresses", () => {
  const owner = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
  const s = redact(`pagué 2 pasajes en la Unidad 14 a las 7:30 con ${owner} y 0x52908400098527886E0F7030069857D2E4169EE7`);
  assert.match(s, /2 pasajes en la Unidad 14 a las 7:30/);
  assert.ok(!s.includes(owner));
  assert.match(s, /7xKX…gAsU/);
  assert.match(s, /0x5290…9EE7/);
  assert.equal(shortOwner(owner), "7xKX…gAsU");
});

test("redact drops a whole message that carries a secret", () => {
  assert.equal(redact("mi semilla: abandon ability able about above absent absorb abstract absurd abuse access accident"), "[secreto omitido]");
  assert.equal(redact(`clave ${"f".repeat(64)}`), "[secreto omitido]");
});

test("detectSecret does not flag public addresses or normal Spanish", () => {
  assert.equal(detectSecret("7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU"), null);
  assert.equal(detectSecret("0x52908400098527886E0F7030069857D2E4169EE7"), null);
  assert.equal(detectSecret("cuantos pasajes me quedan para ir de petare a chacao manana en la tarde con mi hermana"), null);
  assert.equal(detectSecret("¿me van a pedir mi pin?"), null);
});

test("KB loads every markdown entry and parses sections", () => {
  const kb = loadKb();
  assert.ok(kb.entries.length >= 25, `entries: ${kb.entries.length}`);
  assert.ok(kb.entries.every((e) => e.title && e.text));
  const e = parseMarkdown("x.md", "# T\n\n## ¿Uno?\nuno\n\n## ¿Dos?\ndos\n");
  assert.deepEqual(e.map((x) => [x.id, x.title, x.text]), [["x#1", "¿Uno?", "uno"], ["x#2", "¿Dos?", "dos"]]);
});

test("KB refuses to guess on unrelated text", () => {
  const kb = loadKb();
  assert.equal(kb.best("el gato de mi vecina tiene ojos verdes"), null);
  assert.equal(kb.best(""), null);
  assert.equal(kb.best("¿el chofer puede falsificar un pago?").id, "sin-internet#3");
});
