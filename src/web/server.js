// Dashboard pusat. Satu password, sesi cookie, tanpa dependensi tambahan.
// Secara bawaan hanya mendengarkan di 127.0.0.1; dari luar harus lewat reverse proxy HTTPS (lihat docs/DEPLOY.md).
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const tampilan = require('./tampilan');
const { tambahHari } = require('../waktu');

const UMUR_SESI_MS = 12 * 3600 * 1000;
const MAKS_GAGAL = 5;
const KUNCI_MS = 15 * 60 * 1000;
const MAKS_BODY = 10 * 1024;

// Pembaca form unggah file (multipart/form-data) secukupnya: beberapa isian teks dan satu gambar
function pisahMultipart(badan, batas) {
  const pemisah = Buffer.from(`--${batas}`);
  const isian = new URLSearchParams();
  const berkas = {};
  let i = badan.indexOf(pemisah);
  while (i !== -1) {
    const mulai = i + pemisah.length + 2;
    const berikut = badan.indexOf(pemisah, mulai);
    if (berikut === -1) break;
    const bagian = badan.subarray(mulai, berikut - 2);
    const akhirKepala = bagian.indexOf('\r\n\r\n');
    const kepala = bagian.subarray(0, Math.max(0, akhirKepala)).toString();
    const nama = /\bname="([^"]*)"/.exec(kepala)?.[1];
    if (akhirKepala !== -1 && nama) {
      const isi = bagian.subarray(akhirKepala + 4);
      if (/\bfilename="/.test(kepala)) berkas[nama] = isi;
      else isian.set(nama, isi.toString('utf8'));
    }
    i = berikut;
  }
  return { isian, berkas };
}

const acak = () => crypto.randomBytes(32).toString('hex');
const sidik = (x) => crypto.createHash('sha256').update(String(x)).digest();
const sama = (a, b) => crypto.timingSafeEqual(sidik(a), sidik(b));

