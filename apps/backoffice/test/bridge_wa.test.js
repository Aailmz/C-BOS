// Transport WhatsApp lewat bridge lokal ke bot pemesanan (1 nomor WA bersama)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { buatBridgeWa } = require('../src/bridge_wa');

const TUJUAN = '628333000001@s.whatsapp.net';

function bridgeUji(t, jawab = () => ({ ok: true })) {
  const dikirim = [];
  const fetchImpl = async (url, opsi = {}) => {
    dikirim.push({ url, body: opsi.body ? JSON.parse(opsi.body) : null });
    return jawab(url);
  };
  const wa = buatBridgeWa({ url: 'http://127.0.0.1:3199/', secret: 'rahasia-bridge-uji', fetchImpl });
  t.after(() => wa.hentikan());
  return { wa, dikirim };
}

test('bridge kirim: laporan membawa nama file supaya dikirim sebagai dokumen', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-wa-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const laporan = path.join(dir, 'laporan-mingguan-2026-12-07.md');
  fs.writeFileSync(laporan, '# Laporan');
  const { wa, dikirim } = bridgeUji(t);

  await wa.kirimSatu({ tujuan: TUJUAN, teks: 'Laporan minggu ini', gambar: laporan });
  await wa.kirimSatu({ tujuan: TUJUAN, teks: 'halo' });

  assert.equal(dikirim[0].url, 'http://127.0.0.1:3199/kirim');
  assert.equal(dikirim[0].body.namaFile, 'laporan-mingguan-2026-12-07.md');
  assert.equal(dikirim[0].body.gambarExt, '.md');
  assert.equal(Buffer.from(dikirim[0].body.gambarBase64, 'base64').toString(), '# Laporan');
  assert.deepEqual(dikirim[1].body, { tujuan: TUJUAN, teks: 'halo' });
});

test('bridge status: salah setel tercatat di log sekali per perubahan keadaan', async (t) => {
  const log = [];
  t.mock.method(console, 'warn', (teks) => log.push(teks));
  t.mock.method(console, 'log', (teks) => log.push(teks));
  let jawab = () => ({ ok: false, status: 403 });
  const { wa } = bridgeUji(t, (url) => (url.endsWith('/status') ? jawab() : { ok: true }));

  assert.equal(await wa.cekStatus(), false);
  assert.equal(await wa.cekStatus(), false);
  jawab = () => ({ ok: true, status: 200, json: async () => ({ tersambung: true }) });
  assert.equal(await wa.cekStatus(), true);
  assert.equal(await wa.cekStatus(), true);

  assert.equal(log.length, 2);
  assert.match(log[0], /403.*WA_BRIDGE_SECRET/);
  assert.match(log[1], /tersambung/);
});
