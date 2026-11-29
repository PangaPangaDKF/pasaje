"use client";
// "Elegir unidad": no camera (or it failed) -> pick the driver's unit from GET /units by NUMBER or NAME.
// With `units` given (the offline kit's list) nothing is fetched: it works with no internet.
import { useEffect, useState } from "react";
import { API_BASE } from "@/lib/config";
import { pasajeApi } from "@/lib/api";
import { messageFor, PasajeError } from "@/lib/errors";
import { searchUnits, type UnitChoice } from "@/lib/units";
import { normalizeUnitName, parseUnitFromQr } from "@/lib/unit";

export function UnitPicker({ onPick, units }: { onPick: (unitName: string) => void; units?: UnitChoice[] }) {
  const [list, setList] = useState<UnitChoice[] | null>(units ?? null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");

  useEffect(() => {
    if (units) {
      setList(units);
      return;
    }
    let alive = true;
    pasajeApi(API_BASE)
      .units()
      .then(
        (l) => alive && setList(l),
        (e) => {
          if (!alive) return;
          setErr(e instanceof PasajeError && e.status === 404 ? "Este servidor todavía no publica la lista de unidades." : messageFor(e, "carga"));
          setList([]);
        },
      );
    return () => {
      alive = false;
    };
  }, [units]);

  const hits = list ? searchUnits(list, q) : [];
  // Not in the list (or the list did not load): online we can still look the typed unit up (/pagar/<unidad> asks the
  // API, which says honestly if it does not exist). Offline only the kit's units can be signed, so no typed option.
  const typed = units ? null : parseUnitFromQr(q);
  const typedListed = typed !== null && (list ?? []).some((u) => normalizeUnitName(u.name) === normalizeUnitName(typed));

  return (
    <div className="picker">
      <label className="picker__label" htmlFor="unit-q">Número o nombre de la unidad</label>
      <input
        id="unit-q"
        className="input"
        type="search"
        inputMode="search"
        placeholder="Ej.: 14 o Petare"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="search"
      />
      {list === null ? <p className="muted small">Cargando unidades…</p> : null}
      {err ? <p className="note note--warn">{err} Escribe el número de la unidad.</p> : null}
      {list && list.length === 0 && !err ? <p className="muted small">{units ? "No hay unidades en tu lista sin internet. Conéctate y renueva tus pagos." : "No hay unidades registradas todavía."}</p> : null}
      {hits.length > 0 ? (
        <ul className="picker__list" aria-label="Unidades">
          {hits.slice(0, 40).map((u) => (
            <li key={u.name}>
              <button className="picker__item" type="button" disabled={u.active === false} onClick={() => onPick(u.name)}>
                <span className="picker__name">{u.name}</span>
                {u.route ? <span className="picker__route">{u.route}</span> : null}
                {u.active === false ? <span className="badge">inactiva</span> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {list && list.length > 0 && q.trim() && hits.length === 0 ? <p className="muted small">No encontré «{q.trim()}».</p> : null}
      {typed && !typedListed ? (
        <button className="btn btn--ghost btn--block" type="button" onClick={() => onPick(typed)}>Buscar «{typed}»</button>
      ) : null}
    </div>
  );
}
