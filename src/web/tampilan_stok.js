// Halaman owner: stok bahan per cabang, serta resep dan harga bahan.
// Semua isi dari database WAJIB lewat esc().
const { rp } = require('../toko');
const { fmtJumlah } = require('../stok');
const { esc } = require('./grafik');
const { halaman, tabel, kotak, judulHalaman, tombol, angka, waktu, tgl } = require('./tampilan');

const rpTanda = (n) => (Math.round(n) < 0 ? `-${rp(-Math.round(n))}` : rp(Math.round(n)));
const BELUM_ASLI = '<b>Resep dan harga masih contoh.</b> Angka modalnya belum bisa dipakai untuk mengambil keputusan.';

const kotakMenipis = (o, menipis, kantor) => kotak(kantor ? 'Perlu dibeli' : 'Perlu dibeli atau dikirim', `${tabel(['Bahan', '>Sisa', '>Rata-rata pakai per hari', '>Cukup untuk', ''], menipis.map((b) => [
  esc(b.nama),
  `<span class="awas">${fmtJumlah(b.stok)} ${esc(b.satuan)}</span>`,
  b.rata ? fmtJumlah(b.rata) : '-',
  b.hariLagi === null ? '-' : `±${b.hariLagi} hari`,
  b.dikirim ? `<span class="cip info">dikirim ${fmtJumlah(b.dikirim)}</span>` : '',
]), 'Tidak ada yang menipis menurut catatan.')}
<p class="redup">Muncul kalau sisa tidak lebih dari batas minimum, atau tanpa batas minimum, tinggal cukup kira-kira 2 hari. Bahan yang belum pernah dihitung tidak muncul. <a href="/resep">Atur minimum</a>${kantor ? '' : ` · <a href="/kiriman?outlet=${esc(o.kode)}">Kirim dari dapur pusat</a>`}</p>`);

