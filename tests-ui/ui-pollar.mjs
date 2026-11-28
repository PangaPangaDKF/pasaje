// Phone-size UI check: no wallet -> "Entrar con correo o Google" -> buy sheet shows Pollar -> Pollar login modal opens.
import { chromium } from "playwright-core";
const EXE = `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell`;
const URL_ = process.argv[2] || "https://pasaje-sigma.vercel.app";
const OUT = "/mnt/wsl/trabajo/psj-shots";
const b = await chromium.launch({ executablePath: EXE, args: ["--no-sandbox"] });
const p = await b.newPage({ viewport: { width: 412, height: 915 }, userAgent: "Mozilla/5.0 (Linux; Android 14; SM-A146B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36" });
const errs = []; p.on("pageerror", (e) => errs.push(e.message));
await p.goto(`${URL_}/?comprar=1`, { waitUntil: "domcontentloaded" });
await p.getByText("Entrar con correo o Google (sin instalar nada)").click();
await p.waitForURL(/comprar=1/); await p.waitForTimeout(4000);
await p.screenshot({ path: `${OUT}/pollar-1-sheet.png` });
const btn = p.getByRole("button", { name: "Entrar con correo o Google" });
console.log("pollar button visible:", await btn.isVisible().catch(() => false));
await btn.click().catch((e) => console.log("click fail", e.message));
await p.waitForTimeout(4000);
await p.screenshot({ path: `${OUT}/pollar-2-modal.png` });
console.log("page errors:", errs.length ? errs.slice(0, 3) : "none");
await b.close();