function buatWeb({ toko, pusat, dataOutlet, config, statusWa = () => true }) {
  const { db, petaOutlet } = toko;
  const sesi = new Map(); // token -> { csrf, sampai }
  const gagal = new Map(); // ip -> { n, sampai }
  const namaOutlet = (k) => petaOutlet.get(k)?.nama || k;
  // Stok habis ditampilkan dengan nama menu (bahan seperti "ayam" dibiarkan)
  const ringkas = (k) => {
    const r = pusat.ringkas(k);
    return { ...r, habis: r.habis.map((id) => toko.petaMenu.get(id)?.nama || id) };
  };

  const ip = (req) => {
    const asal = req.socket.remoteAddress || '';
    // X-Forwarded-For hanya dipercaya kalau permintaan datang dari proxy di mesin yang sama
    const lokal = /^(::1|127\.|::ffff:127\.)/.test(asal);
    return (lokal && req.headers['x-forwarded-for']?.split(',').pop().trim()) || asal;
  };

  function sesiDari(req) {
    const token = /(?:^|;\s*)sesi=([a-f0-9]{64})/.exec(req.headers.cookie || '')?.[1];
    const s = token && sesi.get(token);
    if (!s || s.sampai < Date.now()) {
      if (token) sesi.delete(token);
      return null;
    }
    return { token, ...s };
  }

  function kirim(res, status, isi, header = {}) {
    res.writeHead(status, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
      ...header,
    });
    res.end(isi);
  }
  const alihkan = (res, ke, header = {}) => kirim(res, 303, '', { Location: ke, ...header });

  const bacaForm = (req) => new Promise((resolve, reject) => {
    let isi = '';
    req.on('data', (bagian) => {
      isi += bagian;
      if (isi.length > MAKS_BODY) {
        reject(new Error('terlalu besar'));
        req.destroy();
      }
    });
    req.on('end', () => resolve(new URLSearchParams(isi)));
    req.on('error', reject);
  });

  const bacaBiner = (req, maks) => new Promise((resolve, reject) => {
    const bagian = [];
    let panjang = 0;
    req.on('data', (b) => {
      panjang += b.length;
      if (panjang <= maks) bagian.push(b);
    });
    req.on('end', () => resolve(panjang <= maks ? Buffer.concat(bagian) : null));
    req.on('error', reject);
  });

  // ---------- kelola outlet ----------
  const isianDari = (o) => ({ ...o, kasir: dataOutlet.nomorKasir(o.kode).join('\n') });

  function halamanIsian(res, csrf, { isian, baru, galat, pesan, status = 200 }) {
    const qr = !baru && petaOutlet.has(isian.kode) ? dataOutlet.qr(isian.kode) : null;
    return kirim(res, status, tampilan.isianOutlet({ isian, baru, galat, pesan, qr, csrf }));
  }

  async function unggahQr(req, res, s) {
    const batas = /boundary=(?:"([^"]+)"|([^;]+))/.exec(req.headers['content-type'] || '');
    const badan = await bacaBiner(req, dataOutlet.MAKS_QR_BYTE + MAKS_BODY);
    if (!badan) return kirim(res, 413, 'Gambar terlalu besar, maksimal 3 MB.');
    if (!batas) return kirim(res, 400, 'Permintaan tidak valid.');
    const { isian, berkas } = pisahMultipart(badan, batas[1] || batas[2].trim());
    if (!sama(isian.get('csrf') || '', s.csrf)) return kirim(res, 403, 'Permintaan ditolak. Muat ulang halaman.');
    const o = petaOutlet.get(isian.get('kode'));
    if (!o) return kirim(res, 404, 'Outlet tidak ada.');
    const hasil = dataOutlet.simpanQr(o.kode, berkas.qr);
    if (hasil.galat) return halamanIsian(res, s.csrf, { isian: isianDari(o), baru: false, galat: [hasil.galat], status: 400 });
    return alihkan(res, `/kelola/edit?kode=${o.kode}&ok=qr`);
  }

  function cookie(req, token, umur) {
    const aman = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    return `sesi=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${umur}${aman}`;
  }

  async function masuk(req, res) {
    const alamat = ip(req);
    const form = await bacaForm(req);
    // Diperiksa sesudah body terbaca, supaya banyak permintaan serentak tidak lolos dari hitungan
    const g = gagal.get(alamat);
    if (g && g.n >= MAKS_GAGAL && g.sampai > Date.now()) return kirim(res, 429, tampilan.login('Terlalu banyak percobaan. Coba lagi 15 menit lagi.'));
    if (!sama(form.get('password') || '', config.web.password)) {
      const n = g && g.sampai > Date.now() ? g.n + 1 : 1;
      gagal.set(alamat, { n, sampai: Date.now() + KUNCI_MS });
      return kirim(res, 401, tampilan.login('Password salah.'));
    }
    gagal.delete(alamat);
    for (const [token, s] of sesi) if (s.sampai < Date.now()) sesi.delete(token);
    const token = acak();
    sesi.set(token, { csrf: acak(), sampai: Date.now() + UMUR_SESI_MS });
    return alihkan(res, '/', { 'Set-Cookie': cookie(req, token, UMUR_SESI_MS / 1000) });
  }

  const komplainDenganBalasan = (baris) => baris.map((k) => ({
    ...k,
    balasan: db.prepare("SELECT waktu, detail FROM log_aksi WHERE aksi = 'BALAS_KOMPLAIN' AND detail LIKE ? ORDER BY id").all(`${k.id}: %`)
      .map((b) => ({ waktu: b.waktu, detail: b.detail.slice(b.detail.indexOf(': ') + 2) })),
  }));

  const GET = {
    '/': (res, url, csrf) => kirim(res, 200, tampilan.ringkasan({
      tanggal: toko.hariIni(),
      data: config.outlet.map((o) => ({ o, r: ringkas(o.kode) })),
      peringatan: db.prepare('SELECT * FROM peringatan WHERE dibaca_at IS NULL ORDER BY id DESC LIMIT 50').all(),
      riwayat: db.prepare(`SELECT tanggal_ambil, COUNT(*) AS jumlah, SUM(total) AS omzet FROM pesanan
        WHERE status IN ('DIPROSES','SIAP','DIAMBIL') AND tanggal_ambil BETWEEN ? AND ? GROUP BY tanggal_ambil ORDER BY tanggal_ambil DESC`)
        .all(tambahHari(toko.hariIni(), -6), toko.hariIni()),
      komplainTerbuka: db.prepare('SELECT COUNT(*) AS n FROM komplain WHERE selesai_at IS NULL').get().n,
      cari: (url.searchParams.get('cari') || '').slice(0, 60),
      csrf,
      terhubung: statusWa(),
    })),

    '/outlet': (res, url, csrf) => {
      const o = petaOutlet.get(url.searchParams.get('kode'));
      if (!o) return kirim(res, 404, 'Outlet tidak ada.');
      const pesanan = db.prepare('SELECT * FROM pesanan WHERE outlet = ? AND tanggal_ambil >= ? ORDER BY tanggal_ambil, jam_ambil, id LIMIT 200')
        .all(o.kode, toko.hariIni()).map((p) => ({ ...p, items: toko.itemPesanan(p.id) }));
      const r = ringkas(o.kode);
      return kirim(res, 200, tampilan.outlet({ o, r, pesanan, csrf }));
    },

    '/kelola': (res, url, csrf) => kirim(res, 200, tampilan.kelola({
      daftar: config.outlet.map((o) => ({ o, kasir: dataOutlet.nomorKasir(o.kode), qr: dataOutlet.qr(o.kode) })),
      csrf,
    })),

    '/kelola/edit': (res, url, csrf) => {
      const kodeOutlet = url.searchParams.get('kode');
      if (!kodeOutlet) return halamanIsian(res, csrf, { isian: { aktif: true }, baru: true });
      const o = petaOutlet.get(kodeOutlet);
      if (!o) return kirim(res, 404, 'Outlet tidak ada.');
      const pesan = { simpan: 'Tersimpan, langsung berlaku.', qr: 'QR diganti, langsung berlaku.' }[url.searchParams.get('ok')];
      return halamanIsian(res, csrf, { isian: isianDari(o), baru: false, pesan });
    },

    '/kelola/qr': (res, url) => {
      const o = petaOutlet.get(url.searchParams.get('kode'));
      const qr = o && dataOutlet.qr(o.kode);
      if (!qr) return kirim(res, 404, 'QR tidak ada.');
      return kirim(res, 200, fs.readFileSync(qr.file), { 'Content-Type': qr.file.endsWith('.png') ? 'image/png' : 'image/jpeg' });
    },

    '/komplain': (res, url, csrf) => kirim(res, 200, tampilan.komplain({
      terbuka: komplainDenganBalasan(db.prepare('SELECT * FROM komplain WHERE selesai_at IS NULL ORDER BY id').all()),
      selesai: komplainDenganBalasan(db.prepare('SELECT * FROM komplain WHERE selesai_at IS NOT NULL ORDER BY selesai_at DESC LIMIT 20').all()),
      namaOutlet,
      csrf,
      pesan: { terkirim: 'Balasan masuk antrean kirim.', ditutup: 'Komplain ditutup.' }[url.searchParams.get('ok')],
    })),

    '/komplain/foto': (res, url) => {
      const k = db.prepare('SELECT gambar FROM komplain WHERE id = ?').get(Number(url.searchParams.get('id')));
      // Hanya file di folder bukti yang boleh dibaca
      const file = k?.gambar && path.resolve(k.gambar);
      if (!file || !file.startsWith(path.resolve(config.dirBukti) + path.sep) || !fs.existsSync(file)) return kirim(res, 404, 'Foto tidak ada.');
      return kirim(res, 200, fs.readFileSync(file), { 'Content-Type': 'image/jpeg' });
    },

    '/rating': (res, url, csrf) => kirim(res, 200, tampilan.rating({
      perOutlet: db.prepare(`SELECT outlet, AVG(nilai) AS rata, COUNT(*) AS n, SUM(nilai <= 3) AS rendah FROM rating
        WHERE tanggal >= ? GROUP BY outlet ORDER BY rata, n DESC`).all(tambahHari(toko.hariIni(), -29)),
      terbaru: db.prepare('SELECT * FROM rating ORDER BY dibuat_at DESC LIMIT 50').all(),
      namaOutlet,
      csrf,
    })),
  };

  const POST = {
    '/komplain/balas': (res, form) => {
      const terkirim = pusat.balasKomplain(Number(form.get('id')), String(form.get('pesan') || '').trim().slice(0, 500), 'web');
      alihkan(res, terkirim ? '/komplain?ok=terkirim' : '/komplain');
    },
    '/kelola/simpan': (res, form, s) => {
      const baru = form.get('baru') === '1';
      const isian = Object.fromEntries(['kode', 'nama', 'kota', 'area', 'alamat', 'maps', 'lat', 'lng', 'kasir'].map((k) => [k, form.get(k) || '']));
      isian.aktif = form.get('aktif') === '1';
      const hasil = dataOutlet.simpan(isian, { baru });
      if (hasil.galat) return halamanIsian(res, s.csrf, { isian, baru, galat: hasil.galat, status: 400 });
      return alihkan(res, `/kelola/edit?kode=${hasil.kode}&ok=simpan`);
    },
    '/komplain/selesai': (res, form) => {
      pusat.tutupKomplain(Number(form.get('id')), 'web');
      alihkan(res, '/komplain?ok=ditutup');
    },
    '/peringatan/baca': (res, form) => {
      db.prepare('UPDATE peringatan SET dibaca_at = ? WHERE id = ? AND dibaca_at IS NULL').run(toko.iso(), Number(form.get('id')));
      alihkan(res, '/');
    },
    '/keluar': (res, form, s, req) => {
      sesi.delete(s.token);
      alihkan(res, '/login', { 'Set-Cookie': cookie(req, '', 0) });
    },
  };

  async function layani(req, res) {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/login') return req.method === 'POST' ? masuk(req, res) : kirim(res, 200, tampilan.login());

    const s = sesiDari(req);
    if (!s) return alihkan(res, '/login');

    if (req.method === 'POST' && url.pathname === '/kelola/qr') return unggahQr(req, res, s);
    if (req.method === 'GET' && GET[url.pathname]) return GET[url.pathname](res, url, s.csrf);
    if (req.method === 'POST' && POST[url.pathname]) {
      const form = await bacaForm(req);
      if (!sama(form.get('csrf') || '', s.csrf)) return kirim(res, 403, 'Permintaan ditolak. Muat ulang halaman.');
      return POST[url.pathname](res, form, s, req);
    }
    return kirim(res, 404, 'Halaman tidak ada.');
  }

  return http.createServer((req, res) => {
    layani(req, res).catch((err) => {
      console.error('❌ Web:', err.stack || err.message);
      if (!res.headersSent) kirim(res, 500, 'Ada kendala.');
    });
  });
}

module.exports = { buatWeb };
