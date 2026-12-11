// Peran manager (kepala cabang): menerima komplain urgent, menanganinya lewat chat, melapor ke owner. Bukan kasir.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kang-bawor-manager-'));
process.env.DB_PATH = path.join(dir, 'uji.db');
process.env.OPERATOR_JID = '6281200000001@s.whatsapp.net'; // kasir utama
process.env.AI_API_KEY ||= 'kunci-uji'; // ai.js membuat klien saat dimuat; tes tidak memanggil AI sungguhan, jadi tidak butuh .env
process.env.BOT_PAKSA_BUKA = '1';
const db = require('../db');
const agent = require('../agent');

test.after(() => {
  db.db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const KASIR = process.env.OPERATOR_JID;
const DAPUR = '6281200000002@s.whatsapp.net';
const MANAGER = '6281200000003@s.whatsapp.net';
const OWNER = '6281200000009@s.whatsapp.net';
const CUST = '6281300000021@s.whatsapp.net';

db.setInfoResto('nomor_owner', ['6281200000009']); // dibawa bridge dari nomor pusat di back office
const kotak = [];
const konteks = (jid) => ({ jid, kirimPesan: async (tujuan, teks) => { kotak.push({ tujuan, teks }); return { key: { id: `m${kotak.length}` } }; } });
const ke = (tujuan) => kotak.filter((k) => k.tujuan === tujuan).map((k) => k.teks);

test('manager hanya menerima yang untuknya: tidak ikut tiket kasir atau dapur', () => {
  db.tambahOperator(DAPUR, 'Dapur', 'dapur');
  assert.equal(db.tambahOperator(MANAGER, 'Bu Rina', 'manager'), true);
  assert.equal(db.isManager(MANAGER), true);
  assert.equal(db.isKasir(MANAGER), false);
  assert.equal(db.isOperator(MANAGER), true);
  assert.deepEqual(db.getOperatorsUntuk('manager').map((o) => o.jid), [MANAGER]);
  assert.deepEqual(db.getOperatorsUntuk('kasir').map((o) => o.jid), [KASIR]);
  assert.deepEqual(db.getOperatorsUntuk('dapur').map((o) => o.jid), [DAPUR]);
  assert.deepEqual(db.getOperatorsUntuk('semua').map((o) => o.jid).sort(), [KASIR, DAPUR].sort());
});

test('komplain urgent sampai ke kasir dan manager, catatan biasa hanya ke kasir', async () => {
  db.db.prepare('INSERT OR IGNORE INTO customers (jid, nama, nomor_meja, is_registered) VALUES (?, ?, ?, 1)').run(CUST, 'Jago', '7');
  const kirim = agent.EKSEKUTOR_CUSTOMER.forward_pesan_ke_kasir;

  await kirim({ ringkasan: 'Tanya boleh bawa kue', urgent: false }, konteks(CUST));
  assert.equal(ke(MANAGER).length, 0);
  assert.equal(ke(KASIR).length, 1);

  await kirim({ ringkasan: 'Meja 7 bilang makanannya belum datang sudah 40 menit', urgent: true }, konteks(CUST));
  assert.match(ke(KASIR)[1], /URGENT/);
  assert.equal(ke(MANAGER).length, 1);
  assert.match(ke(MANAGER)[0], /KOMPLAIN.*Jago.*meja 7.*62813000000/s);
  assert.match(ke(MANAGER)[0], /belum datang sudah 40 menit/);
  assert.equal(ke(DAPUR).length, 0);
});

test('manager melihat komplain, melapor ke owner, dan laporannya menempel di komplain', async () => {
  const lihat = await agent.EKSEKUTOR_MANAGER.lihat_komplain({}, konteks(MANAGER));
  assert.equal(lihat.jumlah, 1);
  assert.deepEqual([lihat.daftar[0].meja, lihat.daftar[0].status, lihat.daftar[0].nomor], ['7', 'TERBUKA', '6281300000021']);

  const lapor = await agent.EKSEKUTOR_MANAGER.lapor_ke_owner({ laporan: 'Tamu minta makanannya digratiskan. Sudah minta maaf, menunggu keputusan owner.', nomor: '6281300000021' }, konteks(MANAGER));
  assert.equal(lapor.sukses, true);
  assert.equal(lapor.terkirim_ke_owner, 1);
  assert.match(ke(OWNER)[0], /LAPORAN KOMPLAIN dari Bu Rina tentang Jago \(meja 7\)/);
  assert.match(ke(OWNER)[0], /digratiskan/);
  assert.match((await agent.EKSEKUTOR_MANAGER.lihat_komplain({}, konteks(MANAGER))).daftar[0].laporan_manager, /menunggu keputusan owner/);
});

test('manager membalas tamu lewat asisten, dan menutup komplain', async () => {
  const kirim = await agent.EKSEKUTOR_MANAGER.kirim_pesan_ke_customer({ nomor: '6281300000021', isi_pesan: 'Halo kak Jago, aku Rina kepala cabang. Maaf ya, lagi aku cek ke dapur.' }, konteks(MANAGER));
  assert.equal(kirim.sukses, true);
  assert.match(ke(CUST).at(-1), /kepala cabang/);

  const tutup = await agent.EKSEKUTOR_MANAGER.selesaikan_eskalasi({ nomor: '6281300000021' }, konteks(MANAGER));
  assert.equal(tutup.sukses, true);
  assert.equal(db.db.prepare('SELECT COUNT(*) AS n FROM komplain_customer WHERE selesai_at IS NULL').get().n, 0);
});

test('manager tidak punya tool kasir, dan setiap tool punya pelaksananya', () => {
  const nama = agent.TOOLS_MANAGER.map((t) => t.function.name);
  for (const n of nama) assert.equal(typeof agent.EKSEKUTOR_MANAGER[n], 'function', n);
  for (const terlarang of ['konfirmasi_bayar', 'broadcast_promo', 'tambah_operator', 'batalkan_order_paksa', 'update_status_menu']) assert.ok(!nama.includes(terlarang), terlarang);
  assert.match(agent.SYSTEM_PROMPT_MANAGER, /Tidak boleh menjanjikan ganti rugi/);
});

test('laporan tanpa nomor owner tetap tercatat dan dijelaskan', async () => {
  db.setInfoResto('nomor_owner', []);
  const lapor = await agent.EKSEKUTOR_MANAGER.lapor_ke_owner({ laporan: 'Catatan umum' }, konteks(MANAGER));
  assert.equal(lapor.terkirim_ke_owner, 0);
  assert.match(lapor.catatan_untuk_ai, /nomor owner belum diketahui/);
});
