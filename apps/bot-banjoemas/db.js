const Database = require('better-sqlite3');
const path = require('path');
require('dotenv').config();
const { tanggalBot, hariOperasional, waktuDb, menitSekarangBot, parseJam, ZONA_BOT } = require('./format');
const config = require('./config');

// DB_PATH dipakai untuk uji coba supaya database asli tidak tersentuh
const db = new Database(process.env.DB_PATH || path.join(__dirname, 'resto-bot.db'));
db.pragma('journal_mode = WAL');
db.pragma('busy_timeout = 5000');

// ========== SKEMA ==========

db.exec(`
  CREATE TABLE IF NOT EXISTS kategori (
    id TEXT PRIMARY KEY,              -- dari menu.json, misal "gorengan"
    nama TEXT NOT NULL,               -- "Gorengan"
    jenis TEXT,                       -- 'makanan' | 'minuman'
    urutan INTEGER DEFAULT 0,         -- urutan tampil sesuai buku menu
    foto_path TEXT,                   -- foto/kategori_<id>.jpg
    foto_ilustrasi INTEGER DEFAULT 0, -- 1 kalau foto sampul buatan AI
    kartu_path TEXT                   -- kartu_kategori/<id>.jpg
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS menu_item (
    id TEXT PRIMARY KEY,              -- dari menu.json, misal "aren_latte" (BUKAN autoincrement lagi)
    nama TEXT NOT NULL,
    jenis TEXT,                       -- 'makanan' | 'minuman'
    kategori_id TEXT,
    deskripsi TEXT,
    deskripsi_sumber TEXT,            -- 'menu' | 'draf_umum' | 'draf_dari_nama'
    alias TEXT,                       -- JSON array string, misal '["kopi aren","kopi susu aren"]'
    alergen TEXT,                     -- JSON array string, misal '["susu"]'
    suhu TEXT,                        -- JSON array, misal '["panas","dingin"]' atau null kalau tidak relevan
    isi TEXT,                         -- JSON array (untuk Mix Plate), atau null
    andalan INTEGER DEFAULT 0,
    tersedia INTEGER DEFAULT 1,
    foto_path TEXT,                   -- foto/<id>.jpg, bisa null
    foto_perlu_cek INTEGER DEFAULT 0,
    kartu_path TEXT,                  -- kartu/<id>.jpg
    catatan TEXT,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (kategori_id) REFERENCES kategori(id)
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS menu_varian (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    menu_id TEXT NOT NULL,
    sku TEXT NOT NULL UNIQUE,         -- misal "sate_ayam", "sate_ayam_setengah"
    label TEXT,                       -- "Reguler" | "1/2 Porsi"
    harga INTEGER NOT NULL,
    nama_di_menu TEXT,                -- teks asli buku menu (termasuk typo), buat arsip
    FOREIGN KEY (menu_id) REFERENCES menu_item(id)
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS menu_pilihan (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    menu_id TEXT NOT NULL,
    nama TEXT NOT NULL,               -- "Suhu" | "Sambal" | "Biji kopi"
    opsi TEXT NOT NULL,               -- JSON array string, misal '["Panas","Dingin"]'
    wajib INTEGER DEFAULT 0,
    default_opsi TEXT,                -- misal "Dengan sambal" buat Sambal
    biaya_tambahan INTEGER DEFAULT 0, -- BARU: dari field biaya_tambahan di JSON (saat ini selalu 0, tapi disiapkan)
    FOREIGN KEY (menu_id) REFERENCES menu_item(id)
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS customers (
    jid TEXT PRIMARY KEY,
    nama TEXT,
    nomor_meja TEXT,                         -- diisi begitu customer bilang sudah sampai / kasir assign
    status_kedatangan TEXT DEFAULT 'BELUM_SAMPAI', -- 'BELUM_SAMPAI' | 'DI_RESTO'
    status_cs TEXT DEFAULT 'BOT',            -- 'BOT' | 'ESKALASI'
    eskalasi_at TEXT,
    is_registered INTEGER DEFAULT 0,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS operators (
    jid TEXT PRIMARY KEY,
    nama TEXT,
    is_utama INTEGER DEFAULT 0,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS pesanan (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_jid TEXT NOT NULL,
    nomor_meja TEXT,
    status TEXT DEFAULT 'DRAFT_MENUNGGU_KONFIRMASI',
    -- status: DRAFT_MENUNGGU_KONFIRMASI -> MENUNGGU_BAYAR -> SELESAI
    --         (atau DIBATALKAN)
    subtotal INTEGER,
    kode_unik INTEGER,
    nominal_transfer INTEGER,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS pesanan_item (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    pesanan_id INTEGER NOT NULL,
    menu_id TEXT,
    varian_sku TEXT,
    nama_snapshot TEXT NOT NULL,
    qty INTEGER NOT NULL,
    harga_satuan_snapshot INTEGER,
    pilihan_terpilih TEXT,
    catatan TEXT,
    status_item TEXT DEFAULT 'AKTIF',
    -- status_item: 'AKTIF' | 'MENUNGGU_KEPUTUSAN_HABIS' | 'DIGANTI' | 'DIBATALKAN_HABIS'
    item_pengganti_id INTEGER,       -- kalau DIGANTI, menunjuk ke pesanan_item baru hasil ganti
    habis_dilaporkan_at TEXT,        -- waktu kasir lapor habis, buat hitung timeout 10 menit
    FOREIGN KEY (pesanan_id) REFERENCES pesanan(id),
    FOREIGN KEY (menu_id) REFERENCES menu_item(id)
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS refund (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    pesanan_id INTEGER NOT NULL,
    pesanan_item_id INTEGER,
    nominal INTEGER NOT NULL,
    alasan TEXT,                     -- misal "Mendoan habis setelah bayar, dibatalkan"
    metode TEXT DEFAULT 'belum_ditentukan', -- 'tunai' | 'qris' | 'belum_ditentukan'
    sudah_diproses INTEGER DEFAULT 0,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (pesanan_id) REFERENCES pesanan(id)
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS chat_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jid TEXT NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  )
`);

// ---------- MIGRASI KOLOM BARU ----------
function tambahKolomJikaBelum(tabel, kolom, definisi) {
  const ada = db.prepare(`PRAGMA table_info(${tabel})`).all().some((c) => c.name === kolom);
  if (!ada) db.exec(`ALTER TABLE ${tabel} ADD COLUMN ${kolom} ${definisi}`);
}
tambahKolomJikaBelum('operators', 'role', "TEXT DEFAULT 'kasir'"); // 'kasir' | 'dapur' | 'manager' (kepala cabang: komplain saja)
db.exec("UPDATE operators SET role = 'kasir' WHERE role IS NULL OR role = ''");
tambahKolomJikaBelum('pesanan', 'total_dibayar', 'INTEGER DEFAULT 0'); // nominal riil yang diterima (tanpa kode unik)
tambahKolomJikaBelum('pesanan', 'paid_at', 'TEXT');

// [Alur 3 fase] Kelompok kategori: 'berat' | 'camilan' | 'kopi' | 'non_kopi' (kopi & non_kopi = fase minuman)
tambahKolomJikaBelum('kategori', 'kelompok', 'TEXT');
const KELOMPOK_DEFAULT = {
  soto_sop: 'berat', nasi_mie: 'berat', tongseng_gulai: 'berat', sate_bakar: 'berat',
  gorengan: 'camilan', rebusan_kukus: 'camilan', cimplung: 'camilan',
  espresso_based: 'kopi', manual_brew: 'kopi', flavored_coffee: 'kopi',
  non_coffee: 'non_kopi', flavored_tea: 'non_kopi', tradisional: 'non_kopi',
  refreshments: 'non_kopi', jus_teh_air: 'non_kopi',
};
// Backfill kategori lama supaya tidak wajib seed ulang
for (const [id, kelompok] of Object.entries(KELOMPOK_DEFAULT)) {
  db.prepare('UPDATE kategori SET kelompok = ? WHERE id = ? AND kelompok IS NULL').run(kelompok, id);
}

// [Alur 3 fase] State alur per customer
tambahKolomJikaBelum('customers', 'jalur', 'TEXT');                    // 'berat' | 'camilan' | NULL
tambahKolomJikaBelum('customers', 'fase_selesai', 'TEXT');             // JSON array: ['camilan','minuman',...]
tambahKolomJikaBelum('customers', 'alur_tutup', 'INTEGER DEFAULT 0');  // 1 = sudah bayar, pesanan berikutnya tanpa fase
tambahKolomJikaBelum('customers', 'alur_updated_at', 'TEXT');

// [Take away + pre-order + nomor pesanan harian]
tambahKolomJikaBelum('customers', 'sapaan', 'TEXT');          // 'Mas' | 'Mbak', ditanya setelah nama
tambahKolomJikaBelum('customers', 'tipe_default', 'TEXT');    // 'DINE_IN' | 'TAKE_AWAY' (default item baru)
tambahKolomJikaBelum('customers', 'rencana_datang', 'TEXT');  // NULL = belum ditanya | 'SEKARANG' (sudah di resto) | 'HH:MM'
tambahKolomJikaBelum('pesanan', 'tanggal', 'TEXT');           // YYYY-MM-DD zona bot, dasar reset nomor harian
tambahKolomJikaBelum('pesanan', 'no_harian', 'INTEGER');      // nomor pesanan yang ditampilkan ("#007"), beda dari id
tambahKolomJikaBelum('pesanan', 'jam_datang', 'TEXT');        // 'HH:MM' kalau customer pesan sebelum datang
tambahKolomJikaBelum('pesanan', 'catatan_kasir', 'TEXT');     // catatan customer untuk pesanan (ikut di info menunggu bayar & tiket, bukan chat terpisah)
tambahKolomJikaBelum('pesanan', 'jadwal_status', 'TEXT');     // NULL | MENUNGGU | DITANYA | DIKONFIRMASI | BATAL (hanya pre-order yang sudah lunas)
tambahKolomJikaBelum('pesanan_item', 'tipe', "TEXT DEFAULT 'DINE_IN'"); // 'DINE_IN' | 'TAKE_AWAY'

// [Pajak] harga menu BELUM termasuk PPN: subtotal = jumlah harga menu, grand_total = subtotal + PPN
tambahKolomJikaBelum('pesanan', 'ppn', 'INTEGER');
tambahKolomJikaBelum('pesanan', 'grand_total', 'INTEGER');
// [Bayar] BAYAR_DEPAN = QRIS bernominal di chat (menunggu konfirmasi lunas kasir baru masuk dapur, status MENUNGGU_BAYAR -> SELESAI).
// BAYAR_BELAKANG = open bill langsung masuk dapur (status OPEN_BILL -> SELESAI saat lunas; minta_bill juga mengirim QRIS total gabungan).
tambahKolomJikaBelum('pesanan', 'metode_bayar', "TEXT DEFAULT 'BAYAR_DULU'");
tambahKolomJikaBelum('customers', 'cara_bayar', 'TEXT');           // NULL | 'BAYAR_DEPAN' | 'BAYAR_BELAKANG' (pilihan customer)
tambahKolomJikaBelum('customers', 'layanan_ditanya', 'INTEGER DEFAULT 0'); // 1 = dine in/take away sudah dijawab di kunjungan ini
tambahKolomJikaBelum('pesanan', 'bukti_at', 'TEXT');               // ISO saat customer kirim bukti bayar / klaim sudah bayar
tambahKolomJikaBelum('pesanan', 'bukti_pengingat', 'INTEGER DEFAULT 0');
tambahKolomJikaBelum('pesanan', 'bukti_pengingat_at', 'TEXT');
tambahKolomJikaBelum('pesanan', 'menunggu_bayar_at', 'TEXT');      // ISO saat status masuk MENUNGGU_BAYAR

// [QR dinamis] Permintaan QR ke kasir. Kasir membuat QRIS di POS, memfoto, lalu mengirim fotonya ke bot.
//   jenis: PESANAN (ref_ids = [pesanan_id]) | BILL (ref_ids = banyak pesanan open bill) | TAGIHAN (ref_ids = [tagihan_id]) | DEPOSIT (ref_ids = [booking_id])
db.exec(`
  CREATE TABLE IF NOT EXISTS permintaan_qr (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jenis TEXT NOT NULL,
    ref_ids TEXT NOT NULL,
    customer_jid TEXT NOT NULL,
    label TEXT,
    nominal INTEGER NOT NULL,
    status TEXT DEFAULT 'MENUNGGU',   -- MENUNGGU | TERKIRIM | BATAL
    qr_path TEXT,
    pengingat INTEGER DEFAULT 0,
    pengingat_at TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
  )
`);
// Tiap pesan permintaan yang dikirim ke tiap kasir dicatat, supaya "reply pesan itu" bisa dipetakan ke permintaannya
db.exec(`
  CREATE TABLE IF NOT EXISTS tiket_kasir (
    msg_id TEXT NOT NULL,
    operator_jid TEXT NOT NULL,
    permintaan_id INTEGER NOT NULL,
    PRIMARY KEY (msg_id, operator_jid)
  )
`);

// [Kunjungan] Satu kunjungan = dari pesanan pertama dikonfirmasi sampai meja dikosongkan. Dasar timer 3 jam dan rating.
db.exec(`
  CREATE TABLE IF NOT EXISTS kunjungan (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_jid TEXT NOT NULL,
    nomor_meja TEXT,
    mulai_at TEXT NOT NULL,
    status TEXT DEFAULT 'AKTIF',      -- AKTIF | MENUNGGU_RATING | MENUNGGU_ALASAN | SELESAI
    ditanya_kasir_at TEXT,
    jumlah_ditanya INTEGER DEFAULT 0,
    rating TEXT,                      -- 'RECOMMENDED' | 'TIDAK' (data lama bisa angka 1-5: >= 3 = recommended)
    alasan TEXT,
    kuis_ditawarkan INTEGER DEFAULT 0,
    selesai_at TEXT
  )
`);

