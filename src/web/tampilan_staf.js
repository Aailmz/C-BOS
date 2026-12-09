// HTML layar dapur dan kasir. Dipakai di HP atau tablet, jadi tombolnya besar.
// Semua isi dari database WAJIB lewat esc().
const { rp, kode } = require('../toko');
const { labelTanggal } = require('../waktu');
const { esc, logo } = require('./grafik');
const CSS = require('./gaya');

const TAB = [['dapur', 'Dapur'], ['jual', 'Jual'], ['pesanan', 'Pesanan'], ['stok', 'Stok'], ['bahan', 'Bahan']];

const kerangka = (judul, isi, { segarkan = 0, merek = 'Roscik' } = {}) => `<!DOCTYPE html>
<html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${segarkan ? `<meta http-equiv="refresh" content="${segarkan}">` : ''}<title>${esc(judul)} | ${esc(merek)}</title><style>${CSS}</style></head><body>${isi}</body></html>`;

function halaman({ o, aktif, csrf, kabar, isi, segarkan }) {
  const tab = TAB.filter(([jalur]) => !o.kantor || jalur === 'bahan').map(([jalur, label]) => `<a href="/s/${o.kode}/${jalur}"${aktif === jalur ? ' aria-current="page"' : ''}>${label}${jalur === 'bahan' && o.kirimanMenunggu ? `<span class="lencana">${o.kirimanMenunggu}</span>` : ''}</a>`).join('');
  return kerangka(`${o.nama} ${aktif}`, `<header class="staf"><b>${esc(o.nama)}</b><nav>${tab}</nav>
<form method="post" action="/s/${o.kode}/keluar"><input type="hidden" name="csrf" value="${csrf}"><button>Keluar</button></form></header>
<main class="isi">${kabar ? `<p class="kabar">${esc(kabar)}</p>` : ''}${isi}</main>`, { segarkan, merek: o.merek });
}

const masuk = (o, galat) => kerangka(`Masuk ${o.nama}`, `<main><div class="masuk"><div class="merek">${logo(o.merek)}<small>${esc(o.nama)}</small></div>${galat ? `<p class="awas">${esc(galat)}</p>` : ''}
<form method="post" action="/s/${o.kode}/masuk"><input type="password" name="pin" inputmode="numeric" pattern="[0-9]{6}" minlength="6" maxlength="6" title="Masukkan tepat 6 angka" placeholder="PIN 6 angka" required autofocus autocomplete="off"><button>Masuk</button></form></div></main>`, { merek: o.merek });

const formulir = (o, csrf, jalur, isian, label, kelas = '') => `<form method="post" action="/s/${o.kode}/${jalur}"><input type="hidden" name="csrf" value="${csrf}">${Object.entries(isian).map(([k, v]) => `<input type="hidden" name="${k}" value="${esc(v)}">`).join('')}<button class="${kelas}">${label}</button></form>`;

const tombolAksi = (o, csrf, p, aksi, label, kembali = 'pesanan', kelas = 'besar') => formulir(o, csrf, 'aksi', { aksi, nomor: p.nomor, kembali }, label, kelas);

// Tindakan yang menyangkut uang butuh dua ketukan
const yakin = (label, tombol, kelas = '') => `<details class="yakin ${kelas}"><summary>${label}</summary>${tombol}</details>`;

const kartu = (p, bawah, catatan = '') => `<section class="tiket">
<header><b>${kode(p.nomor)}</b><span>${esc(p.jam_ambil)}</span></header>
<p>${esc(p.nama)} · ${p.kanal === 'KASIR' ? 'di kasir' : 'WhatsApp'}${catatan}</p>
<ul>${p.items.map((i) => `<li><b>${i.qty}×</b> ${esc(i.nama)}</li>`).join('')}</ul>${bawah}</section>`;

const deretan = (daftar, kosong) => (daftar.length ? `<div class="tiket-baris">${daftar.join('')}</div>` : `<p class="redup">${kosong}</p>`);

function dapur({ o, csrf, kabar, proses, siap }) {
  return halaman({
    o, aktif: 'dapur', csrf, kabar, segarkan: 20,
    isi: `<h2>Dikerjakan (${proses.length})</h2>${deretan(proses.map((p) => kartu(p, tombolAksi(o, csrf, p, 'siap', 'Siap', 'dapur'))), 'Belum ada yang perlu dimasak.')}
<h2>Siap, menunggu diambil (${siap.length})</h2><p>${siap.length ? siap.map((p) => `<span class="cip baik">${kode(p.nomor)} ${esc(p.nama)}</span>`).join(' ') : '<span class="redup">Kosong.</span>'}</p>`,
  });
}

