const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');
const { salinDatabase } = require('../src/backup');

function siapkan(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cbos-backup-'));
  // Dibiarkan terbuka seperti aplikasi yang sedang jalan dan menulis lewat WAL
  const asli = new Database(path.join(dir, 'asli.db'));
  asli.pragma('journal_mode = WAL');
  asli.exec("CREATE TABLE pesanan (id INTEGER PRIMARY KEY, status TEXT); INSERT INTO pesanan (status) VALUES ('SELESAI'), ('OPEN_BILL')");
  t.after(() => {
    asli.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { dir, sumber: path.join(dir, 'asli.db'), folder: path.join(dir, 'backup') };
}

test('salinDatabase: salinan utuh dan bisa dibuka walau database sedang terbuka dan memakai WAL', async (t) => {
  const { sumber, folder } = siapkan(t);
  const hasil = await salinDatabase({ sumber, folder, awalan: 'resto-bot', tanggal: '2026-12-09' });

  assert.equal(path.basename(hasil.tujuan), 'resto-bot-2026-12-09.db');
  assert.equal(hasil.dihapus, 0);
  // Ditutup sebelum tes selesai: Windows tidak bisa menghapus folder sementara selagi salinannya masih terbuka
  const salinan = new Database(hasil.tujuan, { readonly: true });
  try {
    assert.equal(salinan.prepare('SELECT COUNT(*) AS n FROM pesanan').get().n, 2);
  } finally {
    salinan.close();
  }
  if (process.platform !== 'win32') assert.equal(fs.statSync(hasil.tujuan).mode & 0o777, 0o600, 'isinya data pribadi');
});

test('salinDatabase: hanya `simpan` salinan terakhir yang tersisa, urut menurut tanggal', async (t) => {
  const { sumber, folder } = siapkan(t);
  fs.mkdirSync(folder);
  for (let i = 1; i <= 16; i++) fs.writeFileSync(path.join(folder, `resto-bot-2026-11-${String(i).padStart(2, '0')}.db`), '');

  const hasil = await salinDatabase({ sumber, folder, awalan: 'resto-bot', tanggal: '2026-12-09', simpan: 14 });
  const sisa = fs.readdirSync(folder).sort();
  assert.equal(sisa.length, 14);
  assert.equal(hasil.dihapus, 3);
  assert.ok(sisa.includes('resto-bot-2026-12-09.db'));
  assert.ok(!sisa.includes('resto-bot-2026-11-01.db') && !sisa.includes('resto-bot-2026-11-03.db'));
  assert.ok(sisa.includes('resto-bot-2026-11-04.db'));
});

test('salinDatabase: berkas lain di folder yang sama, termasuk salinan dengan awalan berbeda, tidak disentuh', async (t) => {
  const { sumber, folder } = siapkan(t);
  fs.mkdirSync(folder);
  for (const nama of ['roscik-2020-01-01.db', 'resto-bot-catatan.db', 'resto-bot-2020-01-01.db.bak', 'README.txt']) {
    fs.writeFileSync(path.join(folder, nama), 'x');
  }
  fs.writeFileSync(path.join(folder, 'resto-bot-2020-01-01.db'), '');

  await salinDatabase({ sumber, folder, awalan: 'resto-bot', tanggal: '2026-12-09', simpan: 1 });
  assert.deepEqual(fs.readdirSync(folder).sort(), ['README.txt', 'resto-bot-2020-01-01.db.bak', 'resto-bot-2026-12-09.db', 'resto-bot-catatan.db', 'roscik-2020-01-01.db']);
});

test('salinDatabase: sumber yang tidak ada ditolak dan tidak meninggalkan salinan kosong', async (t) => {
  const { dir, folder } = siapkan(t);
  await assert.rejects(salinDatabase({ sumber: path.join(dir, 'tidak-ada.db'), folder, awalan: 'resto-bot', tanggal: '2026-12-09' }));
  assert.deepEqual(fs.readdirSync(folder), []);
});
