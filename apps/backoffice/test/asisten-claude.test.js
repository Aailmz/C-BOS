// Mesin Claude Code untuk asisten owner: server MCP lokal, CLI yang dikunci, penjaga yang sama, dan cadangan ke model API.
// CLI-nya ditiru (tiruan/claude.js, sengaja di luar folder test/ karena `node --test` menjalankan semua berkas di
// dalamnya sebagai tes); yang diuji di sini kontrak kita dengan CLI, bukan CLI aslinya.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { muatConfig } = require('../src/config');
const { buatBiaya } = require('../src/biaya');
const { buatServerMcp } = require('../src/asisten/mcp');
const { susunPrompt } = require('../src/asisten/claude');
const { buat, jid, PUSAT } = require('./bantu');

const TIRUAN = path.join(__dirname, '..', 'tiruan', 'claude.js');
const DUA_PUSAT = { PUSAT: '08333000001,08333000002', ASISTEN_PENYEDIA: 'claude' };

// ---------- config ----------

test('config: penyedia asisten bawaan deepseek, claude lewat env, selain itu ditolak', () => {
  const data = path.join(__dirname, 'data');
  assert.equal(muatConfig({}, data).asisten.penyedia, 'deepseek');
  const c = muatConfig({ ASISTEN_PENYEDIA: ' Claude ', ASISTEN_CLAUDE_BIN: 'C:\\alat\\claude.exe', ASISTEN_CLAUDE_MODEL: 'opus' }, data).asisten;
  assert.equal(c.penyedia, 'claude');
  assert.deepEqual(c.claude, { bin: 'C:\\alat\\claude.exe', model: 'opus' });
  assert.throws(() => muatConfig({ ASISTEN_PENYEDIA: 'gpt' }, data), /ASISTEN_PENYEDIA/);
});

// ---------- server MCP ----------

function minta(port, { method = 'POST', host, token, body, path: jalur = '/mcp' } = {}) {
  return new Promise((selesai, gagal) => {
    const isi = body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body);
    const headers = { host: host || `127.0.0.1:${port}`, 'content-type': 'application/json', 'content-length': Buffer.byteLength(isi) };
    if (token) headers.authorization = `Bearer ${token}`;
    const req = http.request({ host: '127.0.0.1', port, path: jalur, method, headers }, (res) => {
      let teks = '';
      res.on('data', (d) => { teks += d; });
      res.on('end', () => selesai({ status: res.statusCode, json: teks ? JSON.parse(teks) : null }));
    });
    req.on('error', gagal);
    req.end(isi);
  });
}

async function siapkanMcp() {
  const alat = {
    definisi: [{ type: 'function', function: { name: 'halo', description: 'Menyapa', parameters: { type: 'object', properties: { siapa: { type: 'string' } } } } }],
    jalankan: (nama, argumen, konteks) => (nama === 'halo' ? { sukses: true, jid: konteks.jid, siapa: argumen?.siapa } : { sukses: false, pesan: 'tidak ada' }),
  };
  const mcp = buatServerMcp({ alat, pengganti: null });
  const akses = await mcp.daftarkan({ jid: 'owner@s.whatsapp.net', konfirmasi: [] });
  const port = Number(new URL(akses.url).port);
  return { mcp, akses, port };
}

