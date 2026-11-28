import test from "node:test";
import assert from "node:assert/strict";
import { createCocoLink, linkMessage, parseLinkMessage, checkSmartAccountOwner, getOwnerCalldata, counterfactualCalldata, ECDSA_MODULE, BICONOMY_FACTORY } from "../src/coco-link.mjs";
import { cocoDemoCredit } from "../src/rails/coco-demo.mjs";
import { personalSign, evmAddressOf } from "../src/evm.mjs";
import { makeServer, buildDeps } from "../server.mjs";
import { chain, fakeRelayer, NOW, OPERATOR } from "./fixtures.mjs";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const KEY = Uint8Array.from(Buffer.alloc(32, 7)); // test-only private key
const EOA = evmAddressOf(KEY);
const SMART = "0x" + "ab".repeat(20);
const hex = (b) => `0x${Buffer.from(b).toString("hex")}`;
const word = (a) => `0x${a.slice(2).padStart(64, "0")}`;

/** Fake Polygon RPC: deployed smart account whose ECDSA module owner is `owner`. Records calls. */
function fakeRpc({ deployed = true, owner = EOA, predicted = SMART, fail = false } = {}) {
  const calls = [];
  const call = async (method, params) => {
    calls.push({ method, params });
    if (fail) throw new Error("rpc down");
    if (method === "eth_getCode") return deployed ? "0x6080" : "0x";
    if (method === "eth_call" && params[0].to === ECDSA_MODULE) return word(owner);
    if (method === "eth_call" && params[0].to === BICONOMY_FACTORY) return word(predicted);
    throw new Error(`unexpected ${method}`);
  };
  return { call, calls };
}
const signedLink = (link, smart = SMART, key = KEY) => {
  const n = link.nonce(smart);
  return { smartAccount: smart, message: n.message, signature: hex(personalSign(n.message, key)) };
};

test("link: message format round-trips and is fixed", () => {
  const m = linkMessage({ cluster: "devnet", smartAccount: SMART.toUpperCase().replace("0X", "0x"), nonce: "a".repeat(32), expiry: 123 });
  assert.equal(m, `PASAJE v1 link|devnet|${SMART}|${"a".repeat(32)}|123`);
  assert.deepEqual(parseLinkMessage(m), { cluster: "devnet", smartAccount: SMART, nonce: "a".repeat(32), expiry: 123 });
  assert.equal(parseLinkMessage("PASAJE v1 pay|x"), null);
});

test("link: recovers the EOA (test key) and verifies it via the ECDSA module (read-only eth_call)", async () => {
  const rpc = fakeRpc();
  const link = createCocoLink({ cluster: "devnet", nowS: () => NOW, call: rpc.call });
  const r = await link.link(signedLink(link));
  assert.equal(r.owner, EOA);
  assert.equal(r.verified, true);
  assert.equal(r.check, "ecdsa-module");
  assert.deepEqual(rpc.calls.map((c) => c.method), ["eth_getCode", "eth_call"]);
  assert.equal(rpc.calls[1].params[0].data, getOwnerCalldata(SMART));
  assert.ok(rpc.calls.every((c) => !/send/i.test(c.method)), "never sends a transaction");
});

test("link: undeployed account -> factory counterfactual; mismatch and RPC down -> verified:false but owner still returned", async () => {
  const cf = fakeRpc({ deployed: false });
  const l1 = createCocoLink({ cluster: "devnet", nowS: () => NOW, call: cf.call });
  const r1 = await l1.link(signedLink(l1));
  assert.equal(r1.verified, true);
  assert.equal(r1.check, "counterfactual");
  assert.equal(cf.calls[1].params[0].data, counterfactualCalldata(EOA));
  const other = fakeRpc({ owner: "0x" + "11".repeat(20) });
  const l2 = createCocoLink({ cluster: "devnet", nowS: () => NOW, call: other.call });
  const r2 = await l2.link(signedLink(l2));
  assert.equal(r2.verified, false);
  assert.equal(r2.check, "mismatch");
  assert.equal(r2.owner, EOA);
  const down = fakeRpc({ fail: true });
  const l3 = createCocoLink({ cluster: "devnet", nowS: () => NOW, call: down.call });
  const r3 = await l3.link(signedLink(l3));
  assert.equal(r3.verified, false);
  assert.equal(r3.check, "rpc-error");
});

