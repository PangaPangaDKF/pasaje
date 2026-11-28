"use client";
// Test kit card (owner 2026-11-28): shown right after a Solana wallet connects on a test network. One tap = the faucet
// sends test USDC for 20 fares + a little SOL (once per wallet). Coco (EVM pass) and mainnet never see it.
import { useEffect, useState } from "react";
import { FAUCET_BASE } from "@/lib/config";
import { claimMessage, claimTitle, showClaim, type ClaimResult, type ClaimStatus } from "@/lib/claim";

export function ClaimCard({ owner, kind, cluster, onClaimed }: { owner: string | null; kind: string | null; cluster: string; onClaimed?: () => void }) {
  const [status, setStatus] = useState<ClaimStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    setStatus(null);
    setMsg(null);
    if (!FAUCET_BASE || !owner || kind === "coco") return;
    fetch(`${FAUCET_BASE}/claim/${owner}`).then((r) => (r.ok ? r.json() : null)).then(setStatus, () => setStatus(null));
  }, [owner, kind]);

  async function claim() {
    if (!owner) return;
    setBusy(true);
    try {
      const r = await fetch(`${FAUCET_BASE}/claim`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ owner }) });
      const body = (await r.json().catch(() => ({}))) as ClaimResult;
      setMsg({ ok: !!body.ok, text: claimMessage(body) });
      if (body.ok || body.error === "ALREADY_CLAIMED") onClaimed?.();
    } catch {
      setMsg({ ok: false, text: claimMessage({}) });
    } finally {
      setBusy(false);
    }
  }

  if (msg) return <p className={`banner ${msg.ok ? "banner--rate" : "banner--warn"}`} role="status">{msg.text}</p>;
  if (!showClaim({ faucet: FAUCET_BASE, owner, kind, cluster, status })) return null;
  return (
    <section className="claim" aria-label="Kit de prueba">
      <button className="btn btn--pay btn--block" type="button" onClick={claim} disabled={busy}>
        {busy ? "Enviando tu kit…" : claimTitle(status)}
      </button>
      <p className="muted small center">Red de prueba (devnet): estos USDC y SOL no tienen valor real.</p>
    </section>
  );
}
