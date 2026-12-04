const test = require('node:test');
const assert = require('node:assert/strict');
const { validasiKasir } = require('../src/ai');
const { buat, CUST, CUST2, KASIR1, KASIR3 } = require('./bantu');

const KOSONG = { aksi: '', nomor: null, nama: null, menu: null, alasan: null, pesan: null, tujuan: null };

// AI tiruan: mengembalikan tafsiran yang diatur per kalimat, dan mencatat apa yang dikirim kepadanya
function aiTiruan(kamus) {
  const diterima = [];
  const ai = async (x) => {
    diterima.push(x);
    if (x.jenis !== 'kasir') return [];
    return kamus[x.teks] ? { ...KOSONG, ...kamus[x.teks] } : null;
  };
  return { ai, diterima };
}

async function dengan(kamus, ...pesanan) {
  const tiruan = aiTiruan(kamus);
  const t = buat({ ai: tiruan.ai });
  for (const [jid, nama] of pesanan) await t.pesan(jid, nama);
  return { ...t, diterima: tiruan.diterima };
}

const status = (t) => t.db.prepare('SELECT status FROM pesanan ORDER BY id').all().map((p) => p.status);

test('kalimat bebas baru berlaku setelah kasir menjawab ya', async () => {
  const t = await dengan({ 'si budi udah transfer nih': { aksi: 'lunas', nama: 'budi' } }, [CUST, 'Budi']);
  assert.match(await t.kirim(KASIR1, 'si budi udah transfer nih'), /LUNAS\* #001, Budi, Rp30\.000/);
  assert.deepEqual(status(t), ['MENUNGGU_BAYAR']);
  await t.kirim(KASIR1, 'ya');
  assert.deepEqual(status(t), ['DIPROSES']);
  assert.match(t.balasan(CUST), /Pembayaran .* diterima/);
  assert.match(await t.kirim(KASIR1, 'ya'), /Tidak ada yang menunggu/);
});

test('nama customer dari database tidak dikirim ke AI', async () => {
  const t = await dengan({}, [CUST, 'Zulkarnain']);
  await t.kirim(KASIR1, 'gimana nih orderan');
  assert.doesNotMatch(JSON.stringify(t.diterima), /Zulkarnain|628111/);
});

test('jawaban tidak, jawaban basi, dan pesan lain membatalkan pertanyaan', async () => {
  const t = await dengan({ 'budi udah bayar': { aksi: 'lunas', nama: 'budi' } }, [CUST, 'Budi']);
  await t.kirim(KASIR1, 'budi udah bayar');
  await t.kirim(KASIR1, 'ga jadi');
  await t.kirim(KASIR1, 'ya');

  await t.kirim(KASIR1, 'budi udah bayar');
  t.maju(4);
  await t.kirim(KASIR1, 'ya');

  await t.kirim(KASIR1, 'budi udah bayar');
  await t.kirim(KASIR1, 'stok');
  await t.kirim(KASIR1, 'ya');
  assert.deepEqual(status(t), ['MENUNGGU_BAYAR']);
});

test('dua nama sama: bot bertanya, tidak menebak', async () => {
  const t = await dengan({ 'budi udah bayar': { aksi: 'lunas', nama: 'budi' } }, [CUST, 'Budi'], [CUST2, 'Budi Santoso']);
  assert.match(await t.kirim(KASIR1, 'budi udah bayar'), /Yang mana/);
  assert.match(await t.kirim(KASIR1, '2'), /#002, Budi Santoso/);
  await t.kirim(KASIR1, 'iya');
  assert.deepEqual(status(t), ['MENUNGGU_BAYAR', 'DIPROSES']);
});

test('nomor dan nama karangan AI diabaikan', async () => {
  const t = await dengan({
    'udah masuk tuh duitnya': { aksi: 'lunas', nomor: 2, nama: 'sari' },
  }, [CUST, 'Budi'], [CUST2, 'Sari']);
  const balasan = await t.kirim(KASIR1, 'udah masuk tuh duitnya');
  assert.match(balasan, /Yang mana/);
  assert.deepEqual(status(t), ['MENUNGGU_BAYAR', 'MENUNGGU_BAYAR']);
});

test('satu pesanan saja pun tidak ditebak kalau tafsiran AI meragukan', async () => {
  const t = await dengan({
    'si andi udah bayar': { aksi: 'lunas', nama: 'andy' },
    'budi nomor 1 udah bayar': { aksi: 'lunas', nomor: 1, nama: 'budi' },
  }, [CUST, 'Sari']);
  assert.match(await t.kirim(KASIR1, 'si andi udah bayar'), /Yang mana/);
  assert.match(await t.kirim(KASIR1, 'budi nomor 1 udah bayar'), /atas nama Sari, bukan budi/);
  await t.kirim(KASIR1, 'ya');
  assert.deepEqual(status(t), ['MENUNGGU_BAYAR']);
});

test('sapaan di depan nama tidak mengganggu pencarian', async () => {
  const t = await dengan({ 'pak budi udah bayar': { aksi: 'lunas', nama: 'pak budi' } }, [CUST, 'Budi']);
  assert.match(await t.kirim(KASIR1, 'pak budi udah bayar'), /LUNAS\* #001/);
});

test('perintah singkat tetap jalan tanpa memanggil AI', async () => {
  const t = await dengan({}, [CUST, 'Budi']);
  await t.kirim(KASIR1, 'lunas 1');
  await t.kirim(KASIR1, 'siap 1');
  assert.deepEqual(status(t), ['SIAP']);
  assert.equal(t.diterima.length, 0);
});

test('pertanyaan dengan tanda tanya tidak mengubah apa pun, dengan atau tanpa AI', async () => {
  const tanpa = buat();
  await tanpa.pesan();
  for (const teks of ['lunas 1?', 'habis P1?', 'tutup?']) await tanpa.kirim(KASIR1, teks);
  assert.deepEqual(status(tanpa), ['MENUNGGU_BAYAR']);
  assert.equal(tanpa.app.toko.idHabis('CTH1').size, 0);
  assert.ok(tanpa.app.toko.outletSudahBuka('CTH1'));

  const t = await dengan({ 'lunas 1?': { aksi: 'lihat', nomor: 1 } }, [CUST, 'Budi']);
  assert.match(await t.kirim(KASIR1, 'lunas 1?'), /Status: menunggu pembayaran/);
});

test('batal tanpa alasan: alasan ditanyakan lalu dikonfirmasi', async () => {
  const t = await dengan({ 'cancel punya budi ya': { aksi: 'batal', nama: 'budi' } }, [CUST, 'Budi']);
  assert.match(await t.kirim(KASIR1, 'cancel punya budi ya'), /Alasannya apa/);
  assert.match(await t.kirim(KASIR1, 'kompor rusak'), /Alasan: kompor rusak/);
  await t.kirim(KASIR1, 'ya');
  assert.deepEqual(status(t), ['BATAL']);
  assert.match(t.balasan(CUST), /kompor rusak/);
});

test('stok bahan lewat kalimat bebas, tetap dikonfirmasi', async () => {
  const t = await dengan({ 'teh nya udh abis nih': { aksi: 'habis', menu: 'M1' } });
  await t.siap;
  assert.match(await t.kirim(KASIR1, 'teh nya udh abis nih'), /HABIS/);
  assert.equal(t.app.toko.idHabis('CTH1').size, 0);
  await t.kirim(KASIR1, 'ya');
  assert.ok(t.app.toko.idHabis('CTH1').has('M1'));
});

test('daftar pesanan langsung tampil; kalimat tak dipahami tidak berbuat apa-apa', async () => {
  const t = await dengan({ 'ada orderan ga hari ini': { aksi: 'pesanan' } }, [CUST, 'Budi']);
  assert.match(await t.kirim(KASIR1, 'ada orderan ga hari ini'), /#001/);
  assert.match(await t.kirim(KASIR1, 'nanti aja deh dilunasin'), /belum paham/);
  assert.deepEqual(status(t), ['MENUNGGU_BAYAR']);
});

test('kasir outlet lain tidak bisa menyentuh pesanan lewat kalimat bebas', async () => {
  const t = await dengan({ 'budi udah bayar': { aksi: 'lunas', nama: 'budi' } }, [CUST, 'Budi']);
  assert.match(await t.kirim(KASIR3, 'budi udah bayar'), /Tidak ketemu/);
});

test('keluaran AI untuk kasir divalidasi', () => {
  const konteks = { menu: [{ id: 'M1' }], bahan: ['ayam'], outlet: [{ kode: 'CTH3' }] };
  assert.equal(validasiKasir('bukan json', konteks), null);
  assert.equal(validasiKasir('{"aksi":"hapus_semua"}', konteks), null);
  assert.equal(validasiKasir('{"aksi":""}', konteks), null);
  const hasil = validasiKasir('```json\n{"aksi":"habis","menu":"ZZ9","nomor":-1,"outlet":"XX"}\n```', konteks);
  assert.deepEqual([hasil.menu, hasil.nomor, hasil.tujuan], [null, null, null]);
  assert.equal(validasiKasir('{"aksi":"habis","menu":"*ayam"}', konteks).menu, '*ayam');
});
