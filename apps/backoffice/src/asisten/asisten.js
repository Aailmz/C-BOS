// Asisten bisnis owner di WhatsApp pusat: konsultan dan asisten yang bisa membaca data rinci lewat tool dan
// MENGUSULKAN tindakan. AI memilih tool; KODE yang memegang data, kode konfirmasi, dan eksekusi. Satu-satunya
// jalan AI "mengubah" sesuatu adalah usulan, yang baru jalan kalau owner membalas "ya <kode>".
// Mesinnya dua, dengan alat, aturan, dan penjaga yang sama: model API format OpenAI (llm) atau Claude Code (claude.js).
const { buatAksi } = require('./aksi');
const { buatUsulan } = require('./usulan');
const { buatAlat } = require('./alat');
const { muatKeahlian } = require('./keahlian');
const { buatServerMcp } = require('./mcp');
const { buatPenyediaClaude } = require('./claude');

const MAKS_PUTARAN = 6;
const MAKS_TOOL_PER_PUTARAN = 6;
const PERINGATAN_SISA_HARI = 10;
const JEDA_PERINGATAN_MS = 12 * 3600 * 1000;

// Klaim orang pertama bahwa tindakan sudah dijalankan. Selalu salah: AI hanya mengusulkan.
const KLAIM_SELESAI = [
  /\b(?:sudah|udah|telah)\s+(?:aku|ku)\s*(?:setujui|tolak|balas|tutup|selesaikan|unggah)/i,
  /\baku\s+(?:sudah|udah)\s+(?:setujui|tolak|balas|tutup|selesaikan|unggah)/i,
  /\b(?:kusetujui|kutolak|kubalas|kututup|kuselesaikan|kuunggah)\b/i,
];
const mengakuSelesai = (jawaban) => KLAIM_SELESAI.some((re) => re.test(jawaban));
const KOREKSI = '[KOREKSI SISTEM, bukan dari owner] Balasanmu mengaku sudah menjalankan tindakan, padahal kamu hanya bisa mengusulkan dan owner yang menjalankannya. Tulis ulang: bilang sudah kamu ajukan dan tinggal menunggu konfirmasi owner, atau jelaskan bahwa kamu tidak bisa melakukannya.';
const TOLAK_KLAIM = 'Maaf, aku hanya bisa mengajukan usulan; tindakannya baru jalan setelah kamu konfirmasi. Coba minta lagi ya.';
const TIDAK_SELESAI = 'Maaf, aku belum bisa menyelesaikannya. Coba tanyakan lebih spesifik ya.';
const USULAN_TERKIRIM = 'Usulannya sudah kuajukan, tinggal kamu konfirmasi di pesan berikutnya.';

// Kalimat tanya ("mau aku setujui?") bukan klaim
const pernyataan = (jawaban) => (jawaban.match(/[^.!?\n]+[.!?]*/g) || []).filter((x) => !x.trim().endsWith('?')).join('\n');
const gagal = (pesan) => ({ sukses: false, pesan });

