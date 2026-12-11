// Modul keahlian asisten owner: pedoman cara berpikir (akuntansi, marketing, bisnis, laporan) sebagai berkas
// markdown milik C-BOS, bukan milik penyedia AI. Jadi sama untuk model apa pun, dan bisa ditinjau owner sebagai teks biasa.
// Isinya bukan data restoran; angka tetap hanya dari DATA dan tool.
const fs = require('node:fs');
const path = require('node:path');

const DAFTAR = [
  { nama: 'akuntansi', ringkas: 'food cost, margin, laba, titik impas, membaca selisih stok dan biaya' },
  { nama: 'marketing', ringkas: 'promo yang dihitung, bundling, draf konten dan pesan WhatsApp, mengukur hasil' },
  { nama: 'bisnis', ringkas: 'mendiagnosis masalah, menu dan harga, operasional, tim, membuka cabang' },
  { nama: 'laporan', ringkas: 'isi laporan C-BOS dan cara menyusun ringkasan untuk owner' },
];

function muatKeahlian(dir = path.join(__dirname, 'keahlian')) {
  const isi = new Map(DAFTAR.map((k) => [k.nama, fs.readFileSync(path.join(dir, `${k.nama}.md`), 'utf8').trim()]));
  return {
    daftar: DAFTAR,
    nama: DAFTAR.map((k) => k.nama),
    ada: (nama) => isi.has(nama),
    baca: (nama) => isi.get(nama),
  };
}

module.exports = { muatKeahlian, DAFTAR };
