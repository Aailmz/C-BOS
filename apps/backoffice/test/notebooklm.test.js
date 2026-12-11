// Unggah laporan ke NotebookLM: klien (token, notebook, sumber, galat Google), perintah owner, usulan asisten, dan login.
// Google ditiru dengan fetch palsu; tidak ada panggilan jaringan.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { muatConfig } = require('../src/config');
const { buatLaporan } = require('../src/laporan');
const { buatMasuk, bacaTempelan } = require('../src/notebooklm');
const { buat, PUSAT } = require('./bantu');

const DATA_ASLI = path.join(__dirname, '..', 'data');
const ENV_NB = { NOTEBOOKLM_CLIENT_ID: 'cid', NOTEBOOKLM_CLIENT_SECRET: 'csec', NOTEBOOKLM_PROJECT: 'proj-1', PUSAT: '08333000001,08333000002' };
const NB = 'https://notebook.googleapis.com/v1';

const tanggapan = (status, isi) => new Response(JSON.stringify(isi), { status, headers: { 'content-type': 'application/json' } });

// Google tiruan. antre = galat yang disuntikkan (dipakai sekali) untuk permintaan yang cocok dengan polanya.
function google({ prosesKali = 1, gagalSumber = null, selamanyaProses = false } = {}) {
  const log = [];
  const antre = [];
  let notebook = 0;
  let sumber = 0;
  let token = 0;
  const sisa = new Map();
  const fetchFn = async (url, init = {}) => {
    const metode = init.method || 'GET';
    const kunci = `${metode} ${String(url).replace(NB, '').replace('https://oauth2.googleapis.com', '')}`;
    const isi = init.body instanceof URLSearchParams ? Object.fromEntries(init.body) : init.body ? JSON.parse(init.body) : null;
    log.push({ metode, kunci, headers: init.headers || {}, isi });
    const i = antre.findIndex((a) => a.pola.test(kunci));
    if (i >= 0) {
      const [a] = antre.splice(i, 1);
      return tanggapan(a.status, a.isi);
    }
    if (kunci === 'POST /token') {
      if (isi.grant_type === 'authorization_code') return tanggapan(200, { access_token: 'AT', refresh_token: 'RT-baru', expires_in: 3600 });
      token += 1;
      return tanggapan(200, { access_token: `AT${token}`, expires_in: 3600 });
    }
    if (kunci === 'POST /notebooks') {
      notebook += 1;
      return tanggapan(200, { name: `notebooks/nb${notebook}`, displayName: isi.display_name });
    }
    const buatSumber = /^POST \/notebooks\/(\w+)\/sources$/.exec(kunci);
    if (buatSumber) {
      sumber += 1;
      const nama = `notebooks/${buatSumber[1]}/sources/s${sumber}`;
      sisa.set(nama, prosesKali);
      return tanggapan(200, { name: nama, displayName: isi.display_name, state: 'PROCESSING' });
    }
    const ambil = /^GET \/(notebooks\/\w+\/sources\/\w+)$/.exec(kunci);
    if (ambil) {
      const n = sisa.get(ambil[1]);
      if (selamanyaProses || n > 0) {
        sisa.set(ambil[1], n - 1);
        return tanggapan(200, { name: ambil[1], state: 'PROCESSING' });
      }
      return tanggapan(200, gagalSumber ? { name: ambil[1], state: 'FAILED', error: gagalSumber } : { name: ambil[1], state: 'ACTIVE' });
    }
    return tanggapan(404, { error: { code: 404, message: `tidak ada: ${kunci}` } });
  };
  const hitung = (pola) => log.filter((l) => pola.test(l.kunci)).length;
  return { fetchFn, log, antre, hitung, suntik: (pola, status, isi) => antre.push({ pola, status, isi }) };
}

