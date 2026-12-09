// Balasan ke customer yang gagal terkirim (WhatsApp putus sebentar) diantrekan di database dan dikirim lagi
// begitu tersambung, berurutan per customer. Riwayat chat sudah dicatat saat balasan dibuat, jadi di sini
// cukup dikirim. Lewat 30 menit dianggap basi dan dibuang.
const BATAS_MS = 30 * 60 * 1000;

function buatAntreanBalasan({ db, kirimPesan, tersambung, batasMs = BATAS_MS, sekarang = () => Date.now() }) {
  let sedangKirim = false;

  async function cek() {
    if (!tersambung() || sedangKirim) return;
    sedangKirim = true;
    const tertahan = new Set(); // customer yang balasan sebelumnya masih gagal: sisanya menunggu, urutan tetap
    try {
      for (const a of db.getAntreanBalasan()) {
        if (sekarang() - new Date(a.created_at).getTime() > batasMs) {
          db.hapusAntreanBalasan(a.id);
          console.error(`⚠️  Balasan ke ${a.jid} dibuang (lebih dari ${Math.round(batasMs / 60000)} menit gagal): ${a.pesan.split('\n')[0]}`);
          continue;
        }
        if (tertahan.has(a.jid)) continue;
        try {
          await kirimPesan(a.jid, a.pesan);
        } catch (err) {
          tertahan.add(a.jid);
          console.error(`❌ Kirim ulang balasan ke ${a.jid} gagal:`, err.message);
          continue;
        }
        db.hapusAntreanBalasan(a.id);
      }
    } finally {
      sedangKirim = false;
    }
  }

  // Tidak pernah melempar error. true = langsung terkirim; false = diantrekan.
  async function balas(jid, teks) {
    if (db.adaAntreanBalasan(jid)) {
      // Balasan sebelumnya masih mengantre: yang ini ikut di belakangnya supaya urutannya tidak terbalik
      db.tambahAntreanBalasan(jid, teks);
      cek().catch((err) => console.error('❌ Error antrean balasan:', err.message));
      return false;
    }
    try {
      await kirimPesan(jid, teks);
      return true;
    } catch (err) {
      console.error(`❌ Balasan ke ${jid} gagal terkirim, dicoba lagi nanti:`, err.message);
      db.tambahAntreanBalasan(jid, teks);
      return false;
    }
  }

  return { balas, cek };
}

module.exports = { buatAntreanBalasan };
