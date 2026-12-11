// Perintah owner di WhatsApp pusat untuk NotebookLM, tanpa AI: owner sendiri yang mengetiknya, jadi tidak perlu
// konfirmasi lagi. "notebooklm harian" mengunggah laporannya; "status" melihat sambungan; "baru" membuka notebook baru.
// Perintah yang sama dalam bentuk usulan asisten ada di asisten/aksi.js.
const { buatLaporan } = require('../laporan');
const { GalatNotebook } = require('../notebooklm');

const POLA = /^notebooklm(?: (harian|mingguan|bulan ini|bulan-ini|bulanan|triwulan|status|baru))?(?: (ulang))?$/;
const BELUM_DIATUR = 'NotebookLM belum diatur di server ini. Admin mengisi NOTEBOOKLM_CLIENT_ID, NOTEBOOKLM_CLIENT_SECRET, dan NOTEBOOKLM_PROJECT di .env.';
const PETUNJUK = 'Perintah: notebooklm harian | mingguan | bulan ini | bulanan | triwulan (tambah "ulang" untuk mengunggah lagi), notebooklm status, notebooklm baru.';

function buatPerintahNotebook({ toko, notebooklm }) {
  const laporan = buatLaporan(toko);
  const balas = (jid, teks) => toko.kirim(jid, teks);

  // teks sudah dirapikan (huruf kecil). Mengembalikan { aksi, ulang } atau null kalau bukan perintah ini.
  function kenali(teks) {
    const m = POLA.exec(teks);
    if (!m) return null;
    const aksi = m[1] === 'bulan ini' ? 'bulan-ini' : m[1] || 'status';
    const ulang = m[2] === 'ulang';
    if (ulang && (aksi === 'status' || aksi === 'baru')) return null;
    return { aksi, ulang };
  }

  function tampilkanStatus(jid) {
    const s = notebooklm.status();
    if (!s.masuk) return balas(jid, `NotebookLM belum terhubung ke akun Google. Admin menjalankan "npm run notebooklm-masuk" di server.\n${PETUNJUK}`);
    return balas(jid, [
      `NotebookLM terhubung.${s.namaNotebook ? ` Notebook: "${s.namaNotebook}".` : ' Notebook dibuat saat unggahan pertama.'}`,
      s.unggahan.length ? `Unggahan terakhir:\n${s.unggahan.map((u) => `- ${u.nama} (${u.waktu} WIB)`).join('\n')}` : 'Belum ada laporan yang diunggah.',
      PETUNJUK,
    ].join('\n'));
  }

  async function unggah(jid, { aksi, ulang }) {
    const l = laporan.buat(aksi);
    if (!l || l.kosong) return balas(jid, 'Belum ada data untuk periode itu.');
    const alasan = notebooklm.cekUnggah(l, { ulang });
    if (alasan) return balas(jid, alasan);
    balas(jid, `⏳ Mengunggah "${l.judul}" ke NotebookLM, bisa sampai 2 menit.`);
    try {
      return balas(jid, notebooklm.uraikan(await notebooklm.unggahLaporan(l, { jenis: aksi, oleh: jid, ulang })));
    } catch (err) {
      if (!(err instanceof GalatNotebook)) throw err;
      console.error('❌ Unggah NotebookLM:', err.status || '', err.message);
      return balas(jid, `⚠️ ${err.message}`);
    }
  }

  async function jalankan(jid, perintah) {
    if (!notebooklm) return balas(jid, BELUM_DIATUR);
    if (perintah.aksi === 'status') return tampilkanStatus(jid);
    if (perintah.aksi === 'baru') {
      return balas(jid, notebooklm.notebookBaru()
        ? 'Unggahan berikutnya masuk ke notebook baru. Notebook lama dibiarkan apa adanya.'
        : 'NotebookLM belum terhubung ke akun Google.');
    }
    return unggah(jid, perintah);
  }

  return { kenali, jalankan };
}

module.exports = { buatPerintahNotebook };
