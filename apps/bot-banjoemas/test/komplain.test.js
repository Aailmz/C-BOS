// Komplain customer yang diteruskan bot ke kasir disimpan isinya (bukan cuma jejak eskalasi), supaya bisa dibaca di back office.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kang-bawor-komplain-'));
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

const CUST = '6281300000009@s.whatsapp.net';
const konteks = () => ({ jid: CUST, kirimPesan: async () => ({ key: { id: 'm1' } }) });
const semua = () => db.db.prepare('SELECT * FROM komplain_customer ORDER BY id').all();

test('komplain urgent disimpan lengkap dengan meja dan pesanannya, catatan biasa tidak', async () => {
  db.db.prepare('INSERT OR IGNORE INTO customers (jid, nama, nomor_meja) VALUES (?, ?, ?)').run(CUST, 'Jago', '7');
  const pesananId = Number(db.db.prepare("INSERT INTO pesanan (customer_jid, status, tanggal, no_harian, nomor_meja) VALUES (?, 'OPEN_BILL', ?, 1, '7')")
    .run(CUST, tanggalBot()).lastInsertRowid);

  const eksekusi = agent.EKSEKUTOR_CUSTOMER.forward_pesan_ke_kasir;
  // Catatan biasa tidak dihitung komplain
  await eksekusi({ ringkasan: 'Tanya boleh bawa kue dari luar', urgent: false }, konteks());
  assert.equal(semua().length, 0);

  await eksekusi({ ringkasan: 'Meja 7 bilang makanannya belum datang sudah 40 menit', urgent: true, pesanan_id: pesananId }, konteks());
  const [k] = semua();
  assert.equal(semua().length, 1);
  assert.equal(k.customer_jid, CUST);
  assert.equal(k.nomor_meja, '7');
  assert.equal(k.pesanan_id, pesananId);
  assert.equal(k.teks, 'Meja 7 bilang makanannya belum datang sudah 40 menit');
  assert.equal(k.selesai_at, null);
  assert.equal(db.getStatusCs(CUST), 'ESKALASI');
});

test('komplain ditutup saat bot melayani customer itu lagi, komplain customer lain tidak ikut', () => {
  const LAIN = '6281300000010@s.whatsapp.net';
  db.catatKomplain(LAIN, { teks: 'Meja 3 minta mejanya dibersihkan', nomorMeja: '3' });
  assert.equal(db.db.prepare('SELECT COUNT(*) AS n FROM komplain_customer WHERE selesai_at IS NULL').get().n, 2);

  db.setStatusCs(CUST, 'BOT');
  const terbuka = db.db.prepare('SELECT customer_jid FROM komplain_customer WHERE selesai_at IS NULL').all();
  assert.deepEqual(terbuka.map((x) => x.customer_jid), [LAIN]);
  assert.match(db.db.prepare('SELECT selesai_at FROM komplain_customer WHERE customer_jid = ?').get(CUST).selesai_at, /^\d{4}-\d{2}-\d{2}T/);
});

test('teks kosong tidak disimpan dan teks panjang dipotong', () => {
  const sebelum = semua().length;
  assert.equal(db.catatKomplain(CUST, { teks: '   ' }), null);
  assert.equal(semua().length, sebelum);
  const id = db.catatKomplain(CUST, { teks: 'x'.repeat(5000) });
  assert.equal(db.db.prepare('SELECT LENGTH(teks) AS n FROM komplain_customer WHERE id = ?').get(id).n, 1000);
});