function stok({ o, outletSemua, bulan, bahan, menipis, ringkas, catatan, contoh, csrf, info }) {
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
    isi: `${judulHalaman('Stok bahan', 'Terpakai dihitung dari resep untuk pesanan lunas. Selisih adalah hasil hitung kru dibanding catatan.', '<a class="tombol-tautan" href="/resep">Resep dan harga bahan</a>')}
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
${kotakMenipis(o, menipis, info.kantor)}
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
    `<input name="${awalan}minimum" value="${b.minimum ? fmtJumlah(b.minimum) : ''}" inputmode="decimal" size="7" placeholder="otomatis" aria-label="Batas minimum">`,
    b.id ? `<input type="checkbox" name="${awalan}aktif" value="1"${b.aktif ? ' checked' : ''} aria-label="Dipakai">` : '<span class="redup">baru</span>',
  ];
  return halaman({
    judul: 'Resep dan harga bahan', aktif: '/stok', csrf, info,
    isi: `${judulHalaman('Resep dan harga bahan', 'Modal per porsi dihitung dari takaran dikali harga bahan.', '<a class="tombol-tautan" href="/stok">&larr; Kembali ke stok</a>')}
${contoh ? `<div class="contoh">${BELUM_ASLI}${tombol('/resep/asli', csrf, 'Angkanya sudah asli, hilangkan peringatan')}</div>` : ''}
${pesan ? `<p class="buka">${esc(pesan)}</p>` : ''}${galat.map((g) => `<p class="awas">${esc(g)}</p>`).join('')}
${kotak('Modal per menu', tabel(['Menu', '>Harga jual', '>Perkiraan modal', '>Modal dari harga'], menu.map(({ m, modal, adaResep }) => [
    `<a href="/resep/menu?id=${esc(m.id)}">${esc(m.nama)}</a>`,
    rp(m.harga),
    adaResep ? rp(modal) : '<span class="awas">belum ada resep</span>',
    adaResep && m.harga ? `${Math.round((modal / m.harga) * 100)}%` : '-',
  ])))}
${kotak('Bahan', `<p class="redup">Harga per satuan. Barang datang yang diisi total harganya akan mengubah harga ini menjadi rata-rata. Bahan yang tidak dipakai lagi cukup dihilangkan centangnya. Minimum: kalau sisa tinggal segitu, masuk daftar menipis; kosong berarti dihitung dari pemakaian.</p>
<form method="post" action="/resep/bahan"><input type="hidden" name="csrf" value="${csrf}">
${tabel(['Nama', 'Satuan', 'Harga per satuan (Rp)', 'Minimum', 'Dipakai'],[...bahan.map((b) => isianBahan(`b${b.id}_`, b)), ...[0, 1, 2].map((i) => isianBahan(`n${i}_`))])}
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

const STATUS_KIRIMAN = { DIKIRIM: ['tunggu', 'di jalan'], DITERIMA: ['baik', 'diterima'], DIBATALKAN: ['netral', 'dibatalkan'] };

const isiKiriman = (k) => k.item.map((i) => {
  const beda = i.diterima !== null && Math.abs(i.diterima - i.dikirim) > 0.0001;
  const hasil = beda ? ` <span class="awas">diterima ${fmtJumlah(i.diterima)}</span>` : '';
  return `${esc(i.nama)} ${fmtJumlah(i.dikirim)} ${esc(i.satuan)}${hasil}`;
}).join('<br>');

// menipis: Set id bahan yang menipis di cabang yang dipilih
function kiriman({ outletSemua, outlet, bahan, menipis, daftar, namaOutlet, isian = {}, catatan = '', kunci, galat, pesan, csrf, info }) {
  const statusnya = (k) => {
    const [kelas, label] = STATUS_KIRIMAN[k.status];
    return `<span class="cip ${kelas}">${label}</span>${k.diterima_at ? `<br><span class="redup">${waktu(k.diterima_at)}</span>` : ''}`;
  };
  return halaman({
    judul: 'Kiriman dapur pusat', aktif: '/kiriman', csrf, info,
    isi: `${judulHalaman('Kiriman dapur pusat', 'Isi yang dikirim. Stok cabang bertambah sesudah kru menghitung dan mengonfirmasinya.')}
${pesan ? `<p class="buka">${esc(pesan)}</p>` : ''}${galat ? `<p class="awas">${esc(galat)}</p>` : ''}
${kotak('Kirim bahan', `<form method="post" action="/kiriman/kirim"><input type="hidden" name="csrf" value="${csrf}"><input type="hidden" name="kunci" value="${esc(kunci)}">
<div class="saring"><label>Cabang tujuan<select name="outlet" required><option value="">Pilih</option>${outletSemua.map((o) => `<option value="${esc(o.kode)}"${o.kode === outlet ? ' selected' : ''}>${esc(o.nama)}</option>`).join('')}</select></label>
<label>Catatan (boleh kosong)<input name="catatan" maxlength="200" value="${esc(catatan)}"></label></div>
${bahan.map((b) => `<label class="hitung"><span>${esc(b.nama)} <small>${esc(b.satuan)}${menipis.has(b.id) ? ' · <span class="awas">menipis</span>' : ''}</small></span><input name="k_${b.id}" inputmode="decimal" autocomplete="off" value="${esc(isian[b.id] || '')}"></label>`).join('')}
<div class="baris"><button>Catat kiriman</button></div></form>`)}
${kotak('Riwayat', tabel(['No', 'Dikirim', 'Cabang', 'Isi', 'Status', ''], daftar.map((k) => [
    `#${String(k.id).padStart(3, '0')}`,
    tgl(k.tanggal),
    esc(namaOutlet(k.outlet)),
    `${isiKiriman(k)}${k.catatan ? `<br><span class="redup">${esc(k.catatan)}</span>` : ''}`,
    statusnya(k),
    k.status === 'DIKIRIM' ? tombol('/kiriman/batalkan', csrf, 'Batalkan', `<input type="hidden" name="id" value="${k.id}">`) : '',
  ]), 'Belum ada kiriman.'))}`,
  });
}

module.exports = { stok, resep, resepMenu, kiriman };
