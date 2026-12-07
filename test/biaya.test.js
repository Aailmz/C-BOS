// Biaya cabang: dilaporkan manager lewat WhatsApp, disetujui owner lewat WhatsApp atau web.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { buatWeb } = require('../src/web/server');
const { bacaNominal } = require('../src/biaya');
const { buat, PUSAT, KASIR1 } = require('./bantu');

const PASSWORD = 'rahasia-sekali-123';

const semua = (w) => w.db.prepare('SELECT * FROM biaya ORDER BY id').all();
const foto = { media: 'gambar', gambar: 'nota.jpg' };

async function lapor(w, { nota = foto, kategori = '1', nominal = '150rb', keterangan = 'token listrik' } = {}) {
  await w.kirim(KASIR1, 'biaya');
  await w.kirim(KASIR1, '', nota);
  await w.kirim(KASIR1, kategori);
  await w.kirim(KASIR1, nominal);
  await w.kirim(KASIR1, keterangan);
  await w.kirim(KASIR1, 'ya');
}

test('nominal dibaca dari beberapa cara menulis, yang tidak jelas ditolak', () => {
  for (const [teks, hasil] of [['150000', 150000], ['150.000', 150000], ['Rp150rb', 150000], ['rp 1.250.000,-', 1250000], ['1,5 juta', 1500000], ['25k', 25000]]) {
    assert.equal(bacaNominal(teks), hasil, teks);
  }
  for (const teks of ['', 'seratus ribu', '0', '-5000', '150000 listrik', '2000 juta']) assert.equal(bacaNominal(teks), null, teks);
});

