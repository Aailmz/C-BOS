// Mode kantor: back office untuk resto yang pemesanannya ditangani bot lain, dengan penjualan ditarik dari sana.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');
const { imporMenu } = require('../alat/impor_menu');
const { muatConfig } = require('../src/config');
const { buatStok } = require('../src/stok');
const { buatLaporan } = require('../src/laporan');
const { buatWeb } = require('../src/web/server');
const { buat, jid, CUST, PUSAT } = require('./bantu');

const MANAGER = jid('628222000001');
const PASSWORD = 'rahasia-sekali-123';

const MENU_SUMBER = {
  kategori: [{ id: 'sate', nama: 'Sate', jenis: 'makanan' }, { id: 'teh', nama: 'Teh', jenis: 'minuman' }],
  item: [
    { id: 'sate_ayam', nama: 'Sate Ayam', jenis: 'makanan', kategori: 'sate', pilihan: [], varian: [{ sku: 'sate_ayam__penuh', label: '1 porsi', harga: 55000 }, { sku: 'sate_ayam__setengah', label: '1/2 porsi', harga: 30000 }] },
    { id: 'es_teh', nama: 'Es Teh', jenis: 'minuman', kategori: 'teh', pilihan: [{ nama: 'Gula', opsi: ['ya', 'tidak'] }], varian: [{ sku: 'es_teh', label: 'Reguler', harga: 10000 }] },
  ],
};
const INFO = { nama_resto: 'Warung Uji & Kopi', alamat: 'Jl. Contoh No. 1, Cikini, Jakarta Pusat 10330', pajak: { ppn_persen: 10 } };

// tutup: yang harus ditutup dulu, karena Windows tidak bisa menghapus file yang masih terbuka
function folderUji(t, tutup = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kantor-uji-'));
  t.after(() => {
    tutup.forEach((f) => f());
    fs.rmSync(dir, { recursive: true, force: true });
  });
  fs.mkdirSync(path.join(dir, 'data_menu'));
  fs.writeFileSync(path.join(dir, 'data_menu', 'menu.json'), JSON.stringify(MENU_SUMBER));
  fs.writeFileSync(path.join(dir, 'data_menu', 'info_resto.json'), JSON.stringify(INFO));
  imporMenu({ asal: dir, tujuan: path.join(dir, 'data'), kodeOutlet: 'BNJ' });
  return dir;
}

// Tiruan database bot pemesanan, secukupnya kolom yang dibaca
function dbSumber(file) {
  const db = new Database(file);
  db.exec(`CREATE TABLE pesanan (id INTEGER PRIMARY KEY, status TEXT, nomor_meja TEXT, no_harian INTEGER, subtotal INTEGER, ppn INTEGER,
      grand_total INTEGER, total_dibayar INTEGER, created_at TEXT, paid_at TEXT);
    CREATE TABLE pesanan_item (id INTEGER PRIMARY KEY AUTOINCREMENT, pesanan_id INTEGER, menu_id TEXT, varian_sku TEXT, nama_snapshot TEXT,
      qty INTEGER, harga_satuan_snapshot INTEGER, status_item TEXT DEFAULT 'AKTIF');
    CREATE TABLE operators (jid TEXT PRIMARY KEY, nama TEXT, is_utama INTEGER DEFAULT 0, role TEXT DEFAULT 'kasir', created_at TEXT DEFAULT CURRENT_TIMESTAMP);`);
  return db;
}

