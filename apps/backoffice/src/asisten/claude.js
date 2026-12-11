// Mesin asisten lewat Claude Code (`claude -p`) yang sudah login. Dijalankan terkunci:
// - tanpa tool bawaan (`--tools ""`), tanpa skill, pengaturan pengguna, atau MCP lain: hanya server alat C-BOS di mcp.js;
// - dari folder kerja kosong, dengan env minimal (kunci lain di .env tidak ikut);
// - tanpa menyimpan sesi, dan tanpa `--resume`: system prompt (berisi DATA) dikirim segar tiap giliran, riwayat dari kita.
// Jawabannya tetap lewat penjaga dan konfirmasi C-BOS, jadi mesin ini tidak punya hak lebih dari mesin lain.
// Semua galat CLI hanya masuk log server; pesan ke owner tetap generik.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const BATAS_MS = 120000;
const MAKS_KELUARAN = 4 * 1024 * 1024;
// Yang boleh diwarisi proses CLI: cukup untuk berjalan dan masuk. Kunci DeepSeek, password web, dan secret bridge tidak ikut.
const ENV_DIIZINKAN = [
  'PATH', 'Path', 'PATHEXT', 'SystemRoot', 'SYSTEMROOT', 'ComSpec', 'COMSPEC', 'TEMP', 'TMP', 'TMPDIR',
  'HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'XDG_CONFIG_HOME', 'LANG', 'LC_ALL',
  'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy', 'NODE_EXTRA_CA_CERTS',
  'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY',
];
const MIRIP_LOGIN = /login|log in|expired|unauthori[sz]ed|401|credential|oauth|authenticat/i;

class GalatMesin extends Error {
  constructor(pesan, { login = false } = {}) {
    super(pesan);
    this.login = login;
  }
}

function susunPrompt(riwayat, pertanyaan, koreksi) {
  const baris = [];
  if (riwayat.length) {
    baris.push('RIWAYAT OBROLAN (paling lama di atas):');
    for (const r of riwayat) baris.push(`${r.role === 'user' ? 'Owner' : 'Kamu'}: ${r.content}`);
    baris.push('');
  }
  baris.push('PESAN OWNER SEKARANG (jawab ini):', pertanyaan);
  if (koreksi) baris.push('', koreksi);
  return baris.join('\n');
}

// mcp: dari buatServerMcp. awalan, envTambahan, spawnFn: untuk tes dan untuk bin yang berupa skrip.
function buatPenyediaClaude({ mcp, bin = 'claude', model = 'sonnet', batasMs = BATAS_MS, awalan = [], envTambahan = {}, spawnFn = spawn, env = process.env }) {
  const lingkungan = () => {
    const e = {};
    for (const k of ENV_DIIZINKAN) if (env[k] !== undefined) e[k] = env[k];
    return { ...e, ...envTambahan };
  };

  function jalankan(dir, kerja, prompt) {
    const args = [
      ...awalan,
      '-p', '--output-format', 'json',
      '--system-prompt-file', path.join(dir, 'sistem.txt'),
      '--tools', '',
      '--strict-mcp-config', '--mcp-config', path.join(dir, 'mcp.json'),
      '--allowedTools', `mcp__${mcp.nama}`,
      '--permission-mode', 'dontAsk',
      '--disable-slash-commands', '--setting-sources', '', '--exclude-dynamic-system-prompt-sections',
      '--no-session-persistence',
      '--model', model,
    ];
    return new Promise((selesai, gagal) => {
      const anak = spawnFn(bin, args, { cwd: kerja, env: lingkungan(), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      let out = '';
      let err = '';
      let waktuHabis = false;
      const timer = setTimeout(() => { waktuHabis = true; anak.kill('SIGKILL'); }, batasMs);
      anak.stdout.on('data', (d) => { if (out.length < MAKS_KELUARAN) out += d; });
      anak.stderr.on('data', (d) => { if (err.length < MAKS_KELUARAN) err += d; });
      anak.on('error', (e) => { clearTimeout(timer); gagal(new GalatMesin(`tidak bisa menjalankan ${bin}: ${e.message}`)); });
      anak.on('close', (kode) => {
        clearTimeout(timer);
        if (waktuHabis) return gagal(new GalatMesin(`melewati batas ${batasMs / 1000} detik`));
        let j;
        try {
          j = JSON.parse(out);
        } catch {
          const sisa = `${err} ${out}`.trim().slice(0, 300);
          return gagal(new GalatMesin(`keluaran bukan JSON (kode ${kode}): ${sisa}`, { login: MIRIP_LOGIN.test(sisa) }));
        }
        if (j.is_error || j.subtype !== 'success' || typeof j.result !== 'string') {
          const sebab = String(j.result || j.subtype || 'tidak diketahui').slice(0, 300);
          return gagal(new GalatMesin(`mesin melaporkan galat: ${sebab}`, { login: MIRIP_LOGIN.test(sebab) }));
        }
        return selesai({ teks: j.result, kedaluwarsa: j.credential_expires_at });
      });
      anak.stdin.on('error', () => {}); // proses yang langsung mati tidak boleh menjatuhkan bot
      anak.stdin.end(prompt);
    });
  }

  // Satu proses CLI sekali jalan: tiap giliran memuat konteks yang berat, jadi jangan dikerjakan serentak
  let antrean = Promise.resolve();
  const bergiliran = (kerjaan) => {
    const hasil = antrean.then(kerjaan, kerjaan);
    antrean = hasil.catch(() => {});
    return hasil;
  };

  // konteks: { jid, konfirmasi } milik asisten; tool yang dipanggil lewat MCP memakainya.
  function tanya({ konteks, sistem, riwayat, pertanyaan, koreksi = null }) {
    return bergiliran(async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cbos-asisten-'));
      const kerja = path.join(dir, 'kerja');
      fs.mkdirSync(kerja);
      const akses = await mcp.daftarkan(konteks);
      try {
        fs.writeFileSync(path.join(dir, 'sistem.txt'), sistem, { mode: 0o600 });
        fs.writeFileSync(path.join(dir, 'mcp.json'), JSON.stringify({
          mcpServers: { [mcp.nama]: { type: 'http', url: akses.url, headers: { Authorization: `Bearer ${akses.token}` } } },
        }), { mode: 0o600 });
        return await jalankan(dir, kerja, susunPrompt(riwayat, pertanyaan, koreksi));
      } finally {
        akses.lepas();
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });
  }

  return { tanya };
}

module.exports = { buatPenyediaClaude, GalatMesin, susunPrompt };