// [Booking] Booking meja / Ruang Meeting Cablaka
db.exec(`
  CREATE TABLE IF NOT EXISTS booking (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_jid TEXT NOT NULL,
    jenis TEXT NOT NULL,              -- 'MEJA' (1-10 pax) | 'CABLAKA' (11-30 pax); data lama: 'RUANG_VIP' | 'FULL_RESTO'
    tanggal TEXT NOT NULL,
    jam TEXT NOT NULL,
    jumlah_orang INTEGER,
    nama TEXT,
    rokok TEXT,                       -- 'SMOKING' | 'NON_SMOKING' | NULL
    catatan TEXT,
    status TEXT DEFAULT 'MENUNGGU_KONFIRMASI', -- MENUNGGU_KONFIRMASI | MENUNGGU_DEPOSIT | DIKONFIRMASI | DITOLAK | BATAL
    deposit INTEGER DEFAULT 0,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  )
`);

// [Tunggakan] Pesanan yang tidak pernah ditandai lunas sampai ganti hari padahal mungkin sudah dibayar: status 'TERTUNGGAK'.
// Asalnya open bill (sudah di dapur) atau QRIS bayar depan yang buktinya sudah dikirim (belum diteruskan ke dapur).
tambahKolomJikaBelum('pesanan', 'tunggakan_dilaporkan', 'INTEGER DEFAULT 0'); // 1 = sudah dilaporkan ke kasir
tambahKolomJikaBelum('pesanan', 'tunggakan_asal', 'TEXT');                    // status sebelum jadi tunggakan: 'OPEN_BILL' | 'MENUNGGU_BAYAR'

tambahKolomJikaBelum('pesanan', 'preorder_dilaporkan', 'INTEGER DEFAULT 0'); // 1 = kasir sudah diberi tahu customer belum jawab
tambahKolomJikaBelum('customers', 'tolak_promo', 'INTEGER DEFAULT 0');        // 1 = balas "stop promo"
tambahKolomJikaBelum('booking', 'pengingat_h1', 'INTEGER DEFAULT 0');         // 1 = pengingat H-1 sudah dikirim
tambahKolomJikaBelum('menu_item', 'diarsipkan', 'INTEGER DEFAULT 0');         // 1 = sudah tidak ada di menu.json

// [Pesan sebelum buka] Draft yang dicatat sebelum jam buka ditahan, lalu customer ditanya lanjut atau tidak saat resto buka
tambahKolomJikaBelum('pesanan', 'tahan_buka', 'TEXT');                        // YYYY-MM-DD hari buka yang ditunggu
tambahKolomJikaBelum('pesanan', 'buka_ditanya', 'INTEGER DEFAULT 0');         // 1 = customer sudah dikabari resto buka
tambahKolomJikaBelum('customers', 'info_belum_buka', 'TEXT');                 // YYYY-MM-DD terakhir diberi tahu resto belum buka

// Pesan ke kasir yang gagal terkirim (WA putus), dikirim ulang oleh timer
db.exec(`
  CREATE TABLE IF NOT EXISTS antrean_kasir (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jid TEXT NOT NULL,
    pesan TEXT NOT NULL,
    created_at TEXT NOT NULL
  )
`);

// Balasan ke customer yang gagal terkirim (WhatsApp sedang putus), dicoba lagi sebentar kemudian
db.exec(`
  CREATE TABLE IF NOT EXISTS antrean_balasan (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jid TEXT NOT NULL,
    pesan TEXT NOT NULL,
    created_at TEXT NOT NULL
  )
`);

// Konfirmasi tiket: kasir/dapur membalas "ok <nomor>". Yang belum dibalas diingatkan.
tambahKolomJikaBelum('pesanan', 'tiket_dikirim_at', 'TEXT');                  // ISO, diisi saat ada yang harus dimasak
tambahKolomJikaBelum('pesanan', 'tiket_dilihat_at', 'TEXT');
tambahKolomJikaBelum('pesanan', 'tiket_dilihat_oleh', 'TEXT');                // jid kasir
tambahKolomJikaBelum('pesanan', 'tiket_pengingat', 'INTEGER DEFAULT 0');
tambahKolomJikaBelum('pesanan', 'tiket_pengingat_at', 'TEXT');

// Pesan WA ke kasir -> pesanan yang dibahasnya, supaya kasir cukup me-reply tiketnya
db.exec(`
  CREATE TABLE IF NOT EXISTS pesan_tiket (
    msg_id TEXT PRIMARY KEY,
    pesanan_ids TEXT NOT NULL,
    created_at TEXT NOT NULL
  )
`);

// Id pesan masuk yang sudah diproses, supaya pesan susulan setelah reconnect tidak diproses dua kali
db.exec(`
  CREATE TABLE IF NOT EXISTS pesan_masuk (
    id TEXT PRIMARY KEY,
    diterima_at INTEGER NOT NULL
  )
`);

// Riwayat eskalasi harian (tetap tercatat walau status_cs sudah balik ke BOT), untuk metrik rekap harian
db.exec(`
  CREATE TABLE IF NOT EXISTS log_eskalasi (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_jid TEXT NOT NULL,
    tanggal TEXT NOT NULL,
    created_at TEXT NOT NULL
  )
`);

// Komplain customer: isi pesan urgent yang diteruskan ke kasir, supaya bisa dibaca lagi (misalnya dari back office).
// log_eskalasi hanya mencatat bahwa eskalasi terjadi. selesai_at terisi saat bot melayani customer itu lagi.
db.exec(`
  CREATE TABLE IF NOT EXISTS komplain_customer (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_jid TEXT NOT NULL,
    nomor_meja TEXT,
    pesanan_id INTEGER,
    teks TEXT NOT NULL,
    created_at TEXT NOT NULL,
    selesai_at TEXT
  )
`);
tambahKolomJikaBelum('komplain_customer', 'catatan_manager', 'TEXT'); // laporan manager ke owner: apa yang sudah dilakukan

// Backfill pesanan lama: tanggal (zona bot) dan nomor harian berurutan per tanggal
{
  const lama = db.prepare('SELECT id, created_at FROM pesanan WHERE tanggal IS NULL ORDER BY id').all();
  const upd = db.prepare('UPDATE pesanan SET tanggal = ? WHERE id = ?');
  for (const p of lama) {
    const utc = new Date(`${String(p.created_at).replace(' ', 'T')}Z`);
    upd.run(Number.isNaN(utc.getTime()) ? tanggalBot() : tanggalBot(utc), p.id);
  }
  const perlu = db.prepare('SELECT id, tanggal FROM pesanan WHERE no_harian IS NULL ORDER BY tanggal, id').all();
  const hitung = new Map();
  const updNo = db.prepare('UPDATE pesanan SET no_harian = ? WHERE id = ?');
  for (const p of perlu) {
    const terakhir = hitung.get(p.tanggal)
      ?? db.prepare('SELECT COALESCE(MAX(no_harian), 0) AS n FROM pesanan WHERE tanggal = ?').get(p.tanggal).n;
    hitung.set(p.tanggal, terakhir + 1);
    updNo.run(terakhir + 1, p.id);
  }
}

// Backfill pesanan lama yang sudah SELESAI (aman dijalankan berulang)
db.exec(`
  UPDATE pesanan SET total_dibayar = COALESCE(subtotal, 0), paid_at = updated_at
  WHERE status = 'SELESAI' AND paid_at IS NULL
`);

// [#2] State pending (klarifikasi/pilihan) disimpan di DB supaya tidak hilang saat restart
db.exec(`
  CREATE TABLE IF NOT EXISTS pending_state (
    jid TEXT NOT NULL,
    jenis TEXT NOT NULL,              -- 'klarifikasi' | 'pilihan'
    data TEXT NOT NULL,               -- JSON
    updated_at TEXT NOT NULL,
    PRIMARY KEY (jid, jenis)
  )
`);

// [#7b] Tagihan tambahan (kurang bayar akibat ganti menu lebih mahal)
db.exec(`
  CREATE TABLE IF NOT EXISTS tagihan_tambahan (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    pesanan_id INTEGER NOT NULL,
    pesanan_item_id INTEGER,
    nominal INTEGER NOT NULL,
    kode_unik INTEGER,
    nominal_transfer INTEGER,
    status TEXT DEFAULT 'MENUNGGU_KONFIRMASI', -- MENUNGGU_KONFIRMASI -> MENUNGGU_BAYAR -> LUNAS | BATAL
    alasan TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (pesanan_id) REFERENCES pesanan(id)
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS info_resto (
    kunci TEXT PRIMARY KEY,           -- 'restoran' | 'aturan_layanan' | 'catatan_alergen' | 'versi_data'
    nilai TEXT NOT NULL,              -- JSON
    updated_at TEXT
  )
`);

// OPERATOR_JID hanya bibit awal, dipakai selama belum ada kasir sama sekali. Sesudah itu daftar kasir & dapur
// diatur dari WhatsApp atau halaman back office, jadi nomor yang sengaja dihapus tidak muncul lagi saat restart
// (dan tidak ada dua kasir utama).
function setupOperatorUtama() {
  const jidUtama = process.env.OPERATOR_JID;
  const adaKasir = db.prepare("SELECT 1 FROM operators WHERE COALESCE(role, 'kasir') = 'kasir' LIMIT 1").get();
  if (adaKasir) {
    if (jidUtama && !db.prepare('SELECT 1 FROM operators WHERE jid = ?').get(jidUtama)) {
      console.log(`ℹ️  OPERATOR_JID ${jidUtama} tidak ada di daftar kasir (diatur dari WhatsApp/back office), tidak ditambahkan lagi.`);
    }
    return;
  }
  if (!jidUtama) {
    console.log('⚠️  Belum ada kasir terdaftar dan OPERATOR_JID belum di-set di .env!');
    return;
  }
  db.prepare("INSERT INTO operators (jid, is_utama, role) VALUES (?, 1, 'kasir') ON CONFLICT(jid) DO UPDATE SET is_utama = 1, role = 'kasir'").run(jidUtama);
  console.log(`✅ Operator utama (kasir) terdaftar: ${jidUtama}`);
}
setupOperatorUtama();

// ========== OPERATOR / KASIR & DAPUR ==========

function isOperator(jid) {
  return !!db.prepare('SELECT jid FROM operators WHERE jid = ?').get(jid);
}

const ROLE_OPERATOR = ['kasir', 'dapur', 'manager'];
const bersihkanRole = (role) => (ROLE_OPERATOR.includes(role) ? role : 'kasir');

function getOperatorRole(jid) {
  const row = db.prepare('SELECT role FROM operators WHERE jid = ?').get(jid);
  return row ? bersihkanRole(row.role) : null;
}

function isKasir(jid) {
  return getOperatorRole(jid) === 'kasir';
}

function isDapur(jid) {
  return getOperatorRole(jid) === 'dapur';
}

// Kepala cabang: menerima dan menangani komplain, tanpa tiket pesanan dan tanpa perintah kasir
function isManager(jid) {
  return getOperatorRole(jid) === 'manager';
}

function isOperatorUtama(jid) {
  const row = db.prepare('SELECT is_utama FROM operators WHERE jid = ?').get(jid);
  return !!row && row.is_utama === 1;
}

function tambahOperator(jid, nama = null, role = 'kasir') {
  const roleBersih = bersihkanRole(role);
  const sudahAda = db.prepare('SELECT jid FROM operators WHERE jid = ?').get(jid);
  if (sudahAda) return false;
  db.prepare('INSERT INTO operators (jid, nama, is_utama, role) VALUES (?, ?, 0, ?)').run(jid, nama, roleBersih);
  return true;
}

function hapusOperator(jid) {
  const row = db.prepare('SELECT is_utama FROM operators WHERE jid = ?').get(jid);
  if (!row || row.is_utama === 1) return false;
  db.prepare('DELETE FROM operators WHERE jid = ?').run(jid);
  return true;
}

// role: null (semua) | 'kasir' | 'dapur' | 'manager'
function getAllOperators(role = null) {
  if (ROLE_OPERATOR.includes(role)) {
    return db.prepare("SELECT * FROM operators WHERE COALESCE(role, 'kasir') = ? ORDER BY is_utama DESC, created_at ASC").all(role);
  }
  return db.prepare('SELECT * FROM operators ORDER BY is_utama DESC, created_at ASC').all();
}

// Target kirim pesan staf: 'kasir' (hanya kasir), 'dapur' (dapur; fallback ke kasir jika dapur kosong),
// 'semua' (kasir + dapur), 'manager' (kepala cabang, tidak ikut di yang lain)
function getOperatorsUntuk(peran = 'kasir') {
  if (peran === 'manager') return getAllOperators('manager');
  if (peran === 'semua') return getAllOperators().filter((o) => bersihkanRole(o.role) !== 'manager');
  if (peran === 'dapur') {
    const dapur = getAllOperators('dapur');
    return dapur.length > 0 ? dapur : getAllOperators('kasir');
  }
  return getAllOperators('kasir');
}

// ========== CUSTOMER ==========

function getOrCreateCustomer(jid) {
  let customer = db.prepare('SELECT * FROM customers WHERE jid = ?').get(jid);
  if (!customer) {
    db.prepare('INSERT INTO customers (jid) VALUES (?)').run(jid);
    customer = db.prepare('SELECT * FROM customers WHERE jid = ?').get(jid);
  }
  return customer;
}

