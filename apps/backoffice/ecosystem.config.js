// PM2: pm2 start ecosystem.config.js
module.exports = {
  apps: [{
    // Instalasi kedua dari kode yang sama: NAMA_PM2=nama-lain pm2 start ecosystem.config.js
    name: process.env.NAMA_PM2 || 'roscik-bot',
    script: 'src/index.js',
    cwd: __dirname,
    // Wajib satu proses: dua proses dengan nomor WhatsApp yang sama saling memutus
    instances: 1,
    exec_mode: 'fork',
    time: true,
    max_restarts: 10,
    restart_delay: 5000,
    max_memory_restart: '400M',
  }],
};