function pesanan({ o, csrf, kabar, buka, menunggu, siap, proses }) {
  const batal = (p) => (p.kanal === 'KASIR' ? yakin('Batalkan', tombolAksi(o, csrf, p, 'batal', 'Ya, batalkan', 'pesanan', 'polos')) : '');
  const bayar = (p) => kartu(p, `<p class="total">${rp(p.total)} · ${p.metode === 'TUNAI' ? 'cash' : 'QRIS'}</p>
${yakin('Sudah dibayar', tombolAksi(o, csrf, p, 'lunas', 'Ya, uang sudah masuk'), 'utama')}
${p.kanal === 'KASIR' && p.metode === 'QR' ? `<p><a href="/s/${o.kode}/qr?id=${p.id}">Tampilkan QR</a></p>` : ''}${batal(p)}`,
  p.bukti_at ? ' · <span class="cip tunggu">ada bukti, cek uang masuk</span>' : '');
  return halaman({
    o, aktif: 'pesanan', csrf, kabar, segarkan: 20,
    isi: `<div class="baris"><span class="cip ${buka ? 'baik' : 'netral'}">${buka ? 'Menerima pre-order' : 'Pre-order ditutup'}</span>${formulir(o, csrf, 'buka', { buka: buka ? '0' : '1' }, buka ? 'Tutup outlet' : 'Buka outlet', buka ? 'polos' : '')}</div>
<h2>Menunggu pembayaran (${menunggu.length})</h2>${deretan(menunggu.map(bayar), 'Tidak ada.')}
<h2>Siap diambil (${siap.length})</h2>${deretan(siap.map((p) => kartu(p, `${tombolAksi(o, csrf, p, 'diambil', 'Sudah diambil')}${batal(p)}`)), 'Tidak ada.')}
<h2>Sedang dimasak (${proses.length})</h2>${deretan(proses.map((p) => kartu(p, batal(p))), 'Tidak ada.')}`,
  });
}

function jual({ o, csrf, kabar, menu, pajak, kunci }) {
  const grup = [...new Set(menu.map((m) => m.grup))];
  const tombol = (m) => `<button type="button" class="menu-item" data-id="${esc(m.id)}" data-nama="${esc(m.nama)}" data-harga="${m.harga}" data-pilihan="${esc(JSON.stringify(m.pilihan))}"${m.habis ? ' disabled' : ''}>
<span>${esc(m.nama)}</span><small>${m.habis ? 'habis' : rp(m.harga)}</small></button>`;
  return halaman({
    o, aktif: 'jual', csrf, kabar,
    isi: `<div class="jual"><div>${grup.map((g) => `<h2>${esc(g)}</h2><div class="menu-grid">${menu.filter((m) => m.grup === g).map(tombol).join('')}</div>`).join('')}</div>
<form method="post" action="/s/${o.kode}/jual" id="nota" data-pajak="${pajak}" class="kartu nota">
<input type="hidden" name="csrf" value="${csrf}"><input type="hidden" name="kunci" value="${kunci}"><input type="hidden" name="isi" value="[]">
<h2>Pesanan</h2><ul id="isi-nota"></ul><p class="redup" id="kosong">Ketuk menu untuk menambah.</p>
<p id="rincian" class="redup"></p><p class="total" id="total"></p>
<label>Nama (boleh kosong)<input name="nama" maxlength="40" autocomplete="off"></label>
<div class="baris"><button name="metode" value="TUNAI" class="besar" disabled>Tunai diterima</button><button name="metode" value="QR" class="besar polos" disabled>QRIS</button></div>
</form></div>
<div class="pilih" id="pilih" hidden><div class="kartu"><h2 id="pilih-judul"></h2><div id="pilih-opsi" class="baris"></div><button type="button" class="polos" id="pilih-batal">Batal</button></div></div>
<script src="/s/jual.js" defer></script>`,
  });
}

function bayarQr({ o, csrf, kabar, p, adaQr }) {
  return halaman({
    o, aktif: 'jual', csrf, kabar,
    isi: `<section class="kartu tengah"><h2>${kode(p.nomor)} · ${esc(p.nama)}</h2><p class="total">${rp(p.total)}</p>
${adaQr ? `<img class="qr-besar" src="/s/${o.kode}/qr.png?id=${p.id}" alt="QRIS ${rp(p.total)}">` : '<p class="awas">QR outlet belum diunggah.</p>'}
<p class="redup">Pastikan uangnya benar-benar masuk sebelum menekan tombol.</p>
${tombolAksi(o, csrf, p, 'lunas', 'Uang sudah masuk')}
${yakin('Batalkan', tombolAksi(o, csrf, p, 'batal', 'Ya, batalkan', 'pesanan', 'polos'))}</section>`,
  });
}

