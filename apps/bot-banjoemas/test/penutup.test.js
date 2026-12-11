// Pertanyaan penutup (satu pertanyaan jelas setelah rincian + data lengkap) dan penolakan upsell yang menutup semua tawaran.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kang-bawor-penutup-'));
process.env.DB_PATH = path.join(dir, 'uji.db');
process.env.OPERATOR_JID = '6281200000001@s.whatsapp.net';
process.env.AI_API_KEY ||= 'kunci-uji'; // ai.js membuat klien saat dimuat; tes tidak memanggil AI sungguhan, jadi tidak butuh .env
process.env.BOT_PAKSA_BUKA = '1';
const db = require('../db');
const agent = require('../agent');

test.after(() => {
  db.db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const CUST = '6281300000009@s.whatsapp.net';
const RINCIAN = 'Rincian pesanan #001:\n1. Mendoan x2 @ Rp33.000 = Rp66.000\nSubtotal: Rp66.000\nPPN 10%: Rp6.600\nGrand Total: Rp72.600';

function siapkan({ nama = 'Mirza', sapaan = 'Mas', meja = '8', caraBayar = null, subtotal = 66000 } = {}) {
  db.db.prepare('DELETE FROM pesanan_item').run();
  db.db.prepare('DELETE FROM pesanan').run();
  db.db.prepare('DELETE FROM customers').run();
  db.registerCustomer(CUST);
  db.setLayanan(CUST, { rencana: 'SEKARANG' });
  db.db.prepare('UPDATE customers SET nama = ?, sapaan = ?, nomor_meja = ?, cara_bayar = ?, status_kedatangan = ? WHERE jid = ?')
    .run(nama, sapaan, meja, caraBayar, 'DI_RESTO', CUST);
  const id = Number(db.db.prepare("INSERT INTO pesanan (customer_jid, status, subtotal) VALUES (?, 'DRAFT_MENUNGGU_KONFIRMASI', ?)").run(CUST, subtotal).lastInsertRowid);
  db.db.prepare("INSERT INTO pesanan_item (pesanan_id, nama_snapshot, qty, harga_satuan_snapshot) VALUES (?, 'Mendoan', 2, 33000)").run(id);
  return id;
}

test('susunPertanyaanPenutup: cara bayar belum dipilih -> satu pertanyaan dengan dua pilihan', () => {
  const t = agent.susunPertanyaanPenutup({ customer: { nama: 'Mirza', sapaan: 'Mas', nomor_meja: '8' }, grandTotal: 193600, ppnPersen: 10 });
  assert.match(t, /^Siap, Mas Mirza, meja 8\. Totalnya Rp193\.600 \(sudah termasuk PPN 10%\)\. Bayarnya gimana\?/);
  assert.match(t, /\n1\. Bayar di depan/);
  assert.match(t, /\n2\. Bayar di belakang/);
  assert.equal((t.match(/\?/g) || []).length, 1);
});

test('susunPertanyaanPenutup: cara bayar sudah dipilih -> tanya "sudah pas" saja, pre-order tanpa meja', () => {
  const t = agent.susunPertanyaanPenutup({ customer: { nama: 'Sari', sapaan: null, nomor_meja: '3', cara_bayar: 'BAYAR_DEPAN' }, grandTotal: 50000, ppnPersen: 10, preOrder: true });
  assert.match(t, /^Siap, Sari\. Totalnya Rp50\.000/);
  assert.ok(!t.includes('meja'));
  assert.match(t, /bayar di depan via QRIS\. Sudah pas\?/);
});

test('pasangPertanyaanPenutup: rincian baru tampil -> teks sesudah Grand Total diganti penutup', () => {
  const t = agent.pasangPertanyaanPenutup(`${RINCIAN}\n\nBoleh dilanjut? Bayar depan atau belakang?`, 'PENUTUP', { rincianDitampilkan: true });
  assert.equal(t, `${RINCIAN}\n\nPENUTUP`);
});

test('pasangPertanyaanPenutup: balasan pendek diganti, balasan panjang diberi penutup di bawahnya', () => {
  assert.equal(agent.pasangPertanyaanPenutup('Siap Mas Mirza 😊', 'PENUTUP'), 'PENUTUP');
  const panjang = 'Wifi-nya gratis, passwordnya ada di meja. '.repeat(8);
  assert.equal(agent.pasangPertanyaanPenutup(panjang, 'PENUTUP'), `${panjang.trimEnd()}\n\nPENUTUP`);
});

test('rapikanBalasanCustomer: data baru lengkap lewat simpan_nama -> balasan jadi pertanyaan penutup', () => {
  siapkan();
  const hasil = agent.rapikanBalasanCustomer(CUST, 'Siap Mas Mirza, enaknya mau dibayar gimana? 😊', { toolBerhasil: ['simpan_nama'] });
  assert.match(hasil, /^Siap, Mas Mirza, meja 8\. Totalnya Rp72\.600/);
  assert.match(hasil, /1\. Bayar di depan[\s\S]*2\. Bayar di belakang/);
});

test('rapikanBalasanCustomer: rincian tampil dan data sudah lengkap -> penutup menggantikan kalimat AI', () => {
  siapkan();
  const hasil = agent.rapikanBalasanCustomer(CUST, `${RINCIAN}\n\nSudah benar? Mau bayar gimana ya?`, { rincianDitampilkan: true, toolBerhasil: ['tampilkan_rincian_order'] });
  assert.ok(hasil.includes('Grand Total: Rp72.600'));
  assert.ok(!hasil.includes('Mau bayar gimana ya'));
  assert.match(hasil, /Bayarnya gimana\?/);
});

test('rapikanBalasanCustomer: data belum lengkap (sapaan kosong) -> balasan AI dibiarkan', () => {
  siapkan({ sapaan: null });
  const teks = 'Matur nuwun, Mirza, enaknya dipanggil apa nih?\n1. Mas\n2. Mbak 😊';
  assert.equal(agent.rapikanBalasanCustomer(CUST, teks, { toolBerhasil: ['simpan_nama'] }), teks);
});

test('rapikanBalasanCustomer: giliran yang meneruskan pesanan atau tanpa pemicu tidak diubah', () => {
  siapkan();
  assert.equal(agent.rapikanBalasanCustomer(CUST, 'Pesanan masuk dapur ya', { toolBerhasil: ['simpan_nama', 'teruskan_pesanan'] }), 'Pesanan masuk dapur ya');
  assert.equal(agent.rapikanBalasanCustomer(CUST, 'Wifi-nya gratis kok', { toolBerhasil: [] }), 'Wifi-nya gratis kok');
});

test('rapikanBalasanCustomer: cara bayar sudah dipilih -> tanya sudah pas saja', () => {
  siapkan({ caraBayar: 'BAYAR_BELAKANG' });
  const hasil = agent.rapikanBalasanCustomer(CUST, 'Oke', { toolBerhasil: ['konfirmasi_kedatangan'] });
  assert.match(hasil, /Pembayaran: bayar di belakang \(open bill\)\. Sudah pas\?/);
});

test('lewati_fase: "nggak dulu" polos menutup semua tawaran, bagian tertentu hanya melewati satu', async () => {
  siapkan();
  db.setAlur(CUST, { jalur: 'camilan', selesai: [], tutup: false });
  const hasilSemua = await agent.EKSEKUTOR_CUSTOMER.lewati_fase({}, { jid: CUST });
  assert.equal(hasilSemua.dilewati, 'semua');
  assert.deepEqual([...db.getAlur(CUST).selesai].sort(), ['berat', 'camilan', 'minuman']);
  assert.equal(hasilSemua.semua_fase_selesai, true);

  db.setAlur(CUST, { jalur: 'camilan', selesai: [], tutup: false });
  const hasilSatu = await agent.EKSEKUTOR_CUSTOMER.lewati_fase({ hanya_bagian_ini: true }, { jid: CUST });
  assert.equal(hasilSatu.dilewati, 'camilan');
  assert.deepEqual(db.getAlur(CUST).selesai, ['camilan']);
  assert.equal(hasilSatu.fase_ditawarkan, 'minuman');
});
