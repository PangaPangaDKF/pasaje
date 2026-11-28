import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFakeExecutor, createSolanaExecutor, encodeIxData, ixDiscriminator, payFareArgs, decodeStruct, loadWeb3, toSnake } from '../src/executor.mjs';

// Fixture in Anchor 0.30+ IDL JSON shape, matching the planned instructions of the `pasaje` program.
function fixtureIdl(programId) {
  const disc = (n) => Array.from(createHash('sha256').update(`global:${n}`).digest().subarray(0, 8));
  return {
    address: programId, metadata: { name: 'pasaje', version: '0.1.0', spec: '0.1.0' },
    instructions: [
      { name: 'set_sms_delegate', discriminator: disc('set_sms_delegate'),
        accounts: [{ name: 'owner', writable: true, signer: true }, { name: 'fare_pass', writable: true },
          { name: 'sms_allowance', writable: true, pda: { seeds: [{ kind: 'const', value: [115, 109, 115] }, { kind: 'account', path: 'fare_pass' }] } },
          { name: 'system_program', address: '11111111111111111111111111111111' }],
        args: [{ name: 'delegate', type: 'pubkey' }, { name: 'max_fares_per_day', type: 'u8' }] },
      { name: 'sms_pay_fare', discriminator: disc('sms_pay_fare'),
        accounts: [{ name: 'delegate', signer: true }, { name: 'fare_pass', writable: true },
          { name: 'sms_allowance', writable: true, pda: { seeds: [{ kind: 'const', value: [115, 109, 115] }, { kind: 'account', path: 'fare_pass' }] } },
          { name: 'unit', pda: { seeds: [{ kind: 'const', value: [117, 110, 105, 116] }, { kind: 'arg', path: 'unit' }] } },
          { name: 'driver_vault', writable: true }],
        args: [{ name: 'unit', type: 'u32' }, { name: 'n', type: 'u8' }] },
    ],
    accounts: [], types: [],
  };
}

test('discriminator = sha256("global:<name>")[0..8] when the IDL has none', () => {
  const want = createHash('sha256').update('global:sms_pay_fare').digest().subarray(0, 8);
  assert.deepEqual(ixDiscriminator({ name: 'smsPayFare' }), want);
  assert.equal(toSnake('setSmsDelegate'), 'set_sms_delegate');
});

test('instruction data encoding: discriminator + borsh args (u32 unit, u8 n)', () => {
  const ix = fixtureIdl('x').instructions[1];
  const data = encodeIxData(ix, payFareArgs(ix, { number: 14 }, 2), () => { throw new Error('no pubkeys here'); });
  assert.equal(data.length, 8 + 4 + 1);
  assert.equal(data.readUInt32LE(8), 14); assert.equal(data[12], 2);
  assert.throws(() => encodeIxData(ix, { unit: 14 }, null), /MISSING_ARG:n/);
  assert.throws(() => payFareArgs(ix, {}, 1), /UNIT_ADDRESS_MISSING/);
});

test('struct decoding skips the 8-byte account discriminator', () => {
  const b = Buffer.alloc(8 + 1 + 2 + 8); b.writeUInt8(4, 8); b.writeUInt16LE(3, 9); b.writeBigInt64LE(20419n, 11);
  assert.deepEqual(decodeStruct([{ name: 'maxFaresPerDay', type: 'u8' }, { name: 'fares_today', type: 'u16' }, { name: 'day', type: 'i64' }], b, null), { max_fares_per_day: 4, fares_today: 3, day: 20419 });
});

test('real executor without an IDL is honest: EXECUTOR_UNAVAILABLE, never a fake success', async () => {
  const e = createSolanaExecutor({ idlPaths: ['/nonexistent/psms-idl.json'] });
  assert.equal(e.ready, false);
  await assert.rejects(e.payFare({ rider: {}, unit: {}, n: 1 }), /EXECUTOR_UNAVAILABLE/);
  assert.equal((await e.getAllowance({ rider: {} })).source, 'unavailable');
  assert.throws(() => e.buildSetSmsDelegate({ rider: {} }), /EXECUTOR_UNAVAILABLE/);
});

test('fake executor enforces the daily cap and the delegate like the program', async () => {
  let now = 1_800_000_000; const f = createFakeExecutor({ clock: () => now });
  f.seedPass('P', { fares: 5 });
  await assert.rejects(f.payFare({ rider: { pass: 'P' }, unit: { id: '14' }, n: 1 }), /DELEGATE_NOT_SET/);
  f.approveDelegate('P', 2);
  await f.payFare({ rider: { pass: 'P' }, unit: { id: '14' }, n: 2 });
  await assert.rejects(f.payFare({ rider: { pass: 'P' }, unit: { id: '14' }, n: 1 }), /DAILY_CAP/);
  now += 86400;
  assert.equal((await f.payFare({ rider: { pass: 'P' }, unit: { id: '14' }, n: 1 })).faresLeft, 2);
});

const web3 = loadWeb3();
test('real executor reads the IDL and resolves accounts (fixed, PDA const/account/arg, delegate, enrollment)', { skip: web3 ? false : 'skipped = NOT RUN: @solana/web3.js not found (set PASAJE_WEB3_DIR)' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'psms-'));
  try {
    const programId = web3.Keypair.generate().publicKey.toBase58();
    const pass = web3.Keypair.generate().publicKey.toBase58();
    const owner = web3.Keypair.generate().publicKey.toBase58();
    const vault = web3.Keypair.generate().publicKey.toBase58();
    writeFileSync(join(dir, 'pasaje.json'), JSON.stringify(fixtureIdl(programId)));
    const kp = join(dir, 'delegate-keypair.json');
    const e = createSolanaExecutor({ idlPaths: [join(dir, 'pasaje.json')], web3, delegateKeypairPath: kp, rpcUrl: 'http://127.0.0.1:1' });
    assert.equal(e.ready, true);
    assert.equal(statSync(kp, { throwIfNoEntry: false }), undefined, 'no key created before it is needed');
    const set = e.buildSetSmsDelegate({ rider: { pass, accounts: { owner } }, maxFaresPerDay: 4 });
    assert.equal(statSync(kp).mode & 0o777, 0o600);
    const [allowance] = web3.PublicKey.findProgramAddressSync([Buffer.from('sms'), new web3.PublicKey(pass).toBuffer()], new web3.PublicKey(programId));
    assert.deepEqual(set.accounts.map((a) => a.pubkey), [owner, pass, allowance.toBase58(), '11111111111111111111111111111111']);
    assert.equal(set.args.delegate, e.delegatePubkey());
    assert.equal(Buffer.from(set.data_base64, 'base64').length, 8 + 32 + 1);
    const ix = e.buildPayFare({ rider: { pass }, unit: { number: 14, accounts: { driver_vault: vault } }, n: 2 });
    const u32 = Buffer.alloc(4); u32.writeUInt32LE(14);
    const [unitPda] = web3.PublicKey.findProgramAddressSync([Buffer.from('unit'), u32], new web3.PublicKey(programId));
    assert.deepEqual(ix.keys.map((k) => k.pubkey.toBase58()), [e.delegatePubkey(), pass, allowance.toBase58(), unitPda.toBase58(), vault]);
    assert.equal(ix.keys[0].isSigner, true);
    assert.throws(() => e.buildPayFare({ rider: { pass }, unit: { number: 14 }, n: 1 }), /MISSING_ACCOUNTS:driver_vault/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
