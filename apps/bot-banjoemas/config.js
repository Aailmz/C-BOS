// Konfigurasi bisnis yang dibaca dari data_menu/info_resto.json (bisa diedit pemilik, tanpa restart):
// pajak, jam operasional + last order, info resto lengkap, live music, Ruang Meeting Cablaka, aturan reservasi, menu margin.
// Nomor official restoran dan rekening DP dibaca dari .env (RESTO_NOMOR_OFFICIAL, BOOKING_DP_BANK, BOOKING_DP_REKENING, BOOKING_DP_ATAS_NAMA).
const fs = require('fs');
const path = require('path');
const { ZONA_BOT, parseJam, formatJam, rp, hariOperasional } = require('./format');

// File data dibaca dari data_menu/ (milik pemilik, diedit di VPS). Kalau belum ada di sana, dipakai salinan bawaan
// di data_default/ (ikut git), jadi fitur tidak diam-diam mati kalau file lupa dikirim ke VPS.
function jalurData(nama) {
  const utama = path.join(__dirname, 'data_menu', nama);
  if (fs.existsSync(utama)) return utama;
  return path.join(__dirname, 'data_default', nama);
}
const FILE_INFO = () => jalurData('info_resto.json');
const FILE_KUIS = () => jalurData('kuis.json');

const cache = new Map(); // path -> { mtime, data }

const rusak = new Map(); // path -> { pesan, dilaporkan }

// File yang rusak (salah ketik saat diedit) tidak boleh membuat info hilang: pakai isi terakhir yang benar,
// kalau belum pernah terbaca pakai salinan bawaan di data_default/.
function bacaJson(file, cadangan) {
  try {
    const mtime = fs.statSync(file).mtimeMs;
    const lama = cache.get(file);
    if (lama && lama.mtime === mtime) return lama.data;
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    cache.set(file, { mtime, data });
    rusak.delete(file);
    return data;
  } catch (err) {
    if (rusak.get(file)?.pesan !== err.message) {
      console.error(`⚠️  ${path.basename(file)} tidak terbaca: ${err.message}`);
      rusak.set(file, { pesan: err.message, dilaporkan: false });
    }
    if (cache.has(file)) return cache.get(file).data;
    try {
      return JSON.parse(fs.readFileSync(path.join(__dirname, 'data_default', path.basename(file)), 'utf8'));
    } catch {
      return cadangan;
    }
  }
}

// File data yang rusak dan belum diberitahukan ke kasir (sekali per kesalahan)
function masalahDataBaru() {
  const daftar = [];
  for (const [file, m] of rusak) {
    if (m.dilaporkan) continue;
    m.dilaporkan = true;
    daftar.push(`${path.basename(file)}: ${m.pesan}`);
  }
  return daftar;
}

const INFO_CADANGAN = {
  nama_ai: 'Kang Bawor',
  nama_resto: 'The Banjoemas Resto & Cafe',
  pajak: { ppn_persen: 10 },
  jam_operasional: [
    { label: 'Minggu - Kamis', hari: [0, 1, 2, 3, 4], buka: '10:00', tutup: '23:00', last_order: '22:30' },
    { label: 'Jumat & Sabtu', hari: [5, 6], buka: '10:00', tutup: '24:00', last_order: '23:30' },
  ],
  menu_margin: [],
  timeout_meja_jam: 3,
  pengingat_qr_menit: 3,
};

function info() { return bacaJson(FILE_INFO(), INFO_CADANGAN); }
function kuis() { return bacaJson(FILE_KUIS(), { soal: [], soal_per_ronde: 5 }); }

// ---------- PENGATURAN PERILAKU ----------
// Semua opsional di info_resto.json; env dipakai untuk uji coba.
function angkaPengaturan(env, kunci, bawaan) {
  const v = Number(process.env[env] ?? info()[kunci] ?? bawaan);
  return Number.isFinite(v) && v >= 0 ? v : bawaan;
}

