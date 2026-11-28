#!/usr/bin/env node
// Pasaje demo flow — runs FOR REAL against the local validator + relayer + api + notifier + sms-gateway started by
// scripts/local-demo.sh. Prints a PASS/FAIL table with timings and exits non-zero on any failure.
// Steps: (1) buy plan 5 USDC -> 25 · (2) pay 1 fare by the unit QR URL, driver SSE latency, rider SOL 0 · (3) Coco-style
// EVM payment (secp256k1 + pay_fare_evm) · (4) OFFLINE by SMS through the mock aggregator · (4c) OFFLINE with an external
// wallet (the owner authorises a delegate key once; the delegate signs sms_pay_fare offline) · (5) OFFLINE signed QR relayed
// by the driver page · (6) SALDO by SMS · (7) support bot · (8) x402: Pasaje's agent pays the SMS provider's commission
// for the step-4 SMS in USDC over HTTP 402 (local chain). Extra guards: replayed SMS does not charge twice; forged QR
// refused; a second x402 settle of the same message is refused (409).
import { readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { web3, creditPackIx, KIND } from "../api/src/program-contract.mjs";
import { buildOfflineFare, signOffline, smsBody, qrPayload, signSetup } from "../api/src/offline-builder.mjs";
import { personalSign, evmAddressOf } from "../api/src/evm.mjs";
import { payWithX402 } from "../agente-x402/src/agent.mjs";
import { ataOf as agentAtaOf, b58encode } from "../agente-x402/src/solana.mjs";
import { commissionToUnits, formatUnits } from "../sms-gateway/src/x402.mjs";

const KEYS = process.env.PSJ_KEYS || "/mnt/wsl/trabajo/psj-keys";
const DATA = process.env.PSJ_DATA || "/mnt/wsl/trabajo/psj-data";
const API = process.env.API_URL || "http://127.0.0.1:8790";
const NOTIFIER = process.env.NOTIFIER_URL || "http://127.0.0.1:8791";
const SMS = process.env.SMS_URL || "http://127.0.0.1:8792";
const SOPORTE = process.env.SOPORTE_URL || "http://127.0.0.1:8793";
const RPC = process.env.RPC_URL || "http://127.0.0.1:8899";
const APP_URL = process.env.APP_URL || "http://localhost:3000";
const FAUCET = process.env.FAUCET_URL || "http://127.0.0.1:8794";
// public devnet RPC is slower/rate-limited: give the driver event more time there (local stays strict at 10 s)
const DRIVER_WAIT_MS = Number(process.env.DRIVER_WAIT_MS || (/127\.0\.0\.1|localhost/.test(process.env.RPC_URL || "http://127.0.0.1") ? 10_000 : 30_000));
// a fresh test number per run: the SMS gateway rate-limits each number (anti-abuse), and a persistent devnet stack keeps that state
const PHONE = `+58412${String(Math.floor(Math.random() * 1e7)).padStart(7, "0")}`;
const local = JSON.parse(readFileSync(path.join(DATA, "local.json"), "utf8"));
const key = (n) => web3.Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path.join(KEYS, `${n}.json`), "utf8"))));
const rider = key("rider"), operator = key("operator");
const owner = rider.publicKey.toBase58();
const conn = new web3.Connection(RPC, "confirmed");
const enrollBearer = `Bearer ${Buffer.from(process.env.PSJ_ENROLL_TOKEN || "", "utf8").toString("base64")}`;