const skrip = (...langkah) => {
  const masuk = [];
  let i = 0;
  const llm = async (messages) => {
    masuk.push([...messages]);
    const l = langkah[Math.min(i, langkah.length - 1)];
    i += 1;
    return typeof l === 'function' ? l(messages) : l;
  };
  llm.masuk = masuk;
  return llm;
};
const panggil = (nama, argumen) => ({ role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: nama, arguments: JSON.stringify(argumen) } }] });
const jawab = (content) => ({ role: 'assistant', content });

async function siapkan({ masuk = true, g = google(), llm = null, env = {}, data = true } = {}) {
  const w = buat({ llmKonsul: llm, env: { ...ENV_NB, ...env }, dirData: DATA_ASLI, notebookOpsi: { fetchFn: g.fetchFn, tunda: async () => {} } });
  await w.siap;
  const berkas = w.config.notebooklm.berkasToken;
  if (masuk) fs.writeFileSync(berkas, JSON.stringify({ refresh_token: 'RT-rahasia' }));
  if (data) {
    const toko = w.app.toko;
    const p = toko.buatPesanan({ outlet: 'CTH1', jid: 'kasir', nama: 'Rahasia', jam: '12:00', keranjang: [{ id: 'M2', qty: 10, pilihan: [] }], metode: 'TUNAI' });
    toko.ubahStatus(p.id, ['MENUNGGU_BAYAR'], 'DIPROSES', { lunas_at: toko.iso() });
  }
  const token = () => JSON.parse(fs.readFileSync(berkas, 'utf8'));
  const laporan = (jenis) => buatLaporan(w.app.toko).buat(jenis);
  const baris = () => w.db.prepare('SELECT nama, jenis, notebook, sumber, oleh FROM unggahan_notebooklm ORDER BY id').all();
  const aksiLog = () => w.db.prepare("SELECT aksi FROM log_aksi WHERE aksi LIKE 'ASISTEN%' OR aksi LIKE 'NOTEBOOKLM%' ORDER BY id").all().map((r) => r.aksi);
  const kodeDari = (teks) => /\*ya ([A-Z0-9]{4})\*/.exec(teks)?.[1];
  return { ...w, g, berkas, token, laporan, baris, aksiLog, kodeDari, nb: w.app.notebooklm };
}

// ---------- config ----------

test('config NotebookLM: aktif kalau ketiganya terisi, sebagian saja salah ketik', () => {
  const data = path.join(__dirname, 'data');
  assert.equal(muatConfig({}, data).notebooklm.aktif, false);
  const c = muatConfig({ ...ENV_NB }, data).notebooklm;
  assert.equal(c.aktif, true);
  assert.equal(c.namaNotebook, 'C-BOS Roscik');
  assert.match(c.berkasToken, /runtime[\\/]notebooklm\.json$/);
  assert.equal(muatConfig({ ...ENV_NB, NOTEBOOKLM_NAMA_NOTEBOOK: 'Laporan Resto' }, data).notebooklm.namaNotebook, 'Laporan Resto');
  assert.throws(() => muatConfig({ NOTEBOOKLM_CLIENT_ID: 'x' }, data), /harus diisi bersama-sama/);
});

// ---------- klien ----------

test('unggah pertama: token ditukar, notebook dibuat, sumber Markdown dikirim lalu ditunggu sampai ACTIVE', async () => {
  const w = await siapkan();
  const l = w.laporan('harian');
  const hasil = await w.nb.unggahLaporan(l, { jenis: 'harian', oleh: PUSAT });

  assert.equal(hasil.state, 'ACTIVE');
  assert.deepEqual(w.g.log.map((x) => x.kunci), ['POST /token', 'POST /notebooks', 'POST /notebooks/nb1/sources', 'GET /notebooks/nb1/sources/s1', 'GET /notebooks/nb1/sources/s1']);
  const [, notebook, sumber] = w.g.log;
  assert.deepEqual(notebook.isi, { display_name: 'C-BOS Roscik' });
  assert.deepEqual(sumber.isi, { display_name: l.judul, mime_type: 'text/markdown', text_content: { content: l.teks } });
  assert.equal(sumber.headers.authorization, 'Bearer AT1');
  assert.equal(sumber.headers['x-goog-user-project'], 'proj-1');
  assert.equal(w.g.log[0].isi.refresh_token, 'RT-rahasia');
  assert.equal(w.g.log[0].isi.client_secret, 'csec');

  assert.deepEqual(w.token(), { refresh_token: 'RT-rahasia', notebook: 'notebooks/nb1', namaNotebook: 'C-BOS Roscik', jumlahNotebook: 1 });
  assert.deepEqual(w.baris(), [{ nama: l.nama, jenis: 'harian', notebook: 'notebooks/nb1', sumber: 'notebooks/nb1/sources/s1', oleh: PUSAT }]);
  assert.deepEqual(w.aksiLog(), ['NOTEBOOKLM_UNGGAH']);
});

