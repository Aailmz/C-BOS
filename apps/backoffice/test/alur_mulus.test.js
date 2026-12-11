const test = require('node:test');
const assert = require('node:assert/strict');
const { buat, CUST, KASIR1, KASIR3 } = require('./bantu');

const buka = async (opsi) => {
  const t = buat(opsi);
  await t.siap;
  return t;
};

test('sapaan langsung disertai paket dan ala carte, tanpa menanyakan nama atau outlet dulu', async () => {
  const t = await buka();
  const sapaan = await t.kirim(CUST, 'halo');
  assert.match(sapaan, /Selamat datang[\s\S]*1\. Paket\n2\. Ala Carte/);
  assert.doesNotMatch(sapaan, /nama|Mau ambil di mana/i);
  assert.match(await t.kirim(CUST, '1'), /\*Paket\*/);
  assert.match(await t.kirim(CUST, '1'), /tambah saus/);
  assert.match(await t.kirim(CUST, 'ga usah'), /Minumnya/);
  assert.match(await t.kirim(CUST, 'ga'), /Mau ambil di mana/);
  assert.match(await t.kirim(CUST, '1'), /Atas nama siapa/);
  assert.match(await t.kirim(CUST, 'Budi'), /Ringkasan[\s\S]*secepatnya, sekitar 12:20[\s\S]*1\. QR[\s\S]*2\. Cash/);
});

test('hanya satu outlet buka: outlet tidak ditanya', async () => {
  const t = await buka({ buka: [KASIR1] });
  assert.match(await t.kirim(CUST, 'halo'), /Ambil di Outlet Contoh 1/);
  await t.banyak(CUST, '1', '1', '0');
  assert.match(await t.kirim(CUST, '0'), /Atas nama siapa/);
});

test('di ringkasan bisa langsung ketik jam, tambah saus, lalu kembali ke ringkasan', async () => {
  const t = await buka({ buka: [KASIR1] });
  await t.banyak(CUST, 'halo', '1', '1', '0', '0', 'Budi');
  assert.match(await t.kirim(CUST, '17.30'), /Jam ambil: \*17:30\*/);
  assert.match(await t.kirim(CUST, 'saus'), /tambah saus/);
  assert.match(await t.kirim(CUST, '1'), /Ringkasan[\s\S]*Jam ambil: \*17:30\*/);
  assert.equal(t.pesananTerakhir(), undefined);
});

test('kata perintah tidak tersimpan sebagai nama', async () => {
  const t = await buka({ buka: [KASIR1] });
  await t.banyak(CUST, 'halo', '1', '1', '0', '0');
  for (const kata of ['tambah', 'cash', 'lanjut']) assert.match(await t.kirim(CUST, kata), /nama panggilannya/);
});

test('menu yang ternyata habis di outlet pilihan dikeluarkan dengan pemberitahuan', async () => {
  const t = await buka();
  await t.kirim(KASIR3, 'habis P1');
  await t.banyak(CUST, 'halo', '1', '1', '0', '0');
  const balasan = await t.kirim(CUST, '3');
  assert.match(balasan, /sedang habis/);
  assert.equal(t.pesananTerakhir(), undefined);
});

test('sisa sesi alur lama yang menunggu nama tidak menahan customer', async () => {
  const t = await buka();
  await t.kirim(CUST, 'halo');
  t.db.prepare('UPDATE sesi SET data = ? WHERE jid = ?').run(JSON.stringify({ langkah: 'NAMA', keranjang: [] }), CUST);
  assert.match(await t.kirim(CUST, 'halo'), /Selamat datang[\s\S]*1\. Paket/);
});
