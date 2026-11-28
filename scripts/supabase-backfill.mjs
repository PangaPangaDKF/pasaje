#!/usr/bin/env node
// One-shot: copy the notifier's local payments JSONL (rows already in the Supabase `payments` shape) into Supabase.
// Idempotent: upsert with ignore-duplicates on (sig, ix), so running it twice changes nothing.
// Key: SUPABASE_KEY or SUPABASE_KEY_FILE (default ~/.config/pasaje/supabase-server.key). The key is never printed.
// Usage: node scripts/supabase-backfill.mjs [payments.jsonl]   (default /mnt/wsl/trabajo/psj-devnet-data/notifier/payments.jsonl)
import { readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { supabaseKey, paymentRow } from "../notifier/src/channels/payments-sink.mjs";

const file = process.argv[2] || "/mnt/wsl/trabajo/psj-devnet-data/notifier/payments.jsonl";
const url = (process.env.SUPABASE_URL || "https://bmsbtwatvtdwnsbedpwo.supabase.co").replace(/\/+$/, "");
const key = supabaseKey({ ...process.env, SUPABASE_KEY_FILE: process.env.SUPABASE_KEY_FILE || `${homedir()}/.config/pasaje/supabase-server.key` });
if (!key) { console.error("backfill: no Supabase server key (SUPABASE_KEY / SUPABASE_KEY_FILE): nothing sent"); process.exit(2); }
if (!existsSync(file)) { console.error(`backfill: ${file} not found`); process.exit(2); }

const keys = Object.keys(paymentRow({}));
const rows = [];
for (const line of readFileSync(file, "utf8").split("\n")) {
  if (!line.trim()) continue;
  let r; try { r = JSON.parse(line); } catch { continue; }
  if (typeof r?.sig !== "string" || !Number.isInteger(r?.ix)) continue;
  rows.push(Object.fromEntries(keys.filter((k) => r[k] != null).map((k) => [k, r[k]]))); // omitted = column default
}
let sent = 0;
for (let i = 0; i < rows.length; i += 200) {
  const batch = rows.slice(i, i + 200);
  const r = await fetch(`${url}/rest/v1/payments?on_conflict=sig,ix`, {
    method: "POST",
    headers: { apikey: key, authorization: `Bearer ${key}`, "content-type": "application/json", prefer: "resolution=ignore-duplicates,return=minimal,missing=default" },
    body: JSON.stringify(batch),
  });
  if (!r.ok) { console.error(`backfill: Supabase HTTP ${r.status} after ${sent} rows`); process.exit(1); }
  sent += batch.length;
}
console.log(`backfill: ${sent} payment rows upserted (duplicates ignored) from ${rows.length} valid lines`);
