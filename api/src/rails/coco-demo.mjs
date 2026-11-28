// Coco "path A": a FREE devnet test plan for a Coco rider, so the demo shows "Coco signs, Solana verifies" with NO real
// money. Never touches an EVM chain or any USDC on EVM: it only asks the operator for credit_pack on Solana devnet/localnet
// (the program moves devnet test USDC backing from the operator, as with every rail).
// Off unless COCO_DEMO_CREDIT=1 AND CLUSTER is devnet/localnet. Once per owner (persisted JSON), rate-limited, idempotent.
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import path from "node:path";
import { railRef } from "../operator.mjs";
import { ApiError } from "../intents.mjs";
import { KIND } from "../program-contract.mjs";
import { disabled } from "./index.mjs";

export const DEMO_CLUSTERS = Object.freeze(["devnet", "localnet"]);
export const DEFAULT_DEMO_FARES = 25; // same as the Pollar launch plan (web/lib/pollar.ts POLLAR_FARES, web/lib/plans.ts)

function loadGrants(file) {
  if (!file || !existsSync(file)) return {};
  try { const j = JSON.parse(readFileSync(file, "utf8")); return j && typeof j === "object" ? j : {}; } catch { return {}; }
}
function saveGrants(file, grants) {
  if (!file) return;
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(grants), { mode: 0o600 });
  renameSync(tmp, file);
}

export function cocoDemoCredit({ operator, cluster = process.env.CLUSTER || "devnet", enabled = process.env.COCO_DEMO_CREDIT === "1",
  fares = Number(process.env.COCO_DEMO_FARES || DEFAULT_DEMO_FARES), file = null, nowS = () => Math.floor(Date.now() / 1000),
  maxPerHour = 20, maxPerIpPerHour = 3, maxTotal = 200 } = {}) {
  const grants = loadGrants(file);
  const inflight = new Map();
  let recent = []; // [{t, ip}]

  const status = () => {
    if (!enabled) return disabled("COCO_DEMO_CREDIT!=1 (devnet test plan for Coco is off)");
    if (!DEMO_CLUSTERS.includes(cluster)) return disabled(`cluster ${cluster} is not devnet/localnet`);
    if (!Number.isInteger(fares) || fares < 1 || fares > 100) return disabled("bad COCO_DEMO_FARES");
    const op = operator.status();
    if (!op.enabled) return disabled(op.reason.replace(/^disabled: /, ""));
    return { enabled: true, fares, cluster, mode: op.mode === "LIVE" ? "LIVE" : "SIMULATED (credit_pack built, not sent)" };
  };

  async function credit(body, ip = null) {
    const st = status();
    if (!st.enabled) throw new ApiError("DEMO_DISABLED", 503, st.reason);
    const owner = typeof body?.owner === "string" ? body.owner.toLowerCase() : "";
    if (!/^0x[0-9a-f]{40}$/.test(owner)) throw new ApiError("BAD_OWNER", 400, "owner must be the 0x EVM address that signs in Coco");
    if (grants[owner]) return { ...grants[owner], ok: true, duplicate: true };
    if (inflight.has(owner)) return inflight.get(owner);
    const t = nowS();
    recent = recent.filter((r) => r.t > t - 3600);
    if (Object.keys(grants).length >= maxTotal) throw new ApiError("DEMO_EXHAUSTED", 429, "se acabaron los planes de prueba de hoy");
    if (recent.length >= maxPerHour) throw new ApiError("RATE_LIMITED", 429, "muchos planes de prueba en esta hora; intenta más tarde");
    if (ip && recent.filter((r) => r.ip === ip).length >= maxPerIpPerHour) throw new ApiError("RATE_LIMITED", 429, "ya pediste planes de prueba desde aquí; intenta más tarde");
    recent.push({ t, ip });
    const p = (async () => {
      const res = await operator.credit({ rail: "coco-demo", owner, kind: KIND.EVM, fares: st.fares, ref: railRef("coco-demo", cluster, owner) });
      const rec = { owner, fares: st.fares, cluster, simulated: !!res.simulated, signature: res.signature ?? null, at: new Date(t * 1000).toISOString() };
      grants[owner] = rec;
      saveGrants(file, grants);
      return { ...rec, ok: true, duplicate: !!res.duplicate };
    })();
    inflight.set(owner, p);
    try { return await p; } finally { inflight.delete(owner); }
  }

  return { status, credit, _grants: grants };
}
