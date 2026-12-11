// Salinan database yang aman diambil saat bot jalan. Menyimpan 14 salinan terakhir di runtime/backup/.
// Jalankan: npm run backup
const fs = require('fs');
const path = require('path');
const AKAR = path.join(__dirname, '..');
require('dotenv').config({ path: path.join(AKAR, '.env'), quiet: true });
const Database = require('better-sqlite3');

const SIMPAN = 14;

async function main() {
  const sumber = path.resolve(AKAR, process.env.DB_PATH || 'runtime/roscik.db');
  const folder = path.join(AKAR, 'runtime', 'backup');
  fs.mkdirSync(folder, { recursive: true });
  const tujuan = path.join(folder, `roscik-${new Date().toISOString().slice(0, 10)}.db`);

  const db = new Database(sumber, { readonly: true, fileMustExist: true });
  await db.backup(tujuan);
  db.close();
  fs.chmodSync(tujuan, 0o600);

  const qr = path.join(AKAR, 'runtime', 'qr');
  if (fs.existsSync(qr)) fs.cpSync(qr, path.join(folder, 'qr'), { recursive: true });

  const lama = fs.readdirSync(folder).filter((f) => /^roscik-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort().slice(0, -SIMPAN);
  for (const f of lama) fs.rmSync(path.join(folder, f));
  console.log(`Backup: ${tujuan}`);
}

main().catch((err) => {
  console.error('❌ Backup gagal:', err.message);
  process.exit(1);
});
