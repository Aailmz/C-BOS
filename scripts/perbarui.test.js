// Skrip pembaruan diuji dengan penjalan palsu: git, npm, dan pm2 tidak dijalankan sungguhan.
// Yang dibuktikan: urutan langkah, penolakan yang aman, dan jalan kembali. Perilaku pm2 sungguhan baru terbukti di VPS.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { perbarui, daftarApp, bacaJlist, perluInstal, bacaArgumen, Galat } = require('./perbarui');

const LAMA = 'a'.repeat(40);
const BARU = 'b'.repeat(40);
const jlist = (daftar) => JSON.stringify(daftar.map(([name, status = 'online', restart_time = 0]) => ({ name, pm2_env: { status, restart_time } })));
const SEMUA = [['kang-bawor'], ['cbos-banjoemas']];

// jawaban: { 'awalan perintah': teks | fungsi | { status, stderr } }. Yang tidak disebut berhasil dengan keluaran kosong.
function penjalan(jawaban = {}) {
  const panggilan = [];
  const bawaan = {
    'git status': '',
    'pm2 jlist': jlist(SEMUA),
    'git rev-list -n 1': BARU,
    'git rev-parse HEAD': LAMA,
    'git diff --name-only': 'apps/backoffice/src/konsul.js\n',
    'git log': '1234567 fix(konsul): contoh\n',
  };
  const peta = { ...bawaan, ...jawaban };
  const run = (perintah, argumen) => {
    const teks = `${perintah} ${argumen.join(' ')}`;
    panggilan.push(teks);
    const kunci = Object.keys(peta).filter((k) => teks.startsWith(k)).sort((a, b) => b.length - a.length)[0];
    let j = kunci === undefined ? '' : peta[kunci];
    if (typeof j === 'function') j = j(teks);
    return typeof j === 'string' ? { status: 0, stdout: j, stderr: '' } : { status: 1, stdout: '', ...j };
  };
  const urutan = (...bagian) => bagian.map((b) => panggilan.findIndex((p) => p.startsWith(b)));
  const pernah = (awalan) => panggilan.some((p) => p.startsWith(awalan));
  return { run, panggilan, urutan, pernah };
}

const jalankan = (p, opsi = {}) => perbarui({ run: p.run, cetak: () => {}, tunggu: async () => {}, ...opsi });
const menaik = (urut) => urut.every((n, i) => n >= 0 && (i === 0 || n > urut[i - 1]));

test('sudah di versi terbaru: tidak ada backup, tidak ada nyala ulang', async () => {
  const p = penjalan({ 'git rev-list -n 1': LAMA });
  const hasil = await jalankan(p);
  assert.equal(hasil.diperbarui, false);
  assert.equal(p.pernah('npm run backup'), false);
  assert.equal(p.pernah('pm2 restart'), false);
});

test('pembaruan biasa: backup, ambil kode, back office dinyalakan ulang lebih dulu dari bot, tanpa pasang dependensi', async () => {
  const p = penjalan();
  const hasil = await jalankan(p);
  assert.equal(hasil.diperbarui, true);
  assert.ok(menaik(p.urutan('git fetch', 'npm run backup -w @cbos/backoffice', 'git checkout main', 'git merge --ff-only origin/main',
    'pm2 restart cbos-banjoemas', 'pm2 restart kang-bawor')), p.panggilan.join('\n'));
  assert.ok(p.urutan('npm run backup -w @cbos/bot-banjoemas')[0] < p.urutan('git checkout main')[0], 'semua backup sebelum kode berubah');
  assert.equal(p.pernah('npm ci'), false, 'dependensi tidak berubah, tidak perlu pasang ulang');
  assert.equal(p.pernah('pm2 stop'), false, 'tanpa pasang ulang tidak perlu berhenti dulu');
});

test('dependensi berubah: berhenti dulu, pasang, baru nyalakan', async () => {
  for (const berkas of ['package-lock.json', 'packages/shared/package.json']) {
    const p = penjalan({ 'git diff --name-only': `apps/backoffice/src/a.js\n${berkas}\n` });
    const hasil = await jalankan(p);
    assert.equal(hasil.instal, true, berkas);
    assert.ok(menaik(p.urutan('git merge', 'pm2 stop cbos-banjoemas', 'npm ci --omit=dev', 'pm2 restart cbos-banjoemas')), p.panggilan.join('\n'));
    assert.ok(p.urutan('pm2 stop kang-bawor')[0] < p.urutan('npm ci')[0], 'bot juga berhenti sebelum pasang ulang');
  }
});

