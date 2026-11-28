// THE ONLY place that talks to the chain. Two implementations behind one interface:
//   kind                                   'fake' | 'solana'
//   buildSetSmsDelegate({ rider, maxFaresPerDay }) -> { program, instruction, args, accounts, note }   (the APP signs it online)
//   getAllowance({ rider })                -> { maxPerDay, usedToday, faresLeft, source }  source: 'chain' | 'fake' | 'unavailable'
//   payFare({ rider, unit, n, ref })       -> { signature, explorer, faresLeft }   throws Error(code) on refusal
// The real one reads the `pasaje` IDL (Anchor 0.30+ JSON) for set_sms_delegate(delegate, max_fares_per_day) and
// sms_pay_fare(unit, n). If the IDL, @solana/web3.js or the delegate key is missing it says so (EXECUTOR_UNAVAILABLE)
// instead of pretending: no fake success on the real path.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const utcDay = (unixSec) => Math.floor(unixSec / 86400);

// ---------------------------------------------------------------- fake (tests, simulator, demo without a program)
export function createFakeExecutor({ clock = () => Math.floor(Date.now() / 1000) } = {}) {
  const passes = new Map(); // pass -> { fares, maxPerDay, day, usedToday, delegateSet }
  const calls = [];
  let seq = 0;
  const get = (pass) => { const p = passes.get(pass); if (!p) throw new Error('PASS_NOT_FOUND'); return p; };
  const roll = (p) => { const d = utcDay(clock()); if (p.day !== d) { p.day = d; p.usedToday = 0; } return p; };
  return {
    kind: 'fake',
    calls,
    snapshot() { return Object.fromEntries(passes); },
    load(obj) { for (const [k, v] of Object.entries(obj || {})) passes.set(k, v); },
    seedPass(pass, { fares = 10 } = {}) { passes.set(pass, { fares, maxPerDay: 0, day: utcDay(clock()), usedToday: 0, delegateSet: false }); },
    approveDelegate(pass, maxFaresPerDay) { const p = get(pass); p.maxPerDay = maxFaresPerDay; p.delegateSet = true; }, // = the app signed set_sms_delegate
    buildSetSmsDelegate({ rider, maxFaresPerDay }) {
      return { program: 'pasaje(fake)', instruction: 'set_sms_delegate', args: { delegate: 'FAKE_DELEGATE', max_fares_per_day: maxFaresPerDay }, accounts: { fare_pass: rider.pass }, note: 'fake executor: call approveDelegate() to simulate the owner signing' };
    },
    async getAllowance({ rider }) {
      const p = passes.get(rider.pass);
      if (!p || !p.delegateSet) return { maxPerDay: 0, usedToday: 0, faresLeft: p ? p.fares : 0, source: 'fake', delegateSet: false };
      roll(p);
      return { maxPerDay: p.maxPerDay, usedToday: p.usedToday, faresLeft: p.fares, source: 'fake', delegateSet: true };
    },
    async payFare({ rider, unit, n, ref }) {
      calls.push({ pass: rider.pass, unit: unit.id, n, ref });
      const p = roll(get(rider.pass));
      if (!p.delegateSet) throw new Error('DELEGATE_NOT_SET');
      if (p.usedToday + n > p.maxPerDay) throw new Error('DAILY_CAP');   // same rule the program enforces
      if (p.fares < n) throw new Error('NO_FARES');
      p.fares -= n; p.usedToday += n; seq += 1;
      return { signature: `FAKE${String(seq).padStart(4, '0')}-${Math.random().toString(16).slice(2, 8)}`, explorer: null, faresLeft: p.fares };
    },
  };
}

// ---------------------------------------------------------------- IDL helpers (pure, unit-tested)
export const toSnake = (s) => String(s).replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();

export function findIx(idl, name) {
  const ix = (idl.instructions || []).find((i) => toSnake(i.name) === name);
  if (!ix) throw new Error(`IDL_MISSING_INSTRUCTION:${name}`);
  return ix;
}

export function ixDiscriminator(ix) {
  if (Array.isArray(ix.discriminator) && ix.discriminator.length === 8) return Buffer.from(ix.discriminator);
  return createHash('sha256').update(`global:${toSnake(ix.name)}`).digest().subarray(0, 8);
}

const INT = { u8: 1, i8: 1, u16: 2, i16: 2, u32: 4, i32: 4, u64: 8, i64: 8 };