async function http(method, url, body, headers = {}) {
  const r = await fetch(url, { method, headers: { "content-type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(`${method} ${url} -> ${r.status} ${out.error ?? ""} ${out.message ?? ""}`), { status: r.status, body: out });
  return out;
}
const get = (u, h) => http("GET", u, null, h);
const post = (u, b, h) => http("POST", u, b, h);
const signTx = (b64) => { const tx = web3.VersionedTransaction.deserialize(Buffer.from(b64, "base64")); tx.sign([rider]); return Buffer.from(tx.serialize()).toString("base64"); };

/** Driver page stand-in: one SSE connection to the notifier for unit 14, events buffered with arrival time. */
function driverStream(unit) {
  const ctl = new AbortController();
  const events = [];
  const waiters = [];
  const ready = (async () => {
    const r = await fetch(`${NOTIFIER}/driver/${encodeURIComponent(unit)}/stream`, { signal: ctl.signal });
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    let hello;
    const helloP = new Promise((ok) => { hello = ok; });
    (async () => {
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf("\n\n")) >= 0) {
            const frame = buf.slice(0, i); buf = buf.slice(i + 2);
            const ev = { at: performance.now() };
            for (const line of frame.split("\n")) {
              if (line.startsWith("event: ")) ev.event = line.slice(7);
              else if (line.startsWith("data: ")) ev.data = JSON.parse(line.slice(6));
            }
            if (ev.event === "hello") hello();
            if (ev.event === "pasaje") { events.push(ev); for (const w of [...waiters]) w(); }
          }
        }
      } catch { /* aborted */ }
    })();
    await helloP;
  })();
  return {
    ready,
    /** waits for the next FarePaid for `pass` after index `from`. */
    async next(pass, from, timeoutMs = DRIVER_WAIT_MS) {
      const t0 = Date.now();
      for (;;) {
        const ev = events.slice(from).find((e) => e.data.pass === pass);
        if (ev) return ev;
        if (Date.now() - t0 > timeoutMs) throw new Error(`driver did not receive the FarePaid event in ${timeoutMs / 1000} s`);
        await new Promise((ok) => { waiters.push(ok); setTimeout(ok, 250); });
        waiters.length = 0;
      }
    },
    get count() { return events.length; },
    close: () => ctl.abort(),
  };
}

const results = [];
async function step(name, fn) {
  const t0 = performance.now();
  try {
    const detail = await fn();
    results.push({ step: name, ok: true, ms: Math.round(performance.now() - t0), ...detail });
  } catch (e) {
    results.push({ step: name, ok: false, ms: Math.round(performance.now() - t0), error: e.message });
  }
}
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };
const solOf = (pk) => conn.getBalance(new web3.PublicKey(pk), "confirmed");
const passOf = async (o) => get(`${API}/pass/${o}`);

const driver = driverStream(local.unit);
await driver.ready;
const riderPass = (await passOf(owner)).pass;
// fares the rider already holds (a persistent devnet stack keeps them between runs): every check is relative to it
const START = Number((await passOf(owner)).fares ?? 0) || 0;
const left = (n) => `te quedan ${START + n} pasajes`;
let unitCache = null;

await step("1 buy plan 5 USDC -> 25 fares", async () => {
  // a persistent (devnet) rider spends 5 test USDC per run: top up from the test faucet when it has < 5
  const bal = await conn.getTokenAccountBalance(new web3.PublicKey(local.rider_token)).then((r) => Number(r.value.amount)).catch(() => 0);
  if (bal < 5_000_000) await post(`${FAUCET}/faucet`, { owner });
  const plans = await get(`${API}/plans`);
  expect(plans.plans[0].matches_plan, `on-chain price ${plans.plans[0].onchain_usdc} != plan 5 USDC`);
  const it = await post(`${API}/buy/intent`, { owner, plan: "lanzamiento" });
  const out = await post(`${API}/pay/submit`, { tx: signTx(it.tx) });
  const p = await passOf(owner);
  expect(p.mensaje === left(25), `got "${p.mensaje}"`);
  expect((await solOf(owner)) === 0, "rider SOL is not 0");
  return { saw: p.mensaje, usdc: it.quote.usdc, rent_sponsored: it.rent_sponsored_lamports, sig: out.signature };
});

