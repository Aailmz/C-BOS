const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { buatWeb } = require('../src/web/server');
const { muatConfig } = require('../src/config');
const { buat, CUST, KASIR1 } = require('./bantu');

const PASSWORD = 'rahasia-sekali-123';

async function siapkan(t) {
  const aplikasi = buat({ env: { WEB_PASSWORD: PASSWORD, PUSAT: '' } });
  const server = buatWeb({ toko: aplikasi.app.toko, pusat: aplikasi.app.pusat, dataOutlet: aplikasi.app.dataOutlet, config: aplikasi.config });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); server.closeAllConnections(); });
  const dasar = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';

  const minta = (url, opsi = {}) => fetch(dasar + url, { redirect: 'manual', ...opsi, headers: { cookie, ...opsi.headers } });
  const kirimForm = (url, isi) => minta(url, { method: 'POST', body: new URLSearchParams(isi) });
  async function masuk(password = PASSWORD) {
    const res = await kirimForm('/login', { password });
    cookie = res.headers.get('set-cookie')?.split(';')[0] || '';
    return res;
  }
  const halaman = async (url) => (await minta(url)).text();
  const csrf = async () => /name="csrf" value="([a-f0-9]+)"/.exec(await halaman('/'))[1];

  return { ...aplikasi, minta, kirimForm, masuk, halaman, csrf };
}

test('semua halaman terkunci tanpa login', async (t) => {
  const w = await siapkan(t);
  for (const url of ['/', '/komplain', '/rating', '/outlet?kode=CTH1', '/komplain/foto?id=1']) {
    const res = await w.minta(url);
    assert.equal(res.status, 303, url);
    assert.equal(res.headers.get('location'), '/login');
  }
});

test('password salah ditolak dan percobaan berulang dikunci', async (t) => {
  const w = await siapkan(t);
  for (let i = 0; i < 5; i++) assert.equal((await w.masuk('salah')).status, 401);
  assert.equal((await w.masuk()).status, 429);
});

test('password pendek ditolak saat start', () => {
  assert.throws(() => muatConfig({ WEB_PASSWORD: 'pendek' }), /minimal 10/);
  assert.equal(muatConfig({}).web, null);
});

test('ringkasan menampilkan pesanan, dan isi dari customer di-escape', async (t) => {
  const w = await siapkan(t);
  await w.pesan();
  await w.kirim(KASIR1, 'lunas 1');
  await w.kirim(CUST, 'komplain');
  await w.kirim(CUST, '<script>alert(1)</script>');
  const res = await w.masuk();
  assert.match(res.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);

  assert.match(await w.halaman('/'), /Rp30\.000/);
  assert.match(await w.halaman('/outlet?kode=CTH1'), /#001/);
  const komplain = await w.halaman('/komplain');
  assert.match(komplain, /&lt;script&gt;/);
  assert.doesNotMatch(komplain, /<script>/);
});

test('balas dan tutup komplain butuh token, balasan terkirim ke customer', async (t) => {
  const w = await siapkan(t);
  await w.siap;
  await w.banyak(CUST, 'komplain', 'pesanan saya salah');
  await w.masuk();

  assert.equal((await w.kirimForm('/komplain/balas', { id: 1, pesan: 'hai', csrf: 'palsu' })).status, 403);
  const csrf = await w.csrf();
  const antrean = () => w.db.prepare('SELECT teks FROM outbox WHERE tujuan = ? ORDER BY id DESC LIMIT 1').get(CUST).teks;
  assert.equal((await w.kirimForm('/komplain/balas', { id: 1, pesan: 'Mohon maaf ya', csrf })).status, 303);
  assert.match(antrean(), /Kantor pusat Roscik: Mohon maaf ya/);
  assert.match(await w.halaman('/komplain'), /Dibalas .*Mohon maaf ya/);

  await w.kirimForm('/komplain/selesai', { id: 1, csrf });
  assert.match(await w.halaman('/komplain'), /Komplain terbuka \(0\)/);
});

test('peringatan refund tampil di web walau tidak ada nomor pusat', async (t) => {
  const w = await siapkan(t);
  await w.pesan();
  await w.kirim(KASIR1, 'lunas 1');
  await w.kirim(KASIR1, 'batal 1 ayam gosong');
  await w.masuk();
  assert.match(await w.halaman('/'), /Perlu perhatian \(1\)[\s\S]*ayam gosong/);
  await w.kirimForm('/peringatan/baca', { id: 1, csrf: await w.csrf() });
  assert.doesNotMatch(await w.halaman('/'), /Perlu perhatian/);
});

test('foto komplain hanya dibaca dari folder bukti', async (t) => {
  const w = await siapkan(t);
  await w.siap;
  await w.kirim(CUST, 'komplain');
  const luar = path.join(os.tmpdir(), `rahasia-${process.pid}.txt`);
  fs.writeFileSync(luar, 'jangan terbaca');
  t.after(() => fs.rmSync(luar, { force: true }));
  await w.kirim(CUST, 'ini', { media: 'gambar', gambar: luar });
  await w.masuk();
  assert.equal((await w.minta('/komplain/foto?id=1')).status, 404);
});

test('keluar mengakhiri sesi', async (t) => {
  const w = await siapkan(t);
  await w.masuk();
  const csrf = await w.csrf();
  await w.kirimForm('/keluar', { csrf });
  assert.equal((await w.minta('/')).status, 303);
});
