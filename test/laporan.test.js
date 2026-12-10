// Tahap 2: Tanya AI lewat WhatsApp pusat, dan laporan untuk NotebookLM.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { buatWeb } = require('../src/web/server');
const { buatBiaya } = require('../src/biaya');
const { periode } = require('../src/laporan');
const { buat, PUSAT, CUST } = require('./bantu');

const DATA_ASLI = path.join(__dirname, '..', 'data');
const PASSWORD = 'rahasia-sekali-123';

async function siapkan(opsi = {}) {
  const w = buat({ dirData: DATA_ASLI, ...opsi });
  await w.siap;
  const toko = w.app.toko;
  const jual = (menu = 'M2', qty = 10) => {
    const p = toko.buatPesanan({ outlet: 'CTH1', jid: 'kasir', nama: 'Rahasia', jam: '12:00', keranjang: [{ id: menu, qty, pilihan: [] }], metode: 'TUNAI' });
    toko.ubahStatus(p.id, ['MENUNGGU_BAYAR'], 'DIPROSES', { lunas_at: toko.iso() });
  };
  const biaya = (keterangan = 'token, hubungi 0812-3456-7890') => buatBiaya(toko)
    .catatPusat({ outlet: 'CTH1', kategori: 'LISTRIK', nominal: '5000', tanggal: toko.hariIni(), keterangan });
  const lampiran = () => w.db.prepare("SELECT tujuan, teks, gambar FROM outbox WHERE gambar LIKE '%.md' ORDER BY id").all();
  return { ...w, toko, jual, biaya, lampiran };
}

test('periode laporan mengikuti kalender, dibandingkan dengan periode sebelumnya', () => {
  const p = (jenis, hari) => { const x = periode(jenis, hari); return [x.dari, x.sampai, x.sebelum.dari, x.sebelum.sampai]; };
  assert.deepEqual(p('harian', '2027-01-01'), ['2027-01-01', '2027-01-01', '2026-12-31', '2026-12-31']);
  assert.deepEqual(p('mingguan', '2026-12-07'), ['2026-11-30', '2026-12-06', '2026-11-23', '2026-11-29']);
  assert.deepEqual(p('bulan-ini', '2027-03-31'), ['2027-03-01', '2027-03-31', '2027-02-01', '2027-02-28']);
  assert.deepEqual(p('bulanan', '2027-01-15'), ['2026-12-01', '2026-12-31', '2026-11-01', '2026-11-30']);
  assert.deepEqual(p('triwulan', '2027-02-10'), ['2026-10-01', '2026-12-31', '2026-07-01', '2026-09-30']);
});

test('pertanyaan owner di WhatsApp dijawab AI dengan angka keuangan, perintah tetap dijalankan kode', async () => {
  const diterima = [];
  let gagal = false;
  const w = await siapkan({
    llmKonsul: async (pesan) => {
      if (gagal) throw new Error('mati');
      diterima.push(pesan);
      return { content: '**Aman** kok.' };
    },
  });
  w.jual();
  w.biaya();

  assert.match(await w.kirim(PUSAT, 'rekap'), /Penjualan tercatat/);
  assert.match(await w.kirim(PUSAT, 'setuju yang tadi'), /Perintah pusat/);
  assert.equal(diterima.length, 0);

  assert.equal(await w.kirim(PUSAT, 'untung gak bulan ini?'), 'Aman kok.');
  const sistem = diterima[0][0].content;
  assert.match(sistem, /"keuangan":\{"resepMasihContoh":true/);
  assert.match(sistem, /"labaBersih":/);
  assert.match(sistem, /"Listrik":5000/);
  assert.doesNotMatch(sistem, /Rahasia|3456/);

  await w.kirim(PUSAT, 'kenapa?');
  assert.deepEqual(diterima[1].slice(1).map((m) => m.role), ['user', 'assistant', 'user']);
  w.maju(120);
  await w.kirim(PUSAT, 'terus gimana?');
  assert.deepEqual(diterima[2].slice(1).map((m) => m.role), ['user', 'assistant', 'user', 'assistant', 'user'], 'dua jam kemudian obrolan masih nyambung');
  w.maju(13 * 60);
  await w.kirim(PUSAT, 'halo');
  assert.equal(diterima[3].length, 2, 'obrolan semalam dilupakan');

  gagal = true;
  assert.match(await w.kirim(PUSAT, 'gimana?'), /sedang tidak bisa dihubungi/);
});

test('pertanyaan bebas owner yang diawali kata perintah tetap dijawab AI, perintah salah ketik tidak', async () => {
  const diterima = [];
  const w = await siapkan({ llmKonsul: async (pesan) => { diterima.push(pesan); return { content: 'Oke.' }; } });
  w.jual();

  assert.equal(await w.kirim(PUSAT, 'menu apa yang paling untung?'), 'Oke.');
  assert.equal(await w.kirim(PUSAT, 'laporan minggu lalu kok turun ya?'), 'Oke.');
  assert.equal(diterima.length, 2);

  assert.match(await w.kirim(PUSAT, 'menu'), /Perintah pusat/);
  assert.match(await w.kirim(PUSAT, 'laporan kemarin'), /Perintah pusat/);
  assert.match(await w.kirim(PUSAT, 'setuju yang tadi'), /Perintah pusat/);
  assert.equal(diterima.length, 2, 'perintah salah ketik tidak diteruskan ke AI');
});

test('konsultan AI: persona konsultan dan manager, obrolan dua arah, dan tren bulanan untuk membahas masa lalu', async () => {
  const diterima = [];
  const w = await siapkan({ llmKonsul: async (pesan) => { diterima.push(pesan); return { content: 'Oke.' }; } });
  w.jual();
  await w.kirim(PUSAT, 'gimana bulan ini?');

  const sistem = diterima[0][0].content;
  assert.match(sistem, /konsultan sekaligus manager restoran kelas dunia/);
  assert.match(sistem, /dua arah/);
  assert.match(sistem, /Masa lalu[\s\S]*Sekarang[\s\S]*Ke depan/);
  const bulanan = JSON.parse(/"omzetBulanan6Bulan":(\[[^\]]*\])/.exec(sistem)[1]);
  assert.equal(bulanan.length, 1);
  assert.equal(bulanan[0].bulan, '2026-12');
  assert.equal(bulanan[0].berjalan, true);
  assert.ok(bulanan[0].omzet > 0 && bulanan[0].pesananLunas > 0);
});

