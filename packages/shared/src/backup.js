// Salinan database SQLite yang aman diambil saat aplikasi sedang jalan (backup online, isi WAL ikut).
// Disimpan sebagai <awalan>-YYYY-MM-DD.db dan hanya `simpan` salinan terakhir yang dipertahankan.
// Tambahan khusus tiap app (salinan menu, QR) dikerjakan pemanggilnya sesudah ini.
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const lolosRegex = (teks) => teks.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// tanggal: teks YYYY-MM-DD yang dipilih pemanggil (bot memakai hari WIB, back office hari UTC seperti sebelumnya)
async function salinDatabase({ sumber, folder, awalan, tanggal, simpan = 14 }) {
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const tujuan = path.join(folder, `${awalan}-${tanggal}.db`);

  const db = new Database(sumber, { readonly: true, fileMustExist: true });
  try {
    await db.backup(tujuan);
  } finally {
    db.close();
  }
  fs.chmodSync(tujuan, 0o600); // isinya nomor WA, riwayat chat customer, dan angka keuangan

  // Hanya salinan berpola <awalan>-tanggal.db yang dipangkas; berkas lain di folder yang sama tidak disentuh
  const pola = new RegExp(`^${lolosRegex(awalan)}-\\d{4}-\\d{2}-\\d{2}\\.db$`);
  const lama = fs.readdirSync(folder).filter((f) => pola.test(f)).sort().slice(0, -simpan);
  for (const f of lama) fs.rmSync(path.join(folder, f));
  return { tujuan, dihapus: lama.length };
}

module.exports = { salinDatabase };
