// Agent diuji dengan model tiruan: yang diperiksa adalah pengaman di KODE, bukan kepintaran model.
const test = require('node:test');
const assert = require('node:assert/strict');
const { muatConfig } = require('../src/config');
const { bukaDb } = require('../src/db');
const { buatApp } = require('../src/app');
const path = require('path');
const { CUST, KASIR1, PUSAT } = require('./bantu');

const panggil = (nama, argumen = {}) => ({ role: 'assistant', content: null, tool_calls: [{ id: `t${Math.random()}`, type: 'function', function: { name: nama, arguments: JSON.stringify(argumen) } }] });
const sekaligus = (...daftar) => ({ role: 'assistant', content: null, tool_calls: daftar.flatMap((d) => d.tool_calls) });
const ucap = (content) => ({ role: 'assistant', content });
const tambah = (menu_id, jumlah = 1, pilihan) => panggil('ubah_pesanan', { operasi: [{ aksi: 'tambah', menu_id, jumlah, pilihan }] });

// naskah: daftar balasan model, dipakai berurutan
async function siapkan(naskah = [], { jedaMs = 0, mengetik } = {}) {
  const config = muatConfig({ KASIR: 'CTH1:08222000001', PUSAT: '08333000001' }, path.join(__dirname, 'data'));
  const db = bukaDb(':memory:');
  const diterima = [];
  let waktu = new Date('2026-12-06T05:00:00.000Z');
  const maju = (menit) => { waktu = new Date(waktu.getTime() + menit * 60000); };
  const llm = async (messages) => {
    diterima.push(JSON.parse(JSON.stringify(messages)));
    const berikut = naskah.shift();
    if (!berikut || berikut instanceof Error) throw berikut || new Error('naskah habis');
    return berikut;
  };
  const app = buatApp({ db, config, sekarang: () => waktu, ai: null, llm, jedaMs, mengetik });
  let n = 0;
  async function kirim(dari, teks) {
    const batas = db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM outbox').get().m;
    await app.terima({ id: `a${++n}`, jid: dari, teks });
    return db.prepare('SELECT teks FROM outbox WHERE id > ? AND tujuan = ? AND teks <> \'\' ORDER BY id').all(batas, dari).map((r) => r.teks).join('\n---\n');
  }
  await kirim(KASIR1, 'buka');
  const sesi = () => JSON.parse(db.prepare('SELECT data FROM sesi WHERE jid = ?').get(CUST).data);
  const pesanan = () => db.prepare('SELECT * FROM pesanan ORDER BY id DESC LIMIT 1').get();
  const semua = () => db.prepare('SELECT * FROM pesanan ORDER BY id').all();
  const keKasir = () => db.prepare('SELECT teks FROM outbox WHERE tujuan = ? ORDER BY id').all(KASIR1).map((r) => r.teks).join('\n---\n');
  return { app, db, config, kirim, naskah, diterima, sesi, pesanan, semua, keKasir, maju };
}

const sampaiRingkasan = [
  tambah('P1', 2), ucap('Sip, mau sambalnya sekalian?'),
  panggil('simpan_nama', { nama: 'Budi' }), panggil('tampilkan_ringkasan'),
];

async function dengan(...tambahan) {
  const t = await siapkan([...sampaiRingkasan, ...tambahan]);
  await t.kirim(CUST, 'mau paket a dua');
  t.ringkasan = await t.kirim(CUST, 'udah itu aja, atas nama Budi');
  return t;
}

test('obrolan bebas: keranjang diisi lewat tool, ringkasan dari kode, tanpa teks tambahan AI', async () => {
  const t = await dengan();
  assert.match(t.ringkasan, /Ringkasan pesanan[\s\S]*2x[\s\S]*QR[\s\S]*cash/i);
  assert.equal(t.pesanan(), undefined);
  assert.equal(t.naskah.length, 0);
});

test('pesanan dibuat sesudah customer memilih cara bayar', async () => {
  const t = await dengan(panggil('buat_pesanan', { cara_bayar: 'CASH' }));
  assert.match(await t.kirim(CUST, 'cash aja deh'), /cash di kasir/);
  assert.equal(t.pesanan().metode, 'TUNAI');
  assert.equal(t.pesanan().nama, 'Budi');
});