test('unggahan kedua memakai notebook dan token yang sama; laporan yang sama tidak diunggah dua kali', async () => {
  const w = await siapkan();
  await w.nb.unggahLaporan(w.laporan('harian'), { jenis: 'harian', oleh: PUSAT });
  await w.nb.unggahLaporan(w.laporan('bulan-ini'), { jenis: 'bulan-ini', oleh: PUSAT });
  assert.equal(w.g.hitung(/^POST \/notebooks$/), 1, 'satu notebook');
  assert.equal(w.g.hitung(/^POST \/token$/), 1, 'token akses dipakai ulang');
  assert.equal(w.baris().length, 2);

  await assert.rejects(() => w.nb.unggahLaporan(w.laporan('harian'), { jenis: 'harian', oleh: PUSAT }), /sudah diunggah .* WIB.*sumber kembar/);
  assert.equal(w.g.hitung(/sources$/), 2, 'tidak ada permintaan ke Google untuk duplikat');

  await w.nb.unggahLaporan(w.laporan('harian'), { jenis: 'harian', oleh: PUSAT, ulang: true });
  assert.equal(w.baris().length, 3, '"ulang" mengunggah lagi');
});

test('notebook baru: unggahan berikutnya masuk notebook baru, laporan lama boleh diunggah lagi ke sana', async () => {
  const w = await siapkan();
  await w.nb.unggahLaporan(w.laporan('harian'), { jenis: 'harian', oleh: PUSAT });
  assert.equal(w.nb.notebookBaru(), true);
  assert.equal(w.token().notebook, undefined);
  assert.equal(w.token().refresh_token, 'RT-rahasia', 'masuknya tidak hilang');

  await w.nb.unggahLaporan(w.laporan('harian'), { jenis: 'harian', oleh: PUSAT });
  assert.deepEqual(w.g.log.filter((x) => x.kunci === 'POST /notebooks').map((x) => x.isi.display_name), ['C-BOS Roscik', 'C-BOS Roscik 2']);
  assert.equal(w.token().notebook, 'notebooks/nb2');
});

test('belum masuk, laporan terlalu besar: ditolak tanpa menghubungi Google', async () => {
  const w = await siapkan({ masuk: false });
  await assert.rejects(() => w.nb.unggahLaporan(w.laporan('harian'), { jenis: 'harian', oleh: PUSAT }), /belum terhubung.*notebooklm-masuk/);
  assert.equal(w.g.log.length, 0);

  fs.writeFileSync(w.berkas, JSON.stringify({ refresh_token: 'RT-rahasia' }));
  const besar = { ...w.laporan('harian'), teks: 'x'.repeat(1000001) };
  await assert.rejects(() => w.nb.unggahLaporan(besar, { jenis: 'harian', oleh: PUSAT }), /terlalu besar.*1 MB/);
  assert.equal(w.g.log.length, 0);
});

