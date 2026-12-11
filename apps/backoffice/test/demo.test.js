// Data contoh: naskahnya harus tetap cocok dengan perilaku bot, tidak mengirim pesan apa pun, dan tampil di web.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { buatDataContoh } = require('../src/demo/buat_data');
const { pasang, kosongkan, nomorTerdaftar } = require('../src/demo/pasang');
const { muatConfig } = require('../src/config');
const { bukaDb } = require('../src/db');
const { buatApp } = require('../src/app');
const { buatWeb } = require('../src/web/server');

const DATA = path.join(__dirname, '..', 'data');
const { outlet } = require('../data/demo/outlet.json');
const SEKARANG = new Date('2026-12-06T13:00:00.000Z');
const PASSWORD = 'rahasia-sekali-123';

let hasil;
const data = async () => (hasil ||= await buatDataContoh({ dirData: DATA, outlet, sekarang: SEKARANG, hari: 6, kepadatan: 8 }));

test('seluruh naskah cocok dengan perilaku bot, dan hasilnya mencakup semua status', async () => {
  const { db, sisaNaskah, keluhan } = await data();
  assert.deepEqual(keluhan, []);
  assert.equal(sisaNaskah, 0);
  const status = db.prepare('SELECT DISTINCT status FROM pesanan').all().map((x) => x.status);
  for (const s of ['DIAMBIL', 'BATAL', 'KEDALUWARSA']) assert.ok(status.includes(s), s);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM pesanan WHERE status = 'MENUNGGU_BAYAR'").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM pelanggan WHERE jid NOT LIKE '62800%'").get().n, 0);
  assert.ok(db.prepare('SELECT COUNT(*) AS n FROM rating').get().n > 0);
});

test('dipasang tanpa antrean kirim, nomor manager sungguhan ikut, dan bisa dikosongkan lagi', async () => {
  const { db: sumber } = await data();
  const db = bukaDb(':memory:');
  db.prepare("INSERT INTO outbox (tujuan, teks, dibuat_at) VALUES ('628111@s.whatsapp.net', 'sisa lama', ?)").run(SEKARANG.toISOString());
  pasang(db, sumber, [{ nomor: '6281299990000', outlet: 'GDL' }]);

  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM outbox').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM pesanan').get().n, sumber.prepare('SELECT COUNT(*) AS n FROM pesanan').get().n);
  assert.deepEqual(nomorTerdaftar(db, muatConfig({}, DATA)), [{ nomor: '6281299990000', outlet: 'GDL' }]);

  const config = muatConfig({}, DATA);
  const app = buatApp({ db, config, sekarang: () => SEKARANG, ai: null, llm: null });
  assert.equal(app.peran({ jid: '6281299990000@s.whatsapp.net' }).outlet, 'GDL');
  assert.equal(config.outlet.find((o) => o.kode === 'GDL').manager, 'Rizky Pratama');
  // Tugas berkala sesudah data dipasang tidak menyentuh pesanan lama
  const sebelum = db.prepare('SELECT status, COUNT(*) AS n FROM pesanan GROUP BY status').all();
  app.jalankanTugas();
  assert.deepEqual(db.prepare('SELECT status, COUNT(*) AS n FROM pesanan GROUP BY status').all(), sebelum);
  assert.ok(db.prepare('SELECT COUNT(*) AS n FROM riwayat').get().n > 100, 'chat contoh tidak boleh ikut terhapus');

  kosongkan(db);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM pesanan').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM outlet').get().n, 0);
});

test('semua halaman owner terbuka dengan data contoh', async (t) => {
  const { db: sumber } = await data();
  const db = bukaDb(':memory:');
  pasang(db, sumber);
  const config = muatConfig({ WEB_PASSWORD: PASSWORD }, DATA);
  const app = buatApp({ db, config, sekarang: () => SEKARANG, ai: null, llm: null });
  const server = buatWeb({ toko: app.toko, pusat: app.pusat, dataOutlet: app.dataOutlet, config });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); server.closeAllConnections(); });
  const dasar = `http://127.0.0.1:${server.address().port}`;
  const login = await fetch(`${dasar}/login`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ password: PASSWORD }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const buka = async (url) => {
    const res = await fetch(dasar + url, { headers: { cookie } });
    assert.equal(res.status, 200, url);
    const html = await res.text();
    assert.doesNotMatch(html, /undefined|NaN|\[object/, url);
    return html;
  };

  assert.match(await buka('/'), /Data contoh[\s\S]*Peringkat cabang[\s\S]*Rizky Pratama/);
  assert.match(await buka('/cabang?hari=7'), /Dewi Lestari[\s\S]*0800-1000-0002/);
  for (const url of ['/?hari=1', '/outlet?kode=KYP', '/outlet?kode=JTJ&hari=1', '/analitik', '/analitik?hari=7&outlet=RDS', '/komplain', '/rating', '/kelola',
    '/transaksi?outlet=GDL&status=BATAL&metode=QR', '/transaksi?cari=0800&hal=2', '/chat?hasil=jadi', "/transaksi?cari=' OR 1=1 --", '/transaksi?status=constructor', '/chat?tgl=bukan-tanggal']) {
    await buka(url);
  }
  const daftar = await buka('/transaksi');
  assert.match(await buka(/\/transaksi\/detail\?id=\d+/.exec(daftar)[0]), /Perjalanan[\s\S]*Percakapan hari itu[\s\S]*bubble/);
  const chat = await buka('/chat?hasil=tidak');
  assert.match(await buka(/\/chat\/detail\?[^"]+/.exec(chat)[0].replace(/&amp;/g, '&')), /bubble/);
});