export function encodeValue(type, value, b58decode) {
  if (INT[type]) {
    const size = INT[type]; const b = Buffer.alloc(size); const v = BigInt(value);
    if (type.startsWith('u') && v < 0n) throw new Error('NEGATIVE');
    if (size === 8) (type === 'u64' ? b.writeBigUInt64LE(v) : b.writeBigInt64LE(v));
    else if (size === 4) (type === 'u32' ? b.writeUInt32LE(Number(v)) : b.writeInt32LE(Number(v)));
    else if (size === 2) (type === 'u16' ? b.writeUInt16LE(Number(v)) : b.writeInt16LE(Number(v)));
    else (type === 'u8' ? b.writeUInt8(Number(v)) : b.writeInt8(Number(v)));
    return b;
  }
  if (type === 'bool') return Buffer.from([value ? 1 : 0]);
  if (type === 'pubkey' || type === 'publicKey') { const k = b58decode(value); if (k.length !== 32) throw new Error('BAD_PUBKEY'); return Buffer.from(k); }
  if (type === 'string') { const s = Buffer.from(String(value)); const l = Buffer.alloc(4); l.writeUInt32LE(s.length); return Buffer.concat([l, s]); }
  throw new Error(`UNSUPPORTED_ARG_TYPE:${JSON.stringify(type)}`);
}

export function encodeIxData(ix, values, b58decode) {
  const parts = [ixDiscriminator(ix)];
  for (const a of ix.args || []) {
    const key = toSnake(a.name);
    if (!(key in values)) throw new Error(`MISSING_ARG:${key}`);
    parts.push(encodeValue(a.type, values[key], b58decode));
  }
  return Buffer.concat(parts);
}

export function decodeStruct(fields, buf, b58encode, offset = 8) {
  const out = {}; let o = offset;
  for (const f of fields) {
    const t = f.type; const k = toSnake(f.name);
    if (INT[t]) {
      const s = INT[t];
      out[k] = s === 8 ? Number(t === 'u64' ? buf.readBigUInt64LE(o) : buf.readBigInt64LE(o))
        : s === 4 ? (t === 'u32' ? buf.readUInt32LE(o) : buf.readInt32LE(o))
          : s === 2 ? (t === 'u16' ? buf.readUInt16LE(o) : buf.readInt16LE(o)) : (t === 'u8' ? buf.readUInt8(o) : buf.readInt8(o));
      o += s;
    } else if (t === 'bool') { out[k] = buf[o] === 1; o += 1; }
    else if (t === 'pubkey' || t === 'publicKey') { out[k] = b58encode(buf.subarray(o, o + 32)); o += 32; }
    else break; // stop at the first type we do not decode; the fields we need come first or are reported missing
  }
  return out;
}

// The arg value for sms_pay_fare's `unit` depends on how the program declares it (pubkey or a number).
export function payFareArgs(ix, unit, n) {
  const unitArg = (ix.args || []).find((a) => toSnake(a.name) === 'unit');
  const unitValue = unitArg && (unitArg.type === 'pubkey' || unitArg.type === 'publicKey') ? unit.address : unit.number;
  if (unitValue == null) throw new Error('UNIT_ADDRESS_MISSING');
  return { unit: unitValue, n };
}

// ---------------------------------------------------------------- real (Solana devnet)
const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_IDLS = [
  process.env.PASAJE_IDL,
  join(HERE, '../../anchor/target/idl/pasaje.json'),
  join(HERE, '../../anchor/client/pasaje.json'),
  '/home/panga/hackathon-solana/pasaje/anchor/target/idl/pasaje.json',
  '/home/panga/hackathon-solana/pasaje-lane-programa/anchor/target/idl/pasaje.json',
].filter(Boolean);
const DEFAULT_WEB3_DIRS = [process.env.PASAJE_WEB3_DIR, join(HERE, '..'), '/home/panga/hackathon-solana/pago-local/relayer'].filter(Boolean);

export function loadWeb3(dirs = DEFAULT_WEB3_DIRS) {
  for (const d of dirs) {
    try { return createRequire(join(d, 'package.json'))('@solana/web3.js'); } catch { /* next */ }
  }
  return null;
}

function unavailable(why) { const e = new Error('EXECUTOR_UNAVAILABLE'); e.why = why; return e; }

