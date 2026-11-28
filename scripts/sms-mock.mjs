#!/usr/bin/env node
// SIMULATED CARRIER (local demo): stands in for the rider's phone sending ONE SMS from its normal SMS app.
//   node scripts/sms-mock.mjs "<SMS body shown by the page>" [owner]
// With [owner] (the page's public wallet address) it first enrolls the demo number (+58 412 1234567) to that wallet,
// then posts the text to the mock aggregator (sms-gateway AGG_MOCK=1): tariff charged to "saldo", signed MO, the
// gateway redeems the fare through the API, and the reply SMS comes back in the output.
// Reads the enroll token from $PSJ_DATA/enroll.token (mode 600, written by demo-up.sh / local-demo.sh; never printed).
import { readFileSync } from "node:fs";
import path from "node:path";

const DATA = process.env.PSJ_DATA || "/mnt/wsl/trabajo/psj-demo-data";
const SMS = process.env.SMS_URL || "http://127.0.0.1:8792";
const PHONE = process.env.PSJ_PHONE || "+584121234567";
const [text, owner] = process.argv.slice(2);
if (!text || !/^(PSJ |SALDO)/i.test(text)) { console.error('usage: node scripts/sms-mock.mjs "PSJ unidad 14 0 <firma>" <owner>   |   "SALDO"'); process.exit(2); }
const token = readFileSync(path.join(DATA, "enroll.token"), "utf8").trim();
const auth = { authorization: `Bearer ${Buffer.from(token, "utf8").toString("base64")}`, "content-type": "application/json" };
if (owner) {
  const r = await fetch(`${SMS}/enroll-offline`, { method: "POST", headers: auth, body: JSON.stringify({ phone_e164: PHONE, owner }) });
  if (!r.ok) { console.error("enroll failed", r.status, await r.text()); process.exit(1); }
}
const t0 = performance.now();
const r = await fetch(`${SMS}/aggregator/mo`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ from: PHONE, text }) });
const out = await r.json().catch(() => ({}));
console.log(JSON.stringify({ http: r.status, ms: Math.round(performance.now() - t0), ...out }, null, 2));
process.exit(r.ok ? 0 : 1);
