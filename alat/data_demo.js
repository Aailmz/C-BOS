// Mengisi database bot dengan data contoh 30 hari untuk presentasi, atau mengosongkannya.
//
//   npm run demo-isi -- --ya                          isi (data lama dicadangkan lalu dihapus)
//   npm run demo-isi -- --ya --manager=0812xxx:GDL    sekalian daftarkan nomor manager untuk demo WA
//   npm run demo-isi -- --kosongkan --ya              hapus semua, kembali ke data/outlet.json dan .env
//
// Matikan bot dulu (pm2 stop roscik-bot), nyalakan lagi sesudahnya.
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const { muatConfig, normalisasiNomor, AWALAN_CONTOH } = require('../src/config');
const { bukaDb } = require('../src/db');
const { buatDataContoh } = require('../src/demo/buat_data');
const { pasang, kosongkan, nomorTerdaftar, siapkanQr } = require('../src/demo/pasang');

const AKAR = path.join(__dirname, '..');
const argumen = process.argv.slice(2);
const ada = (x) => argumen.includes(x);

async function utama() {
  if (!ada('--ya')) {
    console.log('Perintah ini MENGHAPUS data di database bot (sesudah dicadangkan). Tambahkan --ya kalau memang mau.');
    console.log('  npm run demo-isi -- --ya\n  npm run demo-isi -- --kosongkan --ya');
    process.exitCode = 1;
    return;
  }
  const config = muatConfig();
  const { outlet } = JSON.parse(fs.readFileSync(path.join(AKAR, 'data', 'demo', 'outlet.json'), 'utf8'));
  const db = bukaDb(config.dbPath);

  const cadangan = path.join(AKAR, 'runtime', 'backup', `sebelum-demo-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
  fs.mkdirSync(path.dirname(cadangan), { recursive: true });
  await db.backup(cadangan);
  console.log(`Cadangan: ${cadangan}`);

  if (ada('--kosongkan')) {
    kosongkan(db);
    for (const o of outlet) fs.rmSync(path.join(config.dirQrUnggah, `${o.kode}.png`), { force: true });
    console.log('Database dikosongkan. Outlet dan nomor kembali memakai data/outlet.json dan .env.');
    return;
  }

  // Nomor manager sungguhan: yang disebut di perintah, ditambah yang sudah terdaftar (urut ke cabang contoh)
  const lama = nomorTerdaftar(db, config);
  const asal = [...new Set(lama.map((k) => k.outlet))].sort();
  const nomorAsli = new Map(lama.map((k) => [k.nomor, outlet[asal.indexOf(k.outlet) % outlet.length].kode]));
  for (const a of argumen.filter((x) => x.startsWith('--manager='))) {
    const [nomor, kode] = a.slice('--manager='.length).split(':');
    const n = normalisasiNomor(nomor);
    const o = outlet.find((x) => x.kode === String(kode).toUpperCase());
    if (!/^62\d{8,14}$/.test(n) || !o) throw new Error(`Format: --manager=0812xxxxxxx:KODE. Kode yang ada: ${outlet.map((x) => x.kode).join(', ')}`);
    nomorAsli.set(n, o.kode);
  }
  for (const n of nomorAsli.keys()) if (config.pusat.has(n)) nomorAsli.delete(n);

  console.log('Membuat data contoh lewat kode bot, sekitar satu menit...');
  const hasil = await buatDataContoh({ dirData: path.join(AKAR, 'data'), outlet });
  pasang(db, hasil.db, [...nomorAsli].map(([nomor, kode]) => ({ nomor, outlet: kode })));
  siapkanQr(config, outlet);

  const satu = (sql) => db.prepare(sql).get().n;
  console.log(`\nSelesai: ${satu('SELECT COUNT(*) AS n FROM pesanan')} pesanan, ${satu('SELECT COUNT(*) AS n FROM pelanggan')} pelanggan, `
    + `${satu('SELECT COUNT(*) AS n FROM riwayat')} pesan chat, ${satu('SELECT COUNT(*) AS n FROM komplain')} komplain.`);
  console.log(`Semua nomor berawalan ${AWALAN_CONTOH} adalah contoh dan tidak pernah dikirimi WhatsApp.`);
  if (nomorAsli.size) {
    console.log('Nomor manager sungguhan:');
    for (const [n, kode] of nomorAsli) console.log(`  ${n} -> ${outlet.find((o) => o.kode === kode).nama} (kirim "buka" ke bot sebelum demo)`);
  } else {
    console.log('⚠️  Belum ada nomor manager sungguhan. Untuk demo WA: ulangi dengan --manager=0812xxxxxxx:GDL');
  }
}

utama().catch((err) => {
  console.error('❌', err.message);
  process.exitCode = 1;
});
