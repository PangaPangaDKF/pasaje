"use client";
// Offline fares on the rider's phone: prepare (online, once) and pay (no internet): build + sign the partial-signed
// transaction, then deliver it by ONE SMS (saldo) or as a signed QR the driver scans.
// Who signs offline: the device wallet key itself, or — with an EXTERNAL wallet (Phantom/Solflare cannot sign without
// data) — a delegate key kept in this browser that the wallet authorised once on-chain (lib/offline-delegate.ts).
import { useEffect, useMemo, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import type { Keypair } from "@solana/web3.js";
import { findUnit, isGsm7Safe, kitMode, offlineCountText, qrPayload, signOffline, smsBody, smsHref, SMS_MAX, type OfflineKit, type OfflineSlot } from "@/lib/offline";
import { DELEGATE_CAP, DELEGATE_COPY } from "@/lib/offline-delegate";
import type { Signer } from "./useSigner";
import type { useOfflineKit } from "./useOffline";

type KitState = ReturnType<typeof useOfflineKit>;

/** "Preparar pago sin internet" screen (online): prepare/renew the offline slots + "Pagos offline disponibles: K". */
export function OfflinePanel({ signer, off, onUseDevice }: { signer: Signer; off: KitState; onUseDevice: () => void }) {
  if (signer.kind === "coco") {
    return (
      <section className="card card--quiet">
        <p className="muted small">Dentro de Coco los pagos son en línea. Para pagar sin datos, abre Pasaje en el navegador de tu teléfono.</p>
      </section>
    );
  }
  if (signer.kind === "wallet") return <DelegatePanel signer={signer} off={off} onUseDevice={onUseDevice} />;
  if (signer.kind !== "device") return null;
  const k = off.available.length;
  return (
    <section className="card card--quiet">
      {off.kit ? (
        <div className="card__row">
          <span className="card__title">Pagos listos en este teléfono</span>
          <span className={`badge ${k > 0 ? "badge--ok" : ""}`}>{k} listos</span>
        </div>
      ) : null}
      {off.kit ? (
        <p className="muted small">
          {offlineCountText(k)}. Sin datos, escanea el QR de la unidad y envía un SMS (o muestra tu QR al chofer).
        </p>
      ) : (
        <p className="muted small">Prepara tus pagos mientras tienes internet. Después pagas sin datos, con un SMS desde tu saldo.</p>
      )}
      <button className="btn btn--secondary btn--block" type="button" disabled={off.busy} onClick={() => off.prepare()}>
        {off.busy ? "Preparando…" : off.kit ? "Renovar pagos sin internet" : "Preparar pagos sin internet"}
      </button>
      {off.error ? <p className="note note--bad">{off.error}</p> : null}
    </section>
  );
}

/** External wallet: authorise this phone once (set_sms_delegate, cap/day), prepare the slots, "Quitar" revokes. */
function DelegatePanel({ signer, off, onUseDevice }: { signer: Signer; off: KitState; onUseDevice: () => void }) {
  const k = off.available.length;
  const cap = off.kit?.max_per_day ?? DELEGATE_CAP;
  if (!signer.canSignMessage) {
    return (
      <section className="card card--quiet">
        <p className="muted small">Tu billetera no permite firmar mensajes, así que no puede autorizar este teléfono. Para pagar sin datos usa la billetera de este teléfono.</p>
        <button className="btn btn--ghost btn--block" type="button" onClick={onUseDevice}>Usar billetera de este teléfono</button>
      </section>
    );
  }
  return (
    <section className="card card--quiet">
      {off.kit ? (
        <div className="card__row">
          <span className="card__title">Este teléfono está autorizado</span>
          <span className={`badge ${k > 0 ? "badge--ok" : ""}`}>{k} listos</span>
        </div>
      ) : null}
      <p className="muted small">{DELEGATE_COPY(cap)}</p>
      {off.kit ? (
        <p className="muted small">{offlineCountText(k)}. Sin datos, escanea el QR de la unidad y envía un SMS (o muestra tu QR al chofer). Hasta {cap} por día.</p>
      ) : null}
      <button className="btn btn--secondary btn--block" type="button" disabled={off.busy} onClick={() => off.prepare()}>
        {off.busy ? "Esperando tu billetera…" : off.kit ? "Renovar pagos sin internet" : "Autorizar este teléfono"}
      </button>
      {off.kit ? (
        <button className="btn btn--ghost btn--block" type="button" disabled={off.busy} onClick={() => off.revoke()}>Quitar</button>
      ) : null}
      {off.error ? <p className="note note--bad">{off.error}</p> : null}
    </section>
  );
}

type PayState = { s: "signed"; slot: OfflineSlot; body: string; qr: string } | { s: "error"; msg: string };

/** No internet: sign for this unit and hand over SMS / QR. The slot is marked used locally at signing time. */
export function OfflinePay({ unitName, kit, available, signingKey, onConsume, onClose }: {
  unitName: string;
  kit: OfflineKit;
  available: OfflineSlot[];
  /** the device wallet key (owner mode) or the delegate key the external wallet authorised (delegate mode) */
  signingKey: Keypair;
  onConsume: (slot: OfflineSlot) => void;
  onClose: () => void;
}) {
  const [view, setView] = useState<"sms" | "qr">("sms");
  const state = useMemo<PayState>(() => {
    const unit = findUnit(kit, unitName);
    if (!unit) return { s: "error", msg: `La ${unitName} no estaba en tu lista sin internet. Conéctate una vez y renueva tus pagos.` };
    const slot = available[0];
    if (!slot) return { s: "error", msg: "Ya usaste todos tus pagos sin internet. Conéctate una vez para renovarlos." };
    try {
      const mode = kitMode(kit);
      const { signature } = signOffline(kit, slot, unit, signingKey);
      return { s: "signed", slot, body: smsBody(unit.name, slot.k, signature, mode), qr: qrPayload(kit.owner, unit.name, slot.k, signature, mode) };
    } catch (e) {
      return { s: "error", msg: "No se pudo preparar este pago sin internet. Conéctate una vez y renueva tus pagos." };
    }
    // Sign ONCE per sheet: one tap = one signature.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // A signature now exists for this slot: count it as spent on this phone right away (a slot works once on chain).
  const [consumed, setConsumed] = useState(false);
  function consumeOnce() {
    if (state.s === "signed" && !consumed) {
      setConsumed(true);
      onConsume(state.slot);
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
