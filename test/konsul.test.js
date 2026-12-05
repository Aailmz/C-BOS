// Panel "Tanya AI": hanya untuk yang sudah login, tidak membawa data pribadi customer, riwayat per sesi.
const test = require('node:test');
const assert = require('node:assert/strict');
const { buatWeb } = require('../src/web/server');
const { muatConfig } = require('../src/config');
const path = require('path');
const { buat, CUST, KASIR1 } = require('./bantu');

const PASSWORD = 'rahasia-sekali-123';
const DATA = path.join(__dirname, 'data');

async function siapkan(t, llm) {
  const aplikasi = buat({ env: { WEB_PASSWORD: PASSWORD, PUSAT: '' } });
  const server = buatWeb({ toko: aplikasi.app.toko, pusat: aplikasi.app.pusat, dataOutlet: aplikasi.app.dataOutlet, config: aplikasi.config, llmKonsul: llm });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); server.closeAllConnections(); });
  const dasar = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  const minta = (url, opsi = {}) => fetch(dasar + url, { redirect: 'manual', ...opsi, headers: { cookie } });
  const post = (url, isi) => minta(url, { method: 'POST', body: new URLSearchParams(isi) });
  const masuk = async () => {
    cookie = (await post('/login', { password: PASSWORD })).headers.get('set-cookie').split(';')[0];
    const html = await (await minta('/')).text();
    return { html, csrf: /name="csrf" value="([a-f0-9]+)"/.exec(html)[1] };
  };
  return { ...aplikasi, minta, post, masuk };
}

test('pertanyaan dijawab dari ringkasan data, tanpa nama dan nomor customer', async (t) => {
  const diterima = [];
  const w = await siapkan(t, async (pesan) => { diterima.push(pesan); return { content: '## Ringkas\n**Omzet** naik' }; });
  await w.pesan();
  await w.kirim(KASIR1, 'lunas 1');
  await w.kirim(CUST, 'komplain');
  await w.kirim(CUST, 'ayamnya dingin, hubungi 0812-3456-7890');

  assert.equal((await w.minta('/konsul')).status, 401);
  const { html, csrf } = await w.masuk();
  assert.match(html, /class="konsul"[\s\S]*konsul\.js/);
  assert.match(html, /data-segarkan/);
  assert.doesNotMatch(html, /http-equiv="refresh"/);
  assert.match((await w.minta('/konsul.js')).headers.get('content-type'), /javascript/);

  assert.equal((await w.post('/konsul', { pesan: 'halo' })).status, 403, 'tanpa csrf ditolak');
  assert.equal(diterima.length, 0);
  const res = await w.post('/konsul', { csrf, pesan: 'gimana omzet?' });
  assert.deepEqual(await res.json(), { jawaban: 'Ringkas\nOmzet naik' });

  const sistem = diterima[0][0].content;
  assert.match(sistem, /"omzet":30000/);
  assert.match(sistem, /ayamnya dingin, hubungi \[nomor\]/);
  assert.doesNotMatch(sistem, /Budi|628111|3456/);

  await w.post('/konsul', { csrf, pesan: 'kenapa?' });
  assert.deepEqual(diterima[1].slice(1).map((m) => m.role), ['user', 'assistant', 'user']);
  assert.equal((await (await w.minta('/konsul')).json()).riwayat.length, 4);
  await w.post('/konsul/hapus', { csrf });
  assert.deepEqual((await (await w.minta('/konsul')).json()).riwayat, []);
});

test('AI gagal: owner diberi tahu, pertanyaannya tidak masuk riwayat', async (t) => {
  const w = await siapkan(t, async () => { throw new Error('mati'); });
  const { csrf } = await w.masuk();
  t.mock.method(console, 'error', () => {});
  const res = await w.post('/konsul', { csrf, pesan: 'halo' });
  assert.equal(res.status, 502);
  assert.match((await res.json()).galat, /tidak bisa dihubungi/);
  assert.deepEqual((await (await w.minta('/konsul')).json()).riwayat, []);
});

test('tanpa AI, tombolnya tidak muncul dan dashboard tetap menyegarkan diri', async (t) => {
  const w = await siapkan(t, null);
  const { html } = await w.masuk();
  assert.doesNotMatch(html, /konsul\.js/);
  assert.match(html, /http-equiv="refresh"/);
});

test('key DeepSeek cukup sendiri; tanpa itu ikut AI bot', () => {
  const khusus = muatConfig({ AI_KONSUL_API_KEY: 'k' }, DATA).aiKonsul;
  assert.deepEqual(khusus, { key: 'k', baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash' });
  const ikut = muatConfig({ AI_API_KEY: 'a', AI_BASE_URL: 'http://x', AI_MODEL: 'm' }, DATA);
  assert.equal(ikut.aiKonsul, ikut.ai);
  assert.equal(muatConfig({}, DATA).aiKonsul, null);
});
