// Balasan customer yang gagal terkirim saat WhatsApp putus diantrekan dan dikirim lagi, urutannya tetap.
// Database uji di folder sementara (DB_PATH diisi sebelum db.js dimuat).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kang-bawor-antrean-'));
process.env.DB_PATH = path.join(dir, 'uji.db');
process.env.OPERATOR_JID = '6281200000001@s.whatsapp.net';
const db = require('../db');
const { buatAntreanBalasan } = require('../antrean_balasan');

test.after(() => {
  db.db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const CUST = '6281300000001@s.whatsapp.net';
const CUST2 = '6281300000002@s.whatsapp.net';

function waUji() {
  const wa = { putus: false, gagalUntuk: new Set(), terkirim: [] };
  wa.kirimPesan = async (jid, teks) => {
    if (wa.putus || wa.gagalUntuk.has(jid)) throw new Error('Connection Closed');
    wa.terkirim.push([jid, teks]);
  };
  return wa;
}

test('balasan saat WA putus diantrekan, lalu dikirim berurutan begitu tersambung', async () => {
  db.db.exec('DELETE FROM antrean_balasan');
  const wa = waUji();
  const antrean = buatAntreanBalasan({ db, kirimPesan: wa.kirimPesan, tersambung: () => !wa.putus });

  wa.putus = true;
  assert.equal(await antrean.balas(CUST, 'Pesanan dicatat'), false);
  wa.putus = false;
  // Balasan berikutnya tidak boleh mendahului yang masih mengantre
  assert.equal(await antrean.balas(CUST, 'Mau tambah minum?'), false);
  await new Promise((r) => setImmediate(r)); // pengiriman ulang yang dipicu balas() selesai dulu
  await antrean.cek();
  assert.deepEqual(wa.terkirim, [[CUST, 'Pesanan dicatat'], [CUST, 'Mau tambah minum?']]);
  assert.equal(db.getAntreanBalasan().length, 0);

  assert.equal(await antrean.balas(CUST, 'langsung'), true);
});

test('customer yang masih gagal tidak menahan customer lain; balasan basi dibuang', async () => {
  db.db.exec('DELETE FROM antrean_balasan');
  const wa = waUji();
  let jam = Date.now();
  const antrean = buatAntreanBalasan({ db, kirimPesan: wa.kirimPesan, tersambung: () => true, sekarang: () => jam });

  wa.gagalUntuk.add(CUST);
  await antrean.balas(CUST, 'satu');
  await antrean.balas(CUST, 'dua');
  await antrean.balas(CUST2, 'untuk yang lain');
  await antrean.cek();
  assert.deepEqual(wa.terkirim, [[CUST2, 'untuk yang lain']]);
  assert.deepEqual(db.getAntreanBalasan().map((a) => a.pesan), ['satu', 'dua']);

  jam += 31 * 60 * 1000;
  wa.gagalUntuk.clear();
  await antrean.cek();
  assert.deepEqual(wa.terkirim, [[CUST2, 'untuk yang lain']]);
  assert.equal(db.getAntreanBalasan().length, 0);
});
