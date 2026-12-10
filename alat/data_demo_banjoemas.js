// Data contoh sebulan untuk back office Banjoemas (MODE=kantor): penjualan ditarik dari database Kang Bawor
// (buat dulu dengan `node data_demo.js` di folder harga-petani-pos), lalu diisi resep, stok, dan biaya.
//
//   npm run demo-banjoemas                          pakai ..\harga-petani-pos\resto-bot-demo.db
//   npm run demo-banjoemas -- --sumber=D:\demo.db   sumber penjualan lain
//   npm run demo-banjoemas -- --keluaran=runtime/lain.db
//
// Hasilnya runtime/banjoemas-demo.db (database terpisah, runtime/roscik.db tidak tersentuh) dan
// runtime/banjoemas-demo.env. Cara menjalankannya: docs/DEMO-BANJOEMAS.md.
// Resep, harga bahan, dan biaya di sini karangan (resep ditandai "contoh"), bukan angka sungguhan Banjoemas.
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { muatConfig } = require('../src/config');
const { bukaDb } = require('../src/db');
const { buatApp } = require('../src/app');
const { buatStok } = require('../src/stok');
const { buatKeuangan } = require('../src/keuangan');
const { tambahHari } = require('../src/waktu');
const { imporMenu } = require('./impor_menu');

const AKAR = path.join(__dirname, '..');
const argumen = process.argv.slice(2);
const opsi = (nama, awal) => {
  const a = argumen.find((x) => x.startsWith(`--${nama}=`));
  return a ? a.slice(nama.length + 3) : awal;
};
const SUMBER = path.resolve(AKAR, opsi('sumber', path.join('..', 'harga-petani-pos', 'resto-bot-demo.db')));
const KELUARAN = path.resolve(AKAR, opsi('keluaran', path.join('runtime', 'banjoemas-demo.db')));
const DIR_DATA = path.join(AKAR, 'data-banjoemas');
const OUTLET = 'BNJ';
const MANAJER = '628000000101@s.whatsapp.net';

