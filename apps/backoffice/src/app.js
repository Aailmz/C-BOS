// Menyatukan semua alur. Tidak tahu apa-apa soal WhatsApp: transport (Baileys, simulator, atau API resmi nanti)
// cukup memanggil terima() dan mengirim isi outbox.
const { buatToko } = require('./toko');
const { buatAlurCustomer } = require('./alur/customer');
const { buatAlurKasir } = require('./alur/kasir');
const { buatKasirBebas } = require('./alur/kasir_bebas');
const { buatAlurPusat } = require('./alur/pusat');
const { buatAlurBiaya } = require('./alur/biaya');
const { buatAI } = require('./ai');
const { buatLLM } = require('./agen/llm');
const { buatAgen } = require('./agen/agen');
const { jalankanTugas } = require('./tugas');
const { buatDataOutlet } = require('./data_outlet');
const { buatStok } = require('./stok');
const { buatKonsul, MAKS_PERTANYAAN } = require('./konsul');
const { buatAsisten } = require('./asisten/asisten');
const { buatNotebookLM } = require('./notebooklm');
const { buatPerintahNotebook } = require('./alur/notebooklm');
const { buatSumber } = require('./sumber');
const { rapikan } = require('./parse');
const { normalisasiNomor } = require('./config');

const JEDA_SAPAAN_MS = 6 * 3600 * 1000;
// Obrolan owner dengan AI di WhatsApp dilupakan sesudah selama ini tidak ada pertanyaan.
// Cukup lama supaya owner bisa melanjutkan obrolan tadi pagi di siang atau sore hari.
const UMUR_OBROLAN_MS = 12 * 3600 * 1000;
const BANTUAN_MANAGER_KANTOR = '*Perintah manager*\nbiaya : lapor pengeluaran (foto nota)\nmenipis : bahan yang hampir habis';
// Perintah nomor pusat yang diambil back office kalau nomornya juga dipakai di bot pemesanan
const PERINTAH_PUSAT_BRIDGE = /^(?:biaya|menipis|omzet|rekap|laporan|notebooklm|setuju|tolak|komplain|bantuan kantor)\b/;
// Perintah stok bot pemesanan yang bentuknya kalimat bebas ("habis ...", "... habis", "ada ...")
const MIRIP_PERINTAH_STOK = /^(?:habis|ada) |\bhabis$/;