function getCustomer(jid) {
  return getOrCreateCustomer(jid);
}

function isCustomerRegistered(jid) {
  return getOrCreateCustomer(jid).is_registered === 1;
}

function registerCustomer(jid) {
  getOrCreateCustomer(jid);
  db.prepare('UPDATE customers SET is_registered = 1 WHERE jid = ?').run(jid);
}

function setCustomerNama(jid, nama) {
  getOrCreateCustomer(jid);
  db.prepare('UPDATE customers SET nama = ? WHERE jid = ?').run(nama, jid);
}

function setSapaan(jid, sapaan) {
  getOrCreateCustomer(jid);
  db.prepare('UPDATE customers SET sapaan = ? WHERE jid = ?').run(sapaan, jid);
}

// Layanan (dine in/take away) dan rencana kedatangan ('SEKARANG' atau 'HH:MM'). Salah satu boleh kosong.
// alur_updated_at ikut diperbarui supaya state kemarin otomatis dianggap kunjungan lama (lihat getAlur).
function setLayanan(jid, { tipe, rencana }) {
  getOrCreateCustomer(jid);
  if (tipe !== undefined) db.prepare('UPDATE customers SET tipe_default = ? WHERE jid = ?').run(tipe, jid);
  if (rencana !== undefined) db.prepare('UPDATE customers SET rencana_datang = ? WHERE jid = ?').run(rencana, jid);
  db.prepare('UPDATE customers SET alur_updated_at = ? WHERE jid = ?').run(new Date().toISOString(), jid);
}

// "Meja 05" / "meja 5" / " 5 " -> "5"; "a3" -> "A3"
function normalisasiMeja(nomor) {
  if (nomor === null || nomor === undefined) return null;
  const n = String(nomor).trim().toUpperCase().replace(/^MEJA\s*/, '').replace(/\s+/g, '').replace(/^0+(?=\d)/, '');
  // Nomor meja harus pendek dan memuat angka ("5", "12", "A3", "VIP1"); teks seperti "belum disebut" bukan nomor meja
  return /^[A-Z]{0,4}\d{1,3}[A-Z]?$/.test(n) ? n : null;
}

// Customer lain yang sedang menempati meja ini (kunci meja per orang)
function getPemakaiMeja(nomorMeja, kecualiJid = null) {
  return db.prepare(`
    SELECT * FROM customers
    WHERE nomor_meja = ? AND status_kedatangan = 'DI_RESTO' AND jid != ?
  `).get(normalisasiMeja(nomorMeja), kecualiJid ?? '');
}

function getCustomerDiMeja(nomorMeja) {
  return db.prepare(`
    SELECT * FROM customers WHERE nomor_meja = ? AND status_kedatangan = 'DI_RESTO'
  `).all(normalisasiMeja(nomorMeja));
}

// Kosongkan meja customer + reset alur fase (kunjungan berikutnya mulai dari awal)
function kosongkanMejaCustomer(jid) {
  db.prepare(`
    UPDATE customers SET nomor_meja = NULL, status_kedatangan = 'BELUM_SAMPAI' WHERE jid = ?
  `).run(jid);
  resetAlur(jid);
}

// ---------- KUNJUNGAN LAMA ----------
// Semua sisa hari operasional sebelumnya ditutup: meja dilepas, draft dibatalkan, kunjungan diakhiri, dan pesanan yang
// mungkin sudah dibayar (open bill, atau QRIS yang buktinya sudah dikirim) dipindah ke TERTUNGGAK (tidak ikut bill
// kunjungan berikutnya; kasir yang memutuskan lunas atau batal). QRIS tanpa bukti dibatalkan. Aman dipanggil berulang.
function tutupKunjunganLama() {
  const hariIni = hariOperasional();
  const lama = (teks) => hariOperasional(waktuDb(teks)) !== hariIni;

  db.transaction(() => {
    for (const c of db.prepare('SELECT jid, alur_updated_at FROM customers WHERE alur_updated_at IS NOT NULL OR nomor_meja IS NOT NULL').all()) {
      // Meja tanpa catatan waktu = sisa data lama, ikut dilepas
      if (!c.alur_updated_at || lama(c.alur_updated_at)) kosongkanMejaCustomer(c.jid);
    }
    for (const p of db.prepare(`SELECT id, status, updated_at, tahan_buka, bukti_at FROM pesanan WHERE status IN ('DRAFT_MENUNGGU_KONFIRMASI', 'MENUNGGU_BAYAR', 'OPEN_BILL')`).all()) {
      if (p.tahan_buka === tanggalBot()) continue; // dicatat dini hari, menunggu resto buka hari ini
      if (!lama(p.updated_at)) continue;
      const mungkinDibayar = p.status === 'OPEN_BILL' || (p.status === 'MENUNGGU_BAYAR' && !!p.bukti_at);
      if (!mungkinDibayar) {
        setStatusPesanan(p.id, 'DIBATALKAN');
        continue;
      }
      setStatusPesanan(p.id, 'TERTUNGGAK');
      db.prepare('UPDATE pesanan SET tunggakan_asal = ? WHERE id = ?').run(p.status, p.id);
    }
    for (const k of db.prepare(`SELECT id, mulai_at FROM kunjungan WHERE status = 'AKTIF'`).all()) {
      if (lama(k.mulai_at)) updateKunjungan(k.id, { status: 'SELESAI', selesai_at: new Date().toISOString() });
    }
  })();
}

function getTunggakanBelumDilaporkan(batas = 20) {
  return db.prepare(`
    SELECT p.*, c.nama, c.sapaan FROM pesanan p
    JOIN customers c ON c.jid = p.customer_jid
    WHERE p.status = 'TERTUNGGAK' AND p.tunggakan_dilaporkan = 0
    ORDER BY p.id LIMIT ?
  `).all(batas);
}

function tandaiTunggakanDilaporkan(ids) {
  const upd = db.prepare('UPDATE pesanan SET tunggakan_dilaporkan = 1 WHERE id = ?');
  for (const id of ids) upd.run(id);
}

// ---------- ALUR 3 FASE ----------
function getAlur(jid) {
  const c = getOrCreateCustomer(jid);
  // State dari hari sebelumnya dianggap kunjungan lama -> mulai dari awal
  if (c.alur_updated_at && hariOperasional(waktuDb(c.alur_updated_at)) !== hariOperasional()) {
    tutupKunjunganLama();
    return { jalur: null, selesai: [], tutup: false };
  }
  let selesai = [];
  try { selesai = c.fase_selesai ? JSON.parse(c.fase_selesai) : []; } catch { selesai = []; }
  return { jalur: c.jalur || null, selesai, tutup: !!c.alur_tutup };
}

function setAlur(jid, { jalur, selesai, tutup }) {
  getOrCreateCustomer(jid);
  db.prepare(`
    UPDATE customers SET jalur = ?, fase_selesai = ?, alur_tutup = ?, alur_updated_at = ? WHERE jid = ?
  `).run(jalur ?? null, JSON.stringify(selesai || []), tutup ? 1 : 0, new Date().toISOString(), jid);
}

function resetAlur(jid) {
  // Kunjungan baru: jalur, layanan, dan rencana kedatangan ditanya ulang. Nama & sapaan tetap diingat.
  db.prepare(`
    UPDATE customers SET jalur = NULL, fase_selesai = NULL, alur_tutup = 0, alur_updated_at = NULL,
      tipe_default = NULL, rencana_datang = NULL, cara_bayar = NULL, layanan_ditanya = 0 WHERE jid = ?
  `).run(jid);
}

function setNomorMeja(jid, nomorMeja) {
  getOrCreateCustomer(jid);
  nomorMeja = normalisasiMeja(nomorMeja);
  db.prepare(`
    UPDATE customers SET nomor_meja = ?, status_kedatangan = 'DI_RESTO', alur_updated_at = ? WHERE jid = ?
  `).run(nomorMeja, new Date().toISOString(), jid);

  // Order aktif yang masih berjalan ikut di-update nomor mejanya
  db.prepare(`
    UPDATE pesanan SET nomor_meja = ?
    WHERE customer_jid = ? AND status NOT IN ('SELESAI', 'DIBATALKAN', 'TERTUNGGAK')
  `).run(nomorMeja, jid);
}

function getAllRegisteredCustomers() {
  return db.prepare('SELECT * FROM customers WHERE is_registered = 1').all();
}

function cariCustomer(kataKunci) {
  const pola = `%${kataKunci}%`;
  return db.prepare(`
    SELECT * FROM customers
    WHERE is_registered = 1 AND (nama LIKE ? OR nomor_meja LIKE ?)
    ORDER BY created_at DESC LIMIT 10
  `).all(pola, pola);
}

function setStatusCs(jid, status) {
  getOrCreateCustomer(jid);
  const eskalasiAt = status === 'ESKALASI' ? new Date().toISOString() : null;
  db.prepare('UPDATE customers SET status_cs = ?, eskalasi_at = ? WHERE jid = ?').run(status, eskalasiAt, jid);
  if (status === 'ESKALASI') {
    db.prepare('INSERT INTO log_eskalasi (customer_jid, tanggal, created_at) VALUES (?, ?, ?)').run(jid, hariOperasional(), eskalasiAt);
  } else if (status === 'BOT') {
    db.prepare('UPDATE komplain_customer SET selesai_at = ? WHERE customer_jid = ? AND selesai_at IS NULL').run(new Date().toISOString(), jid);
  }
}

// Komplain terbuka dulu, lalu yang terbaru. Dipakai manager untuk melihat apa yang sedang berjalan.
function getKomplainUntukManager(limit = 10) {
  return db.prepare(`SELECT k.*, c.nama AS nama_customer FROM komplain_customer k LEFT JOIN customers c ON c.jid = k.customer_jid
    ORDER BY (k.selesai_at IS NULL) DESC, k.id DESC LIMIT ?`).all(limit);
}

// Laporan manager menempel di komplain terbuka milik customer itu (atau yang terakhir kalau sudah ditutup)
function catatLaporanKomplain(jid, laporan) {
  const isi = String(laporan || '').trim().slice(0, 1000);
  const k = db.prepare('SELECT id FROM komplain_customer WHERE customer_jid = ? ORDER BY (selesai_at IS NULL) DESC, id DESC LIMIT 1').get(jid);
  if (!isi || !k) return null;
  db.prepare('UPDATE komplain_customer SET catatan_manager = ? WHERE id = ?').run(isi, k.id);
  return k.id;
}

