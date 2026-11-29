"use client";
// Driver (UI SPEC 2026-11-28): unit QR, "Activar avisos", live green "Pasaje recibido" cards (notifier SSE + vibration +
// sound + notification). Offline payments arrive by SMS (scan button hidden, ?escanear=1). Nothing else (+ the support bubble).
import { useCallback, useEffect, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { API_BASE, NOTIFIER_BASE } from "@/lib/config";
import { pasajeApi, type UnitInfo } from "@/lib/api";
import { messageFor } from "@/lib/errors";
import { payUrl } from "@/lib/unit";
import { parseFarePayload, toFareCard, agoText, addCard, type FareCard } from "@/lib/fare-event";
import { useApiHealth, useNotifierHealth, isSimulated } from "./useHealth";
import { StatusBanners } from "./StatusBanners";
import { SoporteBubble } from "./SoporteBubble";
import { Scanner } from "./Scanner";
import { normalizeUnit, parseQrPayload } from "@/lib/offline";
import { clusterLabel } from "@/lib/format";

type Live = "connecting" | "live" | "reconnecting";

function BellIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ verticalAlign: "-4px", marginRight: 6 }}>
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </svg>
  );
}

function beep(ctx: AudioContext) {
  const t = ctx.currentTime;
  for (const [f, d] of [[880, 0], [1320, 0.16]] as const) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t + d);
    g.gain.exponentialRampToValueAtTime(0.4, t + d + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.14);
    o.connect(g).connect(ctx.destination);
    o.start(t + d);
    o.stop(t + d + 0.15);
  }
}

