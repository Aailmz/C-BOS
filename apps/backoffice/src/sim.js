// Simulator terminal: mencoba semua alur tanpa WhatsApp. Database di memori, jam operasional dibuka 24 jam.
// Jalankan: npm run sim
// Opsi: --web (dashboard di komputer ini), --env=<berkas> (pengaturan tambahan, mengalahkan .env),
//       --db (simpan di berkas DB_PATH, bukan di memori; dipakai demo Banjoemas: npm run banjoemas-web)
const readline = require('readline');
const path = require('path');
// Berkas --env dibaca lebih dulu; dotenv tidak menimpa yang sudah ada, jadi kunci AI dan sisanya tetap dari .env
const berkasEnv = process.argv.find((a) => a.startsWith('--env='))?.slice('--env='.length);
if (berkasEnv) require('dotenv').config({ path: path.resolve(path.join(__dirname, '..'), berkasEnv), quiet: true });
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const { muatConfig } = require('./config');
const { bukaDb } = require('./db');
const { buatApp } = require('./app');
const { buatWeb } = require('./web/server');

const outlet = muatConfig({ DATA_DIR: process.env.DATA_DIR }).outlet;
const nomorKasir = (i) => `6280000001${String(i).padStart(2, '0')}`;
const PUSAT = '628000000900';
const CUSTOMER = '628000000500';

const config = muatConfig({
  ...process.env,
  KASIR: outlet.map((o, i) => `${o.kode}:${nomorKasir(i)}`).join(','),
  PUSAT,
  JAM_BUKA: '00:00',
  LAST_ORDER: '23:58',
  JAM_TUTUP: '23:59',
  // npm run sim -- --web : dashboard pusat atas data simulasi, hanya di komputer ini
  ...(process.argv.includes('--web') ? { WEB_PASSWORD: 'demo-roscik-123', WEB_HOST: '127.0.0.1' } : { WEB_PASSWORD: '' }),
});
const db = bukaDb(process.argv.includes('--db') ? config.dbPath : ':memory:');
const app = buatApp({ db, config });

const jid = (n) => `${n}@s.whatsapp.net`;
const namaJid = new Map([[jid(CUSTOMER), 'CUSTOMER'], [jid(PUSAT), 'PUSAT'], ...outlet.map((o, i) => [jid(nomorKasir(i)), `KASIR ${o.kode}`])]);

let aktif = jid(CUSTOMER);
let nomorPesan = 0;

function cetakOutbox() {
  for (const b of db.prepare('SELECT * FROM outbox ORDER BY id').all()) {
    const lampiran = b.gambar?.endsWith('.md') ? ` [file ${b.gambar}]` : b.gambar ? ' [dengan gambar]' : '';
    console.log(`\n--> ke ${namaJid.get(b.tujuan) || b.tujuan}${lampiran}\n${b.teks}`);
  }
  db.prepare('DELETE FROM outbox').run();
}

const PETUNJUK = `
Ketik pesan seperti di WhatsApp. Perintah simulator:
  /c            jadi customer
  /k CTH1       jadi kasir outlet
  /p            jadi pusat
  /gambar       kirim foto (misal bukti bayar)
  /lokasi a b   kirim lokasi (lat lng)
  /tugas        jalankan tugas berkala
  /keluar
Mulai dengan: /k CTH1  lalu  buka  lalu  /c  lalu  halo
`;

async function main() {
  console.log(PETUNJUK);
  if (config.kantor) console.log('Mode kantor: chat sebagai customer diabaikan. Pakai /p dan /k, dan /tugas untuk menarik penjualan.');
  const web = config.web && buatWeb({ toko: app.toko, pusat: app.pusat, dataOutlet: app.dataOutlet, config, sumber: app.sumber });
  if (web) web.listen(config.web.port, config.web.host, () => console.log(`Web pusat: http://localhost:${config.web.port}  (password: ${config.web.password})`));
  const rl = readline.createInterface({ input: process.stdin });
  const tanda = () => process.stdout.write(`\n[${namaJid.get(aktif)}]> `);
  tanda();
  for await (const baris of rl) {
    const teks = baris.trim();
    const [perintah, ...arg] = teks.split(/\s+/);
    if (!process.stdin.isTTY) console.log(teks);

    if (perintah === '/keluar') break;
    if (perintah === '/c') aktif = jid(CUSTOMER);
    else if (perintah === '/p') aktif = jid(PUSAT);
    else if (perintah === '/k') {
      const i = outlet.findIndex((o) => o.kode === String(arg[0]).toUpperCase());
      if (i < 0) console.log(`Outlet: ${outlet.map((o) => o.kode).join(', ')}`);
      else aktif = jid(nomorKasir(i));
    } else if (perintah === '/tugas') app.jalankanTugas();
    else if (teks) {
      const pesan = { id: `sim-${++nomorPesan}`, jid: aktif, teks };
      if (perintah === '/gambar') Object.assign(pesan, { teks: arg.join(' '), media: 'gambar', gambar: 'contoh.jpg' });
      if (perintah === '/lokasi') Object.assign(pesan, { teks: '', media: 'lokasi', lokasi: { lat: Number(arg[0]), lng: Number(arg[1]) } });
      await app.terima(pesan);
    }
    cetakOutbox();
    tanda();
  }
  rl.close();
  web?.close();
  web?.closeAllConnections();
}

main();
