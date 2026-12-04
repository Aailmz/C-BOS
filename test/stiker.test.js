// Stiker dikirim di tiga titik: sapaan awal, sebelum ringkasan, dan sebelum QR.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { buat, CUST } = require('./bantu');

const AKAR = path.join(__dirname, '..');

function siapkan({ stiker = true } = {}) {
  const w = buat();
  if (stiker) w.config.dirStiker = path.join(AKAR, 'data', 'stiker');
  w.config.dirQr = path.join(AKAR, 'data', 'qr');
  // Urutan kiriman ke customer, diringkas jadi jenisnya
  w.urutan = () => w.db.prepare('SELECT teks, gambar FROM outbox WHERE tujuan = ? ORDER BY id').all(CUST).map((r) => {
    if (r.gambar?.endsWith('.webp')) return `stiker:${path.basename(r.gambar, '.webp')}`;
    if (/Ringkasan pesanan/.test(r.teks)) return 'ringkasan';
    if (r.gambar?.includes(`${path.sep}qr${path.sep}`)) return 'qr';
    return 'teks';
  });
  w.stikerSaja = () => w.urutan().filter((x) => x.startsWith('stiker:'));
  return w;
}

const sebelum = (urutan, jenis) => urutan[urutan.indexOf(jenis) - 1];

test('stiker sapaan, ringkasan, dan QR masing-masing tepat sebelum pesannya', async () => {
  const w = siapkan();
  await w.pesan();
  const urutan = w.urutan();
  assert.equal(urutan[0], 'stiker:sapa');
  assert.equal(sebelum(urutan, 'ringkasan'), 'stiker:ringkasan');
  assert.equal(sebelum(urutan, 'qr'), 'stiker:qr');
  assert.deepEqual(w.stikerSaja(), ['stiker:sapa', 'stiker:ringkasan', 'stiker:qr']);
});

test('sapaan tidak diulang selama obrolan masih berlangsung, tapi muncul lagi esoknya', async () => {
  const w = siapkan();
  await w.siap;
  await w.banyak(CUST, 'halo', 'halo', 'menu');
  assert.deepEqual(w.stikerSaja(), ['stiker:sapa']);
  w.maju(24 * 60);
  await w.kirim(CUST, 'halo');
  assert.deepEqual(w.stikerSaja(), ['stiker:sapa', 'stiker:sapa']);
});

test('ringkasan yang sama ditampilkan ulang tidak diberi stiker lagi', async () => {
  const w = siapkan();
  await w.siap;
  await w.banyak(CUST, 'halo', '1', '1', '0', '0', '1', 'Budi', 'hmm apa ya');
  assert.equal(w.stikerSaja().filter((x) => x === 'stiker:ringkasan').length, 1);
});

test('bayar cash tidak mendapat stiker QR', async () => {
  const w = siapkan();
  await w.siap;
  await w.banyak(CUST, 'halo', '1', '1', '0', '0', '1', 'Budi', '2');
  assert.equal(w.pesananTerakhir().metode, 'TUNAI');
  assert.equal(w.stikerSaja().includes('stiker:qr'), false);
});

test('tanpa file stiker, alur berjalan seperti biasa', async () => {
  const w = siapkan({ stiker: false });
  await w.pesan();
  assert.deepEqual(w.stikerSaja(), []);
  assert.equal(w.pesananTerakhir().status, 'MENUNGGU_BAYAR');
});
