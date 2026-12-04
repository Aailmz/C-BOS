// Aturan atasan: satu pertanyaan per balasan, dan tidak ada apa pun sesudahnya.
const test = require('node:test');
const assert = require('node:assert/strict');
const { satuPertanyaan } = require('../src/dialog');
const { buat, CUST } = require('./bantu');

test('kalimat sesudah pertanyaan dipindah ke atasnya', () => {
  assert.equal(
    satuPertanyaan('Siap, Kak. Boleh tahu nama panggilannya buat pesanannya? Nanti diambil di Outlet Contoh 1, Bekasi Timur ya.'),
    'Siap, Kak. Nanti diambil di Outlet Contoh 1, Bekasi Timur ya.\n\nBoleh tahu nama panggilannya buat pesanannya?',
  );
});

test('daftar pilihan ditaruh sebelum pertanyaan', () => {
  assert.equal(
    satuPertanyaan('Halo Kak! 👋 Mau pesan apa?\n1. Paket\n2. Ala carte'),
    'Halo Kak! 👋\n1. Paket\n2. Ala carte\n\nMau pesan apa?',
  );
});

test('hanya satu pertanyaan yang dipertahankan', () => {
  assert.equal(satuPertanyaan('Sip. Mau sambalnya? Sekalian minum juga?'), 'Sip.\n\nMau sambalnya?');
  assert.equal(satuPertanyaan('Halo Kak, apa kabar? Mau pesan apa?'), 'Mau pesan apa?');
  assert.equal(satuPertanyaan('Mau lanjut? 🙏 Kalau mau ubah bilang aja.'), 'Kalau mau ubah bilang aja.\n\nMau lanjut? 🙏');
});

test('yang sudah benar tidak diubah', () => {
  for (const teks of [
    'Siap, aku catat ya.',
    'Sudah masuk ya. Mau tambah apa lagi, Kak? 😊',
    '1. Paket\n2. Ala carte\n\nMau yang mana?',
    'Ambil di Jl. Raya No. 5 ya, petanya https://maps.google.com/?q=-6,107 ya.',
    'Bayarnya mau *QR* atau *cash*?',
  ]) assert.equal(satuPertanyaan(teks), teks);
});

test('singkatan alamat tidak memotong pertanyaan', () => {
  assert.equal(satuPertanyaan('Ambil di Jl. Raya, ya? Ditunggu.'), 'Ditunggu.\n\nAmbil di Jl. Raya, ya?');
});

test('menu bernomor: semua balasan sepanjang pesanan mematuhi aturan', async () => {
  const w = buat();
  await w.pesan();
  await w.banyak(CUST, 'halo', 'pesan', '1', 'apa ya', 'batal');
  const semua = w.db.prepare('SELECT teks FROM outbox WHERE tujuan = ?').all(CUST);
  assert.ok(semua.length > 5);
  for (const { teks } of semua) assert.equal(satuPertanyaan(teks), teks, teks);
});