await step("2 pay 1 fare by the unit QR URL (0 SOL) + driver SSE", async () => {
  // the printed driver QR: /pagar/14 -> "Unidad 14" (web/lib/unit.ts unitFromSlug: digits-only slug = "Unidad <n>")
  const slug = local.unit.toLowerCase().replace(/^unidad /, "").replace(/ /g, "-");
  const qrUrl = `${APP_URL}/pagar/${encodeURIComponent(slug)}`;
  const last = decodeURIComponent(new URL(qrUrl).pathname.split("/").pop());
  const unitName = /^[0-9]+[a-z]?$/.test(last) ? `Unidad ${last.toUpperCase()}` : last.replace(/-/g, " ");
  unitCache = await get(`${API}/units/${encodeURIComponent(unitName)}`);
  const from = driver.count;
  const it = await post(`${API}/pay/intent`, { unit: unitName, owner, fares: 1 });
  const t0 = performance.now();
  const out = await post(`${API}/pay/submit`, { tx: signTx(it.tx) });
  const tConfirmed = performance.now();
  const ev = await driver.next(riderPass, from);
  const status = await get(`${API}/pay/status/${it.reference}`);
  const p = await passOf(owner);
  expect(p.mensaje === left(24), `got "${p.mensaje}"`);
  expect(status.paid && status.signature === out.signature, "Solana Pay reference did not find the tx");
  expect((await solOf(owner)) === 0, "rider SOL is not 0");
  return { saw: p.mensaje, sse_ms_from_submit: Math.round(ev.at - t0), sse_ms_after_confirm: Math.round(ev.at - tConfirmed), confirm_ms: Math.round(tConfirmed - t0),
    driver_text: ev.data.text, rider_sol: 0, sig: out.signature };
});

await step("3 Coco-style EVM payment (secp256k1 + pay_fare_evm)", async () => {
  const priv = randomBytes(32);
  const evm = evmAddressOf(priv);
  // Coco USDC deposit credited on Solana by the rail operator (credit_pack, receipt PDA = idempotency)
  const railRef = randomBytes(32);
  const ix = creditPackIx({ operator: operator.publicKey, mint: local.mint, kind: KIND.EVM, owner: evm, fares: 25, railRef });
  const tx = new web3.Transaction().add(ix);
  await web3.sendAndConfirmTransaction(conn, tx, [operator], { commitment: "confirmed" });
  expect((await passOf(evm)).fares === "25", "EVM pass not credited");
  const passPda = (await passOf(evm)).pass;
  const from = driver.count;
  const it = await post(`${API}/pay/intent`, { unit: local.unit, owner: evm, kind: 1, fares: 1 });
  expect(it.message.startsWith(`PASAJE v1|${local.cluster || "localnet"}|`), "message lacks the cluster tag");
  const sig = `0x${personalSign(it.message, priv).toString("hex")}`;
  const t0 = performance.now();
  const out = await post(`${API}/pay/evm`, { intent_id: it.intent_id, signature: sig });
  const ev = await driver.next(passPda, from);
  const p = await passOf(evm);
  expect(p.mensaje === "te quedan 24 pasajes", `Coco pass: got "${p.mensaje}"`);
  return { saw: `Coco pass ${evm.slice(0, 8)}…: ${p.mensaje} (separate EVM-owned pass)`, sse_ms_from_submit: Math.round(ev.at - t0), sig: out.relayer.signature };
});

