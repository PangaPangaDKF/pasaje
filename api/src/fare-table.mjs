// Fare table API: what a bus ride costs in Venezuela TODAY, by route type, in US$ and bolívares.
// The fares are indexed in US$ (the mechanism agreed in May 2026 between the Executive and the transport unions); the
// bolívar amount = US$ reference x the live BCV rate (read with Firecrawl Local by rate-feed.mjs). Firecrawl also reads
// the month's published urban fare from the press and we cross-check it against our own calculation.
// Every number below comes from a source we read on 2026-11-28 (links in FUENTES). No source = we say so (interurbano).
import { execFile } from "node:child_process";

export const FUENTES = {
  urbano: { url: "https://eldiario.com/2026/10/31/aumento-pasaje-urbano-noviembre/", fecha: "2026-10-31",
    nota: "Pasaje mínimo urbano (unidades privadas) = US$ 0,25 a tasa BCV, se actualiza cada mes; +20 % domingos, feriados y nocturno; estudiantes 50 %; adultos mayores y personas con discapacidad exonerados." },
  suburbano: { url: "https://lapatilla.com/2026/08/31/estas-son-las-nuevas-tarifas-del-transporte-publico-que-regiran-desde-el-1sep/", fecha: "2026-09-01",
    nota: "Comando Intergremial + Fedetransporte: tramos de 10 km, de US$ 0,35 (0-10 km) a US$ 1,25 (más de 90 km), indexados al BCV cada mes." },
  suburbano_recargo: { url: "https://accesoalajusticia.org/tarifa-maxima-oficial-del-servicio-publico-de-transporte-terrestre-para-las-rutas-suburbanas-a-nivel-nacional/", fecha: "2023-09-13",
    nota: "Gaceta Oficial 42.713: recargo del 20 % en rutas suburbanas los domingos y feriados nacionales." },
  interurbano: { url: "https://eldiario.com/2026/03/26/semana-santa-2026-cuanto-cuesta-viajar-en-autobus-desde-caracas/", fecha: "2026-03-26",
    nota: "Entre estados (terminales La Bandera, Oriente) cada línea fija su precio en US$ por ruta; no hay tabla oficial 2026 verificada." },
};

export const URBANO_USD = 0.25;
/** Suburban 10-km bands (US$ reference, Fedetransporte 1-sep-2026). */
export const TRAMOS_SUBURBANOS = [
  { desde_km: 0, hasta_km: 10, usd: 0.35 }, { desde_km: 10.01, hasta_km: 20, usd: 0.45 }, { desde_km: 20.01, hasta_km: 30, usd: 0.55 },
  { desde_km: 30.01, hasta_km: 40, usd: 0.65 }, { desde_km: 40.01, hasta_km: 50, usd: 0.75 }, { desde_km: 50.01, hasta_km: 60, usd: 0.85 },
  { desde_km: 60.01, hasta_km: 70, usd: 0.95 }, { desde_km: 70.01, hasta_km: 80, usd: 1.05 }, { desde_km: 80.01, hasta_km: 90, usd: 1.15 },
  { desde_km: 90.01, hasta_km: null, usd: 1.25 },
];
export const MAX_KM = 2000;

export class FareError extends Error { constructor(msg, status = 400) { super(msg); this.code = "FARE_BAD"; this.status = status; } }

const r2 = (x) => Math.round(x * 100) / 100;
/** Cash-friendly amount: nearest 10 Bs (the unions publish their own rounding, which can differ by one step). */
export const efectivo = (bs) => Math.round(bs / 10) * 10;

export function tramoSuburbano(km) {
  if (typeof km !== "number" || !Number.isFinite(km) || km <= 0 || km > MAX_KM) throw new FareError(`km inválido (mayor que 0 y hasta ${MAX_KM})`);
  const i = Math.min(Math.ceil(km / 10), 10) - 1;
  return { n: i + 1, ...TRAMOS_SUBURBANOS[i] };
}

/** BCV official Bs per US$ from rate.latest() output; throws when missing. */
export function bcvOf(rates) {
  const v = rates?.oficial?.bs_per_usd;
  if (typeof v !== "number" || !(v > 0)) throw new FareError("sin tasa BCV disponible", 503);
  return v;
}

/**
 * One ride. tipo: urbano | suburbano | interurbano. Flags: domingo (also feriado), noche (urbano only), estudiante,
 * exonerado (adulto mayor / discapacidad). Surcharge first, then the 50 % student discount.
 */
export function cotizar({ tipo = "urbano", km = null, domingo = false, noche = false, estudiante = false, exonerado = false } = {}, rates) {
  if (tipo === "interurbano") return { tipo, disponible: false, motivo: "Entre estados cada línea fija su precio en US$ por ruta; no hay tabla oficial 2026 verificada.", fuente: FUENTES.interurbano.url };
  if (tipo !== "urbano" && tipo !== "suburbano") throw new FareError("tipo debe ser urbano, suburbano o interurbano");
  const bcv = bcvOf(rates);
  const tramo = tipo === "suburbano" ? tramoSuburbano(km) : null;
  let usd = tipo === "urbano" ? URBANO_USD : tramo.usd;
  const reglas = [];
  const recargo = tipo === "urbano" ? (domingo || noche) : domingo;
  if (recargo) { usd *= 1.2; reglas.push(tipo === "urbano" ? "recargo 20 % (domingo/feriado/nocturno)" : "recargo 20 % (domingo/feriado)"); }
  if (exonerado) { usd = 0; reglas.push("exonerado (adulto mayor / discapacidad)"); }
  else if (estudiante) { usd *= 0.5; reglas.push("estudiante 50 %"); }
  const bs = r2(usd * bcv);
  return {
    tipo, disponible: true, ...(tramo ? { km, tramo: { n: tramo.n, desde_km: tramo.desde_km, hasta_km: tramo.hasta_km, usd_base: tramo.usd } } : {}),
    usd: Math.round(usd * 10000) / 10000, bs, bs_efectivo: efectivo(bs), tasa_bcv: bcv, reglas,
    fuente: tipo === "urbano" ? FUENTES.urbano.url : FUENTES.suburbano.url,
  };
}