test('galat Google diterjemahkan jadi pesan untuk owner, tanpa detail teknis', async () => {
  const kasus = [
    ['POST /token', 400, { error: 'invalid_grant' }, /Izin NotebookLM habis atau dicabut.*notebooklm-masuk/],
    [/^POST \/notebooks$/, 403, { error: { code: 403, status: 'PERMISSION_DENIED', message: 'x', details: [{ reason: 'WORKSPACE_ACCOUNT_NOT_SUPPORTED' }] } }, /akun Workspace.*akun Google pribadi/],
    [/^POST \/notebooks$/, 403, { error: { code: 403, message: 'API belum aktif' } }, /API NotebookLM aktif di proyek Google Cloud/],
    [/^POST \/notebooks$/, 404, { error: { code: 404, message: 'Account not found for user.' } }, /notebook\.google\.com sekali/],
    [/^POST \/notebooks$/, 400, { error: { code: 400, message: 'bad   request\nbanget' } }, /menolak permintaannya: bad request banget/],
    [/^POST \/notebooks$/, 418, { error: {} }, /galat 418/],
  ];
  for (const [pola, status, isi, harapan] of kasus) {
    const w = await siapkan();
    w.g.suntik(typeof pola === 'string' ? new RegExp(`^${pola}$`) : pola, status, isi);
    await assert.rejects(() => w.nb.unggahLaporan(w.laporan('harian'), { jenis: 'harian', oleh: PUSAT }), harapan);
    assert.equal(w.baris().length, 0, 'tidak tercatat sebagai terunggah');
  }
});

test('token akses ditolak (401) sekali: minta token baru dan ulangi; 429 dan 5xx diulang dengan jeda', async () => {
  const w = await siapkan();
  w.g.suntik(/^POST \/notebooks$/, 401, { error: { code: 401 } });
  w.g.suntik(/sources$/, 429, { error: { code: 429, details: [{ retryDelay: '3s' }] } });
  w.g.suntik(/^GET /, 503, { error: { code: 503 } });
  const hasil = await w.nb.unggahLaporan(w.laporan('harian'), { jenis: 'harian', oleh: PUSAT });
  assert.equal(hasil.state, 'ACTIVE');
  assert.equal(w.g.hitung(/^POST \/token$/), 2, 'token diminta lagi sesudah 401');
  assert.equal(w.g.hitung(/sources$/), 2, 'dikirim ulang sesudah 429');

  const terus = await siapkan();
  for (let i = 0; i < 3; i += 1) terus.g.suntik(/^POST \/notebooks$/, 429, { error: { code: 429 } });
  await assert.rejects(() => terus.nb.unggahLaporan(terus.laporan('harian'), { jenis: 'harian', oleh: PUSAT }), /Kuota NotebookLM sedang penuh/);
});

test('sumber FAILED: notebook penuh disarankan "notebooklm baru"; lewat batas tunggu dianggap masih diproses', async () => {
  const penuh = await siapkan({ g: google({ gagalSumber: { code: 8, message: 'The source limit has been exceeded.' } }) });
  await assert.rejects(() => penuh.nb.unggahLaporan(penuh.laporan('harian'), { jenis: 'harian', oleh: PUSAT }), /Notebook sudah penuh.*notebooklm baru/);
  assert.equal(penuh.baris().length, 0);

  const kebesaran = await siapkan({ g: google({ gagalSumber: { code: 3, message: 'Source exceeds the maximum allowed length.' } }) });
  await assert.rejects(() => kebesaran.nb.unggahLaporan(kebesaran.laporan('harian'), { jenis: 'harian', oleh: PUSAT }), /menolak isi laporannya: Source exceeds/);

  const lambat = await siapkan({ g: google({ selamanyaProses: true }) });
  const hasil = await lambat.nb.unggahLaporan(lambat.laporan('harian'), { jenis: 'harian', oleh: PUSAT });
  assert.equal(hasil.state, 'PROCESSING');
  assert.match(lambat.nb.uraikan(hasil), /Masih diproses NotebookLM/);
  assert.equal(lambat.baris().length, 1, 'laporannya sudah terkirim, jadi tercatat');
});

