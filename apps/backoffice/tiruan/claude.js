// Tiruan `claude -p` untuk tes: membaca prompt dari stdin, memanggil server MCP seperti yang dilakukan CLI asli,
// lalu mencetak JSON hasil. Perilakunya diatur lewat env FAKE_MODE; FAKE_LOG berisi jalur berkas catatan.
const fs = require('node:fs');

const arg = (nama) => process.argv[process.argv.indexOf(nama) + 1];

async function rpc(url, token, id, method, params) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  });
  return res.json();
}

async function utama() {
  let stdin = '';
  for await (const b of process.stdin) stdin += b;
  const mcp = JSON.parse(fs.readFileSync(arg('--mcp-config'), 'utf8')).mcpServers.cbos;
  const token = mcp.headers.Authorization.replace('Bearer ', '');
  const mode = process.env.FAKE_MODE || 'jawab';
  const sistem = fs.readFileSync(arg('--system-prompt-file'), 'utf8');

  if (process.env.FAKE_LOG) {
    fs.appendFileSync(process.env.FAKE_LOG, `${JSON.stringify({
      args: process.argv.slice(2), stdin, sistem, mcp, cwd: process.cwd(),
      env: Object.keys(process.env).filter((k) => /^(SECRET|AI_|WEB_|BRIDGE_)/.test(k)),
      punyaPath: !!(process.env.PATH || process.env.Path),
    })}\n`);
  }

  if (mode === 'galat-login') {
    process.stderr.write('Invalid API key · Please run /login\n');
    process.exit(1);
  }
  if (mode === 'lambat') {
    await new Promise((r) => setTimeout(r, 30000));
  }

  await rpc(mcp.url, token, 1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'tiruan', version: '0' } });
  const daftar = await rpc(mcp.url, token, 2, 'tools/list');
  let hasilTool = null;
  if (mode === 'usul') {
    hasilTool = await rpc(mcp.url, token, 3, 'tools/call', { name: 'usul_putuskan_biaya', arguments: { no: 1, keputusan: 'setuju' } });
  } else if (mode === 'cabang') {
    hasilTool = await rpc(mcp.url, token, 3, 'tools/call', { name: 'daftar_cabang', arguments: {} });
  }

  const koreksi = stdin.includes('[KOREKSI SISTEM');
  let result = 'Jawaban dari mesin tiruan.';
  if (mode === 'usul') result = 'Sudah kuajukan, tinggal kamu konfirmasi.';
  if (mode === 'cabang') result = `Ada ${JSON.parse(hasilTool.result.content[0].text).cabang?.length ?? '?'} cabang. Tool tersedia: ${daftar.result.tools.length}.`;
  if (mode === 'klaim' && !koreksi) result = 'Beneran, sudah aku setujui kok.';
  if (mode === 'klaim' && koreksi) result = 'Maaf, aku belum menyetujuinya; aku hanya bisa mengajukan.';
  if (mode === 'klaim-terus') result = 'Beneran, sudah aku setujui kok.';

  process.stdout.write(JSON.stringify({
    type: 'result', subtype: 'success', is_error: false, result, credential_expires_at: process.env.FAKE_EXPIRES || undefined,
  }));
}

utama().catch((err) => { process.stderr.write(String(err.stack || err)); process.exit(2); });