export function createSolanaExecutor({
  idlPaths = DEFAULT_IDLS, web3 = loadWeb3(), rpcUrl = process.env.RPC_URL || 'https://api.devnet.solana.com',
  delegateKeypairPath = process.env.PASAJE_SMS_DELEGATE_KEYPAIR || join(process.env.PASAJE_SMS_CONFIG || join(process.env.HOME || '.', '.config/pasaje-sms'), 'delegate-keypair.json'),
  relayerUrl = process.env.PASAJE_RELAYER_URL || null, fetchImpl = globalThis.fetch,
  fields = { maxPerDay: ['max_fares_per_day', 'max_per_day'], usedToday: ['fares_today', 'used_today', 'spent_today'], day: ['day', 'current_day', 'last_day'], faresLeft: ['fares', 'fares_left', 'balance'] },
} = {}) {
  const idlPath = idlPaths.find((p) => existsSync(p));
  const status = { idlPath: idlPath || null, web3: !!web3, relayerUrl, rpcUrl };
  if (!idlPath) return { kind: 'solana', status, ready: false, ...stubs('IDL_NOT_FOUND (build the program: anchor idl build)') };
  if (!web3) return { kind: 'solana', status, ready: false, ...stubs('WEB3_NOT_FOUND (set PASAJE_WEB3_DIR to a folder with @solana/web3.js)') };
  const idl = JSON.parse(readFileSync(idlPath, 'utf8'));
  const programId = new web3.PublicKey(idl.address || idl.metadata?.address);
  const ixSet = findIx(idl, 'set_sms_delegate');
  const ixPay = findIx(idl, 'sms_pay_fare');
  const b58d = (s) => new web3.PublicKey(s).toBytes();
  const b58e = (b) => new web3.PublicKey(b).toBase58();
  const conn = new web3.Connection(rpcUrl, 'confirmed');

  let delegate = null;
  function getDelegate() {
    if (delegate) return delegate;
    if (!existsSync(delegateKeypairPath)) {
      const kp = web3.Keypair.generate();
      writeFileSync(delegateKeypairPath, JSON.stringify(Array.from(kp.secretKey)), { mode: 0o600 }); chmodSync(delegateKeypairPath, 0o600);
    }
    delegate = web3.Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(delegateKeypairPath, 'utf8'))));
    return delegate;
  }

  // Resolve every IDL account: fixed address, PDA seeds (const / account / arg), the delegate signer, or a value
  // the enrollment stored (rider.accounts / unit.accounts). Anything else is an explicit error, never a guess.
  function resolveAccounts(ix, ctx, argValues) {
    const resolved = {};
    const argBytes = (path) => { const a = (ix.args || []).find((x) => toSnake(x.name) === toSnake(path)); if (!a) throw new Error(`PDA_ARG:${path}`); return encodeValue(a.type, argValues[toSnake(path)], b58d); };
    const pending = [...ix.accounts];
    for (let pass = 0; pass < 4 && pending.length; pass++) {
      for (let i = pending.length - 1; i >= 0; i--) {
        const acc = pending[i]; const name = toSnake(acc.name); let key = null;
        if (acc.address) key = new web3.PublicKey(acc.address);
        else if (ctx[name]) key = new web3.PublicKey(ctx[name]);
        else if (acc.signer && /delegate|authority|relayer|payer/.test(name)) key = getDelegate().publicKey;
        else if (acc.pda) {
          try {
            const seeds = acc.pda.seeds.map((s) => {
              if (s.kind === 'const') return Buffer.from(s.value);
              if (s.kind === 'arg') return argBytes(s.path);
              if (s.kind === 'account' && !s.path.includes('.')) { const k = resolved[toSnake(s.path)]; if (!k) throw new Error('WAIT'); return k.toBuffer(); }
              throw new Error(`PDA_SEED_UNSUPPORTED:${s.kind}:${s.path}`);
            });
            const prog = acc.pda.program?.value ? new web3.PublicKey(Buffer.from(acc.pda.program.value)) : programId;
            key = web3.PublicKey.findProgramAddressSync(seeds, prog)[0];
          } catch (e) { if (e.message !== 'WAIT') throw e; }
        }
        if (key) { resolved[name] = key; pending.splice(i, 1); }
      }
    }
    if (pending.length) throw new Error(`MISSING_ACCOUNTS:${pending.map((a) => toSnake(a.name)).join(',')}`);
    return ix.accounts.map((acc) => ({ pubkey: resolved[toSnake(acc.name)], isSigner: !!acc.signer, isWritable: !!acc.writable }));
  }

  async function send(ix) {
    const d = getDelegate();
    const { blockhash } = await conn.getLatestBlockhash('confirmed');
    if (relayerUrl) { // relayer path: fee payer = relayer, the delegate signs as the instruction's signer
      const health = await (await fetchImpl(`${relayerUrl}/health`)).json();
      const payerKey = new web3.PublicKey(health.relayer || health.pubkey);
      const msg = new web3.TransactionMessage({ payerKey, recentBlockhash: blockhash, instructions: [ix] }).compileToV0Message();
      const vtx = new web3.VersionedTransaction(msg); vtx.sign([d]);
      const r = await fetchImpl(`${relayerUrl}/relay`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tx: Buffer.from(vtx.serialize()).toString('base64') }) });
      const body = await r.json();
      if (!r.ok) throw new Error(`RELAYER_${body.error || r.status}`);
      return body.signature;
    }
    const msg = new web3.TransactionMessage({ payerKey: d.publicKey, recentBlockhash: blockhash, instructions: [ix] }).compileToV0Message();
    const vtx = new web3.VersionedTransaction(msg); vtx.sign([d]);
    const sig = await conn.sendRawTransaction(vtx.serialize());
    const conf = await conn.confirmTransaction(sig, 'confirmed');
    if (conf.value.err) throw new Error(`TX_FAILED:${JSON.stringify(conf.value.err)}`);
    return sig;
  }

  const pick = (obj, names) => { for (const n of names) if (n in obj) return obj[n]; return undefined; };
  async function readAccount(address) {
    const info = await conn.getAccountInfo(new web3.PublicKey(address));
    if (!info) return null;
    for (const a of idl.accounts || []) {
      const disc = Array.isArray(a.discriminator) ? Buffer.from(a.discriminator) : createHash('sha256').update(`account:${a.name}`).digest().subarray(0, 8);
      if (Buffer.from(info.data).subarray(0, 8).equals(disc)) {
        const t = (idl.types || []).find((x) => x.name === a.name) || a;
        return decodeStruct(t.type?.fields || [], Buffer.from(info.data), b58e);
      }
    }
    return null;
  }

  return {
    kind: 'solana', status, ready: true, programId: programId.toBase58(),
    delegatePubkey: () => getDelegate().publicKey.toBase58(),
    buildSetSmsDelegate({ rider, maxFaresPerDay }) {
      const args = { delegate: getDelegate().publicKey.toBase58(), max_fares_per_day: maxFaresPerDay };
      const keys = resolveAccounts(ixSet, { ...(rider.accounts || {}), fare_pass: rider.pass }, args);
      return { program: programId.toBase58(), instruction: 'set_sms_delegate', args, accounts: keys.map((k) => ({ pubkey: k.pubkey.toBase58(), signer: k.isSigner, writable: k.isWritable })), data_base64: encodeIxData(ixSet, args, b58d).toString('base64'), note: 'the pass owner signs this online (Coco / Solana wallet); the gateway never holds the owner key' };
    },
    async getAllowance({ rider, nowSec = Math.floor(Date.now() / 1000) }) {
      try {
        const addr = rider.accounts?.sms_allowance || rider.pass;
        const a = await readAccount(addr);
        const p = rider.accounts?.sms_allowance ? await readAccount(rider.pass) : a;
        if (!a || !p) return { source: 'unavailable', why: 'ACCOUNT_NOT_DECODED' };
        const maxPerDay = pick(a, fields.maxPerDay); const day = pick(a, fields.day);
        const used = pick(a, fields.usedToday) ?? 0;
        if (maxPerDay == null) return { source: 'unavailable', why: 'NO_CAP_FIELD' };
        return { maxPerDay, usedToday: day == null || day === utcDay(nowSec) ? used : 0, faresLeft: pick(p, fields.faresLeft) ?? null, source: 'chain', delegateSet: maxPerDay > 0 };
      } catch (e) { return { source: 'unavailable', why: e.message }; }
    },
    buildPayFare({ rider, unit, n }) {
      const args = payFareArgs(ixPay, unit, n);
      const keys = resolveAccounts(ixPay, { ...(unit.accounts || {}), ...(rider.accounts || {}), fare_pass: rider.pass }, args);
      return new web3.TransactionInstruction({ programId, keys, data: encodeIxData(ixPay, args, b58d) });
    },
    async payFare({ rider, unit, n }) {
      const signature = await send(this.buildPayFare({ rider, unit, n }));
      return { signature, explorer: `https://explorer.solana.com/tx/${signature}?cluster=devnet`, faresLeft: null };
    },
  };

  function stubs(why) {
    return {
      buildSetSmsDelegate() { throw unavailable(why); },
      async getAllowance() { return { source: 'unavailable', why }; },
      async payFare() { throw unavailable(why); },
    };
  }
}