const MESES = { enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, octubre: 10, noviembre: 11, diciembre: 12 };

/** From the press article's markdown: the published urban fare ("aumentará a **230 bolívares**") and its date. */
export function parsePublicado(md) {
  if (typeof md !== "string") return null;
  const m = /aumentar[áa] a \**\s*(\d{2,6})\s*bol[íi]vares/i.exec(md);
  if (!m) return null;
  const d = /Publicado\s+\S+,?\s+(\d{1,2})\s+([a-záéíóú]+)\s+(\d{4})/i.exec(md);
  const mes = d ? MESES[d[2].toLowerCase()] : null;
  return { bs: Number(m[1]), fecha: mes ? `${d[3]}-${String(mes).padStart(2, "0")}-${d[1].padStart(2, "0")}` : null };
}

/** Published urban fare vs US$ 0.25 x BCV: ok when within maxPct (unions round for cash). */
export function verificarPublicado(publicado, bcv, maxPct = 10) {
  if (!publicado) return { ok: false, motivo: "no se pudo leer la cifra publicada" };
  const calculado = r2(URBANO_USD * bcv);
  const diff = r2(Math.abs(publicado.bs - calculado) / calculado * 100);
  return { ok: diff <= maxPct, publicado_bs: publicado.bs, calculado_bs: calculado, diferencia_pct: diff, ...(diff > maxPct ? { motivo: `la cifra publicada difiere ${diff} % del cálculo (máx ${maxPct} %): revisar la fuente` } : {}) };
}

/** Firecrawl Local: scrape a public page and return its markdown (main content). */
export function firecrawlMarkdown(url, { bin = process.env.FIRECRAWL_LOCAL_BIN || "firecrawl-local", timeoutMs = 60_000 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(bin, ["scrape", "--browser", "never", "--format", "markdown", "--public-only", url], { timeout: timeoutMs, maxBuffer: 4 << 20 }, (err, stdout) => {
      if (err) return reject(err);
      try {
        const env = JSON.parse(stdout);
        const data = Array.isArray(env.data) ? env.data[0] : env.data;
        if (!env.success || typeof data?.markdown !== "string") return reject(new Error(env.code || "firecrawl failed"));
        resolve(data.markdown);
      } catch (e) { reject(e); }
    });
  });
}

/** Service: GET /tarifas and /tarifas/cotizar. The published-fare scrape is cached (ttl) and never blocks a quote. */
export function createFareService({ rate, scrape = firecrawlMarkdown, sourceUrl = process.env.PASAJE_FARE_SOURCE_URL || FUENTES.urbano.url, nowMs = Date.now, ttlMs = 6 * 3600_000, failTtlMs = 5 * 60_000 } = {}) {
  let cache = null, at = 0, inflight = null;
  async function publicado() {
    if (cache && nowMs() - at < ttlMs) return cache;
    if (!cache && at && nowMs() - at < failTtlMs) return null; // a failed scrape is remembered (audit: no 60 s per visit)
    inflight ??= (async () => {
      try { cache = { ...parsePublicado(await scrape(sourceUrl)), via: "firecrawl", url: sourceUrl }; if (cache.bs == null) cache = null; }
      catch { cache = cache ?? null; }
      at = nowMs();
      return cache;
    })().finally(() => { inflight = null; });
    return inflight;
  }
  return {
    async tabla() {
      const rates = await rate.latest();
      const bcv = bcvOf(rates);
      const pub = await publicado();
      return {
        moneda_referencia: "USD", tasa_bcv: bcv, tasa_fecha: rates.oficial?.updated_at ?? null, tasa_via: rates.source ?? null,
        urbano: { usd: URBANO_USD, bs: r2(URBANO_USD * bcv), bs_efectivo: efectivo(URBANO_USD * bcv), recargo_20: ["domingo", "feriado", "nocturno"],
          publicado: pub ? { bs: pub.bs, fecha: pub.fecha, via: pub.via, url: pub.url } : null, verificacion: verificarPublicado(pub, bcv) },
        suburbano: { tramo_km: 10, recargo_20: ["domingo", "feriado"],
          tramos: TRAMOS_SUBURBANOS.map((t, i) => ({ n: i + 1, ...t, bs: r2(t.usd * bcv), bs_efectivo: efectivo(t.usd * bcv) })) },
        interurbano: { disponible: false, motivo: FUENTES.interurbano.nota },
        descuentos: { estudiante: "50 %", exonerados: ["adultos mayores", "personas con discapacidad"] },
        fuentes: FUENTES,
      };
    },
    async cotizar(q) { return cotizar(q, await rate.latest()); },
  };
}

/** Query string -> cotizar() args (strict: unknown flags ignored, km must be a number when given). */
export function parseCotizarQuery(search) {
  const p = new URLSearchParams(search);
  const on = (k) => ["1", "true", "si", "sí"].includes((p.get(k) || "").toLowerCase());
  const kmRaw = p.get("km");
  const km = kmRaw == null || kmRaw === "" ? null : Number(kmRaw.replace(",", "."));
  if (km !== null && !Number.isFinite(km)) throw new FareError("km debe ser un número");
  return { tipo: (p.get("tipo") || "urbano").toLowerCase(), km, domingo: on("domingo") || on("feriado"), noche: on("noche"), estudiante: on("estudiante"), exonerado: on("exonerado") };
}