test('laporan dari outlet menunggu owner, lalu disetujui lewat WhatsApp pusat', async () => {
  const w = buat();
  await w.siap;
  await lapor(w);

  const [b] = semua(w);
  assert.deepEqual([b.outlet, b.kategori, b.nominal, b.keterangan, b.foto, b.status], ['CTH1', 'LISTRIK', 150000, 'token listrik', 'nota.jpg', 'MENUNGGU']);
  assert.match(w.balasan(PUSAT), /Biaya menunggu persetujuan[\s\S]*setuju 1/);
  assert.match(await w.kirim(PUSAT, 'biaya'), /#1 .*Listrik Rp150\.000/);

  assert.match(await w.kirim(PUSAT, 'setuju 1'), /Disetujui/);
  assert.equal(semua(w)[0].status, 'DISETUJUI');
  assert.match(w.balasan(KASIR1), /Biaya disetujui pusat/);
  assert.match(await w.kirim(PUSAT, 'tolak 1 telat'), /sudah diputuskan/);
});

test('penolakan membawa alasan ke pelapor', async () => {
  const w = buat();
  await w.siap;
  await lapor(w);
  await w.kirim(PUSAT, 'tolak 1 notanya buram');
  assert.deepEqual([semua(w)[0].status, semua(w)[0].alasan], ['DITOLAK', 'notanya buram']);
  assert.match(w.balasan(KASIR1), /ditolak pusat[\s\S]*notanya buram/);
});

test('perintah pesanan tetap jalan selagi mengisi, dan "batal" membuang laporannya', async () => {
  const w = buat();
  await w.siap;
  const p = await w.pesan();
  await w.kirim(KASIR1, 'biaya');
  assert.match(await w.kirim(KASIR1, 'listrik'), /foto notanya/);
  await w.kirim(KASIR1, '', foto);
  await w.kirim(KASIR1, `lunas ${p.nomor}`);
  assert.equal(w.pesananTerakhir().status, 'DIPROSES');
  assert.match(await w.kirim(KASIR1, '2'), /Berapa nominalnya/);

  await w.kirim(KASIR1, 'batal');
  assert.equal(semua(w).length, 0);
  assert.doesNotMatch(await w.kirim(KASIR1, '150000'), /Keterangan/);
});

test('laporan yang ditinggal lebih dari 15 menit tidak melanjutkan sendiri', async () => {
  const w = buat();
  await w.siap;
  await w.kirim(KASIR1, 'biaya');
  await w.kirim(KASIR1, '', foto);
  w.maju(16);
  assert.doesNotMatch(await w.kirim(KASIR1, '1'), /nominal/i);
  assert.equal(semua(w).length, 0);
});

test('halaman owner: setujui, catat gaji, batalkan salah catat, foto hanya dari folder bukti', async (t) => {
  const w = buat({ env: { WEB_PASSWORD: PASSWORD } });
  await w.siap;
  const server = buatWeb({ toko: w.app.toko, pusat: w.app.pusat, dataOutlet: w.app.dataOutlet, config: w.config, llmKonsul: null });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); server.closeAllConnections(); });
  const dasar = `http://127.0.0.1:${server.address().port}`;

  let cookie = '';
  const minta = (url, opsi = {}) => fetch(dasar + url, { redirect: 'manual', ...opsi, headers: { cookie } });
  const masuk = await minta('/login', { method: 'POST', body: new URLSearchParams({ password: PASSWORD }) });
  [cookie] = masuk.headers.get('set-cookie').split(';');
  const buka = async (url) => (await minta(url)).text();

  await lapor(w, { keterangan: '<b>token</b>' });
  // File di luar folder bukti tidak boleh ikut terbaca lewat halaman ini
  await lapor(w, { nota: { media: 'gambar', gambar: path.join(__dirname, 'biaya.test.js') } });

  const awal = await buka('/biaya');
  assert.match(awal, /Menunggu persetujuan \(2\)/);
  assert.match(awal, /&lt;b&gt;token/);
  assert.equal((await minta('/biaya/foto?id=2')).status, 404);
  const csrf = /name="csrf" value="([a-f0-9]+)"/.exec(awal)[1];
  const kirim = (url, isi) => minta(url, { method: 'POST', body: new URLSearchParams({ csrf, ...isi }) });

  assert.equal((await minta('/biaya/putuskan', { method: 'POST', body: new URLSearchParams({ id: '1', setuju: '1' }) })).status, 403);
  await kirim('/biaya/putuskan', { id: '1', setuju: '1' });
  await kirim('/biaya/putuskan', { id: '2', setuju: '0', alasan: 'dobel' });
  assert.deepEqual(semua(w).map((b) => b.status), ['DISETUJUI', 'DITOLAK']);

  const tanggal = w.app.toko.hariIni();
  assert.equal((await kirim('/biaya/tambah', { outlet: 'CTH1', kategori: 'GAJI', nominal: 'banyak', tanggal })).status, 400);
  assert.equal((await kirim('/biaya/tambah', { outlet: 'CTH1', kategori: 'GAJI', nominal: '1,5 juta', tanggal })).status, 303);
  assert.match(await buka('/biaya'), /Rp1\.650\.000/, 'total operasional = listrik + gaji, tanpa yang ditolak');

  await kirim('/biaya/batalkan', { id: '3' });
  assert.equal(semua(w)[2].status, 'DIBATALKAN');
  assert.doesNotMatch(await buka('/biaya'), /Rp1\.650\.000/);
});

test('foto nota di folder bukti bisa dilihat owner', async (t) => {
  const w = buat({ env: { WEB_PASSWORD: PASSWORD } });
  await w.siap;
  fs.mkdirSync(w.config.dirBukti, { recursive: true });
  const file = path.join(w.config.dirBukti, `uji-biaya-${process.pid}.jpg`);
  fs.writeFileSync(file, 'foto');
  t.after(() => fs.rmSync(file, { force: true }));
  const server = buatWeb({ toko: w.app.toko, pusat: w.app.pusat, dataOutlet: w.app.dataOutlet, config: w.config, llmKonsul: null });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); server.closeAllConnections(); });
  const dasar = `http://127.0.0.1:${server.address().port}`;

  await lapor(w, { nota: { media: 'gambar', gambar: file } });
  const masuk = await fetch(`${dasar}/login`, { redirect: 'manual', method: 'POST', body: new URLSearchParams({ password: PASSWORD }) });
  const [cookie] = masuk.headers.get('set-cookie').split(';');
  const res = await fetch(`${dasar}/biaya/foto?id=1`, { headers: { cookie } });
  assert.equal(res.status, 200);
  assert.equal(await res.text(), 'foto');
});