// Jam di sumber memakai UTC. SIANG pada rangka uji = 2026-12-06 05:00 UTC.
function pesanSumber(db, { id, status = 'SELESAI', meja = '5', dibayar = '2026-12-06 04:30:00', item = [['sate_ayam', 'sate_ayam__penuh', 'Sate Ayam', 2, 55000]] }) {
  const subtotal = item.reduce((s, i) => s + i[3] * i[4], 0);
  const total = subtotal + subtotal / 10;
  db.prepare('INSERT INTO pesanan (id, status, nomor_meja, no_harian, subtotal, ppn, grand_total, total_dibayar, created_at, paid_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, status, meja, id, subtotal, subtotal / 10, total, status === 'SELESAI' ? total : null, '2026-12-06 04:00:00', status === 'SELESAI' ? dibayar : null);
  for (const i of item) db.prepare('INSERT INTO pesanan_item (pesanan_id, menu_id, varian_sku, nama_snapshot, qty, harga_satuan_snapshot) VALUES (?, ?, ?, ?, ?, ?)').run(id, ...i);
}

function siapkan(t, { env = {}, sumber = true } = {}) {
  const tutup = [];
  const dir = folderUji(t, tutup);
  const file = path.join(dir, 'sumber.db');
  const asal = dbSumber(file);
  tutup.push(() => asal.close());
  const w = buat({
    env: { MODE: 'kantor', KASIR: 'BNJ:08222000001', ...(sumber ? { SUMBER_PENJUALAN: file } : {}), ...env },
    dirData: path.join(dir, 'data'),
    buka: [],
  });
  const stok = buatStok(w.app.toko);
  const outbox = () => w.db.prepare('SELECT COUNT(*) AS n FROM outbox').get().n;
  return { ...w, dir, file, asal, stok, outbox };
}

// Resep: Sate Ayam 1 porsi memakai 1 ayam, setengah porsi memakai setengahnya
function pasangResep(w) {
  w.stok.simpanBahan([{ nama: 'Ayam', satuan: 'potong', harga: '10000', aktif: true }]);
  const [ayam] = w.stok.daftarBahan();
  const menu = (sku) => w.config.menu.item.find((m) => m.sku === sku).id;
  assert.equal(w.stok.simpanResep(menu('sate_ayam__penuh'), [{ kunci: menu('sate_ayam__penuh'), bahanId: ayam.id, qty: '1' }]), null);
  assert.equal(w.stok.simpanResep(menu('sate_ayam__setengah'), [{ kunci: menu('sate_ayam__setengah'), bahanId: ayam.id, qty: '0,5' }]), null);
  w.stok.hitung({ outlet: 'BNJ', isian: [[ayam.id, '50']], oleh: 'uji' });
  return () => w.stok.keadaan('BNJ')[0].stok;
}

test('impor menu: satu baris per varian, id tetap saat diulang, outlet yang sudah diubah tidak ditimpa', (t) => {
  const dir = folderUji(t);
  const tujuan = path.join(dir, 'data');
  const config = muatConfig({}, tujuan);
  assert.equal(config.menu.merek, 'Warung Uji & Kopi');
  assert.equal(config.menu.pajakPersen, 10);
  assert.deepEqual(config.menu.item.map((m) => [m.id, m.nama, m.kategori]), [
    ['M1', 'Sate Ayam (1 porsi)', 'alacarte'], ['M2', 'Sate Ayam (1/2 porsi)', 'alacarte'], ['M3', 'Es Teh', 'minum'],
  ]);
  assert.deepEqual([config.outlet[0].kode, config.outlet[0].kota, config.outlet[0].area], ['BNJ', 'Jakarta Pusat', 'Cikini']);

  fs.writeFileSync(path.join(tujuan, 'outlet.json'), JSON.stringify({ outlet: [{ ...config.outlet[0], nama: 'Nama Diubah' }] }));
  const baru = { ...MENU_SUMBER, item: [{ id: 'mendoan', nama: 'Mendoan', jenis: 'makanan', kategori: 'sate', varian: [{ sku: 'mendoan', label: 'Reguler', harga: 33000 }] }, MENU_SUMBER.item[0]] };
  fs.writeFileSync(path.join(dir, 'data_menu', 'menu.json'), JSON.stringify(baru));
  const hasil = imporMenu({ asal: dir, tujuan, kodeOutlet: 'BNJ' });
  const lagi = muatConfig({}, tujuan);
  const id = Object.fromEntries(lagi.menu.item.map((m) => [m.sku, m.id]));
  assert.deepEqual(id, { mendoan: 'M4', sate_ayam__penuh: 'M1', sate_ayam__setengah: 'M2', es_teh: 'M3' });
  assert.equal(hasil.hilang, 1);
  assert.equal(lagi.outlet[0].nama, 'Nama Diubah');
});

test('pengaturan yang bisa membuat penjualan terhitung dua kali ditolak', () => {
  assert.throws(() => muatConfig({ SUMBER_PENJUALAN: 'x.db' }), /MODE=kantor/);
  assert.throws(() => muatConfig({ MODE: 'kantor', SUMBER_PENJUALAN: 'x.db', SUMBER_OUTLET: 'TIDAKADA' }), /tidak ada/);
  assert.throws(() => muatConfig({ MODE: 'kantoran' }), /MODE/);
  const sah = { MODE: 'kantor', SUMBER_PENJUALAN: 'x.db' };
  assert.equal(muatConfig({ ...sah, SUMBER_MULAI: '2026-12-01' }).sumber.mulai, '2026-12-01');
  assert.throws(() => muatConfig({ ...sah, SUMBER_MULAI: '1 Des' }), /SUMBER_MULAI/);
});

test('chat selain manager dan pusat tidak dibalas dan tidak disimpan', async (t) => {
  const w = siapkan(t);
  assert.equal(await w.kirim(CUST, 'halo, mau pesan'), '');
  await w.kirim(CUST, '', { media: 'gambar', gambar: 'x.jpg' });
  assert.equal(w.outbox(), 0);
  assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM riwayat').get().n, 0);
});

test('manager: biaya dan menipis jalan, perintah pesanan tidak ada', async (t) => {
  const w = siapkan(t);
  assert.match(await w.kirim(MANAGER, 'buka'), /Perintah manager/);
  assert.match(await w.kirim(MANAGER, 'menipis'), /Tidak ada bahan yang menipis/);
  assert.match(await w.kirim(MANAGER, 'biaya'), /foto notanya/);
  await w.kirim(MANAGER, '', { media: 'gambar', gambar: 'nota.jpg' });
  assert.match(await w.banyak(MANAGER, '3', '25000', 'gas', 'ya'), /Terkirim ke pusat/);
  const bantuan = await w.kirim(PUSAT, 'bantuan');
  assert.match(bantuan, /rekap/);
  assert.doesNotMatch(bantuan, /komplain/);
});

test('penjualan lunas ditarik sekali, memotong stok, dan hanya sejak tanggal mulai', (t) => {
  const w = siapkan(t);
  const sisa = pasangResep(w);
  pesanSumber(w.asal, { id: 1, dibayar: '2026-12-01 05:00:00' }); // sebelum disambungkan
  pesanSumber(w.asal, { id: 2 });
  pesanSumber(w.asal, { id: 3, status: 'OPEN_BILL' });
  w.tugas();
  w.tugas();

  const daftar = w.db.prepare('SELECT * FROM pesanan').all();
  assert.equal(daftar.length, 1);
  const p = daftar[0];
  assert.deepEqual([p.outlet, p.nomor, p.nama, p.status, p.metode, p.kanal], ['BNJ', 2, 'Meja 5', 'DIAMBIL', 'WAITER', 'KASIR']);
  assert.deepEqual([p.subtotal, p.pajak, p.total], [110000, 11000, 121000]);
  assert.deepEqual([p.tanggal, p.tanggal_ambil, p.jam_ambil], ['2026-12-06', '2026-12-06', '11:30']);
  assert.equal(w.db.prepare('SELECT nama FROM pesanan_item').get().nama, 'Sate Ayam (1 porsi)');
  assert.equal(sisa(), 48);

  // Yang tadinya belum dibayar masuk sesudah lunas
  w.asal.prepare("UPDATE pesanan SET status = 'SELESAI', total_dibayar = grand_total, paid_at = '2026-12-06 04:59:00' WHERE id = 3").run();
  w.tugas();
  assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM pesanan').get().n, 2);
  assert.equal(sisa(), 46);
});

test('perubahan sesudah lunas ikut: item diganti, lalu dibatalkan', (t) => {
  const w = siapkan(t);
  const sisa = pasangResep(w);
  pesanSumber(w.asal, { id: 1 });
  w.tugas();
  assert.equal(sisa(), 48);

  w.asal.prepare("UPDATE pesanan_item SET varian_sku = 'sate_ayam__setengah', qty = 1, harga_satuan_snapshot = 30000").run();
  // Seperti aslinya: tagihan dihitung ulang, uang yang pernah diterima tidak diubah
  w.asal.prepare('UPDATE pesanan SET subtotal = 30000, ppn = 3000, grand_total = 33000').run();
  w.tugas();
  assert.deepEqual(w.db.prepare('SELECT subtotal, pajak, total FROM pesanan').get(), { subtotal: 30000, pajak: 3000, total: 33000 });
  assert.equal(sisa(), 49.5);

  w.asal.prepare("UPDATE pesanan SET status = 'DIBATALKAN'").run();
  w.tugas();
  assert.equal(w.db.prepare('SELECT status FROM pesanan').get().status, 'BATAL');
  assert.equal(sisa(), 50);
});

test('menu yang belum diimpor tetap terhitung, dan sumber yang rusak tidak menghentikan tugas lain', (t) => {
  const w = siapkan(t);
  pesanSumber(w.asal, { id: 1, item: [['menu_baru', 'menu_baru', 'Menu Baru', 1, 20000]] });
  w.tugas();
  assert.deepEqual(w.db.prepare('SELECT menu_id, nama FROM pesanan_item').get(), { menu_id: 'menu_baru', nama: 'Menu Baru' });

  w.asal.exec('ALTER TABLE pesanan RENAME TO pesanan_x');
  const asli = console.error;
  let pesan = '';
  console.error = (...x) => { pesan += x.join(' '); };
  t.after(() => { console.error = asli; });
  assert.doesNotThrow(() => w.tugas());
  assert.match(pesan, /Sumber penjualan/);
  assert.match(w.app.sumber.galat(), /pesanan/);
});

test('rekap dan laporan memakai nama resto, tanpa bagian chat customer', async (t) => {
  const w = siapkan(t);
  pesanSumber(w.asal, { id: 1 });
  w.tugas();
  const rekap = await w.kirim(PUSAT, 'rekap');
  assert.match(rekap, /Rp121\.000/);
  assert.match(rekap, /1 pesanan lunas/);
  const l = buatLaporan(w.app.toko).buat('harian');
  assert.match(l.teks, /Laporan Warung Uji & Kopi/);
  assert.equal(l.nama, 'warung-uji-kopi-harian-2026-12-06.md');
  assert.doesNotMatch(l.teks, /Roscik|## Komplain|Pelanggan WhatsApp/);
  assert.match(l.teks, /## Menu terlaris[\s\S]*Sate Ayam \(1 porsi\)/);
});

test('web: nama resto, menu chat disembunyikan, komplain dan rekomendasi hanya dibaca, layar outlet hanya bahan', async (t) => {
  const w = siapkan(t, { env: { WEB_PASSWORD: PASSWORD } });
  pesanSumber(w.asal, { id: 1 });
  w.tugas();
  const server = buatWeb({ toko: w.app.toko, pusat: w.app.pusat, dataOutlet: w.app.dataOutlet, config: w.config, sumber: w.app.sumber, llmKonsul: null });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); server.closeAllConnections(); });
  const dasar = `http://127.0.0.1:${server.address().port}`;
  const minta = (url, cookie, isi) => fetch(dasar + url, { redirect: 'manual', headers: { cookie }, ...(isi ? { method: 'POST', body: new URLSearchParams(isi) } : {}) });

  const owner = (await minta('/login', '', { password: PASSWORD })).headers.get('set-cookie').split(';')[0];
  const id = w.db.prepare('SELECT id FROM pesanan').get().id;
  for (const url of ['/', '/cabang', '/outlet?kode=BNJ', '/transaksi', `/transaksi/detail?id=${id}`, '/analitik', '/komplain', '/rating', '/stok', '/resep', '/biaya', '/laba', '/laporan', '/kelola', '/kelola/edit?kode=BNJ']) {
    const res = await minta(url, owner);
    assert.equal(res.status, 200, url);
    const html = await res.text();
    assert.match(html, /Warung Uji &amp; Kopi/, url);
    assert.doesNotMatch(html, /Roscik|Ros<b>|href="\/(chat|kiriman)[?"/]/, url);
    if (url !== '/komplain' && url !== '/rating') assert.match(html, /href="\/komplain"[^>]*>Komplain/, url);
  }
  assert.match(await (await minta('/', owner)).text(), /Penjualan ditarik dari bot pemesanan/);

  const csrf = /name="csrf" value="([a-f0-9]+)"/.exec(await (await minta('/kelola/edit?kode=BNJ', owner)).text())[1];
  await minta('/kelola/pin', owner, { csrf, kode: 'BNJ', pin: '482913' });
  const masuk = await minta('/s/BNJ/masuk', '', { pin: '482913' });
  assert.equal(masuk.headers.get('location'), '/s/BNJ/bahan');
  const kru = masuk.headers.get('set-cookie').split(';')[0];
  const layar = await (await minta('/s/BNJ/bahan', kru)).text();
  assert.doesNotMatch(layar, /\/s\/BNJ\/(jual|dapur|pesanan)"/);
  for (const url of ['/s/BNJ/jual', '/s/BNJ/dapur', '/s/BNJ/pesanan']) assert.equal((await minta(url, kru)).status, 404, url);

  // Edit nomor Kasir & Dapur bot pemesanan langsung dari halaman /kelola/edit
  assert.match(await (await minta('/kelola/edit?kode=BNJ', owner)).text(), /name="versi_staf" value="[a-f0-9]{16}"/);
  const simpanStaf = await minta('/kelola/staf-bot', owner, {
    csrf, kode: 'BNJ',
    kasir_bot: '081234567890 Kasir 1\n081299998888 Kasir 2',
    dapur_bot: '081355556666 Dapur',
  });
  assert.equal(simpanStaf.status, 303);
  assert.equal(simpanStaf.headers.get('location'), '/kelola/edit?kode=BNJ&ok=staf');
  const ops = w.asal.prepare('SELECT jid, nama, is_utama, role FROM operators ORDER BY is_utama DESC, role DESC, jid').all();
  assert.deepEqual(ops, [
    { jid: '6281234567890@s.whatsapp.net', nama: 'Kasir 1', is_utama: 1, role: 'kasir' },
    { jid: '6281299998888@s.whatsapp.net', nama: 'Kasir 2', is_utama: 0, role: 'kasir' },
    { jid: '6281355556666@s.whatsapp.net', nama: 'Dapur', is_utama: 0, role: 'dapur' },
  ]);
  const tolakDobel = await minta('/kelola/staf-bot', owner, {
    csrf, kode: 'BNJ', kasir_bot: '081234567890', dapur_bot: '081234567890',
  });
  assert.equal(tolakDobel.status, 400);
});

