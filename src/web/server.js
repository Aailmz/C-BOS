// Dashboard owner/pusat. Satu password, sesi cookie, tanpa dependensi tambahan.
// Secara bawaan hanya mendengarkan di 127.0.0.1; dari luar harus lewat reverse proxy HTTPS (lihat docs/DEPLOY.md).
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const tampilan = require('./tampilan');
const tampilanLaba = require('./tampilan_laba');
const { buatLaba, gabung } = require('../laba');
const { buatStok } = require('../stok');
const { buatLaporan, periode, JENIS } = require('../laporan');
const { labelTanggal, tambahHari } = require('../waktu');
const { buatStaf } = require('./staf');
const { buatRuteStok } = require('./rute_stok');
const { buatAnalitik } = require('../analitik');
const { buatBiaya } = require('../biaya');
const { LABEL_STATUS } = require('../toko');
const { buatLLM } = require('../agen/llm');
const { buatKonsul, MAKS_PERTANYAAN } = require('../konsul');

const SKRIP_KONSUL = fs.readFileSync(path.join(__dirname, 'klien', 'konsul.js'));

const UMUR_SESI_MS = 12 * 3600 * 1000;
const MAKS_GAGAL = 5;
const KUNCI_MS = 15 * 60 * 1000;
const MAKS_BODY = 10 * 1024;
// Bridge lokal: secret salah sebanyak ini dalam 15 menit = bridge dikunci 15 menit
const MAKS_GAGAL_BRIDGE = 10;
// Header yang ditambahkan reverse proxy (Caddy/Nginx). Bot pemesanan memanggil langsung, tanpa header ini.
const HEADER_PROXY = ['x-forwarded-for', 'x-real-ip', 'forwarded', 'via'];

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