function pengaturan() {
  return {
    mejaBersama: info().meja_bersama !== false,          // beberapa nomor WA boleh memakai meja yang sama
    tandaiDibaca: info().tandai_dibaca !== false,        // centang biru untuk chat yang diproses bot
    eskalasiBatasMenit: angkaPengaturan('ESKALASI_BATAS_MENIT', 'eskalasi_batas_menit', 120), // 0 = tidak pernah aktif sendiri
    jedaGabungMs: angkaPengaturan('JEDA_GABUNG_MS', 'jeda_gabung_ms', 2500),                  // 0 = tiap chat langsung diproses
    broadcastJedaMs: angkaPengaturan('BROADCAST_JEDA_MS', 'broadcast_jeda_ms', 3000),
    konfirmasiTiketMenit: angkaPengaturan('KONFIRMASI_TIKET_MENIT', 'konfirmasi_tiket_menit', 3), // 0 = tanpa konfirmasi tiket
    pesanSusulanMenit: angkaPengaturan('PESAN_SUSULAN_MENIT', 'pesan_susulan_menit', 30),         // batas umur chat susulan yang masih dibalas
    // Batas pesan per nomor customer (kasir dan nomor back office tidak dibatasi). 0 = tanpa batas.
    batasPesan5Menit: angkaPengaturan('BATAS_PESAN_5_MENIT', 'batas_pesan_5_menit', 20),
    batasPesanHarian: angkaPengaturan('BATAS_PESAN_HARIAN', 'batas_pesan_harian', 300),
    rekapHarianJam: process.env.REKAP_HARIAN_JAM ?? info().rekap_harian_jam ?? 'otomatis',       // 'otomatis' (jam tutup resto) | 'HH:MM' | 'off'
  };
}

// ---------- PAJAK ----------
function ppnPersen() { return Number(info().pajak?.ppn_persen ?? 10); }

// Subtotal (harga menu) -> { subtotal, ppn, grandTotal }. PPN dibulatkan ke rupiah terdekat (457.000 -> 45.700).
function hitungTagihan(subtotal) {
  const s = Number(subtotal) || 0;
  const ppn = Math.round((s * ppnPersen()) / 100);
  return { subtotal: s, ppn, grandTotal: s + ppn };
}

// Harga/selisih menu -> nominal yang benar-benar ditagih/dikembalikan ke customer (sudah + PPN)
function denganPpn(n) { return hitungTagihan(n).grandTotal; }

// ---------- JAM OPERASIONAL ----------
const HARI_PENDEK = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const NAMA_HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];

function hariDanMenit(d = new Date()) {
  const hari = HARI_PENDEK[d.toLocaleDateString('en-US', { timeZone: ZONA_BOT, weekday: 'short' })];
  const [h, m] = d.toLocaleTimeString('en-GB', { timeZone: ZONA_BOT, hour12: false, hour: '2-digit', minute: '2-digit' }).split(':').map(Number);
  return { hari, menit: (h % 24) * 60 + m };
}

// "24:00" -> 1440 (parseJam menolak jam 24)
function menitDariJam(teks) {
  if (String(teks).trim() === '24:00') return 1440;
  return parseJam(teks);
}

function jadwalHari(hari) {
  return (info().jam_operasional || []).find((j) => j.hari.includes(hari)) || null;
}

// Cek apakah sudah waktunya mengirim rekap harian untuk hari operasional saat ini.
// Menit dihitung relatif terhadap hari operasional (05:00 = 300 .. 23:59 = 1439, 00:00 = 1440 .. 04:59 = 1739),
// supaya jam tutup "24:00" di Jumat & Sabtu tetap terbaca tepat pukul 00:00 di hari operasional yang sama.
function waktunyaRekapHarian(d = new Date()) {
  const setelan = pengaturan().rekapHarianJam;
  if (setelan === false || String(setelan).toLowerCase() === 'off' || String(setelan).trim() === '') return null;

  const hariOp = hariOperasional(d);
  const { menit } = hariDanMenit(d);
  const menitOp = menit < 5 * 60 ? menit + 1440 : menit;

  let target;
  if (String(setelan).toLowerCase() === 'otomatis') {
    const hariIdx = new Date(`${hariOp}T12:00:00Z`).getUTCDay();
    const j = jadwalHari(hariIdx);
    if (!j?.tutup) return null;
    target = menitDariJam(j.tutup);
  } else {
    target = menitDariJam(setelan);
    if (target === null) return null;
    if (target < 5 * 60) target += 1440;
  }

  return menitOp >= target ? hariOp : null;
}

