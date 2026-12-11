// Salinan database Kang Bawor yang aman diambil saat bot jalan (backup online SQLite, isi WAL ikut).
// Menyimpan 14 salinan harian terakhir di backup/, ditambah salinan data_menu/*.json yang diedit pemilik di VPS.
// Jalankan: npm run backup   (pasang di cron harian, lihat README)
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env'), quiet: true });
const { salinDatabase } = require('@cbos/shared/backup');
const { tanggalBot } = require('./format');

const SIMPAN = 14;

async function backup({
  sumber = process.env.DB_PATH || path.join(__dirname, 'resto-bot.db'),
  folder = path.join(__dirname, 'backup'),
  dataMenu = path.join(__dirname, 'data_menu'),
  sekarang = new Date(),
} = {}) {
  const { tujuan, dihapus } = await salinDatabase({ sumber, folder, awalan: 'resto-bot', tanggal: tanggalBot(sekarang), simpan: SIMPAN });

  // Info resto, menu, dan kuis: cukup salinan terakhir
  if (fs.existsSync(dataMenu)) {
    const folderMenu = path.join(folder, 'data_menu');
    fs.mkdirSync(folderMenu, { recursive: true });
    for (const f of fs.readdirSync(dataMenu).filter((n) => n.endsWith('.json'))) {
      fs.copyFileSync(path.join(dataMenu, f), path.join(folderMenu, f));
    }
  }

  return { tujuan, dihapus };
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
