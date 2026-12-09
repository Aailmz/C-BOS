// Salinan database Kang Bawor yang aman diambil saat bot jalan (backup online SQLite, isi WAL ikut).
// Menyimpan 14 salinan harian terakhir di backup/, ditambah salinan data_menu/*.json yang diedit pemilik di VPS.
// Jalankan: npm run backup   (pasang di cron harian, lihat README)
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env'), quiet: true });
const Database = require('better-sqlite3');
const { tanggalBot } = require('./format');

const SIMPAN = 14;
const POLA_SALINAN = /^resto-bot-\d{4}-\d{2}-\d{2}\.db$/;

async function backup({
  sumber = process.env.DB_PATH || path.join(__dirname, 'resto-bot.db'),
  folder = path.join(__dirname, 'backup'),
  dataMenu = path.join(__dirname, 'data_menu'),
  sekarang = new Date(),
} = {}) {
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const tanggal = tanggalBot(sekarang);
  const tujuan = path.join(folder, `resto-bot-${tanggal}.db`);

  const db = new Database(sumber, { readonly: true, fileMustExist: true });
  try {
    await db.backup(tujuan);
  } finally {
    db.close();
  }
  fs.chmodSync(tujuan, 0o600); // isinya nomor WA dan riwayat chat customer

  // Info resto, menu, dan kuis: cukup salinan terakhir
  if (fs.existsSync(dataMenu)) {
    const folderMenu = path.join(folder, 'data_menu');
    fs.mkdirSync(folderMenu, { recursive: true });
    for (const f of fs.readdirSync(dataMenu).filter((n) => n.endsWith('.json'))) {
      fs.copyFileSync(path.join(dataMenu, f), path.join(folderMenu, f));
    }
  }

  const lama = fs.readdirSync(folder).filter((f) => POLA_SALINAN.test(f)).sort().slice(0, -SIMPAN);
  for (const f of lama) fs.rmSync(path.join(folder, f));
  return { tujuan, dihapus: lama.length };
}

if (require.main === module) {
  backup()
    .then(({ tujuan }) => console.log(`Backup: ${tujuan}`))
    .catch((err) => {
      console.error('❌ Backup gagal:', err.message);
      process.exit(1);
    });
}

module.exports = { backup };
