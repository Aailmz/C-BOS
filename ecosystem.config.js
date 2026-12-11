// PM2, dari akar repo:  pm2 start ecosystem.config.js
// Satu app saja:        pm2 start ecosystem.config.js --only kang-bawor   (atau --only cbos-banjoemas)
//
// Nama proses sama dengan sebelum monorepo, jadi `pm2 logs kang-bawor` dan `pm2 restart cbos-banjoemas` tetap berlaku.
// Instalasi kedua dari kode yang sama (resto lain): NAMA_PM2_BOT=nama-a NAMA_PM2_BACKOFFICE=nama-b pm2 start ecosystem.config.js
//
// cwd WAJIB folder app masing-masing: sesi WhatsApp bot (auth_session/), database, dan data_menu/ dibaca relatif ke
// folder itu. Salah folder berarti sesi tidak ketemu dan bot minta scan QR ulang.
const path = require('path');

const dasar = {
  // Wajib satu proses: dua proses dengan nomor WhatsApp yang sama saling memutus
  instances: 1,
  exec_mode: 'fork',
  time: true,
  max_restarts: 10,
  restart_delay: 5000,
};

module.exports = {
  apps: [
    {
      ...dasar,
      name: process.env.NAMA_PM2_BOT || 'kang-bawor',
      cwd: path.join(__dirname, 'apps', 'bot-banjoemas'),
      script: 'index.js',
    },
    {
      ...dasar,
      name: process.env.NAMA_PM2_BACKOFFICE || 'cbos-banjoemas',
      cwd: path.join(__dirname, 'apps', 'backoffice'),
      script: 'src/index.js',
      max_memory_restart: '400M',
    },
  ],
};
