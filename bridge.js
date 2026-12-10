// Bridge HTTP lokal (127.0.0.1) supaya back office (cbos-banjoemas) memakai 1 nomor WhatsApp yang sama dengan Kang Bawor,
// tanpa perlu membuka sesi Baileys kedua. Semua endpoint dilindungi token rahasia di header x-bridge-secret.
const http = require('http');
const crypto = require('crypto');
const path = require('path');

const MAKS_BODY = 15 * 1024 * 1024;
const MIME_DOKUMEN = { '.md': 'text/markdown', '.txt': 'text/plain', '.csv': 'text/csv', '.pdf': 'application/pdf' };

// Isi pesan WhatsApp untuk berkas kiriman back office: .webp jadi stiker, foto jadi gambar,
// selain itu dokumen (laporan .md untuk NotebookLM harus tetap berupa file, bukan gambar rusak)
function kontenMedia(buf, ext, teks = '', namaFile = '') {
  const e = String(ext || '').toLowerCase();
  if (e === '.webp') return { sticker: buf };
  if (['.jpg', '.jpeg', '.png'].includes(e)) return { image: buf, caption: teks || undefined };
  return {
    document: buf,
    mimetype: MIME_DOKUMEN[e] || 'application/octet-stream',
    fileName: path.basename(String(namaFile || '')) || `laporan${e}`,
    caption: teks || undefined,
  };
}
const sidik = (x) => crypto.createHash('sha256').update(String(x || '')).digest();
const sama = (a, b) => crypto.timingSafeEqual(sidik(a), sidik(b));

function kirimJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function bacaJson(req) {
  return new Promise((resolve) => {
    const potong = [];
    let panjang = 0;
    let terlalu = false;
    req.on('data', (c) => {
      panjang += c.length;
      if (panjang > MAKS_BODY) { terlalu = true; return; }
      potong.push(c);
    });
    req.on('end', () => {
      if (terlalu) return resolve(null);
      try { resolve(JSON.parse(Buffer.concat(potong).toString('utf8'))); } catch { resolve(undefined); }
    });
    req.on('error', () => resolve(undefined));
  });
}

// Server HTTP lokal di Kang Bawor: dipakai cbos-banjoemas untuk cek status WA dan mengirim pesan/berkas keluar.
// kirimMedia(jid, konten) menerima isi pesan Baileys hasil kontenMedia().
function buatServerBridge({ secret, getStatusWa, kirimPesan, kirimMedia }) {
  return http.createServer(async (req, res) => {
    const asal = req.socket.remoteAddress || '';
    const lokal = /^(::1|127\.|::ffff:127\.)/.test(asal);
    if (!lokal || !secret || !sama(req.headers['x-bridge-secret'] || '', secret)) {
      return kirimJson(res, 403, { galat: 'Ditolak' });
    }

    const url = new URL(req.url, 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === '/status') {
      return kirimJson(res, 200, { tersambung: !!getStatusWa() });
    }

    if (req.method === 'POST' && url.pathname === '/kirim') {
      if (!getStatusWa()) return kirimJson(res, 503, { galat: 'WhatsApp belum tersambung' });
      const body = await bacaJson(req);
      if (!body || !body.tujuan) return kirimJson(res, 400, { galat: 'Data kirim tidak valid' });
      try {
        if (body.gambarBase64) {
          const buf = Buffer.from(body.gambarBase64, 'base64');
          await kirimMedia(body.tujuan, kontenMedia(buf, body.gambarExt || '.jpg', body.teks || '', body.namaFile));
        } else if (body.teks) {
          await kirimPesan(body.tujuan, body.teks);
        }
        return kirimJson(res, 200, { ok: true });
      } catch (err) {
        console.error('❌ Bridge gagal kirim pesan keluar:', err.message);
        return kirimJson(res, 502, { galat: err.message });
      }
    }

    return kirimJson(res, 404, { galat: 'Tidak ditemukan' });
  });
}

function mulaiBridge({ port, secret, getStatusWa, kirimPesan, kirimMedia }) {
  const p = Number(port);
  if (!Number.isInteger(p) || p <= 0) {
    console.error(`❌ Bridge tidak dijalankan: BRIDGE_PORT "${port}" bukan nomor port.`);
    return null;
  }
  if (!secret || secret.length < 10) {
    console.error('❌ Bridge tidak dijalankan: BRIDGE_SECRET minimal 10 karakter.');
    return null;
  }
  const server = buatServerBridge({ secret, getStatusWa, kirimPesan, kirimMedia });
  server.on('error', (err) => console.error('❌ Bridge server gagal jalan (bot tetap jalan):', err.message));
  server.listen(p, '127.0.0.1', () => console.log(`🔗 WA Bridge lokal siap di http://127.0.0.1:${p}`));
  return server;
}

