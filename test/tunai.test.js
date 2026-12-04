const test = require('node:test');
const assert = require('node:assert/strict');
const { buat, CUST, KASIR1 } = require('./bantu');

// Sampai ditawari cara bayar: 1x paket A, ambil secepatnya
async function sampaiBayar() {
  const t = buat();
  await t.siap;
  await t.banyak(CUST, 'halo', 'Budi', '1', '1', '1', '2', '0', '0', '1');
  const tanya = await t.kirim(CUST, '1');
  return { ...t, tanya };
}

async function tunai() {
  const t = await sampaiBayar();
  const balasan = await t.kirim(CUST, '2');
  return { ...t, balasanPesan: balasan, kabarKasir: t.balasan(KASIR1) };
}

test('sesudah ringkasan customer memilih QR atau cash, belum ada pesanan sebelum memilih', async () => {
  const t = await sampaiBayar();
  assert.match(t.tanya, /1\. QR[\s\S]*2\. Cash di kasir/);
  assert.equal(t.pesananTerakhir(), undefined);
  assert.match(await t.kirim(CUST, 'ok'), /Balas 1 atau 2/);
  assert.equal(t.pesananTerakhir(), undefined);
});

test('cash: diminta bayar di kasir, kasir diberi tahu jangan memasak dulu, lunas baru disiapkan', async () => {
  const t = await tunai();
  assert.match(t.balasanPesan, /cash di kasir/);
  assert.doesNotMatch(t.balasanPesan, /QR/);
  assert.match(t.kabarKasir, /CASH[\s\S]*Jangan dimasak dulu/);
  assert.equal(t.pesananTerakhir().metode, 'TUNAI');
  assert.equal(t.pesananTerakhir().status, 'MENUNGGU_BAYAR');

  await t.kirim(KASIR1, 'lunas 1');
  assert.equal(t.pesananTerakhir().status, 'DIPROSES');
  assert.match(t.balasan(CUST), /diterima\. Pesanan sedang disiapkan, aku kabari/);
});

test('cash tidak hangus sebelum jam datang, hangus sesudah lewat batas', async () => {
  const t = await tunai();
  t.maju(45); // jam ambil 20 menit lagi, batas 30 menit sesudahnya
  t.tugas();
  assert.equal(t.pesananTerakhir().status, 'MENUNGGU_BAYAR');
  t.maju(10);
  t.tugas();
  assert.equal(t.pesananTerakhir().status, 'KEDALUWARSA');
  assert.match(t.balasan(CUST), /hangus/);
});

test('cash: foto dan "sudah bayar" tidak dianggap bukti, batal tetap bisa', async () => {
  const t = await tunai();
  assert.match(await t.kirim(CUST, '', { media: 'gambar', gambar: 'x.jpg' }), /tidak perlu kirim bukti/);
  await t.kirim(CUST, 'sudah bayar');
  assert.match(t.balasan(KASIR1), /sudah bayar cash/);
  assert.equal(t.pesananTerakhir().bukti_at, null);
  assert.match(await t.kirim(CUST, 'status'), /menunggu pembayaran cash/);
  await t.kirim(CUST, 'batal');
  assert.equal(t.pesananTerakhir().status, 'BATAL');
});

test('order berikutnya disapa pakai nama', async () => {
  const t = await tunai();
  await t.kirim(KASIR1, 'lunas 1');
  await t.kirim(KASIR1, 'diambil 1');
  await t.kirim(CUST, '5');
  assert.match(await t.kirim(CUST, 'halo'), /Halo Kak Budi/);
});
