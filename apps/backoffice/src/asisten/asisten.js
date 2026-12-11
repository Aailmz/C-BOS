// Asisten bisnis owner di WhatsApp pusat: konsultan dan asisten yang bisa membaca data rinci lewat tool dan
// MENGUSULKAN tindakan. AI memilih tool; KODE yang memegang data, kode konfirmasi, dan eksekusi. Satu-satunya
// jalan AI "mengubah" sesuatu adalah usulan, yang baru jalan kalau owner membalas "ya <kode>".
const { buatAksi } = require('./aksi');
const { buatUsulan } = require('./usulan');
const { buatAlat } = require('./alat');
const { muatKeahlian } = require('./keahlian');

const MAKS_PUTARAN = 6;
const MAKS_TOOL_PER_PUTARAN = 6;

// Klaim orang pertama bahwa tindakan sudah dijalankan. Selalu salah: AI hanya mengusulkan.
const KLAIM_SELESAI = [
  /\b(?:sudah|udah|telah)\s+(?:aku|ku)\s*(?:setujui|tolak|balas|tutup|selesaikan)/i,
  /\baku\s+(?:sudah|udah)\s+(?:setujui|tolak|balas|tutup|selesaikan)/i,
  /\b(?:kusetujui|kutolak|kubalas|kututup|kuselesaikan)\b/i,
];
const mengakuSelesai = (jawaban) => KLAIM_SELESAI.some((re) => re.test(jawaban));
const KOREKSI = '[KOREKSI SISTEM, bukan dari owner] Balasanmu mengaku sudah menjalankan tindakan, padahal kamu hanya bisa mengusulkan dan owner yang menjalankannya. Tulis ulang: bilang sudah kamu ajukan dan tinggal menunggu konfirmasi owner, atau jelaskan bahwa kamu tidak bisa melakukannya.';
const TOLAK_KLAIM = 'Maaf, aku hanya bisa mengajukan usulan; tindakannya baru jalan setelah kamu konfirmasi. Coba minta lagi ya.';
const TIDAK_SELESAI = 'Maaf, aku belum bisa menyelesaikannya. Coba tanyakan lebih spesifik ya.';

// Kalimat tanya ("mau aku setujui?") bukan klaim
const pernyataan = (jawaban) => (jawaban.match(/[^.!?\n]+[.!?]*/g) || []).filter((x) => !x.trim().endsWith('?')).join('\n');
const gagal = (pesan) => ({ sukses: false, pesan });

function buatAsisten({ toko, pusat, konsul, llm }) {
  const { config } = toko;
  const usulan = buatUsulan(toko, buatAksi({ toko, pusat }));
  const keahlian = muatKeahlian();
  const alat = buatAlat({ toko, konsul, usulan, keahlian });
  const profil = { nama: config.asisten.nama, keahlian: keahlian.daftar };

  function jalankanTool(panggilan, urutan, konteks) {
    const nama = panggilan.function.name;
    let hasil;
    if (urutan >= MAKS_TOOL_PER_PUTARAN) {
      hasil = gagal('Terlalu banyak panggilan sekaligus.');
    } else {
      try {
        hasil = alat.jalankan(nama, JSON.parse(panggilan.function.arguments || '{}'), konteks);
      } catch (err) {
        console.error(`❌ Tool asisten ${nama}:`, err.message);
        hasil = gagal('Gagal dijalankan.');
      }
    }
    console.log(`🔧 asisten ${nama} -> ${hasil.sukses ? 'ok' : hasil.pesan || 'ditolak'}`);
    return { role: 'tool', tool_call_id: panggilan.id, content: JSON.stringify(hasil, konsul.pengganti) };
  }

  // Mengembalikan daftar pesan untuk owner: jawaban, lalu konfirmasi dari sistem (kalau ada usulan) paling akhir.
  // Tanya jawabnya masuk ke `riwayat` hanya kalau berhasil.
  async function tanya(jid, riwayat, pertanyaan) {
    const messages = [{ role: 'system', content: konsul.sistem(profil) }, ...riwayat, { role: 'user', content: pertanyaan }];
    const konteks = { jid, konfirmasi: [] };
    let jawaban = null;
    let koreksi = 0;

    try {
      for (let putaran = 0; putaran < MAKS_PUTARAN && jawaban === null; putaran += 1) {
        // Salinan: model (atau tiruannya di tes) tidak boleh melihat array ini berubah sesudah dipanggil
        const balasan = await llm([...messages], alat.definisi);
        messages.push(balasan);

        if (balasan.tool_calls?.length) {
          balasan.tool_calls.forEach((p, i) => messages.push(jalankanTool(p, i, konteks)));
          continue;
        }
        const isi = konsul.bersihkan(balasan.content);
        if (!isi) throw new Error('jawaban kosong');
        if (!mengakuSelesai(pernyataan(isi))) {
          jawaban = isi;
        } else if (koreksi < 1) {
          koreksi += 1;
          console.warn('⚠️  Jawaban asisten ditahan: mengaku sudah menjalankan tindakan');
          messages.push({ role: 'user', content: KOREKSI });
        } else {
          jawaban = TOLAK_KLAIM;
        }
      }
      if (jawaban === null) jawaban = TIDAK_SELESAI;
    } catch (err) {
      // Usulan yang sudah dibuat harus sampai ke owner walau jawabannya gagal
      if (!konteks.konfirmasi.length) throw err;
      console.error('⚠️  Asisten gagal sesudah membuat usulan:', err.message);
      jawaban = 'Usulannya sudah kuajukan, tinggal kamu konfirmasi di pesan berikutnya.';
    }

    konsul.ingat(riwayat, pertanyaan, jawaban);
    return [jawaban, ...konteks.konfirmasi.map((k) => k.teks)];
  }

  return { tanya, tangani: usulan.tangani, cocok: usulan.cocok, usulan, alat };
}

module.exports = { buatAsisten };
