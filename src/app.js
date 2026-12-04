// Menyatukan semua alur. Tidak tahu apa-apa soal WhatsApp: transport (Baileys, simulator, atau API resmi nanti)
// cukup memanggil terima() dan mengirim isi outbox.
const { buatToko } = require('./toko');
const { buatAlurCustomer } = require('./alur/customer');
const { buatAlurKasir } = require('./alur/kasir');
const { buatKasirBebas } = require('./alur/kasir_bebas');
const { buatAlurPusat } = require('./alur/pusat');
const { buatAI } = require('./ai');
const { jalankanTugas } = require('./tugas');
const { normalisasiNomor } = require('./config');

function buatApp({ db, config, sekarang = () => new Date(), ai = buatAI(config) }) {
  const toko = buatToko({ db, config, sekarang });
  const customer = buatAlurCustomer(toko);
  const kasir = buatAlurKasir(toko, { mintaRating: customer.mintaRating });
  const kasirBebas = buatKasirBebas(toko, kasir);
  const pusat = buatAlurPusat(toko);

  function peran(pesan) {
    const kandidat = [pesan.jid, ...(pesan.nomorLain || [])].map(normalisasiNomor).filter(Boolean);
    const nomorKasir = kandidat.find((n) => config.kasir.has(n));
    if (nomorKasir) return { jenis: 'kasir', outlet: config.kasir.get(nomorKasir) };
    if (kandidat.some((n) => config.pusat.has(n))) return { jenis: 'pusat' };
    return { jenis: 'customer' };
  }

  function arahkan(pesan, opsi) {
    const p = peran(pesan);
    if (p.jenis === 'kasir') return kasirBebas.tangani({ ...pesan, outlet: p.outlet }, opsi);
    if (p.jenis === 'pusat') return pusat.tangani(pesan);
    return customer.tangani(pesan, opsi);
  }

  // Satu transaksi: tanda "sudah diproses", perubahan data, dan pesan keluar tersimpan bersama atau tidak sama sekali
  const tahapPertama = db.transaction((pesan) => {
    if (pesan.id) {
      const baru = db.prepare('INSERT OR IGNORE INTO pesan_masuk (id, diterima_at) VALUES (?, ?)').run(pesan.id, toko.iso());
      if (baru.changes === 0) return undefined;
    }
    return arahkan(pesan, { bolehAI: !!ai });
  });
  const tahapKedua = db.transaction((pesan) => arahkan(pesan, { bolehAI: false }));

  async function proses(pesanMasuk) {
    let pesan = pesanMasuk;
    try {
      // Diunduh di dalam antrean, supaya chat sesudah foto tidak mendahului fotonya
      if (pesan.unduh) pesan = { ...pesan, gambar: await pesan.unduh() };
      const hasil = tahapPertama(pesan);
      if (hasil?.tafsir) tahapKedua({ ...pesan, tafsiran: await ai(hasil.tafsir) });
    } catch (err) {
      console.error('❌ Gagal memproses pesan:', err.stack || err.message);
      toko.kirim(pesanMasuk.jid, 'Maaf, ada kendala di sistem kami. Boleh dikirim ulang sebentar lagi ya 🙏');
    }
  }

  // Pesan dari pengirim yang sama diproses berurutan
  const antrean = new Map();
  function terima(pesan) {
    const berikut = (antrean.get(pesan.jid) || Promise.resolve()).then(() => proses(pesan))
      .catch((err) => console.error('❌ Antrean pesan:', err.message));
    antrean.set(pesan.jid, berikut);
    return berikut.finally(() => { if (antrean.get(pesan.jid) === berikut) antrean.delete(pesan.jid); });
  }

  return { terima, jalankanTugas: () => jalankanTugas(toko), toko, pusat, peran };
}

module.exports = { buatApp };