test('perubahan lokal yang belum di-commit menolak pembaruan sebelum apa pun berubah, kecuali --paksa', async () => {
  const kotor = { 'git status': ' M apps/backoffice/src/config.js\n' };
  const p = penjalan(kotor);
  await assert.rejects(jalankan(p), (err) => err instanceof Galat && /belum di-commit/.test(err.message));
  for (const ubah of ['git checkout', 'git merge', 'npm run backup', 'pm2 restart', 'npm ci']) assert.equal(p.pernah(ubah), false, ubah);

  const q = penjalan(kotor);
  assert.equal((await jalankan(q, { paksa: true })).diperbarui, true);
});

test('backup gagal: berhenti sebelum kode berubah', async () => {
  const p = penjalan({ 'npm run backup -w @cbos/backoffice': { stderr: 'SQLITE_CANTOPEN' } });
  await assert.rejects(jalankan(p), /Gagal: npm run backup/);
  assert.equal(p.pernah('git checkout'), false);
  assert.equal(p.pernah('git merge'), false);
  assert.equal(p.pernah('pm2 restart'), false);
});

test('kembali ke versi tertentu: pindah ke versi itu tanpa menggabung main', async () => {
  const p = penjalan({ 'git rev-list -n 1 v1': LAMA.replace(/a/g, 'c'), 'git rev-parse HEAD': BARU });
  const hasil = await jalankan(p, { ref: 'v1' });
  assert.equal(hasil.diperbarui, true);
  assert.ok(p.pernah(`git checkout --detach ${'c'.repeat(40)}`));
  assert.equal(p.pernah('git merge'), false);
  assert.ok(p.pernah('git rev-list -n 1 v1 --'));
});

test('"main" sebagai tujuan sama dengan pembaruan biasa (kembali ke jalur utama)', async () => {
  const p = penjalan();
  await jalankan(p, { ref: 'main' });
  assert.ok(p.pernah('git checkout main'));
  assert.ok(p.pernah('git merge --ff-only origin/main'));
});

test('versi yang tidak ada ditolak dengan petunjuk', async () => {
  const p = penjalan({ 'git rev-list -n 1': { stderr: 'fatal: ambiguous argument' } });
  await assert.rejects(jalankan(p, { ref: 'v9' }), /tidak ditemukan/);
  assert.equal(p.pernah('npm run backup'), false);
});

test('nama versi yang diawali "-" ditolak, supaya tidak terbaca sebagai opsi git', async () => {
  const p = penjalan();
  await assert.rejects(jalankan(p, { ref: '-n' }), /tidak sah/);
  assert.equal(p.pernah('git rev-list'), false);
});

test('VPS yang hanya menjalankan satu app: hanya itu yang dicadangkan dan dinyalakan ulang', async () => {
  const p = penjalan({ 'pm2 jlist': jlist([['kang-bawor']]) });
  await jalankan(p);
  assert.ok(p.pernah('npm run backup -w @cbos/bot-banjoemas'));
  assert.equal(p.pernah('npm run backup -w @cbos/backoffice'), false);
  assert.ok(p.pernah('pm2 restart kang-bawor'));
  assert.equal(p.pernah('pm2 restart cbos-banjoemas'), false);
});

test('tidak ada proses C-BOS di PM2: ditolak dengan petunjuk pemasangan', async () => {
  const p = penjalan({ 'pm2 jlist': jlist([['lain']]) });
  await assert.rejects(jalankan(p), /docs\/PASANG-VPS\.md/);
  assert.equal(p.pernah('git fetch'), false);
});

