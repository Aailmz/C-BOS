// Menghubungkan NotebookLM ke akun Google pribadi owner. Dijalankan sekali, dan lagi kalau izinnya habis atau dicabut:
//   npm run notebooklm-masuk
// Alurnya OAuth untuk aplikasi desktop: buka tautan yang dicetak di browser, setujui, lalu Google mengalihkan ke
// http://127.0.0.1:<port>. Di laptop yang sama halamannya dijawab skrip ini otomatis. Di VPS (browser ada di laptop)
// halaman itu gagal dimuat; salin seluruh alamat dari bilah browser, tempel di terminal ini, lalu Enter.
// Hasilnya (refresh token) ditulis ke runtime/notebooklm.json, yang tidak ikut git.
const http = require('node:http');
const path = require('node:path');
const readline = require('node:readline');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const { muatConfig } = require('./config');
const { buatMasuk, bacaTempelan } = require('./notebooklm');

const BATAS_MS = 5 * 60 * 1000;

async function utama() {
  const config = muatConfig();
  if (!config.notebooklm.aktif) {
    console.error('Isi NOTEBOOKLM_CLIENT_ID, NOTEBOOKLM_CLIENT_SECRET, dan NOTEBOOKLM_PROJECT di .env dulu (langkahnya di docs/PASANG-VPS.md).');
    process.exit(1);
  }
  const masuk = buatMasuk({ config });

  let terima;
  const hasil = new Promise((selesai) => { terima = selesai; });
  const server = http.createServer((req, res) => {
    const q = new URL(req.url, 'http://127.0.0.1').searchParams;
    if (!q.get('code') && !q.get('error')) {
      res.writeHead(404);
      return res.end();
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end('<p>Selesai. Kembali ke terminal; halaman ini boleh ditutup.</p>');
    return terima({ kode: q.get('code'), state: q.get('state'), galat: q.get('error') });
  });
  await new Promise((selesai) => { server.listen(0, '127.0.0.1', selesai); });
  const redirect = `http://127.0.0.1:${server.address().port}`;
  const { url, verifier, state } = masuk.mulai(redirect);

  console.log('1. Buka tautan ini di browser, masuk dengan akun Google PRIBADI owner (bukan Workspace), lalu setujui:\n');
  console.log(url);
  console.log('\n2. Kalau terminal ini berjalan di komputer yang sama dengan browser, selesai sendiri.');
  console.log('   Kalau terminal ini di server lain, halamannya gagal dimuat: salin seluruh alamatnya dari bilah browser,');
  console.log('   tempel di sini, lalu tekan Enter.\n');

  const baris = readline.createInterface({ input: process.stdin });
  baris.on('line', (teks) => {
    const t = bacaTempelan(teks);
    if (t) terima(t);
  });
  const batas = setTimeout(() => terima({ galat: 'waktu habis (5 menit)' }), BATAS_MS);

  const dapat = await hasil;
  clearTimeout(batas);
  baris.close();
  server.close();
  server.closeAllConnections?.();
  if (dapat.galat) throw new Error(`Google menjawab: ${dapat.galat}`);
  if (!dapat.kode) throw new Error('Tidak ada kode di alamat itu.');
  if (dapat.state && dapat.state !== state) throw new Error('Kode state tidak cocok; ulangi dari awal.');

  await masuk.selesai({ kode: dapat.kode, verifier, redirect });
  console.log(`✅ Tersambung. Izinnya tersimpan di ${path.relative(process.cwd(), config.notebooklm.berkasToken) || config.notebooklm.berkasToken}.`);
  console.log('Berkas itu rahasia: jangan dibagikan atau dimasukkan ke git. Coba dari WhatsApp pusat: ketik "notebooklm status".');
  console.log('Catatan: sebelum unggahan pertama, akun Google itu harus pernah membuka https://notebook.google.com sekali.');
}

utama()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌', err.message);
    process.exit(1);
  });