test('AI tidak bisa membuat pesanan di giliran yang sama dengan ringkasan, atau tanpa pilihan customer', async () => {
  const t = await siapkan([
    tambah('P1'), panggil('simpan_nama', { nama: 'Budi' }), sekaligus(panggil('buat_pesanan', { cara_bayar: 'QR' }), panggil('tampilkan_ringkasan')),
    panggil('buat_pesanan', { cara_bayar: 'QR' }), ucap('Bayarnya mau QR atau cash?'),
    panggil('buat_pesanan', { cara_bayar: 'CASH' }), ucap('Bisa kok. Jadi mau cash?'),
  ]);
  await t.kirim(CUST, 'Budi, paket a satu, qr');
  assert.equal(t.pesanan(), undefined);
  assert.match(await t.kirim(CUST, 'hmm bentar ya'), /QR atau cash/);
  assert.match(await t.kirim(CUST, 'bisa cash ga?'), /mau cash/);
  assert.equal(t.pesanan(), undefined);
});

test('koreksi mengubah baris yang ada, bukan menambah dobel', async () => {
  const t = await siapkan([
    tambah('P1', 2), ucap('oke'),
    panggil('ubah_pesanan', { operasi: [{ aksi: 'ubah_jumlah', baris: 1, jumlah: 3 }] }), ucap('Jadi 3 ya'),
  ]);
  await t.kirim(CUST, 'paket a 2');
  await t.kirim(CUST, 'eh jadi 3 aja');
  assert.deepEqual(t.sesi().keranjang, [{ id: 'P1', qty: 3 }]);
});

test('menu habis, menu karangan, dan nama karangan ditolak kode', async () => {
  const t = await siapkan([
    tambah('ZZ9'), tambah('P1'), panggil('simpan_nama', { nama: 'Joko' }), ucap('Boleh tahu atas nama siapa?'),
  ]);
  await t.app.terima({ id: 'h', jid: KASIR1, teks: 'habis P1' });
  await t.kirim(CUST, 'mau paket a');
  assert.deepEqual(t.sesi().keranjang, []);
  assert.equal(t.db.prepare('SELECT nama FROM pelanggan WHERE jid = ?').get(CUST).nama, null);
});

test('klaim "sudah dicatat" dan harga karangan ditahan', async () => {
  const a = await siapkan([ucap('Sip, sudah aku catat ya!'), tambah('P1'), ucap('Beres, mau sambal?')]);
  assert.match(await a.kirim(CUST, 'paket a satu'), /Beres, mau sambal\?$/);
  assert.deepEqual(a.sesi().keranjang, [{ id: 'P1', qty: 1 }]);

  const b = await siapkan([ucap('Totalnya Rp12.345 ya'), ucap('Totalnya Rp12.345 kok')]);
  assert.doesNotMatch(await b.kirim(CUST, 'berapa?'), /12\.345/);
});

test('riwayat obrolan ikut dikirim ke AI, nomor telepon tidak', async () => {
  const t = await siapkan([ucap('Halo Kak! Paket atau ala carte?'), ucap('Siap')]);
  await t.kirim(CUST, 'halo');
  await t.kirim(CUST, 'yang tadi apa aja');
  const isi = JSON.stringify(t.diterima[1]);
  assert.match(isi, /Paket atau ala carte/);
  assert.doesNotMatch(isi, /628111000001/);
});

test('AI mati: customer tetap dilayani lewat menu, keranjang terbawa', async () => {
  const t = await siapkan([tambah('P1'), ucap('Ada lagi?'), new Error('down')]);
  await t.kirim(CUST, 'paket a');
  const balasan = await t.kirim(CUST, 'tambah apa ya');
  assert.match(balasan, /1\. Paket/);
  assert.deepEqual(t.sesi().keranjang, [{ id: 'P1', qty: 1 }]);
});

