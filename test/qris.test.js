// QRIS diisi nominal pesanan. Payload di sini buatan, bukan QRIS merchant sungguhan.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { crc16, uraikan, denganNominal, bacaDariGambar, tulisPng } = require('../src/qris');
const { buat, CUST } = require('./bantu');

const bagian = (tag, nilai) => `${tag}${String(nilai.length).padStart(2, '0')}${nilai}`;
function qrisStatis(nama = 'ROSCIK CONTOH') {
  const badan = [['00', '01'], ['01', '11'], ['26', bagian('00', 'ID.CONTOH.WWW') + bagian('01', '936000000000000000')],
    ['52', '5814'], ['53', '360'], ['58', 'ID'], ['59', nama], ['60', 'DEPOK']].map(([t, n]) => bagian(t, n)).join('') + '6304';
  return badan + crc16(badan);
}

function folderSementara(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'roscik-qris-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('CRC memakai CCITT-FALSE', () => assert.equal(crc16('123456789'), '29B1'));

test('nominal disisipkan sebelum kode negara, QR jadi sekali pakai, CRC dihitung ulang', () => {
  const hasil = denganNominal(qrisStatis(), 36300);
  const isi = uraikan(hasil);
  assert.ok(isi, 'CRC dan panjang tiap bagian harus sah');
  assert.deepEqual(isi.map(([tag]) => tag), ['00', '01', '26', '52', '53', '54', '58', '59', '60', '63']);
  assert.equal(Object.fromEntries(isi)['01'], '12');
  assert.equal(Object.fromEntries(isi)['54'], '36300');
  assert.equal(Object.fromEntries(uraikan(denganNominal(hasil, 5000)))['54'], '5000', 'nominal lama diganti, bukan ditambah');
});

test('yang bukan QRIS utuh ditolak', () => {
  assert.equal(denganNominal('https://contoh.id/bayar', 1000), null);
  assert.equal(denganNominal(`${qrisStatis().slice(0, -4)}0000`, 1000), null, 'CRC salah');
  assert.equal(denganNominal(qrisStatis(), 0), null);
});

test('customer menerima QR berisi total pesanannya', async (t) => {
  const w = buat();
  w.config.dirQrUnggah = folderSementara(t);
  w.config.dirQrNominal = folderSementara(t);
  tulisPng(qrisStatis(), path.join(w.config.dirQrUnggah, 'CTH1.png'));

  const p = await w.pesan();
  const { teks, gambar } = w.db.prepare("SELECT teks, gambar FROM outbox WHERE tujuan = ? AND gambar LIKE '%.png' ORDER BY id DESC LIMIT 1").get(CUST);
  assert.equal(path.dirname(gambar), w.config.dirQrNominal);
  assert.equal(Object.fromEntries(uraikan(bacaDariGambar(gambar)))['54'], String(p.total));
  assert.match(teks, /nominalnya sudah terisi\. Pastikan penerimanya \*ROSCIK CONTOH\*/);
});

test('gambar yang bukan QRIS dikirim apa adanya', async (t) => {
  const w = buat();
  w.config.dirQrUnggah = folderSementara(t);
  w.config.dirQrNominal = folderSementara(t);
  const asli = path.join(w.config.dirQrUnggah, 'CTH1.png');
  tulisPng('bukan qris', asli);

  await w.pesan();
  const { teks, gambar } = w.db.prepare("SELECT teks, gambar FROM outbox WHERE tujuan = ? AND gambar LIKE '%.png' ORDER BY id DESC LIMIT 1").get(CUST);
  assert.equal(gambar, asli);
  assert.match(teks, /bayar persis ya[\s\S]*Scan QR ini\. Lalu kirim foto/);
  assert.deepEqual(fs.readdirSync(w.config.dirQrNominal), []);
});
