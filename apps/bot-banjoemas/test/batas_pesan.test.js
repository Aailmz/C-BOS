// Batas jumlah pesan per nomor customer
const test = require('node:test');
const assert = require('node:assert/strict');
const { buatBatasPesan } = require('../batas_pesan');

const A = '6281300000001@s.whatsapp.net';
const B = '6281300000002@s.whatsapp.net';

test('banjir pesan dalam 5 menit diredam, customer cukup diberi tahu sekali, lalu boleh lagi', () => {
  let jam = 0;
  const batas = buatBatasPesan({ sekarang: () => jam });
  const cek = (jid) => batas.cek(jid, { per5Menit: 3, harian: 100 }, '2026-12-09');

  for (let i = 0; i < 3; i++) assert.equal(cek(A).boleh, true);
  assert.deepEqual(cek(A), { boleh: false, jenis: 'pendek', kabari: true });
  assert.deepEqual(cek(A), { boleh: false, jenis: 'pendek', kabari: false });
  // Nomor lain tidak ikut kena
  assert.equal(cek(B).boleh, true);

  jam += 5 * 60 * 1000 + 1;
  assert.equal(cek(A).boleh, true);
});

test('batas harian berlaku sampai hari operasional berganti; 0 = tanpa batas', () => {
  let jam = 0;
  const batas = buatBatasPesan({ sekarang: () => jam });
  const kirim = (hari) => { jam += 60 * 1000; return batas.cek(A, { per5Menit: 0, harian: 2 }, hari); };

  assert.equal(kirim('2026-12-09').boleh, true);
  assert.equal(kirim('2026-12-09').boleh, true);
  assert.deepEqual(kirim('2026-12-09'), { boleh: false, jenis: 'harian', kabari: true });
  assert.equal(kirim('2026-12-09').kabari, false);
  assert.equal(kirim('2026-12-10').boleh, true);

  const tanpaBatas = buatBatasPesan();
  for (let i = 0; i < 50; i++) assert.equal(tanpaBatas.cek(B, { per5Menit: 0, harian: 0 }, '2026-12-09').boleh, true);
});
