// Salinan database yang aman diambil saat bot jalan. Menyimpan 14 salinan terakhir di runtime/backup/.
// Jalankan: npm run backup
const fs = require('fs');
const path = require('path');
const AKAR = path.join(__dirname, '..');
require('dotenv').config({ path: path.join(AKAR, '.env'), quiet: true });
const { salinDatabase } = require('@cbos/shared/backup');

const SIMPAN = 14;

async function main() {
  const sumber = path.resolve(AKAR, process.env.DB_PATH || 'runtime/roscik.db');
  const folder = path.join(AKAR, 'runtime', 'backup');
  const { tujuan } = await salinDatabase({ sumber, folder, awalan: 'roscik', tanggal: new Date().toISOString().slice(0, 10), simpan: SIMPAN });

  const qr = path.join(AKAR, 'runtime', 'qr');
  if (fs.existsSync(qr)) fs.cpSync(qr, path.join(folder, 'qr'), { recursive: true });

  console.log(`Backup: ${tujuan}`);
}

main().catch((err) => {
  console.error('❌ Backup gagal:', err.message);
  process.exit(1);
});
