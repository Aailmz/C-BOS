// Kontrak bridge diuji dengan klien ASLI satu app melawan server ASLI app lainnya, dua arah.
// Tes di tiap app hanya menguji servernya sendiri dengan klien tulisan tangan; tes ini yang menangkap
// kalau jalur, header, atau bentuk jawaban berubah di satu sisi saja.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const APPS = path.join(__dirname, '..', '..', '..', 'apps');
const { buatServerBridge, ambilStafBackOffice, teruskanKeBackOffice } = require(path.join(APPS, 'bot-banjoemas', 'bridge'));
const { buatBridgeWa } = require(path.join(APPS, 'backoffice', 'src', 'bridge_wa'));
const { buatWeb } = require(path.join(APPS, 'backoffice', 'src', 'web', 'server'));
const { buat, PUSAT, CUST } = require(path.join(APPS, 'backoffice', 'test', 'bantu'));

const SECRET = 'rahasia-kontrak-uji-123';
const TUJUAN = '6281234567890@s.whatsapp.net';

// Log perubahan status bridge dan peringatan itu normal; jangan memenuhi keluaran tes
function diamkanLog(t) {
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'warn', () => {});
  t.mock.method(console, 'error', () => {});
}

async function nyalakan(t, server) {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); server.closeAllConnections(); });
  return `http://127.0.0.1:${server.address().port}`;
}

test('back office -> bot: status WhatsApp, kirim teks, dan kirim laporan sebagai dokumen', async (t) => {
  diamkanLog(t);
  const teks = [];
  const media = [];
  let tersambung = true;
  const url = await nyalakan(t, buatServerBridge({
    secret: SECRET,
    getStatusWa: () => tersambung,
    kirimPesan: async (jid, isi) => { teks.push([jid, isi]); },
    kirimMedia: async (jid, konten) => { media.push([jid, konten]); },
  }));
  const klien = buatBridgeWa({ url, secret: SECRET });

  assert.equal(await klien.cekStatus(), true);
  tersambung = false;
  assert.equal(await klien.cekStatus(), false, 'bridge hidup tetapi WhatsApp putus harus terbaca putus');
  tersambung = true;
  assert.equal(await klien.cekStatus(), true);

  await klien.kirimSatu({ tujuan: TUJUAN, teks: 'halo owner' });
  assert.deepEqual(teks, [[TUJUAN, 'halo owner']]);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kontrak-bridge-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const berkas = path.join(dir, 'laporan-uji.md');
  fs.writeFileSync(berkas, '# Laporan uji');
  await klien.kirimSatu({ tujuan: TUJUAN, teks: 'Laporan', gambar: berkas });
  assert.equal(media.length, 1);
  const [jid, konten] = media[0];
  assert.equal(jid, TUJUAN);
  assert.equal(konten.mimetype, 'text/markdown', 'laporan .md harus sampai sebagai dokumen, bukan gambar');
  assert.equal(konten.fileName, 'laporan-uji.md');
  assert.equal(konten.document.toString(), '# Laporan uji');
});

test('back office -> bot: rahasia salah ditolak dan kirim gagal terdeteksi', async (t) => {
  diamkanLog(t);
  const teks = [];
  const url = await nyalakan(t, buatServerBridge({
    secret: SECRET, getStatusWa: () => true, kirimPesan: async (jid, isi) => { teks.push([jid, isi]); }, kirimMedia: async () => {},
  }));
  const klien = buatBridgeWa({ url, secret: 'salah-salah-salah' });

  assert.equal(await klien.cekStatus(), false);
  await assert.rejects(klien.kirimSatu({ tujuan: TUJUAN, teks: 'jangan sampai terkirim' }), /403/);
  assert.deepEqual(teks, []);
});

test('bot -> back office: daftar staf dan pesan masuk lewat server web back office', async (t) => {
  diamkanLog(t);
  const a = buat({ env: { WEB_PASSWORD: 'rahasia-sekali-123', WA_BRIDGE_URL: 'http://127.0.0.1:3199', WA_BRIDGE_SECRET: SECRET } });
  const url = await nyalakan(t, buatWeb({
    toko: a.app.toko, pusat: a.app.pusat, dataOutlet: a.app.dataOutlet, config: a.config, app: a.app, llmKonsul: null,
  }));

  // Bot memilah chat: nomor manager dan pusat ke back office, sisanya (customer) tetap dilayani bot
  const staf = await ambilStafBackOffice({ url, secret: SECRET });
  assert.deepEqual(staf.nomor, ['628222000001', '628222000003', '628333000001']);
  assert.deepEqual(staf.owner, ['628333000001'], 'owner = nomor pusat saja');

  assert.deepEqual(await teruskanKeBackOffice({ url, secret: SECRET, pesan: { jid: PUSAT, teks: 'omzet' } }), { ditangani: true, gagal: false });
  assert.deepEqual(await teruskanKeBackOffice({ url, secret: SECRET, pesan: { jid: CUST, teks: 'pesan sate' } }), { ditangani: false, gagal: false });
  await new Promise((r) => setTimeout(r, 50)); // pesan diproses setelah jawaban dikirim
});

test('bot -> back office: rahasia salah dibaca sebagai gagal, bukan "bukan urusan back office"', async (t) => {
  diamkanLog(t);
  const a = buat({ env: { WEB_PASSWORD: 'rahasia-sekali-123', WA_BRIDGE_URL: 'http://127.0.0.1:3199', WA_BRIDGE_SECRET: SECRET } });
  const url = await nyalakan(t, buatWeb({
    toko: a.app.toko, pusat: a.app.pusat, dataOutlet: a.app.dataOutlet, config: a.config, app: a.app, llmKonsul: null,
  }));

  await assert.rejects(ambilStafBackOffice({ url, secret: 'salah-salah-salah' }), /secret ditolak/);
  const hasil = await teruskanKeBackOffice({ url, secret: 'salah-salah-salah', pesan: { jid: PUSAT, teks: 'omzet' } });
  assert.equal(hasil.gagal, true, 'bot harus tahu pesan itu belum sampai, supaya tidak dianggap diproses');
  assert.equal(hasil.ditangani, false);
});