// Simpan isi komplain yang baru diteruskan ke kasir. Mengembalikan id-nya.
function catatKomplain(jid, { teks, nomorMeja = null, pesananId = null }) {
  const isi = String(teks || '').trim().slice(0, 1000);
  if (!isi) return null;
  return Number(db.prepare('INSERT INTO komplain_customer (customer_jid, nomor_meja, pesanan_id, teks, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(jid, nomorMeja || null, pesananId || null, isi, new Date().toISOString()).lastInsertRowid);
}

function getStatusCs(jid) {
  return getOrCreateCustomer(jid).status_cs || 'BOT';
}

function getAllCustomerEskalasi() {
  return db.prepare(`SELECT * FROM customers WHERE status_cs = 'ESKALASI' ORDER BY eskalasi_at ASC`).all();
}

// Tanpa membuat baris customer baru (beda dengan getStatusCs)
function sedangEskalasi(jid) {
  return !!db.prepare("SELECT 1 FROM customers WHERE jid = ? AND status_cs = 'ESKALASI'").get(jid);
}

// Masih ada percakapan manual: batas waktu eskalasi dihitung ulang dari sekarang
function sentuhEskalasi(jid) {
  db.prepare("UPDATE customers SET eskalasi_at = ? WHERE jid = ? AND status_cs = 'ESKALASI'").run(new Date().toISOString(), jid);
}

function getEskalasiKedaluwarsa(batasMenit) {
  const batas = Date.now() - batasMenit * 60 * 1000;
  return getAllCustomerEskalasi().filter((c) => !c.eskalasi_at || waktuDb(c.eskalasi_at).getTime() < batas);
}

function setTolakPromo(jid, tolak) {
  getOrCreateCustomer(jid);
  db.prepare('UPDATE customers SET tolak_promo = ? WHERE jid = ?').run(tolak ? 1 : 0, jid);
}

// Hanya chat pribadi, tidak menolak promo, dan tidak sedang ditangani kasir
function getPenerimaBroadcast() {
  return db.prepare(`
    SELECT * FROM customers
    WHERE is_registered = 1 AND COALESCE(tolak_promo, 0) = 0 AND COALESCE(status_cs, 'BOT') != 'ESKALASI'
      AND (jid LIKE '%@s.whatsapp.net' OR jid LIKE '%@lid')
  `).all();
}

// JID pertama dari daftar kandidat yang memang sudah tercatat sebagai customer
function cariJid(kandidat) {
  const ambil = db.prepare('SELECT jid FROM customers WHERE jid = ?');
  for (const jid of kandidat) if (ambil.get(jid)) return jid;
  return null;
}

// Pre-order yang sudah ditanya "jadi datang?" tapi belum dijawab, padahal jamnya sudah dekat
function getPreOrderBelumDijawab(menitSebelum = 10) {
  const sekarang = menitSekarangBot();
  return db.prepare(`
    SELECT p.*, c.nama, c.sapaan FROM pesanan p
    JOIN customers c ON c.jid = p.customer_jid
    WHERE p.status IN ('SELESAI', 'OPEN_BILL') AND p.jadwal_status = 'DITANYA' AND p.tanggal = ? AND p.preorder_dilaporkan = 0
  `).all(tanggalBot()).filter((p) => {
    const jam = parseJam(p.jam_datang);
    return jam !== null && jam - sekarang <= menitSebelum;
  });
}

function tandaiPreOrderDilaporkan(id) {
  db.prepare('UPDATE pesanan SET preorder_dilaporkan = 1 WHERE id = ?').run(id);
}

// Booking aktif dari satu tanggal (atau semua mulai tanggal itu)
function getBookingAktif(dariTanggal, sampaiTanggal = null) {
  return db.prepare(`
    SELECT * FROM booking
    WHERE status IN ('MENUNGGU_KONFIRMASI', 'MENUNGGU_DEPOSIT', 'DIKONFIRMASI') AND tanggal >= ? AND tanggal <= ?
    ORDER BY tanggal, jam
  `).all(dariTanggal, sampaiTanggal ?? '9999-12-31');
}

function getBookingPerluDiingatkan(tanggal) {
  return db.prepare("SELECT * FROM booking WHERE status = 'DIKONFIRMASI' AND tanggal = ? AND pengingat_h1 = 0").all(tanggal);
}

function tandaiBookingDiingatkan(id) {
  db.prepare('UPDATE booking SET pengingat_h1 = 1 WHERE id = ?').run(id);
}

function tambahAntreanKasir(jid, pesan) {
  db.prepare('INSERT INTO antrean_kasir (jid, pesan, created_at) VALUES (?, ?, ?)').run(jid, pesan, new Date().toISOString());
}

function getAntreanKasir() {
  return db.prepare('SELECT * FROM antrean_kasir ORDER BY id').all();
}

function hapusAntreanKasir(id) {
  db.prepare('DELETE FROM antrean_kasir WHERE id = ?').run(id);
}

function tambahAntreanBalasan(jid, pesan) {
  db.prepare('INSERT INTO antrean_balasan (jid, pesan, created_at) VALUES (?, ?, ?)').run(jid, pesan, new Date().toISOString());
}

function getAntreanBalasan() {
  return db.prepare('SELECT * FROM antrean_balasan ORDER BY id').all();
}

function adaAntreanBalasan(jid) {
  return !!db.prepare('SELECT 1 FROM antrean_balasan WHERE jid = ? LIMIT 1').get(jid);
}

function hapusAntreanBalasan(id) {
  db.prepare('DELETE FROM antrean_balasan WHERE id = ?').run(id);
}

// ========== KONFIRMASI TIKET & PESAN MASUK ==========
function tandaiTiketPerluKonfirmasi(pesananId) {
  db.prepare(`UPDATE pesanan SET tiket_dikirim_at = ?, tiket_dilihat_at = NULL, tiket_dilihat_oleh = NULL,
    tiket_pengingat = 0, tiket_pengingat_at = NULL WHERE id = ?`).run(new Date().toISOString(), pesananId);
}

// true kalau tiketnya memang masih menunggu (belum dikonfirmasi siapa pun)
function tandaiTiketDilihat(pesananId, olehJid) {
  return db.prepare(`UPDATE pesanan SET tiket_dilihat_at = ?, tiket_dilihat_oleh = ?
    WHERE id = ? AND tiket_dikirim_at IS NOT NULL AND tiket_dilihat_at IS NULL`).run(new Date().toISOString(), olehJid || null, pesananId).changes > 0;
}

// Hanya 12 jam terakhir. Pre-order yang belum waktunya dimasak atau batal datang tidak ikut.
function getTiketBelumDikonfirmasi() {
  return db.prepare(`
    SELECT p.*, c.nama, c.sapaan, c.nomor_meja AS nomor_meja_customer FROM pesanan p
    JOIN customers c ON c.jid = p.customer_jid
    WHERE p.tiket_dikirim_at >= ? AND p.tiket_dilihat_at IS NULL
      AND p.status IN ('OPEN_BILL', 'SELESAI')
      AND (p.jadwal_status IS NULL OR p.jadwal_status = 'DIKONFIRMASI')
    ORDER BY p.tiket_dikirim_at
  `).all(new Date(Date.now() - 12 * 3600 * 1000).toISOString());
}

function catatPengingatTiket(pesananId) {
  db.prepare('UPDATE pesanan SET tiket_pengingat = tiket_pengingat + 1, tiket_pengingat_at = ? WHERE id = ?')
    .run(new Date().toISOString(), pesananId);
}

function catatPesanTiket(msgId, pesananIds) {
  if (!msgId || !pesananIds?.length) return;
  db.prepare('INSERT OR REPLACE INTO pesan_tiket (msg_id, pesanan_ids, created_at) VALUES (?, ?, ?)')
    .run(msgId, JSON.stringify(pesananIds), new Date().toISOString());
}

function getPesananDariPesanTiket(msgId) {
  const row = msgId && db.prepare('SELECT pesanan_ids FROM pesan_tiket WHERE msg_id = ?').get(msgId);
  return row ? JSON.parse(row.pesanan_ids).map(getPesananById).filter(Boolean) : [];
}

// true = pesan ini belum pernah diproses
function catatPesanMasuk(id) {
  db.prepare('DELETE FROM pesan_masuk WHERE diterima_at < ?').run(Date.now() - 2 * 24 * 3600 * 1000);
  return db.prepare('INSERT OR IGNORE INTO pesan_masuk (id, diterima_at) VALUES (?, ?)').run(id, Date.now()).changes > 0;
}

// ========== MENU ==========

// ---------- helper: parse field JSON dari kolom menu_item/menu_pilihan ----------
function parseMenuRow(row) {
  if (!row) return row;
  return {
    ...row,
    alias: row.alias ? JSON.parse(row.alias) : [],
    alergen: row.alergen ? JSON.parse(row.alergen) : [],
    suhu: row.suhu ? JSON.parse(row.suhu) : null,
    isi: row.isi ? JSON.parse(row.isi) : null,
    andalan: !!row.andalan,
    tersedia: !!row.tersedia && !row.diarsipkan,
    foto_perlu_cek: !!row.foto_perlu_cek,
  };
}

function lampirkanVarianDanPilihan(menu) {
  menu.varian = db.prepare('SELECT * FROM menu_varian WHERE menu_id = ?').all(menu.id);
  menu.pilihan = db.prepare('SELECT * FROM menu_pilihan WHERE menu_id = ?').all(menu.id)
    .map((p) => ({ ...p, opsi: JSON.parse(p.opsi), wajib: !!p.wajib }));
  return menu;
}

// ---------- KATEGORI ----------

function upsertKategori({ id, nama, jenis, urutan, foto_path, foto_ilustrasi, kartu_path, kelompok }) {
  // kelompok dari menu.json kalau ada, kalau tidak pakai mapping default
  const kel = kelompok ?? KELOMPOK_DEFAULT[id] ?? (jenis === 'minuman' ? 'non_kopi' : 'camilan');
  const existing = db.prepare('SELECT id FROM kategori WHERE id = ?').get(id);
  if (existing) {
    db.prepare(`
      UPDATE kategori SET nama = ?, jenis = ?, urutan = ?, foto_path = ?, foto_ilustrasi = ?, kartu_path = ?, kelompok = ?
      WHERE id = ?
    `).run(nama, jenis ?? null, urutan ?? 0, foto_path ?? null, foto_ilustrasi ? 1 : 0, kartu_path ?? null, kel, id);
  } else {
    db.prepare(`
      INSERT INTO kategori (id, nama, jenis, urutan, foto_path, foto_ilustrasi, kartu_path, kelompok)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, nama, jenis ?? null, urutan ?? 0, foto_path ?? null, foto_ilustrasi ? 1 : 0, kartu_path ?? null, kel);
  }
}

// kelompok: 'berat' | 'camilan' | 'kopi' | 'non_kopi' | 'minuman' (= kopi + non_kopi)
function getKategoriByKelompok(kelompok) {
  const daftar = kelompok === 'minuman' ? ['kopi', 'non_kopi'] : [kelompok];
  return getAllKategori().filter((k) => daftar.includes(k.kelompok));
}

function getAllKategori() {
  return db.prepare('SELECT * FROM kategori ORDER BY urutan').all();
}

function getKategoriById(id) {
  return db.prepare('SELECT * FROM kategori WHERE id = ?').get(id);
}

// ---------- MENU ----------

function upsertMenu({
  id, nama, jenis, kategori_id, deskripsi, deskripsi_sumber,
  alias, alergen, suhu, isi, andalan, tersedia,
  foto_path, foto_perlu_cek, kartu_path, catatan,
}) {
  const existing = db.prepare('SELECT id FROM menu_item WHERE id = ?').get(id);
  const now = new Date().toISOString();

  const params = {
    id, nama, jenis: jenis ?? null, kategori_id: kategori_id ?? null,
    deskripsi: deskripsi ?? null, deskripsi_sumber: deskripsi_sumber ?? null,
    alias: JSON.stringify(alias ?? []), alergen: JSON.stringify(alergen ?? []),
    suhu: suhu ? JSON.stringify(suhu) : null, isi: isi ? JSON.stringify(isi) : null,
    andalan: andalan ? 1 : 0, tersedia: tersedia === false ? 0 : 1,
    foto_path: foto_path ?? null, foto_perlu_cek: foto_perlu_cek ? 1 : 0,
    kartu_path: kartu_path ?? null, catatan: catatan ?? null, updated_at: now,
  };

  if (existing) {
    db.prepare(`
      UPDATE menu_item SET
        nama=@nama, jenis=@jenis, kategori_id=@kategori_id, deskripsi=@deskripsi,
        deskripsi_sumber=@deskripsi_sumber, alias=@alias, alergen=@alergen, suhu=@suhu, isi=@isi,
        andalan=@andalan, tersedia=@tersedia, foto_path=@foto_path, foto_perlu_cek=@foto_perlu_cek,
        kartu_path=@kartu_path, catatan=@catatan, updated_at=@updated_at, diarsipkan=0
      WHERE id=@id
    `).run(params);
  } else {
    db.prepare(`
      INSERT INTO menu_item
        (id, nama, jenis, kategori_id, deskripsi, deskripsi_sumber, alias, alergen, suhu, isi,
         andalan, tersedia, foto_path, foto_perlu_cek, kartu_path, catatan, updated_at)
      VALUES
        (@id, @nama, @jenis, @kategori_id, @deskripsi, @deskripsi_sumber, @alias, @alergen, @suhu, @isi,
         @andalan, @tersedia, @foto_path, @foto_perlu_cek, @kartu_path, @catatan, @updated_at)
    `).run(params);
  }
  return id;
}

function upsertVarian({ sku, menu_id, label, harga, nama_di_menu }) {
  const existing = db.prepare('SELECT id FROM menu_varian WHERE sku = ?').get(sku);
  if (existing) {
    db.prepare(`UPDATE menu_varian SET menu_id=?, label=?, harga=?, nama_di_menu=? WHERE sku=?`)
      .run(menu_id, label ?? null, harga, nama_di_menu ?? null, sku);
  } else {
    db.prepare(`
      INSERT INTO menu_varian (menu_id, sku, label, harga, nama_di_menu) VALUES (?, ?, ?, ?, ?)
    `).run(menu_id, sku, label ?? null, harga, nama_di_menu ?? null);
  }
}

function upsertPilihan({ menu_id, nama, opsi, wajib, default_opsi, biaya_tambahan }) {
  db.prepare('DELETE FROM menu_pilihan WHERE menu_id = ? AND nama = ?').run(menu_id, nama);
  db.prepare(`
    INSERT INTO menu_pilihan (menu_id, nama, opsi, wajib, default_opsi, biaya_tambahan)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(menu_id, nama, JSON.stringify(opsi ?? []), wajib ? 1 : 0, default_opsi ?? null, biaya_tambahan ?? 0);
}

function getAllMenu() {
  const rows = db.prepare(`
    SELECT m.*, k.nama as kategori_nama FROM menu_item m
    LEFT JOIN kategori k ON k.id = m.kategori_id
    WHERE m.diarsipkan = 0
    ORDER BY k.urutan, m.nama
  `).all();
  return rows.map((r) => lampirkanVarianDanPilihan(parseMenuRow(r)));
}

function getMenuTersedia() {
  const rows = db.prepare(`
    SELECT m.*, k.nama as kategori_nama FROM menu_item m
    LEFT JOIN kategori k ON k.id = m.kategori_id
    WHERE m.tersedia = 1 AND m.diarsipkan = 0
    ORDER BY k.urutan, m.nama
  `).all();
  return rows.map((r) => lampirkanVarianDanPilihan(parseMenuRow(r)));
}

function getMenuById(id) {
  const row = db.prepare(`
    SELECT m.*, k.nama as kategori_nama FROM menu_item m
    LEFT JOIN kategori k ON k.id = m.kategori_id
    WHERE m.id = ?
  `).get(id);
  return row ? lampirkanVarianDanPilihan(parseMenuRow(row)) : null;
}

// Status stok yang tersimpan (null kalau menu belum ada), tanpa memperhitungkan arsip
function getStokTersimpan(id) {
  const row = db.prepare('SELECT tersedia FROM menu_item WHERE id = ?').get(id);
  return row ? !!row.tersedia : null;
}

// Menu yang dihapus dari menu.json tidak dihapus dari DB (pesanan lama merujuknya), hanya disembunyikan
function arsipkanMenu(id) {
  db.prepare('UPDATE menu_item SET diarsipkan = 1 WHERE id = ?').run(id);
}

// Buang porsi dan pilihan yang sudah tidak ada di menu.json
function pangkasVarianPilihan(menuId, daftarSku, daftarNamaPilihan) {
  if (daftarSku.length > 0) {
    db.prepare(`DELETE FROM menu_varian WHERE menu_id = ? AND sku NOT IN (${daftarSku.map(() => '?').join(',')})`).run(menuId, ...daftarSku);
  }
  const saring = daftarNamaPilihan.length > 0 ? `AND nama NOT IN (${daftarNamaPilihan.map(() => '?').join(',')})` : '';
  db.prepare(`DELETE FROM menu_pilihan WHERE menu_id = ? ${saring}`).run(menuId, ...daftarNamaPilihan);
}

function getVarianBySku(sku) {
  return db.prepare('SELECT * FROM menu_varian WHERE sku = ?').get(sku);
}

function setMenuTersedia(id, tersedia) {
  db.prepare('UPDATE menu_item SET tersedia = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
    .run(tersedia ? 1 : 0, id);
}

// ========== PESANAN ==========

// Nomor pesanan harian: urut per tanggal (zona bot), mulai dari 1 tiap hari. Beda dari id (kunci internal).
function buatPesananBaru(customerJid, nomorMeja, jamDatang = null) {
  const tanggal = tanggalBot();
  const buat = db.transaction(() => {
    const n = db.prepare('SELECT COALESCE(MAX(no_harian), 0) + 1 AS n FROM pesanan WHERE tanggal = ?').get(tanggal).n;
    return db.prepare(`
      INSERT INTO pesanan (customer_jid, nomor_meja, status, tanggal, no_harian, jam_datang)
      VALUES (?, ?, 'DRAFT_MENUNGGU_KONFIRMASI', ?, ?, ?)
    `).run(customerJid, nomorMeja ?? null, tanggal, n, jamDatang ?? null).lastInsertRowid;
  });
  return buat();
}

function tambahItemPesanan(pesananId, item) {
  const hasil = db.prepare(`
    INSERT INTO pesanan_item
      (pesanan_id, menu_id, varian_sku, nama_snapshot, qty, harga_satuan_snapshot, pilihan_terpilih, catatan, tipe)
    VALUES
      (@pesanan_id, @menu_id, @varian_sku, @nama_snapshot, @qty, @harga_satuan_snapshot, @pilihan_terpilih, @catatan, @tipe)
  `).run({
    pesanan_id: pesananId,
    varian_sku: item.varian_sku ?? null,
    pilihan_terpilih: item.pilihan_terpilih ?? null,
    tipe: item.tipe ?? 'DINE_IN',
    ...item,
  });
  return hasil.lastInsertRowid;
}

// Cari pesanan hari ini dari nomor yang ditampilkan ("#007" -> 7)
function getPesananByNomorHarian(nomor, tanggal = tanggalBot()) {
  const n = parseInt(String(nomor).replace(/\D/g, ''), 10);
  if (!Number.isFinite(n)) return null;
  return db.prepare('SELECT * FROM pesanan WHERE tanggal = ? AND no_harian = ?').get(tanggal, n) || null;
}

// Tambah catatan ke pesanan (satu catatan per baris, tidak menimpa yang lama).
// Catatan yang sama persis (abaikan huruf besar/kecil dan tanda baca) tidak ditambahkan dua kali.
function tambahCatatanPesanan(id, teks) {
  const norm = (t) => String(t).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const lama = (db.prepare('SELECT catatan_kasir FROM pesanan WHERE id = ?').get(id)?.catatan_kasir || '').split('\n');
  if (lama.some((c) => norm(c) === norm(teks))) return false;
  db.prepare(`
    UPDATE pesanan SET catatan_kasir = CASE
      WHEN catatan_kasir IS NULL OR catatan_kasir = '' THEN ?
      ELSE catatan_kasir || char(10) || ?
    END WHERE id = ?
  `).run(teks, teks, id);
  return true;
}

function setNomorMejaPesanan(id, nomorMeja) {
  db.prepare('UPDATE pesanan SET nomor_meja = ? WHERE id = ?').run(nomorMeja, id);
}

function setJadwalPesanan(id, { jamDatang, jadwalStatus }) {
  if (jamDatang !== undefined) db.prepare('UPDATE pesanan SET jam_datang = ? WHERE id = ?').run(jamDatang, id);
  if (jadwalStatus !== undefined) db.prepare('UPDATE pesanan SET jadwal_status = ? WHERE id = ?').run(jadwalStatus, id);
}

// ---------- PESANAN SEBELUM RESTO BUKA ----------
function tahanSampaiBuka(pesananId) {
  db.prepare('UPDATE pesanan SET tahan_buka = ?, buka_ditanya = 0 WHERE id = ?').run(tanggalBot(), pesananId);
}

// Draft yang ditahan untuk hari ini, berisi minimal 1 item, dan customer-nya belum dikabari
function getPesananMenungguBuka() {
  return db.prepare(`
    SELECT p.* FROM pesanan p
    WHERE p.status = 'DRAFT_MENUNGGU_KONFIRMASI' AND p.tahan_buka = ? AND p.buka_ditanya = 0
      AND EXISTS (SELECT 1 FROM pesanan_item i WHERE i.pesanan_id = p.id AND i.status_item = 'AKTIF')
    ORDER BY p.id
  `).all(tanggalBot());
}

function setBukaDitanya(pesananId, nilai) {
  db.prepare('UPDATE pesanan SET buka_ditanya = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(nilai ? 1 : 0, pesananId);
}

function sudahInfoBelumBuka(jid) {
  return getOrCreateCustomer(jid).info_belum_buka === tanggalBot();
}

function tandaiInfoBelumBuka(jid) {
  getOrCreateCustomer(jid);
  db.prepare('UPDATE customers SET info_belum_buka = ? WHERE jid = ?').run(tanggalBot(), jid);
}

// Pre-order yang sudah diteruskan (belum dibayar = OPEN_BILL, atau sudah lunas = SELESAI) dan masih punya jadwal berjalan, milik 1 customer (hari ini)
function getPreOrderAktifByCustomer(customerJid) {
  return db.prepare(`
    SELECT * FROM pesanan
    WHERE customer_jid = ? AND status IN ('SELESAI', 'OPEN_BILL') AND tanggal = ?
      AND jadwal_status IN ('MENUNGGU', 'DITANYA', 'DIKONFIRMASI')
    ORDER BY no_harian
  `).all(customerJid, tanggalBot());
}

// Pre-order (diteruskan, belum dimasak) yang sudah masuk jendela "30 menit sebelum datang" tapi belum ditanya,
// dan customer-nya belum sampai di resto.
function getPreOrderPerluDitanya(menitSebelum = 30) {
  const sekarang = menitSekarangBot();
  return db.prepare(`
    SELECT p.*, c.nama, c.sapaan, c.status_kedatangan FROM pesanan p
    JOIN customers c ON c.jid = p.customer_jid
    WHERE p.status IN ('SELESAI', 'OPEN_BILL') AND p.jadwal_status = 'MENUNGGU' AND p.tanggal = ?
      AND c.status_kedatangan != 'DI_RESTO'
  `).all(tanggalBot()).filter((p) => {
    const jam = parseJam(p.jam_datang);
    return jam !== null && jam - sekarang <= menitSebelum;
  });
}

// Pilihan item yang PERLU ditampilkan ke customer/staf: nilai default yang tidak wajib (misal Sambal "Dengan sambal")
// dibuang karena itu kondisi normal dan bikin teks berisik di setiap item. Pilihan wajib (Suhu) dan nilai
// yang beda dari default (misal "Tanpa sambal") tetap tampil.
function pilihanTampil(item) {
  if (!item?.pilihan_terpilih) return {};
  let dipilih;
  try { dipilih = JSON.parse(item.pilihan_terpilih); } catch { return {}; }
  const menu = item.menu_id ? getMenuById(item.menu_id) : null;
  const hasil = {};
  for (const [nama, nilai] of Object.entries(dipilih)) {
    const def = menu?.pilihan.find((p) => p.nama === nama);
    if (def && !def.wajib && def.default_opsi === nilai) continue;
    hasil[nama] = nilai;
  }
  return hasil;
}

function setTipeItemPesanan(itemId, tipe) {
  db.prepare('UPDATE pesanan_item SET tipe = ? WHERE id = ?').run(tipe, itemId);
}

function setTipeSemuaItemAktif(pesananId, tipe) {
  db.prepare(`UPDATE pesanan_item SET tipe = ? WHERE pesanan_id = ? AND status_item = 'AKTIF'`).run(tipe, pesananId);
}

function setQtyItemPesanan(itemId, qty) {
  db.prepare('UPDATE pesanan_item SET qty = ? WHERE id = ?').run(qty, itemId);
}

function getPesananById(id) {
  return db.prepare('SELECT * FROM pesanan WHERE id = ?').get(id);
}

function getItemsByPesananId(pesananId) {
  return db.prepare('SELECT * FROM pesanan_item WHERE pesanan_id = ?').all(pesananId);
}
function getDraftAtauMenungguBayarByCustomer(customerJid) {
  return db.prepare(`
    SELECT * FROM pesanan
    WHERE customer_jid = ? AND status IN ('DRAFT_MENUNGGU_KONFIRMASI', 'MENUNGGU_BAYAR')
    ORDER BY created_at DESC, id DESC LIMIT 1
  `).get(customerJid);
}

function hapusItemPesanan(pesananId) {
  db.prepare('DELETE FROM pesanan_item WHERE pesanan_id = ?').run(pesananId);
}

function setStatusPesanan(id, status) {
  db.prepare(`UPDATE pesanan SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(status, id);
  // Pesanan kembali jadi draft / dibatalkan: permintaan QR yang masih menggantung tidak berlaku lagi
  if (status === 'DRAFT_MENUNGGU_KONFIRMASI' || status === 'DIBATALKAN') {
    db.prepare(`UPDATE pesanan SET bukti_at = NULL, bukti_pengingat = 0, bukti_pengingat_at = NULL, menunggu_bayar_at = NULL WHERE id = ?`).run(id);
    return batalkanPermintaanQrPesanan(id);
  }
  return [];
}

function setMenungguBayar(id, nominalTransfer) {
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE pesanan
    SET status = 'MENUNGGU_BAYAR', metode_bayar = 'BAYAR_DEPAN',
        kode_unik = NULL, nominal_transfer = ?, menunggu_bayar_at = ?,
        bukti_at = NULL, bukti_pengingat = 0, bukti_pengingat_at = NULL,
        updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(nominalTransfer, now, id);
}

function catatBuktiBayar(pesananIds) {
  const ids = Array.isArray(pesananIds) ? pesananIds : [pesananIds];
  const now = new Date().toISOString();
  const upd = db.prepare(`UPDATE pesanan SET bukti_at = ?, bukti_pengingat = 0, bukti_pengingat_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?`);
  for (const id of ids) upd.run(now, id);
}

function getPesananMenungguVerifikasiBukti() {
  return db.prepare(`
    SELECT p.*, c.nama, c.sapaan, c.nomor_meja AS nomor_meja_customer FROM pesanan p
    JOIN customers c ON c.jid = p.customer_jid
    WHERE p.status IN ('MENUNGGU_BAYAR', 'OPEN_BILL') AND p.bukti_at IS NOT NULL AND COALESCE(p.bukti_pengingat, 0) < 3
    ORDER BY p.bukti_at ASC
  `).all();
}

function catatPengingatBukti(pesananId) {
  db.prepare('UPDATE pesanan SET bukti_pengingat = COALESCE(bukti_pengingat, 0) + 1, bukti_pengingat_at = ? WHERE id = ?')
    .run(new Date().toISOString(), pesananId);
}

// Permintaan QR sudah selesai (pembayaran masuk)
function setPermintaanQrLunas(id) {
  db.prepare(`UPDATE permintaan_qr SET status = 'LUNAS', updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(id);
}

// subtotal = jumlah harga menu (belum PPN). ppn dan grand_total dihitung di sini supaya selalu konsisten.
function setHargaFixPesanan(id, subtotal) {
  const t = subtotal === null || subtotal === undefined ? { ppn: null, grandTotal: null } : config.hitungTagihan(subtotal);
  db.prepare(`UPDATE pesanan SET subtotal = ?, ppn = ?, grand_total = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
    .run(subtotal ?? null, t.ppn, t.grandTotal, id);
}

function setMetodeBayarPesanan(id, metode) {
  db.prepare(`UPDATE pesanan SET metode_bayar = ? WHERE id = ?`).run(metode, id);
}

// [#4] Lunas = status SELESAI + kunci nominal yang diterima (grand total termasuk PPN; omzet tidak ikut berubah saat dihitung ulang).
// Hanya dari status yang memang menunggu pembayaran, supaya pelunasan dobel (dua kasir sekaligus) tidak menimpa paid_at.
// true = berubah jadi lunas; false = sudah lunas/dibatalkan sebelumnya.
function setPesananLunas(id) {
  return db.prepare(`
    UPDATE pesanan
    SET status = 'SELESAI', total_dibayar = COALESCE(grand_total, subtotal, 0),
        paid_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status IN ('MENUNGGU_BAYAR', 'OPEN_BILL', 'TERTUNGGAK')
  `).run(id).changes > 0;
}

// ---------- [QR dinamis] PERMINTAAN QR KE KASIR ----------
function buatPermintaanQr({ jenis, refIds, customerJid, label, nominal }) {
  const id = db.prepare(`
    INSERT INTO permintaan_qr (jenis, ref_ids, customer_jid, label, nominal) VALUES (?, ?, ?, ?, ?)
  `).run(jenis, JSON.stringify(refIds), customerJid, label ?? null, nominal).lastInsertRowid;
  return getPermintaanQr(id);
}

function parsePermintaan(row) {
  if (!row) return null;
  let refIds = [];
  try { refIds = JSON.parse(row.ref_ids); } catch { refIds = []; }
  return { ...row, ref_ids: refIds };
}

function getPermintaanQr(id) {
  return parsePermintaan(db.prepare('SELECT * FROM permintaan_qr WHERE id = ?').get(id));
}

function getPermintaanQrMenunggu() {
  return db.prepare(`SELECT * FROM permintaan_qr WHERE status = 'MENUNGGU' ORDER BY id`).all().map(parsePermintaan);
}

// Permintaan terakhir (apa pun statusnya, kecuali BATAL) untuk satu pesanan
function getPermintaanQrByPesanan(pesananId, statuses = ['MENUNGGU', 'TERKIRIM']) {
  const rows = db.prepare(`SELECT * FROM permintaan_qr WHERE jenis IN ('PESANAN', 'BILL') ORDER BY id DESC`).all().map(parsePermintaan);
  return rows.find((r) => statuses.includes(r.status) && r.ref_ids.includes(pesananId)) || null;
}

function getPermintaanQrByRef(jenis, refId, statuses = ['MENUNGGU', 'TERKIRIM']) {
  const rows = db.prepare('SELECT * FROM permintaan_qr WHERE jenis = ? ORDER BY id DESC').all(jenis).map(parsePermintaan);
  return rows.find((r) => statuses.includes(r.status) && r.ref_ids.includes(refId)) || null;
}

function setPermintaanQrTerkirim(id, qrPath) {
  db.prepare(`UPDATE permintaan_qr SET status = 'TERKIRIM', qr_path = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(qrPath, id);
}

function setPermintaanQrBatal(id) {
  db.prepare(`UPDATE permintaan_qr SET status = 'BATAL', updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(id);
}

function catatPengingatQr(id) {
  db.prepare(`UPDATE permintaan_qr SET pengingat = pengingat + 1, pengingat_at = ? WHERE id = ?`).run(new Date().toISOString(), id);
}

// Dipanggil otomatis saat pesanan kembali draft / dibatalkan. Mengembalikan permintaan yang dibatalkan (untuk info ke kasir).
function batalkanPermintaanQrPesanan(pesananId) {
  const dibatalkan = [];
  const rows = db.prepare(`SELECT * FROM permintaan_qr WHERE status IN ('MENUNGGU', 'TERKIRIM') AND jenis IN ('PESANAN', 'BILL')`).all().map(parsePermintaan);
  for (const r of rows) {
    if (!r.ref_ids.includes(pesananId)) continue;
    setPermintaanQrBatal(r.id);
    dibatalkan.push(r);
  }
  return dibatalkan;
}

function simpanTiketKasir(msgId, operatorJid, permintaanId) {
  if (!msgId) return;
  db.prepare(`INSERT OR REPLACE INTO tiket_kasir (msg_id, operator_jid, permintaan_id) VALUES (?, ?, ?)`).run(msgId, operatorJid, permintaanId);
}

function getPermintaanDariTiket(msgId) {
  const row = db.prepare('SELECT permintaan_id FROM tiket_kasir WHERE msg_id = ?').get(msgId);
  return row ? getPermintaanQr(row.permintaan_id) : null;
}

// ---------- [OPEN BILL] ----------
function getPesananOpenBillByCustomer(customerJid) {
  return db.prepare(`
    SELECT * FROM pesanan WHERE customer_jid = ? AND status = 'OPEN_BILL' ORDER BY no_harian
  `).all(customerJid);
}

// Pesanan yang belum lunas tapi sudah (atau akan) ditagih: menunggu bayar atau open bill
function getPesananBelumLunas() {
  return db.prepare(`
    SELECT p.*, c.nama, c.nomor_meja AS nomor_meja_customer FROM pesanan p
    JOIN customers c ON c.jid = p.customer_jid
    WHERE p.status IN ('MENUNGGU_BAYAR', 'OPEN_BILL')
    ORDER BY p.created_at ASC
  `).all();
}

function setCaraBayar(jid, cara) {
  getOrCreateCustomer(jid);
  db.prepare('UPDATE customers SET cara_bayar = ? WHERE jid = ?').run(cara, jid);
}

function setLayananDitanya(jid, nilai = 1) {
  getOrCreateCustomer(jid);
  db.prepare('UPDATE customers SET layanan_ditanya = ? WHERE jid = ?').run(nilai ? 1 : 0, jid);
}

// ---------- [KUNJUNGAN] timer meja & rating ----------
function getKunjunganAktif(customerJid) {
  return db.prepare(`SELECT * FROM kunjungan WHERE customer_jid = ? AND status = 'AKTIF' ORDER BY id DESC LIMIT 1`).get(customerJid) || null;
}

function mulaiKunjungan(customerJid, nomorMeja) {
  const ada = getKunjunganAktif(customerJid);
  if (ada) {
    if (nomorMeja && ada.nomor_meja !== nomorMeja) db.prepare('UPDATE kunjungan SET nomor_meja = ? WHERE id = ?').run(nomorMeja, ada.id);
    return ada;
  }
  const id = db.prepare('INSERT INTO kunjungan (customer_jid, nomor_meja, mulai_at) VALUES (?, ?, ?)')
    .run(customerJid, nomorMeja ?? null, new Date().toISOString()).lastInsertRowid;
  return db.prepare('SELECT * FROM kunjungan WHERE id = ?').get(id);
}

function updateKunjungan(id, kolom) {
  const kunci = Object.keys(kolom);
  if (kunci.length === 0) return;
  db.prepare(`UPDATE kunjungan SET ${kunci.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...kunci.map((k) => kolom[k]), id);
}

// Kunjungan aktif yang sudah lewat batas (default 3 jam) dan perlu ditanyakan ke kasir
function getKunjunganPerluDitanya(batasJam, ulangMenit = 30) {
  const sekarang = Date.now();
  return db.prepare(`SELECT * FROM kunjungan WHERE status = 'AKTIF'`).all().filter((k) => {
    if (sekarang - new Date(k.mulai_at).getTime() < batasJam * 3600 * 1000) return false;
    if (!k.ditanya_kasir_at) return true;
    return k.jumlah_ditanya < 6 && sekarang - new Date(k.ditanya_kasir_at).getTime() >= ulangMenit * 60 * 1000;
  });
}

function getKunjunganRating(customerJid) {
  return db.prepare(`
    SELECT * FROM kunjungan WHERE customer_jid = ? AND status IN ('MENUNGGU_RATING', 'MENUNGGU_ALASAN') ORDER BY id DESC LIMIT 1
  `).get(customerJid) || null;
}

// Kunjungan aktif di satu meja (untuk jawaban kasir "meja 5 kosong")
function getKunjunganAktifByMeja(nomorMeja) {
  return db.prepare(`SELECT * FROM kunjungan WHERE status = 'AKTIF' AND nomor_meja = ?`).all(normalisasiMeja(nomorMeja));
}

function getKunjunganMenungguKosong() {
  return db.prepare(`SELECT * FROM kunjungan WHERE status = 'AKTIF' AND ditanya_kasir_at IS NOT NULL ORDER BY mulai_at`).all();
}

// ---------- [BOOKING] ----------
function buatBooking(b) {
  return db.prepare(`
    INSERT INTO booking (customer_jid, jenis, tanggal, jam, jumlah_orang, nama, rokok, catatan)
    VALUES (@customer_jid, @jenis, @tanggal, @jam, @jumlah_orang, @nama, @rokok, @catatan)
  `).run({ jumlah_orang: null, nama: null, rokok: null, catatan: null, ...b }).lastInsertRowid;
}
function getBooking(id) { return db.prepare('SELECT * FROM booking WHERE id = ?').get(id) || null; }
function setStatusBooking(id, status, deposit) {
  db.prepare('UPDATE booking SET status = ?, deposit = COALESCE(?, deposit) WHERE id = ?').run(status, deposit ?? null, id);
}
function getBookingAktifByCustomer(customerJid) {
  return db.prepare(`SELECT * FROM booking WHERE customer_jid = ? AND status IN ('MENUNGGU_KONFIRMASI', 'MENUNGGU_DEPOSIT', 'DIKONFIRMASI') ORDER BY id DESC`).all(customerJid);
}
function getBookingMenungguDeposit() {
  return db.prepare(`SELECT b.*, c.nama AS nama_customer FROM booking b JOIN customers c ON c.jid = b.customer_jid WHERE b.status = 'MENUNGGU_DEPOSIT' ORDER BY b.id`).all();
}

// ---------- [#7b] TAGIHAN TAMBAHAN ----------
function buatTagihanTambahan({ pesanan_id, pesanan_item_id, nominal, alasan }) {
  // Kalau sudah ada tagihan yang belum dikirimi QR untuk pesanan ini, gabungkan nominalnya
  const existing = db.prepare(`
    SELECT id FROM tagihan_tambahan WHERE pesanan_id = ? AND status = 'MENUNGGU_KONFIRMASI'
  `).get(pesanan_id);
  if (existing) {
    db.prepare(`UPDATE tagihan_tambahan SET nominal = nominal + ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
      .run(nominal, existing.id);
    return existing.id;
  }
  return db.prepare(`
    INSERT INTO tagihan_tambahan (pesanan_id, pesanan_item_id, nominal, alasan) VALUES (?, ?, ?, ?)
  `).run(pesanan_id, pesanan_item_id ?? null, nominal, alasan ?? null).lastInsertRowid;
}

function getTagihanById(id) {
  return db.prepare('SELECT * FROM tagihan_tambahan WHERE id = ?').get(id);
}

function getTagihanBelumLunasByCustomer(customerJid) {
  return db.prepare(`
    SELECT t.* FROM tagihan_tambahan t
    JOIN pesanan p ON p.id = t.pesanan_id
    WHERE p.customer_jid = ? AND t.status IN ('MENUNGGU_KONFIRMASI', 'MENUNGGU_BAYAR')
    ORDER BY t.created_at DESC LIMIT 1
  `).get(customerJid);
}

function getTagihanMenungguBayar() {
  return db.prepare(`
    SELECT t.*, p.customer_jid, COALESCE(p.nomor_meja, c.nomor_meja) AS meja, c.nama
    FROM tagihan_tambahan t
    JOIN pesanan p ON p.id = t.pesanan_id
    JOIN customers c ON c.jid = p.customer_jid
    WHERE t.status = 'MENUNGGU_BAYAR'
    ORDER BY t.created_at ASC
  `).all();
}

// Nominal bayar = nominal tagihan persis (tanpa kode unik)
function setTagihanMenungguBayar(id, nominalTransfer) {
  db.prepare(`
    UPDATE tagihan_tambahan
    SET kode_unik = NULL, nominal_transfer = ?, status = 'MENUNGGU_BAYAR', updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(nominalTransfer, id);
}

function setTagihanLunas(id) {
  const t = getTagihanById(id);
  db.prepare(`UPDATE tagihan_tambahan SET status = 'LUNAS', updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(id);
  db.prepare(`UPDATE pesanan SET total_dibayar = COALESCE(total_dibayar, 0) + ? WHERE id = ?`).run(t.nominal, t.pesanan_id);
}

// Nominal bayar = subtotal persis (tanpa kode unik)
function setNominalTransfer(id, nominalTransfer) {
  db.prepare(`UPDATE pesanan SET kode_unik = NULL, nominal_transfer = ? WHERE id = ?`).run(nominalTransfer, id);
}

function getPesananAktifByCustomer(customerJid) {
  return db.prepare(`
    SELECT * FROM pesanan WHERE customer_jid = ? AND status NOT IN ('SELESAI', 'DIBATALKAN', 'TERTUNGGAK')
    ORDER BY created_at DESC
  `).all(customerJid);
}

function getPesananMenungguBayar() {
  return db.prepare(`
    SELECT p.*, c.nama, c.nomor_meja as nomor_meja_customer FROM pesanan p
    JOIN customers c ON c.jid = p.customer_jid
    WHERE p.status = 'MENUNGGU_BAYAR'
    ORDER BY p.created_at ASC
  `).all();
}

// Pesanan yang sudah diteruskan ke dapur hari ini (zona bot), lunas (SELESAI) maupun belum dibayar (OPEN_BILL): dipakai kasir untuk lapor menu habis
function getPesananLunasHariIni() {
  return db.prepare(`
    SELECT p.*, c.nama, c.nomor_meja AS nomor_meja_customer FROM pesanan p
    JOIN customers c ON c.jid = p.customer_jid
    WHERE p.status IN ('SELESAI', 'OPEN_BILL') AND p.tanggal = ?
    ORDER BY p.no_harian
  `).all(tanggalBot());
}

function getPesananAktifSemua() {
  return db.prepare(`
    SELECT p.*, c.nama FROM pesanan p
    JOIN customers c ON c.jid = p.customer_jid
    WHERE p.status NOT IN ('SELESAI', 'DIBATALKAN')
    ORDER BY p.created_at ASC
  `).all();
}

// Baris yang merujuk pesanan (foreign key) ikut dihapus, dalam satu transaksi supaya tidak terhapus setengah jalan
const TABEL_ANAK_PESANAN = ['refund', 'tagihan_tambahan', 'pesanan_item'];

function hapusPesanan(pesananId) {
  return db.transaction(() => {
    for (const t of TABEL_ANAK_PESANAN) db.prepare(`DELETE FROM ${t} WHERE pesanan_id = ?`).run(pesananId);
    return db.prepare('DELETE FROM pesanan WHERE id = ?').run(pesananId).changes > 0;
  })();
}

function hapusSemuaPesanan() {
  return db.transaction(() => {
    for (const t of TABEL_ANAK_PESANAN) db.prepare(`DELETE FROM ${t}`).run();
    return db.prepare('DELETE FROM pesanan').run().changes;
  })();
}

function setStatusItemPesanan(itemId, statusItem, extra = {}) {
  const fields = ['status_item = ?'];
  const params = [statusItem];

  if (extra.item_pengganti_id !== undefined) {
    fields.push('item_pengganti_id = ?');
    params.push(extra.item_pengganti_id);
  }
  if (extra.habis_dilaporkan_at !== undefined) {
    fields.push('habis_dilaporkan_at = ?');
    params.push(extra.habis_dilaporkan_at);
  }

  params.push(itemId);
  db.prepare(`UPDATE pesanan_item SET ${fields.join(', ')} WHERE id = ?`).run(...params);
}

function getItemPesananById(itemId) {
  return db.prepare('SELECT * FROM pesanan_item WHERE id = ?').get(itemId);
}

function getItemMenungguKeputusanHabis() {
  return db.prepare(`
    SELECT pi.*, p.customer_jid, p.nomor_meja, p.status as status_pesanan
    FROM pesanan_item pi
    JOIN pesanan p ON p.id = pi.pesanan_id
    WHERE pi.status_item = 'MENUNGGU_KEPUTUSAN_HABIS'
    ORDER BY pi.habis_dilaporkan_at ASC
  `).all();
}

function getItemMenungguKeputusanHabisByCustomer(customerJid) {
  return db.prepare(`
    SELECT pi.* FROM pesanan_item pi
    JOIN pesanan p ON p.id = pi.pesanan_id
    WHERE p.customer_jid = ? AND pi.status_item = 'MENUNGGU_KEPUTUSAN_HABIS'
    ORDER BY pi.habis_dilaporkan_at ASC
  `).all(customerJid);
}

function catatRefund({ pesanan_id, pesanan_item_id, nominal, alasan, metode }) {
  const result = db.prepare(`
    INSERT INTO refund (pesanan_id, pesanan_item_id, nominal, alasan, metode)
    VALUES (?, ?, ?, ?, ?)
  `).run(pesanan_id, pesanan_item_id ?? null, nominal, alasan ?? null, metode ?? 'belum_ditentukan');
  return result.lastInsertRowid;
}

function getRefundByPesanan(pesananId) {
  return db.prepare('SELECT * FROM refund WHERE pesanan_id = ?').all(pesananId);
}

function tandaiRefundDiproses(refundId) {
  db.prepare('UPDATE refund SET sudah_diproses = 1 WHERE id = ?').run(refundId);
}

// Update ulang subtotal pesanan berdasar item yang masih AKTIF (dipanggil setelah ada item dibatalkan/diganti)
function hitungUlangSubtotalAktif(pesananId) {
  const row = db.prepare(`
    SELECT COALESCE(SUM(harga_satuan_snapshot * qty), 0) as total
    FROM pesanan_item WHERE pesanan_id = ? AND status_item = 'AKTIF'
  `).get(pesananId);
  const t = config.hitungTagihan(row.total);
  db.prepare('UPDATE pesanan SET subtotal = ?, ppn = ?, grand_total = ? WHERE id = ?').run(row.total, t.ppn, t.grandTotal, pesananId);
  return row.total;
}

function getStatistikHarian() {
  const hariIni = `date('now', 'localtime')`;

  const jumlahPerStatus = db.prepare(`
    SELECT status, COUNT(*) as jumlah FROM pesanan
    WHERE date(created_at, 'localtime') = ${hariIni}
    GROUP BY status
  `).all();

  const omzetKotor = db.prepare(`
    SELECT COALESCE(SUM(total_dibayar), 0) as total FROM pesanan
    WHERE paid_at IS NOT NULL AND date(paid_at, 'localtime') = ${hariIni}
  `).get().total;

  const totalRefund = db.prepare(`
    SELECT COALESCE(SUM(nominal), 0) as total FROM refund
    WHERE date(created_at, 'localtime') = ${hariIni}
  `).get().total;

  const menuTerlaris = db.prepare(`
    SELECT pi.nama_snapshot, COUNT(*) as jumlah_order, SUM(pi.qty) as total_qty
    FROM pesanan_item pi
    JOIN pesanan p ON p.id = pi.pesanan_id
    WHERE pi.status_item = 'AKTIF'
      AND p.status IN ('MENUNGGU_BAYAR', 'OPEN_BILL', 'SELESAI')
      AND date(p.created_at, 'localtime') = ${hariIni}
    GROUP BY pi.nama_snapshot
    ORDER BY jumlah_order DESC LIMIT 5
  `).all();

  return {
    jumlah_per_status: jumlahPerStatus,
    omzet_kotor: omzetKotor,
    total_refund: totalRefund,
    omzet_bersih: omzetKotor - totalRefund,
    menu_terlaris: menuTerlaris,
  };
}

// ---------- REKAP HARIAN UNTUK KASIR / MANAJEMEN ----------
function geserTanggal(tanggalYmd, selisihHari) {
  const d = new Date(`${tanggalYmd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + selisihHari);
  return d.toISOString().slice(0, 10);
}

function nilaiTagihanPesanan(p, itemsAktif) {
  if (p.status === 'SELESAI' && Number(p.total_dibayar) > 0) return Number(p.total_dibayar);
  if (Number(p.grand_total) > 0) return Number(p.grand_total);
  const sub = itemsAktif.reduce((s, i) => s + (Number(i.harga_satuan_snapshot) || 0) * (Number(i.qty) || 0), 0);
  return config.hitungTagihan(sub).grandTotal;
}

function faseKelompok(kelompok) {
  if (!kelompok) return null;
  return kelompok === 'kopi' || kelompok === 'non_kopi' ? 'minuman' : kelompok;
}

function jamLokalBot(date) {
  const jam = Number(date.toLocaleTimeString('en-GB', { timeZone: ZONA_BOT, hour12: false, hour: '2-digit' }));
  return Number.isFinite(jam) ? jam % 24 : 0;
}

// Pesanan yang sudah diproses dapur (masuk omzet). Tunggakan dari QRIS bayar depan belum pernah diteruskan ke dapur.
const sudahDiproses = (p) => ['SELESAI', 'OPEN_BILL'].includes(p.status)
  || (p.status === 'TERTUNGGAK' && p.tunggakan_asal !== 'MENUNGGU_BAYAR');

// Ringkasan cepat untuk satu hari operasional (dipakai juga untuk pembanding kemarin)
function ringkasanOmzetHari(tanggal) {
  const mulai = geserTanggal(tanggal, -1);
  const akhir = geserTanggal(tanggal, 2);
  const kandidat = db.prepare(`
    SELECT * FROM pesanan
    WHERE created_at >= ? AND created_at < ?
      AND status IN ('SELESAI', 'OPEN_BILL', 'TERTUNGGAK')
  `).all(mulai, akhir).filter((p) => hariOperasional(waktuDb(p.created_at)) === tanggal && sudahDiproses(p));

  const getItems = db.prepare("SELECT harga_satuan_snapshot, qty FROM pesanan_item WHERE pesanan_id = ? AND status_item = 'AKTIF'");
  let omzet = 0;
  for (const p of kandidat) omzet += nilaiTagihanPesanan(p, getItems.all(p.id));

  const refunds = db.prepare('SELECT nominal, created_at FROM refund WHERE created_at >= ? AND created_at < ?').all(mulai, akhir)
    .filter((r) => hariOperasional(waktuDb(r.created_at)) === tanggal);
  const totalRefund = refunds.reduce((s, r) => s + (Number(r.nominal) || 0), 0);

  return { jumlah: kandidat.length, omzetBersih: Math.max(0, omzet - totalRefund) };
}

function getRekapHarian(tanggal = hariOperasional()) {
  const mulai = geserTanggal(tanggal, -1);
  const akhir = geserTanggal(tanggal, 2);
  const marginSet = new Set(config.menuMargin());

  const semuaPesanan = db.prepare(`
    SELECT * FROM pesanan WHERE created_at >= ? AND created_at < ?
  `).all(mulai, akhir).filter((p) => hariOperasional(waktuDb(p.created_at)) === tanggal);

  const diproses = semuaPesanan.filter(sudahDiproses);
  const belumBayar = semuaPesanan.filter((p) => ['OPEN_BILL', 'MENUNGGU_BAYAR', 'TERTUNGGAK'].includes(p.status));

  const stmtItems = db.prepare(`
    SELECT pi.*, m.kategori_id, m.andalan, k.kelompok
    FROM pesanan_item pi
    LEFT JOIN menu_item m ON m.id = pi.menu_id
    LEFT JOIN kategori k ON k.id = m.kategori_id
    WHERE pi.pesanan_id = ?
  `);

  let omzetLunas = 0;
  let omzetBelumLunas = 0;
  let totalItemQty = 0;
  let dineIn = 0;
  let takeAway = 0;
  let campur = 0;
  let preOrder = 0;
  let sebelumBuka = 0;
  let bayarDepan = 0;
  let bayarBelakang = 0;
  let multiKategori = 0;
  let menuMarginQty = 0;

  const perJam = new Map();
  const perCustomerOrder = new Map();
  const menuCount = new Map();
  const menuMarginMap = new Map();
  const durasiListDetik = [];
  const itemHabisHariIni = new Set();

  for (const p of diproses) {
    const allItems = stmtItems.all(p.id);
    const aktif = allItems.filter((i) => i.status_item === 'AKTIF');
    const nilai = nilaiTagihanPesanan(p, aktif);
    if (p.status === 'SELESAI') omzetLunas += nilai;
    else omzetBelumLunas += nilai;

    // Layanan
    const adaDineIn = aktif.some((i) => (i.tipe || 'DINE_IN') === 'DINE_IN');
    const adaTakeAway = aktif.some((i) => i.tipe === 'TAKE_AWAY');
    if (adaDineIn && adaTakeAway) campur++;
    else if (adaTakeAway) takeAway++;
    else dineIn++;

    if (p.jam_datang) preOrder++;
    if (p.tahan_buka) sebelumBuka++;
    if (p.metode_bayar === 'BAYAR_BELAKANG') bayarBelakang++;
    else bayarDepan++;

    // Jam tersibuk
    const jam = jamLokalBot(waktuDb(p.created_at));
    perJam.set(jam, (perJam.get(jam) || 0) + 1);

    // Repeat order per customer
    perCustomerOrder.set(p.customer_jid, (perCustomerOrder.get(p.customer_jid) || 0) + 1);

    // Durasi pesan (dari draft dibuat -> konfirmasi/kirim tiket atau tunggu bayar), kecualikan tahan_buka
    const akhirProses = [p.menunggu_bayar_at, p.tiket_dikirim_at]
      .filter(Boolean)
      .map((t) => waktuDb(t).getTime())
      .filter((ms) => !Number.isNaN(ms))
      .sort((a, b) => a - b)[0];
    if (!p.tahan_buka && akhirProses) {
      const detik = (akhirProses - waktuDb(p.created_at).getTime()) / 1000;
      if (detik >= 5 && detik <= 3600) durasiListDetik.push(detik);
    }

    // Upsell & top menu
    const faseSet = new Set();
    for (const i of aktif) {
      const qty = Number(i.qty) || 0;
      totalItemQty += qty;
      const fase = faseKelompok(i.kelompok);
      if (fase) faseSet.add(fase);

      menuCount.set(i.nama_snapshot, (menuCount.get(i.nama_snapshot) || 0) + qty);
      if (marginSet.has(i.menu_id) || i.andalan) {
        menuMarginQty += qty;
        menuMarginMap.set(i.nama_snapshot, (menuMarginMap.get(i.nama_snapshot) || 0) + qty);
      }
    }
    if (faseSet.size >= 2) multiKategori++;

    for (const i of allItems) {
      if (i.habis_dilaporkan_at && hariOperasional(waktuDb(i.habis_dilaporkan_at)) === tanggal) {
        itemHabisHariIni.add(i.nama_snapshot);
      }
    }
  }

  // Refund hari ini
  const refunds = db.prepare('SELECT nominal, created_at FROM refund WHERE created_at >= ? AND created_at < ?').all(mulai, akhir)
    .filter((r) => hariOperasional(waktuDb(r.created_at)) === tanggal);
  const totalRefund = refunds.reduce((s, r) => s + (Number(r.nominal) || 0), 0);

  // Jam tersibuk
  let jamTersibuk = null;
  for (const [jam, jumlah] of perJam.entries()) {
    if (!jamTersibuk || jumlah > jamTersibuk.jumlah) jamTersibuk = { jam, jumlah };
  }

  // Tambah order di meja yang sama
  let jumlahTambahOrder = 0;
  for (const c of perCustomerOrder.values()) {
    if (c > 1) jumlahTambahOrder += c - 1;
  }

  // Top 3 menu & top menu margin
  const topMenu = [...menuCount.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([nama, qty]) => ({ nama, qty }));

  const topMargin = [...menuMarginMap.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([nama, qty]) => ({ nama, qty }));

  // Rating & kunjungan hari ini ('RECOMMENDED' | 'TIDAK'; kompatibel data lama 1-5: >= 3 = recommended)
  const kunjunganHariIni = db.prepare(`
    SELECT * FROM kunjungan WHERE mulai_at >= ? AND mulai_at < ?
  `).all(mulai, akhir).filter((k) => hariOperasional(waktuDb(k.mulai_at)) === tanggal);

  const isRecommended = (v) => v === 'RECOMMENDED' || (typeof v === 'number' && v >= 3) || /^[3-5]$/.test(String(v));
  const berRating = kunjunganHariIni.filter((k) => k.rating !== null && k.rating !== undefined && String(k.rating).trim() !== '');
  const jumlahRecommended = berRating.filter((k) => isRecommended(k.rating)).length;
  const jumlahTidakRecommended = berRating.length - jumlahRecommended;
  const persenRecommended = berRating.length > 0
    ? Math.round((jumlahRecommended / berRating.length) * 100)
    : null;
  const masukanRating = berRating
    .filter((k) => k.alasan && String(k.alasan).trim())
    .map((k) => ({ recommended: isRecommended(k.rating), alasan: String(k.alasan).trim() }));

  // Booking masuk hari ini (dibuat hari ini, tidak ditolak/batal)
  const bookingMasuk = db.prepare(`
    SELECT * FROM booking WHERE created_at >= ? AND created_at < ?
      AND status NOT IN ('DITOLAK', 'BATAL')
  `).all(mulai, akhir).filter((b) => hariOperasional(waktuDb(b.created_at)) === tanggal);
  const bookingMeja = bookingMasuk.filter((b) => b.jenis === 'MEJA').length;
  const bookingCablaka = bookingMasuk.filter((b) => b.jenis === 'CABLAKA').length;

  // Pelanggan aktif hari ini (transaksi, kunjungan, booking, atau chat user)
  const operatorJids = new Set(db.prepare('SELECT jid FROM operators').all().map((o) => o.jid));
  const pelangganAktifSet = new Set();
  for (const p of semuaPesanan) pelangganAktifSet.add(p.customer_jid);
  for (const k of kunjunganHariIni) pelangganAktifSet.add(k.customer_jid);
  for (const b of bookingMasuk) pelangganAktifSet.add(b.customer_jid);
  const chatUserHariIni = db.prepare(`
    SELECT DISTINCT jid, created_at FROM chat_history
    WHERE role = 'user' AND created_at >= ? AND created_at < ?
  `).all(mulai, akhir).filter((r) => hariOperasional(waktuDb(r.created_at)) === tanggal);
  for (const r of chatUserHariIni) {
    if (!operatorJids.has(r.jid)) pelangganAktifSet.add(r.jid);
  }

  // Tamu baru vs langganan balik lagi
  let tamuBaru = 0;
  let tamuLama = 0;
  const stmtCust = db.prepare('SELECT created_at FROM customers WHERE jid = ?');
  for (const jid of pelangganAktifSet) {
    const c = stmtCust.get(jid);
    if (!c || hariOperasional(waktuDb(c.created_at)) === tanggal) tamuBaru++;
    else tamuLama++;
  }

  // Eskalasi hari ini
  const eskalasiRows = db.prepare('SELECT DISTINCT customer_jid FROM log_eskalasi WHERE tanggal = ?').all(tanggal);
  const jumlahEskalasi = eskalasiRows.length;
  const totalPelangganAktif = pelangganAktifSet.size;
  const persenOtomatis = totalPelangganAktif > 0
    ? Math.max(0, Math.round(((totalPelangganAktif - Math.min(jumlahEskalasi, totalPelangganAktif)) / totalPelangganAktif) * 100))
    : null;

  // Menu habis saat ini (fallback operasional)
  const menuHabisSaatIni = db.prepare('SELECT nama FROM menu_item WHERE tersedia = 0 AND COALESCE(diarsipkan, 0) = 0').all().map((m) => m.nama);

  // Total nominal pesanan belum lunas (termasuk MENUNGGU_BAYAR)
  let nominalBelumBayar = 0;
  for (const p of belumBayar) {
    const aktif = stmtItems.all(p.id).filter((i) => i.status_item === 'AKTIF');
    nominalBelumBayar += nilaiTagihanPesanan(p, aktif);
  }

  const totalTransaksi = diproses.length;
  const omzetKotor = omzetLunas + omzetBelumLunas;
  const omzetBersih = Math.max(0, omzetKotor - totalRefund);
  const kemarin = ringkasanOmzetHari(geserTanggal(tanggal, -1));

  return {
    tanggal,
    total_transaksi: totalTransaksi,
    dine_in: dineIn,
    take_away: takeAway,
    campur,
    pre_order: preOrder,
    sebelum_buka: sebelumBuka,
    bayar_depan: bayarDepan,
    bayar_belakang: bayarBelakang,
    omzet_lunas: omzetLunas,
    omzet_belum_lunas: omzetBelumLunas,
    total_refund: totalRefund,
    jumlah_refund: refunds.length,
    omzet_bersih: omzetBersih,
    kemarin,
    rata_rata_transaksi: totalTransaksi > 0 ? Math.round(omzetKotor / totalTransaksi) : 0,
    rata_rata_item: totalTransaksi > 0 ? Number((totalItemQty / totalTransaksi).toFixed(1)) : 0,
    jam_tersibuk: jamTersibuk,
    rata_durasi_menit: durasiListDetik.length > 0
      ? Number((durasiListDetik.reduce((a, b) => a + b, 0) / durasiListDetik.length / 60).toFixed(1))
      : null,
    persen_multi_kategori: totalTransaksi > 0 ? Math.round((multiKategori / totalTransaksi) * 100) : 0,
    jumlah_multi_kategori: multiKategori,
    jumlah_tambah_order: jumlahTambahOrder,
    menu_margin_qty: menuMarginQty,
    top_margin: topMargin,
    top_menu: topMenu,
    pelanggan_aktif: totalPelangganAktif,
    tamu_baru: tamuBaru,
    tamu_lama: tamuLama,
    jumlah_eskalasi: jumlahEskalasi,
    persen_otomatis: persenOtomatis,
    rating: {
      recommended: jumlahRecommended,
      tidak_recommended: jumlahTidakRecommended,
      persen_recommended: persenRecommended,
      jumlah: berRating.length,
      masukan: masukanRating,
    },
    booking: {
      total: bookingMasuk.length,
      meja: bookingMeja,
      cablaka: bookingCablaka,
    },
    belum_bayar: {
      jumlah: belumBayar.length,
      nominal: nominalBelumBayar,
    },
    menu_habis_hari_ini: [...itemHabisHariIni],
    menu_habis_saat_ini: menuHabisSaatIni,
  };
}

// ========== INFO RESTO ==========
function setInfoResto(kunci, nilai) {
  db.prepare(`
    INSERT INTO info_resto (kunci, nilai, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(kunci) DO UPDATE SET nilai = excluded.nilai, updated_at = excluded.updated_at
  `).run(kunci, JSON.stringify(nilai ?? null), new Date().toISOString());
}

function getInfoResto(kunci) {
  const row = db.prepare('SELECT nilai FROM info_resto WHERE kunci = ?').get(kunci);
  if (!row) return null;
  try { return JSON.parse(row.nilai); } catch { return null; }
}

// Pesanan customer yang relevan untuk ditanyakan statusnya: dibuat hari ini (termasuk yang sudah lunas),
// ditambah yang masih draft/menunggu bayar walau dibuat kemarin. Yang DIBATALKAN tidak ikut.
function getPesananHariIniByCustomer(customerJid) {
  return db.prepare(`
    SELECT * FROM pesanan
    WHERE customer_jid = ? AND status != 'DIBATALKAN'
      AND (
        date(created_at, 'localtime') = date('now', 'localtime')
        OR status IN ('DRAFT_MENUNGGU_KONFIRMASI', 'MENUNGGU_BAYAR', 'OPEN_BILL')
      )
    ORDER BY id DESC
  `).all(customerJid);
}

// ========== CHAT HISTORY ==========

// ========== PENDING STATE (klarifikasi/pilihan) ==========
const PENDING_TTL_MS = 30 * 60 * 1000; // kadaluarsa 30 menit

function setPendingState(jid, jenis, data) {
  db.prepare(`
    INSERT INTO pending_state (jid, jenis, data, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(jid, jenis) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at
  `).run(jid, jenis, JSON.stringify(data), new Date().toISOString());
}

function getPendingState(jid, jenis) {
  const row = db.prepare('SELECT data, updated_at FROM pending_state WHERE jid = ? AND jenis = ?').get(jid, jenis);
  if (!row) return null;
  if (Date.now() - new Date(row.updated_at).getTime() > PENDING_TTL_MS) {
    clearPendingState(jid, jenis);
    return null;
  }
  try { return JSON.parse(row.data); } catch { return null; }
}

function clearPendingState(jid, jenis) {
  db.prepare('DELETE FROM pending_state WHERE jid = ? AND jenis = ?').run(jid, jenis);
}

const MAX_HISTORI_PER_JID = 20;

function simpanChatHistory(jid, role, content) {
  db.prepare('INSERT INTO chat_history (jid, role, content) VALUES (?, ?, ?)').run(jid, role, content);
  const total = db.prepare('SELECT COUNT(*) as c FROM chat_history WHERE jid = ?').get(jid).c;
  if (total > MAX_HISTORI_PER_JID) {
    db.prepare(`
      DELETE FROM chat_history WHERE id IN (
        SELECT id FROM chat_history WHERE jid = ? ORDER BY id ASC LIMIT ?
      )
    `).run(jid, total - MAX_HISTORI_PER_JID);
  }
}

function getChatHistory(jid, limit = MAX_HISTORI_PER_JID) {
  const rows = db.prepare(`
    SELECT role, content FROM (
      SELECT id, role, content FROM chat_history WHERE jid = ? ORDER BY id DESC LIMIT ?
    ) ORDER BY id ASC
  `).all(jid, limit);
  return rows.map((r) => ({ role: r.role, content: r.content }));
}

module.exports = {
  db,
  isOperator, getOperatorRole, isKasir, isDapur, isManager, isOperatorUtama, tambahOperator, hapusOperator, getAllOperators, getOperatorsUntuk,
  getOrCreateCustomer, getCustomer, isCustomerRegistered, registerCustomer,
  setCustomerNama, setNomorMeja, getAllRegisteredCustomers, cariCustomer,
  normalisasiMeja, getPemakaiMeja, getCustomerDiMeja, kosongkanMejaCustomer,
  getAlur, setAlur, resetAlur, getKategoriByKelompok, setQtyItemPesanan,
  tutupKunjunganLama, getTunggakanBelumDilaporkan, tandaiTunggakanDilaporkan,
  pilihanTampil, setTipeItemPesanan, setTipeSemuaItemAktif, getPesananLunasHariIni, setNomorMejaPesanan, tambahCatatanPesanan,
  setSapaan, setLayanan, getPesananByNomorHarian, setJadwalPesanan, getPreOrderAktifByCustomer, getPreOrderPerluDitanya,
  setStatusCs, catatKomplain, getKomplainUntukManager, catatLaporanKomplain, getStatusCs, getAllCustomerEskalasi,
  sedangEskalasi, sentuhEskalasi, getEskalasiKedaluwarsa, setTolakPromo, getPenerimaBroadcast, cariJid,
  getPreOrderBelumDijawab, tandaiPreOrderDilaporkan, getBookingAktif, getBookingPerluDiingatkan, tandaiBookingDiingatkan,
  tambahAntreanKasir, getAntreanKasir, hapusAntreanKasir, tambahAntreanBalasan, getAntreanBalasan, adaAntreanBalasan, hapusAntreanBalasan, getStokTersimpan, arsipkanMenu, pangkasVarianPilihan,
  upsertKategori, getAllKategori, getKategoriById,
  upsertMenu, upsertVarian, upsertPilihan,
  getAllMenu, getMenuTersedia, getMenuById, getVarianBySku, setMenuTersedia,
  buatPesananBaru, tambahItemPesanan, getPesananById, getItemsByPesananId,
  getDraftAtauMenungguBayarByCustomer, hapusItemPesanan, setStatusPesanan, setHargaFixPesanan,
  setNominalTransfer, getPesananAktifByCustomer,
  getPesananMenungguBayar, getPesananAktifSemua, getStatistikHarian, getRekapHarian,
  hapusPesanan, hapusSemuaPesanan,
  setStatusItemPesanan, getItemPesananById, getItemMenungguKeputusanHabis,
  getItemMenungguKeputusanHabisByCustomer, catatRefund, getRefundByPesanan,
  tandaiRefundDiproses, hitungUlangSubtotalAktif,
  simpanChatHistory, getChatHistory,
  setPendingState, getPendingState, clearPendingState,
  tahanSampaiBuka, getPesananMenungguBuka, setBukaDitanya, sudahInfoBelumBuka, tandaiInfoBelumBuka,
  setPesananLunas, setMetodeBayarPesanan, setMenungguBayar,
  catatBuktiBayar, getPesananMenungguVerifikasiBukti, catatPengingatBukti,
  buatPermintaanQr, getPermintaanQr, getPermintaanQrMenunggu, getPermintaanQrByPesanan, getPermintaanQrByRef,
  setPermintaanQrTerkirim, setPermintaanQrBatal, setPermintaanQrLunas, catatPengingatQr, batalkanPermintaanQrPesanan,
  simpanTiketKasir, getPermintaanDariTiket,
  tandaiTiketPerluKonfirmasi, tandaiTiketDilihat, getTiketBelumDikonfirmasi, catatPengingatTiket,
  catatPesanTiket, getPesananDariPesanTiket, catatPesanMasuk,
  getPesananOpenBillByCustomer, getPesananBelumLunas, setCaraBayar, setLayananDitanya,
  getKunjunganAktif, mulaiKunjungan, updateKunjungan, getKunjunganPerluDitanya, getKunjunganRating,
  getKunjunganAktifByMeja, getKunjunganMenungguKosong,
  buatBooking, getBooking, setStatusBooking, getBookingAktifByCustomer, getBookingMenungguDeposit,
  buatTagihanTambahan, getTagihanById, getTagihanBelumLunasByCustomer,
  getTagihanMenungguBayar, setTagihanMenungguBayar, setTagihanLunas,
  setInfoResto, getInfoResto, getPesananHariIniByCustomer,
};