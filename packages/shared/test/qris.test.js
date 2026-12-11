// Inti QRIS bersama. Tes yang melibatkan alur customer (QR diterima di chat) ada di apps/backoffice/test/qris.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { crc16, uraikan, bacaDariGambar, tulisPng, buatQrNominal, namaMerchant } = require('../src/qris');

const bagian = (tag, nilai) => `${tag}${String(nilai.length).padStart(2, '0')}${nilai}`;
function qrisStatis(nama = 'RESTO CONTOH') {
  const badan = [['00', '01'], ['01', '11'], ['26', bagian('00', 'ID.CONTOH.WWW') + bagian('01', '936000000000000000')],
    ['52', '5814'], ['53', '360'], ['58', 'ID'], ['59', nama], ['60', 'DEPOK']].map(([t, n]) => bagian(t, n)).join('') + '6304';
  return badan + crc16(badan);
}

function folderSementara(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cbos-qris-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('gambar QR yang ditulis terbaca kembali persis sama', (t) => {
  const file = path.join(folderSementara(t), 'statis.png');
  tulisPng(qrisStatis(), file);
  assert.equal(bacaDariGambar(file), qrisStatis());
  assert.equal(namaMerchant(bacaDariGambar(file)), 'RESTO CONTOH');
});

test('buatQrNominal: QR baru berisi nominal, tulisan penerimanya tetap, dan isi yang sama memakai berkas yang sama', (t) => {
  const dir = folderSementara(t);
  const statis = path.join(dir, 'statis.png');
  tulisPng(qrisStatis(), statis);
  const keluar = path.join(dir, 'nominal');

  const a = buatQrNominal(statis, 36300, keluar);
  assert.equal(path.dirname(a.file), keluar);
  assert.equal(a.merchant, 'RESTO CONTOH');
  const isi = Object.fromEntries(uraikan(bacaDariGambar(a.file)));
  assert.equal(isi['54'], '36300');
  assert.equal(isi['01'], '12', 'sekali pakai');

  assert.equal(buatQrNominal(statis, 36300, keluar).file, a.file, 'nominal sama = berkas sama, tidak dibuat dobel');
  assert.notEqual(buatQrNominal(statis, 36400, keluar).file, a.file);
  assert.equal(fs.readdirSync(keluar).length, 2);
});

test('buatQrNominal: gambar yang bukan QRIS atau nominal yang tidak sah menghasilkan null', (t) => {
  const dir = folderSementara(t);
  const bukanQris = path.join(dir, 'bukan.png');
  tulisPng('https://contoh.id/bayar', bukanQris);
  const statis = path.join(dir, 'statis.png');
  tulisPng(qrisStatis(), statis);
  const keluar = path.join(dir, 'nominal');

  assert.equal(buatQrNominal(bukanQris, 36300, keluar), null);
  assert.equal(buatQrNominal(statis, 0, keluar), null);
  assert.equal(buatQrNominal(statis, -100, keluar), null);
  // Inti hanya menerima rupiah utuh; membulatkan nominal pecahan adalah urusan pemanggil (lihat bot-banjoemas/qris.js)
  assert.equal(buatQrNominal(statis, 36300.5, keluar), null);
  assert.equal(fs.existsSync(keluar) ? fs.readdirSync(keluar).length : 0, 0, 'tidak ada berkas yang tertinggal');
});