const fmtJam = (teks) => String(teks).replace(':', '.');

// Status buka untuk saat ini. bisaPesan = buka dan belum lewat last order.
// BOT_PAKSA_BUKA=1 di .env mematikan pembatasan (untuk uji coba di luar jam).
function statusBuka(d = new Date()) {
  const { hari, menit } = hariDanMenit(d);
  const j = jadwalHari(hari);
  if (!j) return { buka: false, bisaPesan: false, alasan: 'TUTUP', jadwal: null, hari, pesan: 'Hari ini resto tidak beroperasi.' };

  const buka = menitDariJam(j.buka);
  const tutup = menitDariJam(j.tutup);
  const lo = menitDariJam(j.last_order);
  const ringkas = `${fmtJam(j.buka)}-${fmtJam(j.tutup)} (last order ${fmtJam(j.last_order)})`;

  if (process.env.BOT_PAKSA_BUKA === '1') return { buka: true, bisaPesan: true, alasan: null, jadwal: j, hari, pesan: '' };

  if (menit < buka) {
    return { buka: false, bisaPesan: false, alasan: 'BELUM_BUKA', jadwal: j, hari, pesan: `Resto belum buka. Hari ini (${NAMA_HARI[hari]}) buka jam ${fmtJam(j.buka)}, last order ${fmtJam(j.last_order)}.` };
  }
  if (menit >= tutup) {
    return { buka: false, bisaPesan: false, alasan: 'TUTUP', jadwal: j, hari, pesan: `Resto sudah tutup. Hari ini (${NAMA_HARI[hari]}) buka ${ringkas}.` };
  }
  if (menit > lo) {
    return { buka: true, bisaPesan: false, alasan: 'LEWAT_LO', jadwal: j, hari, pesan: `Last order hari ini jam ${fmtJam(j.last_order)}, jadi pesanan baru sudah tidak bisa diterima. Resto tutup jam ${fmtJam(j.tutup)}.` };
  }
  return { buka: true, bisaPesan: true, alasan: null, jadwal: j, hari, pesan: '' };
}

// Sebelum jam buka: pesanan tetap boleh dicatat (ditahan), diteruskan ke dapur setelah resto buka.
// Sesudah last order / tutup tidak termasuk: pesanan baru tetap ditolak.
const belumBuka = (s = statusBuka()) => s.alasan === 'BELUM_BUKA';

function teksInfoBelumBuka(s = statusBuka()) {
  return `Info dulu ya Mas/Mbak, resto belum buka. Hari ini (${NAMA_HARI[s.hari]}) buka jam ${fmtJam(s.jadwal.buka)}, last order ${fmtJam(s.jadwal.last_order)}. Pesanan tetap bisa kucatat sekarang, nanti begitu resto buka aku chat lagi buat lanjut ke pembayaran 🙏`;
}

// Jam kedatangan pre-order (menit sejak tengah malam) harus di antara jam buka dan last order hari ini.
// Return: teks alasan penolakan, atau null kalau boleh.
function alasanJamDitolak(menit) {
  if (process.env.BOT_PAKSA_BUKA === '1') return null;
  const j = jadwalHari(hariDanMenit().hari);
  if (!j) return 'Hari ini resto tidak beroperasi.';
  if (menit < menitDariJam(j.buka) || menit > menitDariJam(j.last_order)) {
    return `Jam itu di luar jam pesan hari ini (${fmtJam(j.buka)} sampai last order ${fmtJam(j.last_order)}).`;
  }
  return null;
}

