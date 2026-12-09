// Mengelola outlet, nomor kasir, dan QR dari web pusat.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { buatWeb } = require('../src/web/server');
const { muatConfig } = require('../src/config');
const { buatApp } = require('../src/app');
const { buat, jid, CUST, KASIR1, PUSAT } = require('./bantu');

const PASSWORD = 'rahasia-sekali-123';
const KASIR_BARU = jid('6281999000111');
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('isi-qr\r\n--tiruan')]);

const BARU = {
  kode: 'bks9', nama: 'Outlet Galaxy', kota: 'Bekasi', area: 'Bekasi Selatan', alamat: 'Jl. Galaxy Raya 1',
  maps: 'https://maps.app.goo.gl/abc123', lat: '-6,26', lng: '106,97', kasir: '0819-9900-0111', aktif: '1',
};

async function siapkan(t, opsi = {}) {
  const w = buat({ env: { WEB_PASSWORD: PASSWORD }, ...opsi });
  w.config.dirQrUnggah = fs.mkdtempSync(path.join(os.tmpdir(), 'roscik-qr-'));
  const server = buatWeb({ toko: w.app.toko, pusat: w.app.pusat, dataOutlet: w.app.dataOutlet, config: w.config });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => {
    server.close();
    server.closeAllConnections();
    fs.rmSync(w.config.dirQrUnggah, { recursive: true, force: true });
  });
  const dasar = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  const minta = (url, o = {}) => fetch(dasar + url, { redirect: 'manual', ...o, headers: { cookie, ...o.headers } });
  const login = await minta('/login', { method: 'POST', body: new URLSearchParams({ password: PASSWORD }) });
  cookie = login.headers.get('set-cookie').split(';')[0];
  const halaman = async (url) => (await minta(url)).text();
  const csrf = /name="csrf" value="([a-f0-9]+)"/.exec(await halaman('/'))[1];
  const simpan = (isian) => minta('/kelola/simpan', { method: 'POST', body: new URLSearchParams({ csrf, ...isian }) });
  const unggah = (kode, isi, token = csrf) => {
    const form = new FormData();
    form.set('csrf', token);
    form.set('kode', kode);
    form.set('qr', new Blob([isi]), 'qr.png');
    return minta('/kelola/qr', { method: 'POST', body: form });
  };
  const semuaKe = (tujuan) => w.db.prepare('SELECT teks, gambar FROM outbox WHERE tujuan = ? ORDER BY id').all(tujuan);
  return { ...w, csrf, minta, halaman, simpan, unggah, semuaKe };
}

test('halaman kelola terkunci tanpa login', async (t) => {
  const w = await siapkan(t);
  for (const url of ['/kelola', '/kelola/edit', '/kelola/qr?kode=CTH1']) {
    const res = await w.minta(url, { headers: { cookie: '' } });
    assert.equal(res.status, 303, url);
  }
});

test('outlet baru dan nomor kasirnya langsung berlaku tanpa restart', async (t) => {
  const w = await siapkan(t);
  const sebelum = w.config.outlet.length;
  assert.equal(w.app.dataOutlet.dikelolaWeb(), false);

  const res = await w.simpan({ ...BARU, baru: '1' });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/kelola/edit?kode=BKS9&ok=simpan');
  // Data lama ikut dipindahkan, tidak ada yang hilang
  assert.equal(w.config.outlet.length, sebelum + 1);
  assert.equal(w.app.peran({ jid: KASIR1 }).outlet, 'CTH1');
  assert.deepEqual(w.app.peran({ jid: KASIR_BARU }), { jenis: 'kasir', outlet: 'BKS9' });
  assert.match(await w.kirim(KASIR_BARU, 'buka'), /Outlet Galaxy BUKA/);
  assert.equal(w.app.toko.outletTerima('BKS9'), true);
  assert.equal(w.app.toko.petaOutlet.get('BKS9').lat, -6.26);
  assert.match(w.semuaKe(KASIR_BARU)[0].teks, /terdaftar sebagai manager Outlet Galaxy/);
  assert.match(w.semuaKe(PUSAT).map((x) => x.teks).join('\n'), /Nomor manager Outlet Galaxy diubah/);
  // Pesan ke kasir tidak dicatat sebagai obrolan customer
  assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM riwayat WHERE jid = ?').get(KASIR_BARU).n, 0);
});