let setup = null;
let lastSms = null;
let smsBilled = null; // { message_id, commission_cents } of the step-4 SMS (settled over x402 in step 8)
await step("4 OFFLINE: slots + offline signature + SMS via mock aggregator", async () => {
  // setup is authenticated: the phone signs the challenge "PASAJE offline-setup|<owner>|<ts>" with the rider key
  const ts = Math.floor(Date.now() / 1000);
  const anon = await post(`${API}/offline/setup`, { owner, k: 5 }).then(() => null, (e) => e.status);
  expect(anon === 401, `unauthenticated setup not refused (${anon})`);
  setup = await post(`${API}/offline/setup`, { owner, k: 5, ts, proof: signSetup(owner, ts, rider.secretKey) });
  expect(setup.slots.length === 5, `expected 5 slots, got ${setup.slots.length}`);
  await post(`${SMS}/enroll-offline`, { phone_e164: PHONE, owner }, { authorization: enrollBearer });
  // --- phone goes OFFLINE: builds + signs with stored data only ---
  const s = setup.slots.find((x) => x.k === 0);
  const { bytes } = buildOfflineFare({ programId: setup.program, relayer: setup.relayer, rider: owner, nonceAccount: s.address, nonceValue: s.value,
    unitName: local.unit, driverToken: unitCache.driver_token, treasury: setup.treasury });
  const text = smsBody({ unitName: local.unit, k: 0, signature: signOffline(bytes, rider.secretKey) });
  expect(text.length <= 160, "SMS longer than 160");
  lastSms = text;
  // --- the SMS reaches the provider when there is signal ---
  const from = driver.count;
  const t0 = performance.now();
  const mo = await post(`${SMS}/aggregator/mo`, { from: PHONE, text });
  const ev = await driver.next(riderPass, from);
  const p = await passOf(owner);
  expect(p.mensaje === left(23), `got "${p.mensaje}"`);
  expect(mo.inbound.body.status === "paid", `gateway status ${mo.inbound.body.status}`);
  expect(mo.billing.status === 200 && mo.billing.body.provider_commission_cents > 0, "provider commission not recorded");
  smsBilled = { message_id: mo.message_id, commission_cents: mo.billing.body.provider_commission_cents };
  expect((await solOf(owner)) === 0, "rider SOL is not 0");
  return { saw: p.mensaje, sms_chars: text.length, reply: mo.reply, tariff_bs: (mo.tariff_cents / 100).toFixed(2), commission_bs: (mo.billing.body.provider_commission_cents / 100).toFixed(2),
    sse_ms_from_sms: Math.round(ev.at - t0), sig: mo.inbound.body.signature };
});

await step("4b replayed SMS (new provider id) does not charge twice", async () => {
  const mo = await post(`${SMS}/aggregator/mo`, { from: PHONE, text: lastSms });
  const p = await passOf(owner);
  expect(p.mensaje === left(23), `charged again: "${p.mensaje}"`);
  expect(/ya estaba registrado/.test(mo.reply ?? ""), `reply "${mo.reply}"`);
  return { saw: p.mensaje, reply: mo.reply };
});