function teksJamOperasional() {
  return (info().jam_operasional || [])
    .map((j) => `${j.label}: ${fmtJam(j.buka)}-${fmtJam(j.tutup)} (last order ${fmtJam(j.last_order)})`)
    .join('\n');
}

function teksLiveMusic() {
  const lm = info().live_music || [];
  if (lm.length === 0) return 'Belum ada jadwal live music.';
  return lm.map((l) => `${l.label}: ${fmtJam(l.mulai)}-${fmtJam(l.selesai)}`).join('\n');
}

// ---------- RESERVASI ----------
// Customer memilih tempat (dibantu Kang Bawor lewat percakapan, bukan aturan kaku):
//   MEJA    -> booking meja lewat Kang Bawor, tanpa DP (1 meja = 4-5 pax)
//   CABLAKA -> Ruang Meeting Cablaka lantai 2, TIDAK ada minimum pax, maksimal 30 pax, wajib DP via transfer rekening
//   > 30 pax -> tidak diproses Kang Bawor; diarahkan ke nomor official restoran (manager yang menangani)
function aturanReservasi() {
  const r = info().reservasi || {};
  return {
    maksCablaka: Number(r.maks_pax_cablaka ?? 30),
    paxPerMejaMin: Number(r.pax_per_meja_min ?? 4),
    paxPerMejaMaks: Number(r.pax_per_meja_maks ?? 5),
  };
}

// jenisPilihan: 'meja' | 'cablaka' | undefined. Hasil: 'HANDOFF' (> 30 pax), 'MEJA', 'CABLAKA', atau null (belum dipilih).
function jenisReservasi(pax, jenisPilihan) {
  if (Number(pax) > aturanReservasi().maksCablaka) return 'HANDOFF';
  if (jenisPilihan === 'cablaka') return 'CABLAKA';
  if (jenisPilihan === 'meja') return 'MEJA';
  return null;
}

// Estimasi jumlah meja yang dibutuhkan: pax / 5 (longgar) sampai pax / 4 (rapat)
function estimasiMeja(pax) {
  const a = aturanReservasi();
  const n = Number(pax) || 0;
  return { min: Math.ceil(n / a.paxPerMejaMaks), maks: Math.ceil(n / a.paxPerMejaMin) };
}

// Nomor official restoran (untuk reservasi > 30 pax) dan rekening DP Cablaka dibaca dari .env.
// Nilai bawaan di bawah DUMMY: ganti lewat .env sebelum dipakai customer sungguhan.
const DUMMY_OFFICIAL = '08xx-xxxx-xxxx (DUMMY, isi RESTO_NOMOR_OFFICIAL di .env)';
function nomorOfficial() {
  return process.env.RESTO_NOMOR_OFFICIAL || DUMMY_OFFICIAL;
}

function rekeningDp() {
  return {
    bank: process.env.BOOKING_DP_BANK || 'Mandiri',
    nomor: process.env.BOOKING_DP_REKENING || '0000000000 (DUMMY, isi BOOKING_DP_REKENING di .env)',
    atasNama: process.env.BOOKING_DP_ATAS_NAMA || 'DUMMY (isi BOOKING_DP_ATAS_NAMA di .env)',
  };
}

// Peringatan sekali di log kalau nilai ENV masih kosong/dummy, supaya tidak terlewat sebelum produksi.
function cekEnvReservasi() {
  const kurang = ['RESTO_NOMOR_OFFICIAL', 'BOOKING_DP_REKENING', 'BOOKING_DP_ATAS_NAMA'].filter((k) => !process.env[k]);
  if (kurang.length) console.warn(`⚠️  .env belum diisi: ${kurang.join(', ')} (reservasi memakai nilai DUMMY).`);
}

function teksRekeningDp(nominal) {
  const r = rekeningDp();
  return [
    `DP ${rp(nominal)} ditransfer ke:`,
    `${r.bank} ${r.nomor}`,
    `a.n. ${r.atasNama}`,
  ].join('\n');
}