test("link: counterfactual calldata layout (selector, module, offset 0x60, index 0, 36-byte init padded)", () => {
  const d = counterfactualCalldata(EOA).slice(2);
  assert.equal(d.length, 8 + 64 * 4 + 128);
  assert.equal(d.slice(8 + 64, 8 + 128), "60".padStart(64, "0"));
  assert.equal(d.slice(8 + 192, 8 + 256), "24".padStart(64, "0"));
});

test("link: bad signature, wrong signer message, reused nonce, expired, wrong cluster", async () => {
  let now = NOW;
  const link = createCocoLink({ cluster: "devnet", nowS: () => now, call: fakeRpc().call });
  // bad signature (not 65 bytes)
  const a = signedLink(link);
  await assert.rejects(link.link({ ...a, signature: "0x1234" }), { code: "BAD_SIGNATURE" });
  // that nonce is now spent
  await assert.rejects(link.link(a), { code: "NONCE_UNKNOWN" });
  // reused nonce: first ok, second refused
  const b = signedLink(link);
  assert.equal((await link.link(b)).owner, EOA);
  await assert.rejects(link.link(b), { code: "NONCE_UNKNOWN" });
  // tampered message (another account) refused
  const c = signedLink(link);
  await assert.rejects(link.link({ ...c, smartAccount: "0x" + "cd".repeat(20) }), { code: "BAD_MESSAGE" });
  // expired
  const d = signedLink(link);
  now += 301;
  await assert.rejects(link.link(d), (e) => e.code === "LINK_EXPIRED" || e.code === "NONCE_UNKNOWN");
  // nonce never issued
  const fake = linkMessage({ cluster: "devnet", smartAccount: SMART, nonce: "f".repeat(32), expiry: now + 100 });
  await assert.rejects(link.link({ smartAccount: SMART, message: fake, signature: hex(personalSign(fake, KEY)) }), { code: "NONCE_UNKNOWN" });
  // wrong cluster
  const n = link.nonce(SMART);
  const msg = n.message.replace("|devnet|", "|mainnet|");
  await assert.rejects(link.link({ smartAccount: SMART, message: msg, signature: hex(personalSign(msg, KEY)) }), { code: "WRONG_CLUSTER" });
});

test("link: expired nonce is refused with LINK_EXPIRED before pruning", async () => {
  let now = NOW;
  const link = createCocoLink({ cluster: "devnet", nowS: () => now, call: fakeRpc().call, ttlS: 10 });
  const a = signedLink(link);
  now += 11;
  await assert.rejects(link.link(a), { code: "LINK_EXPIRED" });
});

test("owner check: same address short-circuits without RPC", async () => {
  const rpc = fakeRpc();
  assert.deepEqual(await checkSmartAccountOwner(rpc.call, EOA, EOA), { verified: true, how: "same-address" });
  assert.equal(rpc.calls.length, 0);
});

// ---------- C2 demo credit ----------
const fakeOperator = (mode = "LIVE") => {
  const calls = [];
  return {
    calls,
    status: () => ({ enabled: true, mode }),
    credit: async (a) => { calls.push(a); return { ok: true, simulated: mode !== "LIVE", signature: mode === "LIVE" ? "5ig" : undefined, duplicate: false }; },
  };
};

test("demo credit: disabled by default (no COCO_DEMO_CREDIT)", async () => {
  const op = fakeOperator();
  const d = cocoDemoCredit({ operator: op, cluster: "devnet", enabled: false });
  assert.equal(d.status().enabled, false);
  assert.match(d.status().reason, /^disabled: COCO_DEMO_CREDIT/);
  await assert.rejects(d.credit({ owner: EOA }), { code: "DEMO_DISABLED", status: 503 });
  assert.equal(op.calls.length, 0);
});

