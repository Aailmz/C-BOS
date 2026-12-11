const path = require('path');
const AKAR = path.join(__dirname, '..');
require('dotenv').config({ path: path.join(AKAR, '.env'), quiet: true });

const { muatConfig } = require('./config');
const { bukaDb } = require('./db');
const { buatApp } = require('./app');
const { buatPengirim } = require('./kirim');
const { buatWhatsApp } = require('./wa');
const { buatBridgeWa } = require('./bridge_wa');
const { buatWeb } = require('./web/server');

const config = muatConfig();
const db = bukaDb(config.dbPath);
const app = buatApp({
  db,
  config,
  jedaMs: config.jedaBalasMs,
  mengetik: (jid, aktif) => wa.mengetik(jid, aktif),
});

if (app.dataOutlet.dikelolaWeb()) console.log('Data outlet dan nomor kasir memakai yang disimpan lewat web. data/outlet.json dan KASIR di .env tidak dipakai lagi.');
if (config.menu.dummy) console.warn('⚠️  data/menu.json masih DUMMY.');
if (config.kantor) {
  console.log(`Mode kantor (${config.menu.merek}): chat customer tidak dibalas.`);
  console.log(config.sumber ? `Penjualan ditarik dari ${config.sumber.db} ke outlet ${config.sumber.outlet}.` : '⚠️  SUMBER_PENJUALAN kosong: tidak ada penjualan yang masuk.');
  if (config.kasir.size === 0) console.warn('⚠️  Belum ada nomor manager (KASIR di .env atau halaman Data outlet di web): biaya tidak bisa dilaporkan.');
  app.jalankanTugas();
} else {
  if (config.kasir.size === 0) console.warn('⚠️  Belum ada nomor kasir (KASIR di .env atau halaman Outlet di web): tidak ada outlet yang bisa dibuka.');
  if (config.pusat.size === 0 && !config.web) console.warn('⚠️  PUSAT dan WEB_PASSWORD kosong: komplain tidak ada yang melihat.');
  console.log(config.ai ? `AI aktif (${config.ai.model}): percakapan customer dan ketikan kasir.` : 'AI MATI: customer dapat menu bernomor, kasir pakai perintah singkat. Isi AI_* di .env.');
}

const wa = config.bridge
  ? buatBridgeWa({ url: config.bridge.url, secret: config.bridge.secret })
  : buatWhatsApp({
    dirAuth: path.join(AKAR, 'auth_session'),
    dirBukti: config.dirBukti,
    // Foto yang disimpan: dari customer (bukti bayar / komplain) dan dari outlet (nota biaya)
    onPesan: (pesan, unduh) => app.terima({ ...pesan, unduh: app.peran(pesan).jenis === 'pusat' ? null : unduh }),
  });

if (config.bridge) {
  console.log(`🔗 Mode WA Bridge aktif: memakai WhatsApp bot pemesanan di ${config.bridge.url} (tanpa sesi Baileys sendiri).`);
  // Chat masuk dari bot pemesanan diterima lewat server web. Tanpa web, back office hanya bisa mengirim.
  if (!config.web) {
    console.warn('⚠️  WA_BRIDGE_URL diisi tapi WEB_PASSWORD kosong: chat manager/owner tidak bisa diterima (biaya, rekap, setuju). Isi WEB_PASSWORD di .env.');
  }
}

const kosongkanOutbox = buatPengirim({ db, kirimSatu: wa.kirimSatu });
const aman = (nama, f) => () => Promise.resolve().then(f).catch((err) => console.error(`❌ ${nama}:`, err.stack || err.message));

if (config.web) {
  buatWeb({
    toko: app.toko,
    pusat: app.pusat,
    dataOutlet: app.dataOutlet,
    config,
    statusWa: wa.tersambung,
    sumber: app.sumber,
    app,
    onBridgeOutbox: aman('kirim outbox bridge', () => (wa.tersambung() ? kosongkanOutbox() : undefined)),
  })
    .on('error', (err) => console.error('❌ Web pusat gagal jalan (bot tetap jalan):', err.message))
    .listen(config.web.port, config.web.host, () => console.log(`🖥️  Web pusat: http://${config.web.host}:${config.web.port}`));
}

setInterval(aman('kirim outbox', () => (wa.tersambung() ? kosongkanOutbox() : undefined)), 1000);
setInterval(aman('tugas berkala', () => app.jalankanTugas()), 60 * 1000);

process.on('unhandledRejection', (err) => console.error('❌ Unhandled rejection:', err?.message || err));

wa.mulai().catch((err) => {
  console.error('❌ Gagal memulai WhatsApp:', err.message);
  process.exit(1);
});
