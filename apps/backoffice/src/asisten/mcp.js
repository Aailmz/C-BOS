// Server MCP minimal (Streamable HTTP, balasan JSON) di 127.0.0.1 untuk tool asisten, dipanggil oleh Claude Code.
// Berjalan di proses back office, jadi proses ini tetap satu-satunya yang menyentuh database. Tiap panggilan CLI
// mendapat token sendiri yang terikat ke nomor owner yang bertanya dan hangus begitu panggilan selesai.
const http = require('node:http');
const crypto = require('node:crypto');

const VERSI_DIDUKUNG = ['2025-06-18', '2025-03-26', '2024-11-05'];
const MAKS_BODY = 256 * 1024;

function buatServerMcp({ alat, pengganti, nama = 'cbos' }) {
  const sesi = new Map(); // token -> konteks { jid, konfirmasi }
  let server = null;
  let port = null;

  function kirimJson(res, status, isi) {
    const teks = isi === undefined ? '' : JSON.stringify(isi);
    res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(teks) });
    res.end(teks);
  }

  function panggilTool(params, konteks) {
    const namaTool = String(params?.name || '');
    let hasil;
    try {
      hasil = alat.jalankan(namaTool, params?.arguments, konteks);
    } catch (err) {
      console.error(`❌ Tool asisten ${namaTool}:`, err.message);
      hasil = { sukses: false, pesan: 'Gagal dijalankan.' };
    }
    console.log(`🔧 asisten ${namaTool} -> ${hasil.sukses ? 'ok' : hasil.pesan || 'ditolak'}`);
    return { content: [{ type: 'text', text: JSON.stringify(hasil, pengganti) }], isError: hasil.sukses === false };
  }

  // null untuk notifikasi (tanpa id): tidak dibalas
  function tanganiPesan(pesan, konteks) {
    if (!pesan || typeof pesan !== 'object' || pesan.id === undefined) return null;
    const { id, method, params } = pesan;
    const ok = (result) => ({ jsonrpc: '2.0', id, result });
    if (method === 'initialize') {
      const diminta = params?.protocolVersion;
      return ok({
        protocolVersion: VERSI_DIDUKUNG.includes(diminta) ? diminta : VERSI_DIDUKUNG[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: nama, version: '1.0.0' },
      });
    }
    if (method === 'ping') return ok({});
    if (method === 'tools/list') {
      return ok({ tools: alat.definisi.map((d) => ({ name: d.function.name, description: d.function.description, inputSchema: d.function.parameters })) });
    }
    if (method === 'tools/call') return ok(panggilTool(params, konteks));
    return { jsonrpc: '2.0', id, error: { code: -32601, message: 'Metode tidak dikenal' } };
  }

  function bacaBody(req) {
    return new Promise((selesai, gagal) => {
      const bagian = [];
      let ukuran = 0;
      req.on('data', (b) => {
        ukuran += b.length;
        if (ukuran > MAKS_BODY) { gagal(new Error('terlalu besar')); req.destroy(); return; }
        bagian.push(b);
      });
      req.on('end', () => selesai(Buffer.concat(bagian).toString('utf8')));
      req.on('error', gagal);
    });
  }

  async function tangani(req, res) {
    // Hanya lewat loopback dengan nama host yang benar, supaya halaman web di browser tidak bisa menembaknya
    const host = String(req.headers.host || '');
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return kirimJson(res, 403, { error: 'host tidak diizinkan' });
    if (new URL(req.url, 'http://x').pathname !== '/mcp') return kirimJson(res, 404, { error: 'tidak ada' });
    const token = /^Bearer (\S+)$/.exec(req.headers.authorization || '')?.[1];
    const konteks = token ? sesi.get(token) : undefined;
    if (!konteks) return kirimJson(res, 401, { error: 'tidak diizinkan' });
    if (req.method !== 'POST') {
      res.writeHead(405, { allow: 'POST' });
      return res.end();
    }

    let isi;
    try {
      isi = JSON.parse(await bacaBody(req));
    } catch {
      return kirimJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON tidak valid' } });
    }
    const balasan = (Array.isArray(isi) ? isi : [isi]).map((p) => tanganiPesan(p, konteks)).filter(Boolean);
    if (!balasan.length) {
      res.writeHead(202);
      return res.end();
    }
    return kirimJson(res, 200, Array.isArray(isi) ? balasan : balasan[0]);
  }

  async function mulai() {
    if (server) return;
    server = http.createServer((req, res) => {
      tangani(req, res).catch((err) => {
        console.error('❌ Server alat asisten:', err.message);
        if (!res.headersSent) kirimJson(res, 500, { error: 'galat' });
      });
    });
    await new Promise((selesai, gagal) => { server.once('error', gagal); server.listen(0, '127.0.0.1', selesai); });
    port = server.address().port;
    server.unref(); // server ini tidak boleh menahan proses tetap hidup
  }

  // Satu token per panggilan CLI. lepas() mencabutnya.
  async function daftarkan(konteks) {
    await mulai();
    const token = crypto.randomBytes(24).toString('hex');
    sesi.set(token, konteks);
    return { url: `http://127.0.0.1:${port}/mcp`, token, lepas: () => sesi.delete(token) };
  }

  async function tutup() {
    if (!server) return;
    const s = server;
    server = null;
    sesi.clear();
    await new Promise((selesai) => { s.close(selesai); s.closeAllConnections?.(); });
  }

  return { daftarkan, tutup, nama };
}

module.exports = { buatServerMcp };
