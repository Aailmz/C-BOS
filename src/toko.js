// Aturan bisnis dan akses data yang dipakai bersama oleh alur customer, kasir, pusat, dan tugas berkala.
const fs = require('fs');
const path = require('path');
const { tanggal, menitHari, dariMenit, tambahHari, labelTanggal } = require('./waktu');
const { jidDariNomor } = require('./config');

const STATUS_AKTIF = ['MENUNGGU_BAYAR', 'DIPROSES', 'SIAP'];

const LABEL_STATUS = {
  MENUNGGU_BAYAR: 'menunggu pembayaran',
  DIPROSES: 'sedang disiapkan',
  SIAP: 'siap diambil',
  DIAMBIL: 'sudah diambil',
  BATAL: 'dibatalkan',
  KEDALUWARSA: 'kedaluwarsa (belum dibayar)',
};

// Pre-order untuk hari lain memakai nomor 901 ke atas yang tidak pernah diulang, supaya tidak tertukar
// dengan nomor harian
const NOMOR_TERJADWAL = 901;

// Pembeli yang datang langsung tidak punya nomor WhatsApp
const JID_KASIR = 'kasir';
const bisaDikirimi = (jid) => String(jid).includes('@');

const rp = (n) => `Rp${Number(n).toLocaleString('id-ID')}`;
const kode = (nomor) => `#${String(nomor).padStart(3, '0')}`;

