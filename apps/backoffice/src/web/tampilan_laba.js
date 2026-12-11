// Halaman laba rugi untuk owner. Semua isi dari database WAJIB lewat esc().
const { rp } = require('../toko');
const { KATEGORI } = require('../biaya');
const { esc } = require('./grafik');
const { halaman, tabel, kotak, judulHalaman, angka } = require('./tampilan');

const rpTanda = (n) => (n < 0 ? `-${rp(-n)}` : rp(n));
const persen = (n, dari) => (dari ? `${Math.round((n / dari) * 100)}%` : '-');
const warna = (n) => (n < 0 ? `<span class="awas">${rpTanda(n)}</span>` : rpTanda(n));

// Hal yang membuat angkanya belum bisa dipercaya penuh. Diperiksa per cabang, supaya yang lengkap
// tidak menutupi yang belum.
function peringatan(x, cabang, namaOutlet, contoh) {
  const berjualan = cabang.filter((c) => c.penjualan);
  const nama = (daftar) => daftar.map((c) => esc(namaOutlet(c.outlet))).join(', ');
  const daftar = [];
  if (contoh) daftar.push('Resep dan harga bahan masih contoh, jadi modal dan labanya belum nyata. <a href="/resep">Ganti di sini</a>.');
  if (x.tanpaBahan) daftar.push(`${x.tanpaBahan} dari ${x.pesanan} pesanan tidak punya catatan bahan (sebelum ada resep, atau menunya belum diberi resep). Modalnya terhitung lebih kecil.`);
  const belumHitung = berjualan.filter((c) => !c.dihitung);
  if (belumHitung.length) daftar.push(`Belum ada hitung sisa bahan yang bisa dibandingkan di bulan ini, jadi bahan yang hilang belum terlihat: ${nama(belumHitung)}.`);
  for (const k of ['GAJI', 'SEWA']) {
    const belum = berjualan.filter((c) => !c.biaya[k]);
    if (belum.length) daftar.push(`Biaya ${KATEGORI[k].toLowerCase()} bulan ini belum dicatat: ${nama(belum)}. <a href="/biaya">Catat di menu Biaya</a>.`);
  }
  if (x.menunggu) daftar.push(`Ada biaya ${rp(x.menunggu)} yang menunggu persetujuan dan belum dikurangkan.`);
  return daftar.length ? `<div class="contoh"><b>Baca dulu:</b><ul>${daftar.map((d) => `<li>${d}</li>`).join('')}</ul></div>` : '';
}