test('server MCP: hanya loopback dengan token yang berlaku, dan tool berjalan atas nama pemilik token', async (t) => {
  const { mcp, akses, port } = await siapkanMcp();
  t.after(() => mcp.tutup());
  assert.match(akses.url, /^http:\/\/127\.0\.0\.1:\d+\/mcp$/);

  assert.equal((await minta(port, { body: { jsonrpc: '2.0', id: 1, method: 'ping' } })).status, 401, 'tanpa token');
  assert.equal((await minta(port, { token: 'salah', body: { jsonrpc: '2.0', id: 1, method: 'ping' } })).status, 401, 'token salah');
  assert.equal((await minta(port, { token: akses.token, host: 'situs.jahat.example', body: { jsonrpc: '2.0', id: 1, method: 'ping' } })).status, 403, 'nama host asing');
  assert.equal((await minta(port, { token: akses.token, path: '/lain', body: {} })).status, 404);
  assert.equal((await minta(port, { token: akses.token, method: 'GET' })).status, 405);
  assert.equal((await minta(port, { token: akses.token, body: '{bukan json' })).status, 400);

  const init = await minta(port, { token: akses.token, body: { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } } });
  assert.equal(init.json.result.protocolVersion, '2025-06-18');
  assert.deepEqual(init.json.result.capabilities, { tools: { listChanged: false } });

  const daftar = await minta(port, { token: akses.token, body: { jsonrpc: '2.0', id: 2, method: 'tools/list' } });
  assert.deepEqual(daftar.json.result.tools.map((x) => [x.name, x.description, x.inputSchema.type]), [['halo', 'Menyapa', 'object']]);

  const panggilan = await minta(port, { token: akses.token, body: { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'halo', arguments: { siapa: 'dunia' } } } });
  assert.deepEqual(JSON.parse(panggilan.json.result.content[0].text), { sukses: true, jid: 'owner@s.whatsapp.net', siapa: 'dunia' });
  assert.equal(panggilan.json.result.isError, false);

  const tidakAda = await minta(port, { token: akses.token, body: { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'hapus_semua', arguments: {} } } });
  assert.equal(tidakAda.json.result.isError, true);
  assert.equal((await minta(port, { token: akses.token, body: { jsonrpc: '2.0', id: 5, method: 'resources/list' } })).json.error.code, -32601);

  const notif = await minta(port, { token: akses.token, body: { jsonrpc: '2.0', method: 'notifications/initialized' } });
  assert.equal(notif.status, 202, 'notifikasi tidak dibalas');

  akses.lepas();
  assert.equal((await minta(port, { token: akses.token, body: { jsonrpc: '2.0', id: 6, method: 'ping' } })).status, 401, 'token hangus setelah dilepas');
});

test('server MCP: tiap panggilan CLI punya token sendiri dengan konteks sendiri', async (t) => {
  const { mcp, akses, port } = await siapkanMcp();
  t.after(() => mcp.tutup());
  const lain = await mcp.daftarkan({ jid: 'owner2@s.whatsapp.net', konfirmasi: [] });
  assert.notEqual(lain.token, akses.token);
  const bacaJid = async (token) => JSON.parse((await minta(port, { token, body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'halo', arguments: {} } } })).json.result.content[0].text).jid;
  assert.equal(await bacaJid(akses.token), 'owner@s.whatsapp.net');
  assert.equal(await bacaJid(lain.token), 'owner2@s.whatsapp.net');
});

// ---------- mesin Claude (CLI tiruan) ----------

const skrip = (...langkah) => {
  const masuk = [];
  let i = 0;
  const llm = async (messages, tools) => {
    masuk.push({ messages, tools });
    const l = langkah[Math.min(i, langkah.length - 1)];
    i += 1;
    return typeof l === 'function' ? l(messages) : l;
  };
  llm.masuk = masuk;
  return llm;
};

async function siapkan(t, { mode = 'jawab', llm = null, kedaluwarsa, batasMs, env = DUA_PUSAT } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cbos-tes-claude-'));
  const catatan = path.join(dir, 'catatan.jsonl');
  const w = buat({
    llmKonsul: llm,
    env,
    asistenOpsi: {
      claude: {
        bin: process.execPath,
        awalan: [TIRUAN],
        batasMs,
        // Env induk berisi rahasia; yang boleh sampai ke CLI hanya yang ada di daftar putih
        env: { PATH: process.env.PATH, Path: process.env.Path, SystemRoot: process.env.SystemRoot, SECRET_TES: 'rahasia', AI_KONSUL_API_KEY: 'kunci', WEB_PASSWORD: 'sandi' },
        envTambahan: { FAKE_MODE: mode, FAKE_LOG: catatan, ...(kedaluwarsa ? { FAKE_EXPIRES: kedaluwarsa } : {}) },
      },
    },
  });
  await w.siap;
  t.after(async () => { await w.app.asisten?.tutup(); fs.rmSync(dir, { recursive: true, force: true }); });
  const biaya = buatBiaya(w.app.toko);
  const ajukanBiaya = () => biaya.ajukan({ outlet: 'CTH1', kategori: 'GAS', nominal: 150000, keterangan: 'gas 3 tabung', pelapor: jid('628222000001') });
  const panggilanCli = () => (fs.existsSync(catatan) ? fs.readFileSync(catatan, 'utf8').trim().split('\n').map((b) => JSON.parse(b)) : []);
  const statusBiaya = (id) => w.db.prepare('SELECT status FROM biaya WHERE id = ?').get(id).status;
  const kodeDari = (teks) => /\*ya ([A-Z0-9]{4})\*/.exec(teks)?.[1];
  return { ...w, ajukanBiaya, panggilanCli, statusBiaya, kodeDari };
}

