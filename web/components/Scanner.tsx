"use client";
// Camera QR scanner (adapted from breakpoint-album/components/Scanner.tsx: qr-scanner + typed fallback).
// Reads the driver's QR (https://<host>/pagar/<unidad>) and goes to the payment screen.
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type QrScannerType from "qr-scanner";
import { parseUnitFromQr, unitSlug } from "@/lib/unit";

export function Scanner({ onClose, onUnit, onPayload, hint = "Escanea el QR de la unidad", sub = "Está pegado cerca del chofer." }: {
  onClose?: () => void;
  /** Unit mode: called with the parsed unit name instead of navigating to /pagar/<unidad>. */
  onUnit?: (unitName: string) => void;
  /** Payload mode (driver scanning a rider's signed QR): raw text; return an error string to keep scanning. */
  onPayload?: (raw: string) => string | null;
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
      setError("Ese código no es de una unidad de Pasaje. Escribe el número de la unidad, por ejemplo 14.");
      return;
    }
    stop();
    if (onUnit) onUnit(unit);
    else router.push(`/pagar/${encodeURIComponent(unitSlug(unit))}`);
  }

  async function start() {
    setError(null);
    setStarting(true);
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("Este navegador no da acceso a la cámara. Escribe el número de la unidad abajo.");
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
      setError(/Permission|NotAllowed/i.test(message) ? "Bloqueaste la cámara. Permítela en el navegador o escribe el número de la unidad." : message);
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

  return (
    <div className="scan">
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
      <form
        className="scan__form"
        onSubmit={(e) => {
          e.preventDefault();
          go(manual);
        }}
      >
        <label htmlFor="unidad">{onPayload ? "¿Sin cámara? Pega el código del pasajero" : "¿Sin cámara? Escribe la unidad"}</label>
        <div className="row">
          <input id="unidad" className="input" inputMode="text" value={manual} onChange={(e) => setManual(e.target.value)} placeholder={onPayload ? "PSJ1|…" : "14"} autoComplete="off" spellCheck={false} />
          <button className="btn btn--primary" type="submit">Seguir</button>
        </div>
      </form>
      {error ? <div className="note note--bad" role="alert">{error}</div> : null}
      {onClose ? <button className="btn btn--ghost btn--block" type="button" onClick={() => { stop(); onClose(); }}>Cancelar</button> : null}
    </div>
  );
}