test('notebook yang tersimpan sudah dihapus owner: dibuat yang baru sekali, bukan berulang', async () => {
  const w = await siapkan();
  fs.writeFileSync(w.berkas, JSON.stringify({ refresh_token: 'RT-rahasia', notebook: 'notebooks/hilang', namaNotebook: 'C-BOS Roscik', jumlahNotebook: 1 }));
  w.g.suntik(/^POST \/notebooks\/hilang\/sources$/, 404, { error: { code: 404, message: 'Notebook not found' } });
  await w.nb.unggahLaporan(w.laporan('harian'), { jenis: 'harian', oleh: PUSAT });
  assert.deepEqual(w.g.log.filter((x) => x.kunci === 'POST /notebooks').map((x) => x.isi.display_name), ['C-BOS Roscik 2']);
  assert.equal(w.token().notebook, 'notebooks/nb1');

  const habis = await siapkan();
  habis.g.suntik(/^POST \/notebooks$/, 200, { name: 'notebooks/baru' });
  habis.g.suntik(/^POST \/notebooks\/baru\/sources$/, 404, { error: { code: 404, message: 'Notebook not found' } });
  await assert.rejects(() => habis.nb.unggahLaporan(habis.laporan('harian'), { jenis: 'harian', oleh: PUSAT }), /galat 404/);
  assert.equal(habis.g.hitung(/^POST \/notebooks$/), 1, 'notebook yang baru dibuat tidak dibuat ulang');
});

// ---------- perintah owner ----------