test('isian salah ditolak dan tidak mengubah apa pun', async (t) => {
  const w = await siapkan(t);
  const kasus = [
    [{ kode: 'CTH1' }, /sudah dipakai/],
    [{ kode: 'ada spasi' }, /Kode harus/],
    [{ maps: 'javascript:alert(1)' }, /https/],
    [{ kasir: '0822-2000-001' }, /sudah jadi manager outlet CTH1/],
    [{ kasir: '08333000001' }, /dipakai sebagai pusat/],
    [{ kasir: '123' }, /tidak valid/],
    [{ nama: '' }, /Nama wajib/],
    [{ lng: '' }, /dua-duanya/],
  ];
  for (const [ubah, pesan] of kasus) {
    const res = await w.simpan({ ...BARU, ...ubah, baru: '1' });
    assert.equal(res.status, 400, JSON.stringify(ubah));
    assert.match(await res.text(), pesan);
  }
  assert.equal(w.app.dataOutlet.dikelolaWeb(), false);
  assert.equal(w.config.outlet.some((o) => o.kode === 'BKS9'), false);
});

test('perubahan bertahan sesudah restart, mengalahkan file dan .env', async (t) => {
  const w = await siapkan(t);
  await w.simpan({ ...BARU, baru: '1' });
  const config = muatConfig({ KASIR: 'CTH1:08222000001' }, path.join(__dirname, 'data'));
  const ulang = buatApp({ db: w.db, config, ai: null, llm: null });
  assert.equal(ulang.peran({ jid: KASIR_BARU }).outlet, 'BKS9');
  assert.equal(config.outlet.find((o) => o.kode === 'BKS9').nama, 'Outlet Galaxy');
});

test('outlet nonaktif tidak ditawarkan dan tidak bisa dibuka; nomor yang dicabut kehilangan akses', async (t) => {
  const w = await siapkan(t);
  await w.siap;
  assert.equal(w.app.toko.outletTerima('CTH1'), true);
  const o = w.app.toko.petaOutlet.get('CTH1');
  await w.simpan({ kode: 'CTH1', nama: o.nama, kota: o.kota, area: o.area, alamat: o.alamat, kasir: '', baru: '0' });

  assert.equal(w.app.toko.outletTerima('CTH1'), false);
  assert.equal(w.app.toko.outletAktif().some((x) => x.kode === 'CTH1'), false);
  assert.equal(w.app.peran({ jid: KASIR1 }).jenis, 'customer');
  assert.match(w.semuaKe(KASIR1).at(-1).teks, /tidak lagi terdaftar/);

  await w.simpan({ kode: 'CTH1', nama: o.nama, kota: o.kota, area: o.area, alamat: o.alamat, kasir: '08222000001', baru: '0' });
  assert.match(await w.kirim(KASIR1, 'buka'), /dinonaktifkan/);
});

test('QR unggahan dipakai untuk pembayaran dan salinannya dikirim ke kasir', async (t) => {
  const w = await siapkan(t);
  const res = await w.unggah('CTH1', PNG);
  assert.equal(res.status, 303);
  const file = path.join(w.config.dirQrUnggah, 'CTH1.png');
  assert.deepEqual(fs.readFileSync(file), PNG);
  const keKasir = w.semuaKe(KASIR1).at(-1);
  assert.match(keKasir.teks, /QR pembayaran .* diganti/);
  assert.equal(keKasir.gambar, file);
  assert.equal(Buffer.from(await (await w.minta('/kelola/qr?kode=CTH1')).arrayBuffer()).equals(PNG), true);

  await w.pesan();
  assert.equal(w.semuaKe(CUST).filter((x) => x.gambar).at(-1).gambar, file);
});

