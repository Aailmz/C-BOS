// Penutupan hari dan pelunasan pesanan. Database uji di folder sementara (DB_PATH diisi sebelum db.js dimuat).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kang-bawor-pesanan-'));
process.env.DB_PATH = path.join(dir, 'uji.db');
process.env.OPERATOR_JID = '6281200000001@s.whatsapp.net';
process.env.AI_API_KEY ||= 'kunci-uji'; // ai.js membuat klien saat dimuat; tes tidak memanggil AI sungguhan, jadi tidak butuh .env
const db = require('../db');
const agent = require('../agent');

test.after(() => {
  db.db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const CUST = '6281300000001@s.whatsapp.net';
const KEMARIN = '2026-01-01 10:00:00';

function pesanan({ status, bukti = null, diubah = KEMARIN }) {
  db.db.prepare('INSERT OR IGNORE INTO customers (jid) VALUES (?)').run(CUST);
  return Number(db.db.prepare(`INSERT INTO pesanan (customer_jid, status, created_at, updated_at, bukti_at, tanggal, no_harian, subtotal)
    VALUES (?, ?, ?, ?, ?, '2026-01-01', 1, 50000)`).run(CUST, status, diubah, diubah, bukti).lastInsertRowid);
}
const baca = (id) => db.db.prepare('SELECT status, tunggakan_asal, paid_at FROM pesanan WHERE id = ?').get(id);

test('ganti hari: QRIS yang buktinya sudah dikirim jadi tunggakan, bukan dibatalkan diam-diam', () => {
  const qrisBukti = pesanan({ status: 'MENUNGGU_BAYAR', bukti: '2026-01-01T03:05:00.000Z' });
  const qrisKosong = pesanan({ status: 'MENUNGGU_BAYAR' });
  const openBill = pesanan({ status: 'OPEN_BILL' });
  const draft = pesanan({ status: 'DRAFT_MENUNGGU_KONFIRMASI' });

  db.tutupKunjunganLama();

  assert.deepEqual([baca(qrisBukti).status, baca(qrisBukti).tunggakan_asal], ['TERTUNGGAK', 'MENUNGGU_BAYAR']);
  assert.equal(baca(qrisKosong).status, 'DIBATALKAN');
  assert.deepEqual([baca(openBill).status, baca(openBill).tunggakan_asal], ['TERTUNGGAK', 'OPEN_BILL']);
  assert.equal(baca(draft).status, 'DIBATALKAN');
  const dilaporkan = db.getTunggakanBelumDilaporkan().map((p) => p.id);
  assert.ok(dilaporkan.includes(qrisBukti) && dilaporkan.includes(openBill));
});

test('lunas hanya sekali: pelunasan kedua tidak menimpa waktu lunas', () => {
  const id = pesanan({ status: 'OPEN_BILL' });
  assert.equal(db.setPesananLunas(id), true);
  db.db.prepare("UPDATE pesanan SET paid_at = '2026-01-01 11:00:00' WHERE id = ?").run(id);
  assert.equal(db.setPesananLunas(id), false);
  assert.deepEqual([baca(id).status, baca(id).paid_at], ['SELESAI', '2026-01-01 11:00:00']);

  const batal = pesanan({ status: 'DIBATALKAN' });
  assert.equal(db.setPesananLunas(batal), false);
  assert.equal(baca(batal).status, 'DIBATALKAN');
});

test('kasir kedua yang melunasi pesanan yang sama tidak mengabari customer dua kali', async () => {
  const terkirim = [];
  const konteks = { jid: process.env.OPERATOR_JID, kirimPesan: async (jid, teks) => { terkirim.push([jid, teks]); } };

  const open = pesanan({ status: 'OPEN_BILL', diubah: new Date().toISOString() });
  const basiOpen = db.getPesananById(open); // dibaca kasir kedua sebelum kasir pertama selesai
  db.setPesananLunas(open);
  const r1 = await agent.lunasiOpenBill([basiOpen], konteks);
  assert.equal(r1.sukses, false);
  assert.equal(r1.sudah_lunas, true);

  const qris = pesanan({ status: 'MENUNGGU_BAYAR', diubah: new Date().toISOString() });
  const basiQris = db.getPesananById(qris);
  db.setPesananLunas(qris);
  const r2 = await agent.lunasiPesananMenungguBayar(basiQris, konteks);
  assert.equal(r2.sukses, false);
  assert.match(r2.pesan, /sudah tidak menunggu pembayaran/);

  assert.deepEqual(terkirim, []);
});
