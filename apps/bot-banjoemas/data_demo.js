// Data contoh 30 hari untuk The Banjoemas: pesanan, item, pelanggan, penilaian, komplain, refund, tunggakan.
// Hasilnya database SENDIRI (resto-bot-demo.db), jadi resto-bot.db yang asli tidak tersentuh.
//
//   node data_demo.js                         buat resto-bot-demo.db, 30 hari terakhir sampai sekarang
//   node data_demo.js --hari=45 --benih=3     lebih panjang / pola acak lain (benih sama = hasil sama)
//   node data_demo.js --keluaran=D:\demo.db   simpan di tempat lain
//
// Dipakai back office Banjoemas (roscik-bot) sebagai sumber penjualan: lihat docs/DEMO-BANJOEMAS.md di sana.
// Jangan jalankan bot yang tersambung ke WhatsApp asli di atas database ini: pengingat dan laporannya bisa terkirim ke nomor sungguhan.
// Nomor pelanggan contoh berawalan 62800 (bukan nomor sungguhan); bot tidak mengirim apa pun ke nomor itu.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const Database = require('better-sqlite3');
const { tanggalBot } = require('./format');

const AKAR = __dirname;
const argumen = process.argv.slice(2);
const opsi = (nama, awal) => {
  const a = argumen.find((x) => x.startsWith(`--${nama}=`));
  return a ? a.slice(nama.length + 3) : awal;
};
const HARI = Math.max(7, Math.min(120, Number(opsi('hari', 30)) || 30));
const BENIH = Number(opsi('benih', 7)) || 7;
const KELUARAN = path.resolve(AKAR, opsi('keluaran', 'resto-bot-demo.db'));
const AWALAN_CONTOH = '62800';
const OPERATOR_DEMO = `${AWALAN_CONTOH}0000001@s.whatsapp.net`;
const MENIT = 60 * 1000;

