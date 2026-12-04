// HTML dashboard pusat, dirender di server tanpa JavaScript. Semua isi dari database WAJIB lewat esc().
const { rp, kode, LABEL_STATUS } = require('../toko');

const esc = (x) => String(x ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const WAKTU = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const waktu = (iso) => (iso ? WAKTU.format(new Date(iso)) : '');

const CSS = `
:root{--garis:#e6e2d8;--redup:#6b665c;--kuning:#f5c400;--merah:#b3261e;--hijau:#1b7f3b}
*{box-sizing:border-box}
body{margin:0;font:15px/1.5 system-ui,sans-serif;background:#faf8f2;color:#1f1d19}
header{background:#1f1d19;color:#fff;padding:10px 16px;display:flex;gap:18px;align-items:center;flex-wrap:wrap}
header strong{color:var(--kuning)}
header a{color:#fff;text-decoration:none}
header a[aria-current]{border-bottom:2px solid var(--kuning)}
header form{margin-left:auto}
main{max-width:1100px;margin:0 auto;padding:16px}
h1{font-size:20px}h2{font-size:16px;margin-top:28px}
.angka{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px}
.angka div,.kartu{background:#fff;border:1px solid var(--garis);border-radius:8px;padding:12px}
.angka b{display:block;font-size:22px}
.angka span,.redup{color:var(--redup);font-size:13px}
.gulung{overflow-x:auto;background:#fff;border:1px solid var(--garis);border-radius:8px}
table{width:100%;border-collapse:collapse}
th,td{padding:8px 10px;border-bottom:1px solid var(--garis);text-align:left;vertical-align:top}
th{font-size:13px;color:var(--redup)}
tr:last-child td{border-bottom:0}
.buka{color:var(--hijau);font-weight:600}.tutup{color:var(--redup)}
.awas{color:var(--merah);font-weight:600}
.kartu{margin-bottom:10px}
label{display:block;font-size:13px;color:var(--redup);margin-top:10px}
label input,label textarea{display:block;width:100%;max-width:560px;color:#1f1d19;font-size:15px}
label.centang{color:#1f1d19;font-size:15px}label.centang input{display:inline;width:auto;margin-right:6px}
img.qr{max-width:240px;border:1px solid var(--garis);border-radius:6px;display:block;margin:8px 0}
input,textarea,button{font:inherit;padding:8px 10px;border:1px solid var(--garis);border-radius:6px}
textarea{width:100%;min-height:60px}
button{background:var(--kuning);border-color:var(--kuning);cursor:pointer;font-weight:600}
button.polos{background:#fff;border-color:var(--garis);font-weight:400}
pre{white-space:pre-wrap;font:inherit;margin:4px 0}
.baris{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:8px 0}
img.bukti{max-width:240px;border-radius:6px;display:block}
`;

function halaman({ judul, aktif, csrf, isi, segarkan = false }) {
  const menu = [['/', 'Ringkasan'], ['/kelola', 'Outlet'], ['/komplain', 'Komplain'], ['/rating', 'Rating']]
    .map(([href, label]) => `<a href="${href}"${aktif === href ? ' aria-current="page"' : ''}>${label}</a>`).join('');
  return `<!DOCTYPE html>
<html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${segarkan ? '<meta http-equiv="refresh" content="30">' : ''}<title>${esc(judul)} | Pusat Roscik</title><style>${CSS}</style></head><body>
${csrf ? `<header><strong>Pusat Roscik</strong>${menu}<form method="post" action="/keluar"><input type="hidden" name="csrf" value="${csrf}"><button class="polos">Keluar</button></form></header>` : ''}
<main>${isi}</main></body></html>`;
}

const login = (galat) => halaman({
  judul: 'Masuk',
  isi: `<h1>Pusat Roscik</h1>${galat ? `<p class="awas">${esc(galat)}</p>` : ''}
<form method="post" action="/login" class="baris"><input type="password" name="password" placeholder="Password" required autofocus autocomplete="current-password"><button>Masuk</button></form>`,
});

const tabel = (kepala, baris, kosong) => (baris.length
  ? `<div class="gulung"><table><thead><tr>${kepala.map((k) => `<th>${k}</th>`).join('')}</tr></thead><tbody>${baris.map((b) => `<tr>${b.map((s) => `<td>${s}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
  : `<p class="redup">${kosong}</p>`);

const tombol = (aksi, csrf, label, tambahan = '') => `<form method="post" action="${aksi}"><input type="hidden" name="csrf" value="${csrf}">${tambahan}<button class="polos">${label}</button></form>`;

function ringkasan({ tanggal, data, peringatan, riwayat, komplainTerbuka, cari, csrf, terhubung }) {
  const jumlah = (f) => data.reduce((s, d) => s + f(d.r), 0);
  const ratingJumlah = jumlah((r) => r.ratingJumlah);
  const rata = ratingJumlah ? (jumlah((r) => (r.ratingRata || 0) * r.ratingJumlah) / ratingJumlah).toFixed(1) : '-';
  const kata = cari.toLowerCase();
  const tampil = data.filter(({ o }) => !kata || `${o.kode} ${o.nama} ${o.area} ${o.kota}`.toLowerCase().includes(kata));
  const kartu = [
    ['Outlet buka', `${data.filter((d) => d.r.buka).length}/${data.length}`],
    ['Pesanan WA hari ini', jumlah((r) => r.masuk)],
    ['Omzet WA (lunas)', rp(jumlah((r) => r.omzet))],
    ['Komplain terbuka', komplainTerbuka],
    ['Rating hari ini', `${rata} (${ratingJumlah})`],
  ];
  return halaman({
    judul: 'Ringkasan', aktif: '/', csrf, segarkan: true,
    isi: `<h1>Ringkasan ${esc(tanggal)}</h1>
${terhubung ? '' : '<p class="awas">Bot sedang tidak terhubung ke WhatsApp. Pesan customer belum dibalas.</p>'}
<div class="angka">${kartu.map(([label, nilai]) => `<div><span>${label}</span><b>${esc(nilai)}</b></div>`).join('')}</div>
<p class="redup">Hanya pesanan lewat WhatsApp, bukan seluruh penjualan outlet. Halaman menyegarkan sendiri tiap 30 detik.</p>
${peringatan.length ? `<h2>Perlu perhatian (${peringatan.length})</h2>${peringatan.map((p) => `<div class="kartu"><span class="redup">${waktu(p.dibuat_at)}</span><pre>${esc(p.teks)}</pre>${tombol('/peringatan/baca', csrf, 'Sudah ditangani', `<input type="hidden" name="id" value="${p.id}">`)}</div>`).join('')}` : ''}
<h2>Outlet</h2>
<form class="baris" method="get" action="/"><input name="cari" value="${esc(cari)}" placeholder="Cari outlet atau daerah"><button class="polos">Cari</button></form>
${tabel(['Outlet', 'Status', 'Pesanan', 'Omzet WA', 'Rating', 'Perhatian'], tampil.map(({ o, r }) => [
    `<a href="/outlet?kode=${esc(o.kode)}">${esc(o.nama)}</a><br><span class="redup">${esc(o.kode)} · ${esc(o.area)}${o.aktif === false ? ' · nonaktif' : ''}</span>`,
    r.buka ? '<span class="buka">Buka</span>' : '<span class="tutup">Belum buka</span>',
    `${r.masuk}<br><span class="redup">jalan ${r.berjalan} · selesai ${r.selesai} · batal ${r.batal}${r.mendatang ? ` · terjadwal ${r.mendatang}` : ''}</span>`,
    rp(r.omzet),
    r.ratingJumlah ? `${r.ratingRata.toFixed(1)} (${r.ratingJumlah})` : '-',
    [
      r.komplain ? `<span class="awas">komplain ${r.komplain}</span>` : '',
      r.refund ? `<span class="awas">refund ${r.refund}</span>` : '',
      r.habis.length ? `habis: ${esc(r.habis.join(', '))}` : '',
    ].filter(Boolean).join('<br>'),
  ]), 'Tidak ada outlet yang cocok.')}
<h2>7 hari terakhir</h2>
${tabel(['Tanggal ambil', 'Pesanan lunas', 'Omzet WA'], riwayat.map((h) => [esc(h.tanggal_ambil), h.jumlah, rp(h.omzet)]), 'Belum ada data.')}`,
  });
}

function outlet({ o, r, pesanan, csrf }) {
  return halaman({
    judul: o.nama, aktif: '', csrf, segarkan: true,
    isi: `<p><a href="/">&larr; Semua outlet</a></p><h1>${esc(o.nama)} ${r.buka ? '<span class="buka">Buka</span>' : '<span class="tutup">Belum buka</span>'}</h1>
<p class="redup">${esc(o.alamat)}, ${esc(o.area)}, ${esc(o.kota)} · <a href="/kelola/edit?kode=${esc(o.kode)}">Ubah data outlet</a></p>
<p>Omzet WA hari ini <b>${rp(r.omzet)}</b></p>
<h2>Stok</h2><p>${r.habis.length ? `Ditandai habis: ${esc(r.habis.join(', '))}` : 'Semua menu tersedia.'}</p>
<h2>Pesanan hari ini dan mendatang</h2>
${tabel(['No', 'Ambil', 'Nama', 'Isi', 'Total', 'Status'], pesanan.map((p) => [
    esc(kode(p.nomor)),
    `${esc(p.tanggal_ambil)}<br>${esc(p.jam_ambil)}`,
    esc(p.nama),
    p.items.map((i) => `${i.qty}x ${esc(i.nama)}`).join('<br>'),
    rp(p.total),
    `${esc(LABEL_STATUS[p.status])}${p.metode === 'TUNAI' ? ' · cash' : ''}${p.batal_alasan ? `<br><span class="redup">${esc(p.batal_alasan)}</span>` : ''}${p.perlu_refund && !p.refund_at ? '<br><span class="awas">belum refund</span>' : ''}`,
  ]), 'Belum ada pesanan.')}`,
  });
}

function komplain({ terbuka, selesai, namaOutlet, csrf, pesan }) {
  const kartu = (k, bisaBalas) => `<div class="kartu">
<b>#${k.id} · ${esc(k.outlet ? namaOutlet(k.outlet) : 'outlet tidak diketahui')}</b>
<div class="redup">${waktu(k.dibuat_at)} · ${esc(k.nama || 'Customer')} (${esc(k.jid.split('@')[0])})${k.selesai_at ? ` · ditutup ${waktu(k.selesai_at)}` : ''}</div>
<pre>${esc(k.teks)}</pre>
${k.gambar ? `<a href="/komplain/foto?id=${k.id}"><img class="bukti" src="/komplain/foto?id=${k.id}" alt="Foto komplain ${k.id}"></a>` : ''}
${k.balasan.map((b) => `<div class="redup">Dibalas ${waktu(b.waktu)}: ${esc(b.detail)}</div>`).join('')}
${bisaBalas ? `<form method="post" action="/komplain/balas"><input type="hidden" name="csrf" value="${csrf}"><input type="hidden" name="id" value="${k.id}">
<textarea name="pesan" required maxlength="500" placeholder="Balasan, dikirim ke WhatsApp customer"></textarea><div class="baris"><button>Kirim balasan</button></div></form>
${tombol('/komplain/selesai', csrf, 'Tutup komplain', `<input type="hidden" name="id" value="${k.id}">`)}` : ''}
</div>`;
  return halaman({
    judul: 'Komplain', aktif: '/komplain', csrf,
    isi: `<h1>Komplain terbuka (${terbuka.length})</h1>${pesan ? `<p class="buka">${esc(pesan)}</p>` : ''}
${terbuka.length ? terbuka.map((k) => kartu(k, true)).join('') : '<p class="redup">Tidak ada komplain terbuka.</p>'}
<p class="redup"><a href="/komplain">Muat ulang</a> untuk melihat komplain baru.</p>
<h2>Sudah ditutup (20 terakhir)</h2>${selesai.length ? selesai.map((k) => kartu(k, false)).join('') : '<p class="redup">Belum ada.</p>'}`,
  });
}

function rating({ perOutlet, terbaru, namaOutlet, csrf }) {
  return halaman({
    judul: 'Rating', aktif: '/rating', csrf, segarkan: true,
    isi: `<h1>Rating customer</h1>
<h2>Per outlet, 30 hari terakhir</h2>
${tabel(['Outlet', 'Rata-rata', 'Jumlah', 'Rendah (1-3)'], perOutlet.map((r) => [esc(namaOutlet(r.outlet)), r.rata.toFixed(1), r.n, r.rendah ? `<span class="awas">${r.rendah}</span>` : '0']), 'Belum ada rating.')}
<h2>Terbaru</h2>
${tabel(['Waktu', 'Outlet', 'Nilai', 'Ulasan'], terbaru.map((r) => [waktu(r.dibuat_at), esc(namaOutlet(r.outlet)), r.nilai <= 3 ? `<span class="awas">${r.nilai}</span>` : r.nilai, esc(r.ulasan || '')]), 'Belum ada rating.')}`,
  });
}

const LABEL_QR = {
  unggahan: 'sudah diunggah',
  bawaan: '<span class="awas">contoh bawaan, ganti</span>',
};

function kelola({ daftar, csrf }) {
  return halaman({
    judul: 'Outlet', aktif: '/kelola', csrf,
    isi: `<h1>Data outlet</h1>
<p><a href="/kelola/edit">+ Tambah outlet</a></p>
${tabel(['Outlet', 'Alamat', 'Nomor kasir', 'QR', 'Maps', ''], daftar.map(({ o, kasir, qr }) => [
    `<b>${esc(o.nama)}</b><br><span class="redup">${esc(o.kode)}${o.aktif === false ? ' · nonaktif' : ''}</span>`,
    `${esc(o.alamat)}<br><span class="redup">${esc(o.area)}, ${esc(o.kota)}</span>`,
    kasir.length ? kasir.map(esc).join('<br>') : '<span class="awas">belum ada</span>',
    qr ? LABEL_QR[qr.asal] : '<span class="awas">belum ada</span>',
    o.maps ? 'ada' : '<span class="redup">-</span>',
    `<a href="/kelola/edit?kode=${esc(o.kode)}">Ubah</a>`,
  ]), 'Belum ada outlet.')}`,
  });
}

function isianOutlet({ isian, baru, galat = [], pesan, qr, csrf }) {
  const kolom = (nama, label, tambahan = '') => `<label>${label}<input name="${nama}" value="${esc(isian[nama] ?? '')}" ${tambahan}></label>`;
  return halaman({
    judul: baru ? 'Tambah outlet' : isian.nama, aktif: '/kelola', csrf,
    isi: `<p><a href="/kelola">&larr; Data outlet</a></p><h1>${baru ? 'Tambah outlet' : `Ubah ${esc(isian.nama)}`}</h1>
${pesan ? `<p class="buka">${esc(pesan)}</p>` : ''}${galat.map((g) => `<p class="awas">${esc(g)}</p>`).join('')}
<form method="post" action="/kelola/simpan"><input type="hidden" name="csrf" value="${csrf}"><input type="hidden" name="baru" value="${baru ? '1' : '0'}">
${kolom('kode', 'Kode outlet (misal BKS01, tidak bisa diubah sesudah disimpan)', baru ? 'required maxlength="8"' : 'readonly')}
${kolom('nama', 'Nama outlet', 'required')}
${kolom('alamat', 'Alamat', 'required')}
${kolom('area', 'Area / kecamatan', 'required')}
${kolom('kota', 'Kota', 'required')}
${kolom('maps', 'Link Google Maps (https://...)', 'inputmode="url"')}
${kolom('lat', 'Latitude (untuk cari outlet terdekat dari share lokasi, boleh kosong)', 'inputmode="decimal"')}
${kolom('lng', 'Longitude', 'inputmode="decimal"')}
<label>Nomor WhatsApp kasir, satu per baris<textarea name="kasir">${esc(isian.kasir ?? '')}</textarea></label>
<label class="centang"><input type="checkbox" name="aktif" value="1"${isian.aktif === false ? '' : ' checked'}>Aktif (ditawarkan ke customer)</label>
<div class="baris"><button>Simpan</button></div></form>
${baru ? '<p class="redup">QR pembayaran bisa diunggah sesudah outlet disimpan.</p>' : `<h2>QR pembayaran</h2>
${qr ? `<p>${LABEL_QR[qr.asal]}</p><img class="qr" src="/kelola/qr?kode=${esc(isian.kode)}" alt="QR ${esc(isian.nama)}">` : '<p class="awas">Belum ada QR. Customer yang memilih QR tidak menerima gambar apa pun.</p>'}
<form method="post" action="/kelola/qr" enctype="multipart/form-data" class="baris"><input type="hidden" name="csrf" value="${csrf}"><input type="hidden" name="kode" value="${esc(isian.kode)}">
<input type="file" name="qr" accept="image/png,image/jpeg" required><button>Ganti QR</button></form>
<p class="redup">Cek nama merchant di gambar sebelum mengunggah. Kasir outlet akan menerima salinannya di WhatsApp.</p>`}`,
  });
}

module.exports = { esc, login, ringkasan, outlet, komplain, rating, kelola, isianOutlet };
