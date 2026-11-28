// Gateway core (no HTTP): enrollment + inbound SMS processing. Every dependency is injected (store, executor, outbox,
// notifier, clock, log) so the tests drive it directly.
import { createHash, randomBytes } from 'node:crypto';
import { parseSms, normalizePhone, unitKey } from './parser.mjs';
import { newSecret, base32Encode, otpauthUri, verifyHotp, verifyTotp } from './otp.mjs';
import { hashPin, checkPin, validPin, isLocked, registerFailure, registerSuccess } from './pin.mjs';
import { maskPhone } from './redact.mjs';
import { utcDay } from './executor.mjs';
import { parseOfflineCmd } from './offline-cmd.mjs';

export const DEFAULTS = {
  hotpWindow: 10,           // look-ahead: codes generated but never sent (lost SMS) do not break the counter
  totpSkew: 1,              // +-1 step of 30 s
  smsClockToleranceSec: 600, // TOTP uses the carrier's send timestamp when it is within 10 min of our clock
  rate10Min: 6, rateDay: 40, // per phone, every inbound message counts (also unknown numbers)
  maxFaresPerDayLimit: 10, defaultMaxFaresPerDay: 4,
};

const T = { // replies: GSM-7 only (no a/e/i/o/u accents, n-tilde is fine) so each fits one 160-char SMS
  help: 'Pasaje SMS: PASAJE <unidad> <codigo> [1-3] | SALDO <pin> <codigo> | CAMBIAR PIN <viejo> <nuevo> <codigo>. El codigo sale de tu app de codigos.',
  format: 'Formato: PASAJE <unidad> <codigo>. Ej: PASAJE 14 482913. Escribe AYUDA.',
  max3: 'Maximo 3 pasajes por mensaje.',
  unknownCmd: 'No entendi. Escribe AYUDA para ver los comandos.',
  unknownPhone: 'Este numero no tiene Pasaje SMS. Activalo en la app Pasaje con internet.',
  pending: 'Tu Pasaje SMS no esta activo. Envia ACTIVAR <codigo> despues de aprobar el limite en la app.',
  notApproved: 'Falta aprobar el limite diario en la app Pasaje (con internet). Luego envia ACTIVAR <codigo>.',
  activated: (max) => `Pasaje SMS activo. Limite: ${max} pasajes por dia. Paga con: PASAJE <unidad> <codigo>.`,
  locked: (min) => `Bloqueado por intentos fallidos. Intenta en ${min} min.`,
  badCode: 'Codigo invalido o ya usado. Genera uno nuevo en tu app de codigos.',
  badPin: 'PIN o codigo incorrecto.',
  unit: 'Unidad no encontrada o no autorizada en tu cuenta. Revisa el numero de la unidad.',
  cap: (max, used) => `Llegaste al limite diario por SMS (${used}/${max}). Paga desde la app con internet.`,
  noFares: (left) => `No te quedan pasajes suficientes. Te quedan ${left}. Recarga en la app.`,
  paid: (n, label, left) => (n === 1 ? `Pasaje pagado a ${label}. Te quedan ${left}.` : `${n} pasajes pagados a ${label}. Te quedan ${left}.`),
  failed: 'No se confirmo el pago. Revisa con SALDO antes de repetir.',
  saldo: (left, today, max) => `Te quedan ${left} pasajes. Hoy por SMS: ${today}/${max}.`,
  pinChanged: 'PIN cambiado.',
  pinWeak: 'PIN nuevo no valido: usa 4 a 6 digitos, no repetidos ni 1234.',
  rate: 'Demasiados mensajes. Espera unos minutos.',
  chainDown: 'Pasaje SMS no disponible ahora. No se cobro nada.',
  // offline partial-signing fare (PSJ) + simple SALDO for enrolled numbers
  offPaid: (label, left, slots) => `Pasaje pagado a ${label}. Te quedan ${left}. Pagos sin internet disponibles: ${slots}.`,
  offBadSig: 'Firma invalida para ese pago. No se cobro nada.',
  offUsed: 'Ese pago sin internet ya se uso. Conectate una vez para renovarlo. No se cobro de nuevo.',
  offNoSlot: 'Ese pago sin internet no esta activo. Activalo en la app con internet.',
  offNoFares: 'No te quedan pasajes. Recarga en la app.',
  offCap: 'Llegaste al limite de pasajes por dia sin internet. Manana se renueva. No se cobro.',
  offNoDelegate: 'Este telefono ya no esta autorizado para pagar sin internet. Autorizalo en la app con internet. No se cobro.',
  offDup: (label, left) => `Ese pago a ${label} ya estaba registrado. No se cobro de nuevo. Te quedan ${left}.`,
  saldoSimple: (left, slots) => `Te quedan ${left} pasajes. Pagos sin internet disponibles: ${slots}.`,
};
export const REPLIES = T;