test('bridge lokal: terima chat manager/pusat, tolak customer dan token salah', async (t) => {
  const SECRET = 'rahasia-bridge-uji-123';
  const w = siapkan(t, { env: { WEB_PASSWORD: PASSWORD, WA_BRIDGE_URL: 'http://127.0.0.1:3199', WA_BRIDGE_SECRET: SECRET } });
  const server = buatWeb({ toko: w.app.toko, pusat: w.app.pusat, dataOutlet: w.app.dataOutlet, config: w.config, sumber: w.app.sumber, app: w.app, llmKonsul: null });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); server.closeAllConnections(); });
  const dasar = `http://127.0.0.1:${server.address().port}`;
  const kirimBridge = (body, secret = SECRET) => fetch(`${dasar}/_bridge/masuk`, {
    method: 'POST',
    headers: { 'x-bridge-secret': secret, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

  assert.equal((await kirimBridge({ jid: MANAGER, teks: 'biaya' }, 'salah')).status, 403);
  const cust = await (await kirimBridge({ jid: CUST, teks: 'pesan sate' })).json();
  assert.equal(cust.ditangani, false);

  // Dual-role (Kasir + Manager): perintah kasir lolos ke Kang Bawor, perintah biaya masuk back office
  const dualKasir = await (await kirimBridge({ jid: MANAGER, teks: 'lunas pesanan 3', hanyaJikaPerintahBackOffice: true })).json();
  assert.equal(dualKasir.ditangani, false);
  const dualBiaya = await (await kirimBridge({ jid: MANAGER, teks: 'biaya', hanyaJikaPerintahBackOffice: true })).json();
  assert.equal(dualBiaya.ditangani, true);
  await new Promise((r) => setTimeout(r, 50));
  const out = w.db.prepare('SELECT teks FROM outbox WHERE tujuan = ?').all(MANAGER).map((x) => x.teks).join('\n');
  assert.match(out, /foto notanya/i);
});

test('bridge dual-role: perintah bot pemesanan tidak diambil back office, biaya dan omzet tetap', async (t) => {
  const w = siapkan(t);
  const layak = (pengirim, teks, perintahBotPemesanan, media = null) => w.app.layakBridge(
    { jid: pengirim, teks, media, perintahBotPemesanan }, { hanyaPerintah: true },
  );

  // Owner: "rekap" milik bot pemesanan; "omzet" dan "rekap <outlet>" milik back office
  assert.equal(layak(PUSAT, 'rekap', true), false);
  assert.equal(layak(PUSAT, 'rekap kemarin', true), false);
  assert.equal(layak(PUSAT, 'omzet', false), true);
  assert.equal(layak(PUSAT, 'rekap BNJ', false), true);
  assert.equal(layak(PUSAT, 'halo', false), false);
  assert.match(await w.kirim(PUSAT, 'omzet'), /Penjualan tercatat/);
  assert.match(await w.kirim(PUSAT, 'omzet bnj'), /Warung Uji & Kopi\*\nOmzet/);

  // Manager yang sedang mengisi biaya: perintah kasir tetap lolos ke bot pemesanan
  assert.equal(layak(MANAGER, 'biaya', false), true);
  assert.equal(layak(MANAGER, 'mendoan habis', true), false);
  await w.kirim(MANAGER, 'biaya');
  assert.equal(layak(MANAGER, 'mendoan habis', true), false);
  assert.equal(layak(MANAGER, 'tunggakan 3 lunas', true), false);
  assert.equal(layak(MANAGER, 'rekap', true), false);
  assert.equal(layak(MANAGER, '', false, 'gambar'), true);
  await w.kirim(MANAGER, '', { media: 'gambar', gambar: 'nota.jpg' });
  await w.banyak(MANAGER, '3', '25000');
  // Langkah keterangan diketik bebas: "gas habis" jadi keterangan, perintah yang jelas tetap lolos
  assert.equal(layak(MANAGER, 'gas habis', true), true);
  assert.equal(layak(MANAGER, 'beli gas 3 tabung', false), true);
  assert.equal(layak(MANAGER, 'lunas meja 5', true), false);

  // Bot pemesanan versi lama (tanpa tanda): tebakan lama tetap dipakai
  assert.equal(w.app.layakBridge({ jid: PUSAT, teks: 'rekap' }, { hanyaPerintah: true }), true);
  assert.equal(w.app.layakBridge({ jid: MANAGER, teks: 'lunas meja 5' }, { hanyaPerintah: true }), false);
});

// Web back office dengan bridge aktif, dipanggil seperti bot pemesanan di mesin yang sama
const SECRET_BRIDGE = 'rahasia-bridge-uji-123';
async function webBridge(t) {
  const w = siapkan(t, { env: { WEB_PASSWORD: PASSWORD, WA_BRIDGE_URL: 'http://127.0.0.1:3199', WA_BRIDGE_SECRET: SECRET_BRIDGE } });
  const server = buatWeb({ toko: w.app.toko, pusat: w.app.pusat, dataOutlet: w.app.dataOutlet, config: w.config, sumber: w.app.sumber, app: w.app, llmKonsul: null });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); server.closeAllConnections(); });
  const dasar = `http://127.0.0.1:${server.address().port}`;
  const minta = (jalur, { secret = SECRET_BRIDGE, header = {}, body } = {}) => fetch(`${dasar}${jalur}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'x-bridge-secret': secret, 'content-type': 'application/json', ...header },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { w, minta };
}

test('bridge lokal: permintaan lewat reverse proxy ditolak, tebakan secret dibatasi', async (t) => {
  const { minta } = await webBridge(t);
  const masuk = (opsi) => minta('/_bridge/masuk', { body: { jid: PUSAT, teks: 'halo' }, ...opsi });

  // Lewat Caddy/Nginx alamatnya juga 127.0.0.1: header proxy yang membedakan, secret benar pun ditolak
  assert.equal((await masuk({ header: { 'x-forwarded-for': '203.0.113.9' } })).status, 404);
  assert.equal((await masuk({ header: { 'x-real-ip': '203.0.113.9' } })).status, 404);
  assert.equal((await masuk({ header: { forwarded: 'for=203.0.113.9' } })).status, 404);
  assert.equal((await masuk()).status, 200);

  for (let i = 0; i < 10; i++) assert.equal((await masuk({ secret: `salah-${i}` })).status, 403);
  // Terkunci: selama 15 menit secret yang benar pun ditolak, supaya tidak bisa ditebak terus
  assert.equal((await masuk()).status, 429);
});

test('staf bot: simpan hanya mengubah yang berubah, halaman yang sudah basi ditolak', (t) => {
  const w = siapkan(t);
  w.asal.prepare(`INSERT INTO operators (jid, nama, is_utama, role, created_at)
    VALUES ('6281234567890@s.whatsapp.net', 'Kasir 1', 1, 'kasir', '2026-01-01 00:00:00')`).run();
  const awal = w.app.sumber.bacaStaf();
  assert.deepEqual([awal.kasir, awal.dapur], [['081234567890 Kasir 1'], []]);

  // Halaman sudah dibuka, lalu ada kasir baru yang ditambah lewat WhatsApp bot pemesanan
  w.asal.prepare("INSERT INTO operators (jid, is_utama, role) VALUES ('6281299998888@s.whatsapp.net', 0, 'kasir')").run();
  const basi = w.app.sumber.simpanStaf({ kasirTeks: '081234567890 Kasir 1', dapurTeks: '081355556666 Dapur', versi: awal.versi });
  assert.match(basi.galat[0], /sudah berubah/);
  assert.equal(w.asal.prepare('SELECT COUNT(*) AS n FROM operators').get().n, 2);

  const kini = w.app.sumber.bacaStaf();
  assert.notEqual(kini.versi, awal.versi);
  const ok = w.app.sumber.simpanStaf({ kasirTeks: '081234567890 Kasir Satu', dapurTeks: '081355556666 Dapur', versi: kini.versi });
  assert.equal(ok.ok, true);
  const ops = w.asal.prepare('SELECT jid, nama, is_utama, role, created_at FROM operators ORDER BY jid').all();
  assert.deepEqual(ops.map((o) => [o.jid, o.nama, o.is_utama, o.role]), [
    ['6281234567890@s.whatsapp.net', 'Kasir Satu', 1, 'kasir'],
    ['6281355556666@s.whatsapp.net', 'Dapur', 0, 'dapur'],
  ]);
  // Baris lama diubah di tempat, bukan dihapus lalu dibuat ulang
  assert.equal(ops[0].created_at, '2026-01-01 00:00:00');
});

test('bridge lokal: daftar nomor manager dan pusat untuk bot pemesanan', async (t) => {
  const { minta } = await webBridge(t);
  const res = await minta('/_bridge/staf');
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).nomor.sort(), ['628222000001', '628333000001']);
  assert.equal((await minta('/_bridge/staf', { secret: 'salah' })).status, 403);
  assert.equal((await minta('/_bridge/staf', { header: { 'x-forwarded-for': '203.0.113.9' } })).status, 404);
});


// Tabel yang dibaca untuk penilaian dan komplain. Bot pemesanan lama tidak punya ketiganya.
function tambahTabelUlasan(db) {
  db.exec(`ALTER TABLE pesanan ADD COLUMN customer_jid TEXT;
    CREATE TABLE kunjungan (id INTEGER PRIMARY KEY AUTOINCREMENT, customer_jid TEXT, nomor_meja TEXT, mulai_at TEXT, status TEXT, rating TEXT, alasan TEXT, selesai_at TEXT);
    CREATE TABLE komplain_customer (id INTEGER PRIMARY KEY AUTOINCREMENT, customer_jid TEXT, nomor_meja TEXT, pesanan_id INTEGER, teks TEXT, created_at TEXT, selesai_at TEXT);`);
}
const pelanggan = (db, id, nomor) => db.prepare('UPDATE pesanan SET customer_jid = ? WHERE id = ?').run(`${nomor}@s.whatsapp.net`, id);
const kunjungan = (db, nomor, rating, alasan, { mulai = '2026-12-06 04:00:00', selesai = '2026-12-06T04:50:00.000Z' } = {}) => db.prepare(
  "INSERT INTO kunjungan (customer_jid, nomor_meja, mulai_at, status, rating, alasan, selesai_at) VALUES (?, '5', ?, 'SELESAI', ?, ?, ?)",
).run(`${nomor}@s.whatsapp.net`, mulai, rating, alasan, selesai);

test('penilaian dan komplain ditarik dari sumber tanpa nomor customer, dan mengikuti perubahan di sana', (t) => {
  const w = siapkan(t);
  tambahTabelUlasan(w.asal);
  for (const [id, nomor] of [[1, '628700000001'], [2, '628700000002'], [3, '628700000003']]) {
    pesanSumber(w.asal, { id, dibayar: `2026-12-06 04:${10 + id}:00` });
    pelanggan(w.asal, id, nomor);
  }
  kunjungan(w.asal, '628700000001', 'TIDAK', 'Makanannya lama keluar');
  kunjungan(w.asal, '628700000002', 'RECOMMENDED', null, { selesai: '2026-12-06 04:55:00' }); // waktu bentuk lain di sumber
  kunjungan(w.asal, '628700000003', '2', null); // data lama: 1-2 tidak recommended
  kunjungan(w.asal, '628799999999', 'RECOMMENDED', null); // tidak punya pesanan lunas: dilewati
  kunjungan(w.asal, '628700000001', '', null); // belum menilai: dilewati
  w.asal.prepare("INSERT INTO komplain_customer (customer_jid, nomor_meja, pesanan_id, teks, created_at) VALUES ('628700000001@s.whatsapp.net', '5', 1, 'Meja 5 bilang makanannya belum datang sudah 40 menit', '2026-12-06 04:20:00')").run();
  w.asal.prepare("INSERT INTO komplain_customer (customer_jid, nomor_meja, pesanan_id, teks, created_at, selesai_at) VALUES ('628700000002@s.whatsapp.net', NULL, NULL, 'Tanya parkir', '2026-12-06T04:30:00.000Z', '2026-12-06T04:40:00.000Z')").run();
  w.tugas();
  w.tugas(); // ditarik dua kali, hasilnya sama

  const idPesanan = (nomor) => w.db.prepare('SELECT id FROM pesanan WHERE nomor = ?').get(nomor).id;
  const rating = w.db.prepare('SELECT pesanan_id, outlet, jid, rekomendasi, ulasan, tanggal FROM rating ORDER BY pesanan_id').all();
  assert.deepEqual(rating, [
    { pesanan_id: idPesanan(1), outlet: 'BNJ', jid: 'kasir', rekomendasi: 0, ulasan: 'Makanannya lama keluar', tanggal: '2026-12-06' },
    { pesanan_id: idPesanan(2), outlet: 'BNJ', jid: 'kasir', rekomendasi: 1, ulasan: null, tanggal: '2026-12-06' },
    { pesanan_id: idPesanan(3), outlet: 'BNJ', jid: 'kasir', rekomendasi: 0, ulasan: null, tanggal: '2026-12-06' },
  ]);

  const komplain = w.db.prepare('SELECT jid, nama, outlet, pesanan_id, teks, dibuat_at, tanggal, selesai_at FROM komplain ORDER BY id').all();
  assert.deepEqual(komplain, [
    { jid: 'kasir', nama: 'Meja 5', outlet: 'BNJ', pesanan_id: idPesanan(1), teks: 'Meja 5 bilang makanannya belum datang sudah 40 menit', dibuat_at: '2026-12-06T04:20:00.000Z', tanggal: '2026-12-06', selesai_at: null },
    { jid: 'kasir', nama: 'Tanpa meja', outlet: 'BNJ', pesanan_id: null, teks: 'Tanya parkir', dibuat_at: '2026-12-06T04:30:00.000Z', tanggal: '2026-12-06', selesai_at: '2026-12-06T04:40:00.000Z' },
  ]);
  assert.doesNotMatch(JSON.stringify([rating, komplain]), /62870/, 'nomor customer tidak ikut disalin');

  // Kasir menutup komplain, customer mengubah penilaiannya, dan alasannya diisi sesudahnya
  w.asal.prepare("UPDATE komplain_customer SET selesai_at = '2026-12-06 04:35:00' WHERE id = 1").run();
  w.asal.prepare("UPDATE kunjungan SET alasan = 'Kopinya kurang panas' WHERE customer_jid = '628700000001@s.whatsapp.net' AND rating = 'TIDAK'").run();
  w.asal.prepare("UPDATE kunjungan SET rating = 'TIDAK', alasan = 'Pelayanannya kurang ramah' WHERE customer_jid = '628700000002@s.whatsapp.net'").run();
  w.tugas();
  assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM komplain').get().n, 2);
  assert.equal(w.db.prepare('SELECT selesai_at FROM komplain WHERE id = 1').get().selesai_at, '2026-12-06T04:35:00.000Z');
  assert.deepEqual(w.db.prepare('SELECT rekomendasi, ulasan FROM rating ORDER BY pesanan_id').all(), [
    { rekomendasi: 0, ulasan: 'Kopinya kurang panas' }, { rekomendasi: 0, ulasan: 'Pelayanannya kurang ramah' }, { rekomendasi: 0, ulasan: null },
  ]);
});

test('sumber tanpa tabel kunjungan dan komplain tetap bisa ditarik penjualannya', (t) => {
  const w = siapkan(t);
  pesanSumber(w.asal, { id: 1 });
  w.tugas();
  assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM pesanan').get().n, 1);
  assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM rating').get().n + w.db.prepare('SELECT COUNT(*) AS n FROM komplain').get().n, 0);
  assert.equal(w.app.sumber.galat(), null);
});

test('web komplain dan rekomendasi: dibaca saja, tanpa nomor, balas dan tutup ditolak', async (t) => {
  const w = siapkan(t, { env: { WEB_PASSWORD: PASSWORD } });
  tambahTabelUlasan(w.asal);
  pesanSumber(w.asal, { id: 1 });
  pelanggan(w.asal, 1, '628700000001');
  kunjungan(w.asal, '628700000001', 'TIDAK', 'Makanannya lama keluar');
  w.asal.prepare("INSERT INTO komplain_customer (customer_jid, nomor_meja, pesanan_id, teks, created_at) VALUES ('628700000001@s.whatsapp.net', '5', 1, 'Meja 5 bilang makanannya belum datang', '2026-12-06 04:20:00')").run();
  w.tugas();

  const server = buatWeb({ toko: w.app.toko, pusat: w.app.pusat, dataOutlet: w.app.dataOutlet, config: w.config, sumber: w.app.sumber, app: w.app, llmKonsul: null });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); server.closeAllConnections(); });
  const dasar = `http://127.0.0.1:${server.address().port}`;
  const minta = (url, cookie, isi) => fetch(dasar + url, { redirect: 'manual', headers: { cookie }, ...(isi ? { method: 'POST', body: new URLSearchParams(isi) } : {}) });
  const owner = (await minta('/login', '', { password: PASSWORD })).headers.get('set-cookie').split(';')[0];

  const halamanKomplain = await (await minta('/komplain', owner)).text();
  assert.match(halamanKomplain, /Komplain terbuka \(1\)/);
  assert.match(halamanKomplain, /Meja 5 bilang makanannya belum datang/);
  assert.match(halamanKomplain, /hanya untuk dibaca/);
  assert.match(halamanKomplain, /<span class="lencana">1<\/span>/, 'lencana komplain terbuka di menu');
  assert.doesNotMatch(halamanKomplain, /action="\/komplain\/(balas|selesai)"|62870|0870/);

  const halamanRating = await (await minta('/rating', owner)).text();
  assert.match(halamanRating, /Alasan tidak recommended/);
  assert.match(halamanRating, /Makanannya lama keluar/);

  const dashboard = await (await minta('/', owner)).text();
  assert.match(dashboard, /Komplain terbuka/);
  assert.match(dashboard, /1 penilaian/);

  // Balas dan tutup lewat web tidak berlaku di sini
  const csrf = /name="csrf" value="([a-f0-9]+)"/.exec(await (await minta('/kelola/edit?kode=BNJ', owner)).text())[1];
  const keluar = w.db.prepare('SELECT COUNT(*) AS n FROM outbox').get().n;
  await minta('/komplain/balas', owner, { csrf, id: '1', pesan: 'Maaf ya' });
  await minta('/komplain/selesai', owner, { csrf, id: '1' });
  assert.equal(w.db.prepare('SELECT selesai_at FROM komplain WHERE id = 1').get().selesai_at, null);
  assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM outbox').get().n, keluar);

  // Begitu juga lewat WhatsApp owner: daftar boleh dibaca, balas dan tutup dijelaskan kenapa tidak bisa
  assert.match(await w.kirim(PUSAT, 'komplain'), /belum datang/);
  assert.match(await w.kirim(PUSAT, 'selesai 1'), /hanya untuk dibaca/);
  assert.match(await w.kirim(PUSAT, 'balas 1 maaf ya'), /hanya untuk dibaca/);
  assert.equal(w.db.prepare('SELECT selesai_at FROM komplain WHERE id = 1').get().selesai_at, null);
});


