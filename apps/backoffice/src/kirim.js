// Mengosongkan outbox. Urutan per penerima dijaga: kalau satu pesan gagal, pesan berikutnya untuk
// penerima itu menunggu. Pesan yang terus gagal dibuang dan dicatat di log.
const MAKS_PERCOBAAN = 30;
// Jeda ulang berlipat (2, 4, 8 detik ... paling lama 10 menit), supaya gangguan sesaat tidak membuang pesan
const tundaMs = (percobaan) => Math.min(2 ** percobaan, 600) * 1000;
const KEDALUWARSA_MS = 6 * 3600 * 1000;

function buatPengirim({ db, kirimSatu, sekarang = () => new Date(), jedaMs = 700 }) {
  let sedangJalan = false;

  return async function kosongkanOutbox() {
    if (sedangJalan) return;
    sedangJalan = true;
    try {
      const macet = new Set();
      let baris;
      let terakhir = 0;
      const ambil = db.prepare('SELECT * FROM outbox WHERE id > ? ORDER BY id LIMIT 1');
      const hapus = db.prepare('DELETE FROM outbox WHERE id = ?');
      while ((baris = ambil.get(terakhir))) {
        terakhir = baris.id;
        if (macet.has(baris.tujuan)) continue;
        if (baris.percobaan >= MAKS_PERCOBAAN || sekarang() - new Date(baris.dibuat_at) > KEDALUWARSA_MS) {
          console.error(`⚠️  Pesan ke ${baris.tujuan} dibuang karena gagal terus: ${baris.teks.split('\n')[0]}`);
          hapus.run(baris.id);
          continue;
        }
        if (baris.coba_lagi_at && sekarang() < new Date(baris.coba_lagi_at)) {
          macet.add(baris.tujuan);
          continue;
        }
        try {
          await kirimSatu(baris);
          hapus.run(baris.id);
        } catch (err) {
          console.error(`❌ Gagal kirim ke ${baris.tujuan}:`, err.message);
          db.prepare('UPDATE outbox SET percobaan = percobaan + 1, coba_lagi_at = ? WHERE id = ?')
            .run(new Date(sekarang().getTime() + tundaMs(baris.percobaan + 1)).toISOString(), baris.id);
          macet.add(baris.tujuan);
        }
        if (jedaMs) await new Promise((r) => setTimeout(r, jedaMs));
      }
    } finally {
      sedangJalan = false;
    }
  };
}

module.exports = { buatPengirim };