test('proses tidak stabil sesudah dinyalakan ulang: berhenti, bot tidak disentuh, ada perintah kembali', async () => {
  let nomor = 0;
  // Setelah restart, restart_time naik terus: proses jatuh bangun
  const p = penjalan({ 'pm2 jlist': () => (p.pernah('pm2 restart') ? jlist([['kang-bawor'], ['cbos-banjoemas', 'online', ++nomor]]) : jlist(SEMUA)) });
  await assert.rejects(jalankan(p), (err) => err instanceof Galat
    && /cbos-banjoemas tidak stabil/.test(err.message) && err.message.includes(`npm run perbarui -- ${LAMA}`));
  assert.equal(p.pernah('pm2 restart kang-bawor'), false, 'bot tidak dinyalakan ulang kalau back office bermasalah');
});

test('proses yang mati sesudah dinyalakan ulang juga terdeteksi', async () => {
  const p = penjalan({ 'pm2 jlist': () => (p.pernah('pm2 restart') ? jlist([['kang-bawor'], ['cbos-banjoemas', 'errored', 3]]) : jlist(SEMUA)) });
  await assert.rejects(jalankan(p), /tidak stabil setelah dinyalakan ulang \(status errored/);
});

test('--simulasi: hanya membaca, tidak ada yang diubah', async () => {
  const dicetak = [];
  const p = penjalan({ 'git diff --name-only': 'package-lock.json\n' });
  const hasil = await jalankan(p, { simulasi: true, cetak: (t) => dicetak.push(t) });
  assert.equal(hasil.diperbarui, false, 'simulasi tidak memperbarui apa pun');
  assert.ok(dicetak.some((t) => t.startsWith('Simulasi selesai: tidak ada yang diubah')), 'penutupnya tidak mengaku sudah berpindah versi');
  assert.ok(!dicetak.some((t) => t.startsWith('Selesai: sekarang di')));
  for (const ubah of ['git checkout', 'git merge', 'npm run backup', 'npm ci', 'pm2 restart', 'pm2 stop']) assert.equal(p.pernah(ubah), false, ubah);
  assert.ok(dicetak.some((t) => t.includes('[simulasi] pm2 restart cbos-banjoemas')));
  assert.ok(dicetak.some((t) => t.includes('[simulasi] npm ci --omit=dev')));
});

test('pembantu: urutan app, jlist yang diawali pesan lain, penanda dependensi, argumen', () => {
  assert.deepEqual(daftarApp().map((a) => a.nama), ['cbos-banjoemas', 'kang-bawor'], 'back office lebih dulu');
  assert.deepEqual(daftarApp().map((a) => a.workspace), ['@cbos/backoffice', '@cbos/bot-banjoemas']);
  assert.deepEqual(bacaJlist(`[PM2] Spawning PM2 daemon\n[PM2] PM2 Successfully daemonized\n${jlist([['kang-bawor', 'online', 2]])}`),
    [{ nama: 'kang-bawor', status: 'online', restart: 2 }]);
  assert.throws(() => bacaJlist('pm2: command not found'), Galat);
  assert.equal(perluInstal(['apps/backoffice/src/x.js', 'README.md']), false);
  assert.equal(perluInstal(['package-lock.json']), true);
  assert.equal(perluInstal(['apps/bot-banjoemas/package.json']), true);
  assert.equal(perluInstal(['apps/backoffice/src/package.json.js']), false);
  assert.deepEqual(bacaArgumen(['v1.2', '--simulasi']), { simulasi: true, paksa: false, ref: 'v1.2' });
  assert.deepEqual(bacaArgumen([]), { simulasi: false, paksa: false, ref: null });
});

test('ecosystem.config.js: tiap proses menunjuk ke folder dan skrip yang ada, dan cwd ke folder app-nya', () => {
  const { apps } = require('../ecosystem.config.js');
  assert.deepEqual(apps.map((a) => a.name), ['kang-bawor', 'cbos-banjoemas']);
  for (const a of apps) {
    assert.ok(path.isAbsolute(a.cwd) && fs.existsSync(a.cwd), `cwd ${a.name}`);
    assert.ok(fs.existsSync(path.join(a.cwd, a.script)), `skrip ${a.name}`);
    assert.equal(a.instances, 1, 'dua proses di nomor WhatsApp yang sama saling memutus');
  }
  assert.equal(path.basename(apps[0].cwd), 'bot-banjoemas', 'sesi WhatsApp bot dibaca relatif ke cwd');
});
