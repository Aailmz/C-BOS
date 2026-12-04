// Pengingat untuk hal yang rawan lupa. Bot hanya bertanya, tidak mengubah status sendiri.
const test = require('node:test');
const assert = require('node:assert/strict');
const { buat, CUST, CUST2, KASIR1, KASIR3, PUSAT } = require('./bantu');

// Semua pesan ke `tujuan` yang cocok, sejak awal
const semua = (w, tujuan, pola) => w.db.prepare('SELECT teks FROM outbox WHERE tujuan = ? ORDER BY id').all(tujuan)
  .map((r) => r.teks).filter((x) => pola.test(x));

// Jalankan tugas tiap menit selama sekian menit
function lewati(w, menit) {
  for (let i = 0; i < menit; i++) {
    w.maju(1);
    w.tugas();
  }
}

async function lunas(w, dari = CUST, nama = 'Budi') {
  const p = await w.pesan(dari, nama);
  await w.kirim(KASIR1, `lunas ${p.nomor}`);
  return p;
}

async function siapDiambil(w, dari, nama) {
  const p = await lunas(w, dari, nama);
  await w.kirim(KASIR1, `siap ${p.nomor}`);
  return p;
}

const status = (w, p) => w.app.toko.pesanan(p.id).status;

test('siap tapi belum diambil: diingatkan tiga kali, status tidak berubah', async () => {
  const w = buat();
  const p = await siapDiambil(w);
  lewati(w, 30);
  assert.equal(semua(w, KASIR1, /belum ditandai diambil/).length, 0);
  lewati(w, 240);
  const ingat = semua(w, KASIR1, /belum ditandai diambil/);
  assert.equal(ingat.length, 3);
  assert.match(ingat[0], /Budi, siap sejak 12:00\nKalau sudah diambil, balas: diambil 1$/);
  assert.equal(status(w, p), 'SIAP');
});

test('lewat jam ambil belum siap: tiga kali ke kasir, lalu sekali ke pusat', async () => {
  const w = buat();
  await lunas(w);
  lewati(w, 180);
  assert.equal(semua(w, KASIR1, /belum "siap"/).length, 3);
  assert.equal(semua(w, PUSAT, /belum menandai siap/).length, 1);
});

test('cash diingatkan sebelum hangus; yang sudah hangus masih bisa dilunasi', async () => {
  const w = buat();
  await w.siap;
  await w.banyak(CUST, 'halo', '1', '1', '0', '0', '1', 'Budi', '2');
  const p = w.pesananTerakhir();
  lewati(w, 45);
  assert.equal(semua(w, KASIR1, /akan hangus 10 menit lagi[\s\S]*lunas 1/).length, 1);
  lewati(w, 30);
  assert.equal(status(w, p), 'KEDALUWARSA');
  assert.equal(semua(w, KASIR1, /akan hangus/).length, 1);
  assert.equal(semua(w, KASIR1, /kedaluwarsa[\s\S]*lunas 1/).length, 1);
  await w.kirim(KASIR1, 'lunas 1');
  assert.equal(status(w, p), 'DIPROSES');
});

test('permintaan pindah yang didiamkan: outlet tujuan dua kali, lalu outlet asal dikabari', async () => {
  const w = buat();
  await lunas(w);
  await w.kirim(KASIR1, 'pindah 1 CTH3');
  lewati(w, 60);
  assert.equal(semua(w, KASIR3, /belum dijawab[\s\S]*terima CTH1 1/).length, 2);
  assert.equal(semua(w, KASIR1, /belum menjawab permintaan pindah/).length, 1);
});

test('menjelang tutup: satu daftar sisa pesanan, sekali saja', async () => {
  const w = buat();
  await siapDiambil(w);
  w.maju(w.config.jam.tutup - 12 * 60 - 31);
  lewati(w, 1);
  assert.equal(semua(w, KASIR1, /Menjelang tutup/).length, 1);
  lewati(w, 20);
  const daftar = semua(w, KASIR1, /Menjelang tutup/);
  assert.equal(daftar.length, 1);
  assert.match(daftar[0], /1 pesanan belum tuntas[\s\S]*Budi[\s\S]*diambil semua/);
});

test('diambil semua: dikonfirmasi dulu, hanya yang ada di daftar saat ditanyakan', async () => {
  const w = buat();
  const a = await siapDiambil(w, CUST, 'Budi');
  const b = await lunas(w, CUST2, 'Sari');
  assert.match(await w.kirim(KASIR1, 'udah diambil semua'), /1 pesanan ini\?[\s\S]*Budi[\s\S]*ya/);
  assert.equal(status(w, a), 'SIAP');
  assert.match(await w.kirim(KASIR1, 'ya'), /Selesai: #001/);
  assert.equal(status(w, a), 'DIAMBIL');
  assert.equal(status(w, b), 'DIPROSES');
  assert.match(await w.kirim(KASIR1, 'diambil semua'), /Tidak ada pesanan berstatus siap/);
});

test('rating tidak diminta kalau diambil ditandai lebih dari dua jam sesudah siap', async () => {
  const w = buat();
  await siapDiambil(w);
  w.maju(121);
  await w.kirim(KASIR1, 'diambil 1');
  assert.equal(semua(w, CUST, /Gimana pesanannya/).length, 0);
});
