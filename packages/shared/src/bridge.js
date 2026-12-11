// Kontrak bridge antara bot pemesanan dan back office: nama header, jalur HTTP, dan cara membandingkan rahasia.
// Dua server lokal, masing-masing hanya mendengar di 127.0.0.1:
//   bot pemesanan (BRIDGE_PORT): status WhatsApp dan kirim pesan keluar, dipanggil back office
//   back office (WEB_PORT):      daftar staf dan pesan masuk dari manager/pusat, dipanggil bot pemesanan
// Mengubah salah satu di sini berarti mengubah kedua sisi sekaligus; tes/kontrak_bridge.test.js menjalankan keduanya.
const crypto = require('crypto');

// Dibawa semua permintaan bridge, dua arah
const HEADER_RAHASIA = 'x-bridge-secret';

const JALUR = {
  status: '/status', // GET  bot: apakah WhatsApp tersambung
  kirim: '/kirim', //   POST bot: kirim teks atau berkas ke satu tujuan
  staf: '/_bridge/staf', //   GET  back office: nomor manager dan pusat
  masuk: '/_bridge/masuk', // POST back office: pesan masuk dari manager/pusat
};

// Dibandingkan lewat hash supaya panjang rahasia tidak bocor dari waktu jawabnya
const sidik = (x) => crypto.createHash('sha256').update(String(x || '')).digest();
const sama = (a, b) => crypto.timingSafeEqual(sidik(a), sidik(b));

module.exports = { HEADER_RAHASIA, JALUR, sama };