// Peringatan bridge paling sering sekali per menit, kecuali jenisnya berubah (mis. dari "mati" jadi "403")
let terakhirWarn = 0;
let jenisWarn = null;
function peringatkan(jenis, teks) {
  if (jenis === jenisWarn && Date.now() - terakhirWarn < 60 * 1000) return;
  terakhirWarn = Date.now();
  jenisWarn = jenis;
  console.warn(teks);
}
const ALASAN_STATUS = {
  302: 'back office versi lama, belum punya daftar nomor',
  403: 'secret ditolak, samakan BRIDGE_SECRET di sini dengan WA_BRIDGE_SECRET back office',
  404: 'alamat salah atau lewat proxy, BRIDGE_BACKOFFICE_URL harus langsung ke http://127.0.0.1:<port web back office>',
  429: 'terkunci karena terlalu banyak secret salah, tunggu 15 menit',
};
const alasanStatus = (status) => ALASAN_STATUS[status] || `HTTP ${status}`;

// Nomor WA jadi deretan angka berawalan 62, sama dengan normalisasiNomor di back office
function nomorDigit(x) {
  const d = String(x || '').split('@')[0].split(':')[0].replace(/\D/g, '').replace(/^0/, '62');
  return d.length >= 8 ? d : null;
}

// Daftar nomor manager & pusat di back office. Melempar error kalau tidak bisa diambil
// (back office mati, secret beda, atau back office versi lama yang belum punya endpoint ini).
async function ambilStafBackOffice({ url, secret, fetchImpl = fetch }) {
  const res = await fetchImpl(`${String(url).replace(/\/+$/, '')}/_bridge/staf`, {
    headers: { 'x-bridge-secret': secret },
    redirect: 'manual',
    signal: AbortSignal.timeout(2500),
  });
  if (!res.ok) throw new Error(alasanStatus(res.status));
  const data = await res.json();
  if (!Array.isArray(data?.nomor)) throw new Error('jawaban tidak dikenal');
  const bersih = (daftar) => [...new Set((Array.isArray(daftar) ? daftar : []).map(nomorDigit).filter(Boolean))].sort();
  // owner: nomor pusat saja (back office versi lama belum mengirimnya)
  return { nomor: bersih(data.nomor), owner: bersih(data.owner) };
}

async function ambilNomorBackOffice(opsi) {
  return (await ambilStafBackOffice(opsi)).nomor;
}

// Meneruskan pesan masuk dari Manager/Owner ke cbos-banjoemas (localhost).
// ditangani = pesan diambil alih back office. gagal = back office tidak terjangkau atau menolak,
// jadi tidak diketahui apakah pesan itu untuknya (Kang Bawor yang memutuskan).
async function teruskanKeBackOffice({ url, secret, pesan, unduhFoto = null, fetchImpl = fetch }) {
  const hasil = (ditangani, gagal = false) => ({ ditangani, gagal });
  if (!url || !secret) return hasil(false);
  const endpoint = `${String(url).replace(/\/+$/, '')}/_bridge/masuk`;
  const headers = { 'x-bridge-secret': secret, 'content-type': 'application/json' };
  const dasar = {
    id: pesan.id || `wa_${Date.now()}`,
    jid: pesan.jid,
    nomorLain: pesan.nomorLain || [],
    teks: pesan.teks || '',
    media: pesan.media || null,
    hanyaJikaPerintahBackOffice: !!pesan.hanyaJikaPerintahBackOffice,
    perintahBotPemesanan: !!pesan.perintahBotPemesanan,
  };

  try {
    // Langkah 1: cek cepat (atau langsung proses jika tanpa foto)
    const res1 = await fetchImpl(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...dasar, cekSaja: !!unduhFoto }),
      signal: AbortSignal.timeout(2500),
    });
    if (!res1.ok) {
      peringatkan(`http-${res1.status}`, `⚠️  Bridge back office menolak pesan (${alasanStatus(res1.status)}). Bot tetap jalan.`);
      return hasil(false, true);
    }
    const data1 = await res1.json();
    if (!data1?.ditangani) return hasil(false);
    if (!unduhFoto) return hasil(true);

    // Langkah 2: hanya unduh foto kalau memang pesan dari Manager/Owner yang ditangani back office
    let gambarBase64 = null;
    try {
      const buf = await unduhFoto();
      if (buf) gambarBase64 = buf.toString('base64');
    } catch (err) {
      console.error('❌ Bridge gagal unduh foto dari WA:', err.message);
    }
    const res2 = await fetchImpl(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...dasar, cekSaja: false, gambarBase64 }),
      signal: AbortSignal.timeout(10000),
    });
    if (res2.ok) return hasil(true);
    peringatkan(`http-${res2.status}`, `⚠️  Bridge back office gagal menerima foto (${alasanStatus(res2.status)}).`);
    return hasil(false, true);
  } catch (err) {
    // Back office sedang mati/restart: Kang Bawor tetap melayani customer/kasir seperti biasa
    peringatkan('mati', `⚠️  Bridge back office tidak terjangkau (bot tetap jalan): ${err.message}`);
    return hasil(false, true);
  }
}

module.exports = { buatServerBridge, mulaiBridge, teruskanKeBackOffice, ambilNomorBackOffice, ambilStafBackOffice, nomorDigit, kontenMedia };
