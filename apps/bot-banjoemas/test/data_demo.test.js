// Data contoh: database terpisah, lengkap, dan bisa dibaca seperti database bot sungguhan. resto-bot.db tidak pernah ditimpa.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
process.env.AI_API_KEY ||= 'kunci-uji'; // ai.js membuat klien saat dimuat; tes tidak memanggil AI sungguhan, jadi tidak butuh .env
const Database = require('better-sqlite3');

const AKAR = path.join(__dirname, '..');
const jalankan = (...argumen) => spawnSync(process.execPath, ['data_demo.js', ...argumen], { cwd: AKAR, encoding: 'utf8' });

// seed.js (dipanggil data_demo.js) membaca data_menu/menu.json: data klien, tidak ikut git. Tanpa itu tes dilewati, bukan gagal.
const ADA_MENU = fs.existsSync(path.join(AKAR, 'data_menu', 'menu.json'));
const ALASAN_LEWAT = 'data_menu/menu.json tidak ada (data klien tidak ikut git); salin dari laptop atau VPS';

test('data_demo.js membuat database terpisah berisi pesanan lunas, item, dan penilaian', { skip: ADA_MENU ? false : ALASAN_LEWAT }, (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kang-bawor-demo-'));
  const dibuka = []; // Windows tidak bisa menghapus file yang masih terbuka: tutup dulu, baru hapus folder
  t.after(() => {
    dibuka.forEach((d) => d.close());
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const file = path.join(dir, 'demo.db');

  const hasil = jalankan('--hari=10', '--benih=5', `--keluaran=${file}`);
  assert.equal(hasil.status, 0, hasil.stderr);

  const db = new Database(file, { readonly: true });
  dibuka.push(db);
  const lunas = db.prepare("SELECT * FROM pesanan WHERE status = 'SELESAI'").all();
  assert.ok(lunas.length > 100, 'sepuluh hari harus punya ratusan pesanan lunas');
  assert.ok(lunas.every((p) => p.paid_at && p.grand_total > 0 && p.total_dibayar >= p.grand_total));
  assert.ok(lunas.every((p) => p.grand_total === p.subtotal + p.ppn), 'PPN 10% ditambahkan di atas subtotal');
  assert.ok(lunas.every((p) => /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(p.paid_at)), 'format waktu sama dengan CURRENT_TIMESTAMP');

  // Setiap item aktif menunjuk ke menu yang ada (varian_sku dipakai back office untuk mencocokkan menu)
  const sku = new Set(db.prepare('SELECT sku FROM menu_varian').all().map((v) => v.sku));
  const item = db.prepare("SELECT varian_sku FROM pesanan_item WHERE status_item = 'AKTIF'").all();
  assert.ok(item.length > lunas.length);
  assert.ok(item.every((i) => sku.has(i.varian_sku)));

  assert.ok(db.prepare('SELECT COUNT(*) AS n FROM kunjungan WHERE rating IS NOT NULL').get().n > 0);
  // Komplain contoh: ada yang sudah ditutup, ada yang masih terbuka, dan tiap komplain menunjuk ke pesanan lunas yang ada
  const komplain = db.prepare('SELECT * FROM komplain_customer').all();
  assert.ok(komplain.length > 0, 'ada komplain contoh');
  assert.ok(komplain.some((k) => k.selesai_at) && komplain.some((k) => !k.selesai_at));
  const idLunas = new Set(lunas.map((p) => p.id));
  assert.ok(komplain.every((k) => idLunas.has(k.pesanan_id) && k.nomor_meja && k.teks.includes(`Meja ${k.nomor_meja}`)));
  assert.ok(db.prepare("SELECT COUNT(*) AS n FROM customers WHERE jid NOT LIKE '62800%'").get().n === 0, 'semua nomor pelanggan contoh berawalan 62800');

  // Benih sama, hasil sama
  const file2 = path.join(dir, 'demo2.db');
  assert.equal(jalankan('--hari=10', '--benih=5', `--keluaran=${file2}`).status, 0);
  const lagi = new Database(file2, { readonly: true });
  dibuka.push(lagi);
  assert.equal(lagi.prepare("SELECT SUM(grand_total) AS n FROM pesanan WHERE status = 'SELESAI'").get().n,
    db.prepare("SELECT SUM(grand_total) AS n FROM pesanan WHERE status = 'SELESAI'").get().n);
});

test('data_demo.js menolak menimpa resto-bot.db', () => {
  const hasil = jalankan(`--keluaran=${path.join(AKAR, 'resto-bot.db')}`);
  assert.equal(hasil.status, 1);
  assert.match(hasil.stderr, /Menolak menimpa/);
});