export function DriverPanel({ unitName }: { unitName: string }) {
  const apiHealth = useApiHealth();
  const nHealth = useNotifierHealth();
  const simulated = isSimulated(apiHealth) || (nHealth.state === "up" && nHealth.data.simulated === true);
  const [unit, setUnit] = useState<UnitInfo | null>(null);
  const [unitErr, setUnitErr] = useState<string | null>(null);
  const [origin, setOrigin] = useState("");
  const [cards, setCards] = useState<FareCard[]>([]);
  const [live, setLive] = useState<Live>("connecting");
  const [now, setNow] = useState(() => Date.now());
  const [alerts, setAlerts] = useState<{ on: boolean; perm: string }>({ on: false, perm: "default" });
  const [flash, setFlash] = useState<string | null>(null);
  const [scan, setScan] = useState(false);
  const [showScan, setShowScan] = useState(false);
  useEffect(() => { setShowScan(new URLSearchParams(window.location.search).get("escanear") === "1"); }, []);
  const [redeem, setRedeem] = useState<{ s: "working" } | { s: "ok"; text: string } | { s: "error"; text: string } | null>(null);
  const audio = useRef<AudioContext | null>(null);
  const swReg = useRef<ServiceWorkerRegistration | null>(null);
  const simRef = useRef(simulated);
  simRef.current = simulated;

  useEffect(() => setOrigin(window.location.origin), []);
  useEffect(() => {
    pasajeApi(API_BASE).unit(unitName).then(setUnit, (e) => setUnitErr(messageFor(e, "carga")));
  }, [unitName]);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const announce = useCallback((c: FareCard) => {
    setFlash(c.key);
    setTimeout(() => setFlash((k) => (k === c.key ? null : k)), 4000);
    try {
      navigator.vibrate?.([200, 80, 200]);
    } catch {
      /* not supported */
    }
    if (audio.current) beep(audio.current);
    if (swReg.current && typeof Notification !== "undefined" && Notification.permission === "granted") {
      void swReg.current.showNotification(c.title, {
        body: `${c.unitName || unitName} · ${c.faresText}${c.amountUsdc ? ` · ${c.amountUsdc} USDC` : ""} · pasajero ${c.alias}`,
        tag: c.key,
        icon: "/icon.svg",
        data: { url: window.location.pathname },
      });
    }
  }, [unitName]);

  // Today's fares (history), then the live stream. The SAME /today poll runs every 4 s as a backstop: some proxies hold
  // SSE back (PROVEN 2026-11-28: the Cloudflare quick tunnel delivered 0 bytes of the stream while /today worked).
  // New cards found by a poll announce like live ones; the first load (history) does not.
  useEffect(() => {
    const base = `${NOTIFIER_BASE}/driver/${encodeURIComponent(unitName)}`;
    let first = true;
    // Live = updates are arriving: the SSE hello OR a successful /today poll (the quick tunnel can hold SSE, L-076).
    let lastOk = 0;
    const stale = () => Date.now() - lastOk > 10_000;
    const loadToday = () => fetch(`${base}/today`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { fares?: unknown[] } | null) => {
        // a non-OK answer (e.g. a 502 from the Vercel proxy) is not "live" (audit H5)
        if (!d?.fares) { if (stale()) setLive("reconnecting"); return; }
        lastOk = Date.now();
        setLive("live");
        const list = d.fares
          .map((f) => parseFarePayload(JSON.stringify(f)))
          .filter((p): p is NonNullable<typeof p> => p !== null)
          .map((p) => toFareCard(p, { simulated: simRef.current }))
          .sort((a, b) => b.confirmedAtMs - a.confirmedAtMs);
        if (first) {
          first = false;
          setCards((cur) => list.reduceRight((acc, c) => (acc.some((x) => x.key === c.key) ? acc : [...acc, c].sort((a, b) => b.confirmedAtMs - a.confirmedAtMs)), cur));
          return;
        }
        setCards((cur) => {
          let next = cur;
          for (const c of [...list].reverse()) {
            const n = addCard(next, c);
            if (n !== next) announce(c);
            next = n;
          }
          return next;
        });
      })
      .catch(() => {
        /* the banner shows the notifier is down */
        if (stale()) setLive("reconnecting");
      });
    void loadToday();
    const poll = setInterval(() => void loadToday(), 4000);

    const es = new EventSource(`${base}/stream`);
    es.addEventListener("hello", () => { lastOk = Date.now(); setLive("live"); });
    es.addEventListener("pasaje", (e) => {
      const p = parseFarePayload((e as MessageEvent).data);
      if (!p) return;
      lastOk = Date.now();
      const card = toFareCard(p, { simulated: simRef.current });
      setCards((cur) => {
        const next = addCard(cur, card);
        if (next !== cur) announce(card);
        return next;
      });
    });
    es.onerror = () => { if (stale()) setLive("reconnecting"); };
    return () => { es.close(); clearInterval(poll); };
  }, [unitName, announce]);

  async function enableAlerts() {
    try {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (Ctx) {
        audio.current = audio.current ?? new Ctx();
        await audio.current.resume();
        beep(audio.current);
      }
    } catch {
      /* no audio */
    }
    try {
      navigator.vibrate?.(120);
    } catch {
      /* no vibration */
    }
    let perm = "unsupported";
    if ("serviceWorker" in navigator) {
      try {
        swReg.current = await navigator.serviceWorker.register("/sw.js");
      } catch {
        swReg.current = null;
      }
    }
    if (typeof Notification !== "undefined") perm = await Notification.requestPermission();
    setAlerts({ on: true, perm });
  }

  /** Rider's signed offline QR -> POST /driver/relay-qr (the API verifies the rider signature, co-signs, submits). */
  function onPayload(raw: string): string | null {
    const p = parseQrPayload(raw);
    if (!p) return "Ese QR no es un pago sin internet de Pasaje.";
    let mine = "";
    try {
      mine = normalizeUnit(unit?.name ?? unitName);
    } catch {
      /* display-only name */
    }
    if (p.unit !== mine) return `Ese pago es para otra unidad (${p.unit}).`;
    setScan(false);
    setRedeem({ s: "working" });
    pasajeApi(API_BASE)
      .relayQr(raw.trim())
      .then((r) => {
        if (!r.ok) throw new Error("no confirmado");
        const left = r.fares_left ? ` Al pasajero le quedan ${r.fares_left}.` : "";
        setRedeem({ s: "ok", text: r.duplicate ? "Ese pago ya estaba cobrado (no se cobró dos veces)." : `Pago sin internet cobrado y confirmado en Solana.${left}` });
        // the green card itself arrives from the notifier (chain event); add it now in case the stream is slow
        if (r.signature && !r.duplicate) {
          const card = toFareCard(
            { key: `${r.signature}:0`, signature: r.signature, unit: unit?.unit ?? "", unit_name: unit?.name ?? unitName, fares: 1, rider: `${p.owner.slice(0, 4)}…${p.owner.slice(-4)}`, confirmed_at: new Date().toISOString() },
            { simulated: simRef.current },
          );
          setCards((cur) => {
            const next = addCard(cur, card);
            if (next !== cur) announce(card);
            return next;
          });
        }
      })
      .catch((e) => setRedeem({ s: "error", text: messageFor(e, "cobro") }));
    return null;
  }

  // "verificado en Solana" only when the API is reachable AND reports a real chain (cards from history included).
  const chainOk = apiHealth.state === "up" && !simulated;
  const qrValue = origin ? payUrl(origin, unit?.name ?? unitName) : "";

  return (
    <main className="page page--driver">
      <header className="topbar">
        <span className="brand">Pasaje · Chofer</span>
        <span className={`live live--${live}`}>{live === "live" ? "● En vivo" : live === "connecting" ? "Conectando…" : "Reconectando…"}</span>
      </header>
      <StatusBanners api={apiHealth} notifier={nHealth} />

      <section className="unitcard">
        <h1>{unit?.name ?? unitName}</h1>
        <p className="muted">{unit?.route ?? (unitErr ? unitErr : "…")}</p>
      </section>

      {!alerts.on ? (
        <button className="btn btn--pay btn--block" type="button" onClick={enableAlerts}><BellIcon /> Activar avisos</button>
      ) : (
        <p className="note note--ok">
          Avisos activos: sonido y vibración{alerts.perm === "granted" ? " + notificaciones" : alerts.perm === "denied" ? " (notificaciones bloqueadas en el navegador)" : ""}. Deja esta pantalla abierta.
        </p>
      )}

      {/* owner 2026-11-28: the driver does not need a scan button; offline payments arrive by SMS. Kept only behind ?escanear=1 for tests. */}
      {showScan ? <button className="btn btn--secondary btn--block" type="button" onClick={() => { setRedeem(null); setScan(true); }}>Escanear pago sin internet</button> : null}
      {redeem ? (
        <p className={`note ${redeem.s === "ok" ? "note--ok" : redeem.s === "error" ? "note--bad" : ""}`} role="status">
          {redeem.s === "working" ? "Verificando la firma del pasajero y enviando a Solana…" : redeem.text}
        </p>
      ) : null}
      {scan ? (
        <div className="sheet" role="dialog" aria-modal="true" aria-label="Escanear pago sin internet">
          <div className="sheet__panel">
            <div className="sheet__head"><h2>Pago sin internet</h2></div>
            <Scanner onPayload={onPayload} onClose={() => setScan(false)} hint="Escanea el QR del pasajero" sub="El pasajero lo muestra en «Pagar sin internet»." />
          </div>
        </div>
      ) : null}

      <section className="fares" aria-live="polite">
        {cards.length === 0 ? (
          <p className="muted center">Aún no hay pasajes hoy. Cuando un pasajero pague, aparece aquí al instante.</p>
        ) : (
          cards.map((c) => (
            <article key={c.key} className={`fare ${flash === c.key ? "fare--new" : ""} ${c.verified && chainOk ? "" : "fare--sim"}`}>
              <div className="fare__head">
                <span className="fare__title">{c.title}</span>
                <span className="fare__ago">{agoText(c.confirmedAtMs, now)}</span>
              </div>
              <p className="fare__meta">
                pasajero <b>{c.alias}</b>
                {c.amountUsdc ? ` · ${c.amountUsdc} USDC` : ""}
              </p>
              <p className="fare__ok">{c.verified && chainOk ? `${c.verifiedText} · ${clusterLabel(apiHealth.state === "up" ? apiHealth.data.cluster : "")}` : apiHealth.state === "up" ? "Simulado · modo demo (no es una transacción real)" : "Sin verificar: no hay conexión con la API"}</p>
            </article>
          ))
        )}
      </section>

      <section className="qrbox" id="qr">
        <p className="qrbox__title">QR de la unidad</p>
        <div className="qrbox__qr">{qrValue ? <QRCodeSVG value={qrValue} size={232} level="M" marginSize={2} /> : null}</div>
        <p className="qrbox__name">{unit?.name ?? unitName}</p>
        <p className="qrbox__url">{qrValue}</p>
        <p className="muted small center">El pasajero lo escanea con la cámara del teléfono y paga con un toque.</p>
        <button className="btn btn--ghost btn--block noprint" type="button" onClick={() => window.print()}>Imprimir QR</button>
      </section>
      <SoporteBubble />
    </main>
  );
}