test('kasir tidak masuk agent, klaim sudah bayar tetap ditangani kode', async () => {
  const t = await dengan(panggil('buat_pesanan', { cara_bayar: 'QR' }));
  await t.kirim(CUST, 'qr');
  const sebelum = t.diterima.length;
  await t.kirim(CUST, 'udah transfer kak');
  await t.kirim(KASIR1, 'lunas 1');
  assert.equal(t.diterima.length, sebelum);
  assert.equal(t.pesanan().status, 'DIPROSES');
});

test('harga singkat karangan ditahan, harga asli boleh', async () => {
  const t = await siapkan([ucap('Paket itu cuma 7rb kok'), ucap('Cek daftar menunya ya Kak')]);
  assert.equal(await t.kirim(CUST, 'berapa?'), 'Cek daftar menunya ya Kak');
});

test('lokasi diteruskan ke agent, bukan ditolak', async () => {
  const t = await siapkan([ucap('Sip, aku cek yang paling dekat ya. Daerah mana?')]);
  const batas = t.db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM outbox').get().m;
  await t.app.terima({ id: 'lok', jid: CUST, teks: '', media: 'lokasi', lokasi: { lat: -6.2, lng: 106.8 } });
  assert.match(t.db.prepare('SELECT teks FROM outbox WHERE id > ?').get(batas).teks, /Daerah mana/);
  assert.match(t.diterima[0][0].content, /mengirim lokasi/);
});

test('rating tetap diminta sesudah customer sekadar ngobrol', async () => {
  const t = await dengan(panggil('buat_pesanan', { cara_bayar: 'QR' }), ucap('Sama-sama Kak'));
  await t.kirim(CUST, 'qr');
  await t.kirim(CUST, 'makasih');
  await t.kirim(KASIR1, 'lunas 1');
  await t.kirim(KASIR1, 'siap 1');
  const balasan = await t.app.terima({ id: 'amb', jid: KASIR1, teks: 'ambil 1' });
  assert.equal(balasan, undefined);
  assert.match(t.db.prepare('SELECT teks FROM outbox WHERE tujuan = ? ORDER BY id DESC LIMIT 1').get(CUST).teks, /Gimana pesanannya/);
});

// ---------- mengubah pesanan yang sudah dibuat ----------
const sudahPesan = (...lanjutan) => dengan(panggil('buat_pesanan', { cara_bayar: 'QR' }), ...lanjutan);
const ringkasanUbah = [
  panggil('ubah_pesanan_dibuat'),
  panggil('ubah_pesanan', { operasi: [{ aksi: 'tambah', menu_id: 'M1', jumlah: 1 }] }),
  panggil('tampilkan_ringkasan'),
];