test("demo credit: refused on mainnet / other clusters even when the flag is on", async () => {
  for (const cluster of ["mainnet-beta", "mainnet", "testnet"]) {
    const op = fakeOperator();
    const d = cocoDemoCredit({ operator: op, cluster, enabled: true });
    assert.equal(d.status().enabled, false);
    await assert.rejects(d.credit({ owner: EOA }), { code: "DEMO_DISABLED" });
    assert.equal(op.calls.length, 0);
  }
});

test("demo credit: enabled path calls the operator once (EVM kind, 25 fares), second call idempotent, persisted", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "coco-demo-"));
  const file = path.join(dir, "coco-demo-credits.json");
  const op = fakeOperator();
  const d = cocoDemoCredit({ operator: op, cluster: "devnet", enabled: true, file, nowS: () => NOW });
  assert.deepEqual({ en: d.status().enabled, f: d.status().fares }, { en: true, f: 25 });
  const [r1, r1b] = await Promise.all([d.credit({ owner: EOA.toUpperCase().replace("0X", "0x") }, "1.2.3.4"), d.credit({ owner: EOA }, "1.2.3.4")]);
  assert.equal(r1.fares, 25);
  assert.equal(r1.signature, "5ig");
  assert.equal(r1b.signature, "5ig");
  assert.equal(op.calls.length, 1, "concurrent double tap = one credit");
  assert.equal(op.calls[0].kind, 1);
  assert.equal(op.calls[0].owner, EOA);
  assert.equal(op.calls[0].rail, "coco-demo");
  const r2 = await d.credit({ owner: EOA }, "1.2.3.4");
  assert.equal(r2.duplicate, true);
  assert.equal(op.calls.length, 1);
  assert.ok(JSON.parse(readFileSync(file, "utf8"))[EOA]);
  // a fresh process (same file) still refuses a second plan
  const op2 = fakeOperator();
  const d2 = cocoDemoCredit({ operator: op2, cluster: "devnet", enabled: true, file, nowS: () => NOW });
  assert.equal((await d2.credit({ owner: EOA })).duplicate, true);
  assert.equal(op2.calls.length, 0);
  await assert.rejects(d.credit({ owner: "So1anaAddr" }), { code: "BAD_OWNER" });
});

test("demo credit: rate limits per IP and per hour", async () => {
  const op = fakeOperator();
  const d = cocoDemoCredit({ operator: op, cluster: "localnet", enabled: true, nowS: () => NOW, maxPerIpPerHour: 2, maxPerHour: 3 });
  const addr = (i) => "0x" + i.toString(16).padStart(40, "0");
  await d.credit({ owner: addr(1) }, "9.9.9.9");
  await d.credit({ owner: addr(2) }, "9.9.9.9");
  await assert.rejects(d.credit({ owner: addr(3) }, "9.9.9.9"), { code: "RATE_LIMITED" });
  await d.credit({ owner: addr(4) }, "8.8.8.8");
  await assert.rejects(d.credit({ owner: addr(5) }, "7.7.7.7"), { code: "RATE_LIMITED" });
  assert.equal(op.calls.length, 3);
});

test("HTTP: /coco/link/nonce + /coco/link, and /health shows coco-usdc demo status (off by default)", async () => {
  const deps = buildDeps({ reader: chain(), relayer: fakeRelayer(), operatorKeypair: OPERATOR, dataDir: null, nowS: () => NOW });
  const srv = makeServer(deps).listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const h = await (await fetch(`${base}/health`)).json();
    const coco = h.rails.find((r) => r.id === "coco-usdc");
    assert.equal(coco.demo.enabled, false);
    const n = await (await fetch(`${base}/coco/link/nonce?smartAccount=${EOA}`)).json();
    assert.match(n.message, /^PASAJE v1 link\|/);
    const r = await fetch(`${base}/coco/link`, { method: "POST", body: JSON.stringify({ smartAccount: EOA, message: n.message, signature: hex(personalSign(n.message, KEY)) }) });
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.equal(j.owner, EOA);
    assert.equal(j.verified, true, "EOA == account: no RPC needed");
    const dc = await fetch(`${base}/rails/coco-usdc/demo-credit`, { method: "POST", body: JSON.stringify({ owner: EOA }) });
    assert.equal(dc.status, 503);
  } finally { srv.close(); }
});
