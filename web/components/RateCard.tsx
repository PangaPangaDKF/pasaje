"use client";
// Live dollar line under the 5 buttons + "Avísame si el dólar cambia" (owner 2026-11-28, extra benefit).
// Polls the API inbox every 60 s while subscribed and shows new alerts as a banner and a system notification.
import { useCallback, useEffect, useRef, useState } from "react";
import { pasajeApi } from "@/lib/api";
import { API_BASE } from "@/lib/config";
import { alertButtonText, newAlerts, rateLine, type RateAlert, type Rates, type RateSub } from "@/lib/rate";

const SEEN_KEY = "pasaje.rate.seen";

export function RateCard({ owner }: { owner: string | null }) {
  const [rates, setRates] = useState<Rates | null>(null);
  const [sub, setSub] = useState<RateSub | null>(null);
  const [fresh, setFresh] = useState<RateAlert | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const seen = useRef<string | null>(null);

  useEffect(() => {
    seen.current = typeof localStorage !== "undefined" ? localStorage.getItem(SEEN_KEY) : null;
    pasajeApi(API_BASE).rate().then(setRates, () => setRates(null));
  }, []);

  const poll = useCallback(async () => {
    if (!owner) return;
    try {
      const s = await pasajeApi(API_BASE).rateAlert(owner);
      setSub(s);
      const n = newAlerts(s.inbox, seen.current);
      if (n.length) {
        setFresh(n[0]);
        seen.current = n[0].at;
        localStorage.setItem(SEEN_KEY, n[0].at);
        if (typeof Notification !== "undefined" && Notification.permission === "granted") new Notification("Pasaje · dólar", { body: n[0].text, icon: "/icon-192.png" });
      }
    } catch {
      setSub(null);
    }
  }, [owner]);

  useEffect(() => {
    void poll();
    const t = setInterval(poll, 60_000);
    return () => clearInterval(t);
  }, [poll]);

  async function toggle() {
    if (!owner) return;
    setBusy(true);
    setErr(null);
    try {
      if (sub) {
        await pasajeApi(API_BASE).rateAlertOff(owner);
        setSub(null);
      } else {
        if (typeof Notification !== "undefined" && Notification.permission === "default") await Notification.requestPermission();
        const s = await pasajeApi(API_BASE).rateAlertOn(owner, 2);
        setSub(s);
        seen.current = s.inbox[0]?.at ?? new Date().toISOString();
        localStorage.setItem(SEEN_KEY, seen.current);
      }
    } catch {
      setErr("No se pudo guardar el aviso. Intenta de nuevo.");
    } finally {
      setBusy(false);
    }
  }

  const line = rateLine(rates);
  if (!line) return null;
  return (
    <section className="rate" aria-label="Tasa del dólar">
      <p className="rate__line">{line}</p>
      {fresh ? (
        <p className="banner banner--rate" role="status">
          {fresh.text}
        </p>
      ) : null}
      {owner ? (
        <button className="btn btn--ghost btn--block" type="button" onClick={toggle} disabled={busy}>
          {alertButtonText(sub)}
        </button>
      ) : null}
      {err ? <p className="muted small">{err}</p> : null}
    </section>
  );
}
