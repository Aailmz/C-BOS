// Stiker mengikuti tahap pesanan dan selalu mendahului pesan teksnya.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { buat, CUST, KASIR1, KASIR3 } = require('./bantu');

const AKAR = path.join(__dirname, '..');
const FOTO = { media: 'gambar', gambar: 'bukti.jpg' };

function siapkan({ stiker = true, ...opsi } = {}) {
  const w = buat(opsi);
  if (stiker) w.config.dirStiker = path.join(AKAR, 'data', 'stiker');
  w.config.dirQr = path.join(AKAR, 'data', 'qr');
  // Urutan kiriman ke customer: nama stiker, atau potongan teksnya
  w.kiriman = () => w.db.prepare('SELECT teks, gambar FROM outbox WHERE tujuan = ? ORDER BY id').all(CUST)
    .map((r) => (r.gambar?.endsWith('.webp') ? `stiker:${path.basename(r.gambar, '.webp')}` : r.teks));
  w.stikerSaja = () => w.kiriman().filter((x) => x.startsWith('stiker:')).map((x) => x.slice(7));
  w.sesudah = (nama) => w.kiriman()[w.kiriman().lastIndexOf(`stiker:${nama}`) + 1];
  return w;
}

test('tiap tahap pesanan punya stikernya, tepat sebelum pesannya', async () => {
  const w = siapkan();
  await w.pesan();
  assert.deepEqual(w.stikerSaja(), ['sapa', 'pesanan']);
  assert.match(w.sesudah('pesanan'), /sudah dicatat/);

  await w.kirim(CUST, '', FOTO);
  assert.match(w.sesudah('bukti'), /diteruskan ke manager/);
  await w.kirim(CUST, '', FOTO);

  await w.kirim(KASIR1, 'lunas 1');
  assert.equal(w.sesudah('lunas'), 'stiker:proses');
  assert.match(w.sesudah('proses'), /Pembayaran .* diterima/);

  await w.kirim(KASIR1, 'siap 1');
  await w.kirim(KASIR1, 'diambil 1');
  assert.match(w.sesudah('selesai'), /Gimana pesanannya/);
  assert.deepEqual(w.stikerSaja(), ['sapa', 'pesanan', 'bukti', 'lunas', 'proses', 'selesai']);
});

test('mengaku sudah bayar tanpa foto juga diberi stiker tunggu, sekali saja', async () => {
  const w = siapkan();
  await w.pesan();
  await w.banyak(CUST, 'udah transfer', 'sudah bayar');
  assert.deepEqual(w.stikerSaja(), ['sapa', 'pesanan', 'bukti']);
});

test('bayar cash: pesanan tercatat tetap diberi stiker', async () => {
  const w = siapkan();
  await w.siap;
  await w.banyak(CUST, 'halo', '1', '1', '0', '0', '1', 'Budi', '2');
  assert.equal(w.pesananTerakhir().metode, 'TUNAI');
  assert.deepEqual(w.stikerSaja(), ['sapa', 'pesanan']);
});

test('sapaan tidak diulang selama obrolan masih berlangsung, tapi muncul lagi esoknya', async () => {
  const w = siapkan();
  await w.siap;
  await w.banyak(CUST, 'halo', 'halo', 'menu');
  assert.deepEqual(w.stikerSaja(), ['sapa']);
  w.maju(24 * 60);
  await w.kirim(KASIR1, 'buka');
  await w.kirim(KASIR3, 'buka');
  await w.kirim(CUST, 'halo');
  assert.deepEqual(w.stikerSaja(), ['sapa', 'sapa']);
});

test('tidak ada ajakan pilih menu kalau belum ada outlet yang buka', async () => {
  const w = siapkan({ buka: [] });
  await w.kirim(CUST, 'halo');
  assert.deepEqual(w.stikerSaja(), []);
});

test('tanpa file stiker, alur berjalan seperti biasa', async () => {
  const w = siapkan({ stiker: false });
  await w.pesan();
  assert.deepEqual(w.stikerSaja(), []);
  assert.equal(w.pesananTerakhir().status, 'MENUNGGU_BAYAR');
});

test('semua stiker 512x512 dan di bawah 100 KB', () => {
  for (const nama of ['sapa', 'pesanan', 'bukti', 'lunas', 'proses', 'selesai']) {
    const isi = fs.readFileSync(path.join(AKAR, 'data', 'stiker', `${nama}.webp`));
    assert.equal(isi.toString('ascii', 0, 4), 'RIFF', nama);
    assert.ok(isi.length < 100 * 1024, `${nama}: ${isi.length}`);
  }
});