test('"notebooklm status" dan perintah tanpa konfigurasi', async () => {
  const w = await siapkan({ masuk: false });
  assert.match(await w.kirim(PUSAT, 'notebooklm'), /belum terhubung ke akun Google.*npm run notebooklm-masuk/s);

  fs.writeFileSync(w.berkas, JSON.stringify({ refresh_token: 'RT-rahasia' }));
  assert.match(await w.kirim(PUSAT, 'notebooklm status'), /NotebookLM terhubung\. Notebook dibuat saat unggahan pertama\.\nBelum ada laporan yang diunggah\./);

  const polos = buat({ dirData: DATA_ASLI, env: { PUSAT: '08333000001' } });
  await polos.siap;
  assert.match(await polos.kirim(PUSAT, 'notebooklm harian'), /NotebookLM belum diatur di server ini.*NOTEBOOKLM_CLIENT_ID/);
  assert.doesNotMatch(await polos.kirim(PUSAT, 'bantuan'), /notebooklm \[harian/, 'tidak ada di daftar perintah kalau belum diatur');
});

test('"notebooklm harian": kabar proses, hasil, lalu menolak duplikat kecuali "ulang"; "baru" membuka notebook baru', async () => {
  const w = await siapkan();
  assert.match(await w.kirim(PUSAT, 'bantuan'), /notebooklm \[harian\|/);

  const balasan = await w.kirim(PUSAT, 'NotebookLM Harian');
  const [proses, hasil] = balasan.split('\n---\n');
  assert.match(proses, /⏳ Mengunggah "Laporan Roscik: hari ini/);
  assert.match(hasil, /✅ Terunggah ke NotebookLM: Laporan Roscik: hari ini.*\nNotebook: C-BOS Roscik$/s);
  assert.equal(w.baris()[0].oleh, PUSAT);

  assert.match(await w.kirim(PUSAT, 'notebooklm harian'), /sudah diunggah .* WIB/);
  assert.equal(w.baris().length, 1);
  assert.match(await w.kirim(PUSAT, 'notebooklm harian ulang'), /✅ Terunggah/);
  assert.equal(w.baris().length, 2);

  assert.match(await w.kirim(PUSAT, 'notebooklm status'), /Notebook: "C-BOS Roscik"\.\nUnggahan terakhir:\n- roscik-harian-2026-12-06\.md \(2026-12-06 12:00 WIB\)/);
  assert.match(await w.kirim(PUSAT, 'notebooklm baru'), /notebook baru/);
  assert.match(await w.kirim(PUSAT, 'notebooklm bulan ini'), /✅ Terunggah/);
  assert.equal(w.g.log.filter((x) => x.kunci === 'POST /notebooks').length, 2);
});

test('perintah: galat Google sampai ke owner sebagai pesan jelas; periode tanpa data; kalimat biasa tetap ke AI', async () => {
  const w = await siapkan({ llm: skrip(jawab('Itu alat catatan dari Google.')) });
  w.g.suntik(/^POST \/notebooks$/, 403, { error: { details: [{ reason: 'WORKSPACE_ACCOUNT_NOT_SUPPORTED' }] } });
  assert.match(await w.kirim(PUSAT, 'notebooklm harian'), /⚠️ Akun Google yang terhubung adalah akun Workspace/);
  assert.equal(w.baris().length, 0);
  assert.match(await w.kirim(PUSAT, 'notebooklm mingguan'), /Belum ada data untuk periode itu/);
  assert.match(await w.kirim(PUSAT, 'notebooklm status ulang'), /Itu alat catatan dari Google/, '"status ulang" bukan perintah, jadi diteruskan ke AI');
  assert.match(await w.kirim(PUSAT, 'notebooklm itu apa sih?'), /Itu alat catatan dari Google/);
});

// ---------- usulan asisten ----------

test('asisten mengusulkan unggahan: tidak ada yang keluar sebelum owner membalas "ya", lalu hasilnya menyusul', async () => {
  const llm = skrip(panggil('usul_unggah_notebooklm', { jenis: 'harian' }), jawab('Sudah kuajukan, tinggal kamu konfirmasi.'));
  const w = await siapkan({ llm });
  const definisi = w.app.asisten.alat.definisi.find((d) => d.function.name === 'usul_unggah_notebooklm');
  assert.deepEqual(Object.keys(definisi.function.parameters.properties), ['jenis'], 'AI hanya memilih jenis laporan, tidak ada tujuan atau isi');

  const [jawaban, konfirmasi] = (await w.kirim(PUSAT, 'tolong masukkan laporan hari ini ke notebooklm')).split('\n---\n');
  assert.equal(jawaban, 'Sudah kuajukan, tinggal kamu konfirmasi.');
  assert.match(konfirmasi, /BELUM dijalankan\nUNGGAH laporan ke NotebookLM\nLaporan Roscik: hari ini/);
  assert.match(konfirmasi, /Notebook: "C-BOS Roscik" di akun Google yang terhubung\./);
  assert.equal(w.g.log.length, 0, 'mengusulkan tidak menghubungi Google');
  assert.equal(w.baris().length, 0);

  const kode = w.kodeDari(konfirmasi);
  assert.doesNotMatch(JSON.stringify(llm.masuk), new RegExp(`${kode}|RT-rahasia`), 'AI tidak melihat kode usulan maupun token');

  const langsung = await w.kirim(PUSAT, `ya ${kode}`);
  assert.match(langsung, /⏳ Mengunggah "Laporan Roscik: hari ini/);
  await w.app.asisten.usulan.selesai();
  assert.match(w.balasan(PUSAT), /✅ Terunggah ke NotebookLM: Laporan Roscik: hari ini/);
  assert.equal(w.baris().length, 1);
  assert.equal(w.baris()[0].oleh, `asisten:${PUSAT}`);
  assert.deepEqual(w.aksiLog(), ['ASISTEN_USUL', 'NOTEBOOKLM_UNGGAH', 'ASISTEN_JALAN']);

  assert.match(await w.kirim(PUSAT, `ya ${kode}`), /sudah dijalankan/);
  assert.equal(w.g.hitung(/sources$/), 1, '"ya" kedua tidak mengunggah lagi');
});

test('usulan unggahan gagal di Google: usulannya GAGAL, owner diberi tahu, tidak tercatat terunggah', async () => {
  const llm = skrip(panggil('usul_unggah_notebooklm', { jenis: 'harian' }), jawab('Sudah kuajukan.'));
  const w = await siapkan({ llm });
  w.g.suntik(/^POST \/notebooks$/, 429, { error: { code: 429 } });
  w.g.suntik(/^POST \/notebooks$/, 429, { error: { code: 429 } });
  w.g.suntik(/^POST \/notebooks$/, 429, { error: { code: 429 } });
  const kode = w.kodeDari(await w.kirim(PUSAT, 'masukkan laporan hari ini ke notebooklm'));
  await w.kirim(PUSAT, `ya ${kode}`);
  await w.app.asisten.usulan.selesai();
  assert.match(w.balasan(PUSAT), /⚠️ Tidak dijalankan: Kuota NotebookLM sedang penuh/);
  const u = w.db.prepare('SELECT status, hasil FROM usulan_aksi').get();
  assert.equal(u.status, 'GAGAL');
  assert.match(u.hasil, /Kuota NotebookLM/);
  assert.equal(w.baris().length, 0);
  assert.deepEqual(w.aksiLog(), ['ASISTEN_USUL', 'ASISTEN_GAGAL']);
});

test('usulan unggahan ditolak sejak awal: belum masuk, duplikat, tanpa data, jenis salah', async () => {
  const w = await siapkan({ masuk: false, llm: skrip(jawab('ok')) });
  const jalan = (a) => w.app.asisten.alat.jalankan('usul_unggah_notebooklm', a, { jid: PUSAT, konfirmasi: [] });
  assert.match(jalan({ jenis: 'harian' }).pesan, /belum terhubung/);

  fs.writeFileSync(w.berkas, JSON.stringify({ refresh_token: 'RT-rahasia' }));
  assert.match(jalan({ jenis: 'tahunan' }).pesan, /jenis harus salah satu dari/);
  assert.match(jalan({ jenis: 'mingguan' }).pesan, /Belum ada data/);
  assert.equal(jalan({ jenis: 'harian' }).sukses, true);

  await w.nb.unggahLaporan(w.laporan('harian'), { jenis: 'harian', oleh: PUSAT });
  assert.match(jalan({ jenis: 'harian' }).pesan, /sudah diunggah/);
});

test('tanpa NotebookLM: tool usulnya tidak ada dan asisten tidak diberi tahu bisa mengunggah', async () => {
  const w = await siapkan({ llm: skrip(jawab('ok')), env: { NOTEBOOKLM_CLIENT_ID: '', NOTEBOOKLM_CLIENT_SECRET: '', NOTEBOOKLM_PROJECT: '' } });
  assert.equal(w.app.notebooklm, null);
  assert.ok(!w.app.asisten.alat.definisi.some((d) => d.function.name === 'usul_unggah_notebooklm'));
  assert.ok(!w.app.asisten.usulan.ajukan({ jid: PUSAT, jenis: 'notebooklm_unggah', data: { jenis: 'harian' } }).sukses);
});

test('asisten tidak boleh mengaku sudah mengunggah', async () => {
  const llm = skrip(jawab('Beres, sudah kuunggah ke NotebookLM ya.'), jawab('Belum, aku hanya bisa mengajukannya dan kamu yang mengonfirmasi.'));
  const w = await siapkan({ llm });
  assert.equal(await w.kirim(PUSAT, 'gimana laporan tadi?'), 'Belum, aku hanya bisa mengajukannya dan kamu yang mengonfirmasi.');
  assert.equal(w.g.log.length, 0);
});

test('prompt asisten menyebut kemampuan unggah hanya kalau NotebookLM diatur', async () => {
  const llmDengan = skrip(jawab('ok'));
  const dengan = await siapkan({ llm: llmDengan });
  await dengan.kirim(PUSAT, 'halo, apa kabar?');
  const promptDengan = llmDengan.masuk[0][0].content;
  assert.match(promptDengan, /usul_unggah_notebooklm/);
  assert.match(promptDengan, /unggah laporan ke NotebookLM\. Mengusulkan/);
  assert.doesNotMatch(promptDengan, /owner yang mengunggah/);

  const llmTanpa = skrip(jawab('ok'));
  const tanpa = await siapkan({ llm: llmTanpa, env: { NOTEBOOKLM_CLIENT_ID: '', NOTEBOOKLM_CLIENT_SECRET: '', NOTEBOOKLM_PROJECT: '' } });
  await tanpa.kirim(PUSAT, 'halo, apa kabar?');
  const promptTanpa = llmTanpa.masuk[0][0].content;
  assert.match(promptTanpa, /Kamu belum bisa mengunggahnya ke NotebookLM; owner yang mengunggah/);
  assert.doesNotMatch(promptTanpa, /usul_unggah_notebooklm/);
});

// ---------- login ----------

test('login: tautan PKCE, penukaran kode menyimpan refresh token tanpa menghapus notebook yang dipakai', async () => {
  const g = google();
  const w = await siapkan({ masuk: false, g });
  fs.writeFileSync(w.berkas, JSON.stringify({ refresh_token: 'RT-lama', notebook: 'notebooks/nb7', namaNotebook: 'C-BOS Roscik', jumlahNotebook: 7 }));
  const masuk = buatMasuk({ config: w.config, fetchFn: g.fetchFn });

  const { url, verifier, state } = masuk.mulai('http://127.0.0.1:5555');
  const q = new URL(url).searchParams;
  assert.equal(new URL(url).origin + new URL(url).pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(q.get('client_id'), 'cid');
  assert.equal(q.get('redirect_uri'), 'http://127.0.0.1:5555');
  assert.equal(q.get('scope'), 'https://www.googleapis.com/auth/notebook');
  assert.equal(q.get('access_type'), 'offline');
  assert.equal(q.get('prompt'), 'consent');
  assert.equal(q.get('code_challenge_method'), 'S256');
  assert.equal(q.get('code_challenge'), require('node:crypto').createHash('sha256').update(verifier).digest('base64url'));
  assert.equal(q.get('state'), state);
  assert.doesNotMatch(url, /csec/, 'rahasia klien tidak ikut di tautan');

  await masuk.selesai({ kode: 'KODE-X', verifier, redirect: 'http://127.0.0.1:5555' });
  assert.deepEqual(g.log[0].isi, { client_id: 'cid', client_secret: 'csec', code: 'KODE-X', code_verifier: verifier, redirect_uri: 'http://127.0.0.1:5555', grant_type: 'authorization_code' });
  const tersimpan = w.token();
  assert.equal(tersimpan.refresh_token, 'RT-baru');
  assert.equal(tersimpan.notebook, 'notebooks/nb7');
  assert.equal(tersimpan.jumlahNotebook, 7);
  assert.match(tersimpan.masuk_at, /^\d{4}-\d{2}-\d{2}T/);

  g.suntik(/^POST \/token$/, 400, { error: 'invalid_grant', error_description: 'Bad Request' });
  await assert.rejects(() => masuk.selesai({ kode: 'salah', verifier, redirect: 'x' }), /Bad Request/);
  g.suntik(/^POST \/token$/, 200, { access_token: 'AT' });
  await assert.rejects(() => masuk.selesai({ kode: 'k', verifier, redirect: 'x' }), /tidak memberi refresh token/);
  assert.equal(w.token().refresh_token, 'RT-baru', 'penukaran yang gagal tidak merusak yang lama');
});

test('login: alamat pengalihan yang ditempel di terminal dibaca, kode polos juga', () => {
  assert.deepEqual(bacaTempelan('http://127.0.0.1:5555/?state=abc&code=4%2F0AX&scope=x'), { kode: '4/0AX', state: 'abc', galat: null });
  assert.deepEqual(bacaTempelan('  http://127.0.0.1:5555/?error=access_denied&state=abc '), { kode: null, state: 'abc', galat: 'access_denied' });
  assert.deepEqual(bacaTempelan('4/0AX-kode'), { kode: '4/0AX-kode', state: null, galat: null });
  assert.equal(bacaTempelan('   '), null);
  assert.equal(bacaTempelan('http://[bukan url'), null);
});
