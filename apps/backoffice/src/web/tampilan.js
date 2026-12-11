// HTML dashboard owner, dirender di server. JavaScript hanya untuk panel konsultasi AI (klien/konsul.js).
// Semua isi dari database WAJIB lewat esc().
const { rp, kode, LABEL_STATUS } = require('../toko');
const { KATEGORI } = require('../biaya');
const { esc, logo, batang, peringkat, bagi, ringkasRp } = require('./grafik');
const CSS = require('./gaya');

const WAKTU = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const JAM = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' });
const TANGGAL = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short' });
const waktu = (iso) => (iso ? WAKTU.format(new Date(iso)) : '');
const jamSaja = (iso) => (iso ? JAM.format(new Date(iso)) : '');
const tgl = (t) => (t ? TANGGAL.format(new Date(`${t}T12:00:00+07:00`)) : '');
const angkaId = (n) => Number(n).toLocaleString('id-ID');
const menit = (n) => (n === null || n === undefined ? '-' : n >= 120 ? `${(n / 60).toFixed(1)} jam` : `${Math.round(n)} mnt`);
const persen = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '-');
// 0% tetap ditampilkan; '-' hanya kalau belum ada penilaian
const persenSuka = (n) => (n === null ? '-' : `👍 ${Math.round(n)}%`);
const labelSuka = (suka) => (suka ? 'Recommended' : 'Tidak recommended');
const cipSuka = (suka) => `<span class="cip ${suka ? 'baik' : 'awas'}">${labelSuka(suka)}</span>`;

// 6281234567890 -> 0812-3456-7890
const telp = (n) => String(n).replace(/@.*$/, '').replace(/^62/, '0').replace(/(\d{4})(?=\d)/g, '$1-');

const NADA = { DIAMBIL: 'baik', SIAP: 'info', DIPROSES: 'info', MENUNGGU_BAYAR: 'tunggu', BATAL: 'awas', KEDALUWARSA: 'netral' };
const cip = (p) => `<span class="cip ${NADA[p.status]}">${esc(p.status === 'KEDALUWARSA' ? 'tidak dibayar' : LABEL_STATUS[p.status])}</span>`;
// WAITER: disalin dari bot pemesanan dine-in, pembayarannya ditagih waiter
const metode = (m) => ({ TUNAI: 'Cash', WAITER: 'Waiter' }[m] || 'QR');

const MENU = [['/', 'Dashboard'], ['/cabang', 'Cabang'], ['/transaksi', 'Transaksi'], ['/chat', 'Chat customer'], ['/analitik', 'Analitik'],
  ['/komplain', 'Komplain'], ['/rating', 'Rekomendasi'], ['/stok', 'Stok bahan'], ['/kiriman', 'Kiriman'], ['/biaya', 'Biaya'], ['/laba', 'Laba rugi'], ['/laporan', 'Laporan'], ['/kelola', 'Data outlet'], ['/pengaturan', 'Pengaturan']];
// Halaman yang isinya datang dari chat customer atau dapur pusat, disembunyikan di mode kantor.
// Komplain dan rekomendasi tetap ada: di sana isinya salinan dari bot pemesanan, hanya untuk dibaca.
const BUKAN_KANTOR = new Set(['/chat', '/kiriman']);
const LENCANA = { '/komplain': 'komplainTerbuka', '/biaya': 'biayaMenunggu' };

const SARAN_KONSUL = ['Cabang mana yang paling perlu diperhatikan?', 'Apa keluhan yang paling sering muncul?', 'Bagaimana cara menaikkan omzet minggu depan?'];
const SARAN_KANTOR = ['Menu apa yang paling laku?', 'Biaya mana yang paling besar bulan ini?', 'Bahan apa yang perlu dibeli?'];
const panelKonsul = (model, csrf, kantor) => `<div class="konsul" data-csrf="${csrf}">
<section class="konsul-panel" aria-label="Konsultasi AI" hidden>
<header><div><b>Konsultasi AI</b><small>${esc(model)}</small></div><button type="button" data-aksi="hapus">Hapus obrolan</button><button type="button" data-aksi="tutup" aria-label="Tutup">✕</button></header>
<div class="konsul-isi" aria-live="polite"><div class="konsul-saran"><p class="redup">Tanya soal penjualan, cabang, menu, atau ${kantor ? 'biaya' : 'komplain'}. Jawaban AI bisa keliru, cek lagi angkanya sebelum mengambil keputusan.</p>${(kantor ? SARAN_KANTOR : SARAN_KONSUL).map((s) => `<button type="button">${s}</button>`).join('')}</div></div>
<form><textarea maxlength="500" rows="2" placeholder="Tulis pertanyaan..." aria-label="Pertanyaan" required></textarea><button>Kirim</button></form>
</section>
<button type="button" class="konsul-buka" aria-expanded="false">✦ Tanya AI</button>
</div>
<script src="/konsul.js" defer></script>`;

// info: { komplainTerbuka, biayaMenunggu, dataContoh, konsul, merek, kantor }
function halaman({ judul, aktif, csrf, isi, info = {}, segarkan = false }) {
  const menu = MENU.filter(([href]) => !info.kantor || !BUKAN_KANTOR.has(href)).map(([href, label]) => `<a href="${href}"${aktif === href ? ' aria-current="page"' : ''}>${label}${info[LENCANA[href]] ? `<span class="lencana">${info[LENCANA[href]]}</span>` : ''}</a>`).join('');
  const badan = csrf
    ? `<div class="bingkai"><nav class="sisi"><div class="merek">${logo(info.merek)}<small>${info.kantor ? 'Back office' : 'WhatsApp dan kasir'}</small></div>${menu}
<form method="post" action="/keluar"><input type="hidden" name="csrf" value="${csrf}"><button>Keluar</button></form></nav>
<main class="isi">${info.dataContoh ? '<p class="contoh"><b>Data contoh.</b> Transaksi, customer, chat, dan nama manager di sini dibuat untuk presentasi, bukan penjualan sungguhan.</p>' : ''}${isi}</main></div>${info.konsul ? panelKonsul(info.konsul, csrf, info.kantor) : ''}`
    : `<main>${isi}</main>`;
  // Dengan panel AI, penyegaran diatur skripnya supaya tidak memotong obrolan
  const lewatSkrip = segarkan && !!info.konsul;
  return `<!DOCTYPE html>
<html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${segarkan && !lewatSkrip ? '<meta http-equiv="refresh" content="60">' : ''}<title>${esc(judul)} | ${esc(info.merek || 'Roscik')}</title><style>${CSS}</style></head><body${lewatSkrip ? ' data-segarkan="1"' : ''}>${badan}</body></html>`;
}

const login = (galat, merek) => halaman({
  judul: 'Masuk',
  info: { merek },
  isi: `<div class="masuk"><div class="merek">${logo(merek)}<small>Dashboard owner</small></div>${galat ? `<p class="awas">${esc(galat)}</p>` : ''}
<form method="post" action="/login"><input type="password" name="password" placeholder="Password" required autofocus autocomplete="current-password"><button>Masuk</button></form></div>`,
});