test('manager (kepala cabang) bot pemesanan: disimpan terpisah dari kasir, tidak hilang saat form lama disimpan', (t) => {
  const w = siapkan(t);
  w.asal.exec("INSERT INTO operators (jid, nama, is_utama, role) VALUES ('6281200000001@s.whatsapp.net', 'Utama', 1, 'kasir')");
  const ok = w.app.sumber.simpanStaf({ kasirTeks: '081200000001 Utama', dapurTeks: '', managerTeks: '081277778888 Bu Rina' });
  assert.equal(ok.ok, true);
  assert.deepEqual(w.asal.prepare('SELECT jid, nama, role FROM operators ORDER BY is_utama DESC, jid').all(), [
    { jid: '6281200000001@s.whatsapp.net', nama: 'Utama', role: 'kasir' },
    { jid: '6281277778888@s.whatsapp.net', nama: 'Bu Rina', role: 'manager' },
  ]);
  const baca = w.app.sumber.bacaStaf();
  assert.deepEqual([baca.kasir, baca.dapur, baca.manager], [['0812-00000001 Utama'.replace('-', '')], [], ['081277778888 Bu Rina']]);

  // Form tanpa kotak manager (halaman lama): manager dibiarkan
  assert.equal(w.app.sumber.simpanStaf({ kasirTeks: '081200000001 Utama', dapurTeks: '' }).ok, true);
  assert.equal(w.asal.prepare("SELECT COUNT(*) AS n FROM operators WHERE role = 'manager'").get().n, 1);

  // Nomor manager tidak boleh merangkap kasir, baik dari form baru maupun yang sudah tersimpan
  assert.match(w.app.sumber.simpanStaf({ kasirTeks: '081200000001\n081277778888', dapurTeks: '', managerTeks: '081277778888' }).galat.join(' '), /dobel/i);
  assert.match(w.app.sumber.simpanStaf({ kasirTeks: '081200000001\n081277778888', dapurTeks: '' }).galat.join(' '), /dobel/i);

  // Dikosongkan dari form baru
  assert.equal(w.app.sumber.simpanStaf({ kasirTeks: '081200000001', dapurTeks: '', managerTeks: '' }).ok, true);
  assert.equal(w.asal.prepare("SELECT COUNT(*) AS n FROM operators WHERE role = 'manager'").get().n, 0);
});

