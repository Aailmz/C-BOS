// QRIS statis resto diisi nominal pesanan, supaya customer tidak mengetik angka sendiri.
// Ini mengubah isi QR di sisi kita, bukan QRIS dinamis resmi dari penyedia: tidak ada kabar otomatis
// bahwa uangnya masuk. Pesanan tetap lunas hanya lewat konfirmasi kasir.
// Gambar yang tidak terbaca sebagai QRIS dibiarkan, dan pemanggil mengirim gambar aslinya.
//
// Membaca, mengisi nominal, menghitung CRC, dan menggambar QR ada di @cbos/shared/qris (dipakai bersama back office).
// Di sini hanya yang khusus resto: letak berkas QR di images/ dan pembulatan nominal ke rupiah utuh.
const fs = require('fs');
const path = require('path');
const inti = require('@cbos/shared/qris');

const DIR_QR_STATIS = path.join(__dirname, 'images', 'qr');
const DIR_QR_NOMINAL = path.join(__dirname, 'images', 'qr_nominal');

// Cari file QRIS statis milik resto (env QRIS_STATIS_PATH, atau images/qr/qris-statis.{jpg,jpeg,png})
function fileQrStatis() {
  if (process.env.QRIS_STATIS_PATH && fs.existsSync(process.env.QRIS_STATIS_PATH)) {
    return process.env.QRIS_STATIS_PATH;
  }
  for (const ext of ['jpg', 'jpeg', 'png']) {
    const f = path.join(DIR_QR_STATIS, `qris-statis.${ext}`);
    if (fs.existsSync(f)) return f;
  }
  return null;
}

// { file, merchant } berisi QR bernominal, atau null kalau gambar asalnya bukan QRIS yang terbaca
function buatQrNominal(fileStatis, jumlah, dirKeluar = DIR_QR_NOMINAL) {
  return inti.buatQrNominal(fileStatis, Math.round(Number(jumlah)), dirKeluar);
}

// Helper siap pakai untuk resto: mengembalikan { file, nominalTerisi, merchant } atau null kalau file QR belum ada
function siapkanQrResto(jumlah) {
  const asli = fileQrStatis();
  if (!asli) return null;
  const hasil = buatQrNominal(asli, jumlah, DIR_QR_NOMINAL);
  if (hasil) return { file: hasil.file, nominalTerisi: true, merchant: hasil.merchant };
  return { file: asli, nominalTerisi: false, merchant: '' };
}

module.exports = {
  DIR_QR_STATIS, DIR_QR_NOMINAL, fileQrStatis,
  crc16: inti.crc16,
  uraikan: inti.uraikan,
  denganNominal: inti.denganNominal,
  namaMerchant: inti.namaMerchant,
  bacaDariGambar: inti.bacaDariGambar,
  tulisPng: inti.tulisPng,
  buatQrNominal,
  siapkanQrResto,
};