// ---------- INFO LENGKAP (dikirim apa adanya ke customer) ----------
function teksRuangVip() {
  const v = info().ruang_vip;
  if (!v) return '';
  return [
    `${v.nama}`,
    `Kapasitas ${v.kapasitas}.`,
    `Gratis pemakaian ${v.gratis_jam} jam dengan minimum order ${rp(v.minimum_spend)}.`,
    v.deposit_catatan || `DP ${rp(v.deposit)} ditransfer ke rekening restoran.`,
    'Fasilitas:',
    ...(v.fasilitas || []).map((f, i) => `${i + 1}. ${f}`),
  ].join('\n');
}

function teksReservasi() {
  const a = aturanReservasi();
  const v = info().ruang_vip || {};
  return [
    'Reservasi bisa lewat Kang Bawor, ada dua pilihan tempat:',
    `1. Booking meja (1 meja muat ${a.paxPerMejaMin}-${a.paxPerMejaMaks} pax), tanpa DP.`,
    `2. Ruang Meeting Cablaka (lantai 2), tidak ada minimum pax, maksimal ${a.maksCablaka} pax. Pakai DP ${rp(v.deposit ?? 400000)} lewat transfer rekening.`,
    `Lebih dari ${a.maksCablaka} pax ditangani manager, hubungi nomor official restoran ${nomorOfficial()}.`,
    'Cukup sebutkan tanggal, jam, jumlah pax, dan area smoking atau non smoking.',
  ].join('\n');
}

// Reservasi > 30 pax (termasuk booking seluruh resto): Kang Bawor tidak memproses, diarahkan ke nomor official.
function teksFullBooking() {
  const a = aturanReservasi();
  return `Untuk reservasi lebih dari ${a.maksCablaka} pax (termasuk booking seluruh resto), Cablaka maksimal ${a.maksCablaka} pax jadi ditangani langsung oleh manager. Boleh hubungi nomor official restoran: ${nomorOfficial()}.`;
}

function teksInfoLengkap() {
  const i = info();
  const a = aturanReservasi();
  const bagian = [
    `${i.nama_resto}`,
    `Alamat: ${i.alamat}`,
    `Reservasi: ${i.telepon_reservasi} | Instagram ${i.instagram}`,
    '',
    'Jam buka:',
    teksJamOperasional(),
    'Harga menu belum termasuk PPN 10%, tanpa service charge.',
    '',
    `Kapasitas ${i.kapasitas_seat} seat (1 meja ${a.paxPerMejaMin}-${a.paxPerMejaMaks} pax).`,
    '',
    'Live music:',
    teksLiveMusic(),
    '',
    'Ruang Meeting Cablaka:',
    teksRuangVip(),
    '',
    teksReservasi(),
    '',
    'Pembayaran: bisa bayar di depan lewat QRIS di chat (nominal otomatis, dimasak setelah dikonfirmasi kasir), atau bayar di belakang (open bill, saat minta bill dikirim QRIS total gabungan atau bisa bayar ke waiter di meja).',
  ];
  return bagian.join('\n');
}

const namaAi = () => info().nama_ai || 'Kang Bawor';
const menuMargin = () => info().menu_margin || [];

module.exports = {
  jalurData, info, kuis, ppnPersen, hitungTagihan, denganPpn,
  statusBuka, belumBuka, teksInfoBelumBuka, teksJamOperasional, teksLiveMusic, teksRuangVip, teksFullBooking, teksInfoLengkap, teksReservasi,
  aturanReservasi, jenisReservasi, estimasiMeja, nomorOfficial, rekeningDp, teksRekeningDp, cekEnvReservasi,
  namaAi, menuMargin, NAMA_HARI, fmtJam, menitDariJam, formatJam,
  pengaturan, alasanJamDitolak, masalahDataBaru, waktunyaRekapHarian,
};