// ai: penafsir ketikan (kasir, dan cadangan menu customer). llm: model untuk agent percakapan customer.
// llmKonsul: model untuk pertanyaan owner. jedaMs: chat customer beruntun ditunggu sebentar. 0 = langsung.
function buatApp({
  db, config, sekarang = () => new Date(), ai = buatAI(config), llm = buatLLM(config), jedaMs = 0, mengetik = () => {},
  llmKonsul = buatLLM({ ai: config.aiKonsul }, { batasMs: 45000 }), asistenOpsi = {}, notebookOpsi = {},
}) {
  const toko = buatToko({ db, config, sekarang });
  const dataOutlet = buatDataOutlet(toko);
  dataOutlet.muat();
  buatStok(toko).siapkanAwal();
  const customer = buatAlurCustomer(toko);
  const kasir = buatAlurKasir(toko, { mintaRating: customer.mintaRating });
  const kasirBebas = buatKasirBebas(toko, kasir);
  const pusat = buatAlurPusat(toko);
  const biaya = buatAlurBiaya(toko, kasir);
  const agen = llm ? buatAgen({ toko, customer, llm }) : null;
  // Asisten dengan Claude Code boleh berdiri tanpa model API, jadi konsultan tetap ada walau llmKonsul kosong
  const asistenSendiri = config.asisten.aksi && config.asisten.penyedia === 'claude';
  const konsul = llmKonsul || asistenSendiri ? buatKonsul({ toko, pusat, llm: llmKonsul }) : null;
  // Di WhatsApp pusat, konsultan itu jadi asisten yang punya tool baca dan usul. Tanpa ASISTEN_AKSI, tetap jawaban saja.
  // Unggah laporan ke NotebookLM (akun Google pribadi owner): perintah "notebooklm ..." dan usulan asisten memakai klien yang sama
  const notebooklm = config.notebooklm.aktif ? buatNotebookLM({ toko, ...notebookOpsi }) : null;
  const perintahNotebook = buatPerintahNotebook({ toko, notebooklm });
  const asisten = konsul && config.asisten.aksi ? buatAsisten({ toko, pusat, konsul, llm: llmKonsul, claudeOpsi: asistenOpsi.claude, notebooklm }) : null;
  const obrolanPusat = new Map(); // jid -> { riwayat, sampai }

  async function tanyaPusat(jid, pertanyaan) {
    let o = obrolanPusat.get(jid);
    if (!o || o.sampai < sekarang().getTime()) o = { riwayat: [] };
    obrolanPusat.set(jid, o);
    o.sampai = sekarang().getTime() + UMUR_OBROLAN_MS;
    try {
      const ringkas = pertanyaan.slice(0, MAKS_PERTANYAAN);
      const balasan = asisten ? await asisten.tanya(jid, o.riwayat, ringkas) : [await konsul.tanya(o.riwayat, ringkas)];
      for (const isi of balasan) toko.kirim(jid, isi);
    } catch (err) {
      console.error('⚠️  Tanya AI lewat WhatsApp gagal:', err.message);
      toko.kirim(jid, 'AI-nya sedang tidak bisa dihubungi, coba lagi sebentar ya. Ketik "bantuan" untuk daftar perintah.');
    }
  }

  function peran(pesan) {
    const kandidat = [pesan.jid, ...(pesan.nomorLain || [])].map(normalisasiNomor).filter(Boolean);
    const nomorKasir = kandidat.find((n) => config.kasir.has(n));
    if (nomorKasir) return { jenis: 'kasir', outlet: config.kasir.get(nomorKasir) };
    if (kandidat.some((n) => config.pusat.has(n))) return { jenis: 'pusat' };
    return { jenis: 'customer' };
  }

  // Di mode kantor pesanan tidak lewat sini, jadi manager hanya melapor biaya dan mengecek bahan
  function managerKantor(pesan) {
    if (pesan.media === 'stiker') return undefined;
    if (rapikan(pesan.teks || '') === 'menipis') return kasir.tangani(pesan);
    return toko.kirim(pesan.jid, BANTUAN_MANAGER_KANTOR);
  }

  function arahkan(pesan, opsi) {
    const p = peran(pesan);
    if (p.jenis === 'kasir') {
      if (biaya.tangani({ ...pesan, outlet: p.outlet })) return undefined;
      if (config.kantor) return managerKantor({ ...pesan, outlet: p.outlet });
      return kasirBebas.tangani({ ...pesan, outlet: p.outlet }, opsi);
    }
    if (p.jenis === 'pusat') {
      // "ya <kode>" dan "batal <kode>" untuk usulan asisten ditangani kode, tidak pernah sampai ke AI
      if (!pesan.media && asisten?.tangani(pesan.jid, pesan.teks)) return undefined;
      // Unggahan butuh jaringan, jadi dikerjakan sesudah transaksi ini (lihat proses)
      const notebook = pesan.media ? null : perintahNotebook.kenali(rapikan(pesan.teks || ''));
      if (notebook) return { notebook };
      return pusat.tangani(pesan, { bolehTanya: !!konsul });
    }
    return customer.tangani(pesan, opsi);
  }

  // Sapaan = balasan pertama sesudah lama tidak ada obrolan. Yang masih punya pesanan berjalan tidak disapa ulang.
  // Stikernya mengajak memilih menu, jadi hanya dikirim kalau memang sedang ada outlet yang menerima pesanan.
  function sapaDenganStiker(pesan) {
    if (!pesan.teks && !pesan.lokasi) return;
    const batas = new Date(sekarang() - JEDA_SAPAAN_MS).toISOString();
    if (db.prepare("SELECT 1 FROM riwayat WHERE jid = ? AND peran = 'assistant' AND waktu >= ?").get(pesan.jid, batas)) return;
    if (toko.pesananAktifPelanggan(pesan.jid).length) return;
    if (!toko.outletAktif().some((o) => toko.outletTerima(o.kode))) return;
    toko.kirimStiker(pesan.jid, 'sapa');
  }

  // Satu transaksi: tanda "sudah diproses", perubahan data, dan pesan keluar tersimpan bersama atau tidak sama sekali
  const tahapPertama = db.transaction((pesan) => {
    const tandai = db.prepare('INSERT OR IGNORE INTO pesan_masuk (id, diterima_at) VALUES (?, ?)');
    const bagian = pesan.bagian || [pesan];
    const baru = bagian.filter((b) => !b.id || tandai.run(b.id, toko.iso()).changes > 0);
    if (!baru.length) return undefined;
    if (pesan.bagian) pesan.teks = baru.map((b) => b.teks).join('\n');
    if (peran(pesan).jenis === 'customer') {
      if (pesan.teks && !pesan.media) toko.ingat(pesan.jid, 'user', pesan.teks);
      if (pesan.media === 'gambar') toko.ingat(pesan.jid, 'user', `[mengirim foto]${pesan.teks ? ` ${pesan.teks}` : ''}`);
      sapaDenganStiker(pesan);
    }
    return arahkan(pesan, { bolehAI: !!ai, agen: !!agen });
  });
  const tahapKedua = db.transaction((pesan) => arahkan(pesan, { bolehAI: false }));

  async function proses(pesanMasuk) {
    let pesan = pesanMasuk;
    try {
      // Diunduh di dalam antrean, supaya chat sesudah foto tidak mendahului fotonya
      if (pesan.unduh) pesan = { ...pesan, gambar: await pesan.unduh() };
      const hasil = tahapPertama(pesan);
      if (hasil?.tafsir) tahapKedua({ ...pesan, tafsiran: await ai(hasil.tafsir) });
      if (hasil?.agen && !(await agen.jalankan(pesan))) tahapKedua(pesan);
      if (hasil?.tanya) {
        mulaiMengetik(pesan.jid);
        await tanyaPusat(pesan.jid, hasil.tanya);
      }
      if (hasil?.notebook) {
        mulaiMengetik(pesan.jid);
        await perintahNotebook.jalankan(pesan.jid, hasil.notebook);
      }
    } catch (err) {
      console.error('❌ Gagal memproses pesan:', err.stack || err.message);
      toko.kirim(pesanMasuk.jid, 'Maaf, ada kendala di sistem kami. Boleh dikirim ulang sebentar lagi ya 🙏');
    }
  }

  // Pesan dari pengirim yang sama diproses berurutan
  const antrean = new Map();
  // "sedang mengetik…" menyala sejak chat masuk sampai semua balasan siap. WhatsApp mematikannya sendiri
  // setelah beberapa detik, jadi diulang. Gagal menampilkannya tidak boleh mengganggu apa pun.
  const sedangMengetik = new Map();
  const kabari = (jid, aktif) => Promise.resolve().then(() => mengetik(jid, aktif)).catch(() => {});
  function mulaiMengetik(jid) {
    if (sedangMengetik.has(jid)) return;
    kabari(jid, true);
    sedangMengetik.set(jid, setInterval(() => kabari(jid, true), 8000));
  }
  function selesaiMengetik(jid) {
    if (!sedangMengetik.has(jid)) return;
    clearInterval(sedangMengetik.get(jid));
    sedangMengetik.delete(jid);
    kabari(jid, false);
  }

  function antrekan(pesan) {
    const berikut = (antrean.get(pesan.jid) || Promise.resolve()).then(() => proses(pesan))
      .catch((err) => console.error('❌ Antrean pesan:', err.message));
    antrean.set(pesan.jid, berikut);
    return berikut.finally(() => {
      if (antrean.get(pesan.jid) === berikut) antrean.delete(pesan.jid);
      if (!antrean.has(pesan.jid) && !tertunda.has(pesan.jid)) selesaiMengetik(pesan.jid);
    });
  }

  // Customer sering memecah satu maksud jadi beberapa bubble
  const tertunda = new Map();
  function lepas(jid) {
    const t = tertunda.get(jid);
    if (!t) return;
    tertunda.delete(jid);
    clearTimeout(t.timer);
    antrekan({ ...t.daftar[0], id: undefined, bagian: t.daftar }).then(t.selesai);
  }

  function terima(pesan) {
    // Mode kantor: nomor ini bukan untuk customer, jadi chat lain diabaikan tanpa jejak
    if (config.kantor && peran(pesan).jenis === 'customer') return Promise.resolve();
    if (pesan.media !== 'stiker' && peran(pesan).jenis === 'customer') mulaiMengetik(pesan.jid);
    const bisaDitunggu = jedaMs > 0 && agen && pesan.teks && !pesan.media && peran(pesan).jenis === 'customer';
    if (!bisaDitunggu) {
      lepas(pesan.jid); // yang sudah ditunggu didahulukan, supaya urutannya tetap
      return antrekan(pesan);
    }
    let t = tertunda.get(pesan.jid);
    if (!t) {
      t = { daftar: [], batas: Date.now() + jedaMs * 4 };
      t.janji = new Promise((selesai) => { t.selesai = selesai; });
      tertunda.set(pesan.jid, t);
    }
    t.daftar.push(pesan);
    clearTimeout(t.timer);
    // Ditunggu sampai diam sejenak, tapi tidak lebih dari batas
    t.timer = setTimeout(() => lepas(pesan.jid), Math.max(0, Math.min(jedaMs, t.batas - Date.now())));
    return t.janji;
  }

  const sumber = buatSumber(toko);
  // Penjualan ditarik dulu, supaya stoknya ikut terpotong di tugas yang sama
  const tugasBerkala = () => {
    sumber?.jalankan();
    jalankanTugas(toko);
  };

  // Nomor yang merangkap kasir di bot pemesanan. perintahBot = bot pemesanan mengenali teks ini sebagai perintahnya
  // sendiri ("rekap kemarin", "lunas meja 5", ...): itu milik bot pemesanan walau sedang mengisi biaya.
  function layakDualRole(p, t, jid, perintahBot) {
    if (p.jenis === 'kasir') {
      if (/^biaya\b/.test(t) || t === 'menipis') return true;
      const langkah = biaya.langkah(jid);
      if (!langkah || !perintahBot) return !!langkah;
      // Keterangan diketik bebas: "gas habis" di langkah itu keterangan biaya, bukan perintah stok
      return langkah === 'KETERANGAN' && MIRIP_PERINTAH_STOK.test(t);
    }
    if (p.jenis === 'pusat') return !perintahBot && (PERINTAH_PUSAT_BRIDGE.test(t) || !!asisten?.cocok(jid, t));
    return false;
  }

  // Dipakai bridge lokal (1 nomor WA bersama bot pemesanan): apakah pesan ini harus ditangani back office?
  // hanyaPerintah=true dipakai jika nomor pengirim juga merangkap Kasir/Dapur di bot pemesanan.
  function layakBridge(pesan, { hanyaPerintah = false } = {}) {
    const p = peran(pesan);
    if (p.jenis === 'customer') return false;
    if (!hanyaPerintah) return true;
    const t = rapikan(String(pesan.teks || '').replace(/^\//, ''));
    if (typeof pesan.perintahBotPemesanan === 'boolean') return layakDualRole(p, t, pesan.jid, pesan.perintahBotPemesanan);

    // Bot pemesanan versi lama (tanpa tanda perintahBotPemesanan): tebakan dari daftar kata.
    // Perintah operasional bot pemesanan tetap lolos ke bot pemesanan walau sedang isi biaya
    if (!pesan.media && /^(?:lunas|ok|oke|terima|meja|antrean|antrian|belum bayar|belum lunas|habis|ada|booking|kosong|paksa kosong)\b/.test(t)) {
      return false;
    }
    if (p.jenis === 'kasir') {
      return biaya.sedangIsi(pesan.jid) || /^biaya\b/.test(t) || t === 'menipis';
    }
    if (p.jenis === 'pusat') return PERINTAH_PUSAT_BRIDGE.test(t) || !!asisten?.cocok(pesan.jid, t);
    return false;
  }

  // Nomor manager dan pusat saat ini (bisa berubah dari web), untuk bot pemesanan lewat bridge
  const nomorBackOffice = () => [...new Set([...config.kasir.keys(), ...config.pusat])];

  return { terima, jalankanTugas: tugasBerkala, toko, pusat, asisten, notebooklm, peran, dataOutlet, sumber, layakBridge, nomorBackOffice };
}

module.exports = { buatApp };