function pengacak(benih) {
  let a = benih >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const acak = pengacak(21);
const antara = (a, b) => a + Math.floor(acak() * (b - a + 1));
const satu = (d) => d[Math.floor(acak() * d.length)];

// ---------- bahan dan resep contoh ----------
const BAHAN = [
  ['Tempe', 'g', 20], ['Tepung bumbu', 'g', 18], ['Minyak goreng', 'ml', 17], ['Singkong', 'g', 12], ['Jagung manis', 'g', 14],
  ['Daun bawang & sayur', 'g', 22], ['Ayam', 'g', 38], ['Daging sapi', 'g', 130], ['Daging kambing', 'g', 150], ['Ikan', 'g', 60],
  ['Udang & cumi', 'g', 110], ['Telur', 'butir', 2300], ['Beras', 'g', 14], ['Mie', 'g', 20], ['Pisang', 'g', 16], ['Santan', 'ml', 25],
  ['Bumbu dapur', 'g', 45], ['Kacang bumbu sate', 'g', 40], ['Sambal & kecap', 'g', 30], ['Biji kopi', 'g', 400], ['Susu segar', 'ml', 20],
  ['Gula aren', 'g', 30], ['Gula pasir', 'g', 16], ['Sirup & flavor', 'ml', 35], ['Bubuk matcha & coklat', 'g', 250], ['Teh', 'g', 120],
  ['Buah segar', 'g', 28], ['Jahe & rempah', 'g', 60], ['Es batu', 'g', 2], ['Air mineral botol', 'botol', 3500], ['Cup & sedotan', 'pcs', 900],
];
const HARGA_BAHAN = new Map(BAHAN.map(([n, , h]) => [n, h]));
const SATUAN_BAHAN = new Map(BAHAN.map(([n, s]) => [n, s]));

// Porsi modal bahan dari harga jual, per jenis menu
function persenModal(grup) {
  const g = grup.toLowerCase();
  if (g.includes('manual')) return 0.22;
  if (g.includes('kopi')) return 0.25;
  if (g.includes('non coffee')) return 0.28;
  if (g.includes('tea')) return 0.22;
  if (g.includes('tradisional')) return 0.26;
  if (g.includes('refresh')) return 0.28;
  if (g.includes('jus')) return 0.32;
  if (g.includes('gorengan')) return 0.3;
  if (g.includes('rebusan')) return 0.33;
  if (g.includes('sroto') || g.includes('soto')) return 0.36;
  if (g.includes('nasi')) return 0.34;
  if (g.includes('tongseng')) return 0.4;
  if (g.includes('sate')) return 0.38;
  if (g.includes('cimplung')) return 0.3;
  return 0.32;
}

function bahanUtama(nama, grup) {
  const n = nama.toLowerCase();
  const aturan = [[/tempe|mendoan/, 'Tempe'], [/jagung|bakwan/, 'Jagung manis'], [/singkong|ubi|tape|cimplung/, 'Singkong'], [/pisang/, 'Pisang'],
    [/ayam/, 'Ayam'], [/kambing/, 'Daging kambing'], [/udang|cumi/, 'Udang & cumi'], [/ikan|lele|gurame|nila/, 'Ikan'],
    [/telur|dadar/, 'Telur'], [/mie|bakmi/, 'Mie'], [/daging|sapi|steak|iga|rawon/, 'Daging sapi']];
  const cocok = aturan.find(([re]) => re.test(n));
  if (cocok) return cocok[1];
  const g = grup.toLowerCase();
  if (g.includes('soto') || g.includes('sroto')) return 'Ayam';
  if (g.includes('nasi')) return 'Beras';
  if (g.includes('tongseng')) return 'Daging kambing';
  if (g.includes('sate')) return 'Daging sapi';
  return 'Daun bawang & sayur';
}

// [bahan, bagian dari modal] untuk satu menu
function bagianResep(m) {
  const n = m.nama.toLowerCase();
  const g = m.grup.toLowerCase();
  if (/air mineral/.test(n)) return [['Air mineral botol', null]];
  if (m.kategori === 'minum') {
    const dasar = [['Cup & sedotan', null], ['Es batu', 0.02]];
    if (g.includes('manual')) return [...dasar, ['Biji kopi', 0.8]];
    if (g.includes('kopi')) return [...dasar, ['Biji kopi', 0.35], ['Susu segar', 0.25], /aren/.test(n) ? ['Gula aren', 0.25] : ['Sirup & flavor', 0.15]];
    if (/matcha|coklat|cokelat|chocolate|taro|velvet/.test(n) || g.includes('non coffee')) return [...dasar, ['Bubuk matcha & coklat', 0.4], ['Susu segar', 0.3], ['Gula pasir', 0.05]];
    if (g.includes('jus')) return [...dasar, ['Buah segar', 0.72], ['Gula pasir', 0.08]];
    if (g.includes('tradisional')) return [...dasar, ['Jahe & rempah', 0.4], ['Gula aren', 0.35]];
    if (g.includes('tea')) return [...dasar, ['Teh', 0.25], ['Buah segar', 0.3], ['Gula pasir', 0.1], ['Sirup & flavor', 0.15]];
    return [...dasar, ['Sirup & flavor', 0.5], ['Buah segar', 0.2], ['Gula pasir', 0.05]];
  }
  const utama = bahanUtama(m.nama, m.grup);
  const lain = [['Bumbu dapur', 0.14], ['Minyak goreng', 0.1], ['Sambal & kecap', 0.08], ['Daun bawang & sayur', 0.1]];
  if (g.includes('gorengan')) return [[utama, 0.45], ['Tepung bumbu', 0.15], ['Minyak goreng', 0.18], ['Sambal & kecap', 0.1]];
  if (g.includes('soto') || g.includes('sroto')) return [[utama, 0.35], ['Beras', 0.1], ['Santan', 0.1], ...lain];
  if (g.includes('nasi')) return [[utama, 0.35], ['Beras', 0.2], ['Telur', 0.1], ...lain.slice(0, 3)];
  if (g.includes('sate')) return [[utama, 0.5], ['Kacang bumbu sate', 0.15], ['Bumbu dapur', 0.1], ['Sambal & kecap', 0.08]];
  if (g.includes('cimplung')) return [[utama, 0.5], ['Gula aren', 0.15], ['Santan', 0.12], ['Tepung bumbu', 0.1]];
  return [[utama, 0.45], ...lain];
}

function resepUntuk(m) {
  const target = m.harga * persenModal(m.grup);
  // Bahan yang muncul dua kali (mis. bahan utama sama dengan bumbu dasar) digabung jadi satu baris
  const gabung = new Map();
  for (const [bahan, bagian] of bagianResep(m)) gabung.set(bahan, bagian === null ? null : (gabung.get(bahan) || 0) + bagian);
  return [...gabung].map(([bahan, bagian]) => {
    const harga = HARGA_BAHAN.get(bahan);
    const satuan = SATUAN_BAHAN.get(bahan);
    if (bagian === null) return [bahan, 1];
    const mentah = (target * bagian) / harga;
    if (['butir', 'botol', 'pcs'].includes(satuan)) return [bahan, Math.max(1, Math.round(mentah))];
    return [bahan, mentah >= 50 ? Math.max(5, Math.round(mentah / 5) * 5) : Math.max(1, Math.round(mentah))];
  });
}

// ---------- tanggal ----------
const iso = (tgl, jam = 12) => new Date(new Date(`${tgl}T00:00:00Z`).getTime() + (jam - 7) * 3600 * 1000).toISOString();
const hariKe = (tgl) => new Date(`${tgl}T00:00:00Z`).getUTCDay();
const NAMA_BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const rp = (n) => `Rp${Math.round(n).toLocaleString('id-ID')}`;

function utama() {
  if (!fs.existsSync(SUMBER)) {
    console.error(`Database penjualan Kang Bawor tidak ada: ${SUMBER}\nBuat dulu: di folder harga-petani-pos jalankan  node data_demo.js\natau tunjuk lain dengan --sumber=...`);
    process.exitCode = 1;
    return;
  }
  if (KELUARAN === path.join(AKAR, 'runtime', 'roscik.db')) {
    console.error('Menolak menimpa runtime/roscik.db (database bot yang dipakai). Pakai --keluaran=runtime/banjoemas-demo.db');
    process.exitCode = 1;
    return;
  }

  // Penjualan pertama menentukan SUMBER_MULAI, supaya sebulan penuh ikut ditarik
  const asal = new Database(SUMBER, { readonly: true });
  const mulai = asal.prepare("SELECT MIN(tanggal) AS t FROM pesanan WHERE status = 'SELESAI'").get().t;
  asal.close();
  if (!mulai) {
    console.error('Database sumber belum punya pesanan lunas.');
    process.exitCode = 1;
    return;
  }

  // Menu: id lama dipertahankan, jadi aman diulang
  const impor = imporMenu({ asal: path.dirname(SUMBER), tujuan: DIR_DATA, kodeOutlet: OUTLET });
  console.log(`Menu: ${impor.jumlah} item dari ${path.join(path.dirname(SUMBER), 'data_menu')}`);

  for (const akhiran of ['', '-wal', '-shm', '-journal']) fs.rmSync(`${KELUARAN}${akhiran}`, { force: true });
  fs.mkdirSync(path.dirname(KELUARAN), { recursive: true });
  const env = {
    MODE: 'kantor', DATA_DIR: 'data-banjoemas', SUMBER_PENJUALAN: SUMBER, SUMBER_MULAI: mulai,
    DB_PATH: path.relative(AKAR, KELUARAN), KASIR: `${OUTLET}:${MANAJER.split('@')[0]}`, PUSAT: '628000000900',
  };
  const config = muatConfig(env, DIR_DATA);
  const db = bukaDb(KELUARAN);
  const app = buatApp({ db, config, ai: null, llm: null, llmKonsul: null });
  const { toko } = app;
  const stok = buatStok(toko);
  const hariIni = toko.hariIni();

  // 1. Bahan dan resep (contoh)
  console.log('Mengisi bahan dan resep contoh...');
  const idBahan = new Map();
  db.transaction(() => {
    for (const [nama, satuan, harga] of BAHAN) idBahan.set(nama, Number(db.prepare('INSERT INTO bahan (nama, satuan, harga) VALUES (?, ?, ?)').run(nama, satuan, harga).lastInsertRowid));
    for (const m of config.menu.item) {
      for (const [bahan, qty] of resepUntuk(m)) db.prepare('INSERT INTO resep (kunci, bahan_id, qty) VALUES (?, ?, ?)').run(m.id, idBahan.get(bahan), qty);
    }
    db.prepare("INSERT OR REPLACE INTO pengaturan (kunci, nilai) VALUES ('resep_contoh', '1')").run();
  })();

  // 2. Penjualan dari Kang Bawor, lalu pemakaian bahannya
  console.log('Menarik penjualan dari Kang Bawor...');
  const tarik = app.sumber.tarik();
  stok.catatPemakaian();
  console.log(`  ${tarik.baru} pesanan lunas ditarik${tarik.asing.size ? `, menu belum dikenal: ${[...tarik.asing].join(', ')}` : ''}`);

  // 3. Stok: hitungan awal, belanja tiap tiga hari, sedikit terbuang, dua kali hitung ulang
  console.log('Mengisi stok bahan...');
  const mutasi = db.prepare(`INSERT INTO mutasi_bahan (outlet, bahan_id, jenis, qty, harga, catatan, oleh, tanggal, dibuat_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const tulisMutasi = (bahan, jenis, qty, tgl, catatan = null, harga = HARGA_BAHAN.get(bahan)) => {
    const bulat = Math.round(qty * 1000) / 1000;
    mutasi.run(OUTLET, idBahan.get(bahan), jenis, bulat, harga, catatan, 'web', tgl, iso(tgl));
  };
  const pakai = new Map(); // bahan -> Map(tanggal -> jumlah)
  for (const r of db.prepare(`SELECT b.nama, m.tanggal, -SUM(m.qty) AS n FROM mutasi_bahan m JOIN bahan b ON b.id = m.bahan_id
      WHERE m.jenis = 'PAKAI' GROUP BY b.nama, m.tanggal`).all()) {
    if (!pakai.has(r.nama)) pakai.set(r.nama, new Map());
    pakai.get(r.nama).set(r.tanggal, r.n);
  }
  const pakaiRentang = (bahan, dari, hari) => {
    let jumlah = 0;
    for (let i = 0; i < hari; i += 1) jumlah += pakai.get(bahan)?.get(tambahHari(dari, i)) || 0;
    return jumlah;
  };
  const bulatkanBeli = (bahan, qty) => {
    const satuan = SATUAN_BAHAN.get(bahan);
    if (['butir', 'botol', 'pcs'].includes(satuan)) return Math.ceil(qty);
    return qty >= 1000 ? Math.ceil(qty / 500) * 500 : Math.ceil(qty / 100) * 100;
  };
  const belanjaPerTanggal = new Map(); // tanggal -> rupiah
  db.transaction(() => {
    for (const bahan of idBahan.keys()) {
      if (!pakai.has(bahan)) continue;
      let sisa = bulatkanBeli(bahan, pakaiRentang(bahan, mulai, 3) * 1.1);
      tulisMutasi(bahan, 'AWAL', sisa, mulai);
      // Tiap tiga hari belanja secukupnya: stok naik sampai cukup tiga hari ke depan, ditambah sedikit cadangan
      for (let tgl = tambahHari(mulai, 3); tgl <= hariIni; tgl = tambahHari(tgl, 3)) {
        sisa -= pakaiRentang(bahan, tambahHari(tgl, -3), 3);
        const jumlah = bulatkanBeli(bahan, pakaiRentang(bahan, tgl, 3) * 1.15 - Math.max(0, sisa));
        if (jumlah <= 0) continue;
        sisa += jumlah;
        const harga = Math.round(HARGA_BAHAN.get(bahan) * (0.97 + acak() * 0.06) * 100) / 100;
        tulisMutasi(bahan, 'MASUK', jumlah, tgl, `dibeli ${rp(jumlah * harga)}`, harga);
        belanjaPerTanggal.set(tgl, (belanjaPerTanggal.get(tgl) || 0) + jumlah * harga);
      }
    }
    // Sedikit terbuang tiap minggu
    const alasanBuang = ['basi karena kulkas mati sebentar', 'tumpah saat dipindah', 'melewati masa simpan', 'salah masak, tidak jadi dijual'];
    const sering = ['Ayam', 'Daging sapi', 'Buah segar', 'Susu segar', 'Daun bawang & sayur', 'Tempe', 'Santan'];
    for (let tgl = tambahHari(mulai, 4); tgl <= hariIni; tgl = tambahHari(tgl, 7)) {
      for (let k = 0; k < 2; k += 1) {
        const bahan = satu(sering);
        const rata = pakaiRentang(bahan, tambahHari(tgl, -7), 7) / 7;
        if (rata > 0) tulisMutasi(bahan, 'BUANG', -Math.max(1, Math.round(rata * (0.3 + acak() * 0.5))), tgl, satu(alasanBuang));
      }
    }
    // Hitung ulang dua kali: stok fisik sedikit di bawah catatan untuk beberapa bahan (selisih stok)
    for (const hari of [tambahHari(mulai, Math.floor(antara(14, 18))), tambahHari(hariIni, -1)]) {
      if (hari > hariIni) continue;
      const catatan = new Map(db.prepare(`SELECT b.nama, SUM(m.qty) AS stok FROM mutasi_bahan m JOIN bahan b ON b.id = m.bahan_id
        WHERE m.tanggal <= ? GROUP BY b.nama`).all(hari).map((x) => [x.nama, x.stok]));
      for (const bahan of ['Ayam', 'Daging sapi', 'Biji kopi', 'Telur', 'Beras', 'Minyak goreng', 'Susu segar']) {
        const sistem = catatan.get(bahan);
        if (sistem > 0 && acak() < 0.8) tulisMutasi(bahan, 'HITUNG', -sistem * (0.01 + acak() * 0.04), hari, 'hitung fisik di gudang');
      }
    }
    // Kemarin bahan yang hampir habis sudah dibelikan, kecuali tiga yang paling mepet: itulah daftar "menipis" hari ini
    const kemarin = tambahHari(hariIni, -1);
    const keadaanAkhir = db.prepare('SELECT b.nama, SUM(m.qty) AS stok FROM mutasi_bahan m JOIN bahan b ON b.id = m.bahan_id GROUP BY b.nama').all()
      .map((x) => ({ ...x, rata: pakaiRentang(x.nama, tambahHari(hariIni, -7), 7) / 7 })).filter((x) => x.rata > 0);
    const mepet = new Set(keadaanAkhir.map((x) => ({ nama: x.nama, hari: x.stok / x.rata })).filter((x) => x.hari >= 0.5).sort((a, b) => a.hari - b.hari).slice(0, 3).map((x) => x.nama));
    for (const x of keadaanAkhir) {
      if (mepet.has(x.nama)) {
        // Batas minimum di atas sisa stok, supaya pasti masuk daftar menipis
        db.prepare('UPDATE bahan SET minimum = ? WHERE id = ?').run(Math.ceil(Math.max(x.stok, 0) * 1.2), idBahan.get(x.nama));
      } else if (x.stok < x.rata * 3) {
        const jumlah = bulatkanBeli(x.nama, x.rata * 3.5 - x.stok);
        const harga = HARGA_BAHAN.get(x.nama);
        tulisMutasi(x.nama, 'MASUK', jumlah, kemarin, `dibeli ${rp(jumlah * harga)}`, harga);
        belanjaPerTanggal.set(kemarin, (belanjaPerTanggal.get(kemarin) || 0) + jumlah * harga);
      }
    }
  })();

  // 4. Biaya
  console.log('Mengisi biaya...');
  const biaya = db.prepare(`INSERT INTO biaya (outlet, tanggal, kategori, nominal, keterangan, pelapor, status, dibuat_at, diputus_at, diputus_oleh, alasan)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const tulisBiaya = (tgl, kategori, nominal, keterangan, { pelapor = 'web', status = 'DISETUJUI', alasan = null } = {}) => {
    const diputus = status === 'MENUNGGU' ? null : iso(tgl, 18);
    biaya.run(OUTLET, tgl, kategori, Math.round(nominal / 1000) * 1000, keterangan, pelapor, status, iso(tgl), diputus, diputus ? 'web' : null, alasan);
  };
  db.transaction(() => {
    const awalBulan = `${mulai.slice(0, 7)}-01`;
    for (let tgl = awalBulan; tgl <= hariIni; tgl = tambahHari(tgl, 1)) {
      const hari = Number(tgl.slice(8));
      const bulan = NAMA_BULAN[Number(tgl.slice(5, 7)) - 1];
      if (hari === 1) tulisBiaya(tgl, 'SEWA', 45000000, `Sewa tempat Plaza TIM, ${bulan}`);
      if (hari === 5) tulisBiaya(tgl, 'LISTRIK', antara(6400, 7800) * 1000, `Listrik ${bulan}`, { pelapor: MANAJER });
      if (hari === 6) tulisBiaya(tgl, 'AIR', antara(1100, 1500) * 1000, `Air PAM ${bulan}`, { pelapor: MANAJER });
      if (hari === 25) {
        tulisBiaya(tgl, 'GAJI', 28000000, `Gaji kru dapur (8 orang), ${bulan}`);
        tulisBiaya(tgl, 'GAJI', 21000000, `Gaji pelayan (7 orang), ${bulan}`);
        tulisBiaya(tgl, 'GAJI', 12000000, `Gaji kasir dan supervisor (3 orang), ${bulan}`);
        tulisBiaya(tgl, 'GAJI', 10000000, `Gaji barista (3 orang), ${bulan}`);
      }
      if (hariKe(tgl) === 1 && tgl >= mulai) {
        tulisBiaya(tgl, 'GAS', 1200000, 'Gas LPG 12 kg x 6', { pelapor: MANAJER });
        tulisBiaya(tgl, 'KEBERSIHAN', antara(300, 420) * 1000, 'Sabun, pel, dan perlengkapan bersih-bersih', { pelapor: MANAJER });
      }
    }
    for (const [tgl, rupiah] of belanjaPerTanggal) tulisBiaya(tgl, 'BAHAN', rupiah, 'Belanja bahan pasar dan supplier', { pelapor: MANAJER });
    const lain = [['Servis AC area dapur', 1850000], ['Cetak menu baru dan stiker meja', 1200000], ['Iklan Instagram dan endorse', 6500000],
      ['Perbaikan kompor', 650000], ['Parkir dan keamanan', 900000], ['Galon dan es batu tambahan', 480000]];
    lain.forEach(([ket, nominal], i) => tulisBiaya(tambahHari(mulai, 2 + i * 4 + antara(0, 2)), 'LAINNYA', nominal, ket, { pelapor: i % 2 ? 'web' : MANAJER }));
    // Yang dilaporkan manager dan belum diputuskan owner, ditambah satu yang ditolak
    tulisBiaya(tambahHari(hariIni, -1), 'GAS', 600000, 'Gas LPG tambahan karena akhir pekan ramai', { pelapor: MANAJER, status: 'MENUNGGU' });
    tulisBiaya(hariIni, 'LAINNYA', 450000, 'Servis blender bar', { pelapor: MANAJER, status: 'MENUNGGU' });
    tulisBiaya(tambahHari(hariIni, -6), 'KEBERSIHAN', 380000, 'Perlengkapan kebersihan (nota fotokopi)', { pelapor: MANAJER, status: 'DITOLAK', alasan: 'Sudah tercatat di nota sebelumnya' });
  })();

  // Ringkasan dan berkas pengaturan untuk menjalankannya
  const total = buatKeuangan(toko).rinci({ dari: mulai, sampai: hariIni }).total;
  const menipis = stok.menipis(OUTLET).map((b) => b.nama);
  const berkasEnv = path.join(path.dirname(KELUARAN), 'banjoemas-demo.env');
  fs.writeFileSync(berkasEnv, `${Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n')}\n`);
  db.close();

  console.log(`\nSelesai: ${KELUARAN}`);
  console.log(`Periode      : ${mulai} sampai ${hariIni}`);
  console.log(`Penjualan    : ${tarik.baru} pesanan | ${JSON.stringify(total).slice(0, 400)}`);
  console.log(`Bahan menipis: ${menipis.length ? menipis.join(', ') : '(tidak ada)'}`);
  console.log(`Pengaturan   : ${berkasEnv}`);
  console.log('\nJalankan web + simulator WhatsApp:\n  npm run banjoemas-web');
}

utama();
