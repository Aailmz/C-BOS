// Halaman owner: stok bahan per cabang, serta resep dan harga bahan.
// Semua isi dari database WAJIB lewat esc().
const { rp } = require('../toko');
const { fmtJumlah } = require('../stok');
const { esc } = require('./grafik');
const { halaman, tabel, kotak, judulHalaman, tombol, angka, waktu, tgl } = require('./tampilan');

const rpTanda = (n) => (Math.round(n) < 0 ? `-${rp(-Math.round(n))}` : rp(Math.round(n)));
const BELUM_ASLI = '<b>Resep dan harga masih contoh.</b> Angka modalnya belum bisa dipakai untuk mengambil keputusan.';

function stok({ o, outletSemua, bulan, bahan, ringkas, catatan, contoh, csrf, info }) {
  const per = new Map(ringkas.map((x) => [x.bahan_id, x]));
  const jumlahkan = (k) => ringkas.reduce((s, x) => s + x[k], 0);
  const isi = (n) => (n ? fmtJumlah(n) : '-');
  const selisih = (n, teks) => (n < 0 ? `<span class="awas">${teks}</span>` : teks);
  const baris = bahan.map((b) => {
    const x = per.get(b.id) || { masuk: 0, pakai: 0, buang: 0, selisih: 0, selisih_rp: 0 };
    return [
      `${esc(b.nama)} <span class="redup">${esc(b.satuan)}</span>`,
      b.dihitung ? fmtJumlah(b.stok) : '<span class="redup">belum dihitung</span>',
      b.dihitung ? tgl(b.dihitung) : '-',
      isi(x.masuk), isi(x.pakai), isi(x.buang),
      x.selisih ? selisih(x.selisih, fmtJumlah(x.selisih)) : '-',
      x.selisih_rp ? selisih(x.selisih_rp, rpTanda(x.selisih_rp)) : '-',
    ];
  });
  return halaman({
    judul: 'Stok bahan', aktif: '/stok', csrf, info,
    isi: `${judulHalaman('Stok bahan', 'Terpakai dihitung dari resep untuk pesanan lunas. Selisih adalah hasil hitung kru dibanding catatan.', '<a href="/resep">Resep dan harga bahan</a>')}
${contoh ? `<p class="contoh">${BELUM_ASLI} <a href="/resep">Ganti di sini</a>.</p>` : ''}
<form class="saring" method="get" action="/stok">
<label>Cabang<select name="outlet">${outletSemua.map((x) => `<option value="${esc(x.kode)}"${x.kode === o.kode ? ' selected' : ''}>${esc(x.nama)}</option>`).join('')}</select></label>
<label>Bulan<input type="month" name="bulan" value="${esc(bulan)}"></label>
<button>Tampilkan</button></form>
${angka([
    ['Modal bahan terpakai', rpTanda(jumlahkan('pakai_rp'))],
    ['Bahan terbuang', rpTanda(jumlahkan('buang_rp'))],
    ['Selisih hitung', rpTanda(jumlahkan('selisih_rp')), 'minus berarti kurang dari catatan'],
  ])}
${kotak(`${esc(o.nama)}`, `${tabel(['Bahan', '>Stok sekarang', 'Dihitung', '>Masuk', '>Terpakai', '>Terbuang', '>Selisih', '>Selisih (Rp)'], baris, 'Belum ada bahan.')}
<p class="redup">Kru mengisi hitungan, barang datang, dan yang terbuang di layar /s/${esc(o.kode)}, tab Bahan. Hitungan pertama tiap bahan menjadi stok awal.</p>`)}
${kotak('Barang datang dan terbuang', tabel(['Waktu', 'Jenis', 'Bahan', '>Jumlah', 'Keterangan'], catatan.map((m) => [
    waktu(m.dibuat_at),
    m.jenis === 'MASUK' ? '<span class="cip info">masuk</span>' : '<span class="cip awas">terbuang</span>',
    esc(m.nama),
    `${fmtJumlah(Math.abs(m.qty))} ${esc(m.satuan)}`,
    `${esc(m.catatan || '')}${m.foto ? ` · <a href="/stok/foto?id=${m.id}">foto</a>` : ''}`,
  ]), 'Belum ada di bulan ini.'))}`,
  });
}

