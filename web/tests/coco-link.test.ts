import test from "node:test";
import assert from "node:assert/strict";
import { cocoLinkMessage, isExpectedLinkMessage, cocoLinkKey, cocoDemoOffer } from "../lib/coco.ts";
import { pasajeApi } from "../lib/api.ts";

const SMART = "0x" + "AB".repeat(20);

test("Coco link message: exact API format, lowercase account", () => {
  const m = cocoLinkMessage({ cluster: "devnet", smartAccount: SMART, nonce: "a".repeat(32), expiry: 1800000300 });
  assert.equal(m, `PASAJE v1 link|devnet|${SMART.toLowerCase()}|${"a".repeat(32)}|1800000300`);
  assert.equal(isExpectedLinkMessage(m, SMART), true);
  assert.equal(isExpectedLinkMessage(m, "0x" + "cd".repeat(20)), false, "never sign a link for another account");
  assert.equal(isExpectedLinkMessage("PASAJE v1 pay|devnet|x", SMART), false);
  assert.equal(isExpectedLinkMessage(`${m}\nextra`, SMART), false);
  assert.equal(cocoLinkKey(SMART), `pasaje:coco-link:${SMART.toLowerCase()}`);
});

test("Coco demo offer: only when the real rail is off and the API enabled the devnet demo", () => {
  assert.deepEqual(cocoDemoOffer(undefined), { show: false, fares: 0 });
  assert.deepEqual(cocoDemoOffer({ enabled: false, demo: { enabled: false } }), { show: false, fares: 0 });
  assert.deepEqual(cocoDemoOffer({ enabled: false, demo: { enabled: true, fares: 25, cluster: "devnet" } }), { show: true, fares: 25 });
  assert.deepEqual(cocoDemoOffer({ enabled: true, network: "polygon", demo: { enabled: true, fares: 25 } }), { show: false, fares: 0 }, "real rail wins");
  assert.deepEqual(cocoDemoOffer({ enabled: false }), { show: false, fares: 0 });
});

test("API client: link + demo credit hit the right paths with the right bodies", async () => {
  const seen: { url: string; body?: string }[] = [];
  const fake = async (url: string, init?: RequestInit) => {
    seen.push({ url, body: init?.body as string | undefined });
    return new Response(JSON.stringify({ ok: true, owner: "0x" + "11".repeat(20), fares: 25, cluster: "devnet", simulated: false, signature: "sig", duplicate: false }), { status: 200 });
  };
  const api = pasajeApi("http://api", fake);
  await api.cocoLinkNonce(SMART);
  await api.cocoLink(SMART, "m", "0xsig");
  const r = await api.cocoDemoCredit("0x" + "11".repeat(20));
  assert.equal(r.fares, 25);
  assert.equal(seen[0].url, `http://api/coco/link/nonce?smartAccount=${SMART}`);
  assert.equal(seen[1].url, "http://api/coco/link");
  assert.deepEqual(JSON.parse(seen[1].body!), { smartAccount: SMART, message: "m", signature: "0xsig" });
  assert.equal(seen[2].url, "http://api/rails/coco-usdc/demo-credit");
  assert.deepEqual(JSON.parse(seen[2].body!), { owner: "0x" + "11".repeat(20) });
});
