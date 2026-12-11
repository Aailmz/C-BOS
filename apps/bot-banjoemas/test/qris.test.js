// Pembungkus QRIS resto: pembulatan nominal dan pencarian berkas QR statis. Inti QRIS diuji di packages/shared.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const qris = require('../qris');

const bagian = (tag, nilai) => `${tag}${String(nilai.length).padStart(2, '0')}${nilai}`;
function qrisStatis() {
  const badan = [['00', '01'], ['01', '11'], ['26', bagian('00', 'ID.CONTOH.WWW') + bagian('01', '936000000000000000')],
    ['52', '5814'], ['53', '360'], ['58', 'ID'], ['59', 'THE BANJOEMAS'], ['60', 'PURWOKERTO']].map(([t, n]) => bagian(t, n)).join('') + '6304';
  return badan + qris.crc16(badan);
}

function folderSementara(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kang-bawor-qris-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const nominalDi = (file) => Object.fromEntries(qris.uraikan(qris.bacaDariGambar(file)))['54'];

test('buatQrNominal membulatkan nominal ke rupiah utuh (inti menolak pecahan)', (t) => {
  const dir = folderSementara(t);
  const statis = path.join(dir, 'statis.png');
  qris.tulisPng(qrisStatis(), statis);
  const keluar = path.join(dir, 'nominal');

  assert.equal(nominalDi(qris.buatQrNominal(statis, 36300, keluar).file), '36300');
  assert.equal(nominalDi(qris.buatQrNominal(statis, 36300.4, keluar).file), '36300');
  assert.equal(nominalDi(qris.buatQrNominal(statis, 36300.6, keluar).file), '36301');
  assert.equal(nominalDi(qris.buatQrNominal(statis, '36300', keluar).file), '36300', 'angka dari teks tetap terbaca');
  assert.equal(qris.buatQrNominal(statis, 0, keluar), null);
});

test('buatQrNominal: gambar yang bukan QRIS menghasilkan null, pemanggil mengirim gambar aslinya', (t) => {
  const dir = folderSementara(t);
  const bukan = path.join(dir, 'bukan.png');
  qris.tulisPng('https://contoh.id/bayar', bukan);
  assert.equal(qris.buatQrNominal(bukan, 36300, path.join(dir, 'nominal')), null);
});

test('fileQrStatis: QRIS_STATIS_PATH dipakai kalau berkasnya ada, kalau tidak jatuh ke images/qr', (t) => {
  const dir = folderSementara(t);
  const berkas = path.join(dir, 'qris-resto.png');
  fs.writeFileSync(berkas, 'x');
  const lama = process.env.QRIS_STATIS_PATH;
  t.after(() => { if (lama === undefined) delete process.env.QRIS_STATIS_PATH; else process.env.QRIS_STATIS_PATH = lama; });

  process.env.QRIS_STATIS_PATH = berkas;
  assert.equal(qris.fileQrStatis(), berkas);

  process.env.QRIS_STATIS_PATH = path.join(dir, 'tidak-ada.png');
  const cadangan = qris.fileQrStatis();
  assert.ok(cadangan === null || cadangan.startsWith(qris.DIR_QR_STATIS), 'bukan berkas dari env yang tidak ada');
});

test('siapkanQrResto: tanpa berkas QR null; berkas yang bukan QRIS dikirim apa adanya tanpa nominal', (t) => {
  const dir = folderSementara(t);
  const lama = process.env.QRIS_STATIS_PATH;
  t.after(() => { if (lama === undefined) delete process.env.QRIS_STATIS_PATH; else process.env.QRIS_STATIS_PATH = lama; });
  const bukan = path.join(dir, 'bukan.png');
  qris.tulisPng('https://contoh.id/bayar', bukan);

  process.env.QRIS_STATIS_PATH = bukan;
  assert.deepEqual(qris.siapkanQrResto(36300), { file: bukan, nominalTerisi: false, merchant: '' });
});