await step("4c OFFLINE with an external wallet: owner authorises a delegate once, delegate signs offline, SMS", async () => {
  // Phantom/Solflare stand-in: a separate owner (0 SOL) whose pass the rail operator credits; it never signs offline.
  const wallet = web3.Keypair.generate();
  const wOwner = wallet.publicKey.toBase58();
  const railRef = randomBytes(32);
  await web3.sendAndConfirmTransaction(conn, new web3.Transaction().add(creditPackIx({ operator: operator.publicKey, mint: local.mint, kind: KIND.SOLANA, owner: wOwner, fares: 25, railRef })), [operator], { commitment: "confirmed" });
  expect((await passOf(wOwner)).fares === "25", "external-wallet pass not credited");
  const wPass = (await passOf(wOwner)).pass;
  // the delegate key the page keeps in this browser (lib/device-key.ts slot "delegate")
  const delegate = web3.Keypair.generate();
  const D = delegate.publicKey.toBase58();
  // --- ONLINE, once: the wallet signs set_sms_delegate(delegate, 4); the relayer pays the fee ---
  const it = await post(`${API}/offline/delegate/intent`, { owner: wOwner, delegate: D });
  expect(it.max_fares_per_day === 4 && it.fee_payer && it.fee_payer !== wOwner, `intent cap ${it.max_fares_per_day} / fee payer ${it.fee_payer}`);
  const wSign = (b64) => { const tx = web3.VersionedTransaction.deserialize(Buffer.from(b64, "base64")); tx.sign([wallet]); return Buffer.from(tx.serialize()).toString("base64"); };
  const auth = await post(`${API}/pay/submit`, { tx: wSign(it.tx) });
  // setup: authenticated by the OWNER's signMessage over the existing challenge, plus the delegate (checked on-chain)
  const ts = Math.floor(Date.now() / 1000);
  const notOwner = await post(`${API}/offline/setup`, { owner: wOwner, k: 2, ts, proof: signSetup(wOwner, ts, delegate.secretKey), delegate: D }).then(() => null, (e) => e.status);
  expect(notOwner === 401, `setup proved by the delegate instead of the owner not refused (${notOwner})`);
  let wSetup = null;
  for (let i = 0; i < 5 && !wSetup; i++) {
    wSetup = await post(`${API}/offline/setup`, { owner: wOwner, k: 2, ts, proof: signSetup(wOwner, ts, wallet.secretKey), delegate: D })
      .catch((e) => { if (e.body?.error !== "DELEGATE_NOT_SET" || i === 4) throw e; return new Promise((ok) => setTimeout(() => ok(null), 1500)); });
  }
  expect(wSetup.mode === "delegate" && wSetup.delegate === D && wSetup.sms_max_per_day === 4, `setup mode ${wSetup.mode} delegate ${wSetup.delegate}`);
  const PHONE2 = `+58414${String(Math.floor(Math.random() * 1e7)).padStart(7, "0")}`;
  await post(`${SMS}/enroll-offline`, { phone_e164: PHONE2, owner: wOwner }, { authorization: enrollBearer });
  // --- phone OFFLINE: the DELEGATE signs [AdvanceNonce, sms_pay_fare] with stored data only ---
  const s = wSetup.slots.find((x) => x.k === 0);
  const fare = { programId: wSetup.program, relayer: wSetup.relayer, rider: wOwner, nonceAccount: s.address, nonceValue: s.value,
    unitName: local.unit, driverToken: unitCache.driver_token, treasury: wSetup.treasury, mode: "delegate", delegate: D };
  const text = smsBody({ unitName: local.unit, k: 0, signature: signOffline(buildOfflineFare(fare).bytes, delegate.secretKey), mode: "delegate" });
  expect(text.length <= 160 && / D0 /.test(text), `delegate SMS "${text.slice(0, 24)}…" (${text.length} chars)`);
  // a key the owner never authorised cannot pay (the API reads the delegate from the FarePass on-chain)
  const evil = web3.Keypair.generate();
  const forged = qrPayload({ rider: wOwner, unitName: local.unit, k: 0, signature: signOffline(buildOfflineFare({ ...fare, delegate: evil.publicKey.toBase58() }).bytes, evil.secretKey), mode: "delegate" });
  const bad = await post(`${API}/driver/relay-qr`, { payload: forged }).then(() => null, (e) => e.status);
  expect(bad === 401, `unauthorised delegate not refused (${bad})`);
  const from = driver.count;
  const t0 = performance.now();
  const mo = await post(`${SMS}/aggregator/mo`, { from: PHONE2, text });
  const ev = await driver.next(wPass, from);
  const p = await passOf(wOwner);
  expect(mo.inbound.body.status === "paid", `gateway status ${mo.inbound.body.status}`);
  expect(p.fares === "24", `external-wallet pass: got ${p.fares} fares (expected 25 - 1)`);
  // replay of the same SMS (new provider id): never charged twice
  const again = await post(`${SMS}/aggregator/mo`, { from: PHONE2, text });
  const p2 = await passOf(wOwner);
  expect(p2.fares === "24", `replay charged again: ${p2.fares}`);
  expect(/ya estaba registrado/.test(again.reply ?? ""), `replay reply "${again.reply}"`);
  expect((await solOf(wOwner)) === 0, "external-wallet owner SOL is not 0");
  return { saw: `wallet pass ${wOwner.slice(0, 8)}…: ${p.mensaje} (delegate ${D.slice(0, 6)}…, cap 4/day)`, sms_chars: text.length, authorize_sig: auth.signature,
    unauthorised_delegate: "401 refused", replay: "not charged", sse_ms_from_sms: Math.round(ev.at - t0), sig: mo.inbound.body.signature };
});