// Judul kolom yang diawali '>' berisi angka dan dirata kanan
const tabel = (kepala, baris, kosong = 'Belum ada data.') => {
  if (!baris.length) return `<p class="redup">${kosong}</p>`;
  const kelas = (i) => (kepala[i].startsWith('>') ? ' class="kanan"' : '');
  return `<div class="gulung"><table><thead><tr>${kepala.map((k, i) => `<th${kelas(i)}>${k.replace(/^>/, '')}</th>`).join('')}</tr></thead>
<tbody>${baris.map((b) => `<tr>${b.map((s, i) => `<td${kelas(i)}>${s}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
};

const tombol = (aksi, csrf, label, tambahan = '') => `<form method="post" action="${aksi}"><input type="hidden" name="csrf" value="${csrf}">${tambahan}<button class="polos">${label}</button></form>`;
const kotak = (judul, isi, lebar = '') => `<section class="kartu ${lebar}">${judul ? `<h2>${judul}</h2>` : ''}${isi}</section>`;
const angka = (daftar) => `<div class="angka">${daftar.map(([label, nilai, catatan]) => `<div><span>${label}</span><b>${nilai}</b>${catatan ? `<em>${catatan}</em>` : ''}</div>`).join('')}</div>`;

const PILIHAN_HARI = [[1, 'Hari ini'], [7, '7 hari'], [30, '30 hari']];
const tabHari = (jalur, hari, ekstra = '') => `<nav class="tab">${PILIHAN_HARI.map(([n, label]) => `<a href="${jalur}?hari=${n}${ekstra}"${n === hari ? ' aria-current="page"' : ''}>${label}</a>`).join('')}</nav>`;
const judulHalaman = (judul, anak = '', kanan = '') => `<div class="judul"><div><h1>${judul}</h1>${anak ? `<p class="redup">${anak}</p>` : ''}</div>${kanan}</div>`;
const rentangTeks = (r) => (r.dari === r.sampai ? tgl(r.sampai) : `${tgl(r.dari)} sampai ${tgl(r.sampai)}`);

// Perbandingan dengan periode sebelumnya yang sama panjang; kosong kalau periode itu tidak punya data
function banding(kini, dulu) {
  if (!dulu) return '';
  const beda = ((kini - dulu) / dulu) * 100;
  if (Math.abs(beda) < 0.5) return 'sama dengan periode sebelumnya';
  return `<span class="${beda > 0 ? 'naik' : 'turun'}">${beda > 0 ? '▲' : '▼'} ${Math.abs(beda).toFixed(0)}%</span> dari periode sebelumnya`;
}

const grafikOmzet = (harian) => `${batang(harian.map((h) => ({ label: tgl(h.tanggal), nilai: h.omzet, judul: `${tgl(h.tanggal)}: ${rp(h.omzet)}, ${h.pesanan} pesanan` })), { format: ringkasRp, namaGrafik: 'Omzet per hari' })}
<details><summary>Lihat angkanya</summary>${tabel(['Tanggal', '>Pesanan lunas', '>Omzet'], [...harian].reverse().map((h) => [tgl(h.tanggal), h.pesanan, rp(h.omzet)]))}</details>`;

// Hari ini: per jam. 7 dan 30 hari: per hari.
const grafikOmzetJam = (jam) => `${batang(jam.map((j) => ({ label: `${j.jam}`, nilai: j.omzet, judul: `Jam ${j.jam}.00: ${rp(j.omzet)}, ${j.pesanan} pesanan` })), { format: ringkasRp, namaGrafik: 'Omzet per jam' })}
<details><summary>Lihat angkanya</summary>${tabel(['Jam', '>Pesanan lunas', '>Omzet'], jam.filter((j) => j.pesanan).map((j) => [`${j.jam}.00`, j.pesanan, rp(j.omzet)]), 'Belum ada pesanan lunas hari ini.')}</details>`;
const kotakOmzet = (harian, jam, lebar = '') => (jam ? kotak('Omzet per jam hari ini', grafikOmzetJam(jam), lebar) : kotak('Omzet per hari', grafikOmzet(harian), lebar));

const grafikCorong = (corong) => `${peringkat(corong.map((c) => ({ label: c.tahap, nilai: c.n, teks: `${angkaId(c.n)} (${persen(c.n, corong[0].n)})` })))}<p class="redup">Satu chat = satu customer pada satu hari.</p>`;
const grafikMenu = (menu) => peringkat(menu.map((m) => ({ label: m.nama, nilai: m.omzet, teks: `${rp(m.omzet)} · ${m.qty} porsi` })));
const grafikBayar = (bayar) => bagi(bayar.map((b) => ({ label: metode(b.metode), nilai: b.n, teks: `${angkaId(b.n)} pesanan, ${rp(b.omzet)}` })));
const grafikAlasan = (alasan) => peringkat(alasan.map((x) => ({ label: x.alasan, nilai: x.n, teks: `${x.n} · ${rp(x.nilai)}` })));
const grafikJam = (perJam, tinggi = 220) => batang(perJam.map((j) => ({ label: `${j.jam}`, nilai: j.n, judul: `Jam ${j.jam}.00: ${j.n} pesanan` })), { namaGrafik: 'Pesanan per jam', tinggi });

// Mode kantor hanya memakai empat kolom pertama
const tabelCabang = (cabang, hari, kantor) => {
  const potong = (x) => (kantor ? x.slice(0, 4) : x);
  return tabel(potong(['Cabang', 'Manager', '>Omzet', '>Pesanan lunas', '>Batal/tdk bayar', '>Cek bayar', '>Recommended']), cabang.map((c) => potong([
    `<a href="/outlet?kode=${esc(c.o.kode)}&hari=${hari}"><b>${esc(c.o.nama)}</b></a><br><span class="redup">${esc(c.o.area)}, ${esc(c.o.kota)}</span>`,
    esc(c.o.manager || '-'),
    rp(c.omzet), c.lunas, `${c.persenGagal.toFixed(0)}%`, menit(c.cekBayar), persenSuka(c.persenRekomendasi),
  ])));
};

const daftarSorotan = (sorotan, hari) => (sorotan.length
  ? `<ul class="sorotan">${sorotan.map((s) => `<li class="${s.nada}">${esc(s.teks)}${s.outlet ? ` <a href="/outlet?kode=${esc(s.outlet)}&hari=${hari}">Lihat</a>` : ''}</li>`).join('')}</ul>`
  : '<p class="redup">Belum ada yang menonjol.</p>');

const kotakPeringatan = (peringatan, csrf) => (peringatan.length ? kotak(`Perlu perhatian (${peringatan.length})`, peringatan.slice(0, 5).map((p) => `<div class="baris" style="justify-content:space-between;align-items:flex-start;border-bottom:1px solid var(--garis);padding-bottom:6px">
<div><span class="redup">${waktu(p.dibuat_at)}</span><pre>${esc(p.teks)}</pre></div>${tombol('/peringatan/baca', csrf, 'Sudah ditangani', `<input type="hidden" name="id" value="${p.id}">`)}</div>`).join('') + (peringatan.length > 5 ? `<p class="redup">${peringatan.length - 5} lagi muncul sesudah yang di atas ditandai.</p>` : '')) : '');

// info.sumber: { terakhir, galat } dari penarikan penjualan, null kalau tidak disambungkan
function statusSumber(sumber) {
  if (!sumber) return '<p class="awas">Belum disambungkan ke bot pemesanan, jadi tidak ada penjualan yang masuk.</p>';
  if (sumber.galat) return `<p class="awas">Penjualan dari bot pemesanan gagal ditarik: ${esc(sumber.galat)}${sumber.terakhir ? `. Terakhir berhasil ${waktu(sumber.terakhir)}` : ''}.</p>`;
  return `<p class="redup">Penjualan ditarik dari bot pemesanan, terakhir ${sumber.terakhir ? waktu(sumber.terakhir) : 'belum pernah'}.</p>`;
}

function dashboardKantor({ r, kini, dulu, harian, omzetJam, cabang, sorotan, menu, peringatan, csrf, terhubung, info }) {
  return halaman({
    judul: 'Dashboard', aktif: '/', csrf, info, segarkan: true,
    isi: `${judulHalaman('Dashboard owner', rentangTeks(r), tabHari('/', r.hari))}
${terhubung ? '' : '<p class="awas">WhatsApp internal sedang tidak terhubung. Manager belum bisa melapor biaya.</p>'}
${statusSumber(info.sumber)}
${angka([
    ['Omzet', rp(kini.omzet), banding(kini.omzet, dulu.omzet)],
    ['Pesanan lunas', angkaId(kini.lunas), banding(kini.lunas, dulu.lunas)],
    ['Rata-rata per pesanan', rp(kini.rata)],
    ['Biaya menunggu persetujuan', info.biayaMenunggu, info.biayaMenunggu ? '<a href="/biaya">Lihat &rarr;</a>' : ''],
    ['Recommended', persenSuka(kini.persenRekomendasi), kini.ratingN ? `${angkaId(kini.ratingN)} penilaian · <a href="/rating?hari=${r.hari}">Lihat &rarr;</a>` : 'Belum ada penilaian'],
    ['Komplain terbuka', info.komplainTerbuka, `${angkaId(kini.komplain)} masuk periode ini · <a href="/komplain">Lihat &rarr;</a>`],
  ])}
<div class="kisi-kartu">
${kotakOmzet(harian, omzetJam, 'k8')}
${kotak('Sorotan', daftarSorotan(sorotan, r.hari), 'k4')}
</div>
${cabang.length > 1 ? kotak('Peringkat cabang', tabelCabang(cabang, r.hari, true)) : ''}
${kotakPeringatan(peringatan, csrf)}
${kotak('Menu terlaris', grafikMenu(menu))}
<p class="redup">Hanya pesanan yang tercatat lunas di bot pemesanan resto. Yang tidak lewat bot tidak terhitung.</p>`,
  });
}

function dashboard(data) {
  if (data.info.kantor) return dashboardKantor(data);
  const { r, kini, dulu, harian, omzetJam, cabang, sorotan, menu, bayar, corong, peringatan, buka, jumlahOutlet, csrf, terhubung, info } = data;
  const chat = corong[0].n;
  return halaman({
    judul: 'Dashboard', aktif: '/', csrf, info, segarkan: true,
    isi: `${judulHalaman('Dashboard owner', `Semua cabang, ${rentangTeks(r)} · ${buka}/${jumlahOutlet} cabang sedang buka`, tabHari('/', r.hari))}
${terhubung ? '' : '<p class="awas">Bot sedang tidak terhubung ke WhatsApp. Pesan customer belum dibalas.</p>'}
${angka([
    ['Omzet pre-order', rp(kini.omzet), banding(kini.omzet, dulu.omzet)],
    ['Pesanan lunas', angkaId(kini.lunas), banding(kini.lunas, dulu.lunas) || `${angkaId(kini.pesanan)} pesanan dibuat`],
    ['Rata-rata per pesanan', rp(kini.rata), `${angkaId(kini.pelanggan)} pelanggan, ${angkaId(kini.langganan)} pesan lagi`],
    ['Chat jadi pesanan', persen(corong[1].n, chat), `${angkaId(corong[1].n)} dari ${angkaId(chat)} chat`],
    ['Recommended', persenSuka(kini.persenRekomendasi), `${angkaId(kini.ratingN)} penilaian`],
    ['Komplain terbuka', info.komplainTerbuka, `${kini.komplain} masuk periode ini`],
  ])}
<div class="kisi-kartu">
${kotakOmzet(harian, omzetJam, 'k8')}
${kotak('Sorotan', daftarSorotan(sorotan, r.hari), 'k4')}
</div>
${kotak('Peringkat cabang', tabelCabang(cabang, r.hari))}
${kotakPeringatan(peringatan, csrf)}
<div class="kisi-kartu">
${kotak('Menu terlaris', grafikMenu(menu), 'k6')}
${kotak('Dari chat sampai diambil', grafikCorong(corong), 'k6')}
${kotak('Cara bayar', grafikBayar(bayar), 'k6')}
${kotak('Yang tidak jadi', `${angka([['Dibatalkan', kini.batal], ['Tidak dibayar', kini.kedaluwarsa], ['Nilai yang hilang', rp(kini.hilang)]])}<p><a href="/analitik?hari=${r.hari}">Lihat penyebabnya &rarr;</a></p>`, 'k6')}
</div>
<p class="redup">Pre-order WhatsApp dan penjualan yang dicatat di kasir. Yang tidak dicatat tidak terhitung.</p>`,
  });
}

const kartuManajer = (o, nomor) => `<div class="manajer"><div class="avatar">${esc((o.manager || '?').slice(0, 1))}</div><div>
<b>${esc(o.manager || 'Manager belum diisi')}</b><br><span class="redup">Manager · ${nomor.length ? nomor.map((n) => esc(telp(n))).join(' · ') : 'nomor belum ada'}</span></div></div>`;

function cabangSemua({ r, daftar, csrf, info }) {
  return halaman({
    judul: 'Cabang', aktif: '/cabang', csrf, info,
    isi: `${judulHalaman('Cabang', rentangTeks(r), tabHari('/cabang', r.hari))}
<div class="cabang">${daftar.map(({ c, nomor, buka }) => `<section class="kartu">
<div><h2 style="margin:0"><a href="/outlet?kode=${esc(c.o.kode)}&hari=${r.hari}">${esc(c.o.nama)}</a></h2><span class="redup">${esc(c.o.area)}, ${esc(c.o.kota)}${info.kantor ? '' : ` · ${buka ? '<span class="buka">buka</span>' : '<span class="tutup">belum buka</span>'}`}${c.o.aktif === false ? ' · nonaktif' : ''}</span></div>
${kartuManajer(c.o, nomor)}
<div class="dua"><div><span>Omzet</span><b>${rp(c.omzet)}</b></div><div><span>Pesanan lunas</span><b>${c.lunas}</b></div>
${info.kantor ? '' : `<div><span>Recommended</span><b>${persenSuka(c.persenRekomendasi)}</b></div><div><span>Batal/tidak bayar</span><b>${c.persenGagal.toFixed(0)}%</b></div>`}</div>
</section>`).join('')}</div>`,
  });
}

function outlet({ o, r, a, live, nomor, harian, omzetJam, perJam, menu, bayar, kecepatan, alasan, pesanan, komplain, rating, csrf, info }) {
  return halaman({
    judul: o.nama, aktif: '/cabang', csrf, info,
    isi: `<p><a href="/cabang">&larr; Semua cabang</a></p>
${judulHalaman(`${esc(o.nama)}${info.kantor ? '' : ` ${live.buka ? '<span class="cip baik">buka</span>' : '<span class="cip netral">belum buka</span>'}`}`,
    `${esc(o.alamat)}, ${esc(o.area)}, ${esc(o.kota)}${o.maps ? ` · <a href="${esc(o.maps)}">Maps</a>` : ''} · <a href="/kelola/edit?kode=${esc(o.kode)}">Ubah data</a>`,
    tabHari('/outlet', r.hari, `&kode=${esc(o.kode)}`))}
${kartuManajer(o, nomor)}<br>
${angka(info.kantor ? [
    ['Omzet', rp(a.omzet), `${a.lunas} pesanan lunas`],
    ['Rata-rata per pesanan', rp(a.rata)],
    ['Recommended', persenSuka(a.persenRekomendasi), `${a.ratingN} penilaian, ${a.komplain} komplain`],
  ] : [
    ['Omzet pre-order', rp(a.omzet), `${a.lunas} pesanan lunas`],
    ['Rata-rata per pesanan', rp(a.rata), `${a.pelanggan} pelanggan`],
    ['Batal / tidak dibayar', `${a.persenGagal.toFixed(0)}%`, `${rp(a.hilang)} hilang`],
    ['Cek pembayaran', menit(kecepatan.cekBayar), 'nilai tengah'],
    ['Menyiapkan', menit(kecepatan.siapkan), 'lunas sampai siap'],
    ['Recommended', persenSuka(a.persenRekomendasi), `${a.ratingN} penilaian, ${a.komplain} komplain`],
  ])}
<div class="kisi-kartu">
${kotakOmzet(harian, omzetJam, info.kantor ? '' : 'k8')}
${info.kantor ? '' : kotak('Cara bayar', grafikBayar(bayar), 'k4')}
${kotak('Jam pesanan masuk', grafikJam(perJam, 200), 'k6')}
${kotak('Menu terlaris', grafikMenu(menu), 'k6')}
</div>
${kotak(info.kantor ? 'Pesanan lunas hari ini' : 'Pesanan hari ini dan mendatang', `${tabel(['No', info.kantor ? 'Dibayar' : 'Ambil', 'Nama', 'Isi', '>Total', 'Status'], pesanan.map((p) => [
    `<a href="/transaksi/detail?id=${p.id}">${esc(kode(p.nomor))}</a>`,
    `${esc(tgl(p.tanggal_ambil))} ${esc(p.jam_ambil)}`,
    esc(p.nama),
    p.items.map((i) => `${i.qty}x ${esc(i.nama)}`).join('<br>'),
    rp(p.total),
    `${cip(p)}${p.metode === 'TUNAI' ? ' <span class="redup">cash</span>' : ''}${p.batal_alasan ? `<br><span class="redup">${esc(p.batal_alasan)}</span>` : ''}${p.perlu_refund && !p.refund_at ? '<br><span class="awas">belum refund</span>' : ''}`,
  ]), 'Belum ada pesanan hari ini.')}<p><a href="/transaksi?outlet=${esc(o.kode)}">Semua transaksi cabang ini &rarr;</a></p>`)}
${info.kantor ? '' : `<div class="kisi-kartu">
${kotak('Penyebab tidak jadi', grafikAlasan(alasan), 'k6')}
${kotak('Stok', `<p>${live.habis.length ? `Ditandai habis: ${esc(live.habis.join(', '))}` : 'Semua menu tersedia.'}</p>`, 'k6')}
</div>`}
<div class="kisi-kartu">
${kotak('Komplain terakhir', tabel(['Waktu', 'Isi', 'Status'], komplain.map((k) => [waktu(k.dibuat_at), esc(k.teks), k.selesai_at ? '<span class="cip baik">selesai</span>' : '<span class="cip awas">terbuka</span>']), 'Tidak ada komplain.'), 'k6')}
${kotak('Penilaian terakhir', tabel(['Waktu', 'Penilaian', 'Ulasan'], rating.map((x) => [waktu(x.dibuat_at), cipSuka(x.rekomendasi), esc(x.ulasan || '')]), 'Belum ada.'), 'k6')}
</div>`,
  });
}

const pilih = (nama, label, daftar, nilai) => `<label>${label}<select name="${nama}"><option value="">Semua</option>${daftar.map(([v, t]) => `<option value="${esc(v)}"${v === nilai ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
const halamanLain = (jalur, q, hal, ada) => {
  const ke = (n) => `${jalur}?${new URLSearchParams({ ...q, hal: String(n) })}`;
  return `<div class="halaman">${hal > 1 ? `<a href="${esc(ke(hal - 1))}">&larr; Sebelumnya</a>` : ''}${ada ? `<a href="${esc(ke(hal + 1))}">Berikutnya &rarr;</a>` : ''}</div>`;
};

function transaksi({ daftar, ringkas, q, hal, adaLagi, outletSemua, namaOutlet, csrf, info }) {
  return halaman({
    judul: 'Transaksi', aktif: '/transaksi', csrf, info,
    isi: `${judulHalaman('Transaksi', `${angkaId(ringkas.n)} pesanan cocok · ${rp(ringkas.omzet)} lunas`)}
<form class="saring" method="get" action="/transaksi">
${pilih('outlet', 'Cabang', outletSemua.map((o) => [o.kode, o.nama]), q.outlet || '')}
${pilih('status', 'Status', [['DIAMBIL', 'Selesai'], ['DIPROSES', 'Disiapkan'], ['SIAP', 'Siap diambil'], ['MENUNGGU_BAYAR', 'Menunggu bayar'], ['KEDALUWARSA', 'Tidak dibayar'], ['BATAL', 'Dibatalkan'], ['REFUND', 'Perlu refund']], q.status || '')}
${info.kantor ? '' : pilih('metode', 'Bayar', [['QR', 'QR'], ['TUNAI', 'Cash']], q.metode || '')}
<label>Dari<input type="date" name="dari" value="${esc(q.dari || '')}"></label>
<label>Sampai<input type="date" name="sampai" value="${esc(q.sampai || '')}"></label>
<label>Nama atau nomor HP<input name="cari" value="${esc(q.cari || '')}"></label>
<button>Tampilkan</button> <a href="/transaksi">Bersihkan</a></form>
${kotak('', tabel(['Dipesan', 'No', 'Cabang', 'Customer', 'Bayar', '>Total', 'Status'], daftar.map((p) => [
    `<a href="/transaksi/detail?id=${p.id}">${waktu(p.dibuat_at)}</a>`,
    esc(kode(p.nomor)), esc(namaOutlet(p.outlet)),
    info.kantor ? esc(p.nama) : `${esc(p.nama)}<br><span class="redup">${esc(telp(p.jid))}</span>`,
    metode(p.metode), rp(p.total),
    `${cip(p)}${p.perlu_refund && !p.refund_at ? ' <span class="awas">belum refund</span>' : ''}`,
  ]), 'Tidak ada pesanan yang cocok.') + halamanLain('/transaksi', q, hal, adaLagi))}`,
  });
}

// Tanda *tebal* dan _miring_ ala WhatsApp, sesudah di-escape
const format = (teks) => esc(teks).replace(/\*([^*\n]+)\*/g, '<b>$1</b>').replace(/(^|\s)_([^_\n]+)_(?=\s|$)/g, '$1<i>$2</i>');
const gelembung = (chat) => (chat.length
  ? `<div class="chat">${chat.map((m) => `<div class="bubble${m.peran === 'user' ? '' : ' bot'}"><span class="siapa">${m.peran === 'user' ? 'Customer' : 'Bot'}</span>${format(m.isi)}<small>${jamSaja(m.waktu)}</small></div>`).join('')}</div>`
  : '<p class="redup">Chat untuk hari ini sudah tidak tersimpan.</p>');

const LABEL_AKSI = { LUNAS: 'Pembayaran dikonfirmasi', SIAP: 'Ditandai siap', DIAMBIL: 'Diambil customer', UBAH_PESANAN: 'Diubah customer',
  BATAL_OLEH_KASIR: 'Dibatalkan outlet', BATAL_OLEH_CUSTOMER: 'Dibatalkan customer', REFUND: 'Uang dikembalikan', MINTA_PINDAH: 'Minta pindah cabang', PINDAH: 'Dipindah cabang', TOLAK_PINDAH: 'Pindah ditolak', GANTI_BAYAR: 'Cara bayar diganti' };

function transaksiDetail({ p, o, items, jejak, chat, rating, komplain, csrf, info }) {
  const langkah = [[p.dibuat_at, 'Pesanan dibuat'], [p.bukti_at, 'Customer mengirim bukti bayar'], ...jejak.filter((j) => !['BUAT_PESANAN', 'KIRIM_BUKTI'].includes(j.aksi)).map((j) => [j.waktu, LABEL_AKSI[j.aksi] || j.aksi])]
    .filter(([w]) => w).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  return halaman({
    judul: `Pesanan ${kode(p.nomor)}`, aktif: '/transaksi', csrf, info,
    isi: `<p><a href="/transaksi">&larr; Semua transaksi</a></p>
${judulHalaman(`Pesanan ${esc(kode(p.nomor))} ${cip(p)}`, `${esc(o?.nama || p.outlet)} · ${waktu(p.dibuat_at)} · ${metode(p.metode)}`)}
<div class="kisi-kartu">
${kotak('Isi pesanan', `<p><b>${esc(p.nama)}</b> <span class="redup">${info.kantor ? '' : esc(telp(p.jid))}</span><br><span class="redup">${info.kantor ? 'Dibayar' : 'Ambil'} ${esc(tgl(p.tanggal_ambil))} jam ${esc(p.jam_ambil)}</span></p>
${tabel(['Menu', '>Jumlah', '>Harga', '>Subtotal'], items.map((i) => [esc(i.nama), i.qty, rp(i.harga), rp(i.harga * i.qty)]))}
<p style="text-align:right">Total <b style="font-size:18px">${rp(p.total)}</b></p>
${p.batal_alasan ? `<p class="redup">Alasan batal: ${esc(p.batal_alasan)}</p>` : ''}${p.perlu_refund ? `<p class="${p.refund_at ? 'redup' : 'awas'}">${p.refund_at ? `Refund dicatat ${waktu(p.refund_at)}` : 'Uang belum dikembalikan'}</p>` : ''}
<h2>Perjalanan</h2><ul class="waktu-baris">${langkah.map(([w, label]) => `<li><span class="redup">${waktu(w)}</span><span>${esc(label)}</span></li>`).join('')}${p.status === 'KEDALUWARSA' ? '<li><span></span><span>Hangus karena tidak dibayar</span></li>' : ''}</ul>
${rating ? `<h2 style="margin-top:16px">Penilaian</h2><p>${cipSuka(rating.rekomendasi)} ${esc(rating.ulasan || '')}</p>` : ''}
${komplain.map((k) => `<h2 style="margin-top:16px">Komplain</h2><p>${esc(k.teks)} <span class="redup">${k.selesai_at ? '(selesai)' : '(terbuka)'}</span></p>`).join('')}`, 'k6')}
${info.kantor ? '' : kotak('Percakapan hari itu', gelembung(chat), 'k6')}
</div>`,
  });
}

function chatSemua({ daftar, q, hal, adaLagi, ringkas, csrf, info }) {
  return halaman({
    judul: 'Chat customer', aktif: '/chat', csrf, info,
    isi: `${judulHalaman('Chat customer', `${angkaId(ringkas.n)} percakapan, ${angkaId(ringkas.jadi)} jadi pesanan`)}
<form class="saring" method="get" action="/chat">
${pilih('hasil', 'Hasil', [['jadi', 'Jadi pesanan'], ['tidak', 'Tidak jadi pesanan']], q.hasil || '')}
<label>Tanggal<input type="date" name="tgl" value="${esc(q.tgl || '')}"></label>
<label>Nama atau nomor HP<input name="cari" value="${esc(q.cari || '')}"></label>
<button>Tampilkan</button> <a href="/chat">Bersihkan</a></form>
${kotak('', tabel(['Waktu', 'Customer', 'Pesan pertama', '>Pesan', 'Hasil'], daftar.map((c) => [
    `<a href="/chat/detail?jid=${encodeURIComponent(c.jid)}&tgl=${esc(c.tgl)}">${waktu(c.mulai)}</a>`,
    `${esc(c.nama || 'Belum diketahui')}<br><span class="redup">${esc(telp(c.jid))}</span>`,
    esc(String(c.pertama || '').slice(0, 70)),
    c.n,
    c.pesanan ? `<span class="cip baik">pesan ${c.pesanan}x</span>` : '<span class="cip netral">tidak jadi</span>',
  ]), 'Tidak ada percakapan yang cocok.') + halamanLain('/chat', q, hal, adaLagi))}
<p class="redup">Chat asli dari customer disimpan 3 hari, lalu dihapus.</p>`,
  });
}

function chatDetail({ jid, tanggal, nama, chat, pesanan, csrf, info }) {
  return halaman({
    judul: 'Percakapan', aktif: '/chat', csrf, info,
    isi: `<p><a href="/chat">&larr; Semua chat</a></p>${judulHalaman(esc(nama || 'Customer'), `${esc(telp(jid))} · ${esc(tgl(tanggal))}`)}
<div class="kisi-kartu">
${kotak('', gelembung(chat), 'k8')}
${kotak('Pesanan hari itu', pesanan.length ? pesanan.map((p) => `<p><a href="/transaksi/detail?id=${p.id}">${esc(kode(p.nomor))}</a> ${cip(p)}<br><span class="redup">${rp(p.total)}</span></p>`).join('') : '<p class="redup">Tidak ada pesanan.</p>', 'k4')}
</div>`,
  });
}

function analitik({ r, outletDipilih, outletSemua, kini, perJam, perHari, menu, bayar, alasan, kecepatan, corong, cabang, csrf, info }) {
  const ekstra = outletDipilih ? `&outlet=${esc(outletDipilih)}` : '';
  return halaman({
    judul: 'Analitik', aktif: '/analitik', csrf, info,
    isi: `${judulHalaman('Analitik', `${outletDipilih ? esc(outletSemua.find((o) => o.kode === outletDipilih)?.nama) : 'Semua cabang'}, ${rentangTeks(r)}`, tabHari('/analitik', r.hari, ekstra))}
<form class="saring" method="get" action="/analitik"><input type="hidden" name="hari" value="${r.hari}">${pilih('outlet', 'Cabang', outletSemua.map((o) => [o.kode, o.nama]), outletDipilih || '')}<button>Tampilkan</button></form>
${angka(info.kantor ? [
    ['Omzet', rp(kini.omzet), `${angkaId(kini.lunas)} pesanan lunas`],
    ['Rata-rata per pesanan', rp(kini.rata)],
  ] : [
    ['Omzet', rp(kini.omzet), `${angkaId(kini.lunas)} pesanan lunas`],
    ['Pelanggan', angkaId(kini.pelanggan), `${persen(kini.langganan, kini.pelanggan)} pesan lebih dari sekali`],
    ['Cek pembayaran', menit(kecepatan.cekBayar), 'nilai tengah'],
    ['Menyiapkan', menit(kecepatan.siapkan), 'lunas sampai siap'],
    ['Menunggu diambil', menit(kecepatan.tungguAmbil), 'siap sampai diambil'],
    ['Nilai yang hilang', rp(kini.hilang), `${kini.batal} batal, ${kini.kedaluwarsa} tidak dibayar`],
  ])}
<div class="kisi-kartu">
${kotak('Jam pesanan masuk', grafikJam(perJam), 'k6')}
${kotak('Rata-rata omzet menurut hari', batang(perHari.map((h) => ({ label: h.nama, nilai: h.omzet, judul: `${h.nama}: ${rp(h.omzet)}` })), { format: ringkasRp, namaGrafik: 'Omzet menurut hari' }), 'k6')}
${kotak('10 menu terlaris', grafikMenu(menu), 'k6')}
${info.kantor ? '' : `${kotak('Penyebab pesanan tidak jadi', grafikAlasan(alasan), 'k6')}
${kotak('Cara bayar', grafikBayar(bayar), 'k6')}
${corong ? kotak('Dari chat sampai diambil', grafikCorong(corong), 'k6') : ''}`}
</div>
${cabang ? kotak('Perbandingan cabang', tabelCabang(cabang, r.hari, info.kantor)) : ''}`,
  });
}

// Mode kantor: salinan dari bot pemesanan, jadi tanpa nomor customer, tanpa balas dan tutup (itu urusan kasir di sana)
function komplain({ terbuka, selesai, ringkas, namaOutlet, csrf, pesan, info }) {
  const kantor = info.kantor;
  const kartu = (k, bisaBalas) => `<section class="kartu">
<b>#${k.id} · ${esc(k.outlet ? namaOutlet(k.outlet) : 'outlet tidak diketahui')}${kantor ? ` · ${esc(k.nama || 'Tanpa meja')}` : ''}</b>
<div class="redup">${waktu(k.dibuat_at)}${kantor ? '' : ` · ${esc(k.nama || 'Customer')} (${esc(telp(k.jid))})`}${k.selesai_at ? ` · ditutup ${waktu(k.selesai_at)}` : ''}${k.pesanan_id ? ` · <a href="/transaksi/detail?id=${k.pesanan_id}">lihat pesanan</a>` : ''}</div>
<pre>${esc(k.teks)}</pre>
${k.catatan ? `<p class="catatan"><b>Laporan manager:</b> ${esc(k.catatan)}</p>` : ''}
${k.gambar ? `<a href="/komplain/foto?id=${k.id}"><img class="bukti" src="/komplain/foto?id=${k.id}" alt="Foto komplain ${k.id}"></a>` : ''}
${k.balasan.map((b) => `<div class="redup">Dibalas ${waktu(b.waktu)}: ${esc(b.detail)}</div>`).join('')}
${bisaBalas && !kantor ? `<form method="post" action="/komplain/balas"><input type="hidden" name="csrf" value="${csrf}"><input type="hidden" name="id" value="${k.id}">
<textarea name="pesan" required maxlength="500" placeholder="Balasan, dikirim ke WhatsApp customer"></textarea><div class="baris"><button>Kirim balasan</button></div></form>
${tombol('/komplain/selesai', csrf, 'Tutup komplain', `<input type="hidden" name="id" value="${k.id}">`)}` : ''}
</section>`;
  return halaman({
    judul: 'Komplain', aktif: '/komplain', csrf, info,
    isi: `${judulHalaman(`Komplain terbuka (${terbuka.length})`, kantor ? 'Salinan dari bot pemesanan, hanya untuk dibaca. Kasir yang membalas customer dan menutupnya di sana.' : '')}${pesan ? `<p class="buka">${esc(pesan)}</p>` : ''}
${ringkas ? angka([
    ['Terbuka', ringkas.terbuka, ringkas.terbuka ? 'belum ditutup kasir' : 'semua sudah ditutup'],
    ['Masuk 7 hari', ringkas.tujuhHari],
    ['Masuk 30 hari', ringkas.tigaPuluhHari],
    ['Waktu sampai ditutup', ringkas.tengahMenit === null ? '-' : menit(ringkas.tengahMenit), 'nilai tengah, 30 hari'],
  ]) : ''}
${terbuka.length ? terbuka.map((k) => kartu(k, true)).join('') : '<p class="redup">Tidak ada komplain terbuka.</p>'}
<h2 style="margin-top:24px">Sudah ditutup (${selesai.length} terakhir)</h2>${selesai.length ? selesai.map((k) => kartu(k, false)).join('') : '<p class="redup">Belum ada.</p>'}`,
  });
}

function rating({ r, sebaran, perOutlet, alasan = [], terbaru, namaOutlet, csrf, info }) {
  return halaman({
    judul: 'Rekomendasi', aktif: '/rating', csrf, info,
    isi: `${judulHalaman('Rekomendasi customer', rentangTeks(r), tabHari('/rating', r.hari))}
<div class="kisi-kartu">
${kotak('Sebaran penilaian', peringkat(sebaran.map((s) => ({ label: labelSuka(s.suka), nilai: s.n, teks: angkaId(s.n) }))), 'k4')}
${kotak('Per cabang', tabel(['Cabang', '>Recommended', '>Jumlah', '>Tidak recommended'], perOutlet.map((x) => [esc(namaOutlet(x.outlet)), persenSuka(x.persen), x.n, x.tidak ? `<span class="awas">${x.tidak}</span>` : '0']), 'Belum ada penilaian.'), 'k8')}
</div>
${alasan.length ? kotak('Alasan tidak recommended', tabel(['Alasan', '>Jumlah'], alasan.map((x) => [esc(x.alasan), x.n]), 'Tidak ada.')) : ''}
${kotak('Terbaru', tabel(['Waktu', 'Cabang', 'Penilaian', 'Ulasan'], terbaru.map((x) => [`<a href="/transaksi/detail?id=${x.pesanan_id}">${waktu(x.dibuat_at)}</a>`, esc(namaOutlet(x.outlet)), cipSuka(x.rekomendasi), esc(x.ulasan || '')]), 'Belum ada penilaian.'))}`,
  });
}

const LABEL_QR = {
  unggahan: 'sudah diunggah',
  bawaan: '<span class="awas">contoh bawaan, ganti</span>',
};

function kelola({ daftar, pusat = [], csrf, info }) {
  const kepala = info.kantor
    ? ['Outlet', 'Alamat', 'Manager', '']
    : ['Outlet', 'Alamat', 'Manager', 'QR', 'Maps', ''];
  const baris = daftar.map(({ o, nomor, qr }) => {
    const dasar = [
      `<b>${esc(o.nama)}</b><br><span class="redup">${esc(o.kode)}${o.aktif === false ? ' · nonaktif' : ''}</span>`,
      `${esc(o.alamat)}<br><span class="redup">${esc(o.area)}, ${esc(o.kota)}</span>`,
      `${esc(o.manager || '')}<br>${nomor.length ? nomor.map((n) => esc(telp(n))).join('<br>') : '<span class="awas">nomor belum ada</span>'}`,
    ];
    if (!info.kantor) {
      dasar.push(
        qr ? LABEL_QR[qr.asal] : '<span class="awas">belum ada</span>',
        o.maps ? 'ada' : '<span class="redup">-</span>',
      );
    }
    dasar.push(`<a href="/kelola/edit?kode=${esc(o.kode)}">Ubah</a>`);
    return dasar;
  });
  const kartuOwner = kotak('WhatsApp Owner / Pusat', `${pusat.length
    ? `<p>Terdaftar: ${pusat.map((n) => `<b>${esc(telp(n))}</b>`).join(' · ')}</p>`
    : '<p class="awas">Belum ada nomor owner yang terdaftar. Owner belum bisa chat perintah pusat atau menerima rekap lewat WhatsApp.</p>'}
<p class="redup">Nomor owner, jam operasional, dan jadwal laporan otomatis bisa diubah langsung tanpa restart di <a href="/pengaturan">halaman Pengaturan &rarr;</a></p>`);
  return halaman({
    judul: 'Data outlet', aktif: '/kelola', csrf, info,
    isi: `${judulHalaman('Data outlet', '', '<a class="tombol-tautan" href="/kelola/edit">+ Tambah outlet</a>')}
${kotak('', tabel(kepala, baris, 'Belum ada outlet.'))}
${kartuOwner}`,
  });
}

function isianOutlet({ isian, baru, galat = [], pesan, qr, stafBot, adaPin, csrf, info }) {
  const kolom = (nama, label, tambahan = '') => `<label>${label}<input name="${nama}" value="${esc(isian[nama] ?? '')}" ${tambahan}></label>`;
  return halaman({
    judul: baru ? 'Tambah outlet' : isian.nama, aktif: '/kelola', csrf, info,
    isi: `<p><a href="/kelola">&larr; Data outlet</a></p>${judulHalaman(baru ? 'Tambah outlet' : `Ubah ${esc(isian.nama)}`)}
${pesan ? `<p class="buka">${esc(pesan)}</p>` : ''}${galat.map((g) => `<p class="awas">${esc(g)}</p>`).join('')}
${kotak('', `<form class="isian" method="post" action="/kelola/simpan"><input type="hidden" name="csrf" value="${csrf}"><input type="hidden" name="baru" value="${baru ? '1' : '0'}">
${kolom('kode', 'Kode outlet (misal BKS01, tidak bisa diubah sesudah disimpan)', baru ? 'required maxlength="8"' : 'readonly')}
${kolom('nama', 'Nama outlet', 'required')}
${kolom('alamat', 'Alamat', 'required')}
${kolom('area', 'Area / kecamatan', 'required')}
${kolom('kota', 'Kota', 'required')}
${kolom('maps', 'Link Google Maps (https://...)', 'inputmode="url"')}
${info.kantor ? '' : `${kolom('lat', 'Latitude (untuk cari outlet terdekat dari share lokasi, boleh kosong)', 'inputmode="decimal"')}
${kolom('lng', 'Longitude', 'inputmode="decimal"')}`}
${kolom('manager', 'Nama manager', 'maxlength="60"')}
<label>Nomor WhatsApp manager, satu per baris<textarea name="kasir" placeholder="081234567890">${esc(isian.kasir ?? '')}</textarea></label>
<label class="centang"><input type="checkbox" name="aktif" value="1"${isian.aktif === false ? '' : ' checked'}>${info.kantor ? 'Aktif' : 'Aktif (ditawarkan ke customer)'}</label>
<div class="baris"><button>Simpan</button></div></form>`)}
${info.kantor ? '' : baru ? '<p class="redup">QR pembayaran bisa diunggah sesudah outlet disimpan.</p>' : kotak('QR pembayaran', `
${qr ? `<p>${LABEL_QR[qr.asal]}</p><img class="qr" src="/kelola/qr?kode=${esc(isian.kode)}" alt="QR ${esc(isian.nama)}"><p class="${qr.nominal ? 'redup' : 'awas'}">${qr.nominal ? 'Terbaca sebagai QRIS: nominal pesanan terisi otomatis saat discan.' : 'Tidak terbaca sebagai QRIS: gambar dikirim apa adanya, customer mengetik nominal sendiri.'}</p>` : '<p class="awas">Belum ada QR. Customer yang memilih QR tidak menerima gambar apa pun.</p>'}
<form method="post" action="/kelola/qr" enctype="multipart/form-data" class="baris"><input type="hidden" name="csrf" value="${csrf}"><input type="hidden" name="kode" value="${esc(isian.kode)}">
<input type="file" name="qr" accept="image/png,image/jpeg" required><button>Ganti QR</button></form>
<p class="redup">Cek nama merchant di gambar sebelum mengunggah. Manager outlet akan menerima salinannya di WhatsApp.</p>`)}
${stafBot ? kotak('Kasir & Dapur (WhatsApp Bot Pemesanan)', `
${stafBot.galatBaca ? `<p class="awas">Gagal membaca database bot pemesanan: ${esc(stafBot.galatBaca)}</p>` : ''}
<p class="redup">Perubahan di sini langsung berlaku di bot pemesanan tanpa restart. Boleh tambah nama di belakang nomor, contoh: <code>081234567890 Budi</code>.</p>
<form class="isian" method="post" action="/kelola/staf-bot"><input type="hidden" name="csrf" value="${csrf}"><input type="hidden" name="kode" value="${esc(isian.kode)}"><input type="hidden" name="versi_staf" value="${esc(stafBot.versi || '')}">
<label>Nomor WhatsApp Kasir, satu per baris (nomor pertama jadi kasir utama; menerima bukti QRIS, tagihan, reservasi, &amp; tiket)<textarea name="kasir_bot" placeholder="081234567890 Kasir 1">${esc(stafBot.kasir ?? '')}</textarea></label>
<label>Nomor WhatsApp Dapur, satu per baris (boleh kosong; hanya menerima tiket masak &amp; perintah ok / habis / ada menu)<textarea name="dapur_bot" placeholder="081298765432 Dapur">${esc(stafBot.dapur ?? '')}</textarea></label>
<label>Nomor WhatsApp Manager / kepala cabang, satu per baris (boleh kosong; hanya menerima komplain tamu dan menanganinya lewat chat, tanpa tiket pesanan. Nomornya tidak boleh juga jadi kasir atau dapur)<textarea name="manager_bot" placeholder="081277778888 Bu Rina">${esc(stafBot.manager ?? '')}</textarea></label>
<div class="baris"><button>Simpan Kasir, Dapur &amp; Manager</button></div></form>`) : ''}
${baru ? '' : kotak(info.kantor ? 'Layar bahan outlet' : 'Layar dapur dan kasir', `
<p>Buka <a href="/s/${esc(isian.kode)}">/s/${esc(isian.kode)}</a> di HP atau tablet outlet, lalu masuk dengan PIN.</p>
<p class="${adaPin ? 'redup' : 'awas'}">${adaPin ? 'PIN sudah dibuat. Isi di bawah untuk menggantinya.' : 'PIN belum dibuat, jadi layarnya belum bisa dipakai.'}</p>
<form method="post" action="/kelola/pin" class="baris"><input type="hidden" name="csrf" value="${csrf}"><input type="hidden" name="kode" value="${esc(isian.kode)}">
<input class="pin-input" name="pin" inputmode="numeric" pattern="[0-9]{6}" minlength="6" maxlength="6" title="Masukkan tepat 6 angka" placeholder="PIN 6 angka" required autocomplete="off"><button>Simpan PIN</button></form>`)}`,
  });
}

const cipBiaya = { DISETUJUI: ['baik', 'disetujui'], DITOLAK: ['awas', 'ditolak'], DIBATALKAN: ['netral', 'dibatalkan'] };
const pelapor = (x) => (x === 'web' ? 'Pusat' : telp(x));

function biaya({ menunggu, daftar, total, q, isian = {}, galat = [], pesan, outletSemua, namaOutlet, hariIni, csrf, info }) {
  const idTersembunyi = (b) => `<input type="hidden" name="id" value="${b.id}">`;
  const kartuMenunggu = (b) => `<section class="kartu">
<b>#${b.id} · ${esc(namaOutlet(b.outlet))} · ${KATEGORI[b.kategori]} ${rp(b.nominal)}</b>
<div class="redup">${waktu(b.dibuat_at)} · dilaporkan ${esc(pelapor(b.pelapor))}</div>
<pre>${esc(b.keterangan)}</pre>
${b.foto ? `<a href="/biaya/foto?id=${b.id}"><img class="bukti" src="/biaya/foto?id=${b.id}" alt="Foto nota biaya ${b.id}"></a>` : ''}
${tombol('/biaya/putuskan', csrf, 'Setujui', `${idTersembunyi(b)}<input type="hidden" name="setuju" value="1">`)}
<form class="baris" method="post" action="/biaya/putuskan"><input type="hidden" name="csrf" value="${csrf}">${idTersembunyi(b)}<input type="hidden" name="setuju" value="0">
<input name="alasan" maxlength="200" placeholder="Alasan ditolak"><button class="polos">Tolak</button></form>
</section>`;

  const pilihWajib = (nama, label, opsi) => `<label>${label}<select name="${nama}" required><option value="">Pilih</option>${opsi.map(([v, t]) => `<option value="${esc(v)}"${v === isian[nama] ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
  const formTambah = `<p class="redup">Untuk gaji, sewa, atau biaya yang kamu bayar sendiri. Langsung berlaku tanpa persetujuan.</p>
${galat.map((g) => `<p class="awas">${esc(g)}</p>`).join('')}
<form class="saring" method="post" action="/biaya/tambah"><input type="hidden" name="csrf" value="${csrf}">
${pilihWajib('outlet', 'Cabang', outletSemua.map((o) => [o.kode, o.nama]))}
${pilihWajib('kategori', 'Kategori', Object.entries(KATEGORI))}
<label>Nominal (Rp)<input name="nominal" required value="${esc(isian.nominal || '')}" placeholder="1500000 atau 1,5 juta"></label>
<label>Tanggal<input type="date" name="tanggal" required value="${esc(isian.tanggal || hariIni)}"></label>
<label>Keterangan<input name="keterangan" maxlength="200" value="${esc(isian.keterangan || '')}"></label>
<button>Catat</button></form>`;

  // Belanja bahan dipisah dari biaya operasional: itu pembelian stok, bukan beban
  const perCabang = new Map();
  const perKategori = new Map();
  for (const x of total) {
    const c = perCabang.get(x.outlet) || { operasional: 0, bahan: 0 };
    c[x.kategori === 'BAHAN' ? 'bahan' : 'operasional'] += x.nominal;
    perCabang.set(x.outlet, c);
    perKategori.set(x.kategori, (perKategori.get(x.kategori) || 0) + x.nominal);
  }

  const baris = daftar.map((b) => {
    const [nada, label] = cipBiaya[b.status];
    return [
      tgl(b.tanggal),
      esc(namaOutlet(b.outlet)),
      KATEGORI[b.kategori],
      `${esc(b.keterangan)}<br><span class="redup">#${b.id} · ${esc(pelapor(b.pelapor))}${b.foto ? ` · <a href="/biaya/foto?id=${b.id}">nota</a>` : ''}</span>`,
      rp(b.nominal),
      `<span class="cip ${nada}">${label}</span>${b.alasan ? `<br><span class="redup">${esc(b.alasan)}</span>` : ''}`,
      b.status === 'DISETUJUI' ? `<details><summary>Salah catat?</summary>${tombol('/biaya/batalkan', csrf, 'Batalkan', idTersembunyi(b))}</details>` : '',
    ];
  });

  return halaman({
    judul: 'Biaya', aktif: '/biaya', csrf, info,
    isi: `${judulHalaman('Biaya cabang', 'Manager melapor lewat WhatsApp dengan mengetik "biaya". Yang dihitung hanya yang disetujui.')}${pesan ? `<p class="buka">${esc(pesan)}</p>` : ''}
<h2>Menunggu persetujuan (${menunggu.length})</h2>${menunggu.length ? menunggu.map(kartuMenunggu).join('') : '<p class="redup">Tidak ada.</p>'}
${kotak('Catat biaya', formTambah)}
<form class="saring" method="get" action="/biaya">
<label>Bulan<input type="month" name="bulan" value="${esc(q.bulan)}"></label>
${pilih('outlet', 'Cabang', outletSemua.map((o) => [o.kode, o.nama]), q.outlet || '')}
<button>Tampilkan</button></form>
<div class="kisi-kartu">
${kotak('Total per cabang', tabel(['Cabang', '>Operasional', '>Belanja bahan'], [...perCabang].map(([k, c]) => [esc(namaOutlet(k)), rp(c.operasional), rp(c.bahan)]), 'Belum ada biaya disetujui di bulan ini.'), 'k6')}
${kotak('Total per kategori', tabel(['Kategori', '>Nominal'], [...perKategori].sort((a, b) => b[1] - a[1]).map(([k, n]) => [KATEGORI[k], rp(n)]), 'Belum ada biaya disetujui di bulan ini.'), 'k6')}
</div>
${kotak('Riwayat', tabel(['Tanggal', 'Cabang', 'Kategori', 'Keterangan', '>Nominal', 'Status', ''], baris, 'Belum ada biaya di bulan ini.'))}`,
  });
}

const OPSI_LAPORAN = [
  ['harian', 'Harian (menjelang jam tutup)'],
  ['mingguan', 'Mingguan (tiap Senin pagi)'],
  ['bulanan', 'Bulanan (tanggal 1 pagi)'],
  ['triwulan', 'Triwulan (awal kuartal)'],
];

function pengaturan({ isian, galat = [], pesan, csrf, info }) {
  const dipilih = new Set(isian.laporan || []);
  return halaman({
    judul: 'Pengaturan', aktif: '/pengaturan', csrf, info,
    isi: `${judulHalaman('Pengaturan operasional', 'Perubahan disimpan ke database dan langsung berlaku tanpa restart.')}
${pesan ? `<p class="buka">${esc(pesan)}</p>` : ''}${galat.map((g) => `<p class="awas">${esc(g)}</p>`).join('')}
<form class="isian" method="post" action="/pengaturan"><input type="hidden" name="csrf" value="${csrf}">
${kotak('WhatsApp Owner / Pusat', `<p class="redup">Nomor yang terdaftar di sini menerima rekap, persetujuan biaya, peringatan bahan menipis, dan bisa langsung chat perintah pusat / Tanya AI lewat WhatsApp. Tidak boleh sama dengan nomor Manager.</p>
<label>Nomor WhatsApp Owner, satu per baris<textarea name="pusat" placeholder="081234567890">${esc(isian.pusat ?? '')}</textarea></label>`)}
${kotak('Jam operasional (WIB)', `<p class="redup">Dipakai untuk jadwal rekap harian, pengingat tutup, dan batas waktu layanan. Urutan harus: Jam buka &lt; Last order &le; Jam tutup.</p>
<div class="saring">
<label>Jam buka<input type="time" name="jam_buka" value="${esc(isian.jam_buka ?? '')}" required></label>
<label>Last order<input type="time" name="last_order" value="${esc(isian.last_order ?? '')}" required></label>
<label>Jam tutup<input type="time" name="jam_tutup" value="${esc(isian.jam_tutup ?? '')}" required></label>
</div>`)}
${kotak('Laporan otomatis ke WhatsApp Owner', `<p class="redup">File ringkasan NotebookLM yang dikirim otomatis ke nomor Owner di atas. Kosongkan semua untuk mematikan pengiriman otomatis.</p>
${OPSI_LAPORAN.map(([v, label]) => `<label class="centang"><input type="checkbox" name="laporan" value="${v}"${dipilih.has(v) ? ' checked' : ''}>${label}</label>`).join('')}`)}
<div class="baris"><button>Simpan pengaturan</button></div>
</form>`,
  });
}

module.exports = {
  esc, login, dashboard, cabangSemua, outlet, transaksi, transaksiDetail, chatSemua, chatDetail, analitik, komplain, rating, kelola, isianOutlet, biaya, pengaturan,
  // Dipakai halaman di file lain
  halaman, tabel, kotak, judulHalaman, tombol, angka, waktu, tgl,
};