const E = (code, extra = {}) => Object.assign(new Error(code), extra);

/** "14" -> "Unidad 14"; "unidad 14" (the on-chain name already says it) -> "Unidad 14"; "ruta este" -> "Unidad ruta este". */
export const unitLabel = (u) => { const t = String(u ?? '').trim(); return /^unidad\b/i.test(t) ? `Unidad${t.slice(6)}` : `Unidad ${t}`; };

export function createGateway({ store, executor, outbox, notifier, api = null, log = () => {}, clock = () => Math.floor(Date.now() / 1000), config = {} }) {
  const cfg = { ...DEFAULTS, ...config };
  const db = () => store.db;
  const locks = new Map();
  const withLock = (key, fn) => { const prev = locks.get(key) || Promise.resolve(); const next = prev.then(fn, fn); locks.set(key, next.catch(() => {})); return next; };

  // ------------------------------------------------------------ units
  function addUnit({ id, label, number = null, aliases = [], address = null, accounts = {}, driver = null }) {
    if (!id || !label) throw E('UNIT_FIELDS');
    db().units[String(id)] = { id: String(id), label, number, aliases: aliases.map((a) => unitKey(a)).filter(Boolean), address, accounts, driver };
    store.save();
    return db().units[String(id)];
  }
  function resolveUnit(ref, allow) {
    const r = unitKey(ref);
    const units = Object.values(db().units);
    const u = units.find((x) => unitKey(x.id) === r || String(x.number) === r) || units.find((x) => x.aliases.includes(r) || unitKey(x.label) === r);
    if (!u) return null;
    if (allow && allow.length && !allow.includes(u.id)) return null;
    return u;
  }

  // ------------------------------------------------------------ enrollment (online, called by the Pasaje API/app)
  function enroll({ phone_e164, pass, pin, units = null, otp_type = 'hotp', max_fares_per_day = cfg.defaultMaxFaresPerDay, accounts = {} }) {
    const phone = normalizePhone(phone_e164);
    if (!phone) throw E('BAD_PHONE');
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(String(pass || ''))) throw E('BAD_PASS');
    if (!validPin(pin)) throw E('WEAK_PIN');
    if (!['hotp', 'totp'].includes(otp_type)) throw E('BAD_OTP_TYPE');
    const max = Number(max_fares_per_day);
    if (!Number.isInteger(max) || max < 1 || max > cfg.maxFaresPerDayLimit) throw E('BAD_MAX_FARES');
    if (units != null && (!Array.isArray(units) || units.some((u) => !db().units[String(u)]))) throw E('BAD_UNITS');
    const key = store.phoneKey(phone);
    const secret = newSecret();
    const rider = {
      status: 'pending', phoneMasked: maskPhone(phone), pass, accounts, units: units ? units.map(String) : null, maxPerDay: max,
      pin: hashPin(pin), otp: { type: otp_type, secret: store.encrypt(secret), next: 0, usedSteps: [] },
      guard: { failures: 0, lockouts: 0, lockedUntil: 0 }, mirror: { day: utcDay(clock()), used: 0 }, createdAt: clock(),
    };
    db().riders[key] = rider;
    const enrollmentId = randomBytes(8).toString('hex');
    db().enrollments[enrollmentId] = { key, at: clock() };
    store.save();
    let setSmsDelegate = null;
    try { setSmsDelegate = executor.buildSetSmsDelegate({ rider, maxFaresPerDay: max }); } catch (e) { setSmsDelegate = { error: e.message, why: e.why }; }
    log('enroll.pending', { phone, otp_type, max });
    const secretB32 = base32Encode(secret);
    return {
      enrollment_id: enrollmentId, status: 'pending', otp_type,
      secret_b32: secretB32,                                     // shown ONCE: the app renders it as a QR, never stored in clear
      otpauth: otpauthUri({ secretB32, label: maskPhone(phone), type: otp_type }),
      set_sms_delegate: setSmsDelegate,
      next_step: 'sign set_sms_delegate in the app, then send "ACTIVAR <codigo>" by SMS from this phone',
    };
  }

  // ------------------------------------------------------------ verification
  function verifyCode(rider, code, smsTs) {
    const secret = store.decrypt(rider.otp.secret);
    if (rider.otp.type === 'hotp') {
      const c = verifyHotp(secret, code, rider.otp.next, cfg.hotpWindow);
      if (c < 0) return false;
      rider.otp.next = c + 1; return true;          // counters only move forward -> never reused
    }
    const now = clock();
    const t = Number.isFinite(smsTs) && Math.abs(now - smsTs) <= cfg.smsClockToleranceSec ? smsTs : now;
    const s = verifyTotp(secret, code, t, rider.otp.usedSteps, { skew: cfg.totpSkew });
    if (s < 0) return false;
    rider.otp.usedSteps = [...rider.otp.usedSteps, s].slice(-20); return true;
  }
  function fail(rider) { rider.guard = registerFailure(rider.guard, clock()); }
  function ok(rider) { rider.guard = registerSuccess(rider.guard); }

  function rateLimited(key) {
    const now = clock();
    const r = (db().rate[key] ||= { hits: [], noticeAt: 0 });
    r.hits = r.hits.filter((t) => t > now - 86400);
    r.hits.push(now);
    const last10 = r.hits.filter((t) => t > now - 600).length;
    if (last10 > cfg.rate10Min || r.hits.length > cfg.rateDay) {
      const notify = r.noticeAt < now - 600; if (notify) r.noticeAt = now;
      return { limited: true, notify };
    }
    return { limited: false };
  }

  // ------------------------------------------------------------ inbound SMS
  async function handleInbound(msg) {
    const from = normalizePhone(msg.from);
    if (!from) { log('sms.in.bad_sender', { from: msg.from }); return { status: 'bad_sender', reply: null }; }
    const ts = Number.isFinite(Number(msg.timestamp)) ? Number(msg.timestamp) : (Date.parse(msg.timestamp) / 1000 || clock());
    const id = String(msg.id || msg.message_id || createHash('sha256').update(`${from}|${msg.timestamp}|${msg.text}`).digest('hex'));
    const key = store.phoneKey(from);
    return withLock(key, async () => {
      const seen = db().messages[id];
      if (seen) { log('sms.in.duplicate', { status: seen.status }); return { ...seen, duplicate: true }; }
      db().messages[id] = { status: 'in_progress', at: clock() };
      store.save();
      let result;
      try { result = await processSms(from, key, msg.text, ts, id); } catch (e) { log('sms.in.error', { error: e.message }); result = { status: 'error', reply: T.failed }; }
      db().messages[id] = { status: result.status, reply: result.reply, at: clock(), signature: result.signature || null };
      pruneMessages();
      store.save();
      if (result.reply) await outbox.send(from, result.reply);
      log('sms.in.done', { from, status: result.status });
      return result;
    });
  }

  function pruneMessages() { // keep 7 days of message ids for idempotency
    const cut = clock() - 7 * 86400;
    for (const [k, v] of Object.entries(db().messages)) if (v.at < cut) delete db().messages[k];
  }

  // ------------------------------------------------------------ offline signature path (PSJ / SALDO)
  /** Online, once: link this phone to the rider's Solana key (the PSJ fare is still authorised by the rider's signature). */
  function enrollOffline({ phone_e164, owner }) {
    const phone = normalizePhone(phone_e164);
    if (!phone) throw E('BAD_PHONE');
    if (typeof owner !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(owner)) throw E('BAD_OWNER');
    (db().psj ??= {})[store.phoneKey(phone)] = { owner, at: clock() };
    store.save();
    return { ok: true, phone: maskPhone(phone) };
  }
  async function processOffline(key, p) {
    const link = db().psj?.[key];
    if (!link) return { status: 'unknown_phone', reply: T.unknownPhone };
    if (!api?.configured) return { status: 'chain_unavailable', reply: T.chainDown };
    if (p.cmd === 'SALDO_SIMPLE') {
      try {
        const pass = await api.pass(link.owner);
        return { status: 'saldo', reply: T.saldoSimple(pass.fares, pass.offline_slots ?? 0) };
      } catch (e) { log('saldo.failed', { error: e.code }); return { status: 'chain_unavailable', reply: T.chainDown }; }
    }
    try {
      const r = await api.redeem({ owner: link.owner, unit: p.unit, k: p.k, signature: p.signature, ...(p.mode ? { mode: p.mode } : {}) });
      log('fare.paid.offline', { unit: r.unit, k: p.k, signature: r.signature, duplicate: !!r.duplicate });
      if (r.duplicate) return { status: 'duplicate', reply: T.offDup(`Unidad ${p.unit}`, r.fares_left ?? '?'), signature: r.signature };
      return { status: 'paid', reply: T.offPaid(unitLabel(p.unit), r.fares_left ?? '?', r.offline_slots ?? '?'), signature: r.signature, explorer: r.explorer };
    } catch (e) {
      log('fare.offline.failed', { error: e.code });
      const reply = e.code === 'BAD_SIGNATURE' ? T.offBadSig : e.code === 'SLOT_USED' || e.code === 'NONCE_USED' ? T.offUsed
        : e.code === 'NO_SLOT' ? T.offNoSlot : e.code === 'NOT_ENOUGH_FARES' ? T.offNoFares
        : e.code === 'SMS_CAP' ? T.offCap : e.code === 'NO_DELEGATE' ? T.offNoDelegate : e.code === 'UNIT_NOT_FOUND' || e.code === 'UNIT_INACTIVE' ? T.unit
        : e.code === 'API_UNAVAILABLE' ? T.chainDown : T.failed;
      return { status: 'failed', reply, error: e.code };
    }
  }

  async function processSms(from, key, text, smsTs, msgId) {
    const rl = rateLimited(key);
    if (rl.limited) return { status: 'rate_limited', reply: rl.notify ? T.rate : null };
    const off = parseOfflineCmd(text);
    if (off && (off.cmd === 'PSJ' || db().psj?.[key])) return processOffline(key, off);
    const p = parseSms(text);
    log('sms.in', { from, cmd: p.cmd, error: p.error });
    if (p.cmd === 'AYUDA') return { status: 'help', reply: T.help };
    if (p.cmd === 'ERROR') {
      if (p.error === 'MAXIMO_3') return { status: 'bad_format', reply: T.max3 };
      if (p.error === 'COMANDO_DESCONOCIDO' || p.error === 'VACIO') return { status: 'bad_format', reply: T.unknownCmd };
      return { status: 'bad_format', reply: p.error.startsWith('FORMATO_') && p.error !== 'FORMATO' ? T.help : T.format };
    }
    const rider = db().riders[key];
    if (!rider) return { status: 'unknown_phone', reply: T.unknownPhone };
    const now = clock();
    if (isLocked(rider.guard, now)) return { status: 'locked', reply: T.locked(Math.ceil((rider.guard.lockedUntil - now) / 60)) };

    if (p.cmd === 'ACTIVAR') {
      if (!verifyCode(rider, p.code, smsTs)) { fail(rider); return { status: 'bad_code', reply: T.badCode }; }
      ok(rider);
      const a = await executor.getAllowance({ rider, nowSec: now });
      if (a.source === 'unavailable') return { status: 'chain_unavailable', reply: T.chainDown };
      if (!a.delegateSet) return { status: 'not_approved', reply: T.notApproved };
      rider.status = 'active'; rider.maxPerDay = Math.min(rider.maxPerDay, a.maxPerDay);
      return { status: 'activated', reply: T.activated(rider.maxPerDay) };
    }
    if (rider.status !== 'active') return { status: 'pending', reply: T.pending };

    if (p.cmd === 'SALDO' || p.cmd === 'CAMBIAR') {
      const pinOk = checkPin(p.cmd === 'SALDO' ? p.pin : p.oldPin, rider.pin);
      const codeOk = pinOk && verifyCode(rider, p.code, smsTs); // the code is only consumed when the PIN matched
      if (!pinOk || !codeOk) { fail(rider); return { status: 'bad_pin', reply: T.badPin }; }
      ok(rider);
      if (p.cmd === 'CAMBIAR') {
        if (!validPin(p.newPin)) return { status: 'weak_pin', reply: T.pinWeak };
        rider.pin = hashPin(p.newPin); return { status: 'pin_changed', reply: T.pinChanged };
      }
      const a = await executor.getAllowance({ rider, nowSec: now });
      if (a.source === 'unavailable') return { status: 'chain_unavailable', reply: T.chainDown };
      return { status: 'saldo', reply: T.saldo(a.faresLeft ?? '?', a.usedToday, Math.min(a.maxPerDay, rider.maxPerDay)) };
    }

    // PASAJE
    const unit = resolveUnit(p.unit, rider.units);
    if (!unit) return { status: 'unknown_unit', reply: T.unit };
    if (!verifyCode(rider, p.code, smsTs)) { fail(rider); return { status: 'bad_code', reply: T.badCode }; }
    ok(rider);
    // daily cap BEFORE sending: our local mirror AND the on-chain allowance (the program enforces it again)
    const today = utcDay(now);
    if (rider.mirror.day !== today) rider.mirror = { day: today, used: 0 };
    const a = await executor.getAllowance({ rider, nowSec: now });
    if (a.source === 'unavailable') return { status: 'chain_unavailable', reply: T.chainDown };
    const max = Math.min(rider.maxPerDay, a.maxPerDay);
    const used = Math.max(rider.mirror.used, a.usedToday);
    if (!a.delegateSet || used + p.n > max) return { status: 'over_cap', reply: T.cap(max, used) };
    if (a.faresLeft != null && a.faresLeft < p.n) return { status: 'no_fares', reply: T.noFares(a.faresLeft) };
    rider.mirror.used = used + p.n; // reserve before the await: a parallel SMS cannot pass the cap
    store.save();
    let res;
    try { res = await executor.payFare({ rider, unit, n: p.n, ref: msgId }); } catch (e) {
      log('fare.failed', { error: e.message });
      if (['DAILY_CAP', 'NO_FARES', 'DELEGATE_NOT_SET', 'EXECUTOR_UNAVAILABLE'].includes(e.message)) rider.mirror.used = Math.max(0, rider.mirror.used - p.n);
      return { status: 'failed', reply: e.message === 'DAILY_CAP' ? T.cap(max, used) : e.message === 'NO_FARES' ? T.noFares(a.faresLeft ?? 0) : e.message === 'EXECUTOR_UNAVAILABLE' ? T.chainDown : T.failed, error: e.message };
    }
    const left = res.faresLeft ?? (a.faresLeft != null ? a.faresLeft - p.n : '?');
    log('fare.paid', { unit: unit.id, n: p.n, signature: res.signature });
    await notifier.notify({ type: 'fare.paid.sms', unit: unit.id, unit_label: unit.label, fares: p.n, rider_alias: 'Pasajero SMS', signature: res.signature, explorer: res.explorer, at: now, driver: unit.driver });
    return { status: 'paid', reply: T.paid(p.n, unit.label, left), signature: res.signature, explorer: res.explorer };
  }

  return { addUnit, resolveUnit, enroll, enrollOffline, handleInbound, config: cfg };
}
