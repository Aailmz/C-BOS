const test = require('node:test');
const assert = require('node:assert/strict');
const parse = require('../src/parse');
const outletPicker = require('../src/pilih_outlet');
const { validasi, buatAI } = require('../src/ai');
const { muatConfig } = require('../src/config');
const { bukaDb } = require('../src/db');
const { buatPengirim } = require('../src/kirim');
const { normalkan } = require('../src/wa');
const { buat, CUST } = require('./bantu');

test('pilihan angka: ketat terhadap yang ambigu', () => {
  assert.deepEqual(parse.pilihanBanyak('2', 3, 20), [{ indeks: 1, qty: 1 }]);
  assert.deepEqual(parse.pilihanBanyak('1x2, 3', 3, 20), [{ indeks: 0, qty: 2 }, { indeks: 2, qty: 1 }]);
  for (const salah of ['1 2', '4', '0', '1x0', '1x21', 'dua', '', '1x15, 1x15']) {
    assert.equal(parse.pilihanBanyak(salah, 3, 20), null, salah);
  }
});

test('jam dan nama', () => {
  assert.equal(parse.jam('17.30'), 1050);
  assert.equal(parse.jam('jam 17'), 1020);
  assert.equal(parse.jam('5'), null);
  assert.equal(parse.jam('25.00'), null);
  assert.equal(parse.nama('nama saya budi santoso'), 'Budi Santoso');
  assert.equal(parse.nama('halo'), null);
  assert.equal(parse.nama('12345'), null);
});

test('ratusan outlet dikerucutkan: daftar selalu pendek', () => {
  const banyak = [];
  for (let i = 0; i < 200; i++) {
    banyak.push({ kode: `X${i}`, nama: `Outlet ${i}`, kota: `Kota ${i % 6}`, area: `Area ${i % 30}`, alamat: `Jalan ${i}` });
  }
  const awal = outletPicker.susunOpsi(banyak);
  assert.equal(awal.length, 6);
  const sekota = banyak.filter((o) => awal[0].kode.includes(o.kode));
  assert.ok(outletPicker.susunOpsi(sekota).length <= 10);
  assert.equal(outletPicker.cariTeks(banyak, 'daerah jalan 199').length, 1);
});

test('jawaban AI yang janggal ditolak seluruhnya', () => {
  const katalog = [{ id: 'P1' }, { id: 'M1' }];
  assert.deepEqual(validasi('{"item":[{"id":"P1","qty":2}]}', katalog, 20), [{ id: 'P1', qty: 2 }]);
  for (const salah of [
    'bukan json', '{"item":[]}', '{"item":[{"id":"ZZ","qty":1}]}', '{"item":[{"id":"P1","qty":-1}]}',
    '{"item":[{"id":"P1","qty":1.5}]}', '{"item":[{"id":"P1","qty":999}]}',
    '{"item":[{"id":"P1","qty":1},{"id":"ZZ","qty":1}]}',
  ]) assert.deepEqual(validasi(salah, katalog, 20), [], salah);
});

test('AI mati atau galat tidak menghentikan bot', async () => {
  const config = muatConfig({ AI_API_KEY: 'k', AI_BASE_URL: 'http://x', AI_MODEL: 'm' });
  const ai = buatAI(config, { fetchFn: async () => { throw new Error('putus'); } });
  assert.deepEqual(await ai({ teks: 'paket', katalog: [] }), []);
  assert.equal(buatAI(muatConfig({})), null);
});

test('usulan AI tidak masuk keranjang sebelum disetujui customer', async () => {
  const diterima = [];
  const t = buat({ ai: async (x) => { diterima.push(x); return [{ id: 'P2', qty: 2 }]; } });
  await t.siap;
  await t.banyak(CUST, 'halo', 'Budi', '1', '1');
  assert.match(await t.kirim(CUST, 'yang nasi mandhi dua ya'), /Maksud Kakak/);
  assert.deepEqual(Object.keys(diterima[0]).sort(), ['katalog', 'teks'], 'identitas customer tidak dikirim ke AI');

  assert.match(await t.kirim(CUST, '2'), /\*Paket\*/);
  await t.kirim(CUST, 'yang nasi mandhi dua ya');
  await t.kirim(CUST, 'ya');
  await t.banyak(CUST, '2', '0', '0', '1', '1', '1');
  assert.equal(t.pesananTerakhir().total, 76000);
});

test('usulan AI di luar daftar langkah itu diabaikan', async () => {
  const t = buat({ ai: async () => [{ id: 'M1', qty: 1 }] });
  await t.siap;
  await t.banyak(CUST, 'halo', 'Budi', '1', '1');
  assert.match(await t.kirim(CUST, 'apa aja deh'), /belum paham/);
});

test('konfigurasi salah ditolak saat start', () => {
  assert.throws(() => muatConfig({ KASIR: 'ZZZ:0812' }), /tidak ada di outlet/);
  assert.throws(() => muatConfig({ KASIR: 'CTH1:0812,CTH2:0812' }), /dua outlet/);
  assert.throws(() => muatConfig({ KASIR: 'CTH1:0812', PUSAT: '0812' }), /sekaligus/);
  assert.throws(() => muatConfig({ JAM_BUKA: '23:00' }), /Urutan jam/);
});

test('pengirim menjaga urutan per penerima dan tidak membuang pesan saat gangguan sesaat', async () => {
  const db = bukaDb(':memory:');
  let waktu = new Date();
  const tambah = db.prepare('INSERT INTO outbox (tujuan, teks, dibuat_at) VALUES (?, ?, ?)');
  for (const [tujuan, teks] of [['a', '1'], ['a', '2'], ['b', '3']]) tambah.run(tujuan, teks, waktu.toISOString());

  let gangguan = true;
  const terkirim = [];
  const kosongkan = buatPengirim({
    db,
    jedaMs: 0,
    sekarang: () => waktu,
    kirimSatu: async ({ tujuan, teks }) => {
      if (gangguan && tujuan === 'a') throw new Error('putus');
      terkirim.push(teks);
    },
  });
  for (let i = 0; i < 20; i++) await kosongkan();
  assert.deepEqual(terkirim, ['3']);
  assert.equal(db.prepare('SELECT MAX(percobaan) AS n FROM outbox').get().n, 1);

  gangguan = false;
  waktu = new Date(waktu.getTime() + 60000);
  await kosongkan();
  assert.deepEqual(terkirim, ['3', '1', '2']);
});

test('pesan WhatsApp: grup, pesan sendiri, dan pesan basi diabaikan; LID dipetakan ke nomor', () => {
  const dasar = (key, extra = {}) => ({ key: { id: 'A', remoteJid: '628@s.whatsapp.net', ...key }, message: { conversation: 'halo' }, ...extra });
  assert.equal(normalkan(dasar({})).teks, 'halo');
  assert.equal(normalkan(dasar({ remoteJid: '1@g.us' })), null);
  assert.equal(normalkan(dasar({ remoteJid: 'status@broadcast' })), null);
  assert.equal(normalkan(dasar({ fromMe: true })), null);
  assert.equal(normalkan(dasar({}, { messageTimestamp: 1000 }), 100000), null);
  assert.equal(normalkan(dasar({ remoteJid: '99@lid', remoteJidAlt: '628@s.whatsapp.net' })).jid, '628@s.whatsapp.net');
});