test('tambah menu ke pesanan yang belum dibayar: yang lama berlaku sampai penggantinya dikonfirmasi', async () => {
  const t = await sudahPesan(...ringkasanUbah, panggil('buat_pesanan', { cara_bayar: 'QR' }));
  await t.kirim(CUST, 'qr');
  const ringkasan = await t.kirim(CUST, 'eh tambah minum satu dong');
  assert.match(ringkasan, /perubahan untuk pesanan #001/);
  assert.deepEqual(t.semua().map((p) => p.status), ['MENUNGGU_BAYAR']);

  const balasan = await t.kirim(CUST, 'qr aja');
  assert.match(balasan, /#001 aku ganti[\s\S]*#002/);
  const [lama, baru] = t.semua();
  assert.equal(lama.status, 'BATAL');
  assert.equal(baru.status, 'MENUNGGU_BAYAR');
  assert.ok(baru.total > lama.total);
  assert.match(t.keKasir(), /#001[^\n]*diubah customer/);
  // Penggantian tidak dihitung sebagai pembatalan di rekap pusat
  await t.app.terima({ id: 'rk', jid: PUSAT, teks: 'rekap' });
  const rekap = t.db.prepare('SELECT teks FROM outbox WHERE tujuan = ? ORDER BY id DESC LIMIT 1').get(PUSAT).teks;
  assert.match(rekap, /pesanan 1 \(jalan 0, selesai 0, batal 0\)/);
});

test('pesanan belum dibayar tidak bisa ditimpa draf terpisah, dan batal mengubah tidak menyentuhnya', async () => {
  const t = await sudahPesan(
    tambah('M1'), ucap('Mau aku ubah pesanan yang tadi?'),
    panggil('ubah_pesanan_dibuat'), ucap('Oke, mau diubah apa?'),
    panggil('batalkan_perubahan'), ucap('Siap, tetap seperti semula.'),
  );
  await t.kirim(CUST, 'qr');
  await t.kirim(CUST, 'tambah minum');
  assert.deepEqual(t.sesi().keranjang, []);
  await t.kirim(CUST, 'iya ubah');
  await t.kirim(CUST, 'eh ga usah deh');
  assert.deepEqual(t.sesi().keranjang, []);
  assert.deepEqual(t.semua().map((p) => p.status), ['MENUNGGU_BAYAR']);
});

test('dibayar saat sedang diubah: draf salinan dibuang, tidak ada pesanan kedua', async () => {
  const t = await sudahPesan(...ringkasanUbah, panggil('buat_pesanan', { cara_bayar: 'QR' }), ucap('Yang tadi sudah dibayar ya Kak'));
  await t.kirim(CUST, 'qr');
  await t.kirim(CUST, 'tambah minum satu');
  await t.kirim(KASIR1, 'lunas 1');
  await t.kirim(CUST, 'qr aja');
  assert.equal(t.semua().length, 1);
  assert.equal(t.pesanan().status, 'DIPROSES');
  assert.deepEqual(t.sesi().keranjang, []);
  assert.match(t.diterima.at(-2)[0].content, /TIDAK jadi/);
});

test('ganti QR ke cash tanpa mengubah nomor pesanan', async () => {
  const t = await sudahPesan(panggil('ganti_cara_bayar', { cara_bayar: 'CASH' }));
  await t.kirim(CUST, 'qr');
  assert.match(await t.kirim(CUST, 'eh bayar cash aja deh'), /cash di kasir/);
  assert.equal(t.semua().length, 1);
  assert.equal(t.pesanan().metode, 'TUNAI');
  assert.match(t.keKasir(), /ganti jadi bayar CASH/);
});

test('sesudah ada bukti bayar, pesanan tidak bisa diubah atau diganti cara bayarnya', async () => {
  const t = await sudahPesan(
    panggil('ubah_pesanan_dibuat'), panggil('ganti_cara_bayar', { cara_bayar: 'CASH' }), ucap('Sedang dicek kasir ya Kak'),
  );
  await t.kirim(CUST, 'qr');
  await t.kirim(CUST, 'udah transfer');
  await t.kirim(CUST, 'ganti cash aja');
  assert.equal(t.pesanan().metode, 'QR');
  assert.equal(t.semua().length, 1);
});

// ---------- rating ----------
async function sudahDiambil(...lanjutan) {
  const t = await sudahPesan(...lanjutan);
  await t.kirim(CUST, 'qr');
  await t.kirim(KASIR1, 'lunas 1');
  await t.kirim(KASIR1, 'siap 1');
  await t.kirim(KASIR1, 'diambil 1');
  return t;
}
const rating = (t) => t.db.prepare('SELECT rekomendasi, ulasan FROM rating').get();

test('rating dengan komentar tercatat tanpa lewat AI', async () => {
  const t = await sudahDiambil();
  assert.match(await t.kirim(CUST, 'recommended, mantap banget'), /Terima kasih/);
  assert.deepEqual(rating(t), { rekomendasi: 1, ulasan: 'mantap banget' });
});

test('rating dalam kalimat bebas dicatat agent, tapi tidak boleh dikarang', async () => {
  const t = await sudahDiambil(
    panggil('beri_rating', { recommended: true }), ucap('Seneng dengernya! Recommended atau tidak, Kak?'),
    panggil('beri_rating', { recommended: false }), ucap('Maaf ya Kak'),
  );
  await t.kirim(CUST, 'enak sih kak');
  assert.equal(rating(t), undefined);
  await t.kirim(CUST, 'ngga dulu deh, kurang anget');
  assert.deepEqual(rating(t), { rekomendasi: 0, ulasan: 'ngga dulu deh, kurang anget' });
});

test('"2 paket" sesudah diambil dianggap pesanan, bukan rating', async () => {
  const t = await sudahDiambil(tambah('P1', 2), ucap('Siap, 2 ya'));
  await t.kirim(CUST, '2 paket a lagi');
  assert.equal(rating(t), undefined);
  assert.deepEqual(t.sesi().keranjang, [{ id: 'P1', qty: 2 }]);
});

// ---------- chat beruntun ----------
test('chat beruntun digabung jadi satu giliran; pesan dobel diabaikan', async () => {
  const t = await siapkan([ucap('Siap, paket apa Kak?')], { jedaMs: 30 });
  const pesan = (id, teks) => t.app.terima({ id, jid: CUST, teks });
  await Promise.all([pesan('x1', 'halo'), pesan('x2', 'mau pesan'), pesan('x2', 'mau pesan'), pesan('x3', 'buat nanti sore')]);
  assert.equal(t.diterima.length, 1);
  assert.equal(t.diterima[0].at(-1).content, 'halo\nmau pesan\nbuat nanti sore');
  assert.equal(t.db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE tujuan = ?").get(CUST).n, 1);
});

test('foto tidak mendahului chat yang masih ditunggu', async () => {
  const t = await siapkan([ucap('Siap')], { jedaMs: 5000 });
  const pertama = t.app.terima({ id: 'y1', jid: CUST, teks: 'ini ya' });
  await t.app.terima({ id: 'y2', jid: CUST, teks: '', media: 'gambar', gambar: 'x.jpg' });
  await pertama;
  const balasan = t.db.prepare('SELECT teks FROM outbox WHERE tujuan = ? ORDER BY id').all(CUST).map((r) => r.teks);
  assert.equal(balasan[0], 'Siap');
  assert.equal(balasan.length, 2);
});

// ---------- tampilan daftar, harga, dan pilih pakai nomor ----------
const { rapikanJawaban } = require('../src/agen/agen');

test('teks AI dirapikan: bullet jadi nomor, nominal jadi Rp, kode outlet tidak ikut', () => {
  const config = muatConfig({}, path.join(__dirname, 'data'));
  const o = config.outlet[0];
  const hasil = rapikanJawaban(`Pilihannya:\n- Kecil 6.000\n• Besar 18rb\nBotol 350 ml, 1.000 ml, Rp27.500 [P1]\nAmbil di ${o.kode} ${o.nama}`, config);
  assert.equal(hasil, `Pilihannya:\n1. Kecil Rp6.000\n2. Besar Rp18.000\nBotol 350 ml, 1.000 ml, Rp27.500\nAmbil di ${o.nama}`);
});

test('daftar menu disusun kode: bernomor, pakai Rp, dan nomornya diingat', async () => {
  const t = await siapkan([
    panggil('tampilkan_menu', { bagian: 'minum', pembuka: 'Mau minum apa?' }),
    tambah('M2'), ucap('Sip, air mineralnya ya'),
  ]);
  const daftar = await t.kirim(CUST, 'minumnya apa aja');
  assert.match(daftar, /^\*Minuman\*\n1\. Es Teh Contoh - Rp5\.000\n2\. Air Mineral Contoh - Rp4\.000\n\nMau minum apa\?$/);
  assert.deepEqual(t.sesi().pilihanTerakhir, ['M1 Es Teh Contoh', 'M2 Air Mineral Contoh']);
  await t.kirim(CUST, '2');
  assert.match(t.diterima[1][0].content, /1=M1 Es Teh Contoh; 2=M2 Air Mineral Contoh/);
  assert.deepEqual(t.sesi().keranjang, [{ id: 'M2', qty: 1 }]);
});

test('pembuka daftar ikut diperiksa: klaim dan harga karangan ditolak', async () => {
  const t = await siapkan([
    panggil('tampilkan_menu', { bagian: 'minum', pembuka: 'Sudah aku catat ya!' }),
    panggil('tampilkan_menu', { bagian: 'minum', pembuka: 'Cuma 2rb lho' }),
    panggil('tampilkan_menu', { bagian: 'minum', pembuka: 'Ini minumannya' }),
  ]);
  const balasan = await t.kirim(CUST, 'minum?');
  assert.match(balasan, /^Ini minumannya/);
  assert.doesNotMatch(balasan, /catat|2\.000/);
});

// ---------- outlet, maps, dan sedang mengetik ----------
const MAPS = 'https://maps.google.com/?q=-6.2400,107.0100';

test('outlet yang terpilih otomatis disebut sekali, saat item pertama masuk', async () => {
  const t = await siapkan([ucap('Halo Kak'), tambah('P1'), ucap('Masuk ya'), tambah('M1'), ucap('Siap')]);
  assert.doesNotMatch(await t.kirim(CUST, 'halo'), /diambil di/);
  assert.match(await t.kirim(CUST, 'paket a'), /^Masuk ya\n\n📍 Nanti diambil di \*/);
  assert.equal(await t.kirim(CUST, 'es teh'), 'Siap');
});

test('konfirmasi pesanan membawa link maps outlet', async () => {
  for (const cara of ['QR', 'CASH']) {
    const t = await dengan(panggil('buat_pesanan', { cara_bayar: cara }));
    assert.ok((await t.kirim(CUST, cara.toLowerCase())).includes(MAPS), cara);
  }
});

test('link maps asli lolos utuh, link karangan ditahan', async () => {
  const t = await siapkan([
    ucap(`Ini lokasinya Kak: ${MAPS}`),
    ucap('Cek di https://maps.google.com/?q=-1.000,2.000'), ucap('Alamatnya di Jl. Contoh Satu ya'),
  ]);
  assert.equal(await t.kirim(CUST, 'lokasinya mana'), `Ini lokasinya Kak: ${MAPS}`);
  assert.equal(await t.kirim(CUST, 'link lain'), 'Alamatnya di Jl. Contoh Satu ya');
});

test('sedang mengetik menyala sampai balasan siap; kasir dan stiker tidak', async () => {
  const jejak = [];
  const t = await siapkan([ucap('Halo')], { jedaMs: 20, mengetik: (jid, aktif) => jejak.push([jid, aktif]) });
  await t.app.terima({ id: 's1', jid: CUST, teks: '', media: 'stiker' });
  const satu = t.app.terima({ id: 'k1', jid: CUST, teks: 'halo' });
  const dua = t.app.terima({ id: 'k2', jid: CUST, teks: 'kak' });
  await Promise.all([satu, dua]);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(jejak, [[CUST, true], [CUST, false]]);
});

test('mode agent: stiker sapaan, ringkasan, dan QR dikirim tepat sebelum pesannya', async () => {
  const t = await siapkan([...sampaiRingkasan, panggil('buat_pesanan', { cara_bayar: 'QR' })]);
  t.config.dirStiker = path.join(__dirname, '..', 'data', 'stiker');
  t.config.dirQr = path.join(__dirname, '..', 'data', 'qr');
  await t.kirim(CUST, 'mau paket a dua');
  await t.kirim(CUST, 'udah itu aja, atas nama Budi');
  await t.kirim(CUST, 'qr aja');
  const baris = t.db.prepare('SELECT teks, gambar FROM outbox WHERE tujuan = ? ORDER BY id').all(CUST);
  const stiker = (i) => baris[i]?.gambar?.endsWith('.webp') && path.basename(baris[i].gambar, '.webp');
  assert.equal(stiker(0), 'sapa');
  assert.equal(stiker(baris.findIndex((r) => /Ringkasan pesanan/.test(r.teks)) - 1), 'ringkasan');
  assert.equal(stiker(baris.findIndex((r) => r.gambar?.endsWith('CTH1.png')) - 1), 'qr');
  // Stiker tidak ikut jadi konteks obrolan AI
  assert.equal(t.db.prepare("SELECT COUNT(*) AS n FROM riwayat WHERE isi = ''").get().n, 0);
});
