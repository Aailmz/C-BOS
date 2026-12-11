const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

// Penilaian customer: recommended (1) atau tidak (0)
const TABEL_RATING = `
CREATE TABLE IF NOT EXISTS rating (
  pesanan_id INTEGER PRIMARY KEY REFERENCES pesanan(id),
  outlet TEXT NOT NULL,
  jid TEXT NOT NULL,
  rekomendasi INTEGER NOT NULL CHECK (rekomendasi IN (0, 1)),
  ulasan TEXT,
  dibuat_at TEXT NOT NULL,
  tanggal TEXT NOT NULL
);
`;

const SKEMA = `
CREATE TABLE IF NOT EXISTS pelanggan (
  jid TEXT PRIMARY KEY,
  nama TEXT,
  outlet_terakhir TEXT,
  dibuat_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sesi (
  jid TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  diubah_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS pesanan (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tanggal TEXT NOT NULL,
  tanggal_ambil TEXT,
  outlet TEXT NOT NULL,
  nomor INTEGER NOT NULL,
  jid TEXT NOT NULL,
  nama TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('MENUNGGU_BAYAR','DIPROSES','SIAP','DIAMBIL','BATAL','KEDALUWARSA')),
  jam_ambil TEXT NOT NULL,
  subtotal INTEGER NOT NULL,
  pajak INTEGER NOT NULL,
  total INTEGER NOT NULL,
  dibuat_at TEXT NOT NULL,
  bukti_at TEXT,
  lunas_at TEXT,
  siap_at TEXT,
  diambil_at TEXT,
  batal_alasan TEXT,
  perlu_refund INTEGER NOT NULL DEFAULT 0,
  refund_at TEXT,
  pindah_ke TEXT,
  jumlah_diingatkan INTEGER NOT NULL DEFAULT 0,
  diingatkan_at TEXT,
  telat_diingatkan INTEGER NOT NULL DEFAULT 0,
  metode TEXT NOT NULL DEFAULT 'QR',
  kanal TEXT NOT NULL DEFAULT 'WA',
  -- Bahan dari resep: 0 belum dipotong, 1 sudah, 2 tidak dipotong lagi
  bahan_dicatat INTEGER NOT NULL DEFAULT 0,
  UNIQUE (tanggal, outlet, nomor)
);
CREATE INDEX IF NOT EXISTS idx_pesanan_jid ON pesanan (jid, tanggal);
CREATE TABLE IF NOT EXISTS pesanan_item (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pesanan_id INTEGER NOT NULL REFERENCES pesanan(id),
  menu_id TEXT NOT NULL,
  nama TEXT NOT NULL,
  harga INTEGER NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  pilihan TEXT
);
-- Bahan yang dipantau. harga = rata-rata per satuan.
CREATE TABLE IF NOT EXISTS bahan (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nama TEXT NOT NULL UNIQUE COLLATE NOCASE,
  satuan TEXT NOT NULL,
  harga REAL NOT NULL DEFAULT 0,
  aktif INTEGER NOT NULL DEFAULT 1,
  minimum REAL NOT NULL DEFAULT 0
);
-- Takaran per porsi. kunci = id menu, atau "id menu:nama opsi" untuk tambahan dari pilihan.
CREATE TABLE IF NOT EXISTS resep (
  kunci TEXT NOT NULL,
  bahan_id INTEGER NOT NULL REFERENCES bahan(id),
  qty REAL NOT NULL CHECK (qty > 0),
  PRIMARY KEY (kunci, bahan_id)
);
-- Keluar-masuk bahan per outlet. Stok = jumlah qty. Baris HITUNG adalah selisih hasil hitung dengan catatan.
CREATE TABLE IF NOT EXISTS mutasi_bahan (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  outlet TEXT NOT NULL,
  bahan_id INTEGER NOT NULL REFERENCES bahan(id),
  jenis TEXT NOT NULL CHECK (jenis IN ('AWAL','MASUK','PAKAI','BUANG','HITUNG')),
  qty REAL NOT NULL,
  harga REAL NOT NULL,
  pesanan_id INTEGER,
  catatan TEXT,
  foto TEXT,
  oleh TEXT NOT NULL,
  tanggal TEXT NOT NULL,
  dibuat_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mutasi_stok ON mutasi_bahan (outlet, bahan_id);
CREATE INDEX IF NOT EXISTS idx_mutasi_pesanan ON mutasi_bahan (pesanan_id);
-- Penjualan yang disalin dari database bot pemesanan lain. sidik = isi terakhir, untuk mendeteksi perubahan.
CREATE TABLE IF NOT EXISTS impor_pesanan (
  sumber_id INTEGER NOT NULL,
  sumber_dibuat TEXT NOT NULL,
  pesanan_id INTEGER NOT NULL REFERENCES pesanan(id),
  dibayar TEXT NOT NULL,
  sidik TEXT NOT NULL,
  PRIMARY KEY (sumber_id, sumber_dibuat)
);
-- Komplain yang disalin dari database bot pemesanan lain (nomor dan nama customer tidak ikut disalin)
CREATE TABLE IF NOT EXISTS impor_komplain (
  sumber_id INTEGER NOT NULL,
  sumber_dibuat TEXT NOT NULL,
  komplain_id INTEGER NOT NULL REFERENCES komplain(id),
  sidik TEXT NOT NULL,
  PRIMARY KEY (sumber_id, sumber_dibuat)
);
CREATE TABLE IF NOT EXISTS pengaturan (
  kunci TEXT PRIMARY KEY,
  nilai TEXT NOT NULL
);
-- Kiriman bahan olahan dari dapur pusat. Stok outlet baru bertambah saat diterima, sebanyak yang dihitung di sana.
-- kunci: token formulir, supaya tombol yang terpencet dua kali tidak jadi dua kiriman.
CREATE TABLE IF NOT EXISTS kiriman (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  outlet TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('DIKIRIM','DITERIMA','DIBATALKAN')),
  catatan TEXT,
  kunci TEXT UNIQUE,
  tanggal TEXT NOT NULL,
  dikirim_at TEXT NOT NULL,
  diterima_tanggal TEXT,
  diterima_at TEXT,
  diterima_oleh TEXT
);
CREATE TABLE IF NOT EXISTS kiriman_item (
  kiriman_id INTEGER NOT NULL REFERENCES kiriman(id),
  bahan_id INTEGER NOT NULL REFERENCES bahan(id),
  dikirim REAL NOT NULL CHECK (dikirim > 0),
  diterima REAL,
  harga REAL NOT NULL,
  PRIMARY KEY (kiriman_id, bahan_id)
);
-- Biaya cabang. tanggal = tanggal biayanya (WIB), bukan kapan diisi.
CREATE TABLE IF NOT EXISTS biaya (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  outlet TEXT NOT NULL,
  tanggal TEXT NOT NULL,
  kategori TEXT NOT NULL,
  nominal INTEGER NOT NULL CHECK (nominal > 0),
  keterangan TEXT NOT NULL,
  foto TEXT,
  pelapor TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('MENUNGGU','DISETUJUI','DITOLAK','DIBATALKAN')),
  dibuat_at TEXT NOT NULL,
  diputus_at TEXT,
  diputus_oleh TEXT,
  alasan TEXT
);
CREATE INDEX IF NOT EXISTS idx_biaya_tanggal ON biaya (tanggal, outlet);
-- Laporan biaya yang sedang diisi lewat WhatsApp
CREATE TABLE IF NOT EXISTS draf_biaya (
  jid TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  diubah_at TEXT NOT NULL
);
-- PIN layar dapur dan kasir per outlet. Yang disimpan hanya hasil scrypt.
CREATE TABLE IF NOT EXISTS pin_staf (
  outlet TEXT PRIMARY KEY,
  garam TEXT NOT NULL,
  hash TEXT NOT NULL
);
-- Nomor urut per outlet per hari. Dipisah dari tabel pesanan supaya nomor tidak pernah dipakai ulang
-- setelah pesanan dipindah ke outlet lain.
CREATE TABLE IF NOT EXISTS nomor_urut (
  tanggal TEXT NOT NULL,
  outlet TEXT NOT NULL,
  terakhir INTEGER NOT NULL,
  PRIMARY KEY (tanggal, outlet)
);
-- Terisi sejak pertama kali data outlet disimpan lewat web; sebelum itu sumbernya data/outlet.json dan .env
CREATE TABLE IF NOT EXISTS outlet (
  kode TEXT PRIMARY KEY,
  nama TEXT NOT NULL,
  kota TEXT NOT NULL,
  area TEXT NOT NULL,
  alamat TEXT NOT NULL,
  lat REAL,
  lng REAL,
  maps TEXT,
  manager TEXT,
  aktif INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS kasir (
  nomor TEXT PRIMARY KEY,
  outlet TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS stok_habis (
  outlet TEXT NOT NULL,
  menu_id TEXT NOT NULL,
  sejak TEXT NOT NULL,
  PRIMARY KEY (outlet, menu_id)
);
CREATE TABLE IF NOT EXISTS outlet_buka (
  outlet TEXT PRIMARY KEY,
  tanggal TEXT NOT NULL
);
${TABEL_RATING}
CREATE TABLE IF NOT EXISTS komplain (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  jid TEXT NOT NULL,
  nama TEXT,
  outlet TEXT,
  pesanan_id INTEGER,
  teks TEXT NOT NULL,
  dibuat_at TEXT NOT NULL,
  tanggal TEXT NOT NULL,
  selesai_at TEXT,
  gambar TEXT
);
-- Hal yang perlu dilihat kantor pusat (refund, kasir tidak merespons, dll)
CREATE TABLE IF NOT EXISTS peringatan (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  teks TEXT NOT NULL,
  dibuat_at TEXT NOT NULL,
  dibaca_at TEXT
);
-- Pertanyaan konfirmasi yang menunggu jawaban kasir
CREATE TABLE IF NOT EXISTS tertunda_kasir (
  jid TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  dibuat_at TEXT NOT NULL
);
-- Berapa kali sebuah pengingat sudah dikirim
CREATE TABLE IF NOT EXISTS pengingat (
  kunci TEXT PRIMARY KEY,
  jumlah INTEGER NOT NULL,
  terakhir TEXT NOT NULL
);
-- Obrolan customer untuk konteks agent. Dibersihkan setelah 3 hari.
CREATE TABLE IF NOT EXISTS riwayat (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  jid TEXT NOT NULL,
  peran TEXT NOT NULL,
  isi TEXT NOT NULL,
  waktu TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_riwayat_jid ON riwayat (jid, id);
CREATE TABLE IF NOT EXISTS outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tujuan TEXT NOT NULL,
  teks TEXT NOT NULL,
  gambar TEXT,
  dibuat_at TEXT NOT NULL,
  percobaan INTEGER NOT NULL DEFAULT 0,
  coba_lagi_at TEXT
);
CREATE TABLE IF NOT EXISTS pesan_masuk (
  id TEXT PRIMARY KEY,
  diterima_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS log_aksi (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  waktu TEXT NOT NULL,
  aktor TEXT NOT NULL,
  aksi TEXT NOT NULL,
  pesanan_id INTEGER,
  detail TEXT
);
-- Usulan tindakan dari asisten AI untuk owner. Asisten hanya menulis di sini; tindakannya dijalankan kode
-- sesudah owner membalas "ya <kode>". Tidak ada yang dihapus: usulan lama tinggal berstatus lain.
CREATE TABLE IF NOT EXISTS usulan_aksi (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kode TEXT NOT NULL UNIQUE,
  jid TEXT NOT NULL,
  jenis TEXT NOT NULL,
  data TEXT NOT NULL,
  ringkasan TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('MENUNGGU','DIJALANKAN','DIBATALKAN','KEDALUWARSA','GAGAL')),
  dibuat_at TEXT NOT NULL,
  berlaku_sampai TEXT NOT NULL,
  diputus_at TEXT,
  hasil TEXT
);
CREATE INDEX IF NOT EXISTS idx_usulan_jid ON usulan_aksi (jid, status);

-- Laporan yang sudah diunggah ke NotebookLM. API-nya belum bisa menghapus sumber, jadi catatan ini yang mencegah
-- laporan yang sama terunggah dua kali ke notebook yang sama.
CREATE TABLE IF NOT EXISTS unggahan_notebooklm (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nama TEXT NOT NULL,
  jenis TEXT NOT NULL,
  notebook TEXT NOT NULL,
  sumber TEXT NOT NULL,
  oleh TEXT NOT NULL,
  dibuat_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_unggahan_nama ON unggahan_notebooklm (nama, notebook);
`;

function bukaDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(SKEMA);
  // Database yang dibuat versi sebelumnya belum punya kolom-kolom ini
  const punya = (tabel, kolom) => db.prepare(`PRAGMA table_info(${tabel})`).all().some((k) => k.name === kolom);
  if (!punya('pesanan_item', 'pilihan')) db.exec('ALTER TABLE pesanan_item ADD COLUMN pilihan TEXT');
  if (!punya('outlet', 'manager')) db.exec('ALTER TABLE outlet ADD COLUMN manager TEXT');
  if (!punya('komplain', 'gambar')) db.exec('ALTER TABLE komplain ADD COLUMN gambar TEXT');
  if (!punya('komplain', 'catatan')) db.exec('ALTER TABLE komplain ADD COLUMN catatan TEXT'); // laporan manager (mode kantor)
  if (!punya('pesanan', 'tanggal_ambil')) db.exec('ALTER TABLE pesanan ADD COLUMN tanggal_ambil TEXT; UPDATE pesanan SET tanggal_ambil = tanggal');
  if (!punya('pesanan', 'metode')) db.exec("ALTER TABLE pesanan ADD COLUMN metode TEXT NOT NULL DEFAULT 'QR'");
  if (!punya('pesanan', 'kanal')) db.exec("ALTER TABLE pesanan ADD COLUMN kanal TEXT NOT NULL DEFAULT 'WA'");
  // Pesanan dari sebelum ada resep tidak ikut memotong stok
  if (!punya('pesanan', 'bahan_dicatat')) db.exec('ALTER TABLE pesanan ADD COLUMN bahan_dicatat INTEGER NOT NULL DEFAULT 0; UPDATE pesanan SET bahan_dicatat = 2 WHERE lunas_at IS NOT NULL');
  if (!punya('bahan', 'minimum')) db.exec('ALTER TABLE bahan ADD COLUMN minimum REAL NOT NULL DEFAULT 0');
  // Penilaian bintang 1-5 versi lama: 4 dan 5 jadi recommended, 1-3 jadi tidak
  if (punya('rating', 'nilai')) {
    db.transaction(() => {
      db.exec('ALTER TABLE rating RENAME TO rating_bintang');
      db.exec(TABEL_RATING);
      db.exec(`INSERT INTO rating (pesanan_id, outlet, jid, rekomendasi, ulasan, dibuat_at, tanggal)
        SELECT pesanan_id, outlet, jid, nilai >= 4, ulasan, dibuat_at, tanggal FROM rating_bintang`);
      db.exec('DROP TABLE rating_bintang');
    })();
  }
  return db;
}

module.exports = { bukaDb };
