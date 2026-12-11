// Rangka uji: aplikasi lengkap dengan database di memori dan jam yang bisa diatur.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { muatConfig } = require('../src/config');
const { bukaDb } = require('../src/db');
const { buatApp } = require('../src/app');

const jid = (n) => `${n}@s.whatsapp.net`;
const CUST = jid('628111000001');
const CUST2 = jid('628111000002');
const KASIR1 = jid('628222000001');
const KASIR3 = jid('628222000003');
const PUSAT = jid('628333000001');

// 12:00 WIB
const SIANG = '2026-12-06T05:00:00.000Z';

const DATA_UJI = path.join(__dirname, 'data');

function buat({ ai = null, env = {}, buka = [KASIR1, KASIR3], dirData = DATA_UJI, llmKonsul = null, asistenOpsi = {}, notebookOpsi = {} } = {}) {
  const config = muatConfig({ KASIR: 'CTH1:08222000001,CTH3:08222000003', PUSAT: '08333000001', ...env }, dirData);
  config.dirQrNominal = path.join(os.tmpdir(), 'roscik-uji-qr-nominal');
  config.dirLaporan = path.join(os.tmpdir(), 'roscik-uji-laporan');
  // Token NotebookLM tes tidak boleh menyentuh runtime/notebooklm.json yang asli
  config.notebooklm.berkasToken = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cbos-uji-nb-')), 'notebooklm.json');
  const db = bukaDb(':memory:');
  let waktu = new Date(SIANG);
  const app = buatApp({ db, config, sekarang: () => waktu, ai, llmKonsul, asistenOpsi, notebookOpsi });
  let n = 0;
  let dibaca = 0;

  async function kirim(dari, teks, tambahan = {}) {
    dibaca = db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM outbox').get().m;
    await app.terima({ id: `m${++n}`, jid: dari, teks, ...tambahan });
    return balasan(dari);
  }

  // Teks yang dikirim ke `tujuan` sejak pesan terakhir
  const balasan = (tujuan) => db.prepare('SELECT teks FROM outbox WHERE id > ? AND tujuan = ? AND teks <> \'\' ORDER BY id').all(dibaca, tujuan)
    .map((r) => r.teks).join('\n---\n');

  async function banyak(dari, ...pesan) {
    let hasil = '';
    for (const p of pesan) hasil = await kirim(dari, p);
    return hasil;
  }

  const maju = (menit) => { waktu = new Date(waktu.getTime() + menit * 60000); };
  const tugas = () => {
    dibaca = db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM outbox').get().m;
    app.jalankanTugas();
  };
  const pesananTerakhir = () => db.prepare('SELECT * FROM pesanan ORDER BY id DESC LIMIT 1').get();

  const siap = (async () => { for (const k of buka) await kirim(k, 'buka'); })();

  // Pesan 1x paket A di CTH1 sampai pesanan tercatat (customer baru)
  async function pesan(dari = CUST, nama = 'Budi') {
    await siap;
    // sapaan, paket, item, tanpa saus, tanpa minum, outlet, nama
    await banyak(dari, 'halo', '1', '1', '0', '0', '1', nama);
    await kirim(dari, '1'); // QR
    return pesananTerakhir();
  }

  return { app, db, config, kirim, banyak, balasan, maju, tugas, pesan, pesananTerakhir, siap };
}

module.exports = { buat, jid, CUST, CUST2, KASIR1, KASIR3, PUSAT };