// claudeOpsi: untuk tes ({ bin, awalan, envTambahan, spawnFn, batasMs }); bin dan model bawaannya dari config
function buatAsisten({ toko, pusat, konsul, llm, claudeOpsi = {}, notebooklm = null }) {
  const { config } = toko;
  const usulan = buatUsulan(toko, buatAksi({ toko, pusat, notebooklm }));
  const keahlian = muatKeahlian();
  const alat = buatAlat({ toko, konsul, usulan, keahlian });
  const profil = { nama: config.asisten.nama, keahlian: keahlian.daftar, notebooklm: !!notebooklm };

  const mcp = config.asisten.penyedia === 'claude' ? buatServerMcp({ alat, pengganti: konsul.pengganti }) : null;
  const claude = mcp ? buatPenyediaClaude({ mcp, bin: config.asisten.claude.bin, model: config.asisten.claude.model, ...claudeOpsi }) : null;
  let peringatanTerakhir = 0;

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

  // Mesin 1: model API format OpenAI, dengan putaran tool dari kita
  async function lewatModel(konteks, riwayat, pertanyaan) {
    if (!llm) throw new Error('tidak ada model API yang dikonfigurasi');
    const messages = [{ role: 'system', content: konsul.sistem(profil) }, ...riwayat, { role: 'user', content: pertanyaan }];
    let koreksi = 0;
    for (let putaran = 0; putaran < MAKS_PUTARAN; putaran += 1) {
      // Salinan: model (atau tiruannya di tes) tidak boleh melihat array ini berubah sesudah dipanggil
      const balasan = await llm([...messages], alat.definisi);
      messages.push(balasan);

      if (balasan.tool_calls?.length) {
        balasan.tool_calls.forEach((p, i) => messages.push(jalankanTool(p, i, konteks)));
        continue;
      }
      const isi = konsul.bersihkan(balasan.content);
      if (!isi) throw new Error('jawaban kosong');
      if (!mengakuSelesai(pernyataan(isi))) return isi;
      if (koreksi >= 1) return TOLAK_KLAIM;
      koreksi += 1;
      console.warn('⚠️  Jawaban asisten ditahan: mengaku sudah menjalankan tindakan');
      messages.push({ role: 'user', content: KOREKSI });
    }
    return TIDAK_SELESAI;
  }

  // Izin akses mesin utama hampir habis: kabari pusat dengan kata-kata generik (tanpa nama mesinnya)
  function periksaKedaluwarsa(iso) {
    const habis = Date.parse(iso);
    if (!Number.isFinite(habis)) return;
    const sekarang = toko.sekarang().getTime();
    const sisaHari = (habis - sekarang) / 86400000;
    if (sisaHari >= PERINGATAN_SISA_HARI || sekarang - peringatanTerakhir < JEDA_PERINGATAN_MS) return;
    peringatanTerakhir = sekarang;
    toko.kirimPusat(sisaHari <= 0
      ? '⚠️ Izin akses mesin asisten AI sudah habis. Hubungi admin sistem untuk memperbaruinya.'
      : `⚠️ Izin akses mesin asisten AI habis sekitar ${Math.ceil(sisaHari)} hari lagi. Hubungi admin sistem untuk memperbaruinya.`);
  }

  // Mesin 2: Claude Code. Putaran tool dijalankannya sendiri lewat server MCP kita; penjaga klaim tetap kita yang pegang.
  async function lewatClaude(konteks, riwayat, pertanyaan) {
    const sistem = konsul.sistem(profil);
    let koreksi = null;
    for (let percobaan = 0; percobaan < 2; percobaan += 1) {
      const hasil = await claude.tanya({ konteks, sistem, riwayat, pertanyaan, koreksi });
      periksaKedaluwarsa(hasil.kedaluwarsa);
      const isi = konsul.bersihkan(hasil.teks);
      if (!isi) throw new Error('jawaban kosong');
      if (!mengakuSelesai(pernyataan(isi))) return isi;
      console.warn('⚠️  Jawaban asisten ditahan: mengaku sudah menjalankan tindakan');
      koreksi = KOREKSI;
    }
    return TOLAK_KLAIM;
  }

  async function jawab(konteks, riwayat, pertanyaan) {
    if (!claude) return lewatModel(konteks, riwayat, pertanyaan);
    try {
      return await lewatClaude(konteks, riwayat, pertanyaan);
    } catch (err) {
      console.error(`⚠️  Mesin utama asisten gagal${err.login ? ' (login)' : ''}:`, err.message);
      if (!llm) throw err;
      console.warn('⚠️  Asisten memakai mesin cadangan');
      return lewatModel(konteks, riwayat, pertanyaan);
    }
  }

  // Mengembalikan daftar pesan untuk owner: jawaban, lalu konfirmasi dari sistem (kalau ada usulan) paling akhir.
  // Tanya jawabnya masuk ke `riwayat` hanya kalau berhasil.
  async function tanya(jid, riwayat, pertanyaan) {
    const konteks = { jid, konfirmasi: [] };
    let jawaban;
    try {
      jawaban = await jawab(konteks, riwayat, pertanyaan);
    } catch (err) {
      // Usulan yang sudah dibuat harus sampai ke owner walau jawabannya gagal
      if (!konteks.konfirmasi.length) throw err;
      console.error('⚠️  Asisten gagal sesudah membuat usulan:', err.message);
      jawaban = USULAN_TERKIRIM;
    }
    konsul.ingat(riwayat, pertanyaan, jawaban);
    return [jawaban, ...konteks.konfirmasi.map((k) => k.teks)];
  }

  // Unggahan yang masih berjalan diselesaikan dulu sebelum server alatnya ditutup
  return { tanya, tangani: usulan.tangani, cocok: usulan.cocok, usulan, alat, tutup: async () => { await usulan.selesai(); await mcp?.tutup(); } };
}

module.exports = { buatAsisten };