test('customer yang bertanya tidak pernah sampai ke Tanya AI', async () => {
  let dipanggil = 0;
  const w = await siapkan({ llmKonsul: async () => { dipanggil++; return { content: 'x' }; } });
  await w.kirim(CUST, 'untung gak bulan ini?');
  assert.equal(dipanggil, 0);
});

test('perintah laporan mengirim file berisi angka, tanpa nama dan nomor', async () => {
  const w = await siapkan();
  assert.match(await w.kirim(PUSAT, 'laporan harian'), /Belum ada data/);
  w.jual();
  w.biaya();
  await w.kirim(PUSAT, 'laporan bulan ini');
  const [l] = w.lampiran();
  assert.equal(l.tujuan, PUSAT);
  assert.match(l.teks, /NotebookLM/);
  const isi = fs.readFileSync(l.gambar, 'utf8');
  assert.match(isi, /^# Laporan Roscik: bulan ini/);
  assert.match(isi, /Laba bersih: Rp/);
  assert.match(isi, /resep dan harga bahan masih contoh/);
  assert.match(isi, /\| Teh Pucuk 350 ml \| 10 \|/);
  assert.match(isi, /hubungi \[nomor\]/);
  assert.doesNotMatch(isi, /Rahasia|3456/);

  await w.kirim(PUSAT, 'laporan harian');
  assert.doesNotMatch(fs.readFileSync(w.lampiran()[1].gambar, 'utf8'), /Laba bersih: /, 'periode pendek tanpa laba bersih');
});

test('laporan harian terkirim sekali sesudah 22.30, bisa dimatikan', async () => {
  const w = await siapkan();
  w.jual();
  w.maju(10 * 60); // 22.00
  w.tugas();
  assert.equal(w.lampiran().length, 0);
  w.maju(31);
  w.tugas();
  w.tugas();
  assert.equal(w.lampiran().length, 1);

  const mati = await siapkan({ env: { LAPORAN_OTOMATIS: '' } });
  mati.jual();
  mati.maju(11 * 60);
  mati.tugas();
  assert.equal(mati.lampiran().length, 0);
});

test('halaman laporan dan unduhan hanya untuk owner', async (t) => {
  const w = await siapkan({ env: { WEB_PASSWORD: PASSWORD } });
  w.jual();
  const server = buatWeb({ toko: w.toko, pusat: w.app.pusat, dataOutlet: w.app.dataOutlet, config: w.config, llmKonsul: null });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); server.closeAllConnections(); });
  const dasar = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(`${dasar}/laporan/unduh?jenis=harian`, { redirect: 'manual' })).status, 303);
  const masuk = await fetch(`${dasar}/login`, { redirect: 'manual', method: 'POST', body: new URLSearchParams({ password: PASSWORD }) });
  const [cookie] = masuk.headers.get('set-cookie').split(';');
  const minta = (u) => fetch(dasar + u, { headers: { cookie } });

  assert.match(await (await minta('/laporan')).text(), /Video Overview/);
  const res = await minta('/laporan/unduh?jenis=harian');
  assert.match(res.headers.get('content-disposition'), /roscik-harian-.*\.md/);
  assert.match(await res.text(), /## Per cabang/);
  assert.equal((await minta('/laporan/unduh?jenis=constructor')).status, 404);
});