test('asisten lewat Claude Code: jawaban owner datang dari CLI yang terkunci, tanpa rahasia di env-nya', async (t) => {
  const w = await siapkan(t);
  assert.equal(await w.kirim(PUSAT, 'gimana kabar warung hari ini?'), 'Jawaban dari mesin tiruan.');

  const [cli] = w.panggilanCli();
  const { args } = cli;
  const nilai = (bendera) => args[args.indexOf(bendera) + 1];
  assert.ok(args.includes('-p'));
  assert.equal(nilai('--output-format'), 'json');
  assert.equal(nilai('--tools'), '', 'tanpa tool bawaan: tidak ada Bash, berkas, atau web');
  assert.ok(args.includes('--strict-mcp-config'), 'hanya server MCP kita');
  assert.equal(nilai('--allowedTools'), 'mcp__cbos');
  assert.equal(nilai('--permission-mode'), 'dontAsk');
  assert.ok(args.includes('--disable-slash-commands'));
  assert.equal(nilai('--setting-sources'), '', 'tanpa pengaturan dan skill milik pengguna mesin');
  assert.ok(args.includes('--no-session-persistence'));
  assert.ok(!args.includes('--resume') && !args.includes('--continue') && !args.includes('--bare'));
  assert.equal(nilai('--model'), 'sonnet');

  assert.deepEqual(cli.env, [], 'kunci dan password lain tidak diwariskan ke CLI');
  assert.ok(cli.punyaPath);
  assert.match(cli.sistem, /Asisten Bisnis Roscik/);
  assert.doesNotMatch(cli.sistem, /DeepSeek|Anthropic|Claude/i, 'prompt tidak menyebut vendor atau model');
  assert.match(cli.sistem, /jangan menyebut nama vendor atau model/);
  assert.equal(cli.stdin, 'PESAN OWNER SEKARANG (jawab ini):\ngimana kabar warung hari ini?');
  assert.match(cli.mcp.url, /^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
  assert.match(cli.mcp.headers.Authorization, /^Bearer [0-9a-f]{48}$/);
  assert.ok(!fs.existsSync(path.dirname(cli.cwd)), 'folder kerja sementara dihapus sesudah selesai');
});

test('riwayat obrolan ikut di prompt giliran berikutnya (tanpa --resume)', async (t) => {
  const w = await siapkan(t);
  await w.kirim(PUSAT, 'cabang mana yang paling ramai?');
  await w.kirim(PUSAT, 'kalau gitu?');
  const [, kedua] = w.panggilanCli();
  assert.equal(kedua.stdin, 'RIWAYAT OBROLAN (paling lama di atas):\nOwner: cabang mana yang paling ramai?\nKamu: Jawaban dari mesin tiruan.\n\nPESAN OWNER SEKARANG (jawab ini):\nkalau gitu?');
  assert.equal(susunPrompt([], 'halo', null), 'PESAN OWNER SEKARANG (jawab ini):\nhalo');
});

test('Claude memanggil tool lewat server MCP kita: hasilnya dari kode, bukan karangan', async (t) => {
  const w = await siapkan(t, { mode: 'cabang' });
  const tool = w.app.asisten.alat.definisi.length;
  assert.equal(await w.kirim(PUSAT, 'ada berapa cabang?'), `Ada ${w.config.outlet.length} cabang. Tool tersedia: ${tool}.`);
});

test('usulan dari Claude: tetap hanya usulan, kode tidak terlihat mesin, dan jalan lewat "ya <kode>" dari owner', async (t) => {
  const w = await siapkan(t, { mode: 'usul' });
  w.ajukanBiaya();

  const balasan = await w.kirim(PUSAT, 'tolong setujui biaya gas yang tadi');
  const [jawaban, konfirmasi] = balasan.split('\n---\n');
  assert.equal(jawaban, 'Sudah kuajukan, tinggal kamu konfirmasi.');
  assert.match(konfirmasi, /BELUM dijalankan/);
  assert.equal(w.statusBiaya(1), 'MENUNGGU');

  const kode = w.kodeDari(konfirmasi);
  assert.ok(kode);
  assert.doesNotMatch(JSON.stringify(w.panggilanCli()), new RegExp(kode), 'mesin tidak pernah melihat kodenya');

  assert.match(await w.kirim(PUSAT, `ya ${kode}`), /✅ Disetujui: #1/);
  assert.equal(w.panggilanCli().length, 1, '"ya <kode>" ditangani kode, tidak lewat mesin');
  assert.equal(w.statusBiaya(1), 'DISETUJUI');
  const usul = w.db.prepare('SELECT jid FROM usulan_aksi').get();
  assert.equal(usul.jid, PUSAT, 'usulan terikat ke nomor owner yang bertanya');
});

test('penjaga klaim berlaku juga untuk Claude: dikoreksi sekali, lalu ditolak kalau tetap mengaku', async (t) => {
  const w = await siapkan(t, { mode: 'klaim' });
  assert.equal(await w.kirim(PUSAT, 'bagaimana soal biaya gas?'), 'Maaf, aku belum menyetujuinya; aku hanya bisa mengajukan.');
  const [pertama, kedua] = w.panggilanCli();
  assert.doesNotMatch(pertama.stdin, /KOREKSI SISTEM/);
  assert.match(kedua.stdin, /\[KOREKSI SISTEM, bukan dari owner\]/);

  const w2 = await siapkan(t, { mode: 'klaim-terus' });
  assert.match(await w2.kirim(PUSAT, 'bagaimana soal biaya gas?'), /hanya bisa mengajukan usulan/);
});

test('Claude gagal: asisten pindah ke model API cadangan, owner tidak melihat galatnya', async (t) => {
  const llm = skrip({ role: 'assistant', content: 'Ini dari mesin cadangan.' });
  const w = await siapkan(t, { mode: 'galat-login', llm });
  assert.equal(await w.kirim(PUSAT, 'halo, apa kabar?'), 'Ini dari mesin cadangan.');
  assert.equal(llm.masuk.length, 1);
});

test('Claude gagal dan tidak ada cadangan: pesan generik ke owner, tanpa detail teknis', async (t) => {
  const w = await siapkan(t, { mode: 'galat-login' });
  const balasan = await w.kirim(PUSAT, 'halo, apa kabar?');
  assert.match(balasan, /AI-nya sedang tidak bisa dihubungi/);
  assert.doesNotMatch(balasan, /login|claude|api key/i);
});

test('Claude melewati batas waktu: dihentikan, lalu pindah ke cadangan', async (t) => {
  const llm = skrip({ role: 'assistant', content: 'Cadangan menjawab.' });
  const w = await siapkan(t, { mode: 'lambat', llm, batasMs: 300 });
  assert.equal(await w.kirim(PUSAT, 'halo, apa kabar?'), 'Cadangan menjawab.');
});

test('izin akses hampir habis: pusat diberi tahu sekali per 12 jam, tanpa menyebut nama mesinnya', async (t) => {
  const soon = new Date(Date.parse('2026-12-06T05:00:00.000Z') + 5 * 86400000).toISOString();
  const w = await siapkan(t, { kedaluwarsa: soon });
  const balasan = await w.kirim(PUSAT, 'halo, apa kabar?');
  const peringatan = w.db.prepare('SELECT teks FROM peringatan').all().map((r) => r.teks);
  assert.equal(peringatan.length, 1);
  assert.match(peringatan[0], /habis sekitar 5 hari lagi/);
  assert.doesNotMatch(peringatan[0], /claude|anthropic/i);
  assert.match(balasan, /Jawaban dari mesin tiruan/);

  await w.kirim(PUSAT, 'terus gimana?');
  assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM peringatan').get().n, 1, 'tidak diulang dalam 12 jam');
  w.maju(13 * 60);
  await w.kirim(PUSAT, 'dan sekarang?');
  assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM peringatan').get().n, 2, 'diingatkan lagi sesudah 12 jam');
});

test('izin akses masih lama: tidak ada peringatan', async (t) => {
  const w = await siapkan(t, { kedaluwarsa: new Date(Date.parse('2026-12-06T05:00:00.000Z') + 200 * 86400000).toISOString() });
  await w.kirim(PUSAT, 'halo, apa kabar?');
  assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM peringatan').get().n, 0);
});

test('penyedia deepseek (bawaan): tidak ada server atau proses Claude yang dibuat', async (t) => {
  const llm = skrip({ role: 'assistant', content: 'Dari model API.' });
  const w = await siapkan(t, { llm, env: { PUSAT: '08333000001,08333000002' } });
  assert.equal(await w.kirim(PUSAT, 'halo, apa kabar?'), 'Dari model API.');
  assert.deepEqual(w.panggilanCli(), []);
});
