import test from "node:test";
import assert from "node:assert/strict";
import { detectWalletEnv, walletBrowseLinks } from "../lib/wallet-env.ts";

const CHROME_ANDROID = "Mozilla/5.0 (Linux; Android 14; SM-A146B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";
const DESKTOP = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36";

test("detect: phone Chrome has no injected wallet; wallet in-app browsers are recognised", () => {
  assert.deepEqual(detectWalletEnv(CHROME_ANDROID), { mobile: true, android: true, ios: false, injected: false, inWalletBrowser: null });
  assert.equal(detectWalletEnv(IPHONE).ios, true);
  assert.equal(detectWalletEnv(DESKTOP).mobile, false);
  assert.equal(detectWalletEnv(CHROME_ANDROID, { phantom: { solana: { isPhantom: true } } }).inWalletBrowser, "Phantom");
  assert.equal(detectWalletEnv(IPHONE, { solflare: { isSolflare: true } }).inWalletBrowser, "Solflare");
});

test("browse links open the SAME page inside the wallet app (encoded url + ref origin)", () => {
  const [ph, sf] = walletBrowseLinks("https://pasaje-sigma.vercel.app/pagar/14");
  assert.equal(ph.href, "https://phantom.app/ul/browse/https%3A%2F%2Fpasaje-sigma.vercel.app%2Fpagar%2F14?ref=https%3A%2F%2Fpasaje-sigma.vercel.app");
  assert.match(sf.href, /^https:\/\/solflare\.com\/ul\/v1\/browse\/https%3A%2F%2Fpasaje-sigma\.vercel\.app%2Fpagar%2F14\?ref=/);
});
