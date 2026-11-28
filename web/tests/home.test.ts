// Rider home = the owner's 5 big buttons, in order (UI SPEC 2026-11-28). HomeMenu.tsx is transpiled with TypeScript
// and rendered with react-dom/server, so the test reads the REAL markup, not a copy of the labels.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement, type FunctionComponent } from "react";
import { HOME_ACTIONS, consultaText, homeLabel } from "../lib/home.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.resolve(here, "..");
const src = (p: string) => readFileSync(path.join(web, p), "utf8");
const LABELS = ["Pagar pasaje", "Consultar pasajes", "Preparar pago sin internet", "Pagar sin internet", "Comprar plan"];

async function renderHomeMenu(): Promise<string> {
  const out = ts.transpileModule(src("components/HomeMenu.tsx"), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const req = createRequire(path.join(web, "package.json"));
  const code = out
    .replace(/from\s+["']\.\.\/lib\/home\.ts["']/, `from ${JSON.stringify(pathToFileURL(path.join(web, "lib/home.ts")).href)}`)
    .replace(/from\s+["']react\/jsx-runtime["']/, `from ${JSON.stringify(pathToFileURL(req.resolve("react/jsx-runtime")).href)}`);
  assert.doesNotMatch(code, /from\s+["'](?!file:)/, "HomeMenu must only import lib/home.ts and the JSX runtime");
  const dir = mkdtempSync(path.join(tmpdir(), "pasaje-home-"));
  try {
    const file = path.join(dir, "HomeMenu.mjs");
    writeFileSync(file, code);
    const { HomeMenu } = (await import(pathToFileURL(file).href)) as { HomeMenu: FunctionComponent<{ onPick: (id: string) => void }> };
    return renderToStaticMarkup(createElement(HomeMenu, { onPick: () => {} }));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("home actions: exactly the owner's 5, in order, Spanish labels", () => {
  assert.deepEqual(HOME_ACTIONS.map((a) => a.label), LABELS);
  assert.deepEqual(HOME_ACTIONS.map((a) => a.id), ["pagar", "consultar", "preparar", "sin-internet", "comprar"]);
  assert.equal(homeLabel("comprar"), "Comprar plan");
  assert.match(HOME_ACTIONS[4].hint, /5 USDC = 25 pasajes/);
});

test("HomeMenu renders exactly 5 buttons, in order, and nothing else clickable", async () => {
  const html = await renderHomeMenu();
  const buttons = [...html.matchAll(/<button\b([^>]*)>(.*?)<\/button>/g)];
  assert.equal(buttons.length, 5);
  const labels = buttons.map((b) => b[2].match(/<span class="menu__label">(.*?)<\/span>/)?.[1]);
  assert.deepEqual(labels, LABELS);
  assert.deepEqual(buttons.map((b) => b[1].match(/data-action="([^"]+)"/)?.[1]), ["pagar", "consultar", "preparar", "sin-internet", "comprar"]);
  assert.ok(buttons.every((b) => /type="button"/.test(b[1])));
  assert.match(buttons[0][1], /menu__btn--main/, "Pagar pasaje is the main (biggest) button");
  assert.doesNotMatch(html, /<a\b|<input\b|<form\b/);
});

test("rider home renders only header, banners, the 5-button menu and the support bubble", () => {
  const s = src("components/RiderHome.tsx");
  const body = s.slice(s.indexOf("export function RiderHome"));
  const home = body.slice(body.indexOf("return ("), body.indexOf("<HomeMenu"));
  // Before the menu: only the header and the honest banners (MODO DEMO / API down / sin internet).
  assert.match(home, /<header className="topbar">/);
  assert.match(home, /<StatusBanners api=\{health\} \/>/);
  assert.doesNotMatch(home, /<button|<BalanceCard|<ConnectWallet|<OfflinePanel/);
  assert.equal(body.match(/<HomeMenu /g)?.length, 1);
  assert.match(body, /<SoporteBubble owner=\{signer\.publicKey\} \/>/);
  // Every other piece only appears inside a screen opened by a button.
  for (const tag of ["<BalanceCard", "<OfflinePanel", "<BuySheet", "<Scanner"]) {
    assert.ok(body.indexOf(tag) > body.indexOf("<HomeMenu"), `${tag} must live in a screen`);
  }
  for (const id of ["pagar", "consultar", "preparar", "sin-internet", "comprar"]) assert.ok(body.includes(`screen === "${id}"`), `screen ${id}`);
});

test("consultar: 'Te quedan N pasajes · pagos sin internet: K'", () => {
  assert.equal(consultaText("24", 3), "Te quedan 24 pasajes · pagos sin internet: 3");
  assert.equal(consultaText("1", 0), "Te queda 1 pasaje · pagos sin internet: 0");
  assert.equal(consultaText("0", 5), "Te quedan 0 pasajes · pagos sin internet: 5");
  assert.equal(consultaText(null, 2), null);
  assert.equal(consultaText("x", 2), null);
});

test("driver page keeps unit QR, Activar avisos, live green cards, Escanear pago sin internet, and nothing else", () => {
  const s = src("components/DriverPanel.tsx");
  for (const must of ["QR de la unidad", "Activar avisos", "Escanear pago sin internet", 'className="fares"', "<QRCodeSVG", "<SoporteBubble />"]) assert.ok(s.includes(must), must);
  assert.doesNotMatch(s, /today__|USDC hoy|className="today"|totals\(/, "no daily totals block");
  // Its only buttons: Activar avisos, Escanear pago sin internet, Imprimir QR (part of the unit QR box).
  assert.equal(s.match(/<button\b/g)?.length, 3);
  assert.match(s, /<BellIcon \/> Activar avisos<\/button>/);
  assert.match(s, />Escanear pago sin internet<\/button>/);
  assert.match(s, />Imprimir QR<\/button>/);
});
