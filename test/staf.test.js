// Layar dapur dan kasir: masuk pakai PIN, penjualan langsung, dan tombol yang menjalankan perintah kasir.
const test = require('node:test');
const assert = require('node:assert/strict');
const { buatWeb } = require('../src/web/server');
const { buat, CUST, PUSAT, KASIR1 } = require('./bantu');

const PASSWORD = 'rahasia-sekali-123';
const PIN = '482913';

async function siapkan(t) {
  const w = buat({ env: { WEB_PASSWORD: PASSWORD } });
  await w.siap;
  const server = buatWeb({ toko: w.app.toko, pusat: w.app.pusat, dataOutlet: w.app.dataOutlet, config: w.config, llmKonsul: null });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); server.closeAllConnections(); });
  const dasar = `http://127.0.0.1:${server.address().port}`;

  // Satu "perangkat" menyimpan cookie-nya sendiri
  function perangkat() {
    let cookie = '';
    const minta = async (url, opsi = {}) => {
      const res = await fetch(dasar + url, { redirect: 'manual', ...opsi, headers: { cookie } });
      const baru = res.headers.get('set-cookie');
      if (baru) [cookie] = baru.split(';');
      return res;
    };
    const post = (url, isi) => minta(url, { method: 'POST', body: new URLSearchParams(isi) });
    const buka = async (url) => (await minta(url)).text();
    const csrfDari = (html) => /name="csrf" value="([a-f0-9]+)"/.exec(html)[1];
    return { minta, post, buka, csrfDari };
  }

  const owner = perangkat();
  await owner.post('/login', { password: PASSWORD });
  const csrfOwner = owner.csrfDari(await owner.buka('/kelola/edit?kode=CTH1'));
  await owner.post('/kelola/pin', { csrf: csrfOwner, kode: 'CTH1', pin: PIN });

  async function kru() {
    const d = perangkat();
    assert.equal((await d.post('/s/CTH1/masuk', { pin: PIN })).status, 303);
    const csrf = d.csrfDari(await d.buka('/s/CTH1/dapur'));
    const kirim = (jalur, isi = {}) => d.post(`/s/CTH1/${jalur}`, { csrf, ...isi });
    const kunci = async () => /name="kunci" value="([a-f0-9]+)"/.exec(await d.buka('/s/CTH1/jual'))[1];
    const jual = async (metode, isi = [{ id: w.config.menu.item[0].id, qty: 2, pilihan: [] }], tambahan = {}) =>
      kirim('jual', { metode, isi: JSON.stringify(isi), kunci: await kunci(), ...tambahan });
    return { ...d, csrf, kirim, kunci, jual };
  }

  return { ...w, perangkat, owner, csrfOwner, kru };
}

const outbox = (w) => w.db.prepare('SELECT tujuan, teks FROM outbox ORDER BY id').all();

test('tanpa PIN yang benar tidak bisa masuk, dan layar owner tetap terpisah', async (t) => {
  const w = await siapkan(t);
  const d = w.perangkat();
  assert.equal((await d.minta('/s/CTH1/dapur')).status, 303);
  assert.equal((await d.minta('/s/CTH3/dapur')).status, 403, 'outlet tanpa PIN belum bisa dipakai');
  assert.equal((await d.post('/s/CTH1/masuk', { pin: '000000' })).status, 401);
  const kru = await w.kru();
  assert.equal((await kru.minta('/s/CTH1/dapur')).status, 200);
  assert.equal((await kru.minta('/')).status, 303, 'PIN outlet tidak membuka dashboard owner');
  assert.equal((await kru.post('/s/CTH1/stok', { tanda: 'x', habis: '1' })).status, 403, 'tanpa csrf ditolak');

  for (let i = 0; i < 5; i++) await d.post('/s/CTH1/masuk', { pin: '111111' });
  assert.equal((await d.post('/s/CTH1/masuk', { pin: PIN })).status, 429);
});

test('mengganti PIN mengeluarkan perangkat yang sedang masuk', async (t) => {
  const w = await siapkan(t);
  const kru = await w.kru();
  await w.owner.post('/kelola/pin', { csrf: w.csrfOwner, kode: 'CTH1', pin: '135790' });
  assert.equal((await kru.minta('/s/CTH1/dapur')).status, 303);
  assert.equal((await w.owner.post('/kelola/pin', { csrf: w.csrfOwner, kode: 'CTH1', pin: '12' })).status, 400);
});

