// OPERATOR_JID di .env hanya bibit awal daftar kasir. Database uji di folder sementara, tidak menyentuh resto-bot.db.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const Database = require('better-sqlite3');

const AKAR = path.join(__dirname, '..');
const A = '6281200000001@s.whatsapp.net';
const B = '6281200000002@s.whatsapp.net';

function dbUji(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kang-bawor-uji-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'uji.db');
  // Menyalakan bot = memuat db.js di proses terpisah, persis seperti restart PM2
  const nyalakan = () => execFileSync(process.execPath, ['-e', "require('./db')"], {
    cwd: AKAR, env: { ...process.env, DB_PATH: file, OPERATOR_JID: A }, stdio: 'pipe',
  });
  const baca = (fn) => {
    const db = new Database(file);
    try { return fn(db); } finally { db.close(); }
  };
  const operator = () => baca((db) => db.prepare('SELECT jid, is_utama, role FROM operators ORDER BY jid').all());
  return { nyalakan, baca, operator };
}

test('OPERATOR_JID dipakai saat belum ada kasir, dan tidak dimasukkan lagi sesudah daftar diatur', (t) => {
  const u = dbUji(t);
  u.nyalakan();
  assert.deepEqual(u.operator(), [{ jid: A, is_utama: 1, role: 'kasir' }]);

  // Back office mengganti kasir: A dihapus, B jadi kasir utama
  u.baca((db) => db.exec(`DELETE FROM operators; INSERT INTO operators (jid, is_utama, role) VALUES ('${B}', 1, 'kasir')`));
  u.nyalakan();
  assert.deepEqual(u.operator(), [{ jid: B, is_utama: 1, role: 'kasir' }]);

  // Daftar kosong lagi: bibit dipakai lagi supaya bot tidak berjalan tanpa kasir
  u.baca((db) => db.exec('DELETE FROM operators'));
  u.nyalakan();
  assert.deepEqual(u.operator(), [{ jid: A, is_utama: 1, role: 'kasir' }]);
});

test('OPERATOR_JID yang tercatat sebagai dapur dan tidak ada kasir: jadi kasir utama, bot tidak gagal menyala', (t) => {
  const u = dbUji(t);
  u.nyalakan();
  u.baca((db) => db.exec(`UPDATE operators SET role = 'dapur', is_utama = 0 WHERE jid = '${A}'`));
  u.nyalakan();
  assert.deepEqual(u.operator(), [{ jid: A, is_utama: 1, role: 'kasir' }]);
});