function laba({ bulan, outletDipilih, total, cabang, outletSemua, namaOutlet, contoh, csrf, info }) {
  const kurang = (n) => (n ? rpTanda(-n) : rp(0));
  const baris = (label, nilai, bagian = '') => [label, nilai, bagian];
  const tebal = (label, n) => baris(`<b>${label}</b>`, `<b>${warna(n)}</b>`, persen(n, total.penjualan));
  const rincian = [
    baris('Penjualan (di luar pajak)', rp(total.penjualan), `${total.pesanan} pesanan`),
    baris('Modal bahan terpakai', kurang(total.modal), persen(total.modal, total.penjualan)),
    baris('Bahan terbuang', kurang(total.terbuang), persen(total.terbuang, total.penjualan)),
    baris(total.hilang < 0 ? 'Selisih stok (lebih dari catatan)' : 'Selisih stok (kurang dari catatan)', kurang(total.hilang), persen(total.hilang, total.penjualan)),
    ...(total.kiriman ? [baris(total.kiriman < 0 ? 'Selisih kiriman dapur pusat (lebih)' : 'Selisih kiriman dapur pusat (kurang)', kurang(total.kiriman), persen(total.kiriman, total.penjualan))] : []),
    tebal('Laba kotor', total.kotor),
    ...Object.entries(total.biaya).sort((a, b) => b[1] - a[1]).map(([k, n]) => baris(KATEGORI[k], kurang(n), persen(n, total.penjualan))),
    baris('Total biaya operasional', kurang(total.operasional), persen(total.operasional, total.penjualan)),
    tebal('Laba bersih', total.bersih),
  ];

  return halaman({
    judul: 'Laba rugi', aktif: '/laba', csrf, info,
    isi: `${judulHalaman('Laba rugi', 'Perkiraan untuk memantau cabang, bukan pembukuan akuntansi.')}
<form class="saring" method="get" action="/laba">
<label>Bulan<input type="month" name="bulan" value="${esc(bulan)}"></label>
<label>Cabang<select name="outlet"><option value="">Semua</option>${outletSemua.map((o) => `<option value="${esc(o.kode)}"${o.kode === outletDipilih ? ' selected' : ''}>${esc(o.nama)}</option>`).join('')}</select></label>
<button>Tampilkan</button></form>
${peringatan(total, outletDipilih ? cabang.filter((c) => c.outlet === outletDipilih) : cabang, namaOutlet, contoh)}
${angka([
    ['Penjualan', rp(total.penjualan), `${total.pesanan} pesanan`],
    ['Laba kotor', rpTanda(total.kotor), `${persen(total.kotor, total.penjualan)} dari penjualan`],
    ['Laba bersih', rpTanda(total.bersih), `${persen(total.bersih, total.penjualan)} dari penjualan`],
  ])}
${kotak(outletDipilih ? esc(namaOutlet(outletDipilih)) : 'Semua cabang', `${tabel(['Pos', '>Rupiah', '>Dari penjualan'], rincian)}
<p class="redup">Pajak terkumpul ${rp(total.pajak)} untuk disetor, tidak dihitung sebagai penjualan. Belanja bahan ${rp(total.belanja)} tidak dikurangkan karena modalnya sudah dihitung saat bahan terpakai.</p>`)}
${outletDipilih ? '' : kotak('Per cabang', tabel(['Cabang', '>Penjualan', '>Modal bahan', '>Terbuang dan selisih', '>Biaya operasional', '>Laba bersih', '>Margin'], [...cabang].sort((a, b) => b.bersih - a.bersih).map((c) => [
    `<a href="/laba?bulan=${esc(bulan)}&outlet=${esc(c.outlet)}">${esc(namaOutlet(c.outlet))}</a>`,
    rp(c.penjualan), rp(c.modal), rpTanda(c.terbuang + c.hilang + c.kiriman), rp(c.operasional), warna(c.bersih), persen(c.bersih, c.penjualan),
  ]), 'Belum ada catatan di bulan ini.'))}`,
  });
}

const PERINTAH_NOTEBOOK = [
  ['Video Overview', 'Buat video ringkas berbahasa Indonesia untuk owner restoran: tren penjualan dibanding periode sebelumnya, cabang terbaik dan terburuk, modal bahan tiap cabang, lonjakan biaya atau bahan terbuang, lalu tiga tindakan untuk periode depan. Pakai hanya angka dari sumber. Kalau datanya tidak ada, katakan tidak ada.'],
  ['Infographic', 'Buat infografik berbahasa Indonesia: penjualan, laba kotor, modal bahan dalam persen, tiga menu terlaris, pengeluaran terbesar, dan perbandingan cabang. Tulis juga peringatan yang ada di bagian Cara membaca.'],
  ['Tanya di chat', 'Dari sumber ini, cabang mana yang paling bocor (modal bahan, terbuang, selisih stok), dan seberapa jauh tiap cabang dari titik impas? Sebutkan angka yang jadi dasarnya.'],
];

function laporan({ daftar, otomatis, csrf, info }) {
  return halaman({
    judul: 'Laporan', aktif: '/laporan', csrf, info,
    isi: `${judulHalaman('Laporan untuk NotebookLM', 'File ringkasan yang diunggah sendiri ke NotebookLM. Lewat WhatsApp pusat: ketik "laporan".')}
<p class="contoh">${info.kantor
      ? 'File ini berisi angka keuangan. Unggah hanya ke akun Google milik sendiri. Nama dan nomor customer tidak ikut.'
      : 'File ini berisi angka keuangan dan teks komplain. Unggah hanya ke akun Google milik sendiri. Nama dan nomor customer tidak ikut, kecuali yang ditulis customer di dalam komplainnya.'}</p>
${kotak('Unduh', tabel(['Periode', 'Isi'], daftar.map(([jenis, label, tanggal]) => [`<a href="/laporan/unduh?jenis=${jenis}">${label}</a>`, esc(tanggal)])))}
${kotak('Contoh perintah di NotebookLM', PERINTAH_NOTEBOOK.map(([nama, teks]) => `<label>${nama}<textarea readonly rows="3">${esc(teks)}</textarea></label>`).join(''))}
<p class="redup">${otomatis.length ? `Dikirim otomatis ke WhatsApp pusat: ${esc(otomatis.join(', '))}.` : 'Pengiriman otomatis dimatikan.'} <a href="/pengaturan">Atur jadwal</a></p>`,
  });
}

module.exports = { laba, laporan };
