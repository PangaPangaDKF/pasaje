// Support bubble: public/soporte-widget.js is the soporte/ widget, included lazily on rider + driver pages with
// data-api from NEXT_PUBLIC_PASAJE_SOPORTE (default http://localhost:8793), and a bot that is DOWN never breaks the page.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.resolve(here, "..");
const src = (p: string) => readFileSync(path.join(web, p), "utf8");
const widgetSrc = path.resolve(web, "../soporte/widget/soporte-widget.js");

test("public/soporte-widget.js is the soporte widget, unmodified", { skip: existsSync(widgetSrc) ? false : "SKIPPED: ../soporte/widget missing" }, () => {
  assert.equal(src("public/soporte-widget.js"), readFileSync(widgetSrc, "utf8"));
});

test("bubble include: lazy next/script with data-api = NEXT_PUBLIC_PASAJE_SOPORTE (default :8793)", async () => {
  const b = src("components/SoporteBubble.tsx");
  assert.match(b, /import Script from "next\/script"/);
  assert.match(b, /SOPORTE_SCRIPT = "\/soporte-widget\.js"/);
  assert.match(b, /<Script id="pasaje-soporte" src=\{SOPORTE_SCRIPT\} data-api=\{SOPORTE_BASE\} strategy="lazyOnload"/, "loads after the page, never blocking it");
  const cfg = src("lib/config.ts");
  assert.match(cfg, /export const SOPORTE_BASE = \(process\.env\.NEXT_PUBLIC_PASAJE_SOPORTE \|\| "http:\/\/localhost:8793"\)/);
  const saved = process.env.NEXT_PUBLIC_PASAJE_SOPORTE;
  const fresh = async (tag: string) => ((await import(`${new URL("../lib/config.ts", import.meta.url).href}?${tag}`)) as { SOPORTE_BASE: string }).SOPORTE_BASE;
  try {
    delete process.env.NEXT_PUBLIC_PASAJE_SOPORTE;
    assert.equal(await fresh("default"), "http://localhost:8793");
    process.env.NEXT_PUBLIC_PASAJE_SOPORTE = "https://soporte.example/";
    assert.equal(await fresh("env"), "https://soporte.example");
  } finally {
    if (saved === undefined) delete process.env.NEXT_PUBLIC_PASAJE_SOPORTE;
    else process.env.NEXT_PUBLIC_PASAJE_SOPORTE = saved;
  }
});

test("bubble is on the rider home, the rider pay page and the driver page", () => {
  assert.match(src("components/RiderHome.tsx"), /<SoporteBubble owner=\{signer\.publicKey\} \/>/);
  assert.match(src("components/PayFlow.tsx"), /<SoporteBubble owner=\{signer\.publicKey\} \/>/);
  assert.match(src("components/DriverPanel.tsx"), /<SoporteBubble \/>/);
  assert.match(src("app/globals.css"), /body:has\(\.sheet\) \.psj-b \{ display: none; \}/, "hidden while a screen is open");
});

// ---- minimal DOM, enough for the widget to mount and talk ----
type Node = {
  tag: string; text: string; children: Node[]; attrs: Record<string, string>; listeners: Record<string, ((e: unknown) => void)[]>;
  setAttribute(k: string, v: string): void; getAttribute(k: string): string | null; appendChild(c: Node): Node;
  addEventListener(t: string, f: (e: unknown) => void): void; focus(): void;
  [k: string]: unknown;
};
function makeDom(scriptAttrs: Record<string, string>) {
  const mk = (tag: string): Node => {
    const n: Node = {
      tag, text: "", children: [], attrs: {}, listeners: {}, className: "", disabled: false, value: "", scrollTop: 0, scrollHeight: 0,
      setAttribute(k: string, v: string) { n.attrs[k] = String(v); },
      getAttribute(k: string) { return k in n.attrs ? n.attrs[k] : null; },
      appendChild(c: Node) { n.children.push(c); return c; },
      addEventListener(t: string, f: (e: unknown) => void) { (n.listeners[t] ||= []).push(f); },
      focus() {},
    };
    Object.defineProperty(n, "textContent", { get: () => n.text + n.children.map((c) => c.textContent).join(""), set: (v: string) => { n.text = String(v); n.children = []; } });
    return n;
  };
  const script = mk("script");
  for (const [k, v] of Object.entries(scriptAttrs)) script.setAttribute(k, v);
  const head = mk("head"), body = mk("body");
  const document = { readyState: "complete", currentScript: script, head, body, createElement: mk, createTextNode: (t: string) => { const n = mk("#text"); n.text = t; return n; }, querySelector: () => script, addEventListener() {} };
  const all = (n: Node): Node[] => [n, ...n.children.flatMap(all)];
  return { document, body, all };
}

test("bot DOWN: the widget mounts without fetching, and a question gets an honest 'no connection' reply", async () => {
  const { document, body, all } = makeDom({ src: "/soporte-widget.js", "data-api": "http://bot.invalid:1/" });
  const calls: string[] = [];
  const store = new Map<string, string>();
  const window: Record<string, unknown> = {};
  const ctx = vm.createContext({
    window, document, setTimeout, clearTimeout, setInterval, clearInterval, JSON, Math, Date, String,
    localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) },
    fetch: async (url: string) => { calls.push(url); throw new TypeError("Failed to fetch"); },
  });
  vm.runInContext(readFileSync(path.join(web, "public/soporte-widget.js"), "utf8"), ctx);
  assert.equal(calls.length, 0, "no network on page load");
  const root = body.children.find((n) => n.className === "psj-b");
  assert.ok(root, "bubble mounted");
  const api = window.PasajeSoporte as { ask: (t: string) => void; setOwner: (a: string | null) => void };
  api.setOwner("Owner1111");
  api.ask("¿Cuántos pasajes me quedan?");
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(calls, ["http://bot.invalid:1/chat"], "talks to data-api, trailing slash trimmed");
  const texts = all(root!).filter((n) => String(n.className).startsWith("psj-m")).map((n) => n.textContent as string);
  assert.ok(texts.some((t) => /No tengo conexión con el asistente/.test(t)), texts.join(" | "));
  const send = all(root!).find((n) => n.className === "psj-send")!;
  assert.equal(send.disabled, false, "the bubble stays usable");
});
