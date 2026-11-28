import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hotp, totp, verifyHotp, verifyTotp, base32Encode, base32Decode, otpauthUri } from '../src/otp.mjs';

const SECRET = Buffer.from('12345678901234567890'); // RFC 4226 Appendix D / RFC 6238 Appendix B (SHA1)

test('RFC 4226 Appendix D HOTP vectors (counters 0-9)', () => {
  const want = ['755224', '287082', '359152', '969429', '338314', '254676', '287922', '162583', '399871', '520489'];
  want.forEach((code, c) => assert.equal(hotp(SECRET, c), code));
});

test('RFC 6238 Appendix B TOTP SHA1 vectors (8 digits)', () => {
  const v = [[59, '94287082'], [1111111109, '07081804'], [1111111111, '14050471'], [1234567890, '89005924'], [2000000000, '69279037'], [20000000000, '65353130']];
  for (const [t, code] of v) assert.equal(totp(SECRET, t, { digits: 8 }), code);
});

test('RFC 4648 base32 vectors + round trip', () => {
  assert.equal(base32Encode(Buffer.from('foobar')), 'MZXW6YTBOI');
  assert.equal(base32Encode(Buffer.from('f')), 'MY');
  assert.equal(base32Decode('MZXW6YTBOI======').toString(), 'foobar');
  assert.equal(base32Decode(base32Encode(SECRET)).toString(), SECRET.toString());
  assert.throws(() => base32Decode('0189'));
});

test('HOTP look-ahead window and forward-only counter', () => {
  assert.equal(verifyHotp(SECRET, '969429', 0, 10), 3);   // codes 0-2 lost: still accepted
  assert.equal(verifyHotp(SECRET, '755224', 4, 10), -1);  // an old counter is never accepted again
  assert.equal(verifyHotp(SECRET, '520489', 0, 5), -1);   // outside the window
});

test('TOTP +-1 step and used steps rejected', () => {
  const t = 1111111111; const code = totp(SECRET, t - 30);
  assert.ok(verifyTotp(SECRET, code, t) >= 0);
  assert.equal(verifyTotp(SECRET, code, t, [Math.floor((t - 30) / 30)]), -1);
  assert.equal(verifyTotp(SECRET, totp(SECRET, t - 90), t), -1);
});

test('otpauth URI for authenticator apps', () => {
  assert.match(otpauthUri({ secretB32: 'ABC', label: '+58***67', type: 'hotp' }), /^otpauth:\/\/hotp\/Pasaje:.*secret=ABC.*counter=0$/);
  assert.match(otpauthUri({ secretB32: 'ABC', label: 'x', type: 'totp' }), /period=30$/);
});