await step("5 OFFLINE: signed QR relayed by the driver's page", async () => {
  const s = setup.slots.find((x) => x.k === 1);
  const { bytes } = buildOfflineFare({ programId: setup.program, relayer: setup.relayer, rider: owner, nonceAccount: s.address, nonceValue: s.value,
    unitName: local.unit, driverToken: unitCache.driver_token, treasury: setup.treasury });
  const payload = qrPayload({ rider: owner, unitName: local.unit, k: 1, signature: signOffline(bytes, rider.secretKey) });
  // a driver cannot forge a fare: a QR signed by another key is refused
  const forged = qrPayload({ rider: owner, unitName: local.unit, k: 1, signature: signOffline(bytes, web3.Keypair.generate().secretKey) });
  const bad = await post(`${API}/driver/relay-qr`, { payload: forged }).then(() => null, (e) => e.status);
  expect(bad === 401, `forged QR not refused (${bad})`);
  const from = driver.count;
  const t0 = performance.now();
  const out = await post(`${API}/driver/relay-qr`, { payload });
  const ev = await driver.next(riderPass, from);
  const p = await passOf(owner);
  expect(p.mensaje === left(22), `got "${p.mensaje}"`);
  return { saw: p.mensaje, qr_chars: payload.length, forged_qr: "401 refused", sse_ms_from_scan: Math.round(ev.at - t0), sig: out.signature };
});

await step("6 SALDO by SMS (fares + offline slots)", async () => {
  const mo = await post(`${SMS}/aggregator/mo`, { from: PHONE, text: "SALDO" });
  expect(mo.reply === `Te quedan ${START + 22} pasajes. Pagos sin internet disponibles: 3.`, `reply "${mo.reply}"`);
  const billing = await get(`${SMS}/billing`, { authorization: enrollBearer });
  return { saw: mo.reply, provider_messages: billing.records.length, pasaje_bs_float: (billing.pasaje_bs_float_cents / 100).toFixed(2) };
});

await step("7 support bot reads the real fare count (soporte /chat -> API /pass)", async () => {
  const p = await passOf(owner);
  const r = await post(`${SOPORTE}/chat`, { text: "¿cuántos pasajes me quedan?", owner, session: randomBytes(8).toString("hex") });
  expect(r.intent === "consultar_pasajes", `intent ${r.intent}`);
  expect(new RegExp(`\\b${p.fares}\\s+pasajes?\\b`).test(r.reply ?? ""), `reply "${r.reply}" does not carry the chain count ${p.fares}`);
  const h = await post(`${SOPORTE}/chat`, { text: "quiero hablar con una persona", owner, session: randomBytes(8).toString("hex") });
  expect(h.handoff === true, "hand-off not triggered");
  return { saw: r.reply, chain_fares: p.fares, handoff: "logged to JSONL" };
});