test('laporan manager di komplain ikut ditarik dan tampil di halaman komplain', async (t) => {
  const w = siapkan(t, { env: { WEB_PASSWORD: PASSWORD } });
  tambahTabelUlasan(w.asal);
  w.asal.exec('ALTER TABLE komplain_customer ADD COLUMN catatan_manager TEXT');
  pesanSumber(w.asal, { id: 1 });
  w.asal.prepare("INSERT INTO komplain_customer (customer_jid, nomor_meja, pesanan_id, teks, created_at) VALUES ('628700000001@s.whatsapp.net', '5', 1, 'Meja 5 minta digratiskan', '2026-12-06 04:20:00')").run();
  w.tugas();
  assert.equal(w.db.prepare('SELECT catatan FROM komplain').get().catatan, null);

  w.asal.prepare("UPDATE komplain_customer SET catatan_manager = 'Sudah minta maaf, menunggu keputusan owner soal gratis.'").run();
  w.tugas();
  assert.match(w.db.prepare('SELECT catatan FROM komplain').get().catatan, /menunggu keputusan owner/);

  const server = buatWeb({ toko: w.app.toko, pusat: w.app.pusat, dataOutlet: w.app.dataOutlet, config: w.config, sumber: w.app.sumber, app: w.app, llmKonsul: null });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); server.closeAllConnections(); });
  const dasar = `http://127.0.0.1:${server.address().port}`;
  const owner = (await fetch(`${dasar}/login`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ password: PASSWORD }) })).headers.get('set-cookie').split(';')[0];
  const halaman = await (await fetch(`${dasar}/komplain`, { headers: { cookie: owner } })).text();
  assert.match(halaman, /Laporan manager:<\/b> Sudah minta maaf, menunggu keputusan owner soal gratis\./);
});
