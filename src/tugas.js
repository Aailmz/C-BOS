// Tugas berkala (dijalankan tiap menit): kedaluwarsa pembayaran, pengingat kasir, bersih-bersih.
const { rp, kode } = require('./toko');
const { menitHari, keMenit } = require('./waktu');

const MENIT = 60 * 1000;
const JEDA_INGATKAN_MENIT = 5;
const MAKS_INGATKAN = 3;

function jalankanTugas(toko) {
  const { db, config, petaOutlet } = toko;
  const sekarang = toko.sekarang();
  const hariIni = toko.hariIni();
  const lewat = (iso, menit) => sekarang - new Date(iso) >= menit * MENIT;
  const namaOutlet = (k) => petaOutlet.get(k)?.nama || k;

  db.transaction(() => {
    // Belum dibayar dan tidak ada bukti/klaim apa pun
    for (const p of db.prepare("SELECT * FROM pesanan WHERE status = 'MENUNGGU_BAYAR' AND bukti_at IS NULL").all()) {
      // Cash dibayar saat datang, jadi batasnya dihitung dari jam rencana datang, bukan dari saat memesan
      const belumLewat = p.metode === 'TUNAI'
        ? menitHari(sekarang) <= keMenit(p.jam_ambil) + config.batasBayarMenit
        : !lewat(p.dibuat_at, config.batasBayarMenit);
      if (p.tanggal === hariIni && belumLewat) continue;
      if (!toko.ubahStatus(p.id, ['MENUNGGU_BAYAR'], 'KEDALUWARSA')) continue;
      if (p.tanggal !== hariIni) continue;
      toko.kirim(p.jid, p.metode === 'TUNAI'
        ? `Pesanan ${kode(p.nomor)} hangus karena belum dibayar di kasir. Ketik *pesan* kalau mau pesan lagi 🙏`
        : `Pesanan ${kode(p.nomor)} kedaluwarsa karena belum ada pembayaran. Jangan dibayar ya. Ketik *pesan* untuk pesan lagi. Kalau sudah terlanjur transfer, kirim buktinya ke sini 🙏`);
      toko.kirimKasir(p.outlet, `⌛ ${kode(p.nomor)} (${p.nama}) kedaluwarsa, belum dibayar.`);
    }

    // Ada bukti tapi kasir belum memutuskan: ingatkan, lalu naikkan ke pusat
    for (const p of db.prepare("SELECT * FROM pesanan WHERE status = 'MENUNGGU_BAYAR' AND bukti_at IS NOT NULL AND tanggal_ambil >= ?").all(hariIni)) {
      if (p.jumlah_diingatkan > MAKS_INGATKAN || !lewat(p.diingatkan_at || p.bukti_at, JEDA_INGATKAN_MENIT)) continue;
      db.prepare('UPDATE pesanan SET jumlah_diingatkan = jumlah_diingatkan + 1, diingatkan_at = ? WHERE id = ?').run(toko.iso(), p.id);
      if (p.jumlah_diingatkan < MAKS_INGATKAN) {
        toko.kirimKasir(p.outlet, `⏳ ${p.nama} menunggu konfirmasi bayar ${kode(p.nomor)} (${rp(p.total)}). Masuk: lunas ${p.nomor} | tidak masuk: batal ${p.nomor} <alasan>`);
      } else {
        toko.kirimPusat(`⚠️ Kasir ${namaOutlet(p.outlet)} belum merespons pembayaran ${kode(p.nomor)} (${p.nama}, ${rp(p.total)}).`);
        toko.kirim(p.jid, `Maaf Kak, kasir belum sempat mengecek pembayaran ${kode(p.nomor)}. Sudah kami teruskan ke pusat 🙏`);
      }
    }

    // Lewat jam ambil tapi belum ditandai siap
    for (const p of db.prepare("SELECT * FROM pesanan WHERE status = 'DIPROSES' AND telat_diingatkan = 0 AND tanggal_ambil = ?").all(hariIni)) {
      if (menitHari(sekarang) <= keMenit(p.jam_ambil)) continue;
      db.prepare('UPDATE pesanan SET telat_diingatkan = 1 WHERE id = ?').run(p.id);
      toko.kirimKasir(p.outlet, `⏰ ${kode(p.nomor)} (${p.nama}) sudah lewat jam ambil ${p.jam_ambil} dan belum "siap". Kalau sudah, balas: siap ${p.nomor}`);
    }

    // Sisa hari sebelumnya yang belum dituntaskan: lapor pusat sekali
    for (const p of db.prepare("SELECT * FROM pesanan WHERE tanggal_ambil < ? AND telat_diingatkan < 2 AND (status IN ('DIPROSES','SIAP') OR (status = 'MENUNGGU_BAYAR' AND bukti_at IS NOT NULL))").all(hariIni)) {
      db.prepare('UPDATE pesanan SET telat_diingatkan = 2 WHERE id = ?').run(p.id);
      toko.kirimPusat(`🧾 Belum tuntas dari ${p.tanggal_ambil} | ${namaOutlet(p.outlet)} | ${kode(p.nomor)} | ${p.nama} (${p.jid.split('@')[0]}) | ${rp(p.total)} | ${p.status}`);
    }

    db.prepare('DELETE FROM riwayat WHERE waktu < ?').run(new Date(sekarang - 3 * 24 * 60 * MENIT).toISOString());
    db.prepare('DELETE FROM pesan_masuk WHERE diterima_at < ?').run(new Date(sekarang - 3 * 24 * 60 * MENIT).toISOString());
  })();
}

module.exports = { jalankanTugas };
