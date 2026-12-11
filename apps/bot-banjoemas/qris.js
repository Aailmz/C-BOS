// QRIS statis resto diisi nominal pesanan, supaya customer tidak mengetik angka sendiri.
// Ini mengubah isi QR di sisi kita, bukan QRIS dinamis resmi dari penyedia: tidak ada kabar otomatis
// bahwa uangnya masuk. Pesanan tetap lunas hanya lewat konfirmasi kasir.
// Gambar yang tidak terbaca sebagai QRIS dibiarkan, dan pemanggil mengirim gambar aslinya.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const jsQR = require('jsqr');
const jpeg = require('jpeg-js');
const QRCode = require('qrcode');
const { PNG } = require('pngjs');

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

// CRC-16/CCITT-FALSE, sesuai standar EMVCo yang dipakai QRIS
function crc16(teks) {
  let crc = 0xffff;
  for (const byte of Buffer.from(teks, 'utf8')) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

const bagian = (tag, nilai) => `${tag}${String(nilai.length).padStart(2, '0')}${nilai}`;

// Isi QRIS sebagai daftar [tag, nilai]. null kalau bukan QRIS yang utuh.
function uraikan(payload) {
  if (typeof payload !== 'string' || !payload.startsWith('000201') || payload.slice(-8, -4) !== '6304') return null;
  if (crc16(payload.slice(0, -4)) !== payload.slice(-4).toUpperCase()) return null;
  const hasil = [];
  for (let i = 0; i < payload.length;) {
    const kepala = /^(\d{2})(\d{2})/.exec(payload.slice(i, i + 4));
    if (!kepala) return null;
    const akhir = i + 4 + Number(kepala[2]);
    if (akhir > payload.length) return null;
    hasil.push([kepala[1], payload.slice(i + 4, akhir)]);
    i = akhir;
  }
  return hasil;
}

const namaMerchant = (payload) => uraikan(payload)?.find(([tag]) => tag === '59')?.[1].trim() || '';

// Tag 01 jadi "12" (sekali pakai), tag 54 diisi nominal, CRC dihitung ulang
function denganNominal(payload, jumlah) {
  const isi = uraikan(payload);
  if (!isi || !Number.isInteger(jumlah) || jumlah <= 0) return null;
  const baru = isi.filter(([tag]) => !['54', '63'].includes(tag)).map(([tag, nilai]) => [tag, tag === '01' ? '12' : nilai]);
  // Urutan tag naik: nominal diletakkan sebelum kode negara (58)
  const posisi = baru.findIndex(([tag]) => Number(tag) > 54);
  baru.splice(posisi < 0 ? baru.length : posisi, 0, ['54', String(jumlah)]);
  const badan = `${baru.map(([tag, nilai]) => bagian(tag, nilai)).join('')}6304`;
  return badan + crc16(badan);
}

function bacaPiksel(buf) {
  if (buf[0] === 0x89 && buf[1] === 0x50) return PNG.sync.read(buf);
  return jpeg.decode(buf, { useTArray: true, maxMemoryUsageInMB: 256 });
}

function perkecil({ data, width, height }, faktor) {
  const w = Math.floor(width / faktor);
  const h = Math.floor(height / faktor);
  const kecil = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const asal = (y * faktor * width + x * faktor) * 4;
      kecil.set(data.subarray(asal, asal + 4), (y * w + x) * 4);
    }
  }
  return { data: kecil, width: w, height: h };
}

function decode(buf) {
  const gambar = bacaPiksel(buf);
  // Foto beresolusi besar sering baru terbaca sesudah diperkecil
  for (const faktor of [1, 2, 3, 4]) {
    const { data, width, height } = faktor === 1 ? gambar : perkecil(gambar, faktor);
    if (width < 100 || height < 100) break;
    const hasil = jsQR(new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), width, height);
    if (hasil) return hasil.data;
  }
  return null;
}

const ingatan = new Map(); // file -> { cap, payload }

// Isi QRIS dari file gambar, atau null. Hasilnya diingat sampai filenya diganti.
function bacaDariGambar(file) {
  try {
    const { mtimeMs, size } = fs.statSync(file);
    const cap = `${mtimeMs}:${size}`;
    if (ingatan.get(file)?.cap === cap) return ingatan.get(file).payload;
    let payload = null;
    try {
      const isi = decode(fs.readFileSync(file));
      if (isi && uraikan(isi)) payload = isi;
    } catch {
      // gambar rusak atau bukan gambar: diperlakukan sebagai tidak terbaca
    }
    ingatan.set(file, { cap, payload });
    return payload;
  } catch {
    return null;
  }
}

function tulisPng(teks, file, skala = 8, tepi = 4) {
  const { size, data } = QRCode.create(teks, { errorCorrectionLevel: 'M' }).modules;
  const sisi = (size + tepi * 2) * skala;
  const png = new PNG({ width: sisi, height: sisi });
  png.data.fill(0xff);
  for (let y = 0; y < size * skala; y++) {
    for (let x = 0; x < size * skala; x++) {
      if (!data[Math.floor(y / skala) * size + Math.floor(x / skala)]) continue;
      const i = ((y + tepi * skala) * sisi + x + tepi * skala) * 4;
      png.data.fill(0, i, i + 3);
    }
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, PNG.sync.write(png));
}

// { file, merchant } berisi QR bernominal, atau null kalau gambar asalnya bukan QRIS yang terbaca
function buatQrNominal(fileStatis, jumlah, dirKeluar = DIR_QR_NOMINAL) {
  const asal = bacaDariGambar(fileStatis);
  const nominalBulat = Math.round(Number(jumlah));
  const payload = asal && denganNominal(asal, nominalBulat);
  if (!payload) return null;
  const sidik = crypto.createHash('sha1').update(payload).digest('hex').slice(0, 16);
  const file = path.join(dirKeluar, `${sidik}.png`);
  try {
    if (!fs.existsSync(file)) tulisPng(payload, file);
  } catch (err) {
    console.warn('⚠️  QR bernominal gagal dibuat, QR asli yang dikirim:', err.message);
    return null;
  }
  return { file, merchant: namaMerchant(asal) };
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
  crc16, uraikan, denganNominal, namaMerchant, bacaDariGambar, tulisPng, buatQrNominal, siapkanQrResto,
};
