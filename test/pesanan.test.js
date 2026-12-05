const test = require('node:test');
const assert = require('node:assert/strict');
const { buat, CUST, CUST2, KASIR1, KASIR3, PUSAT } = require('./bantu');

test('alur penuh: pesan, bukti, lunas, siap, diambil, rating', async () => {
  const t = buat();
  const p = await t.pesan();
  assert.equal(p.status, 'MENUNGGU_BAYAR');
  assert.equal(p.total, 30000);
  assert.equal(p.jam_ambil, '12:20');
  assert.match(t.balasan(KASIR1), /PESANAN BARU/);

  await t.kirim(CUST, '', { media: 'gambar', gambar: 'bukti.jpg' });
  assert.equal(t.pesananTerakhir().status, 'MENUNGGU_BAYAR', 'bukti dari customer tidak boleh melunasi');
  assert.match(t.balasan(KASIR1), /lunas 1/);

  await t.kirim(KASIR1, 'lunas 1');
  assert.equal(t.pesananTerakhir().status, 'DIPROSES');
  assert.match(t.balasan(CUST), /Pembayaran .* diterima/);

  await t.kirim(KASIR1, 'siap 1');
  assert.match(t.balasan(CUST), /siap diambil/);
  await t.kirim(KASIR1, 'diambil 1');
  assert.match(t.balasan(CUST), /Gimana pesanannya/);

  await t.kirim(CUST, 'recommended');
  assert.equal(t.db.prepare('SELECT rekomendasi FROM rating').get().rekomendasi, 1);
});

test('pesan yang sama dari WhatsApp hanya diproses sekali', async () => {
  const t = buat();
  await t.pesan();
  const dobel = { id: 'dobel', jid: KASIR1, teks: 'lunas 1' };
  await t.app.terima(dobel);
  await t.app.terima(dobel);
  assert.equal(t.db.prepare("SELECT COUNT(*) AS n FROM log_aksi WHERE aksi = 'LUNAS'").get().n, 1);
});

test('hanya perintah lunas yang polos dari kasir outlet itu yang berlaku', async () => {
  const t = buat();
  await t.pesan();
  await t.kirim(KASIR1, 'lunas 1 nanti ya');
  await t.kirim(KASIR1, 'udah lunas belum?');
  await t.kirim(KASIR3, 'lunas 1');
  await t.kirim(CUST2, 'lunas 1');
  await t.kirim(PUSAT, 'lunas 1');
  assert.equal(t.pesananTerakhir().status, 'MENUNGGU_BAYAR');
  await t.kirim(KASIR1, 'Lunas #001.');
  assert.equal(t.pesananTerakhir().status, 'DIPROSES');
});

test('status tidak bisa dilompati atau diulang', async () => {
  const t = buat();
  await t.pesan();
  assert.match(await t.kirim(KASIR1, 'siap 1'), /tidak bisa/);
  assert.match(await t.kirim(KASIR1, 'diambil 1'), /tidak bisa/);
  await t.kirim(KASIR1, 'lunas 1');
  assert.match(await t.kirim(KASIR1, 'lunas 1'), /tidak bisa/);
});

test('pesanan tanpa pembayaran kedaluwarsa, bisa dihidupkan kasir kalau uangnya ternyata masuk', async () => {
  const t = buat();
  await t.pesan();
  t.maju(31);
  t.tugas();
  assert.equal(t.pesananTerakhir().status, 'KEDALUWARSA');
  assert.match(t.balasan(CUST), /kedaluwarsa/);
  await t.kirim(CUST, '', { media: 'gambar', gambar: 'bukti.jpg' });
  assert.match(t.balasan(KASIR1), /KEDALUWARSA/);
  await t.kirim(KASIR1, 'lunas 1');
  assert.equal(t.pesananTerakhir().status, 'DIPROSES');
});

