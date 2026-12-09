// Bridge lokal Kang Bawor <-> back office (cbos-banjoemas). Tidak menyentuh database maupun WhatsApp.
const test = require('node:test');
const assert = require('node:assert/strict');
const { buatServerBridge, kontenMedia } = require('../bridge');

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
