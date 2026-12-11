const test = require('node:test');
const assert = require('node:assert/strict');
const { normalisasiNomor, nomorDigit } = require('../src/nomor');

test('normalisasiNomor: semua cara menulis nomor yang sama jadi satu bentuk', () => {
  for (const tulisan of ['081234567890', '0812-3456-7890', '+62 812 3456 7890', '6281234567890',
    '6281234567890@s.whatsapp.net', '6281234567890:12@s.whatsapp.net']) {
    assert.equal(normalisasiNomor(tulisan), '6281234567890', tulisan);
  }
});

test('normalisasiNomor: kosong atau bukan angka jadi string kosong, bukan galat', () => {
  assert.equal(normalisasiNomor(''), '');
  assert.equal(normalisasiNomor(null), '');
  assert.equal(normalisasiNomor(undefined), '');
  assert.equal(normalisasiNomor('abc'), '');
});

test('normalisasiNomor: hanya awalan 0 yang diganti 62, angka 0 di tengah tidak', () => {
  assert.equal(normalisasiNomor('0800123'), '62800123');
  assert.equal(normalisasiNomor('62801230'), '62801230');
});

test('nomorDigit: sama dengan normalisasiNomor, tetapi null kalau terlalu pendek untuk nomor telepon', () => {
  assert.equal(nomorDigit('0812-3456-7890'), '6281234567890');
  assert.equal(nomorDigit('6281234567890@s.whatsapp.net'), '6281234567890');
  assert.equal(nomorDigit('12345'), null);
  assert.equal(nomorDigit('meja 5'), null);
  assert.equal(nomorDigit(''), null);
  assert.equal(nomorDigit(undefined), null);
});

test('nomorDigit: batas 8 digit', () => {
  assert.equal(nomorDigit('1234567'), null);
  assert.equal(nomorDigit('12345678'), '12345678');
});