test('klaim sudah bayar menahan kedaluwarsa, lalu kasir diingatkan dan pusat diberi tahu', async () => {
  const t = buat();
  await t.pesan();
  await t.kirim(CUST, 'udah transfer kak');
  assert.match(t.balasan(KASIR1), /TANPA foto/);
  for (let i = 0; i < 3; i++) {
    t.maju(5);
    t.tugas();
    assert.match(t.balasan(KASIR1), /menunggu konfirmasi/);
  }
  t.maju(5);
  t.tugas();
  assert.match(t.balasan(PUSAT), /belum merespons/);
  t.maju(60);
  t.tugas();
  assert.equal(t.balasan(PUSAT), '');
  assert.equal(t.pesananTerakhir().status, 'MENUNGGU_BAYAR');
});

test('batal oleh customer: bebas sebelum bayar, tidak otomatis sesudah ada bukti', async () => {
  const a = buat();
  await a.pesan();
  await a.kirim(CUST, 'batal');
  assert.equal(a.pesananTerakhir().status, 'BATAL');

  const b = buat();
  await b.pesan();
  await b.kirim(CUST, '', { media: 'gambar', gambar: 'bukti.jpg' });
  await b.kirim(CUST, 'batal');
  assert.equal(b.pesananTerakhir().status, 'MENUNGGU_BAYAR');
  assert.match(b.balasan(KASIR1), /minta BATAL/);
});

test('batal oleh kasir wajib alasan; yang sudah bayar masuk daftar refund', async () => {
  const t = buat();
  await t.pesan();
  await t.kirim(KASIR1, 'lunas 1');
  assert.match(await t.kirim(KASIR1, 'batal 1'), /alasan/);
  await t.kirim(KASIR1, 'batal 1 ayam habis');
  assert.equal(t.pesananTerakhir().perlu_refund, 1);
  assert.match(t.balasan(PUSAT), /refund/);
  await t.kirim(KASIR1, 'refund 1');
  assert.ok(t.pesananTerakhir().refund_at);
});

test('satu pesanan belum bayar dalam satu waktu', async () => {
  const t = buat();
  await t.pesan();
  assert.match(await t.kirim(CUST, 'pesan'), /menunggu pembayaran/);
  assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM pesanan').get().n, 1);
});

test('nomor pesanan berurutan per outlet', async () => {
  const t = buat();
  const a = await t.pesan(CUST, 'Budi');
  const b = await t.pesan(CUST2, 'Sari');
  assert.deepEqual([a.nomor, b.nomor], [1, 2]);
});

