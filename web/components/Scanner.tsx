"use client";
// Camera QR scanner (adapted from breakpoint-album/components/Scanner.tsx: qr-scanner + fallback).
// Unit mode (rider): reads the driver's QR (https://<host>/pagar/<unidad>); with no camera, or if it fails, the rider
// picks the unit from the list ("Elegir unidad", GET /units) by number or name.
// Payload mode (driver): reads the rider's signed offline QR; typed/pasted fallback.
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type QrScannerType from "qr-scanner";
import { parseUnitFromQr, unitSlug } from "@/lib/unit";
import type { UnitChoice } from "@/lib/units";
import { UnitPicker } from "./UnitPicker";

export function Scanner({ onClose, onUnit, onPayload, units, hint = "Escanea el QR de la unidad", sub = "Está pegado cerca del chofer." }: {
  onClose?: () => void;
  /** Unit mode: called with the parsed unit name instead of navigating to /pagar/<unidad>. */
  onUnit?: (unitName: string) => void;
  /** Payload mode (driver scanning a rider's signed QR): raw text; return an error string to keep scanning. */
  onPayload?: (raw: string) => string | null;
  /** Unit mode: the picker's list (offline kit). Without it the picker asks GET /units. */
  units?: UnitChoice[];
  hint?: string;
  sub?: string;
}) {
  const router = useRouter();
  const videoRef = useRef<HTMLVideoElement>(null);
  const scannerRef = useRef<QrScannerType | null>(null);
  const [active, setActive] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [manual, setManual] = useState("");
  const [picking, setPicking] = useState(false);
  const unitMode = !onPayload;

  function pickUnit(unit: string) {
    stop();
    if (onUnit) onUnit(unit);
    else router.push(`/pagar/${encodeURIComponent(unitSlug(unit))}`);
  }

  function go(value: string) {
    if (onPayload) {
      const err = onPayload(value);
      if (err) {
        setError(err);
        return;
      }
      stop();
      return;
    }
    const unit = parseUnitFromQr(value);
    if (!unit) {
      setError("Ese código no es de una unidad de Pasaje. Toca «Elegir unidad» y búscala por número o nombre.");
      return;
    }
    pickUnit(unit);
  }

  async function start() {
    setError(null);
    setStarting(true);
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("Este navegador no da acceso a la cámara.");
      if (!videoRef.current) throw new Error("La cámara no está lista todavía.");
      const { default: QrScanner } = await import("qr-scanner");
      const scanner = new QrScanner(
        videoRef.current,
        (result) => {
          const value = typeof result === "string" ? result : result.data;
          go(value);
        },
        { highlightScanRegion: false, highlightCodeOutline: false, maxScansPerSecond: 4, preferredCamera: "environment" },
      );
      scannerRef.current = scanner;
      await scanner.start();
      setActive(true);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      stop();
      setError(/Permission|NotAllowed/i.test(message) ? "Bloqueaste la cámara. Permítela en el navegador o elige la unidad de la lista." : message);
      if (unitMode) setPicking(true); // camera failed -> "Elegir unidad"
    } finally {
      setStarting(false);
    }
  }

  function stop() {
    scannerRef.current?.stop();
    scannerRef.current?.destroy();
    scannerRef.current = null;
    setActive(false);
  }

  useEffect(() => () => stop(), []);

  // No camera at all -> open "Elegir unidad" straight away (rider).
  useEffect(() => {
    if (!unitMode) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Este teléfono no da acceso a la cámara.");
      setPicking(true);
      return;
    }
    let alive = true;
    import("qr-scanner")
      .then(({ default: QrScanner }) => QrScanner.hasCamera())
      .then((has) => {
        if (alive && !has) {
          setError("No encontré una cámara en este teléfono.");
          setPicking(true);
        }
      })
      .catch(() => {
        /* unknown: keep the camera button */
      });
    return () => {
      alive = false;
    };
  }, [unitMode]);

  return (
    <div className="scan">
      {unitMode && picking ? (
        <>
          {error ? <div className="note note--warn" role="status">{error}</div> : null}
          <h3 className="sheet__sub">Elegir unidad</h3>
          <UnitPicker onPick={pickUnit} units={units} />
          <button className="btn btn--ghost btn--block" type="button" onClick={() => { setError(null); setPicking(false); }}>Usar la cámara</button>
        </>
      ) : (
        <>
          <div className="scan__stage">
            <video ref={videoRef} className="scan__video" muted playsInline aria-label="Vista de la cámara" />
            <div className="scan__frame" aria-hidden="true" />
            {!active ? (
              <div className="scan__hint">
                <strong>{hint}</strong>
                <span>{sub}</span>
                <button className="btn btn--primary" type="button" onClick={start} disabled={starting}>
                  {starting ? "Abriendo cámara…" : "Abrir cámara"}
                </button>
              </div>
            ) : (
              <span className="scan__live">● Cámara activa</span>
            )}
          </div>
          {unitMode ? (
            <button className="btn btn--secondary btn--block" type="button" onClick={() => { stop(); setPicking(true); }}>Elegir unidad</button>
          ) : (
            <form
              className="scan__form"
              onSubmit={(e) => {
                e.preventDefault();
                go(manual);
              }}
            >
              <label htmlFor="psj-code">¿Sin cámara? Pega el código del pasajero</label>
              <div className="row">
                <input id="psj-code" className="input" inputMode="text" value={manual} onChange={(e) => setManual(e.target.value)} placeholder="PSJ1|…" autoComplete="off" spellCheck={false} />
                <button className="btn btn--primary" type="submit">Seguir</button>
              </div>
            </form>
          )}
          {error ? <div className="note note--bad" role="alert">{error}</div> : null}
        </>
      )}
      {onClose ? <button className="btn btn--ghost btn--block" type="button" onClick={() => { stop(); onClose(); }}>Cancelar</button> : null}
    </div>
  );
}
