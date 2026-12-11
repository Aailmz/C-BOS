// Tiket pesanan ke staf: dapur hanya dapat daftar masak + catatan, kasir dapat versi lengkap (status bayar, harga, total).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kang-bawor-tiket-'));
process.env.DB_PATH = path.join(dir, 'uji.db');
process.env.OPERATOR_JID = '6281200000001@s.whatsapp.net'; // kasir utama
process.env.AI_API_KEY ||= 'kunci-uji'; // ai.js membuat klien saat dimuat; tes tidak memanggil AI sungguhan, jadi tidak butuh .env
process.env.BOT_PAKSA_BUKA = '1';
const db = require('../db');
const agent = require('../agent');
const { tanggalBot } = require('../format');

test.after(() => {
  db.db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const KASIR = process.env.OPERATOR_JID;
const DAPUR = '6281200000002@s.whatsapp.net';
const CUST = '6281300000005@s.whatsapp.net';

function buatPesanan(status) {
  db.db.prepare('INSERT OR IGNORE INTO customers (jid, nama, nomor_meja) VALUES (?, ?, ?)').run(CUST, 'Jago', '5');
  const nomor = Number(db.db.prepare('SELECT COALESCE(MAX(no_harian), 0) + 1 AS n FROM pesanan').get().n);
  const pesananId = Number(db.db.prepare(`INSERT INTO pesanan (customer_jid, status, tanggal, no_harian, nomor_meja, metode_bayar, catatan_kasir)
    VALUES (?, ?, ?, ?, '5', 'BAYAR_BELAKANG', 'tanpa gula')`).run(CUST, status, tanggalBot(), nomor).lastInsertRowid);
  db.tambahItemPesanan(pesananId, { menu_id: null, nama_snapshot: 'Teh Poci', qty: 1, harga_satuan_snapshot: 30000, catatan: null });
  return { pesanan: db.getPesananById(pesananId), items: db.getItemsByPesananId(pesananId) };
}

function konteksUji(kotak) {
  return { jid: CUST, kirimPesan: async (jid, teks) => { kotak.push({ jid, teks }); return { key: { id: `m${kotak.length}` } }; } };
}

test('bayar di belakang: dapur dapat tiket masak tanpa status bayar dan harga, kasir dapat versi lengkap', async () => {
  db.tambahOperator(DAPUR, 'Dapur', 'dapur');
  const { pesanan, items } = buatPesanan('OPEN_BILL');
  const kotak = [];
  const jumlah = await agent.kirimTiketPesananKeStaf(konteksUji(kotak), pesanan, items);

  const dapur = kotak.find((k) => k.jid === DAPUR).teks;
  const kasir = kotak.find((k) => k.jid === KASIR).teks;

  assert.equal(jumlah, 1, 'yang dihitung hanya tiket masak ke dapur');
  assert.equal(kotak.length, 2);

  assert.match(dapur, /^PESANAN #\d+ \| Meja 5 \| MASAK SEKARANG/);
  assert.match(dapur, /1x Teh Poci\n/);
  assert.match(dapur, /Catatan: tanpa gula/);
  assert.match(dapur, /Balas "ok \d+"/);
  assert.match(dapur, /habis <menu> meja 5/);
  assert.doesNotMatch(dapur, /BAYAR|bayar|30\.000|Rp|PPN|Subtotal|Total/);

  assert.match(kasir, /BAYAR DI BELAKANG \(belum bayar\)/);
  assert.match(kasir, /1x Teh Poci {2}30\.000/);
  assert.match(kasir, /Grand Total: Rp33\.000/);
  assert.match(kasir, /meja 5 udah bayar/);
  assert.doesNotMatch(kasir, /Balas "ok /, 'kasir tidak perlu konfirmasi tiket kalau ada dapur');
});

test('bayar di belakang tanpa operator dapur: kasir satu-satunya penerima dan tetap dapat tombol "ok"', async () => {
  db.db.prepare('DELETE FROM operators WHERE jid = ?').run(DAPUR);
  const { pesanan, items } = buatPesanan('OPEN_BILL');
  const kotak = [];
  const jumlah = await agent.kirimTiketPesananKeStaf(konteksUji(kotak), pesanan, items);

  assert.equal(jumlah, 1);
  assert.equal(kotak.length, 1);
  assert.equal(kotak[0].jid, KASIR);
  assert.match(kotak[0].teks, /Grand Total: Rp33\.000/);
  assert.match(kotak[0].teks, /Balas "ok \d+"/);
});

test('QRIS sudah lunas: hanya dapur yang dapat tiket, tanpa label bayar dan harga', async () => {
  db.tambahOperator(DAPUR, 'Dapur', 'dapur');
  const { pesanan, items } = buatPesanan('SELESAI');
  const kotak = [];
  const jumlah = await agent.kirimTiketPesananKeStaf(konteksUji(kotak), pesanan, items, { lunas: true });

  assert.equal(jumlah, 1);
  assert.equal(kotak.length, 1);
  assert.equal(kotak[0].jid, DAPUR);
  assert.match(kotak[0].teks, /^PESANAN #\d+ \| Meja 5 \| MASAK SEKARANG/);
  assert.doesNotMatch(kotak[0].teks, /LUNAS|QRIS|30\.000|Rp|udah bayar/);
});