test('menu habis: yang belum bayar dibatalkan otomatis, yang sudah bayar diserahkan ke kasir', async () => {
  const t = buat();
  await t.pesan(CUST, 'Budi');
  await t.pesan(CUST2, 'Sari');
  await t.kirim(KASIR1, 'lunas 2');
  const balasan = await t.kirim(KASIR1, 'habis P1');
  assert.match(balasan, /otomatis dibatalkan: #001/);
  assert.match(balasan, /cek: #002/);
  assert.match(t.balasan(CUST), /Jangan dibayar/);
});

test('item yang habis sebelum konfirmasi tidak ikut dipesan', async () => {
  const t = buat();
  await t.siap;
  await t.banyak(CUST, 'halo', '1', '1', '0', '0', '1', 'Budi');
  await t.kirim(KASIR1, 'habis P1');
  assert.match(await t.kirim(CUST, '1'), /barusan habis/);
  assert.equal(t.pesananTerakhir(), undefined);
});

test('pindah outlet perlu persetujuan outlet tujuan dan tercatat', async () => {
  const t = buat();
  await t.pesan();
  await t.kirim(KASIR1, 'lunas 1');
  await t.kirim(KASIR1, 'pindah 1 CTH3');
  assert.equal(t.pesananTerakhir().outlet, 'CTH1');
  await t.kirim(KASIR3, 'terima CTH1 1');
  const p = t.pesananTerakhir();
  assert.equal(p.outlet, 'CTH3');
  assert.match(t.balasan(CUST), /dipindah/);
  assert.match(t.balasan(PUSAT), /uang .* masuk di Outlet Contoh 1/);
  // Nomor lama di outlet asal tidak dipakai ulang
  const baru = await t.pesan(CUST2, 'Sari');
  assert.equal(baru.nomor, 2);
});

test('pindah ditolak kalau menunya habis di tujuan', async () => {
  const t = buat();
  await t.pesan();
  await t.kirim(KASIR1, 'lunas 1');
  await t.kirim(KASIR3, 'habis P1');
  assert.match(await t.kirim(KASIR1, 'pindah 1 CTH3'), /habis/);
});

test('outlet yang belum buka tidak menerima pesanan', async () => {
  const t = buat({ buka: [] });
  assert.match(await t.kirim(CUST, 'halo'), /belum ada outlet/);
});

test('di luar jam terima pesanan', async () => {
  const t = buat();
  await t.siap;
  t.maju(10 * 60); // 22:00 WIB
  assert.match(await t.kirim(CUST, 'halo'), /Pre-order diterima jam/);
});

test('jam order habis di tengah menyusun pesanan', async () => {
  const t = buat();
  await t.siap;
  t.maju(9 * 60 + 20); // 21:20 WIB
  await t.banyak(CUST, 'halo', '1', '1', '0', '0', '1', 'Budi');
  t.maju(15);
  assert.match(await t.kirim(CUST, '1'), /Pre-order diterima jam/);
  assert.equal(t.pesananTerakhir(), undefined);
});

test('jam ambil terlalu mepet atau melewati tutup ditolak', async () => {
  const t = buat();
  await t.siap;
  await t.banyak(CUST, 'halo', '1', '1', '0', '0', '1', 'Budi', 'jam');
  assert.match(await t.kirim(CUST, '12.05'), /belum bisa/);
  assert.match(await t.kirim(CUST, '22.30'), /belum bisa/);
  assert.match(await t.kirim(CUST, '17.30'), /Jam ambil: \*17:30\*/);
});

test('pelanggan lama disapa namanya dan bisa pesan seperti terakhir', async () => {
  const t = buat();
  await t.pesan();
  await t.kirim(KASIR1, 'lunas 1');
  await t.kirim(KASIR1, 'diambil 1');
  const sapaan = await t.kirim(CUST, 'halo');
  assert.match(sapaan, /Halo Kak Budi/);
  assert.match(sapaan, /Seperti terakhir/);
  await t.banyak(CUST, '3', '1');
  assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM pesanan').get().n, 2);
  assert.equal(t.pesananTerakhir().total, 30000);
});

test('draf lama dibuang setelah dua jam', async () => {
  const t = buat();
  await t.siap;
  await t.banyak(CUST, 'halo', '1', '1');
  t.maju(121);
  assert.match(await t.kirim(CUST, '2'), /Selamat datang/);
});

test('komplain di tengah pesanan masuk ke pusat tanpa menghilangkan draf', async () => {
  const t = buat();
  await t.siap;
  await t.banyak(CUST, 'halo', '1', '1');
  await t.kirim(CUST, 'komplain');
  const balasan = await t.kirim(CUST, 'kasirnya jutek');
  assert.match(t.balasan(PUSAT), /KOMPLAIN 1/);
  assert.doesNotMatch(t.balasan(KASIR1), /jutek/, 'komplain tidak diteruskan ke outlet');
  assert.match(balasan, /tambah saus/);
  await t.kirim(PUSAT, 'balas 1 Mohon maaf ya, Kak!');
  assert.match(t.balasan(CUST), /Mohon maaf ya, Kak!/);
  await t.kirim(PUSAT, 'selesai 1');
  assert.match(await t.kirim(PUSAT, 'komplain'), /Tidak ada/);
});

test('tidak recommended diteruskan ke pusat; chat biasa tidak terjebak di rating', async () => {
  const t = buat();
  await t.pesan();
  await t.kirim(KASIR1, 'lunas 1');
  await t.kirim(KASIR1, 'diambil 1');
  await t.banyak(CUST, 'tidak', 'dingin');
  assert.match(t.balasan(PUSAT), /Tidak recommended[\s\S]*dingin/);

  const u = buat();
  await u.pesan();
  await u.kirim(KASIR1, 'lunas 1');
  await u.kirim(KASIR1, 'diambil 1');
  assert.match(await u.kirim(CUST, 'mau pesan'), /Ambil di/);
});

test('rekap pusat menghitung omzet hanya dari yang sudah lunas', async () => {
  const t = buat();
  await t.pesan(CUST, 'Budi');
  await t.pesan(CUST2, 'Sari');
  await t.kirim(KASIR1, 'lunas 1');
  assert.match(await t.kirim(PUSAT, 'rekap'), /Omzet WA: Rp30\.000/);
});

test('foto bukti diproses sebelum chat yang dikirim sesudahnya, walau unduhannya lambat', async () => {
  const t = buat();
  await t.pesan();
  const unduh = () => new Promise((r) => setTimeout(() => r('bukti.jpg'), 30));
  await Promise.all([
    t.app.terima({ id: 'foto', jid: CUST, teks: '', media: 'gambar', unduh }),
    t.app.terima({ id: 'teks', jid: CUST, teks: 'batal' }),
  ]);
  assert.equal(t.pesananTerakhir().status, 'MENUNGGU_BAYAR');
  assert.ok(t.pesananTerakhir().bukti_at);
});

test('draf yang merujuk menu yang sudah dihapus tidak membuat bot macet', async () => {
  const t = buat();
  await t.siap;
  await t.banyak(CUST, 'halo', '1');
  t.db.prepare('UPDATE sesi SET data = ? WHERE jid = ?')
    .run(JSON.stringify({ langkah: 'RINGKASAN', outlet: 'CTH1', jam: 'SECEPATNYA', keranjang: [{ id: 'X9', qty: 1 }] }), CUST);
  assert.match(await t.kirim(CUST, '1'), /Selamat datang/);
});

test('jawaban penilaian dibaca ketat', () => {
  const { rekomendasi } = require('../src/parse');
  for (const t of ['recommended', 'Rekomen banget kak', 'recomended', 'ya', '👍', '👍🏽']) assert.equal(rekomendasi(t)?.suka, true, t);
  for (const t of ['tidak', 'tidak recommended', 'ga rekomen', 'kurang recommended, dingin', '👎']) assert.equal(rekomendasi(t)?.suka, false, t);
  for (const t of ['rekomendasi menu dong', 'rekomen yang mana?', 'recommended apa kak', 'tidak, mau pesan lagi', 'enak', '5']) assert.equal(rekomendasi(t), null, t);
});

test('penilaian bintang di database lama diubah jadi recommended atau tidak', (t) => {
  const fs = require('fs');
  const path = require('path');
  const Database = require('better-sqlite3');
  const { bukaDb } = require('../src/db');
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'roscik-migrasi-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'lama.db');
  const lama = new Database(file);
  lama.exec(`CREATE TABLE rating (pesanan_id INTEGER PRIMARY KEY, outlet TEXT NOT NULL, jid TEXT NOT NULL,
    nilai INTEGER NOT NULL CHECK (nilai BETWEEN 1 AND 5), ulasan TEXT, dibuat_at TEXT NOT NULL, tanggal TEXT NOT NULL)`);
  lama.pragma('foreign_keys = OFF');
  for (const n of [1, 2, 3, 4, 5]) lama.prepare("INSERT INTO rating VALUES (?, 'A', 'x', ?, 'u', 'w', 't')").run(n, n);
  lama.close();

  // Baris contoh di atas tidak punya pesanan induk, jadi pemeriksaan kunci asing dimatikan selama migrasi tes ini
  const asli = Database.prototype.pragma;
  Database.prototype.pragma = function (sql, ...x) { return asli.call(this, sql === 'foreign_keys = ON' ? 'foreign_keys = OFF' : sql, ...x); };
  let db;
  try { db = bukaDb(file); } finally { Database.prototype.pragma = asli; }
  assert.deepEqual(db.prepare('SELECT rekomendasi FROM rating ORDER BY pesanan_id').all().map((r) => r.rekomendasi), [0, 0, 0, 1, 1]);
  db.close();
  bukaDb(file).close(); // dibuka lagi tidak memigrasi dua kali
});
