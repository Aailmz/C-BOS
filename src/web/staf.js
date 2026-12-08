// Layar dapur dan kasir per outlet, di /s/<kode>. Masuk pakai PIN outlet, terpisah dari login owner.
// Tombolnya menjalankan perintah kasir yang sama dengan di WhatsApp, jadi aturan, pesan ke customer,
// dan catatannya tidak beda.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const layar = require('./tampilan_staf');
const { buatAlurKasir } = require('../alur/kasir');
const { buatAlurCustomer } = require('../alur/customer');
const { buatPenjualan } = require('../penjualan');
const { buatQrNominal } = require('../qris');
const { buatStok, fmtJumlah } = require('../stok');
const { buatKiriman } = require('../kiriman');

const MAKS_FOTO_BYTE = 12 * 1024 * 1024;
// Dikenali dari isi filenya, bukan dari nama yang dikirim browser
const jenisFoto = (isi) => {
  if (isi?.[0] === 0xff && isi[1] === 0xd8) return 'jpg';
  return isi?.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) ? 'png' : null;
};

const SKRIP_JUAL = fs.readFileSync(path.join(__dirname, 'klien', 'jual.js'));
const UMUR_SESI_MS = 16 * 3600 * 1000;
const KUNCI_MS = 15 * 60 * 1000;
// Per alamat, dan per outlet supaya ganti-ganti alamat tidak membuka celah menebak PIN
const MAKS_GAGAL = 5;
const MAKS_GAGAL_OUTLET = 30;
// Mode kantor: pesanan tidak lewat sini, jadi layarnya hanya untuk bahan
const HALAMAN_KANTOR = new Set(['', 'masuk', 'keluar', 'bahan', 'hitung', 'masuk-bahan', 'buang', 'terima']);

