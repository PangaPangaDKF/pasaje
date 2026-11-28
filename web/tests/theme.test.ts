// Pasaje identity (owner 2026-11-28): Solana purple -> green on AMOLED black, big buttons, high contrast.
// Guards the tokens in app/globals.css: every text/background pair the UI uses is >= 4.5:1 (WCAG AA), buttons are
// >= 56 px tall, and the icon set referenced by the manifest exists.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.resolve(here, "..");
const css = readFileSync(path.join(web, "app/globals.css"), "utf8");

function tokens(): Record<string, string> {
  const root = css.slice(css.indexOf(":root {"), css.indexOf("}", css.indexOf(":root {")));
  return Object.fromEntries([...root.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})\b/g)].map((m) => [m[1], m[2].toLowerCase()]));
}
function lum(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
export function contrast(a: string, b: string): number {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test("Solana palette tokens", () => {
  const t = tokens();
  assert.equal(t.bg, "#000000");
  assert.equal(t.bg2, "#0b0b10");
  assert.equal(t.surface, "#14141c");
  assert.equal(t.purple, "#9945ff");
  assert.equal(t.green, "#14f195");
  assert.equal(t.text, "#ffffff");
  assert.equal(t.muted, "#a1a1b5");
  assert.match(css, /--grad: linear-gradient\(135deg, #9945ff 0%, #14f195 100%\)/);
});

test("text contrast >= 4.5:1 for every pair the theme uses", () => {
  const t = tokens();
  const pairs: [string, string, string][] = [
    ["text on bg", t.text, t.bg],
    ["text on surface", t.text, t.surface],
    ["text on surface2", t.text, t.surface2],
    ["muted on bg", t.muted, t.bg],
    ["muted on bg2", t.muted, t.bg2],
    ["muted on surface", t.muted, t.surface],
    ["purple-text on bg2", t["purple-text"], t.bg2],
    ["purple-text on surface", t["purple-text"], t.surface],
    ["white on purple-deep (my chat bubble)", "#ffffff", t["purple-deep"]],
    // gradient fills: black ink must pass at BOTH ends of the gradient
    ["ink on gradient start (purple)", t.ink, t.purple],
    ["ink on gradient end (green)", t.ink, t.green],
    ["ink on green2 (driver card end)", t.ink, t.green2],
    ["ink on danger", t.ink, t.danger],
    ["green on bg", t.green, t.bg],
    ["green on surface", t.green, t.surface],
    ["amber on bg", t.amber, t.bg],
    ["banner warn", "#fde68a", "#241b06"],
    ["banner bad", "#ffc2cd", "#2a0f16"],
    ["note ok", "#a7f9d4", "#062a1c"],
  ];
  for (const [name, fg, bg] of pairs) {
    assert.ok(fg && bg, `${name}: token missing`);
    const c = contrast(fg, bg);
    assert.ok(c >= 4.5, `${name}: ${fg} on ${bg} = ${c.toFixed(2)}:1`);
  }
});

test("primary = gradient, secondary = outline, counter = gradient text", () => {
  assert.match(css, /\.btn--primary \{ background: var\(--grad\); color: var\(--ink\); \}/);
  assert.match(css, /\.btn--pay \{ background: var\(--grad\); color: var\(--ink\);/);
  assert.match(css, /\.menu__btn--main \{ background: var\(--grad\); color: var\(--ink\);/);
  assert.match(css, /\.btn--secondary \{ border: 2px solid transparent; background: linear-gradient\(var\(--surface\), var\(--surface\)\) padding-box, var\(--grad\) border-box;/);
  assert.match(css, /\.balance__big \{[^}]*background: var\(--grad\); -webkit-background-clip: text; background-clip: text; color: transparent;/);
  assert.match(css, /\.fare \{ background: linear-gradient\(160deg, var\(--green\), var\(--green2\)\); color: var\(--ink\);/, "driver cards stay green");
});

test("buttons are at least 56 px tall", () => {
  assert.match(css, /--tap: 56px;/);
  assert.match(css, /\.btn \{[^}]*min-height: var\(--tap\);/);
  assert.match(css, /\.icon-btn \{[^}]*width: var\(--tap\); height: var\(--tap\);/);
  const px = (sel: string) => Number(css.match(new RegExp(`${sel.replace(/\./g, "\\.")} \\{[^}]*min-height: (\\d+)px`))?.[1]);
  assert.ok(px(".menu__btn") >= 56, ".menu__btn");
  assert.ok(px(".menu__btn--main") >= 56, ".menu__btn--main");
  assert.ok(px(".picker__item") >= 56, ".picker__item");
  assert.match(css, /\.wallet-adapter-button \{[^}]*height: 56px !important;/);
});

test("support bubble wears the theme without touching the widget file", () => {
  assert.match(css, /\.psj-b \.psj-fab \{ background: var\(--grad\); color: var\(--ink\);/);
  assert.match(css, /\.psj-b \.psj-panel \{ background: var\(--bg2\); color: var\(--text\);/);
  assert.match(css, /\.psj-b \.psj-send \{ background: var\(--grad\); color: var\(--ink\);/);
});

test("manifest + icons: black theme, PNG icons on disk, bus + phone SVG", () => {
  const m = readFileSync(path.join(web, "app/manifest.ts"), "utf8");
  assert.match(m, /theme_color: "#000000"/);
  assert.match(m, /background_color: "#000000"/);
  for (const f of ["icon.svg", "icon-192.png", "icon-512.png", "icon-maskable-512.png", "apple-touch-icon.png", "favicon.png"]) {
    assert.ok(existsSync(path.join(web, "public", f)), f);
    if (f.endsWith(".png")) assert.deepEqual([...readFileSync(path.join(web, "public", f)).subarray(1, 4)], [0x50, 0x4e, 0x47], `${f} is a PNG`);
    if (f !== "icon.svg" && f !== "apple-touch-icon.png" && f !== "favicon.png") assert.ok(m.includes(`/${f}`), `manifest lists ${f}`);
  }
  const svg = readFileSync(path.join(web, "public/icon.svg"), "utf8");
  assert.match(svg, /stop-color="#9945FF"/);
  assert.match(svg, /stop-color="#14F195"/);
  assert.match(readFileSync(path.join(web, "app/layout.tsx"), "utf8"), /themeColor: "#000000"/);
});