await step("8 x402: Pasaje agent pays the SMS provider in USDC per message", async () => {
  expect(smsBilled, "step 4 did not bill an SMS");
  expect(process.env.AGG_USDC_ATA && process.env.AGG_USDC_MINT === local.mint, "x402 not configured (AGG_USDC_MINT/AGG_USDC_ATA from local-demo.sh)");
  // web3 + spl-token from the SAME install (scripts/node_modules) so their classes match
  const W = await import("@solana/web3.js");
  const { getOrCreateAssociatedTokenAccount, mintTo, getAccount } = await import("@solana/spl-token");
  const wkey = (n) => W.Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path.join(KEYS, `${n}.json`), "utf8"))));
  const wconn = new W.Connection(RPC, "confirmed");
  const admin = wkey("admin"), aggregator = wkey("aggregator");
  const mint = new W.PublicKey(local.mint);
  // the provider's USDC account (payTo of its 402 answers) — created here by the local admin (rent only)
  const payTo = (await getOrCreateAssociatedTokenAccount(wconn, admin, mint, aggregator.publicKey)).address;
  expect(payTo.toBase58() === process.env.AGG_USDC_ATA, "aggregator ATA differs from the gateway's AGG_USDC_ATA");
  // Pasaje's agent: fresh key; fee payer on the local chain (0.01 SOL) and 1 test USDC from the local mint
  const agent = W.Keypair.generate();
  await W.sendAndConfirmTransaction(wconn, new W.Transaction().add(W.SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: agent.publicKey, lamports: 10_000_000 })), [admin], { commitment: "confirmed" });
  const agentToken = (await getOrCreateAssociatedTokenAccount(wconn, admin, mint, agent.publicKey)).address;
  expect(b58encode(agentAtaOf(agent.publicKey, mint)) === agentToken.toBase58(), "agent's hand-built ATA derivation != spl-token");
  await mintTo(wconn, admin, mint, agentToken, admin, 1_000_000n);
  const want = commissionToUnits(smsBilled.commission_cents, { bsPerUsdc: process.env.AGG_BS_PER_USDC || "1000", decimals: 6 });
  const before = (await getAccount(wconn, payTo, "confirmed")).amount;
  const url = `${SMS}/x402/settle/${encodeURIComponent(smsBilled.message_id)}`;
  const opts = { connection: wconn, payer: agent, usdcMint: local.mint, maxUsdc: "0.05", network: "solana-localnet" };
  const first = await fetch(url, { method: "POST" });
  expect(first.status === 402, `no payment -> expected 402, got ${first.status}`);
  const t0 = performance.now();
  const paid = await payWithX402(url, opts);
  const payMs = Math.round(performance.now() - t0);
  expect(paid.paid && paid.amount === want, `paid ${paid.amount} units, expected ${want}`);
  const after = (await getAccount(wconn, payTo, "confirmed")).amount;
  expect(after - before === want, `provider USDC rose by ${after - before}, expected ${want}`);
  const st = (await wconn.getSignatureStatuses([paid.signature])).value[0];
  expect(st && st.err === null, "settlement tx not on chain");
  const again = await payWithX402(url, opts).then(() => null, (e) => e.status);
  expect(again === 409, `second settle of the same message not refused (${again})`);
  const rec = (await get(`${SMS}/billing`, { authorization: enrollBearer })).records.find((r) => r.message_id === smsBilled.message_id);
  expect(rec?.settled_tx === paid.signature && rec.paid_from === "x402_usdc", "billing record not marked settled");
  return { saw: `402 -> paid ${formatUnits(want, 6)} USDC (${(smsBilled.commission_cents / 100).toFixed(2)} Bs commission) -> provider +${want} units; 2nd settle 409`,
    x402_ms: payMs, sig: paid.signature };
});

driver.close();
const pad =(s, n) => String(s).padEnd(n).slice(0, n);
console.log("\n=== Pasaje local demo ===");
console.log(`${pad("step", 58)} ${pad("result", 6)} ${pad("ms", 6)} detail`);
for (const r of results) {
  const lat = r.sse_ms_from_submit ?? r.sse_ms_from_sms ?? r.sse_ms_from_scan;
  console.log(`${pad(r.step, 58)} ${pad(r.ok ? "PASS" : "FAIL", 6)} ${pad(r.ms, 6)} ${r.ok ? `${r.saw ?? ""}${lat !== undefined ? ` | driver SSE ${lat} ms` : ""}` : r.error}`);
}
writeFileSync(path.join(DATA, "demo-results.json"), JSON.stringify({ at: new Date().toISOString(), results }, null, 2));
const failed = results.filter((r) => !r.ok).length;
console.log(failed ? `\n${failed} step(s) FAILED` : "\nALL PASS");
process.exit(failed ? 1 : 0);
