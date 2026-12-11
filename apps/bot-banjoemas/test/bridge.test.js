// Bridge lokal Kang Bawor <-> back office (cbos-banjoemas). Tidak menyentuh database maupun WhatsApp.
const test = require('node:test');
const assert = require('node:assert/strict');
const { buatServerBridge, kontenMedia, teruskanKeBackOffice, ambilNomorBackOffice, ambilStafBackOffice, nomorDigit } = require('../bridge');

const SECRET = 'rahasia-bridge-uji-123';
const TUJUAN = '628333000001@s.whatsapp.net';

async function serverUji(t, opsi = {}) {
  const terkirim = [];
  const server = buatServerBridge({
    secret: SECRET,
    getStatusWa: () => true,
    kirimPesan: async (jid, teks) => { terkirim.push({ jid, teks }); },
    kirimMedia: async (jid, konten) => { terkirim.push({ jid, konten }); },
    ...opsi,
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); server.closeAllConnections(); });
  const dasar = `http://127.0.0.1:${server.address().port}`;
  const kirim = (body, secret = SECRET) => fetch(`${dasar}/kirim`, {
    method: 'POST',
    headers: { 'x-bridge-secret': secret, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { terkirim, kirim, dasar };
}

test('kontenMedia: stiker, foto, dan laporan sebagai dokumen', () => {
  const buf = Buffer.from('x');
  assert.deepEqual(kontenMedia(buf, '.webp', 'tidak dipakai'), { sticker: buf });
  assert.deepEqual(kontenMedia(buf, '.JPG', 'foto'), { image: buf, caption: 'foto' });
  const laporan = kontenMedia(buf, '.md', 'Laporan', 'laporan-mingguan.md');
  assert.equal(laporan.document, buf);
  assert.equal(laporan.mimetype, 'text/markdown');
  assert.equal(laporan.fileName, 'laporan-mingguan.md');
  assert.equal(laporan.caption, 'Laporan');
  // Back office versi lama tidak mengirim nama file
  assert.equal(kontenMedia(buf, '.md', '').fileName, 'laporan.md');
  assert.equal(kontenMedia(buf, '.md', '', '../../rahasia/x.md').fileName, 'x.md');
});

test('server bridge: laporan .md diteruskan sebagai dokumen, teks biasa tetap teks', async (t) => {
  const { terkirim, kirim } = await serverUji(t);
  assert.equal((await kirim({ tujuan: TUJUAN, teks: 'a' }, 'salah')).status, 403);
  const laporan = await kirim({
    tujuan: TUJUAN, teks: 'Laporan', gambarBase64: Buffer.from('# L').toString('base64'), gambarExt: '.md', namaFile: 'laporan.md',
  });
  assert.equal(laporan.status, 200);
  assert.equal((await kirim({ tujuan: TUJUAN, teks: 'halo' })).status, 200);

  assert.equal(terkirim[0].konten.mimetype, 'text/markdown');
  assert.equal(terkirim[0].konten.fileName, 'laporan.md');
  assert.equal(terkirim[0].konten.document.toString(), '# L');
  assert.deepEqual(terkirim[1], { jid: TUJUAN, teks: 'halo' });
});

// fetch tiruan: jawab(url, opsi) -> { status, json } atau melempar (back office mati)
const fetchTiruan = (jawab) => async (url, opsi = {}) => {
  const r = await jawab(url, opsi);
  return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.json };
};
const URL_BO = 'http://127.0.0.1:3100/';
const PESAN = { id: 'm1', jid: TUJUAN, teks: 'biaya' };

test('nomorDigit: jid, LID, dan awalan 0 jadi angka berawalan 62', () => {
  assert.equal(nomorDigit('6281234567890@s.whatsapp.net'), '6281234567890');
  assert.equal(nomorDigit('6281234567890:12@s.whatsapp.net'), '6281234567890');
  assert.equal(nomorDigit('081234567890'), '6281234567890');
  assert.equal(nomorDigit('+62 812-3456-7890'), '6281234567890');
  assert.equal(nomorDigit(''), null);
});

test('ambilNomorBackOffice: daftar dirapikan; back office versi lama atau mati = error', async () => {
  const daftar = await ambilNomorBackOffice({
    url: URL_BO, secret: SECRET,
    fetchImpl: fetchTiruan((url) => {
      assert.equal(url, 'http://127.0.0.1:3100/_bridge/staf');
      return { status: 200, json: { nomor: ['628333000001', '08222000001', '628333000001'] } };
    }),
  });
  assert.deepEqual(daftar, ['628222000001', '628333000001']);
  // Versi lama belum punya endpoint ini: dialihkan ke halaman login
  await assert.rejects(ambilNomorBackOffice({ url: URL_BO, secret: SECRET, fetchImpl: fetchTiruan(() => ({ status: 302 })) }), /versi lama/);
  await assert.rejects(ambilNomorBackOffice({ url: URL_BO, secret: SECRET, fetchImpl: async () => { throw new Error('ECONNREFUSED'); } }));
});

test('ambilStafBackOffice: nomor owner (pusat) ikut dibawa, kosong kalau back office belum mengirimnya', async () => {
  const baru = await ambilStafBackOffice({ url: URL_BO, secret: SECRET, fetchImpl: fetchTiruan(() => ({ status: 200, json: { nomor: ['08222000001', '08333000001'], owner: ['08333000001'] } })) });
  assert.deepEqual(baru, { nomor: ['628222000001', '628333000001'], owner: ['628333000001'] });
  const lama = await ambilStafBackOffice({ url: URL_BO, secret: SECRET, fetchImpl: fetchTiruan(() => ({ status: 200, json: { nomor: ['08222000001'] } })) });
  assert.deepEqual(lama.owner, []);
});

test('teruskanKeBackOffice: bedakan "bukan untuk back office" dari "back office tidak terjangkau"', async () => {
  const teruskan = (jawab) => teruskanKeBackOffice({ url: URL_BO, secret: SECRET, pesan: PESAN, fetchImpl: fetchTiruan(jawab) });
  assert.deepEqual(await teruskan(() => ({ status: 200, json: { ditangani: true } })), { ditangani: true, gagal: false });
  assert.deepEqual(await teruskan(() => ({ status: 200, json: { ditangani: false } })), { ditangani: false, gagal: false });
  assert.deepEqual(await teruskan(() => ({ status: 403, json: {} })), { ditangani: false, gagal: true });
  assert.deepEqual(await teruskan(() => { throw new Error('ECONNREFUSED'); }), { ditangani: false, gagal: true });

  // Tanda perintah kasir ikut terkirim
  let body;
  await teruskanKeBackOffice({
    url: URL_BO, secret: SECRET, pesan: { ...PESAN, hanyaJikaPerintahBackOffice: true, perintahBotPemesanan: true },
    fetchImpl: fetchTiruan((url, opsi) => { body = JSON.parse(opsi.body); return { status: 200, json: { ditangani: false } }; }),
  });
  assert.equal(body.hanyaJikaPerintahBackOffice, true);
  assert.equal(body.perintahBotPemesanan, true);
});

test('teruskanKeBackOffice: secret yang ditolak tercatat di log dengan petunjuk, tidak berulang tiap pesan', async (t) => {
  const log = [];
  t.mock.method(console, 'warn', (teks) => log.push(teks));
  const tolak = fetchTiruan(() => ({ status: 403, json: {} }));
  for (let i = 0; i < 3; i++) await teruskanKeBackOffice({ url: URL_BO, secret: SECRET, pesan: PESAN, fetchImpl: tolak });
  assert.equal(log.length, 1);
  assert.match(log[0], /BRIDGE_SECRET/);
});
