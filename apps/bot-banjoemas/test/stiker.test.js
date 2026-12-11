// Stiker Kang Bawor: berkas lengkap dan ukurannya aman, jeda ulang, dan bisa dimatikan lewat .env
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const stiker = require('../stiker');

function kirimPalsu({ gagal = false } = {}) {
  const terkirim = [];
  const kirim = async (jid, konten) => {
    if (gagal) throw new Error('WA putus');
    terkirim.push({ jid, konten });
  };
  return { terkirim, kirim };
}

test('semua berkas stiker ada, webp, dan di bawah 100 KB', () => {
  for (const nama of Object.keys(stiker.BERKAS)) {
    const jalur = stiker.jalurStiker(nama);
    const buf = fs.readFileSync(jalur);
    assert.equal(buf.subarray(0, 4).toString('latin1'), 'RIFF', nama);
    assert.equal(buf.subarray(8, 12).toString('latin1'), 'WEBP', nama);
    assert.ok(buf.length < 100 * 1024, `${nama} ${buf.length} byte`);
  }
});

test('kirimStiker: terkirim sebagai sticker, nama tak dikenal dilewati', async () => {
  stiker.lupakanRiwayat();
  const { terkirim, kirim } = kirimPalsu();
  assert.equal(await stiker.kirimStiker(kirim, 'a@s.whatsapp.net', 'menu'), true);
  assert.equal(terkirim.length, 1);
  assert.ok(Buffer.isBuffer(terkirim[0].konten.sticker));
  assert.equal(await stiker.kirimStiker(kirim, 'a@s.whatsapp.net', 'tidak-ada'), false);
  assert.equal(terkirim.length, 1);
});

test('kirimStiker: stiker sama ke customer sama tidak diulang dalam jeda, customer lain tetap dapat', async () => {
  stiker.lupakanRiwayat();
  const { terkirim, kirim } = kirimPalsu();
  const t0 = 1_000_000;
  assert.equal(await stiker.kirimStiker(kirim, 'a@s.whatsapp.net', 'menu', { sekarang: t0 }), true);
  assert.equal(await stiker.kirimStiker(kirim, 'a@s.whatsapp.net', 'menu', { sekarang: t0 + 60_000 }), false);
  assert.equal(await stiker.kirimStiker(kirim, 'b@s.whatsapp.net', 'menu', { sekarang: t0 + 60_000 }), true);
  assert.equal(await stiker.kirimStiker(kirim, 'a@s.whatsapp.net', 'terima-kasih', { sekarang: t0 + 60_000 }), true);
  assert.equal(await stiker.kirimStiker(kirim, 'a@s.whatsapp.net', 'menu', { sekarang: t0 + stiker.JEDA_ULANG_MS + 1 }), true);
  assert.equal(terkirim.length, 4);
});

test('kirimStiker: gagal kirim tidak melempar error dan tidak dicatat sebagai terkirim', async () => {
  stiker.lupakanRiwayat();
  const rusak = kirimPalsu({ gagal: true });
  assert.equal(await stiker.kirimStiker(rusak.kirim, 'a@s.whatsapp.net', 'menu'), false);
  const baik = kirimPalsu();
  assert.equal(await stiker.kirimStiker(baik.kirim, 'a@s.whatsapp.net', 'menu'), true);
});

test('STIKER_AKTIF=false mematikan semua stiker', async () => {
  stiker.lupakanRiwayat();
  const awal = process.env.STIKER_AKTIF;
  try {
    process.env.STIKER_AKTIF = 'false';
    const { terkirim, kirim } = kirimPalsu();
    assert.equal(await stiker.kirimStiker(kirim, 'a@s.whatsapp.net', 'menu'), false);
    assert.equal(terkirim.length, 0);
  } finally {
    if (awal === undefined) delete process.env.STIKER_AKTIF; else process.env.STIKER_AKTIF = awal;
  }
});
