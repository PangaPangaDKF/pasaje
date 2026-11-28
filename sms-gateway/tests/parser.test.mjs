import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSms, normalizePhone } from '../src/parser.mjs';

const OK = [
  ['PASAJE 14 482913', { unit: '14', code: '482913', n: 1 }],
  ['pasaje 14 482913', { unit: '14', code: '482913', n: 1 }],
  ['Pasaje unidad 14 482913 2', { unit: '14', code: '482913', n: 2 }],
  ['pasaje unidad 14 482913 3', { unit: '14', code: '482913', n: 3 }],
  ['PASAJE U14 482913', { unit: '14', code: '482913', n: 1 }],
  ['pasaje u 14 482913', { unit: '14', code: '482913', n: 1 }],
  ['PASAJE UNIDAD14 482913', { unit: '14', code: '482913', n: 1 }],
  ['pasaje #14 482913', { unit: '14', code: '482913', n: 1 }],
  ['pasaje nº 14 482913', { unit: '14', code: '482913', n: 1 }],
  ['pasaje N° 14 482913', { unit: '14', code: '482913', n: 1 }],
  ['  PASAJE   14    482913  ', { unit: '14', code: '482913', n: 1 }],
  ['PASAJE: 14, 482913.', { unit: '14', code: '482913', n: 1 }],
  ['pasaje 14 482-913', { unit: '14', code: '482913', n: 1 }],
  ['pasaje 14 482 913', { unit: '14', code: '482913', n: 1 }],
  ['PASAJE 14 x2 482913', { unit: '14', code: '482913', n: 2 }],
  ['pasaje 14 2 pasajes 482913', { unit: '14', code: '482913', n: 2 }],
  ['pasaje 14 482913 x 3', { unit: '14', code: '482913', n: 3 }],
  ['pasajes 14 482913 2', { unit: '14', code: '482913', n: 2 }],
  ['pasaje petare 482913', { unit: 'PETARE', code: '482913', n: 1 }],
  ['Pasaje Petare Chacao 482913', { unit: 'PETARE CHACAO', code: '482913', n: 1 }],
  ['pasaje la guaira 482913 2', { unit: 'GUAIRA', code: '482913', n: 2 }],
  ['pásaje únidad 14 código 482913', { unit: '14', code: '482913', n: 1 }],
  ['PAGAR 14 482913', { unit: '14', code: '482913', n: 1 }],
  ['pago unidad 7 482913', { unit: '7', code: '482913', n: 1 }],
  ['pasaje bus 14 482913 por favor', { unit: '14', code: '482913', n: 1 }],
  ['pasaje 14\n482913', { unit: '14', code: '482913', n: 1 }],
  ['PASAJE 14 000123', { unit: '14', code: '000123', n: 1 }],
  ['pasaje 14 482913 🙏', { unit: '14', code: '482913', n: 1 }],
];

for (const [text, want] of OK) {
  test(`PASAJE variant: ${JSON.stringify(text)}`, () => assert.deepEqual(parseSms(text), { cmd: 'PASAJE', ...want }));
}

test('at least 25 Spanish PASAJE variants are covered', () => assert.ok(OK.length >= 25));

const ERR = [
  ['PASAJE 14', 'FALTA_CODIGO'], ['PASAJE 482913', 'FALTA_UNIDAD'], ['pasaje 14 482913 4', 'MAXIMO_3'],
  ['pasaje 14 482913 0', 'CANTIDAD'], ['pasaje 14 482913 111111', 'VARIOS_CODIGOS'], ['pasaje 14 48291', 'FALTA_CODIGO'],
  ['hola', 'COMANDO_DESCONOCIDO'], ['', 'VACIO'], ['pasaje 14 482913 hola', 'FORMATO'], ['SALDO 482913', 'FORMATO_SALDO'],
];
for (const [text, error] of ERR) test(`rejects ${JSON.stringify(text)} -> ${error}`, () => assert.deepEqual(parseSms(text), { cmd: 'ERROR', error }));

test('SALDO, ACTIVAR, CAMBIAR, AYUDA', () => {
  assert.deepEqual(parseSms('saldo 4821 482913'), { cmd: 'SALDO', pin: '4821', code: '482913' });
  assert.deepEqual(parseSms('Saldo pin 4821 código 482913'), { cmd: 'SALDO', pin: '4821', code: '482913' });
  assert.deepEqual(parseSms('activar 482913'), { cmd: 'ACTIVAR', code: '482913' });
  assert.deepEqual(parseSms('CAMBIAR PIN 4821 7395 482913'), { cmd: 'CAMBIAR', oldPin: '4821', newPin: '7395', code: '482913' });
  for (const t of ['AYUDA', 'ayuda', 'Ayuda!', '?', 'help', 'info']) assert.deepEqual(parseSms(t), { cmd: 'AYUDA' });
});

test('phone normaliser (Venezuelan formats -> E.164)', () => {
  assert.equal(normalizePhone('04121234567'), '+584121234567');
  assert.equal(normalizePhone('0412-123.45.67'), '+584121234567');
  assert.equal(normalizePhone('0412123456'), null); // 10 digits: refuse rather than guess
  assert.equal(normalizePhone('0412-1234567'), '+584121234567');
  assert.equal(normalizePhone('584121234567'), '+584121234567');
  assert.equal(normalizePhone('+58 (412) 123 4567'), '+584121234567');
  assert.equal(normalizePhone('12345'), null);
});
