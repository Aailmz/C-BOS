// Stiker Kang Bawor (images/stiker/*.webp, 512x512, di bawah 100 KB). Hiasan saja: gagal kirim tidak boleh mengganggu balasan.
const fs = require('fs');
const path = require('path');

const DIR_STIKER = path.join(__dirname, 'images', 'stiker');

// Nama pemakaian -> berkas. "pesanan-masuk", "siap", dan "dikirim" sudah disiapkan, belum dipasang ke alur mana pun.
const BERKAS = {
  sambutan: 'sambutan.webp', // Bisa Order Saiki, Mas!
  menu: 'menu.webp', // Iki Menu-né Mas!
  'pesanan-masuk': 'pesanan-masuk.webp', // Pesanané Wis Kêthok, Mas!
  'terima-kasih': 'terima-kasih.webp', // Matur Nuwun!
  siap: 'siap.webp', // Pesanané Siap!
  dikirim: 'dikirim.webp', // Pesanané Wis Dikirim, Mas!
};

// Stiker yang sama ke customer yang sama tidak dikirim lagi dalam jeda ini (misal menu diminta berulang)
const JEDA_ULANG_MS = 10 * 60 * 1000;
const terakhirKirim = new Map();

function stikerAktif() {
  return !/^(false|0|off|no|mati)$/i.test(String(process.env.STIKER_AKTIF || '').trim());
}

function jalurStiker(nama) {
  return BERKAS[nama] ? path.join(DIR_STIKER, BERKAS[nama]) : null;
}

// kirimMedia(jid, konten) = fungsi kirim ke WhatsApp. Return true kalau terkirim, false kalau dilewati atau gagal.
async function kirimStiker(kirimMedia, jid, nama, { jedaUlangMs = JEDA_ULANG_MS, sekarang = Date.now() } = {}) {
  if (!stikerAktif()) return false;
  const berkas = jalurStiker(nama);
  if (!berkas || !fs.existsSync(berkas)) return false;
  const kunci = `${jid}|${nama}`;
  const sebelumnya = terakhirKirim.get(kunci);
  if (sebelumnya !== undefined && sekarang - sebelumnya < jedaUlangMs) return false;
  try {
    await kirimMedia(jid, { sticker: fs.readFileSync(berkas) });
    terakhirKirim.set(kunci, sekarang);
    return true;
  } catch (err) {
    console.error(`❌ Gagal kirim stiker ${nama}:`, err.message);
    return false;
  }
}

function lupakanRiwayat() {
  terakhirKirim.clear();
}

module.exports = { BERKAS, DIR_STIKER, JEDA_ULANG_MS, stikerAktif, jalurStiker, kirimStiker, lupakanRiwayat };