// ---------- pengacak tetap: benih sama, data sama ----------
function pengacak(benih) {
  let a = benih >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const acak = pengacak(BENIH);
const antara = (a, b) => a + Math.floor(acak() * (b - a + 1));
const satu = (d) => d[Math.floor(acak() * d.length)];
const mungkin = (p) => acak() < p;
const berbobot = (daftar, bobot = (x) => x[1]) => {
  let x = acak() * daftar.reduce((s, d) => s + bobot(d), 0);
  return daftar.find((d) => (x -= bobot(d)) <= 0) || daftar[daftar.length - 1];
};

// ---------- tanggal dan waktu ----------
const geser = (tgl, n) => {
  const d = new Date(`${tgl}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const hariKe = (tgl) => new Date(`${tgl}T00:00:00Z`).getUTCDay(); // 0 = Minggu
// Waktu di database Kang Bawor: "YYYY-MM-DD HH:MM:SS" dalam UTC. WIB = UTC + 7.
const keDb = (d) => d.toISOString().slice(0, 19).replace('T', ' ');
const wib = (tgl, jam, menit) => new Date(new Date(`${tgl}T00:00:00Z`).getTime() + (jam * 60 + menit) * MENIT - 7 * 60 * MENIT);

// ---------- pola penjualan ----------
const DASAR_HARIAN = [58, 34, 34, 36, 38, 52, 66]; // Minggu..Sabtu
const JAM_RAMAI = [[10, 2], [11, 5], [12, 10], [13, 9], [14, 5], [15, 5], [16, 5], [17, 6], [18, 10], [19, 11], [20, 7], [21, 2]];

// Bobot kategori: makanan berat dan kopi paling laku, gorengan jadi teman
const BOBOT_KATEGORI = {
  gorengan: 7, rebusan_kukus: 4, soto_sop: 5, nasi_mie: 6, tongseng_gulai: 4, sate_bakar: 6, cimplung: 3,
  espresso_based: 8, manual_brew: 2, flavored_coffee: 7, non_coffee: 4, flavored_tea: 4, tradisional: 4, refreshments: 3, jus_teh_air: 5,
};

const NAMA = ('Budi Sari Dodi Rina Agus Wulan Fajar Nabila Rudi Intan Bayu Putri Hendra Maya Yoga Lestari Arif Dinda Reza Citra '
  + 'Ilham Novi Teguh Anisa Galih Ratna Dimas Vina Eko Mira Fauzan Tika Irfan Sinta Wahyu Dewi Aldi Fitri Yusuf Amel '
  + 'Rangga Bella Surya Nadia Farhan Lina Gilang Ayu Hafiz Ika Rizal Salsa Andre Yuni Taufik Dian Bagas Nurul').split(' ');

const ALASAN_TIDAK = [
  ['Makanannya lama keluar', 5], ['Kopinya kurang panas', 2], ['Meja kurang bersih', 1.5],
  ['Porsinya kecil untuk harganya', 2], ['Pelayanannya kurang ramah', 1.5], ['Pesanan ada yang kelewat', 1.5],
];

// Komplain yang diteruskan bot ke kasir. {m} = nomor meja, {i} = nama item, {n} = menit.
const KOMPLAIN = [
  ['Meja {m} bilang makanannya belum datang, sudah sekitar {n} menit sejak pesan.', 5],
  ['Meja {m}: {i} belum datang padahal menu lain sudah diantar.', 3],
  ['Meja {m} bilang yang datang bukan pesanannya, {i} salah antar.', 2],
  ['Meja {m} minta {i} diganti, rasanya kurang pas di lidahnya.', 2],
  ['Meja {m} merasa tagihannya tidak sesuai dan minta dicek ulang.', 1],
  ['Meja {m} minta mejanya dibersihkan, masih ada sisa makanan tamu sebelumnya.', 1.5],
];

// Laporan kepala cabang untuk sebagian komplain yang sudah ditutup
const LAPORAN_MANAGER = [
  'Sudah minta maaf ke tamu dan dicek ke dapur, tamu menerima dan lanjut makan.',
  'Pesanan diantar ulang oleh waiter, tamu puas. Dapur diingatkan soal urutan antar.',
  'Tamu minta digratiskan. Sudah dijelaskan baik-baik, keputusan diserahkan ke owner.',
  'Salah catat di waiter, sudah diganti sesuai pesanan tanpa tambahan biaya dari tamu.',
];

function muatMenu() {
  const { item: daftar } = JSON.parse(fs.readFileSync(path.join(AKAR, 'data_menu', 'menu.json'), 'utf8'));
  // Tiap item punya "kegemaran" sendiri yang tetap selama sebulan, supaya peringkat menu terlaris stabil
  return daftar.filter((m) => m.tersedia !== false).map((m) => ({
    menu: m,
    bobot: (BOBOT_KATEGORI[m.kategori] || 3) * (m.andalan ? 2.4 : 1) * (0.35 + acak() * 1.3),
  }));
}

function buatData(sekarang) {
  const menu = muatMenu();
  const jenisMakanan = menu.filter((x) => x.menu.jenis === 'makanan');
  const jenisMinuman = menu.filter((x) => x.menu.jenis !== 'makanan');
  const pilihMenu = (daftar) => berbobot(daftar, (x) => x.bobot).menu;

  function baris(m) {
    const v = m.varian.length > 1 && mungkin(0.35) ? m.varian[1] : m.varian[0];
    const qty = berbobot([[1, 70], [2, 24], [3, 5], [4, 1]])[0];
    const label = v.label && v.label !== 'Reguler' ? ` (${v.label})` : '';
    const sambal = m.pilihan?.find((p) => p.nama === 'Sambal');
    return {
      menu_id: m.id, varian_sku: v.sku, nama_snapshot: `${m.nama}${label}`, qty, harga: v.harga,
      pilihan: sambal ? JSON.stringify({ Sambal: mungkin(0.12) ? 'Tanpa sambal' : 'Dengan sambal' }) : null,
      tipe: mungkin(0.12) ? 'TAKE_AWAY' : 'DINE_IN',
    };
  }

  function isiPesanan() {
    const jumlah = berbobot([[2, 30], [3, 30], [4, 22], [5, 12], [6, 6]])[0];
    const pilihan = [];
    for (let i = 0; i < jumlah; i += 1) pilihan.push(mungkin(0.52) ? pilihMenu(jenisMakanan) : pilihMenu(jenisMinuman));
    if (!pilihan.some((m) => m.jenis !== 'makanan')) pilihan.push(pilihMenu(jenisMinuman));
    if (mungkin(0.85) && !pilihan.some((m) => m.jenis === 'makanan')) pilihan.push(pilihMenu(jenisMakanan));
    const gabung = new Map();
    for (const m of pilihan) {
      const b = baris(m);
      const ada = gabung.get(b.varian_sku);
      if (ada) ada.qty += 1; else gabung.set(b.varian_sku, b);
    }
    return [...gabung.values()];
  }

  // ---------- pelanggan ----------
  const pelanggan = [];
  const pilihPelanggan = () => {
    if (pelanggan.length > 15 && mungkin(0.35)) return satu(pelanggan);
    const c = { jid: `${AWALAN_CONTOH}${String(10000001 + pelanggan.length * 137).padStart(9, '0')}@s.whatsapp.net`, nama: satu(NAMA), pertama: null };
    pelanggan.push(c);
    return c;
  };

  // ---------- tiap hari ----------
  const hariIni = tanggalBot(sekarang);
  const tanggalDari = geser(hariIni, -(HARI - 1));
  const pesanan = [];
  for (let i = 0; i < HARI; i += 1) {
    const tgl = geser(tanggalDari, i);
    // Tren naik pelan, sekali hujan deras (turun), sekali acara (naik)
    let faktor = (0.9 + 0.3 * (i / (HARI - 1))) * (0.88 + acak() * 0.24);
    if (i >= Math.floor(HARI * 0.5) && i < Math.floor(HARI * 0.5) + 3) faktor *= 0.7;
    if (i === Math.floor(HARI * 0.72)) faktor *= 1.4;
    const banyak = Math.round(DASAR_HARIAN[hariKe(tgl)] * faktor);
    // Akhir pekan minggu ketiga: dapur kewalahan, penilaian turun
    const dapurKewalahan = i >= Math.floor(HARI * 0.62) && i < Math.floor(HARI * 0.62) + 3 && [0, 5, 6].includes(hariKe(tgl));
    const hariIniPesanan = [];

    for (let n = 0; n < banyak; n += 1) {
      const jam = berbobot(JAM_RAMAI)[0];
      const dibuat = wib(tgl, jam, antara(0, 59));
      if (dibuat > sekarang) continue;
      const c = pilihPelanggan();
      c.pertama ||= dibuat;
      const metode = mungkin(0.35) ? 'BAYAR_DEPAN' : 'BAYAR_BELAKANG';
      const bayarMenit = metode === 'BAYAR_DEPAN' ? antara(4, 12) : antara(45, 110) + (dapurKewalahan ? antara(10, 30) : 0);
      const dibayar = new Date(dibuat.getTime() + bayarMenit * MENIT);
      const item = isiPesanan();
      const subtotal = item.reduce((s, b) => s + b.harga * b.qty, 0);
      const ppn = Math.round(subtotal * 0.1);
      let status = 'SELESAI';
      let bayarSudah = true;
      if (dibayar > sekarang) { status = metode === 'BAYAR_DEPAN' ? 'MENUNGGU_BAYAR' : 'OPEN_BILL'; bayarSudah = false; }
      else if (mungkin(0.022)) { status = 'DIBATALKAN'; bayarSudah = false; }
      hariIniPesanan.push({
        tgl, c, dibuat, dibayar: bayarSudah ? dibayar : null, status, metode, item, subtotal, ppn, grand: subtotal + ppn,
        meja: String(antara(1, 25)), dapurKewalahan, refund: null,
      });
    }

    hariIniPesanan.sort((a, b) => a.dibuat - b.dibuat);
    hariIniPesanan.forEach((p, k) => { p.noHarian = k + 1; });
    pesanan.push(...hariIniPesanan);
  }

  // Beberapa pesanan sudah lunas lalu satu itemnya ternyata habis: dibatalkan dan direfund
  for (const p of pesanan) {
    if (p.status === 'SELESAI' && p.item.length >= 2 && mungkin(0.014)) {
      const i = Math.floor(acak() * p.item.length);
      const [dibatal] = p.item.splice(i, 1);
      p.refund = { item: dibatal, nominal: Math.round(dibatal.harga * dibatal.qty * 1.1) };
      p.subtotalBaru = p.item.reduce((s, b) => s + b.harga * b.qty, 0);
      p.ppnBaru = Math.round(p.subtotalBaru * 0.1);
    }
  }
  // Tiga open bill dari hari-hari lalu tidak pernah dibayar
  const lama = pesanan.filter((p) => p.status === 'SELESAI' && p.metode === 'BAYAR_BELAKANG' && p.tgl < geser(hariIni, -2) && !p.refund);
  for (let k = 0; k < 3 && lama.length; k += 1) {
    const p = lama.splice(Math.floor(acak() * lama.length), 1)[0];
    p.status = 'TERTUNGGAK';
    p.dibayar = null;
  }
  return { pesanan, hariIni, tanggalDari };
}

function tulis(file, { pesanan }) {
  const db = new Database(file);
  db.pragma('foreign_keys = ON');
  const customer = db.prepare(`INSERT OR IGNORE INTO customers (jid, nama, nomor_meja, status_kedatangan, is_registered, created_at)
    VALUES (?, ?, ?, 'DI_RESTO', 1, ?)`);
  const buatPesanan = db.prepare(`INSERT INTO pesanan (customer_jid, nomor_meja, status, subtotal, created_at, updated_at, total_dibayar, paid_at,
      tanggal, no_harian, ppn, grand_total, metode_bayar, menunggu_bayar_at, tunggakan_dilaporkan, tunggakan_asal)
    VALUES (@jid, @meja, @status, @subtotal, @dibuat, @diubah, @dibayarTotal, @dibayar, @tgl, @noHarian, @ppn, @grand, @metode, @menungguAt, @tunggakLapor, @tunggakAsal)`);
  const buatItem = db.prepare(`INSERT INTO pesanan_item (pesanan_id, menu_id, varian_sku, nama_snapshot, qty, harga_satuan_snapshot, pilihan_terpilih, status_item, tipe)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const buatRefund = db.prepare('INSERT INTO refund (pesanan_id, pesanan_item_id, nominal, alasan, metode, sudah_diproses, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)');
  const buatKunjungan = db.prepare(`INSERT INTO kunjungan (customer_jid, nomor_meja, mulai_at, status, ditanya_kasir_at, jumlah_ditanya, rating, alasan, selesai_at)
    VALUES (?, ?, ?, 'SELESAI', ?, 1, ?, ?, ?)`);

  const idPesanan = new Map();
  let rating = { suka: 0, tidak: 0, komplain: 0, terbuka: 0 };
  db.transaction(() => {
    for (const p of pesanan) {
      customer.run(p.c.jid, p.c.nama, p.meja, keDb(p.c.pertama));
      const selesai = p.status === 'SELESAI';
      const subtotal = p.refund ? p.subtotalBaru : p.subtotal;
      const ppn = p.refund ? p.ppnBaru : p.ppn;
      const id = Number(buatPesanan.run({
        jid: p.c.jid, meja: p.meja, status: p.status, subtotal, dibuat: keDb(p.dibuat), diubah: keDb(p.dibayar || p.dibuat),
        dibayarTotal: selesai ? p.subtotal + p.ppn : null, dibayar: p.dibayar ? keDb(p.dibayar) : null, tgl: p.tgl, noHarian: p.noHarian,
        ppn, grand: subtotal + ppn, metode: p.metode, menungguAt: p.status === 'MENUNGGU_BAYAR' ? keDb(p.dibuat) : null,
        tunggakLapor: p.status === 'TERTUNGGAK' ? 1 : 0, tunggakAsal: p.status === 'TERTUNGGAK' ? 'OPEN_BILL' : null,
      }).lastInsertRowid);
      idPesanan.set(p, id);
      let idDibatal = null;
      if (p.refund) {
        const b = p.refund.item;
        idDibatal = Number(buatItem.run(id, b.menu_id, b.varian_sku, b.nama_snapshot, b.qty, b.harga, b.pilihan, 'DIBATALKAN_HABIS', b.tipe).lastInsertRowid);
      }
      for (const b of p.item) buatItem.run(id, b.menu_id, b.varian_sku, b.nama_snapshot, b.qty, b.harga, b.pilihan, 'AKTIF', b.tipe);
      if (p.refund) {
        buatRefund.run(id, idDibatal, p.refund.nominal, `${p.refund.item.nama_snapshot} habis setelah bayar, dibatalkan`, mungkin(0.5) ? 'tunai' : 'qris', keDb(p.dibayar));
      }

      // Sebagian tamu mengisi penilaian sesudah makan
      if (selesai && mungkin(0.62)) {
        const buruk = mungkin(p.dapurKewalahan ? 0.3 : 0.08);
        const alasan = buruk ? berbobot(ALASAN_TIDAK, (x) => (p.dapurKewalahan && x[0].includes('lama') ? x[1] * 4 : x[1]))[0] : null;
        const tanya = new Date(p.dibayar.getTime() + antara(20, 70) * MENIT);
        buatKunjungan.run(p.c.jid, p.meja, keDb(p.dibuat), keDb(tanya), buruk ? 'TIDAK' : 'RECOMMENDED', alasan, keDb(new Date(tanya.getTime() + antara(1, 20) * MENIT)));
        if (buruk) rating.tidak += 1; else rating.suka += 1;
      }
    }

    // Komplain dibuat dengan pengacak sendiri, jadi pesanan dan penilaian di atas tidak ikut berubah
    const acakKomplain = pengacak(BENIH + 101);
    const buatKomplain = db.prepare('INSERT INTO komplain_customer (customer_jid, nomor_meja, pesanan_id, teks, created_at, selesai_at, catatan_manager) VALUES (?, ?, ?, ?, ?, ?, ?)');
    const batasBuka = new Date(Date.now() - 20 * 60 * MENIT);
    const diisi = [];
    for (const p of pesanan) {
      if (p.status !== 'SELESAI' || acakKomplain() >= (p.dapurKewalahan ? 0.1 : 0.02)) continue;
      let x = acakKomplain() * KOMPLAIN.reduce((n, k) => n + (p.dapurKewalahan && k[0].includes('belum datang') ? k[1] * 3 : k[1]), 0);
      const pola = KOMPLAIN.find((k) => (x -= p.dapurKewalahan && k[0].includes('belum datang') ? k[1] * 3 : k[1]) <= 0) || KOMPLAIN[0];
      const itemDipilih = p.item[Math.floor(acakKomplain() * p.item.length)];
      const teks = pola[0].replace('{m}', p.meja).replace('{i}', itemDipilih ? itemDipilih.nama_snapshot : 'pesanannya').replace('{n}', 35 + Math.floor(acakKomplain() * 26));
      const masuk = new Date(p.dibuat.getTime() + (20 + Math.floor(acakKomplain() * 56)) * MENIT);
      // Yang masuk dalam 20 jam terakhir, separuhnya masih terbuka (kasir belum menutup)
      const terbuka = masuk > batasBuka && acakKomplain() < 0.5;
      const tutup = new Date(masuk.getTime() + (3 + Math.floor(acakKomplain() * 23)) * MENIT);
      diisi.push({ p, teks, masuk, tutup: terbuka ? null : tutup, laporan: !terbuka && acakKomplain() < 0.4 ? LAPORAN_MANAGER[Math.floor(acakKomplain() * LAPORAN_MANAGER.length)] : null });
    }
    // Supaya halamannya tidak kosong saat dicoba: paling sedikit satu komplain terbuka
    if (diisi.length && !diisi.some((k) => !k.tutup)) diisi[diisi.length - 1].tutup = null;
    for (const k of diisi) {
      buatKomplain.run(k.p.c.jid, k.p.meja, idPesanan.get(k.p), k.teks, keDb(k.masuk), k.tutup ? keDb(k.tutup) : null, k.laporan);
      rating.komplain += 1;
      if (!k.tutup) rating.terbuka += 1;
    }
  })();
  db.close();
  return rating;
}

const rp = (n) => `Rp${Math.round(n).toLocaleString('id-ID')}`;

function utama() {
  const hidup = path.resolve(process.env.DB_PATH || path.join(AKAR, 'resto-bot.db'));
  if (KELUARAN === hidup || path.basename(KELUARAN) === 'resto-bot.db') {
    console.error('Menolak menimpa database yang dipakai bot. Pakai nama lain, misalnya --keluaran=resto-bot-demo.db');
    process.exitCode = 1;
    return;
  }
  for (const akhiran of ['', '-wal', '-shm', '-journal']) fs.rmSync(`${KELUARAN}${akhiran}`, { force: true });
  fs.mkdirSync(path.dirname(KELUARAN), { recursive: true });

  // seed.js membuat semua tabel dan mengisi menu dari data_menu/menu.json, persis seperti pemasangan sungguhan
  console.log('Menyiapkan tabel dan menu...');
  execFileSync(process.execPath, ['seed.js'], { cwd: AKAR, env: { ...process.env, DB_PATH: KELUARAN, OPERATOR_JID: OPERATOR_DEMO }, stdio: 'pipe' });

  console.log(`Membuat pesanan ${HARI} hari...`);
  const data = buatData(new Date());
  const rating = tulis(KELUARAN, data);

  const lunas = data.pesanan.filter((p) => p.status === 'SELESAI');
  const omzet = lunas.reduce((s, p) => s + (p.refund ? p.subtotalBaru + p.ppnBaru : p.subtotal + p.ppn), 0);
  const perMenu = new Map();
  for (const p of lunas) for (const b of p.item) perMenu.set(b.nama_snapshot, (perMenu.get(b.nama_snapshot) || 0) + b.qty);
  const teratas = [...perMenu].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([n, q]) => `${n} (${q})`).join(', ');
  const hitung = (s) => data.pesanan.filter((p) => p.status === s).length;

  console.log(`\nSelesai: ${KELUARAN}`);
  console.log(`Periode      : ${data.tanggalDari} sampai ${data.hariIni} (${HARI} hari)`);
  console.log(`Pesanan lunas: ${lunas.length} | omzet ${rp(omzet)} (termasuk PPN) | rata-rata ${rp(omzet / Math.max(1, lunas.length))} per pesanan`);
  console.log(`Lain-lain    : ${hitung('DIBATALKAN')} dibatalkan, ${hitung('TERTUNGGAK')} tunggakan, ${hitung('OPEN_BILL') + hitung('MENUNGGU_BAYAR')} masih berjalan, ${lunas.filter((p) => p.refund).length} refund`);
  console.log(`Penilaian    : ${rating.suka + rating.tidak} terisi, ${rating.suka} recommended, ${rating.tidak} tidak`);
  console.log(`Komplain     : ${rating.komplain} masuk, ${rating.terbuka} belum ditutup`);
  console.log(`Menu terlaris: ${teratas}`);
  console.log('\nLanjut ke back office (dari akar repo):  npm run demo-banjoemas -w @cbos/backoffice   (lihat apps/backoffice/docs/DEMO-BANJOEMAS.md)');
}

utama();