function resep({ menu, bahan, contoh, galat = [], pesan, csrf, info }) {
  const isianBahan = (awalan, b = {}) => [
    `<input name="${awalan}nama" value="${esc(b.nama || '')}" maxlength="40" aria-label="Nama bahan">`,
    `<input name="${awalan}satuan" value="${esc(b.satuan || '')}" maxlength="12" size="7" aria-label="Satuan">`,
    `<input name="${awalan}harga" value="${b.id ? fmtJumlah(b.harga) : ''}" inputmode="decimal" size="9" aria-label="Harga per satuan">`,
    b.id ? `<input type="checkbox" name="${awalan}aktif" value="1"${b.aktif ? ' checked' : ''} aria-label="Dipakai">` : '<span class="redup">baru</span>',
  ];
  return halaman({
    judul: 'Resep dan harga bahan', aktif: '/stok', csrf, info,
    isi: `${judulHalaman('Resep dan harga bahan', 'Modal per porsi dihitung dari takaran dikali harga bahan.', '<a href="/stok">Kembali ke stok</a>')}
${contoh ? `<div class="contoh">${BELUM_ASLI}${tombol('/resep/asli', csrf, 'Angkanya sudah asli, hilangkan peringatan')}</div>` : ''}
${pesan ? `<p class="buka">${esc(pesan)}</p>` : ''}${galat.map((g) => `<p class="awas">${esc(g)}</p>`).join('')}
${kotak('Modal per menu', tabel(['Menu', '>Harga jual', '>Perkiraan modal', '>Modal dari harga'], menu.map(({ m, modal, adaResep }) => [
    `<a href="/resep/menu?id=${esc(m.id)}">${esc(m.nama)}</a>`,
    rp(m.harga),
    adaResep ? rp(modal) : '<span class="awas">belum ada resep</span>',
    adaResep && m.harga ? `${Math.round((modal / m.harga) * 100)}%` : '-',
  ])))}
${kotak('Bahan', `<p class="redup">Harga per satuan. Barang datang yang diisi total harganya akan mengubah harga ini menjadi rata-rata. Bahan yang tidak dipakai lagi cukup dihilangkan centangnya.</p>
<form method="post" action="/resep/bahan"><input type="hidden" name="csrf" value="${csrf}">
${tabel(['Nama', 'Satuan', 'Harga per satuan (Rp)', 'Dipakai'], [...bahan.map((b) => isianBahan(`b${b.id}_`, b)), ...[0, 1, 2].map((i) => isianBahan(`n${i}_`))])}
<div class="baris"><button>Simpan bahan</button></div></form>`)}`,
  });
}

// bagian: [{ kunci, label, baris: [{ bahanId, qty (teks) }] }]
function resepMenu({ m, bagian, bahan, galat, csrf, info }) {
  const baris = (s, n, x = {}) => `<div class="resep-baris"><select name="bahan_${s}_${n}" aria-label="Bahan"><option value="">-</option>${bahan.map((b) => `<option value="${b.id}"${b.id === x.bahanId ? ' selected' : ''}>${esc(b.nama)} (${esc(b.satuan)})</option>`).join('')}</select>
<input name="qty_${s}_${n}" value="${esc(x.qty || '')}" inputmode="decimal" placeholder="takaran" aria-label="Takaran"></div>`;
  return halaman({
    judul: `Resep ${m.nama}`, aktif: '/stok', csrf, info,
    isi: `${judulHalaman(`Resep ${esc(m.nama)}`, 'Takaran untuk satu porsi. Kosongkan takaran untuk menghapus baris.', '<a href="/resep">Kembali</a>')}
${galat ? `<p class="awas">${esc(galat)}</p>` : ''}
<form method="post" action="/resep/menu"><input type="hidden" name="csrf" value="${csrf}"><input type="hidden" name="id" value="${esc(m.id)}">
${bagian.map((g, s) => kotak(esc(g.label), [...g.baris, {}, {}, {}].map((x, n) => baris(s, n, x)).join(''))).join('')}
<button>Simpan resep</button></form>
<p class="redup">Butuh lebih banyak baris? Simpan dulu, lalu muncul tiga baris kosong lagi.</p>`,
  });
}

module.exports = { stok, resep, resepMenu };