function buatWeb({
  toko, pusat, dataOutlet, config, statusWa = () => true, sumber = null, app = null, onBridgeOutbox = null,
  // Batas waktu dipendekkan supaya (dengan satu percobaan ulang) tidak diputus lebih dulu oleh proxy
  llmKonsul = buatLLM({ ai: config.aiKonsul }, { batasMs: 45000 }),
}) {
  const { db, petaOutlet } = toko;
  const analitik = buatAnalitik(toko);
  const biaya = buatBiaya(toko);
  const laba = buatLaba(toko);
  const laporan = buatLaporan(toko);
  const konsul = llmKonsul && buatKonsul({ toko, pusat, llm: llmKonsul });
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
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
      ...header,
    });
    res.end(isi);
  }
  const alihkan = (res, ke, header = {}) => kirim(res, 303, '', { Location: ke, ...header });
  const kirimJson = (res, status, data) => kirim(res, status, JSON.stringify(data), { 'Content-Type': 'application/json; charset=utf-8' });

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

  // null = lebih besar dari maks
  async function bacaUnggahan(req, maks) {
    const batas = /boundary=(?:"([^"]+)"|([^;]+))/.exec(req.headers['content-type'] || '');
    const badan = await bacaBiner(req, maks + MAKS_BODY);
    if (!badan) return null;
    return batas ? pisahMultipart(badan, batas[1] || batas[2].trim()) : { isian: new URLSearchParams(), berkas: {} };
  }

  const staf = buatStaf({ toko, dataOutlet, config, kirim, alihkan, bacaForm, bacaUnggahan, ip });

  // ---------- kelola outlet ----------
  const isianDari = (o) => ({ ...o, kasir: dataOutlet.nomorKasir(o.kode).join('\n') });

  function halamanIsian(res, csrf, { isian, baru, galat, pesan, stafBot, status = 200 }) {
    const qr = !baru && petaOutlet.has(isian.kode) ? dataOutlet.qr(isian.kode) : null;
    let dataStafBot = stafBot;
    if (!dataStafBot && !baru && sumber && config.sumber && isian.kode === config.sumber.outlet) {
      const b = sumber.bacaStaf();
      dataStafBot = { kasir: b.kasir.join('\n'), dapur: b.dapur.join('\n'), manager: (b.manager || []).join('\n'), galatBaca: b.galat || null, versi: b.versi || null };
    }
    return kirim(res, status, tampilan.isianOutlet({ isian, baru, galat, pesan, qr, stafBot: dataStafBot, adaPin: !baru && staf.punyaPin(isian.kode), csrf, info: info() }));
  }

  async function unggahQr(req, res, s) {
    const unggahan = await bacaUnggahan(req, dataOutlet.MAKS_QR_BYTE);
    if (!unggahan) return kirim(res, 413, 'Gambar terlalu besar, maksimal 3 MB.');
    const { isian, berkas } = unggahan;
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
    if (g && g.n >= MAKS_GAGAL && g.sampai > Date.now()) return kirim(res, 429, tampilan.login('Terlalu banyak percobaan. Coba lagi 15 menit lagi.', config.menu.merek));
    if (!sama(form.get('password') || '', config.web.password)) {
      const n = g && g.sampai > Date.now() ? g.n + 1 : 1;
      gagal.set(alamat, { n, sampai: Date.now() + KUNCI_MS });
      return kirim(res, 401, tampilan.login('Password salah.', config.menu.merek));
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

  // Hanya file di folder bukti yang boleh dibaca
  function kirimFoto(res, jalur) {
    const file = jalur && path.resolve(jalur);
    if (!file || !file.startsWith(path.resolve(config.dirBukti) + path.sep) || !fs.existsSync(file)) return kirim(res, 404, 'Foto tidak ada.');
    return kirim(res, 200, fs.readFileSync(file), { 'Content-Type': file.endsWith('.png') ? 'image/png' : 'image/jpeg' });
  }

  const bulanDari = (x) => (/^\d{4}-(0[1-9]|1[0-2])$/.test(x || '') ? x : toko.hariIni().slice(0, 7));

  function halamanBiaya(res, csrf, { bulan, outletDipilih = null, isian, galat, pesan, status = 200 }) {
    const bulanSah = bulanDari(bulan);
    // Tanggal dibandingkan sebagai teks, jadi "-31" aman untuk bulan yang lebih pendek
    const saring = { dari: `${bulanSah}-01`, sampai: `${bulanSah}-31`, outlet: outletDipilih };
    return kirim(res, status, tampilan.biaya({
      menunggu: biaya.menunggu(),
      daftar: biaya.daftar(saring),
      total: biaya.total(saring),
      q: { bulan: bulanSah, outlet: outletDipilih },
      isian, galat, pesan,
      outletSemua: config.outlet,
      namaOutlet,
      hariIni: toko.hariIni(),
      csrf,
      info: info(),
    }));
  }

  // Dipakai bingkai halaman: lencana komplain dan biaya, penanda data contoh, dan panel konsultasi AI
  const info = () => ({
    konsul: konsul ? config.aiKonsul?.model || 'AI' : null,
    komplainTerbuka: db.prepare('SELECT COUNT(*) AS n FROM komplain WHERE selesai_at IS NULL').get().n,
    biayaMenunggu: biaya.jumlahMenunggu(),
    dataContoh: analitik.adaDataContoh(),
    merek: config.menu.merek,
    kantor: config.kantor,
    sumber: sumber && { terakhir: sumber.terakhir(), galat: sumber.galat() },
  });
  // Angka di atas halaman komplain (mode kantor). Tanggal dibandingkan sebagai teks "YYYY-MM-DD".
  function ringkasKomplain() {
    const hari = toko.hariIni();
    const dari = (n) => tambahHari(hari, -(n - 1));
    const masuk = (n) => db.prepare('SELECT COUNT(*) AS n FROM komplain WHERE tanggal >= ?').get(dari(n)).n;
    const lama = db.prepare('SELECT dibuat_at, selesai_at FROM komplain WHERE selesai_at IS NOT NULL AND tanggal >= ?').all(dari(30))
      .map((k) => (new Date(k.selesai_at) - new Date(k.dibuat_at)) / 60000).filter((x) => x >= 0).sort((a, b) => a - b);
    const tengah = lama.length ? (lama[Math.floor((lama.length - 1) / 2)] + lama[Math.ceil((lama.length - 1) / 2)]) / 2 : null;
    return {
      terbuka: db.prepare('SELECT COUNT(*) AS n FROM komplain WHERE selesai_at IS NULL').get().n,
      tujuhHari: masuk(7), tigaPuluhHari: masuk(30), tengahMenit: tengah,
    };
  }
  const hariDari = (url, bawaan = 30) => ([1, 7, 30].includes(Number(url.searchParams.get('hari'))) ? Number(url.searchParams.get('hari')) : bawaan);
  const halamanKe = (url) => Math.max(1, Math.min(1000, Number(url.searchParams.get('hal')) || 1));
  const adaOutlet = (k) => (petaOutlet.has(k) ? k : null);
  const tanggalSah = (x) => (/^\d{4}-\d{2}-\d{2}$/.test(x || '') ? x : '');
  const isiPesanan = (daftar) => daftar.map((p) => ({ ...p, items: toko.itemPesanan(p.id) }));
  // Rata-rata menurut hari butuh lebih dari satu hari, jadi "hari ini" memakai sebulan. Grafik omzet di dashboard memakai per jam.
  const rentangGrafik = (r) => (r.hari === 1 ? analitik.rentang(30) : r);
  const chatHari = (jid, tgl) => db.prepare("SELECT peran, isi, waktu FROM riwayat WHERE jid = ? AND date(waktu, '+7 hours') = ? ORDER BY id LIMIT 300").all(jid, tgl);

  function saringTransaksi(url) {
    const ambil = (k) => (url.searchParams.get(k) || '').slice(0, 60);
    const q = { outlet: adaOutlet(ambil('outlet')) || '', status: ambil('status'), metode: ambil('metode'), dari: tanggalSah(ambil('dari')), sampai: tanggalSah(ambil('sampai')), cari: ambil('cari').trim() };
    const syarat = ["batal_alasan IS NOT 'diubah customer'"];
    const nilai = {};
    const pakai = (kolom, k, isi = q[k]) => { syarat.push(kolom); nilai[k] = isi; };
    if (q.outlet) pakai('outlet = @outlet', 'outlet');
    if (q.status === 'REFUND') syarat.push('perlu_refund = 1 AND refund_at IS NULL');
    else if (Object.hasOwn(LABEL_STATUS, q.status)) pakai('status = @status', 'status');
    if (['QR', 'TUNAI', 'WAITER'].includes(q.metode)) pakai('metode = @metode', 'metode');
    if (q.dari) pakai('tanggal >= @dari', 'dari');
    if (q.sampai) pakai('tanggal <= @sampai', 'sampai');
    if (q.cari) {
      const angka = q.cari.replace(/[\s-]/g, '').replace(/^0/, '62');
      pakai(/^\d+$/.test(angka) ? 'jid LIKE @cari' : 'nama LIKE @cari', 'cari', `%${/^\d+$/.test(angka) ? angka : q.cari}%`);
    }
    return { q: Object.fromEntries(Object.entries(q).filter(([, v]) => v)), where: syarat.join(' AND '), nilai };
  }

  const GET = {
    '/': (res, url, csrf) => {
      const r = analitik.rentang(hariDari(url));
      const cabang = analitik.perOutlet(r);
      return kirim(res, 200, tampilan.dashboard({
        r,
        kini: analitik.angka(r),
        dulu: analitik.angka({ dari: r.sebelumDari, sampai: r.sebelumSampai }),
        harian: r.hari === 1 ? null : analitik.harian(r),
        omzetJam: r.hari === 1 ? analitik.omzetPerJam(r) : null,
        cabang,
        sorotan: analitik.sorotan(r, cabang),
        menu: analitik.menuTerlaris(r, 6),
        bayar: analitik.bayar(r),
        corong: analitik.corong(r),
        peringatan: db.prepare('SELECT * FROM peringatan WHERE dibaca_at IS NULL ORDER BY id DESC LIMIT 15').all(),
        buka: config.outlet.filter((o) => toko.outletSudahBuka(o.kode)).length,
        jumlahOutlet: config.outlet.length,
        csrf,
        terhubung: statusWa(),
        info: info(),
      }));
    },

    '/cabang': (res, url, csrf) => {
      const r = analitik.rentang(hariDari(url));
      return kirim(res, 200, tampilan.cabangSemua({
        r,
        daftar: analitik.perOutlet(r).map((c) => ({ c, nomor: dataOutlet.nomorKasir(c.o.kode), buka: toko.outletSudahBuka(c.o.kode) })),
        csrf,
        info: info(),
      }));
    },

    '/outlet': (res, url, csrf) => {
      const o = petaOutlet.get(url.searchParams.get('kode'));
      if (!o) return kirim(res, 404, 'Outlet tidak ada.');
      const r = analitik.rentang(hariDari(url));
      const opsi = { ...r, outlet: o.kode };
      return kirim(res, 200, tampilan.outlet({
        o, r,
        a: analitik.angka(opsi),
        live: ringkas(o.kode),
        nomor: dataOutlet.nomorKasir(o.kode),
        harian: r.hari === 1 ? null : analitik.harian({ ...r, outlet: o.kode }),
        omzetJam: r.hari === 1 ? analitik.omzetPerJam({ ...r, outlet: o.kode }) : null,
        perJam: analitik.perJam(opsi),
        menu: analitik.menuTerlaris(opsi, 6),
        bayar: analitik.bayar(opsi),
        kecepatan: analitik.kecepatan(opsi),
        alasan: analitik.alasanGagal(opsi),
        pesanan: isiPesanan(db.prepare('SELECT * FROM pesanan WHERE outlet = ? AND tanggal_ambil >= ? ORDER BY tanggal_ambil, jam_ambil, id LIMIT 100').all(o.kode, toko.hariIni())),
        komplain: db.prepare('SELECT * FROM komplain WHERE outlet = ? ORDER BY id DESC LIMIT 6').all(o.kode),
        rating: db.prepare('SELECT * FROM rating WHERE outlet = ? ORDER BY dibuat_at DESC LIMIT 6').all(o.kode),
        csrf,
        info: info(),
      }));
    },

    '/transaksi': (res, url, csrf) => {
      const { q, where, nilai } = saringTransaksi(url);
      const hal = halamanKe(url);
      const daftar = db.prepare(`SELECT * FROM pesanan WHERE ${where} ORDER BY dibuat_at DESC, id DESC LIMIT 41 OFFSET ${(hal - 1) * 40}`).all(nilai);
      return kirim(res, 200, tampilan.transaksi({
        daftar: daftar.slice(0, 40),
        adaLagi: daftar.length > 40,
        ringkas: db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN lunas_at IS NOT NULL AND status <> 'BATAL' THEN total END), 0) AS omzet FROM pesanan WHERE ${where}`).get(nilai),
        q, hal, outletSemua: config.outlet, namaOutlet, csrf, info: info(),
      }));
    },

    '/transaksi/detail': (res, url, csrf) => {
      const p = toko.pesanan(Number(url.searchParams.get('id')) || 0);
      if (!p) return kirim(res, 404, 'Pesanan tidak ada.');
      return kirim(res, 200, tampilan.transaksiDetail({
        p,
        o: petaOutlet.get(p.outlet),
        items: toko.itemPesanan(p.id),
        jejak: db.prepare('SELECT waktu, aksi FROM log_aksi WHERE pesanan_id = ? ORDER BY id').all(p.id).filter((j) => !/KOMPLAIN/.test(j.aksi)),
        chat: chatHari(p.jid, p.tanggal),
        rating: db.prepare('SELECT * FROM rating WHERE pesanan_id = ?').get(p.id),
        komplain: db.prepare('SELECT * FROM komplain WHERE pesanan_id = ? ORDER BY id').all(p.id),
        csrf,
        info: info(),
      }));
    },

    '/chat': (res, url, csrf) => {
      const hasil = ['jadi', 'tidak'].includes(url.searchParams.get('hasil')) ? url.searchParams.get('hasil') : '';
      const tglPilih = tanggalSah(url.searchParams.get('tgl'));
      const cari = (url.searchParams.get('cari') || '').slice(0, 60).trim();
      const hal = halamanKe(url);
      const nilai = {};
      const luar = [];
      if (hasil) luar.push(hasil === 'jadi' ? 'pesanan > 0' : 'pesanan = 0');
      if (tglPilih) { luar.push('tgl = @tgl'); nilai.tgl = tglPilih; }
      if (cari) {
        const angka = cari.replace(/[\s-]/g, '').replace(/^0/, '62');
        luar.push(/^\d+$/.test(angka) ? 'jid LIKE @cari' : 'nama LIKE @cari');
        nilai.cari = `%${/^\d+$/.test(angka) ? angka : cari}%`;
      }
      // Satu percakapan = satu customer pada satu hari (WIB)
      const dasar = `SELECT c.*, pl.nama,
          (SELECT COUNT(*) FROM pesanan o WHERE o.jid = c.jid AND o.tanggal = c.tgl AND o.batal_alasan IS NOT 'diubah customer') AS pesanan
        FROM (SELECT jid, date(waktu, '+7 hours') AS tgl, MIN(waktu) AS mulai, COUNT(*) AS n, MIN(CASE WHEN peran = 'user' THEN id END) AS awal
              FROM riwayat GROUP BY jid, tgl HAVING awal IS NOT NULL) c
        LEFT JOIN pelanggan pl ON pl.jid = c.jid`;
      const where = luar.length ? `WHERE ${luar.join(' AND ')}` : '';
      const daftar = db.prepare(`SELECT x.*, r.isi AS pertama FROM (SELECT * FROM (${dasar}) ${where} ORDER BY mulai DESC LIMIT 41 OFFSET ${(hal - 1) * 40}) x JOIN riwayat r ON r.id = x.awal`).all(nilai);
      const q = Object.fromEntries(Object.entries({ hasil, tgl: tglPilih, cari }).filter(([, v]) => v));
      return kirim(res, 200, tampilan.chatSemua({
        daftar: daftar.slice(0, 40),
        adaLagi: daftar.length > 40,
        ringkas: db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(pesanan > 0), 0) AS jadi FROM (${dasar}) ${where}`).get(nilai),
        q, hal, csrf, info: info(),
      }));
    },

    '/chat/detail': (res, url, csrf) => {
      const jid = (url.searchParams.get('jid') || '').slice(0, 80);
      const tglPilih = tanggalSah(url.searchParams.get('tgl'));
      const chat = jid && tglPilih ? chatHari(jid, tglPilih) : [];
      if (!chat.length) return kirim(res, 404, 'Percakapan tidak ada.');
      return kirim(res, 200, tampilan.chatDetail({
        jid, tanggal: tglPilih, chat,
        nama: db.prepare('SELECT nama FROM pelanggan WHERE jid = ?').get(jid)?.nama,
        pesanan: db.prepare('SELECT * FROM pesanan WHERE jid = ? AND tanggal = ? ORDER BY id').all(jid, tglPilih),
        csrf,
        info: info(),
      }));
    },

    '/analitik': (res, url, csrf) => {
      const r = analitik.rentang(hariDari(url));
      const outletDipilih = adaOutlet(url.searchParams.get('outlet'));
      const opsi = { ...r, outlet: outletDipilih };
      return kirim(res, 200, tampilan.analitik({
        r, outletDipilih, outletSemua: config.outlet,
        kini: analitik.angka(opsi),
        perJam: analitik.perJam(opsi),
        perHari: analitik.perHari({ ...rentangGrafik(r), outlet: outletDipilih }),
        menu: analitik.menuTerlaris(opsi),
        bayar: analitik.bayar(opsi),
        alasan: analitik.alasanGagal(opsi),
        kecepatan: analitik.kecepatan(opsi),
        corong: outletDipilih ? null : analitik.corong(r),
        cabang: outletDipilih ? null : analitik.perOutlet(r),
        csrf,
        info: info(),
      }));
    },

    '/kelola': (res, url, csrf) => kirim(res, 200, tampilan.kelola({
      daftar: config.outlet.map((o) => ({ o, nomor: dataOutlet.nomorKasir(o.kode), qr: dataOutlet.qr(o.kode) })),
      pusat: [...config.pusat],
      csrf,
      info: info(),
    })),

    '/pengaturan': (res, url, csrf) => {
      const p = dataOutlet.pengaturan();
      const pesan = { simpan: 'Pengaturan tersimpan, langsung berlaku tanpa restart.' }[url.searchParams.get('ok')];
      return kirim(res, 200, tampilan.pengaturan({
        isian: { ...p, pusat: p.pusat.join('\n') },
        pesan,
        csrf,
        info: info(),
      }));
    },

    '/kelola/edit': (res, url, csrf) => {
      const kodeOutlet = url.searchParams.get('kode');
      if (!kodeOutlet) return halamanIsian(res, csrf, { isian: { aktif: true }, baru: true });
      const o = petaOutlet.get(kodeOutlet);
      if (!o) return kirim(res, 404, 'Outlet tidak ada.');
      const pesan = {
        simpan: 'Tersimpan, langsung berlaku.',
        qr: 'QR diganti, langsung berlaku.',
        pin: 'PIN disimpan. Layar yang sedang terbuka harus masuk lagi.',
        staf: 'Nomor Kasir & Dapur bot pemesanan tersimpan, langsung berlaku tanpa restart.',
      }[url.searchParams.get('ok')];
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
      selesai: komplainDenganBalasan(db.prepare(`SELECT * FROM komplain WHERE selesai_at IS NOT NULL ORDER BY selesai_at DESC LIMIT ${config.kantor ? 50 : 20}`).all()),
      ringkas: config.kantor ? ringkasKomplain() : null,
      namaOutlet,
      csrf,
      info: info(),
      pesan: { terkirim: 'Balasan masuk antrean kirim.', ditutup: 'Komplain ditutup.' }[url.searchParams.get('ok')],
    })),

    '/komplain/foto': (res, url) => kirimFoto(res, db.prepare('SELECT gambar FROM komplain WHERE id = ?').get(Number(url.searchParams.get('id')))?.gambar),

    '/biaya': (res, url, csrf) => halamanBiaya(res, csrf, {
      bulan: url.searchParams.get('bulan'),
      outletDipilih: adaOutlet(url.searchParams.get('outlet')),
      pesan: { setuju: 'Disetujui.', tolak: 'Ditolak, pelapor dikabari.', tambah: 'Tercatat.', batal: 'Dibatalkan, tidak ikut dihitung lagi.', basi: 'Sudah diputuskan sebelumnya.' }[url.searchParams.get('ok')],
    }),

    '/biaya/foto': (res, url) => kirimFoto(res, biaya.satu(Number(url.searchParams.get('id')) || 0)?.foto),

    '/laporan': (res, url, csrf) => kirim(res, 200, tampilanLaba.laporan({
      daftar: Object.entries(JENIS).map(([jenis, label]) => {
        const p = periode(jenis, toko.hariIni());
        return [jenis, label, p.dari === p.sampai ? labelTanggal(p.dari) : `${labelTanggal(p.dari)} sampai ${labelTanggal(p.sampai)}`];
      }),
      otomatis: config.pusat.size ? [...config.laporanOtomatis] : [],
      csrf,
      info: info(),
    })),

    '/laporan/unduh': (res, url) => {
      const l = laporan.buat(url.searchParams.get('jenis'));
      if (!l) return kirim(res, 404, 'Laporan tidak ada.');
      return kirim(res, 200, l.teks, { 'Content-Type': 'text/markdown; charset=utf-8', 'Content-Disposition': `attachment; filename="${l.nama}"` });
    },

    '/laba': (res, url, csrf) => {
      const bulan = bulanDari(url.searchParams.get('bulan'));
      const outletDipilih = adaOutlet(url.searchParams.get('outlet'));
      const cabang = laba.perOutlet(bulan);
      return kirim(res, 200, tampilanLaba.laba({
        bulan, outletDipilih, cabang,
        total: gabung(outletDipilih ? cabang.filter((c) => c.outlet === outletDipilih) : cabang),
        outletSemua: config.outlet,
        namaOutlet,
        contoh: buatStok(toko).resepContoh(),
        csrf,
        info: info(),
      }));
    },

    '/rating': (res, url, csrf) => {
      const r = analitik.rentang(hariDari(url));
      const nilai = [r.dari, r.sampai];
      const hitung = new Map(db.prepare('SELECT rekomendasi, COUNT(*) AS n FROM rating WHERE tanggal BETWEEN ? AND ? GROUP BY rekomendasi').all(...nilai).map((x) => [x.rekomendasi, x.n]));
      return kirim(res, 200, tampilan.rating({
        r,
        sebaran: [1, 0].map((suka) => ({ suka, n: hitung.get(suka) || 0 })),
        perOutlet: db.prepare(`SELECT outlet, 100.0 * AVG(rekomendasi) AS persen, COUNT(*) AS n, SUM(rekomendasi = 0) AS tidak FROM rating
          WHERE tanggal BETWEEN ? AND ? GROUP BY outlet ORDER BY persen, n DESC`).all(...nilai),
        alasan: db.prepare(`SELECT MIN(TRIM(ulasan)) AS alasan, COUNT(*) AS n FROM rating
          WHERE rekomendasi = 0 AND TRIM(COALESCE(ulasan, '')) != '' AND tanggal BETWEEN ? AND ? GROUP BY LOWER(TRIM(ulasan)) ORDER BY n DESC, alasan LIMIT 10`).all(...nilai),
        terbaru: db.prepare('SELECT * FROM rating ORDER BY dibuat_at DESC LIMIT 50').all(),
        namaOutlet,
        csrf,
        info: info(),
      }));
    },
  };

  // Riwayat konsultasi disimpan di sesi login: hilang saat keluar atau bot direstart
  async function tanyaKonsul(res, form, token) {
    if (!konsul) return kirimJson(res, 404, { galat: 'AI belum diatur.' });
    const s = sesi.get(token);
    const pertanyaan = String(form.get('pesan') || '').trim().slice(0, MAKS_PERTANYAAN);
    if (!pertanyaan) return kirimJson(res, 400, { galat: 'Pertanyaannya masih kosong.' });
    if (s.sibuk) return kirimJson(res, 429, { galat: 'Jawaban sebelumnya masih dikerjakan.' });
    s.sibuk = true;
    try {
      s.konsul ||= [];
      return kirimJson(res, 200, { jawaban: await konsul.tanya(s.konsul, pertanyaan) });
    } catch (err) {
      console.error('⚠️  Konsultasi AI gagal:', err.message);
      return kirimJson(res, 502, { galat: 'AI sedang tidak bisa dihubungi. Coba lagi sebentar.' });
    } finally {
      s.sibuk = false;
    }
  }

  const POST = {
    '/konsul': (res, form, s) => tanyaKonsul(res, form, s.token),
    '/konsul/hapus': (res, form, s) => {
      sesi.get(s.token).konsul = [];
      return kirimJson(res, 200, {});
    },
    '/komplain/balas': (res, form) => {
      const terkirim = pusat.balasKomplain(Number(form.get('id')), String(form.get('pesan') || '').trim().slice(0, 500), 'web');
      alihkan(res, terkirim ? '/komplain?ok=terkirim' : '/komplain');
    },
    '/kelola/simpan': (res, form, s) => {
      const baru = form.get('baru') === '1';
      const isian = Object.fromEntries(['kode', 'nama', 'kota', 'area', 'alamat', 'maps', 'lat', 'lng', 'manager', 'kasir'].map((k) => [k, form.get(k) || '']));
      isian.aktif = form.get('aktif') === '1';
      const hasil = dataOutlet.simpan(isian, { baru });
      if (hasil.galat) return halamanIsian(res, s.csrf, { isian, baru, galat: hasil.galat, status: 400 });
      return alihkan(res, `/kelola/edit?kode=${hasil.kode}&ok=simpan`);
    },
    '/pengaturan': (res, form, s) => {
      const isian = {
        pusat: form.get('pusat') || '',
        jam_buka: form.get('jam_buka') || '',
        last_order: form.get('last_order') || '',
        jam_tutup: form.get('jam_tutup') || '',
        laporan: form.getAll('laporan'),
      };
      const hasil = dataOutlet.simpanPengaturan(isian);
      if (hasil.galat) {
        return kirim(res, 400, tampilan.pengaturan({ isian, galat: hasil.galat, csrf: s.csrf, info: info() }));
      }
      return alihkan(res, '/pengaturan?ok=simpan');
    },
    '/kelola/pin': (res, form, s) => {
      const o = petaOutlet.get(form.get('kode'));
      if (!o) return kirim(res, 404, 'Outlet tidak ada.');
      const galat = staf.simpanPin(o.kode, String(form.get('pin') || '').trim());
      if (galat) return halamanIsian(res, s.csrf, { isian: isianDari(o), baru: false, galat: [galat], status: 400 });
      return alihkan(res, `/kelola/edit?kode=${o.kode}&ok=pin`);
    },
    '/kelola/staf-bot': (res, form, s) => {
      const o = petaOutlet.get(form.get('kode'));
      if (!o || !sumber || !config.sumber || o.kode !== config.sumber.outlet) return kirim(res, 404, 'Outlet tidak mendukung pengaturan ini.');
      const kasirTeks = String(form.get('kasir_bot') || '');
      const dapurTeks = String(form.get('dapur_bot') || '');
      // Form lama tanpa kotak manager: daftar manager dibiarkan
      const managerTeks = form.has('manager_bot') ? String(form.get('manager_bot') || '') : null;
      const versi = String(form.get('versi_staf') || '') || null;
      const hasil = sumber.simpanStaf({ kasirTeks, dapurTeks, managerTeks, versi });
      if (hasil.galat) {
        // Versi lama tetap dibawa: kalau daftarnya sudah diubah pihak lain, simpan ulang tetap ditolak sampai dimuat ulang
        return halamanIsian(res, s.csrf, {
          isian: isianDari(o), baru: false, galat: hasil.galat, status: 400,
          stafBot: { kasir: kasirTeks, dapur: dapurTeks, manager: managerTeks ?? '', versi },
        });
      }
      return alihkan(res, `/kelola/edit?kode=${o.kode}&ok=staf`);
    },
    '/komplain/selesai': (res, form) => {
      pusat.tutupKomplain(Number(form.get('id')), 'web');
      alihkan(res, '/komplain?ok=ditutup');
    },
    '/biaya/putuskan': (res, form) => {
      const setuju = form.get('setuju') === '1';
      const alasan = setuju ? '' : String(form.get('alasan') || '').replace(/\s+/g, ' ').trim().slice(0, 200);
      const hasil = biaya.putuskan(Number(form.get('id')) || 0, setuju, 'web', alasan);
      alihkan(res, `/biaya?ok=${hasil ? (setuju ? 'setuju' : 'tolak') : 'basi'}`);
    },
    '/biaya/tambah': (res, form, s) => {
      const isian = Object.fromEntries(['outlet', 'kategori', 'nominal', 'tanggal', 'keterangan'].map((k) => [k, form.get(k) || '']));
      const galat = biaya.catatPusat(isian);
      if (galat) return halamanBiaya(res, s.csrf, { isian, galat, status: 400 });
      return alihkan(res, `/biaya?ok=tambah&bulan=${isian.tanggal.slice(0, 7)}`);
    },
    '/biaya/batalkan': (res, form) => {
      const berhasil = biaya.batalkan(Number(form.get('id')) || 0, 'web');
      alihkan(res, berhasil ? '/biaya?ok=batal' : '/biaya');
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

  const ruteStok = buatRuteStok({ toko, config, kirim, alihkan, info, kirimFoto, bulanDari });
  Object.assign(GET, ruteStok.GET);
  Object.assign(POST, ruteStok.POST);

  async function bacaJson(req, maks = 15 * 1024 * 1024) {
    const badan = await bacaBiner(req, maks);
    if (!badan) return null;
    try { return JSON.parse(badan.toString('utf8')); } catch { return undefined; }
  }

  // Endpoint bridge hanya untuk bot pemesanan di mesin yang sama. Lewat reverse proxy, permintaan dari internet
  // juga terlihat datang dari 127.0.0.1, jadi yang membawa header proxy ditolak seolah halamannya tidak ada,
  // dan tebakan secret dibatasi. true = boleh lanjut; false = jawaban penolakan sudah dikirim.
  const gagalBridge = { n: 0, sampai: 0 };
  function bolehBridge(req, res) {
    if (HEADER_PROXY.some((h) => req.headers[h] !== undefined)) {
      kirimJson(res, 404, { galat: 'Tidak ditemukan' });
      return false;
    }
    const lokal = /^(::1|127\.|::ffff:127\.)/.test(req.socket.remoteAddress || '');
    if (!lokal || !config.bridge || !app) {
      kirimJson(res, 403, { galat: 'Ditolak' });
      return false;
    }
    const masihDikunci = gagalBridge.sampai > Date.now();
    if (masihDikunci && gagalBridge.n >= MAKS_GAGAL_BRIDGE) {
      kirimJson(res, 429, { galat: 'Terlalu banyak percobaan' });
      return false;
    }
    if (!sama(req.headers['x-bridge-secret'] || '', config.bridge.secret)) {
      gagalBridge.n = masihDikunci ? gagalBridge.n + 1 : 1;
      gagalBridge.sampai = Date.now() + KUNCI_MS;
      if (gagalBridge.n === MAKS_GAGAL_BRIDGE) {
        console.warn('⚠️  Bridge dikunci 15 menit: terlalu banyak secret salah. Samakan WA_BRIDGE_SECRET dengan BRIDGE_SECRET bot pemesanan.');
      }
      kirimJson(res, 403, { galat: 'Ditolak' });
      return false;
    }
    return true;
  }

  async function terimaBridgeMasuk(req, res) {
    if (!bolehBridge(req, res)) return undefined;
    const body = await bacaJson(req);
    if (!body || typeof body !== 'object') return kirimJson(res, 400, { galat: 'JSON tidak valid' });
    const pesan = {
      id: body.id || `bridge_${Date.now()}`,
      jid: String(body.jid || ''),
      nomorLain: Array.isArray(body.nomorLain) ? body.nomorLain : [],
      teks: String(body.teks || ''),
      media: body.media || null,
      lokasi: null,
    };
    // Hanya dikirim bot pemesanan versi baru; tanpa tanda ini layakBridge memakai tebakan lama
    if (typeof body.perintahBotPemesanan === 'boolean') pesan.perintahBotPemesanan = body.perintahBotPemesanan;
    if (!pesan.jid) return kirimJson(res, 400, { galat: 'jid kosong' });
    const cocok = app.layakBridge(pesan, { hanyaPerintah: !!body.hanyaJikaPerintahBackOffice });
    if (!cocok) return kirimJson(res, 200, { ditangani: false });
    if (body.cekSaja) return kirimJson(res, 200, { ditangani: true, butuhFoto: pesan.media === 'gambar' });

    if (body.gambarBase64 && typeof body.gambarBase64 === 'string') {
      try {
        const buf = Buffer.from(body.gambarBase64, 'base64');
        const ext = buf.length > 4 && buf[0] === 0x89 && buf[1] === 0x50 ? '.png' : '.jpg';
        fs.mkdirSync(config.dirBukti, { recursive: true });
        const file = path.join(config.dirBukti, `bridge_${Date.now()}_${String(pesan.id).replace(/\W/g, '').slice(-12)}${ext}`);
        fs.writeFileSync(file, buf);
        pesan.gambar = file;
      } catch (err) {
        console.error('❌ Bridge gagal simpan foto:', err.message);
      }
    }
    Promise.resolve(app.terima(pesan))
      .then(() => onBridgeOutbox?.())
      .catch((err) => console.error('❌ Bridge gagal proses pesan:', err.message));
    return kirimJson(res, 200, { ditangani: true });
  }

  // Nomor manager & pusat: bot pemesanan hanya meneruskan chat dari nomor ini, dan tahu chat mana yang
  // bukan dari customer walau back office sedang mati
  function kirimStafBridge(req, res) {
    if (!bolehBridge(req, res)) return undefined;
    return kirimJson(res, 200, { nomor: app.nomorBackOffice(), owner: [...config.pusat] });
  }

  async function layani(req, res) {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/_bridge/masuk' && req.method === 'POST') return terimaBridgeMasuk(req, res);
    if (url.pathname === '/_bridge/staf' && req.method === 'GET') return kirimStafBridge(req, res);
    if (url.pathname === '/login') return req.method === 'POST' ? masuk(req, res) : kirim(res, 200, tampilan.login(null, config.menu.merek));

    // Layar dapur dan kasir punya login sendiri (PIN outlet)
    if (url.pathname.startsWith('/s/')) return staf.layani(req, res, url);

    const s = sesiDari(req);
    // Panel konsultasi memanggil lewat fetch: beri jawaban yang bisa dibacanya, bukan halaman login
    if (!s) return url.pathname.startsWith('/konsul') ? kirimJson(res, 401, { galat: 'Sesi berakhir. Muat ulang halaman.' }) : alihkan(res, '/login');

    if (req.method === 'GET' && url.pathname === '/konsul.js') return kirim(res, 200, SKRIP_KONSUL, { 'Content-Type': 'text/javascript; charset=utf-8' });
    if (req.method === 'GET' && url.pathname === '/konsul') return kirimJson(res, 200, { riwayat: sesi.get(s.token).konsul || [] });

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
