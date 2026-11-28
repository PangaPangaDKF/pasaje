import { test } from 'node:test';
import assert from 'node:assert/strict';
import { redact, maskPhone, redactSmsText } from '../src/redact.mjs';

test('maskPhone keeps country code + last 2 digits', () => {
  assert.equal(maskPhone('+584121234567'), '+58***67');
  assert.equal(maskPhone('123'), '[tel]');
});
test('SMS text reduced to its command word', () => assert.equal(redactSmsText('PASAJE 14 482913'), 'PASAJE [2 palabras]'));
test('nested objects: phones masked, secrets hidden, stray numbers and phones in free text redacted', () => {
  const out = redact({ from: '+584121234567', pin: '4821', code: '482913', note: 'llamar al 0412-1234567 codigo 482913', nested: { secret_b32: 'ABC' } });
  assert.equal(out.from, '+58***67'); assert.equal(out.pin, '[oculto]'); assert.equal(out.code, '[oculto]'); assert.equal(out.nested.secret_b32, '[oculto]');
  assert.ok(!out.note.includes('1234567') && !out.note.includes('482913'));
});