test('penjualan tunai masuk antrean dapur dan omzet, tanpa pesan WhatsApp ke pembeli', async (t) => {
  const w = await siapkan(t);
  const kru = await w.kru();
  const sebelum = outbox(w).length;
  assert.equal((await kru.jual('TUNAI')).status, 303);

  const p = w.pesananTerakhir();
  assert.deepEqual([p.kanal, p.status, p.metode, p.nama], ['KASIR', 'DIPROSES', 'TUNAI', 'Datang langsung']);
  assert.ok(p.lunas_at);
  const harga = w.config.menu.item[0].harga * 2;
  assert.equal(p.total, harga + Math.round((harga * w.config.menu.pajakPersen) / 100));
  assert.match(await kru.buka('/s/CTH1/dapur'), new RegExp(`#00${p.nomor}`));

  await kru.kirim('aksi', { aksi: 'siap', nomor: p.nomor, kembali: 'dapur' });
  await kru.kirim('aksi', { aksi: 'diambil', nomor: p.nomor });
  assert.equal(w.pesananTerakhir().status, 'DIAMBIL');
  assert.equal(outbox(w).length, sebelum, 'tidak ada yang dikirim ke WhatsApp');
  assert.match(await w.owner.buka('/transaksi'), /Datang langsung/);
});

test('QRIS di kasir baru lunas sesudah dikonfirmasi, dan formulir yang sama tidak tercatat dua kali', async (t) => {
  const w = await siapkan(t);
  const kru = await w.kru();
  const kunci = await kru.kunci();
  const isi = JSON.stringify([{ id: w.config.menu.item[0].id, qty: 1, pilihan: [] }]);
  const res = await kru.kirim('jual', { metode: 'QR', isi, kunci, nama: 'Sari' });
  const p = w.pesananTerakhir();
  assert.equal(res.headers.get('location'), `/s/CTH1/qr?id=${p.id}`);
  assert.equal(p.status, 'MENUNGGU_BAYAR');
  await kru.kirim('jual', { metode: 'QR', isi, kunci });
  assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM pesanan').get().n, 1);

  await kru.kirim('aksi', { aksi: 'lunas', nomor: p.nomor });
  assert.equal(w.pesananTerakhir().status, 'DIPROSES');
});

test('menu habis tidak bisa dijual, dari layar stok langsung berlaku', async (t) => {
  const w = await siapkan(t);
  const kru = await w.kru();
  const { id } = w.config.menu.item[0];
  await kru.kirim('stok', { tanda: id, habis: '1' });
  assert.ok(w.app.toko.idHabis('CTH1').has(id));
  await kru.jual('TUNAI');
  assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM pesanan').get().n, 0);
  assert.match(await kru.buka('/s/CTH1/jual'), /sedang ditandai habis|habis<\/small>/);
  await kru.kirim('stok', { tanda: id, habis: '0' });
  assert.equal(w.app.toko.idHabis('CTH1').size, 0);
});

test('pre-order WhatsApp dikonfirmasi dari layar kasir, customer dikabari seperti biasa', async (t) => {
  const w = await siapkan(t);
  const p = await w.pesan();
  const kru = await w.kru();
  assert.match(await kru.buka('/s/CTH1/pesanan'), /Sudah dibayar/);
  await kru.kirim('aksi', { aksi: 'lunas', nomor: p.nomor });
  await kru.kirim('aksi', { aksi: 'siap', nomor: p.nomor, kembali: 'dapur' });
  const keCustomer = outbox(w).filter((x) => x.tujuan === CUST).map((x) => x.teks).join('\n');
  assert.match(keCustomer, /Pembayaran pesanan[\s\S]*sudah siap diambil/);
  assert.ok(!outbox(w).some((x) => x.tujuan.startsWith('web:')), 'balasan untuk layar tidak masuk antrean kirim');

  // Pre-order tidak bisa dibatalkan dari layar
  await kru.kirim('aksi', { aksi: 'batal', nomor: p.nomor });
  assert.equal(w.pesananTerakhir().status, 'SIAP');
});

test('membatalkan penjualan kasir tercatat untuk pusat, tanpa refund menggantung', async (t) => {
  const w = await siapkan(t);
  const kru = await w.kru();
  await kru.jual('TUNAI');
  const p = w.pesananTerakhir();
  await kru.kirim('aksi', { aksi: 'batal', nomor: p.nomor });
  const akhir = w.pesananTerakhir();
  assert.equal(akhir.status, 'BATAL');
  assert.ok(akhir.refund_at);
  assert.ok(outbox(w).some((x) => x.tujuan === PUSAT && /Perlu dicek refund/.test(x.teks)));
});

test('penjualan kasir tidak memicu pengingat pesanan ke WhatsApp manager', async (t) => {
  const w = await siapkan(t);
  const kru = await w.kru();
  await kru.jual('TUNAI');
  w.maju(120);
  w.tugas();
  assert.equal(w.balasan(KASIR1), '');
});