function buatStaf({ toko, dataOutlet, config, kirim, alihkan, bacaForm, bacaUnggahan, ip }) {
  const { db, petaOutlet } = toko;
  const stok = buatStok(toko);
  const kiriman = buatKiriman(toko);
  const kasir = buatAlurKasir(toko, { mintaRating: buatAlurCustomer(toko).mintaRating });
  const penjualan = buatPenjualan(toko);
  const sesi = new Map(); // token -> { outlet, csrf, sampai, kabar }
  const gagal = new Map(); // kunci -> { n, sampai }

  // ---------- PIN ----------
  const olah = (pin, garam) => crypto.scryptSync(String(pin), garam, 32).toString('hex');
  const punyaPin = (outlet) => !!db.prepare('SELECT 1 FROM pin_staf WHERE outlet = ?').get(outlet);

  function simpanPin(outlet, pin) {
    if (!petaOutlet.has(outlet)) return 'Outlet tidak ada.';
    if (!/^\d{6}$/.test(pin)) return 'PIN harus 6 angka.';
    const garam = crypto.randomBytes(16).toString('hex');
    db.prepare(`INSERT INTO pin_staf (outlet, garam, hash) VALUES (?, ?, ?)
      ON CONFLICT(outlet) DO UPDATE SET garam = excluded.garam, hash = excluded.hash`).run(outlet, garam, olah(pin, garam));
    // PIN diganti: yang sedang masuk harus mengetik PIN baru
    for (const [token, s] of sesi) if (s.outlet === outlet) sesi.delete(token);
    toko.catat('web', 'GANTI_PIN', null, outlet);
    return null;
  }

  function pinCocok(outlet, pin) {
    const r = db.prepare('SELECT * FROM pin_staf WHERE outlet = ?').get(outlet);
    return !!r && crypto.timingSafeEqual(Buffer.from(olah(pin, r.garam), 'hex'), Buffer.from(r.hash, 'hex'));
  }

  const terkunci = (kunci, maks) => {
    const g = gagal.get(kunci);
    return !!g && g.n >= maks && g.sampai > Date.now();
  };
  const hitungGagal = (kunci) => {
    const g = gagal.get(kunci);
    gagal.set(kunci, { n: g && g.sampai > Date.now() ? g.n + 1 : 1, sampai: Date.now() + KUNCI_MS });
  };

  // ---------- sesi ----------
  function sesiDari(req, outlet) {
    const token = /(?:^|;\s*)staf=([a-f0-9]{64})/.exec(req.headers.cookie || '')?.[1];
    const s = token && sesi.get(token);
    if (!s || s.outlet !== outlet || s.sampai < Date.now()) return null;
    return Object.assign(s, { token });
  }
  const cookie = (req, token, umur) => `staf=${token}; HttpOnly; SameSite=Strict; Path=/s; Max-Age=${umur}${req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`;

  async function masuk(req, res, o) {
    const form = await bacaForm(req);
    const kunci = `${ip(req)}|${o.kode}`;
    if (terkunci(kunci, MAKS_GAGAL) || terkunci(o.kode, MAKS_GAGAL_OUTLET)) {
      return kirim(res, 429, layar.masuk(o, 'Terlalu banyak percobaan. Coba lagi 15 menit lagi.'));
    }
    if (!pinCocok(o.kode, form.get('pin') || '')) {
      hitungGagal(kunci);
      hitungGagal(o.kode);
      return kirim(res, 401, layar.masuk(o, 'PIN salah.'));
    }
    gagal.delete(kunci);
    for (const [token, s] of sesi) if (s.sampai < Date.now()) sesi.delete(token);
    const token = crypto.randomBytes(32).toString('hex');
    sesi.set(token, { outlet: o.kode, csrf: crypto.randomBytes(32).toString('hex'), sampai: Date.now() + UMUR_SESI_MS, kabar: '' });
    return alihkan(res, `/s/${o.kode}/${config.kantor ? 'bahan' : 'dapur'}`, { 'Set-Cookie': cookie(req, token, UMUR_SESI_MS / 1000) });
  }

  // ---------- data ----------
  const denganItem = (daftar) => daftar.map((p) => ({ ...p, items: toko.itemPesanan(p.id) }));
  const hariIni = (outlet, status) => denganItem(db.prepare(`SELECT * FROM pesanan WHERE outlet = ? AND tanggal_ambil = ? AND status = ? ORDER BY jam_ambil, nomor`)
    .all(outlet, toko.hariIni(), status));

  // Menu yang bisa dijual langsung, dengan opsi yang sedang habis sudah dibuang
  function menuJual(outlet) {
    const habis = toko.idHabis(outlet);
    return config.menu.item.filter(penjualan.bisaDijual).map((m) => ({
      id: m.id, nama: m.nama, harga: m.harga, grup: m.grup || m.kategori,
      habis: habis.has(m.id),
      pilihan: m.pilihan.map((d) => ({ nama: d.nama, opsi: d.opsi.filter((x) => !x.menu || !habis.has(x.menu)).map((x) => x.nama) })),
    }));
  }

  // Satu perintah kasir, dalam satu transaksi seperti pesan WhatsApp. Balasannya ditampilkan di layar.
  function perintah(outlet, teks) {
    const jawaban = [];
    db.transaction(() => kasir.tangani({ jid: `web:${outlet}`, outlet, teks, jawab: (x) => jawaban.push(x) }))();
    return jawaban.join('\n');
  }

  function aksi(outlet, jenis, nomor) {
    const p = toko.pesananNomor(outlet, nomor);
    if (!p || p.outlet !== outlet) return 'Pesanan itu tidak ada.';
    if (['lunas', 'siap', 'diambil'].includes(jenis)) return perintah(outlet, `${jenis} ${nomor}`);
    // Batal dari layar hanya untuk penjualan kasir. Pre-order dibatalkan lewat WhatsApp, dengan alasannya.
    if (jenis !== 'batal' || p.kanal !== 'KASIR') return 'Tindakan itu tidak tersedia di sini.';
    const hasil = perintah(outlet, `batal ${nomor} dibatalkan di kasir`);
    // Uangnya dikembalikan langsung di meja kasir, jadi tidak ditunggu sebagai refund
    db.prepare("UPDATE pesanan SET refund_at = ? WHERE id = ? AND status = 'BATAL' AND perlu_refund = 1 AND refund_at IS NULL").run(toko.iso(), p.id);
    return hasil.split('\n')[0].replace(/ Kalau uangnya.*$/, ' Kalau uang sudah diterima, kembalikan sekarang.');
  }

  function gambarQr(p) {
    const asli = dataOutlet.qr(p.outlet);
    if (!asli) return null;
    return buatQrNominal(asli.file, p.total, config.dirQrNominal)?.file || asli.file;
  }

  // Bahan terbuang wajib disertai foto
  async function terbuang(req, res, o, s) {
    const ke = () => alihkan(res, `/s/${o.kode}/bahan`);
    const unggahan = await bacaUnggahan(req, MAKS_FOTO_BYTE);
    if (!unggahan) {
      s.kabar = 'Fotonya terlalu besar (maksimal 12 MB). Belum dicatat.';
      return ke();
    }
    const { isian, berkas } = unggahan;
    if (isian.get('csrf') !== s.csrf) return kirim(res, 403, 'Permintaan ditolak. Muat ulang halaman.');
    const jenis = jenisFoto(berkas.foto);
    if (!jenis) {
      s.kabar = 'Foto bahannya wajib, format JPG atau PNG. Belum dicatat.';
      return ke();
    }
    fs.mkdirSync(config.dirBukti, { recursive: true });
    const foto = path.join(config.dirBukti, `buang_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${jenis}`);
    fs.writeFileSync(foto, berkas.foto);
    const hasil = stok.buang({ outlet: o.kode, bahanId: Number(isian.get('bahan')), jumlah: isian.get('jumlah'), alasan: isian.get('alasan'), foto, oleh: `web:${o.kode}` });
    if (hasil.galat) fs.rmSync(foto, { force: true });
    s.kabar = hasil.galat || `Tercatat terbuang: ${hasil.bahan.nama} ${fmtJumlah(hasil.qty)} ${hasil.bahan.satuan}.`;
    return ke();
  }

  // ---------- rute ----------
  async function layani(req, res, url) {
    if (url.pathname === '/s/jual.js') return kirim(res, 200, SKRIP_JUAL, { 'Content-Type': 'text/javascript; charset=utf-8' });
    const [, , kodeOutlet, halaman = '', ...lebih] = url.pathname.split('/');
    const data = petaOutlet.get(String(kodeOutlet || '').toUpperCase());
    if (!data || data.aktif === false || lebih.length || (config.kantor && !HALAMAN_KANTOR.has(halaman))) return kirim(res, 404, 'Halaman tidak ada.');
    const o = { ...data, merek: config.menu.merek, kantor: config.kantor };
    if (!punyaPin(o.kode)) return kirim(res, 403, layar.masuk(o, 'PIN outlet ini belum dibuat. Minta owner membuatnya di web, menu Data outlet.'));
    if (halaman === 'masuk' && req.method === 'POST') return masuk(req, res, o);

    const s = sesiDari(req, o.kode);
    if (!s) return req.method === 'GET' && !halaman ? kirim(res, 200, layar.masuk(o)) : alihkan(res, `/s/${o.kode}`);
    const ke = (tujuan) => alihkan(res, `/s/${o.kode}/${tujuan}`);

    if (req.method === 'POST') {
      if (halaman === 'buang') return terbuang(req, res, o, s);
      const form = await bacaForm(req);
      if (form.get('csrf') !== s.csrf) return kirim(res, 403, 'Permintaan ditolak. Muat ulang halaman.');
      if (halaman === 'keluar') {
        sesi.delete(s.token);
        return alihkan(res, `/s/${o.kode}`, { 'Set-Cookie': cookie(req, '', 0) });
      }
      if (halaman === 'aksi') {
        s.kabar = aksi(o.kode, form.get('aksi'), Number(form.get('nomor')) || 0);
        return ke(form.get('kembali') === 'dapur' ? 'dapur' : 'pesanan');
      }
      if (halaman === 'buka') {
        s.kabar = perintah(o.kode, form.get('buka') === '1' ? 'buka' : 'tutup');
        return ke('pesanan');
      }
      if (halaman === 'stok') {
        const tanda = String(form.get('tanda') || '');
        const sah = toko.daftarBahan.includes(tanda) || toko.petaMenu.has(tanda);
        s.kabar = sah ? perintah(o.kode, `${form.get('habis') === '1' ? 'habis' : 'ada'} ${tanda}`) : 'Menu tidak dikenal.';
        return ke('stok');
      }
      if (halaman === 'hitung') {
        const isian = stok.daftarBahan().map((b) => [b.id, form.get(`s_${b.id}`)]);
        const hasil = stok.hitung({ outlet: o.kode, isian, oleh: `web:${o.kode}` });
        s.kabar = hasil.galat || `Hitungan ${hasil.jumlah} bahan tersimpan.`;
        return ke('bahan');
      }
      if (halaman === 'masuk-bahan') {
        const hasil = stok.masuk({ outlet: o.kode, bahanId: Number(form.get('bahan')), jumlah: form.get('jumlah'), total: form.get('total'), oleh: `web:${o.kode}` });
        s.kabar = hasil.galat || `Tercatat masuk: ${hasil.bahan.nama} ${fmtJumlah(hasil.qty)} ${hasil.bahan.satuan}.`;
        return ke('bahan');
      }
      if (halaman === 'terima') {
        const id = Number(form.get('id')) || 0;
        const jumlah = Object.fromEntries(kiriman.item(id).map((i) => [i.bahan_id, form.get(`t_${i.bahan_id}`)]));
        const hasil = kiriman.terima({ id, outlet: o.kode, jumlah, oleh: `web:${o.kode}` });
        s.kabar = hasil.galat || `Kiriman tercatat diterima.${hasil.selisih ? ' Ada yang tidak sama dengan yang dikirim, pusat sudah diberi tahu.' : ''}`;
        return ke('bahan');
      }
      if (halaman === 'jual') {
        let isi;
        try {
          isi = JSON.parse(form.get('isi') || '[]');
        } catch {
          isi = null;
        }
        const hasil = penjualan.catat({ outlet: o.kode, isi, metode: form.get('metode'), nama: form.get('nama'), kunci: form.get('kunci') });
        if (hasil.galat) {
          s.kabar = hasil.galat;
          return ke('jual');
        }
        const p = hasil.pesanan;
        if (p.metode === 'QR') return ke(`qr?id=${p.id}`);
        s.kabar = `Tercatat #${String(p.nomor).padStart(3, '0')}, tunai ${layar.rp(p.total)}. Sudah masuk antrean dapur.`;
        return ke('jual');
      }
      return kirim(res, 404, 'Halaman tidak ada.');
    }

    const kabar = s.kabar;
    s.kabar = '';
    const dasar = { o: { ...o, kirimanMenunggu: kiriman.jumlahMenunggu(o.kode) }, csrf: s.csrf, kabar };
    if (!halaman) return ke(config.kantor ? 'bahan' : 'dapur');
    if (halaman === 'dapur') return kirim(res, 200, layar.dapur({ ...dasar, proses: hariIni(o.kode, 'DIPROSES'), siap: hariIni(o.kode, 'SIAP') }));
    if (halaman === 'pesanan') {
      return kirim(res, 200, layar.pesanan({ ...dasar, buka: toko.outletSudahBuka(o.kode), menunggu: hariIni(o.kode, 'MENUNGGU_BAYAR'), siap: hariIni(o.kode, 'SIAP'), proses: hariIni(o.kode, 'DIPROSES') }));
    }
    if (halaman === 'jual') {
      return kirim(res, 200, layar.jual({ ...dasar, menu: menuJual(o.kode), pajak: config.menu.pajakPersen, kunci: crypto.randomBytes(16).toString('hex') }));
    }
    if (halaman === 'stok') {
      return kirim(res, 200, layar.stok({ ...dasar, bahan: toko.daftarBahan, tanda: new Set(toko.tandaHabis(o.kode)), habis: toko.idHabis(o.kode), menu: config.menu.item }));
    }
    if (halaman === 'bahan') return kirim(res, 200, layar.bahan({ ...dasar, daftar: stok.keadaan(o.kode), hariIni: toko.hariIni(), kiriman: kiriman.menunggu(o.kode) }));
    if (halaman === 'qr' || halaman === 'qr.png') {
      const p = toko.pesanan(Number(url.searchParams.get('id')) || 0);
      if (!p || p.outlet !== o.kode || p.status !== 'MENUNGGU_BAYAR') return ke('pesanan');
      const file = gambarQr(p);
      if (halaman === 'qr') return kirim(res, 200, layar.bayarQr({ ...dasar, p, adaQr: !!file }));
      if (!file) return kirim(res, 404, 'QR belum ada.');
      return kirim(res, 200, fs.readFileSync(file), { 'Content-Type': file.endsWith('.png') ? 'image/png' : 'image/jpeg' });
    }
    return kirim(res, 404, 'Halaman tidak ada.');
  }

  return { layani, simpanPin, punyaPin };
}

module.exports = { buatStaf };
