// Memastikan data/menu.json yang dipakai sungguhan bisa dimuat dan alurnya (grup + rasa) benar.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { muatConfig } = require('../src/config');
const { buat, CUST, KASIR1 } = require('./bantu');

const dirData = path.join(__dirname, '..', 'data');
const harga = Object.fromEntries(muatConfig({}, dirData).menu.item.map((m) => [m.id, m.harga]));

async function sampaiPaket(t) {
  await t.siap;
  await t.banyak(CUST, 'halo', 'Budi', '1');
  return t.kirim(CUST, '1');
}

test('harga menu sesuai daftar Roscik', () => {
  assert.deepEqual(
    ['MT1', 'MT2', 'MK6', 'TR1', 'CB2', 'HP1', 'A1', 'A3', 'N1', 'S1', 'S11', 'SB1', 'M3'].map((id) => harga[id]),
    [27500, 32000, 152000, 65000, 135000, 180000, 26000, 75000, 7500, 6000, 5000, 8000, 18000],
  );
});

test('paket dipilih lewat kelompok, rasa ditanyakan, dan tercatat di tiket kasir', async () => {
  const t = buat({ dirData });
  assert.match(await sampaiPaket(t), /1\. Paket Mantap \(mulai Rp27\.500\)/);
  assert.match(await t.kirim(CUST, '1'), /Paket Mantap 3 Plus/);
  assert.match(await t.kirim(CUST, '1x2'), /Rasa untuk \*2x Paket Mantap 1\*/);
  assert.match(await t.kirim(CUST, '3'), /pakai angka/);
  await t.kirim(CUST, '2');
  await t.banyak(CUST, '2', '1', '0', '1', '1');
  assert.equal(t.pesananTerakhir().total, 2 * 27500 + 6000);
  assert.match(t.balasan(KASIR1), /2x Paket Mantap 1 \(Western\)\n- 1x Sambal Korek 35 ml/);
});

test('dua rasa berbeda jadi baris terpisah, dan pesan seperti terakhir membawa rasanya', async () => {
  const t = buat({ dirData });
  await sampaiPaket(t);
  await t.banyak(CUST, '1', '1', '1', '1', '1', '1', '1', '2', '2', '0', '0', '1');
  assert.match(await t.kirim(CUST, '1'), /Pesanan \*#001\*/);
  const items = t.db.prepare('SELECT nama FROM pesanan_item ORDER BY id').all().map((i) => i.nama);
  assert.deepEqual(items, ['Paket Mantap 1 (Original)', 'Paket Mantap 1 (Western)']);

  await t.kirim(KASIR1, 'lunas 1');
  await t.kirim(KASIR1, 'diambil 1');
  assert.match(await t.kirim(CUST, 'halo'), /Pesan seperti terakhir: 1x Paket Mantap 1 \(Original\), 1x Paket Mantap 1 \(Western\)/);
});

test('beberapa item sekaligus: rasa ditanya satu per satu, nasi tidak ditanya', async () => {
  const t = buat({ dirData });
  await t.siap;
  await t.banyak(CUST, 'halo', 'Budi', '1', '2');
  await t.kirim(CUST, '1');
  assert.match(await t.kirim(CUST, '1, 3'), /1\/4 Ekor Ayam/);
  await t.kirim(CUST, '1');
  assert.match(await t.kirim(CUST, '2'), /1 Ekor Ayam \(Western\)[\s\S]*Tambah menu lain/);
});

test('kembali dari daftar paket menuju pilihan kelompok', async () => {
  const t = buat({ dirData });
  await sampaiPaket(t);
  await t.kirim(CUST, '2');
  assert.match(await t.kirim(CUST, 'kembali'), /Pilih yang mana/);
});