function buatToko({ db, config, sekarang }) {
  const iso = () => sekarang().toISOString();
  const hariIni = () => tanggal(sekarang());
  const petaMenu = new Map(config.menu.item.map((m) => [m.id, m]));
  const petaOutlet = new Map(config.outlet.map((o) => [o.kode, o]));

  // ---------- pesan keluar ----------
  // Pesan ditulis ke outbox di transaksi yang sama dengan perubahan datanya, lalu dikirim oleh transport.
  const jidStaf = new Set();
  const segarkanStaf = () => {
    jidStaf.clear();
    for (const n of [...config.kasir.keys(), ...config.pusat]) jidStaf.add(jidDariNomor(n));
  };
  segarkanStaf();
  const ingat = (jid, peran, isi) => db.prepare('INSERT INTO riwayat (jid, peran, isi, waktu) VALUES (?, ?, ?, ?)').run(jid, peran, String(isi).slice(0, 2000), iso());

  function kirim(tujuan, teks, gambar = null) {
    if (!bisaDikirimi(tujuan)) return;
    db.prepare('INSERT INTO outbox (tujuan, teks, gambar, dibuat_at) VALUES (?, ?, ?, ?)').run(tujuan, teks, gambar, iso());
    // Semua yang dilihat customer ikut jadi konteks agent, termasuk kabar dari kasir
    if (!jidStaf.has(tujuan)) ingat(tujuan, 'assistant', teks);
  }

  // Stiker hanya pemanis: tidak masuk riwayat agent, dan dilewati kalau filenya tidak ada
  function kirimStiker(tujuan, nama) {
    if (!bisaDikirimi(tujuan)) return;
    const file = path.join(config.dirStiker, `${nama}.webp`);
    if (fs.existsSync(file)) db.prepare("INSERT INTO outbox (tujuan, teks, gambar, dibuat_at) VALUES (?, '', ?, ?)").run(tujuan, file, iso());
  }

  function kirimKasir(outlet, teks, gambar = null) {
    const nomor = [...config.kasir].filter(([, k]) => k === outlet).map(([n]) => n);
    if (nomor.length === 0) console.warn(`⚠️  Outlet ${outlet} belum punya nomor kasir, pesan tidak terkirim: ${teks.split('\n')[0]}`);
    for (const n of nomor) kirim(jidDariNomor(n), teks, gambar);
  }

  // simpan: tampil di "Perlu perhatian" web pusat. petunjukWa: baris perintah yang hanya relevan di WhatsApp.
  function kirimPusat(teks, { gambar = null, simpan = true, petunjukWa = '' } = {}) {
    if (simpan) db.prepare('INSERT INTO peringatan (teks, dibuat_at) VALUES (?, ?)').run(teks, iso());
    if (config.pusat.size === 0 && !config.web) console.warn(`⚠️  PUSAT dan web belum diisi: ${teks.split('\n')[0]}`);
    for (const n of config.pusat) kirim(jidDariNomor(n), petunjukWa ? `${teks}\n\n${petunjukWa}` : teks, gambar);
  }

  function catat(aktor, aksi, pesananId = null, detail = null) {
    db.prepare('INSERT INTO log_aksi (waktu, aktor, aksi, pesanan_id, detail) VALUES (?, ?, ?, ?, ?)')
      .run(iso(), aktor, aksi, pesananId, detail);
  }

  // ---------- outlet dan stok ----------
  const outletSudahBuka = (k) => !!db.prepare('SELECT 1 FROM outlet_buka WHERE outlet = ? AND tanggal = ?').get(k, hariIni());

  // Outlet yang dinonaktifkan pusat tidak ditawarkan lagi, tapi tetap dikenal untuk pesanan lama
  const outletAktif = () => config.outlet.filter((o) => o.aktif !== false);

  // Menerima pre-order = aktif, kasir sudah "buka" hari ini, DAN masih dalam jam terima pesanan
  function outletTerima(k) {
    const m = menitHari(sekarang());
    return petaOutlet.has(k) && petaOutlet.get(k).aktif !== false && outletSudahBuka(k) && m >= config.jam.buka && m <= config.jam.lastOrder;
  }

  function setOutletBuka(k, buka) {
    if (buka) {
      db.prepare('INSERT INTO outlet_buka (outlet, tanggal) VALUES (?, ?) ON CONFLICT(outlet) DO UPDATE SET tanggal = excluded.tanggal')
        .run(k, hariIni());
    } else {
      db.prepare('DELETE FROM outlet_buka WHERE outlet = ?').run(k);
    }
  }

  // stok_habis menyimpan id menu, atau "*bahan" kalau satu bahan habis
  const tandaHabis = (k) => db.prepare('SELECT menu_id FROM stok_habis WHERE outlet = ? ORDER BY menu_id').all(k).map((r) => r.menu_id);
  const daftarBahan = [...new Set(config.menu.item.flatMap((m) => m.bahan))];

  // Semua menu yang tidak bisa dipesan: ditandai langsung, bahannya habis, atau salah satu pilihannya kosong semua
  function idHabis(k) {
    const tanda = new Set(tandaHabis(k));
    const habis = new Set(config.menu.item.filter((m) => tanda.has(m.id) || m.bahan.some((b) => tanda.has(`*${b}`))).map((m) => m.id));
    for (const m of config.menu.item) {
      if (m.pilihan.some((d) => d.opsi.every((o) => o.menu && habis.has(o.menu)))) habis.add(m.id);
    }
    return habis;
  }

  // Apakah satu baris pesanan (menu + pilihan yang diambil) tidak bisa dipenuhi
  function bermasalah(habis, menuId, pilihan = []) {
    const m = petaMenu.get(menuId);
    if (!m || habis.has(menuId)) return true;
    return (pilihan || []).some((nama, i) => {
      const o = m.pilihan[i]?.opsi.find((x) => x.nama === nama);
      return !o || (!!o.menu && habis.has(o.menu));
    });
  }

  const pilihanItem = (baris) => {
    try {
      const p = JSON.parse(baris.pilihan || '[]');
      return Array.isArray(p) ? p : [];
    } catch {
      return [];
    }
  };

  function setHabis(k, tanda, habis) {
    if (habis) db.prepare('INSERT OR IGNORE INTO stok_habis (outlet, menu_id, sejak) VALUES (?, ?, ?)').run(k, tanda, iso());
    else db.prepare('DELETE FROM stok_habis WHERE outlet = ? AND menu_id = ?').run(k, tanda);
  }

  // ---------- jam ambil ----------
  function jamTercepat() {
    return Math.ceil((menitHari(sekarang()) + config.siapMenit) / 5) * 5;
  }

  const tanggalDepan = (n) => tambahHari(hariIni(), n);
  const labelAmbil = (tgl) => (tgl > hariIni() ? labelTanggal(tgl) : 'hari ini');

  // 'SECEPATNYA' atau menit sejak 00:00. Mengembalikan "HH:MM" atau null kalau sudah tidak bisa dipenuhi.
  function jamAmbil(pilihan, tanggalAmbil = null) {
    if (tanggalAmbil && tanggalAmbil > hariIni()) {
      return Number.isInteger(pilihan) && pilihan >= config.jam.buka && pilihan <= config.jam.tutup ? dariMenit(pilihan) : null;
    }
    const tercepat = jamTercepat();
    const menit = pilihan === 'SECEPATNYA' ? Math.min(tercepat, config.jam.tutup) : pilihan;
    if (!Number.isInteger(menit) || menit > config.jam.tutup) return null;
    if (pilihan !== 'SECEPATNYA' && menit < tercepat) return null;
    return dariMenit(menit);
  }

  // ---------- pesanan ----------
  function rincian(keranjang) {
    const baris = keranjang.map((k) => {
      const m = petaMenu.get(k.id);
      const nama = k.pilihan?.length ? `${m.nama} (${k.pilihan.join(', ')})` : m.nama;
      return { id: m.id, nama, pilihan: k.pilihan?.length ? JSON.stringify(k.pilihan) : null, harga: m.harga, qty: k.qty };
    });
    const subtotal = baris.reduce((s, b) => s + b.harga * b.qty, 0);
    const pajak = Math.round((subtotal * config.menu.pajakPersen) / 100);
    return { baris, subtotal, pajak, total: subtotal + pajak };
  }

  function teksRincian({ baris, subtotal, pajak, total }) {
    const daftar = baris.map((b, i) => `${i + 1}. ${b.qty}x ${b.nama} = ${rp(b.harga * b.qty)}`);
    const bawah = pajak > 0
      ? [`Subtotal: ${rp(subtotal)}`, `Pajak ${config.menu.pajakPersen}%: ${rp(pajak)}`, `*Total: ${rp(total)}*`]
      : [`*Total: ${rp(total)}*`];
    return [...daftar, '', ...bawah].join('\n');
  }

  function nomorBaru(outlet, terjadwal = false) {
    return db.prepare(`INSERT INTO nomor_urut (tanggal, outlet, terakhir) VALUES (?, ?, ?)
      ON CONFLICT(tanggal, outlet) DO UPDATE SET terakhir = terakhir + 1 RETURNING terakhir`)
      .get(terjadwal ? 'TERJADWAL' : hariIni(), outlet, terjadwal ? NOMOR_TERJADWAL : 1).terakhir;
  }

  function buatPesanan({ outlet, jid, nama, jam, keranjang, tanggalAmbil = null, metode = 'QR' }) {
    const r = rincian(keranjang);
    const ambil = tanggalAmbil && tanggalAmbil > hariIni() ? tanggalAmbil : hariIni();
    const nomor = nomorBaru(outlet, ambil > hariIni());
    const { lastInsertRowid } = db.prepare(`INSERT INTO pesanan
      (tanggal, tanggal_ambil, outlet, nomor, jid, nama, status, jam_ambil, subtotal, pajak, total, dibuat_at, metode)
      VALUES (?, ?, ?, ?, ?, ?, 'MENUNGGU_BAYAR', ?, ?, ?, ?, ?, ?)`)
      .run(hariIni(), ambil, outlet, nomor, jid, nama, jam, r.subtotal, r.pajak, r.total, iso(), metode);
    const tambah = db.prepare('INSERT INTO pesanan_item (pesanan_id, menu_id, nama, harga, qty, pilihan) VALUES (?, ?, ?, ?, ?, ?)');
    for (const b of r.baris) tambah.run(lastInsertRowid, b.id, b.nama, b.harga, b.qty, b.pilihan);
    return pesanan(Number(lastInsertRowid));
  }

  const pesanan = (id) => db.prepare('SELECT * FROM pesanan WHERE id = ?').get(id);
  const itemPesanan = (id) => db.prepare('SELECT * FROM pesanan_item WHERE pesanan_id = ? ORDER BY id').all(id);
  const pesananNomor = (outlet, nomor) => (nomor >= NOMOR_TERJADWAL
    ? db.prepare('SELECT * FROM pesanan WHERE outlet = ? AND nomor = ? ORDER BY id DESC LIMIT 1').get(outlet, nomor)
    : db.prepare('SELECT * FROM pesanan WHERE tanggal = ? AND outlet = ? AND nomor = ?').get(hariIni(), outlet, nomor));

  // Aktif = belum tuntas dan tanggal ambilnya belum lewat
  function pesananAktifPelanggan(jid) {
    return db.prepare(`SELECT * FROM pesanan WHERE jid = ? AND tanggal_ambil >= ? AND status IN (${STATUS_AKTIF.map(() => '?').join(',')}) ORDER BY id`)
      .all(jid, hariIni(), ...STATUS_AKTIF);
  }

  const pesananTerakhir = (jid) => db.prepare("SELECT * FROM pesanan WHERE jid = ? AND status NOT IN ('BATAL','KEDALUWARSA') ORDER BY id DESC LIMIT 1").get(jid);

  // Perubahan status hanya berhasil kalau status sekarang termasuk `dari`, jadi dua perintah yang
  // balapan (misal customer batal dan kasir lunas) tidak bisa sama-sama berlaku.
  function ubahStatus(id, dari, ke, tambahan = {}) {
    const kolom = ['status = ?', ...Object.keys(tambahan).map((k) => `${k} = ?`)];
    const hasil = db.prepare(`UPDATE pesanan SET ${kolom.join(', ')} WHERE id = ? AND status IN (${dari.map(() => '?').join(',')})`)
      .run(ke, ...Object.values(tambahan), id, ...dari);
    return hasil.changes === 1;
  }

  function teksPesanan(p) {
    const baris = itemPesanan(p.id).map((i) => `- ${i.qty}x ${i.nama}`);
    const kapan = p.tanggal_ambil > hariIni() ? `${labelTanggal(p.tanggal_ambil)} ` : '';
    return `${kode(p.nomor)} | ${p.nama} | ambil ${kapan}${p.jam_ambil} | ${rp(p.total)}${p.metode === 'TUNAI' ? ' | CASH' : ''}\n${baris.join('\n')}`;
  }

  // ---------- pelanggan dan sesi ----------
  function pelanggan(jid) {
    db.prepare('INSERT OR IGNORE INTO pelanggan (jid, dibuat_at) VALUES (?, ?)').run(jid, iso());
    return db.prepare('SELECT * FROM pelanggan WHERE jid = ?').get(jid);
  }

  const BATAS_SESI_MS = 2 * 3600 * 1000;
  const SESI_KOSONG = () => ({ langkah: 'AWAL', keranjang: [] });

  // Draf yang sudah lama ditinggal atau dari hari sebelumnya dibuang, supaya tidak tercampur dengan pesanan baru
  function sesi(jid) {
    const r = db.prepare('SELECT * FROM sesi WHERE jid = ?').get(jid);
    if (!r) return SESI_KOSONG();
    const diubah = new Date(r.diubah_at);
    if (sekarang() - diubah > BATAS_SESI_MS || tanggal(diubah) !== hariIni()) return SESI_KOSONG();
    return JSON.parse(r.data);
  }

  function simpanSesi(jid, data) {
    db.prepare(`INSERT INTO sesi (jid, data, diubah_at) VALUES (?, ?, ?)
      ON CONFLICT(jid) DO UPDATE SET data = excluded.data, diubah_at = excluded.diubah_at`).run(jid, JSON.stringify(data), iso());
  }

  const resetSesi = (jid) => db.prepare('DELETE FROM sesi WHERE jid = ?').run(jid);

  return {
    db, config, sekarang, iso, hariIni, petaMenu, petaOutlet,
    kirim, kirimStiker, ingat, kirimKasir, kirimPusat, catat, segarkanStaf, outletAktif,
    outletSudahBuka, outletTerima, setOutletBuka, idHabis, setHabis, tandaHabis, daftarBahan, bermasalah, pilihanItem,
    jamTercepat, jamAmbil, tanggalDepan, labelAmbil,
    rincian, teksRincian, nomorBaru, buatPesanan, pesanan, itemPesanan, pesananNomor,
    pesananAktifPelanggan, pesananTerakhir, ubahStatus, teksPesanan,
    pelanggan, sesi, simpanSesi, resetSesi,
  };
}

module.exports = { buatToko, rp, kode, STATUS_AKTIF, LABEL_STATUS, JID_KASIR, bisaDikirimi };
