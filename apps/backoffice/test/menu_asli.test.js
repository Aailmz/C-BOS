// Memastikan data/menu.json yang dipakai sungguhan bisa dimuat dan alurnya (grup + rasa) benar.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { muatConfig } = require('../src/config');
const { buat, CUST, KASIR1 } = require('./bantu');

// Hanya satu outlet buka: langsung terpilih, jadi stoknya berlaku sejak menu pertama
const satuOutlet = () => buat({ dirData, buka: [KASIR1] });

const dirData = path.join(__dirname, '..', 'data');
const harga = Object.fromEntries(muatConfig({}, dirData).menu.item.map((m) => [m.id, m.harga]));

async function sampaiPaket(t) {
  await t.siap;
  await t.kirim(CUST, 'halo');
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
  await t.banyak(CUST, '1', '0', '1', 'Budi', '1');
  assert.equal(t.pesananTerakhir().total, (2 * 27500 + 6000) * 1.1);  // ditambah pajak 10%
  assert.match(t.balasan(KASIR1), /2x Paket Mantap 1 \(Western\)\n- 1x Sambal Korek 35 ml/);
});

test('dua rasa berbeda jadi baris terpisah, dan pesan seperti terakhir membawa rasanya', async () => {
  const t = buat({ dirData });
  await sampaiPaket(t);
  await t.banyak(CUST, '1', '1', '1', 'tambah', '1', '1', '1', '2', '0', '0', '1', 'Budi');
  assert.match(await t.kirim(CUST, '1'), /Pesanan \*#001\*/);
  const items = t.db.prepare('SELECT nama FROM pesanan_item ORDER BY id').all().map((i) => i.nama);
  assert.deepEqual(items, ['Paket Mantap 1 (Original)', 'Paket Mantap 1 (Western)']);

  await t.kirim(KASIR1, 'lunas 1');
  await t.kirim(KASIR1, 'diambil 1');
  assert.match(await t.kirim(CUST, 'halo'), /Seperti terakhir: 1x Paket Mantap 1 \(Original\), 1x Paket Mantap 1 \(Western\)/);
});

test('beberapa item sekaligus: rasa ditanya satu per satu, nasi tidak ditanya', async () => {
  const t = buat({ dirData });
  await t.siap;
  await t.banyak(CUST, 'halo', '2');
  await t.kirim(CUST, '1');
  assert.match(await t.kirim(CUST, '1, 3'), /1\/4 Ekor Ayam/);
  await t.kirim(CUST, '1');
  assert.match(await t.kirim(CUST, '2'), /1 Ekor Ayam \(Western\)[\s\S]*tambah saus/);
});

test('kembali dari daftar paket menuju pilihan kelompok', async () => {
  const t = buat({ dirData });
  await sampaiPaket(t);
  await t.kirim(CUST, '2');
  assert.match(await t.kirim(CUST, 'kembali'), /Pilih yang mana/);
});

test('paket Plus: rasa lalu minuman; opsi minuman yang habis tidak ditawarkan', async () => {
  const t = satuOutlet();
  await sampaiPaket(t);
  await t.kirim(CUST, '1');
  await t.kirim(CUST, '2');
  assert.match(await t.kirim(CUST, '1'), /1\. Le Minerale\n2\. Teh Pucuk\n\nMinuman untuk .*\?$/);
  assert.match(await t.kirim(CUST, '2'), /Paket Mantap 1 Plus \(Original, Teh Pucuk\)/);

  await t.kirim(KASIR1, 'habis M2');
  await t.banyak(CUST, 'tambah', '1');
  await t.banyak(CUST, '1', '2');
  const balasan = await t.kirim(CUST, '2');
  assert.match(balasan, /1\. Le Minerale/);
  assert.doesNotMatch(balasan, /Teh Pucuk/);
});

test('habis ayam menutup semua menu berayam; ada ayam membukanya tanpa menghapus tanda lain', async () => {
  const t = satuOutlet();
  await t.siap;
  await t.kirim(KASIR1, 'habis A2');
  assert.match(await t.kirim(KASIR1, 'habis ayam'), /ditutup \(\d+ menu\)/);
  const habis = t.app.toko.idHabis('CTH1');
  assert.ok(['MT1', 'TR1', 'CB1', 'MK6', 'RB1', 'HP1', 'A1', 'A3'].every((id) => habis.has(id)));
  assert.ok(!habis.has('N1') && !habis.has('S1'));
  assert.equal(t.app.toko.idHabis('CTH3').size, 0, 'outlet lain tidak terpengaruh');

  assert.match(await t.kirim(CUST, 'halo'), /Ala Carte/);
  assert.doesNotMatch(t.balasan(CUST), /Paket/);

  await t.kirim(KASIR1, 'ada ayam');
  assert.deepEqual([...t.app.toko.idHabis('CTH1')], ['A2']);
});

test('habis ayam: yang belum bayar dibatalkan, yang sudah bayar diserahkan ke kasir', async () => {
  const t = buat({ dirData });
  await sampaiPaket(t);
  await t.banyak(CUST, '1', '1', '1', '0', '0', '1', 'Budi', '1');
  const balasan = await t.kirim(KASIR1, 'habis ayam');
  assert.match(balasan, /otomatis dibatalkan: #001/);
  assert.equal(t.pesananTerakhir().status, 'BATAL');
});

async function pesanHampers(t) {
  await sampaiPaket(t);
  await t.kirim(CUST, '5');
  assert.match(t.balasan(CUST), /Hampers - Rp180\.000 _\(pesan H-3\)_/);
  await t.banyak(CUST, '3', '0', '0', '1');
  return t.kirim(CUST, 'Budi');
}

test('hampers wajib pilih tanggal minimal H+3, dan tidak ada pilihan secepatnya', async () => {
  const t = buat({ dirData });
  assert.match(await pesanHampers(t), /1\. Rabu, 9 Des/); // hari uji: Minggu 6 Des 2026
  await t.kirim(CUST, '1');
  assert.doesNotMatch(t.balasan(CUST), /Secepatnya/);
  assert.match(await t.kirim(CUST, '1'), /belum bisa/);
  assert.match(await t.kirim(CUST, '10.00'), /Tanggal ambil: \*Rabu, 9 Des\*\nJam ambil: \*10:00\*/);
  await t.kirim(CUST, '1');
  const p = t.pesananTerakhir();
  assert.deepEqual([p.tanggal, p.tanggal_ambil, p.nomor], ['2026-12-06', '2026-12-09', 901]);
});

test('pesanan terjadwal bertahan sampai harinya dan tidak tertukar dengan nomor harian', async () => {
  const t = buat({ dirData });
  await pesanHampers(t);
  await t.banyak(CUST, '1', '15.00', '1');
  await t.kirim(KASIR1, 'lunas 901');
  assert.match(t.balasan(CUST), /Rabu, 9 Des jam \*15:00\*/);
  assert.match(await t.kirim(KASIR1, 'pesanan'), /Tidak ada/);
  assert.match(await t.kirim(KASIR1, 'terjadwal'), /#901 \| Rabu, 9 Des 15:00/);
  assert.match(await t.kirim(KASIR1, 'siap 901'), /belum bisa/);

  t.maju(3 * 24 * 60);
  t.tugas();
  assert.equal(t.balasan(require('./bantu').PUSAT), '', 'belum dianggap tunggakan');
  assert.match(await t.kirim(KASIR1, 'buka'), /terjadwal untuk HARI INI[\s\S]*#901/);
  await t.kirim(KASIR1, 'siap 901');
  assert.match(t.balasan(CUST), /siap diambil/);
  await t.kirim(KASIR1, 'diambil 901');
  assert.equal(t.pesananTerakhir().status, 'DIAMBIL');
});

test('menghapus hampers dari keranjang mengembalikan pesanan ke hari ini', async () => {
  const t = buat({ dirData });
  await pesanHampers(t);
  await t.banyak(CUST, '1', '15.00', 'tambah', '2', '2', '1');
  assert.match(t.balasan(CUST), /Tanggal ambil/);
  await t.banyak(CUST, 'hapus', '1');
  assert.match(t.balasan(CUST), /Ringkasan/);
  assert.doesNotMatch(t.balasan(CUST), /Tanggal ambil/);
});

test('setiap daftar dan foto menu yang dirujuk memang ada filenya', () => {
  const fs = require('fs');
  const { menu, dirGambar } = muatConfig({}, dirData);
  const rujukan = [...Object.values(menu.gambarDaftar), ...menu.item.map((m) => m.gambar).filter(Boolean)];
  assert.deepEqual(rujukan.filter((f) => !fs.existsSync(path.join(dirGambar, f))), []);
});
