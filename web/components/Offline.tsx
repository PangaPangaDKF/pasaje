"use client";
// Offline fares on the rider's phone: prepare (online, once) and pay (no internet): build + sign the partial-signed
// transaction with the device key, then deliver it by ONE SMS (saldo) or as a signed QR the driver scans.
import { useEffect, useMemo, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import type { Keypair } from "@solana/web3.js";
import { findUnit, isGsm7Safe, offlineCountText, qrPayload, signOffline, smsBody, smsHref, SMS_MAX, type OfflineKit, type OfflineSlot } from "@/lib/offline";
import type { Signer } from "./useSigner";
import type { useOfflineKit } from "./useOffline";

type KitState = ReturnType<typeof useOfflineKit>;

/** Home card (online): "Preparar pagos sin internet" + "Pagos offline disponibles: K". */
export function OfflinePanel({ signer, off, onUseDevice }: { signer: Signer; off: KitState; onUseDevice: () => void }) {
  const [phone, setPhone] = useState("");
  if (signer.kind === "coco") {
    return (
      <section className="card card--quiet">
        <h3 className="card__title">Pagar sin internet</h3>
        <p className="muted small">Dentro de Coco los pagos son en línea. Para pagar sin datos, abre Pasaje en el navegador de tu teléfono.</p>
      </section>
    );
  }
  if (signer.kind !== "device") {
    return (
      <section className="card card--quiet">
        <h3 className="card__title">Pagar sin internet</h3>
        <p className="muted small">Los pagos sin internet se firman con la billetera de este teléfono (tu billetera externa no abre sin datos).</p>
        <button className="btn btn--ghost btn--block" type="button" onClick={onUseDevice}>Usar billetera de este teléfono</button>
      </section>
    );
  }
  const k = off.available.length;
  return (
    <section className="card card--quiet">
      <div className="card__row">
        <h3 className="card__title">Pagar sin internet</h3>
        {off.kit ? <span className={`badge ${k > 0 ? "badge--ok" : ""}`}>{k} listos</span> : null}
      </div>
      {off.kit ? (
        <p className="muted small">
          {offlineCountText(k)}. Sin datos, escanea el QR de la unidad y envía un SMS (o muestra tu QR al chofer).
          {off.kit.simulated ? " · servidor en modo demo" : ""}
        </p>
      ) : (
        <p className="muted small">Prepara tus pagos mientras tienes internet. Después pagas sin datos, con un SMS desde tu saldo.</p>
      )}
      {!off.kit ? (
        <input className="input" inputMode="tel" placeholder="Tu número (para el SMS), opcional" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" />
      ) : null}
      <button className="btn btn--secondary btn--block" type="button" disabled={off.busy} onClick={() => off.prepare(phone.trim() || undefined)}>
        {off.busy ? "Preparando…" : off.kit ? "Renovar pagos sin internet" : "Preparar pagos sin internet"}
      </button>
      {off.error ? <p className="note note--bad">{off.error}</p> : null}
    </section>
  );
}

type PayState = { s: "signed"; slot: OfflineSlot; body: string; qr: string } | { s: "error"; msg: string };

/** No internet: sign for this unit and hand over SMS / QR. The slot is marked used locally at signing time. */
export function OfflinePay({ unitName, kit, available, device, onConsume, onClose }: {
  unitName: string;
  kit: OfflineKit;
  available: OfflineSlot[];
  device: Keypair;
  onConsume: (k: number) => void;
  onClose: () => void;
}) {
  const [view, setView] = useState<"sms" | "qr">("sms");
  const state = useMemo<PayState>(() => {
    const unit = findUnit(kit, unitName);
    if (!unit) return { s: "error", msg: `La ${unitName} no estaba en tu lista sin internet. Conéctate una vez y renueva tus pagos.` };
    const slot = available[0];
    if (!slot) return { s: "error", msg: "Ya usaste todos tus pagos sin internet. Conéctate una vez para renovarlos." };
    try {
      const { signature } = signOffline(kit, slot, unit, device);
      return { s: "signed", slot, body: smsBody(unit.name, slot.k, signature), qr: qrPayload(kit.owner, unit.name, slot.k, signature) };
    } catch (e) {
      return { s: "error", msg: e instanceof Error ? e.message : String(e) };
    }
    // Sign ONCE per sheet: one tap = one signature.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // A signature now exists for this slot: count it as spent on this phone right away (a slot works once on chain).
  const [consumed, setConsumed] = useState(false);
  function consumeOnce() {
    if (state.s === "signed" && !consumed) {
      setConsumed(true);
      onConsume(state.slot.k);
    }
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(consumeOnce, []);

  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-label="Pagar sin internet">
      <div className="sheet__panel">
        <div className="sheet__head">
          <h2>Pagar sin internet</h2>
          <button className="icon-btn" type="button" onClick={() => { consumeOnce(); onClose(); }} aria-label="Cerrar">✕</button>
        </div>
        {state.s === "error" ? (
          <>
            <p className="note note--bad">{state.msg}</p>
            <button className="btn btn--primary btn--block" type="button" onClick={onClose}>Volver</button>
          </>
        ) : (
          <>
            <div className="confirm confirm--tight">
              <span className="confirm__kicker">Firmado en tu teléfono · sin internet</span>
              <h3 className="confirm__unit">{findUnit(kit, unitName)?.name ?? unitName}</h3>
              <p className="confirm__route">{findUnit(kit, unitName)?.route ?? ""}</p>
              <p className="confirm__fare">1 pasaje</p>
            </div>
            <div className="seg" role="tablist">
              <button type="button" role="tab" aria-selected={view === "sms"} className={`seg__b ${view === "sms" ? "seg__b--on" : ""}`} onClick={() => setView("sms")}>Por SMS</button>
              <button type="button" role="tab" aria-selected={view === "qr"} className={`seg__b ${view === "qr" ? "seg__b--on" : ""}`} onClick={() => setView("qr")}>QR al chofer</button>
            </div>
            {view === "sms" ? (
              <div className="smsbox">
                <p className="smsbox__label">Mensaje (1 SMS · {state.body.length}/{SMS_MAX} caracteres{isGsm7Safe(state.body) ? "" : " · ¡no GSM-7!"})</p>
                <code className="smsbox__body">{state.body}</code>
                {kit.sms_number ? (
                  <a className="btn btn--pay btn--block" href={smsHref(kit.sms_number, state.body)} onClick={consumeOnce}>Enviar SMS a {kit.sms_number}</a>
                ) : (
                  <p className="note note--warn">El servidor no configuró el número del proveedor de SMS. Usa el QR al chofer.</p>
                )}
                <p className="muted small center">Se paga con tu saldo{kit.sms_cost_bs ? ` (${kit.sms_cost_bs} Bs por mensaje)` : ""}. El chofer recibe el aviso cuando el SMS llega a Pasaje.</p>
              </div>
            ) : (
              <div className="qrbox qrbox--rider">
                <div className="qrbox__qr"><QRCodeSVG value={state.qr} size={260} level="M" marginSize={2} /></div>
                <p className="muted small center">El chofer lo escanea con su teléfono (con internet) en «Escanear pago sin internet».</p>
                <button className="btn btn--primary btn--block" type="button" onClick={() => { consumeOnce(); onClose(); }}>Listo, ya lo escaneó</button>
              </div>
            )}
            <p className="muted small center">{offlineCountText(consumed ? available.length : Math.max(0, available.length - 1))} después de este.</p>
          </>
        )}
      </div>
    </div>
  );
}