function stok({ o, csrf, kabar, bahan, tanda, habis, menu }) {
  const saklar = (id, nama, ditandai, ikut = false) => `<div class="saklar"><span>${esc(nama)}${ikut ? ' <small class="redup">(ikut bahan atau pilihan habis)</small>' : ''}</span>
${formulir(o, csrf, 'stok', { tanda: id, habis: ditandai ? '0' : '1' }, ditandai ? 'HABIS' : 'ADA', ditandai ? 'habis' : 'ada')}</div>`;
  return halaman({
    o, aktif: 'stok', csrf, kabar,
    isi: `<p class="redup">Ketuk untuk mengubah. Yang habis langsung tidak bisa dipesan lewat WhatsApp maupun kasir.</p>
${bahan.length ? `<section class="kartu"><h2>Bahan</h2>${bahan.map((b) => saklar(b, `Semua menu berbahan ${b}`, tanda.has(`*${b}`))).join('')}</section>` : ''}
<section class="kartu"><h2>Menu</h2>${menu.map((m) => saklar(m.id, m.nama, tanda.has(m.id), habis.has(m.id) && !tanda.has(m.id))).join('')}</section>`,
  });
}

// Stok menurut catatan sengaja tidak ditampilkan: hitungannya harus dari barang yang benar-benar ada
function bahan({ o, csrf, kabar, daftar, hariIni, kiriman }) {
  const kepala = `<input type="hidden" name="csrf" value="${csrf}">`;
  const pilihBahan = `<label>Bahan<select name="bahan" required><option value="">Pilih</option>${daftar.map((b) => `<option value="${b.id}">${esc(b.nama)} (${esc(b.satuan)})</option>`).join('')}</select></label>`;
  const jumlah = '<label>Jumlah<input name="jumlah" required inputmode="decimal" autocomplete="off"></label>';
  // Jumlah yang dikirim sengaja tidak ditampilkan, sama alasannya dengan hitung sisa
  const datang = kiriman.map((k) => `<section class="kartu"><h2>Kiriman ${kode(k.id)} dari dapur pusat</h2>
<p class="redup">Dikirim ${labelTanggal(k.tanggal)}. Hitung barangnya, tulis yang benar-benar sampai (0 kalau tidak ada). Konfirmasi dulu sebelum menghitung sisa bahan.${k.catatan ? ` Catatan: ${esc(k.catatan)}` : ''}</p>
<form method="post" action="/s/${o.kode}/terima">${kepala}<input type="hidden" name="id" value="${k.id}">
${k.item.map((i) => `<label class="hitung"><span>${esc(i.nama)} <small>${esc(i.satuan)}</small></span><input name="t_${i.bahan_id}" inputmode="decimal" autocomplete="off" required></label>`).join('')}
<div class="baris"><button class="besar">Terima kiriman</button></div></form></section>`).join('');
  return halaman({
    o, aktif: 'bahan', csrf, kabar,
    isi: daftar.length ? `${datang}<section class="kartu"><h2>Hitung sisa bahan</h2>
<p class="redup">Isi saat tutup, sesudah semua pesanan selesai dimasak. Tulis yang benar-benar ada. Yang tidak dihitung dikosongkan.</p>
<form method="post" action="/s/${o.kode}/hitung">${kepala}
${daftar.map((b) => `<label class="hitung"><span>${esc(b.nama)} <small>${esc(b.satuan)}${b.dihitung === hariIni ? ' · ✓ sudah hari ini' : ''}</small></span><input name="s_${b.id}" inputmode="decimal" autocomplete="off"></label>`).join('')}
<div class="baris"><button class="besar">Simpan hitungan</button></div></form></section>
<section class="kartu"><h2>Barang datang</h2>
<form method="post" action="/s/${o.kode}/masuk-bahan" class="saring">${kepala}${pilihBahan}${jumlah}
<label>Total harga (boleh kosong)<input name="total" inputmode="numeric" autocomplete="off" placeholder="150000"></label><button>Catat</button></form></section>
<section class="kartu"><h2>Bahan terbuang</h2>
<form method="post" action="/s/${o.kode}/buang" enctype="multipart/form-data" class="saring">${kepala}${pilihBahan}${jumlah}
<label>Alasan<input name="alasan" required maxlength="200" autocomplete="off" placeholder="gosong, basi, jatuh"></label>
<label>Foto<input type="file" name="foto" accept="image/jpeg,image/png" capture="environment" required></label><button>Catat</button></form></section>`
      : '<p class="redup">Belum ada bahan. Minta owner mengisinya di web, menu Stok bahan.</p>',
  });
}

module.exports = { masuk, dapur, pesanan, jual, bayarQr, stok, bahan, rp };