test('unggahan yang bukan gambar, tanpa token, atau terlalu besar ditolak', async (t) => {
  const w = await siapkan(t);
  assert.equal((await w.unggah('CTH1', Buffer.from('<svg onload=alert(1)>'))).status, 400);
  assert.equal((await w.unggah('CTH1', PNG, 'salah')).status, 403);
  assert.equal((await w.unggah('TIDAKADA', PNG)).status, 404);
  assert.equal((await w.unggah('CTH1', Buffer.concat([PNG, Buffer.alloc(4 * 1024 * 1024)]))).status, 413);
  assert.deepEqual(fs.readdirSync(w.config.dirQrUnggah), []);
});

test('isian outlet di-escape di halaman', async (t) => {
  const w = await siapkan(t);
  await w.simpan({ ...BARU, nama: '<script>alert(1)</script>', baru: '1' });
  for (const url of ['/kelola', '/kelola/edit?kode=BKS9']) {
    const html = await w.halaman(url);
    assert.doesNotMatch(html, /<script>/, url);
    assert.match(html, /&lt;script&gt;/, url);
  }
});

test('pengaturan operasional (nomor owner, jam, laporan otomatis) langsung berlaku dan bertahan sesudah restart', async (t) => {
  const w = await siapkan(t);
  const htmlAwal = await w.halaman('/pengaturan');
  assert.match(htmlAwal, /Pengaturan operasional/);

  const body = new URLSearchParams();
  body.set('csrf', w.csrf);
  body.set('pusat', '08190000001\n628190000002');
  body.set('jam_buka', '09:00');
  body.set('last_order', '22:30');
  body.set('jam_tutup', '23:00');
  body.append('laporan', 'harian');
  body.append('laporan', 'bulanan');

  const res = await w.minta('/pengaturan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/pengaturan?ok=simpan');

  // Langsung berlaku tanpa restart
  assert.equal(w.config.pusat.has('628190000001'), true);
  assert.equal(w.config.pusat.has('628190000002'), true);
  assert.equal(w.app.peran({ jid: '628190000001@s.whatsapp.net' }).jenis, 'pusat');
  assert.equal(w.config.jam.buka, 9 * 60);
  assert.equal(w.config.jam.lastOrder, 22 * 60 + 30);
  assert.equal(w.config.jam.tutup, 23 * 60);
  assert.deepEqual([...w.config.laporanOtomatis].sort(), ['bulanan', 'harian']);

  // Bertahan sesudah restart, mengalahkan .env
  const configUlang = muatConfig({ KASIR: 'CTH1:08222000001', PUSAT: '08111111111' }, path.join(__dirname, 'data'));
  const ulang = buatApp({ db: w.db, config: configUlang, ai: null, llm: null });
  assert.equal(ulang.peran({ jid: '628190000001@s.whatsapp.net' }).jenis, 'pusat');
  assert.equal(configUlang.pusat.has('62811111111'), false);
  assert.equal(configUlang.jam.buka, 9 * 60);
  assert.deepEqual([...configUlang.laporanOtomatis].sort(), ['bulanan', 'harian']);
});

test('pengaturan operasional menolak nomor bentrok manager atau jam salah', async (t) => {
  const w = await siapkan(t);
  const res = await w.minta('/pengaturan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      csrf: w.csrf,
      pusat: '08222000001',
      jam_buka: '22:00',
      last_order: '21:00',
      jam_tutup: '23:00',
    }).toString(),
  });
  assert.equal(res.status, 400);
  const html = await res.text();
  assert.match(html, /sudah dipakai sebagai manager/);
  assert.match(html, /Urutan jam harus/);
});
