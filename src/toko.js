// Aturan bisnis dan akses data yang dipakai bersama oleh alur customer, kasir, pusat, dan tugas berkala.
const { tanggal, menitHari, dariMenit } = require('./waktu');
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

const rp = (n) => `Rp${Number(n).toLocaleString('id-ID')}`;
const kode = (nomor) => `#${String(nomor).padStart(3, '0')}`;

function buatToko({ db, config, sekarang }) {
  const iso = () => sekarang().toISOString();
  const hariIni = () => tanggal(sekarang());
  const petaMenu = new Map(config.menu.item.map((m) => [m.id, m]));
  const petaOutlet = new Map(config.outlet.map((o) => [o.kode, o]));

  // ---------- pesan keluar ----------
  // Pesan ditulis ke outbox di transaksi yang sama dengan perubahan datanya, lalu dikirim oleh transport.
  function kirim(tujuan, teks, gambar = null) {
    db.prepare('INSERT INTO outbox (tujuan, teks, gambar, dibuat_at) VALUES (?, ?, ?, ?)').run(tujuan, teks, gambar, iso());
  }

  function kirimKasir(outlet, teks, gambar = null) {
    const nomor = [...config.kasir].filter(([, k]) => k === outlet).map(([n]) => n);
    if (nomor.length === 0) console.warn(`⚠️  Outlet ${outlet} belum punya nomor kasir, pesan tidak terkirim: ${teks.split('\n')[0]}`);
    for (const n of nomor) kirim(jidDariNomor(n), teks, gambar);
  }

  function kirimPusat(teks, gambar = null) {
    if (config.pusat.size === 0) console.warn(`⚠️  Nomor PUSAT belum diisi: ${teks.split('\n')[0]}`);
    for (const n of config.pusat) kirim(jidDariNomor(n), teks, gambar);
  }

  function catat(aktor, aksi, pesananId = null, detail = null) {
    db.prepare('INSERT INTO log_aksi (waktu, aktor, aksi, pesanan_id, detail) VALUES (?, ?, ?, ?, ?)')
      .run(iso(), aktor, aksi, pesananId, detail);
  }

  // ---------- outlet dan stok ----------
  const outletSudahBuka = (k) => !!db.prepare('SELECT 1 FROM outlet_buka WHERE outlet = ? AND tanggal = ?').get(k, hariIni());

  // Menerima pre-order = kasir sudah "buka" hari ini DAN masih dalam jam terima pesanan
  function outletTerima(k) {
    const m = menitHari(sekarang());
    return petaOutlet.has(k) && outletSudahBuka(k) && m >= config.jam.buka && m <= config.jam.lastOrder;
  }

  function setOutletBuka(k, buka) {
    if (buka) {
      db.prepare('INSERT INTO outlet_buka (outlet, tanggal) VALUES (?, ?) ON CONFLICT(outlet) DO UPDATE SET tanggal = excluded.tanggal')
        .run(k, hariIni());
    } else {
      db.prepare('DELETE FROM outlet_buka WHERE outlet = ?').run(k);
    }
  }

  const idHabis = (k) => new Set(db.prepare('SELECT menu_id FROM stok_habis WHERE outlet = ?').all(k).map((r) => r.menu_id));

  function setHabis(k, menuId, habis) {
    if (habis) db.prepare('INSERT OR IGNORE INTO stok_habis (outlet, menu_id, sejak) VALUES (?, ?, ?)').run(k, menuId, iso());
    else db.prepare('DELETE FROM stok_habis WHERE outlet = ? AND menu_id = ?').run(k, menuId);
  }

  // ---------- jam ambil ----------
  function jamTercepat() {
    return Math.ceil((menitHari(sekarang()) + config.siapMenit) / 5) * 5;
  }

  // 'SECEPATNYA' atau menit sejak 00:00. Mengembalikan "HH:MM" atau null kalau sudah tidak bisa dipenuhi.
  function jamAmbil(pilihan) {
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
      const nama = k.pilihan ? `${m.nama} (${k.pilihan})` : m.nama;
      return { id: m.id, nama, pilihan: k.pilihan || null, harga: m.harga, qty: k.qty };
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

  function nomorBaru(outlet) {
    return db.prepare(`INSERT INTO nomor_urut (tanggal, outlet, terakhir) VALUES (?, ?, 1)
      ON CONFLICT(tanggal, outlet) DO UPDATE SET terakhir = terakhir + 1 RETURNING terakhir`).get(hariIni(), outlet).terakhir;
  }

  function buatPesanan({ outlet, jid, nama, jam, keranjang }) {
    const r = rincian(keranjang);
    const nomor = nomorBaru(outlet);
    const { lastInsertRowid } = db.prepare(`INSERT INTO pesanan
      (tanggal, outlet, nomor, jid, nama, status, jam_ambil, subtotal, pajak, total, dibuat_at)
      VALUES (?, ?, ?, ?, ?, 'MENUNGGU_BAYAR', ?, ?, ?, ?, ?)`)
      .run(hariIni(), outlet, nomor, jid, nama, jam, r.subtotal, r.pajak, r.total, iso());
    const tambah = db.prepare('INSERT INTO pesanan_item (pesanan_id, menu_id, nama, harga, qty, pilihan) VALUES (?, ?, ?, ?, ?, ?)');
    for (const b of r.baris) tambah.run(lastInsertRowid, b.id, b.nama, b.harga, b.qty, b.pilihan);
    return pesanan(Number(lastInsertRowid));
  }

  const pesanan = (id) => db.prepare('SELECT * FROM pesanan WHERE id = ?').get(id);
  const itemPesanan = (id) => db.prepare('SELECT * FROM pesanan_item WHERE pesanan_id = ? ORDER BY id').all(id);
  const pesananNomor = (outlet, nomor) => db.prepare('SELECT * FROM pesanan WHERE tanggal = ? AND outlet = ? AND nomor = ?')
    .get(hariIni(), outlet, nomor);

  function pesananAktifPelanggan(jid) {
    return db.prepare(`SELECT * FROM pesanan WHERE jid = ? AND tanggal = ? AND status IN (${STATUS_AKTIF.map(() => '?').join(',')}) ORDER BY id`)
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
    return `${kode(p.nomor)} | ${p.nama} | ambil ${p.jam_ambil} | ${rp(p.total)}\n${baris.join('\n')}`;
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
    kirim, kirimKasir, kirimPusat, catat,
    outletSudahBuka, outletTerima, setOutletBuka, idHabis, setHabis,
    jamTercepat, jamAmbil,
    rincian, teksRincian, nomorBaru, buatPesanan, pesanan, itemPesanan, pesananNomor,
    pesananAktifPelanggan, pesananTerakhir, ubahStatus, teksPesanan,
    pelanggan, sesi, simpanSesi, resetSesi,
  };
}

module.exports = { buatToko, rp, kode, STATUS_AKTIF, LABEL_STATUS };
