// npm run backup: salinan database yang bisa dibuka, 14 salinan terakhir, dan data_menu/*.json ikut
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');
const { backup } = require('../backup');

test('backup: salinan utuh walau bot sedang menulis (WAL), salinan lama dipangkas', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kang-bawor-backup-'));
  const asli = new Database(path.join(dir, 'resto-bot.db'));
  t.after(() => {
    asli.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  asli.pragma('journal_mode = WAL');
  asli.exec("CREATE TABLE pesanan (id INTEGER PRIMARY KEY, status TEXT); INSERT INTO pesanan (status) VALUES ('SELESAI'), ('OPEN_BILL')");

  const folder = path.join(dir, 'backup');
  fs.mkdirSync(folder);
  for (let i = 1; i <= 16; i++) fs.writeFileSync(path.join(folder, `resto-bot-2026-11-${String(i).padStart(2, '0')}.db`), '');
  const dataMenu = path.join(dir, 'data_menu');
  fs.mkdirSync(dataMenu);
  fs.writeFileSync(path.join(dataMenu, 'info_resto.json'), '{"nama":"Uji"}');
  fs.writeFileSync(path.join(dataMenu, 'catatan.txt'), 'bukan json');

  const hasil = await backup({ sumber: path.join(dir, 'resto-bot.db'), folder, dataMenu, sekarang: new Date('2026-12-09T03:00:00Z') });

  assert.equal(path.basename(hasil.tujuan), 'resto-bot-2026-12-09.db');
  const salinan = new Database(hasil.tujuan, { readonly: true });
  assert.equal(salinan.prepare('SELECT COUNT(*) AS n FROM pesanan').get().n, 2);
  salinan.close();
  const sisa = fs.readdirSync(folder).filter((f) => f.endsWith('.db'));
  assert.equal(sisa.length, 14);
  assert.ok(sisa.includes('resto-bot-2026-12-09.db'));
  assert.ok(!sisa.includes('resto-bot-2026-11-03.db'));
  assert.equal(fs.readFileSync(path.join(folder, 'data_menu', 'info_resto.json'), 'utf8'), '{"nama":"Uji"}');
  assert.ok(!fs.existsSync(path.join(folder, 'data_menu', 'catatan.txt')));
});
