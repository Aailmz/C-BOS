// Alur percakapan customer. Seluruhnya dijalankan kode: pilihan, harga, jam, dan status tidak pernah ditentukan AI.
// Tiap langkah punya `tampil` (mengirim pertanyaannya) dan `jawab` (membaca balasannya).
// Urutan: sapa + paket/ala carte, saus, minum, ringkasan, bayar. Outlet dan nama baru ditanya kalau belum diketahui.
const fs = require('fs');
const path = require('path');
const { satuPertanyaan } = require('../dialog');
const { buatQrNominal } = require('../qris');
const parse = require('../parse');
const outletPicker = require('../pilih_outlet');
const { rp, kode, LABEL_STATUS } = require('../toko');
const { dariMenit, keMenit, menitHari } = require('../waktu');

const KATEGORI_UTAMA = [['paket', 'Paket'], ['alacarte', 'Ala Carte']];
const KATEGORI_PER_LANGKAH = {
  KATEGORI: ['paket', 'alacarte'],
  GRUP: ['paket', 'alacarte'],
  ITEM: ['paket', 'alacarte'],
  TAMBAHAN: ['saus', 'snack'],
  MINUM: ['minum'],
};

const LEWATI = /^(0|lanjut|tidak|nggak|enggak|gak|ga|ngga|skip|ga usah|gak usah|tidak usah|udah|sudah|cukup|itu aja|itu saja)( (kak|min|deh|dulu))?$/;
const TAMBAH_MENU = /^(tambah|tambah menu|tambah lagi|tambah paket|tambah ayam|pesan lagi)$/;

const daftarNomor = (opsi) => opsi.map((o, i) => `${i + 1}. ${o}`).join('\n');

function buatAlurCustomer(toko) {
  const { config, db, petaMenu, petaOutlet } = toko;

  // ---------- bantuan umum ----------
  const balas = (c, teks, gambar) => toko.kirim(c.jid, satuPertanyaan(teks), gambar);
  const outletDipilih = (c) => petaOutlet.get(c.s.outlet);
  // Selama outlet belum dipilih, semua menu ditawarkan. Stok diperiksa begitu outletnya diketahui.
  const habisDi = (outlet) => (outlet ? toko.idHabis(outlet) : new Set());
  const tersedia = (outlet, kategori) => {
    const habis = habisDi(outlet);
    return config.menu.item.filter((m) => kategori.includes(m.kategori) && !habis.has(m.id));
  };
  const semuaOutletTutup = () => !config.outlet.some((o) => toko.outletTerima(o.kode));
  const dalamJamTerima = () => {
    const m = menitHari(toko.sekarang());
    return m >= config.jam.buka && m <= config.jam.lastOrder;
  };

  function ke(c, langkah) {
    c.s.langkah = langkah;
    LANGKAH[langkah].tampil(c);
  }

  const namaItem = (k) => (k.pilihan?.length ? `${petaMenu.get(k.id).nama} (${k.pilihan.join(', ')})` : petaMenu.get(k.id).nama);
  const gambar = (relatif) => {
    const file = relatif && path.join(config.dirGambar, relatif);
    return file && fs.existsSync(file) ? file : null;
  };

  function tambahKeranjang(c, id, qty, pilihan = []) {
    const sama = JSON.stringify(pilihan);
    const ada = c.s.keranjang.find((k) => k.id === id && JSON.stringify(k.pilihan || []) === sama);
    if (ada) ada.qty = Math.min(config.maksQty, ada.qty + qty);
    else c.s.keranjang.push(pilihan.length ? { id, qty, pilihan } : { id, qty });
  }

  // Item yang punya pilihan (rasa, minuman) ditanyakan dulu satu per satu sebelum masuk keranjang
  function masukkan(c, daftar) {
    delete c.s.sapa;
    const langsung = daftar.filter((d) => !petaMenu.get(d.id).pilihan.length);
    for (const d of langsung) tambahKeranjang(c, d.id, d.qty);
    if (langsung.length) balas(c, `Masuk ✅ ${langsung.map((d) => `${d.qty}x ${petaMenu.get(d.id).nama}`).join(', ')}`);
    c.s.antrePilihan = daftar.filter((d) => petaMenu.get(d.id).pilihan.length).map(({ id, qty }) => ({ id, qty, terpilih: [] }));
  }

  function sesudahPilihMenu(c) {
    if (c.s.antrePilihan?.length) return ke(c, 'PILIHAN');
    if (!punyaMenuUtama(c)) return ke(c, 'KATEGORI');
    // Saus dan minum cukup ditawarkan sekali
    return c.s.sudahTawar ? lanjut(c) : keTambahan(c);
  }

  // Membuang baris yang tidak bisa dipenuhi outlet terpilih. Mengembalikan nama yang dibuang.
  function buangYangHabis(c) {
    const habis = habisDi(c.s.outlet);
    const dibuang = c.s.keranjang.filter((k) => toko.bermasalah(habis, k.id, k.pilihan));
    c.s.keranjang = c.s.keranjang.filter((k) => !dibuang.includes(k));
    return dibuang.map(namaItem);
  }

  const punyaMenuUtama = (c) => c.s.keranjang.some((k) => ['paket', 'alacarte'].includes(petaMenu.get(k.id)?.kategori));

  // Menu tertentu (hampers) harus dipesan beberapa hari sebelumnya, jadi seluruh pesanan ikut tanggal itu
  const minHari = (c) => Math.max(0, ...c.s.keranjang.map((k) => petaMenu.get(k.id).minHari));

  function rapikanJadwal(c) {
    const n = minHari(c);
    if (!n) {
      delete c.s.tanggal;
      return n;
    }
    if (c.s.tanggal && c.s.tanggal < toko.tanggalDepan(n)) delete c.s.tanggal;
    if (c.s.jam === 'SECEPATNYA') delete c.s.jam;
    return n;
  }

  // Menuju ringkasan. Yang belum diketahui (outlet, nama, tanggal hampers) ditanyakan dulu.
  function lanjut(c) {
    if (!c.s.outlet) return mulaiPilihOutlet(c);
    const dibuang = buangYangHabis(c);
    if (dibuang.length) balas(c, `Di ${outletDipilih(c).nama} sedang habis: ${dibuang.join(', ')}. Sudah aku keluarkan dari pesanan ya.`);
    if (!punyaMenuUtama(c)) return ke(c, 'KATEGORI');
    if (!c.p.nama) return ke(c, 'NAMA');
    if (rapikanJadwal(c) && !c.s.tanggal) return ke(c, 'TANGGAL');
    if (c.s.tanggal && c.s.jam === undefined) return ke(c, 'JAM');
    return ke(c, 'RINGKASAN');
  }

  function sesudahMinum(c) {
    c.s.sudahTawar = true;
    return lanjut(c);
  }
  const keMinum = (c) => (!c.s.sudahTawar && tersedia(c.s.outlet, ['minum']).length ? ke(c, 'MINUM') : sesudahMinum(c));
  const keTambahan = (c) => (tersedia(c.s.outlet, ['saus', 'snack']).length ? ke(c, 'TAMBAHAN') : keMinum(c));

  // ---------- pilih outlet ----------
  function mulaiPilihOutlet(c) {
    c.s.opsi = outletPicker.susunOpsi(toko.outletAktif());
    ke(c, 'OUTLET');
  }

  function pilihOutlet(c, kodeOutlet) {
    const o = petaOutlet.get(kodeOutlet);
    if (!toko.outletTerima(kodeOutlet)) {
      balas(c, `Maaf Kak, ${o.nama} belum menerima pesanan sekarang 🙏 Pilih outlet lain ya.`);
      mulaiPilihOutlet(c);
      return;
    }
    c.s.outlet = kodeOutlet;
    delete c.s.opsi;
    if (c.s.keranjang.length) lanjut(c);
    else ke(c, 'KATEGORI');
  }

  // Pesanan terakhir yang semua itemnya masih tersedia di outlet itu
  function pesananSebelumnya(c, outlet) {
    const p = toko.pesananTerakhir(c.jid);
    if (!p) return null;
    const habis = habisDi(outlet);
    const baris = toko.itemPesanan(p.id).map((i) => ({ id: i.menu_id, qty: i.qty, pilihan: toko.pilihanItem(i) }));
    // Pilihannya harus masih lengkap dan masih ada di menu sekarang
    if (baris.some((k) => toko.bermasalah(habis, k.id, k.pilihan) || k.pilihan.length !== petaMenu.get(k.id).pilihan.length)) return null;
    return baris.map(({ id, qty, pilihan }) => (pilihan.length ? { id, qty, pilihan } : { id, qty }));
  }

  function mulai(c) {
    if (!dalamJamTerima()) {
      balas(c, `Halo Kak! Pre-order diterima jam ${dariMenit(config.jam.buka)} sampai ${dariMenit(config.jam.lastOrder)} WIB ya 🙏`);
      toko.resetSesi(c.jid);
      c.buang = true;
      return;
    }
    if (semuaOutletTutup()) {
      balas(c, 'Halo Kak! Saat ini belum ada outlet yang menerima pre-order. Coba sebentar lagi ya 🙏');
      c.buang = true;
      return;
    }
    c.s = { langkah: 'AWAL', keranjang: [], sapa: true };
    // Outlet terakhir dipakai lagi, atau satu-satunya yang sedang buka. Selain itu ditanyakan belakangan.
    const buka = config.outlet.filter((o) => toko.outletTerima(o.kode));
    const terakhir = c.p.outlet_terakhir;
    if (terakhir && toko.outletTerima(terakhir)) c.s.outlet = terakhir;
    else if (buka.length === 1) c.s.outlet = buka[0].kode;
    ke(c, 'KATEGORI');
  }

  function teksRingkasan(c, jamAmbil) {
    const o = outletDipilih(c);
    return [
      '🧾 *Ringkasan pesanan*',
      `Nama: ${c.p.nama}`,
      `Ambil di: *${o.nama}*`,
      `${o.alamat}, ${o.area}, ${o.kota}`,
      ...(c.s.tanggal ? [`Tanggal ambil: *${toko.labelAmbil(c.s.tanggal)}*`] : []),
      c.s.jam === 'SECEPATNYA' ? `Jam ambil: *secepatnya, sekitar ${jamAmbil}*` : `Jam ambil: *${jamAmbil}*`,
      '',
      toko.teksRincian(toko.rincian(c.s.keranjang)),
    ].join('\n');
  }

  // ---------- buat pesanan ----------
  function konfirmasiPesanan(c, metode = 'QR') {
    const unpaid = toko.pesananAktifPelanggan(c.jid).find((p) => p.status === 'MENUNGGU_BAYAR');
    if (unpaid) {
      balas(c, `Masih ada pesanan ${kode(unpaid.nomor)} yang belum dibayar. Selesaikan dulu, atau ketik *batal* untuk membatalkannya.`);
      return;
    }
    if (!dalamJamTerima() || semuaOutletTutup()) return mulai(c);
    if (!toko.outletTerima(c.s.outlet)) {
      balas(c, `Maaf, ${outletDipilih(c).nama} sudah tidak menerima pesanan. Pilih outlet lain ya.`);
      mulaiPilihOutlet(c);
      return;
    }
    const dibuang = buangYangHabis(c);
    if (dibuang.length) {
      balas(c, `Maaf, barusan habis: ${dibuang.join(', ')}.`);
      ke(c, punyaMenuUtama(c) ? 'RINGKASAN' : 'KATEGORI');
      return;
    }
    if (rapikanJadwal(c) && !c.s.tanggal) return ke(c, 'TANGGAL');
    const jamAmbil = toko.jamAmbil(c.s.jam, c.s.tanggal);
    if (!jamAmbil) {
      balas(c, 'Jam ambil yang tadi sudah terlalu mepet.');
      delete c.s.jam;
      ke(c, 'JAM');
      return;
    }

    catatPesanan(c, metode, jamAmbil);
    toko.resetSesi(c.jid);
    c.buang = true;
  }

  // Semua pemeriksaan sudah dilakukan pemanggil: tinggal mencatat dan mengabari kedua pihak
  function catatPesanan(c, metode, jamAmbil) {
    const p = toko.buatPesanan({ outlet: c.s.outlet, jid: c.jid, nama: c.p.nama, jam: jamAmbil, keranjang: c.s.keranjang, tanggalAmbil: c.s.tanggal, metode });
    const o = outletDipilih(c);
    db.prepare('UPDATE pelanggan SET outlet_terakhir = ? WHERE jid = ?').run(o.kode, c.jid);
    toko.catat(c.jid, 'BUAT_PESANAN', p.id);
    toko.kirimStiker(c.jid, 'pesanan');

    if (metode === 'TUNAI') return pesananTunai(c, p, o);

    const asli = qrOutlet(o.kode);
    const { qr, nominal, merchant } = qrBayar(asli, p.total);
    balas(c, [
      `Pesanan *${kode(p.nomor)}* di *${o.nama}* sudah dicatat 📝`,
      ...(p.tanggal_ambil > p.tanggal ? [`Diambil *${toko.labelAmbil(p.tanggal_ambil)}* jam *${p.jam_ambil}*.`] : []),
      `Ambil di ${o.alamat}, ${o.area}`,
      ...(o.maps ? [`📍 ${o.maps}`] : []),
      `Total bayar: *${rp(p.total)}*${nominal ? '' : ' (bayar persis ya)'}`,
      '',
      qr ? `${petunjukScan(nominal, merchant)} Lalu kirim foto bukti bayarnya ke sini.` : 'QR outlet ini belum tersedia di chat, jadi manager outlet yang akan bantu cara bayarnya.',
      `Bayar dalam ${config.batasBayarMenit} menit. Pesanan baru disiapkan setelah manager mengonfirmasi pembayaran.`,
    ].join('\n'), qr || null);
    toko.kirimKasir(o.kode, [
      `🆕 PESANAN BARU (belum dibayar)`,
      toko.teksPesanan(p),
      '',
      qr ? '' : `⚠️ QR outlet belum dipasang. Kirim cara bayar ke customer: balas ${p.nomor} <pesan>`,
      `Kalau uangnya sudah masuk, balas: lunas ${p.nomor}`,
    ].join('\n'));
    return undefined;
  }

  // QR unggahan dari web mengalahkan QR bawaan repo
  const qrOutlet = (kodeOutlet) => [config.dirQrUnggah, config.dirQr]
    .flatMap((folder) => ['png', 'jpg', 'jpeg'].map((x) => path.join(folder, `${kodeOutlet}.${x}`)))
    .find((f) => fs.existsSync(f));

  // QRIS diisi nominal pesanan kalau bisa; kalau tidak, gambar asli outlet
  function qrBayar(asli, total) {
    const isi = asli && buatQrNominal(asli, total, config.dirQrNominal);
    return isi ? { qr: isi.file, nominal: true, merchant: isi.merchant } : { qr: asli, nominal: false, merchant: '' };
  }
  const petunjukScan = (nominal, merchant) => (nominal
    ? `Scan QR ini, nominalnya sudah terisi.${merchant ? ` Pastikan penerimanya *${merchant}*.` : ''}`
    : 'Scan QR ini.');

  // Mengirim ulang cara bayar pesanan yang belum dibayar. false kalau tidak ada yang bisa dikirim.
  function kirimCaraBayar(c) {
    const p = toko.pesananAktifPelanggan(c.jid).find((x) => x.status === 'MENUNGGU_BAYAR');
    if (!p) return false;
    if (p.metode === 'TUNAI') {
      balas(c, `Pesanan *${kode(p.nomor)}* dibayar cash di kasir ${petaOutlet.get(p.outlet)?.nama || p.outlet}, total *${rp(p.total)}*. Sebutkan nomor pesanannya ya.`);
      return true;
    }
    const { qr, nominal } = qrBayar(qrOutlet(p.outlet), p.total);
    if (!qr) return false;
    balas(c, `Ini QR untuk pesanan *${kode(p.nomor)}*, total *${rp(p.total)}*${nominal ? ' (nominal sudah terisi)' : ''}. Sesudah bayar, kirim foto buktinya ke sini ya.`, qr);
    return true;
  }

  // ---------- mengubah pesanan yang sudah dibuat ----------
  // Hanya selama belum ada uang atau bukti bayar sama sekali
  const bisaDiubah = (jid) => toko.pesananAktifPelanggan(jid).find((p) => p.status === 'MENUNGGU_BAYAR' && !p.bukti_at);

  // Isi pesanan lama jadi draf. Pesanan lamanya tetap berlaku sampai penggantinya dikonfirmasi.
  function bukaUntukDiubah(c, p) {
    const lama = toko.itemPesanan(p.id)
      .map((i) => ({ id: i.menu_id, qty: i.qty, pilihan: toko.pilihanItem(i) }))
      .filter((k) => petaMenu.has(k.id) && k.pilihan.length === petaMenu.get(k.id).pilihan.length);
    const tambahan = c.s.keranjang;
    c.s.keranjang = [];
    for (const k of [...lama, ...tambahan]) tambahKeranjang(c, k.id, k.qty, k.pilihan || []);
    c.s.ganti = p.id;
    c.s.outlet = p.outlet;
    if (p.tanggal_ambil > toko.hariIni()) {
      c.s.tanggal = p.tanggal_ambil;
      c.s.jam = keMenit(p.jam_ambil);
    } else {
      delete c.s.tanggal;
      c.s.jam = keMenit(p.jam_ambil) >= toko.jamTercepat() ? keMenit(p.jam_ambil) : 'SECEPATNYA';
    }
    delete c.s.ringkasan;
  }

  // Membatalkan pesanan yang digantikan. false kalau sudah dibayar, ada bukti, atau sudah tidak berlaku.
  function lepasPesananLama(c, id) {
    const lama = toko.pesanan(id);
    if (!lama || lama.bukti_at || !toko.ubahStatus(id, ['MENUNGGU_BAYAR'], 'BATAL', { batal_alasan: 'diubah customer' })) return false;
    toko.catat(c.jid, 'UBAH_PESANAN', id);
    toko.kirimKasir(lama.outlet, `🔁 ${kode(lama.nomor)} (${lama.nama}) diubah customer. Yang lama BATAL, jangan dikerjakan.`);
    balas(c, `Pesanan ${kode(lama.nomor)} aku ganti dengan yang baru ya. Yang lama jangan dibayar.`);
    return true;
  }

  function gantiCaraBayar(c, p, metode) {
    if (metode === 'QR' && !qrOutlet(p.outlet)) return false;
    // Batas bayar QR dihitung ulang dari sekarang, supaya tidak langsung kedaluwarsa
    const hasil = db.prepare("UPDATE pesanan SET metode = ?, dibuat_at = ? WHERE id = ? AND status = 'MENUNGGU_BAYAR' AND bukti_at IS NULL")
      .run(metode, metode === 'QR' ? toko.iso() : p.dibuat_at, p.id);
    if (!hasil.changes) return false;
    toko.catat(c.jid, 'GANTI_BAYAR', p.id, metode);
    toko.kirimKasir(p.outlet, metode === 'TUNAI'
      ? `🔁 ${kode(p.nomor)} (${p.nama}) ganti jadi bayar CASH di kasir. Jangan dimasak dulu. Kalau uangnya diterima: lunas ${p.nomor}`
      : `🔁 ${kode(p.nomor)} (${p.nama}) ganti jadi bayar QR. Kalau uangnya sudah masuk: lunas ${p.nomor}`);
    return kirimCaraBayar(c);
  }

  // ---------- rating ----------
  function simpanUlasan(p, teks) {
    const ulasan = String(teks).slice(0, 500);
    db.prepare('UPDATE rating SET ulasan = ? WHERE pesanan_id = ?').run(ulasan, p.id);
    const suka = db.prepare('SELECT rekomendasi FROM rating WHERE pesanan_id = ?').get(p.id)?.rekomendasi;
    if (suka === 0) toko.kirimPusat(`👎 Tidak recommended | ${petaOutlet.get(p.outlet)?.nama || p.outlet} | pesanan ${kode(p.nomor)} | ${p.nama}\n"${ulasan}"`);
  }

  function simpanRating(c, p, suka, ulasan = null) {
    db.prepare('INSERT OR IGNORE INTO rating (pesanan_id, outlet, jid, rekomendasi, dibuat_at, tanggal) VALUES (?, ?, ?, ?, ?, ?)')
      .run(p.id, p.outlet, c.jid, suka ? 1 : 0, toko.iso(), toko.hariIni());
    if (ulasan) simpanUlasan(p, ulasan);
  }

  // Cash: tidak ada yang dimasak sebelum uangnya diterima kasir
  function pesananTunai(c, p, o) {
    balas(c, [
      `Pesanan *${kode(p.nomor)}* di *${o.nama}* sudah dicatat 📝`,
      `Total bayar: *${rp(p.total)}*, *cash di kasir*.`,
      '',
      `Datang ke ${o.alamat}, sebutkan nomor *${kode(p.nomor)}* ke kasir lalu bayar. Pesanan baru disiapkan setelah dibayar (sekitar ${config.siapMenit} menit).`,
      ...(o.maps ? [`📍 ${o.maps}`] : []),
      `Rencana datang: jam *${p.jam_ambil}*. Belum dibayar sampai ${config.batasBayarMenit} menit sesudahnya, pesanan hangus.`,
    ].join('\n'));
    toko.kirimKasir(o.kode, [
      `🆕 PESANAN BARU (bayar CASH di kasir)`,
      toko.teksPesanan(p),
      '',
      `Jangan dimasak dulu. Kalau uangnya sudah diterima, balas: lunas ${p.nomor}`,
    ].join('\n'));
  }

  // ---------- usulan AI ----------
  function mintaTafsir(c, teks) {
    const bersih = String(teks).trim();
    if (!c.bolehAI || c.tafsiran !== undefined || bersih.length > 200 || !/\p{L}{3}/u.test(bersih)) return null;
    const katalog = tersedia(c.s.outlet, KATEGORI_PER_LANGKAH[c.s.langkah]).map(({ id, nama, kategori }) => ({ id, nama, kategori }));
    return katalog.length ? { teks: bersih, katalog } : null;
  }

  // Dipakai saat balasan bukan pilihan yang valid
  function tidakPaham(c, teks) {
    const tafsir = mintaTafsir(c, teks);
    if (tafsir) return { tafsir };
    if (c.tafsiran?.length) {
      const boleh = new Set(tersedia(c.s.outlet, KATEGORI_PER_LANGKAH[c.s.langkah]).map((m) => m.id));
      const usulan = c.tafsiran.filter((u) => boleh.has(u.id) && Number.isInteger(u.qty) && u.qty >= 1 && u.qty <= config.maksQty);
      if (usulan.length === c.tafsiran.length) {
        c.s.usulan = usulan;
        c.s.asal = c.s.langkah;
        ke(c, 'KONFIRMASI_USULAN');
        return undefined;
      }
    }
    balas(c, 'Maaf, aku belum paham. Balas pakai angka ya 🙏');
    LANGKAH[c.s.langkah].tampil(c);
    return undefined;
  }

  // Langkah memilih item dari satu daftar. Nomor yang ditampilkan disimpan supaya tidak bergeser kalau stok berubah.
  function tampilDaftarItem(c, judul, items, kaki, kunciGambar) {
    c.s.daftar = items.map((m) => m.id);
    const baris = items.map((m) => `${m.nama} - ${rp(m.harga)}${m.minHari ? ` _(pesan H-${m.minHari})_` : ''}`);
    balas(c, [judul, daftarNomor(baris), '', kaki].join('\n'), gambar(config.menu.gambarDaftar[kunciGambar]));
  }

  function ambilDariDaftar(c, teks) {
    const pilihan = parse.pilihanBanyak(teks, c.s.daftar.length, config.maksQty);
    if (!pilihan) return null;
    const habis = habisDi(c.s.outlet);
    const hasil = pilihan.map((p) => ({ id: c.s.daftar[p.indeks], qty: p.qty }));
    const sudahHabis = hasil.filter((h) => habis.has(h.id));
    if (sudahHabis.length) {
      balas(c, `Maaf, barusan habis: ${sudahHabis.map((h) => petaMenu.get(h.id).nama).join(', ')}.`);
      return [];
    }
    masukkan(c, hasil);
    return hasil;
  }

  const itemKategori = (c) => tersedia(c.s.outlet, [c.s.kategori]);
  const grupTersedia = (c) => [...new Set(itemKategori(c).map((m) => m.grup).filter(Boolean))];

  const PETUNJUK_PILIH = `Balas nomornya. Lebih dari satu porsi: *2x3* (nomor 2, tiga porsi). Beberapa menu: *1, 3*.`;

  const LANGKAH = {
    NAMA: {
      tampil: (c) => balas(c, 'Atas nama siapa, Kak? 😊'),
      jawab(c, teks) {
        const nama = parse.nama(teks);
        if (!nama) return balas(c, 'Boleh ketik nama panggilannya saja, Kak? Contoh: *Budi*');
        db.prepare('UPDATE pelanggan SET nama = ? WHERE jid = ?').run(nama, c.jid);
        c.p.nama = nama;
        return lanjut(c);
      },
    },

    OUTLET: {
      tampil(c) {
        balas(c, [
          'Mau ambil di mana, Kak?',
          daftarNomor(c.s.opsi.map((o) => {
            const tutup = o.kode.length === 1 && !toko.outletTerima(o.kode[0]);
            return `${o.label}${tutup ? ' _(belum buka)_' : ''}`;
          })),
          '',
          'Balas nomornya, ketik nama daerah/jalan, atau kirim lokasi 📍',
        ].join('\n'));
      },
      jawab(c, teks) {
        if (/^(0|semua|lainnya)$/.test(parse.rapikan(teks))) return mulaiPilihOutlet(c);
        const n = parse.angka(teks);
        let kandidat;
        if (n !== null) {
          kandidat = c.s.opsi[n - 1]?.kode.map((k) => petaOutlet.get(k));
          if (!kandidat) {
            balas(c, 'Nomornya tidak ada di daftar.');
            return LANGKAH.OUTLET.tampil(c);
          }
        } else {
          kandidat = outletPicker.cariTeks(toko.outletAktif(), teks);
          if (kandidat.length === 0) {
            balas(c, 'Belum ketemu outlet di daerah itu 🙏 Coba nama kecamatan lain, atau ketik *semua*.');
            return LANGKAH.OUTLET.tampil(c);
          }
        }
        if (kandidat.length === 1) return pilihOutlet(c, kandidat[0].kode);
        c.s.opsi = outletPicker.susunOpsi(kandidat);
        return LANGKAH.OUTLET.tampil(c);
      },
    },

    KATEGORI: {
      tampil(c) {
        c.s.kategoriTampil = KATEGORI_UTAMA.filter(([k]) => tersedia(c.s.outlet, [k]).length).map(([k]) => k);
        if (c.s.kategoriTampil.length === 0) {
          balas(c, c.s.outlet ? `Maaf, menu di ${outletDipilih(c).nama} sedang habis semua. Pilih outlet lain ya.` : 'Maaf, menunya sedang habis semua 🙏');
          return mulaiPilihOutlet(c);
        }
        const label = Object.fromEntries(KATEGORI_UTAMA);
        const opsi = c.s.kategoriTampil.map((k) => label[k]);
        const lama = c.s.sapa && !c.s.keranjang.length ? pesananSebelumnya(c, c.s.outlet) : null;
        if (lama) opsi.push(`Seperti terakhir: ${lama.map((k) => `${k.qty}x ${namaItem(k)}`).join(', ')}`);
        let pembuka = c.s.keranjang.length ? 'Mau tambah apa?' : 'Mau pesan apa?';
        if (c.s.sapa) pembuka = c.p.nama ? `Halo Kak ${c.p.nama}! 👋 Mau pesan apa hari ini?` : 'Halo Kak! 👋 Selamat datang di Roscik. Mau pesan apa?';
        const tempat = c.s.outlet && toko.outletAktif().length > 1 ? `\n\n_Ambil di ${outletDipilih(c).nama}. Kalau mau ganti, ketik *outlet*._` : '';
        return balas(c, `${pembuka}\n${daftarNomor(opsi)}${tempat}`);
      },
      jawab(c, teks) {
        const teksRapi = parse.rapikan(teks);
        if (/^(ganti )?outlet$/.test(teksRapi)) return mulaiPilihOutlet(c);
        const n = parse.angka(teks);
        if (c.s.sapa && !c.s.keranjang.length && n === c.s.kategoriTampil.length + 1) {
          const lama = pesananSebelumnya(c, c.s.outlet);
          if (lama) {
            delete c.s.sapa;
            c.s.keranjang = lama;
            c.s.sudahTawar = true;
            return lanjut(c);
          }
        }
        const kategori = n !== null
          ? c.s.kategoriTampil[n - 1]
          : c.s.kategoriTampil.find((k) => teksRapi === k || teksRapi === Object.fromEntries(KATEGORI_UTAMA)[k].toLowerCase());
        if (!kategori) return tidakPaham(c, teks);
        delete c.s.sapa;
        c.s.kategori = kategori;
        delete c.s.grup;
        return ke(c, grupTersedia(c).length > 1 ? 'GRUP' : 'ITEM');
      },
    },

    GRUP: {
      tampil(c) {
        c.s.grupTampil = grupTersedia(c);
        if (c.s.grupTampil.length === 0) return ke(c, 'KATEGORI');
        const baris = c.s.grupTampil.map((g) => `${g} (mulai ${rp(Math.min(...itemKategori(c).filter((m) => m.grup === g).map((m) => m.harga)))})`);
        return balas(c, `Pilih yang mana?\n${daftarNomor(baris)}\n0 untuk kembali.`);
      },
      jawab(c, teks) {
        const n = parse.angka(teks);
        if (n === 0) return ke(c, 'KATEGORI');
        const grup = n !== null ? c.s.grupTampil[n - 1] : c.s.grupTampil.find((g) => g.toLowerCase() === parse.rapikan(teks));
        if (!grup) return tidakPaham(c, teks);
        c.s.grup = grup;
        return ke(c, 'ITEM');
      },
    },

    ITEM: {
      tampil(c) {
        const judul = c.s.grup || Object.fromEntries(KATEGORI_UTAMA)[c.s.kategori];
        const items = itemKategori(c).filter((m) => !c.s.grup || m.grup === c.s.grup);
        if (items.length === 0) return ke(c, 'KATEGORI');
        const keterangan = config.menu.keteranganGrup[c.s.grup];
        return tampilDaftarItem(c, keterangan ? `*${judul}*\n_${keterangan}_` : `*${judul}*`, items, `${PETUNJUK_PILIH}\n0 untuk kembali.`, c.s.grup || c.s.kategori);
      },
      jawab(c, teks) {
        if (parse.angka(teks) === 0) return ke(c, c.s.grup ? 'GRUP' : 'KATEGORI');
        const hasil = ambilDariDaftar(c, teks);
        if (!hasil) return tidakPaham(c, teks);
        return hasil.length ? sesudahPilihMenu(c) : ke(c, 'ITEM');
      },
    },

    PILIHAN: {
      tampil(c) {
        const { id, qty, terpilih } = c.s.antrePilihan[0];
        const m = petaMenu.get(id);
        const habis = habisDi(c.s.outlet);
        if (habis.has(id)) {
          balas(c, `Maaf, ${m.nama} barusan habis.`);
          c.s.antrePilihan.shift();
          return sesudahPilihMenu(c);
        }
        const dimensi = m.pilihan[terpilih.length];
        c.s.opsiTampil = dimensi.opsi.filter((o) => !o.menu || !habis.has(o.menu)).map((o) => o.nama);
        const catatan = qty > 1 ? '\n_Satu pilihan untuk semuanya. Kalau mau campur, pesan terpisah ya._' : '';
        return balas(c, `${dimensi.nama} untuk *${qty}x ${m.nama}*?\n${daftarNomor(c.s.opsiTampil)}${catatan}`,
          terpilih.length === 0 ? gambar(m.gambar) : null);
      },
      jawab(c, teks) {
        const antre = c.s.antrePilihan[0];
        const n = parse.angka(teks);
        const pilihan = n !== null ? c.s.opsiTampil[n - 1] : c.s.opsiTampil.find((o) => o.toLowerCase() === parse.rapikan(teks));
        const urutan = antre.terpilih.length;
        if (!pilihan || toko.bermasalah(habisDi(c.s.outlet), antre.id, [...antre.terpilih, pilihan]) || !petaMenu.get(antre.id).pilihan[urutan]) {
          balas(c, 'Pilih pakai angka ya 🙏');
          return LANGKAH.PILIHAN.tampil(c);
        }
        antre.terpilih.push(pilihan);
        if (antre.terpilih.length < petaMenu.get(antre.id).pilihan.length) return LANGKAH.PILIHAN.tampil(c);
        tambahKeranjang(c, antre.id, antre.qty, antre.terpilih);
        balas(c, `Masuk ✅ ${antre.qty}x ${namaItem({ id: antre.id, pilihan: antre.terpilih })}`);
        c.s.antrePilihan.shift();
        return sesudahPilihMenu(c);
      },
    },

    TAMBAHAN: {
      tampil(c) {
        const items = tersedia(c.s.outlet, ['saus', 'snack']);
        const jenis = [['saus', 'saus/sambal'], ['snack', 'snack']].filter(([k]) => items.some((m) => m.kategori === k)).map(([, label]) => label);
        tampilDaftarItem(c, `*Tambahan: ${jenis.join(' & ')}*`, items, `${PETUNJUK_PILIH}\n0 kalau tidak. Kalau mau paket atau ayam lagi, ketik *tambah*.\n\nMau tambah ${jenis.join(' atau ')}?`, 'saus');
      },
      jawab(c, teks) {
        if (TAMBAH_MENU.test(parse.rapikan(teks))) return ke(c, 'KATEGORI');
        if (LEWATI.test(parse.rapikan(teks))) return keMinum(c);
        const hasil = ambilDariDaftar(c, teks);
        if (!hasil) return tidakPaham(c, teks);
        return hasil.length ? keMinum(c) : keTambahan(c);
      },
    },

    MINUM: {
      tampil: (c) => tampilDaftarItem(c, '*Minuman*', tersedia(c.s.outlet, ['minum']), `${PETUNJUK_PILIH}\n0 kalau tidak.\n\nMinumnya mau apa, Kak?`, 'minum'),
      jawab(c, teks) {
        if (TAMBAH_MENU.test(parse.rapikan(teks))) return ke(c, 'KATEGORI');
        if (LEWATI.test(parse.rapikan(teks))) return sesudahMinum(c);
        const hasil = ambilDariDaftar(c, teks);
        if (!hasil) return tidakPaham(c, teks);
        return hasil.length ? sesudahMinum(c) : ke(c, 'MINUM');
      },
    },

    KONFIRMASI_USULAN: {
      tampil(c) {
        const daftar = c.s.usulan.map((u) => `- ${u.qty}x ${petaMenu.get(u.id).nama}`).join('\n');
        balas(c, `Maksud Kakak ini?\n${daftar}\n\n1. Ya\n2. Bukan`);
      },
      jawab(c, teks) {
        const { usulan, asal } = c.s;
        if (parse.ya(teks)) {
          const habis = habisDi(c.s.outlet);
          masukkan(c, usulan.filter((u) => !habis.has(u.id)));
          delete c.s.usulan;
          if (asal === 'TAMBAHAN') return keMinum(c);
          if (asal === 'MINUM') return sesudahMinum(c);
          return sesudahPilihMenu(c);
        }
        if (parse.angka(teks) === 2 || /^(bukan|tidak|nggak|gak|salah)/.test(parse.rapikan(teks))) {
          delete c.s.usulan;
          return ke(c, asal);
        }
        balas(c, 'Balas 1 atau 2 ya 🙏');
        return LANGKAH.KONFIRMASI_USULAN.tampil(c);
      },
    },

    TANGGAL: {
      tampil(c) {
        const n = minHari(c);
        c.s.opsiTanggal = [0, 1, 2, 3, 4].map((i) => toko.tanggalDepan(n + i));
        const penyebab = c.s.keranjang.map((k) => petaMenu.get(k.id)).filter((m) => m.minHari === n).map((m) => m.nama);
        balas(c, `*${penyebab.join(', ')}* dipesan paling lambat ${n} hari sebelumnya, jadi semua pesanan ini diambil di tanggal yang sama.\nMau diambil kapan?\n${daftarNomor(c.s.opsiTanggal.map((t) => toko.labelAmbil(t)))}`);
      },
      jawab(c, teks) {
        const n = parse.angka(teks);
        const tanggal = n !== null ? c.s.opsiTanggal[n - 1] : null;
        if (!tanggal || tanggal < toko.tanggalDepan(minHari(c))) {
          balas(c, 'Pilih tanggalnya pakai angka ya 🙏');
          return LANGKAH.TANGGAL.tampil(c);
        }
        c.s.tanggal = tanggal;
        delete c.s.jam;
        return lanjut(c);
      },
    },

    JAM: {
      tampil(c) {
        const batas = `paling lambat ${dariMenit(config.jam.tutup)}`;
        if (c.s.tanggal) {
          return balas(c, `Diambil jam berapa pada ${toko.labelAmbil(c.s.tanggal)}?\nKetik jamnya, contoh *17.30* (buka ${dariMenit(config.jam.buka)}, ${batas}).`);
        }
        const cepat = toko.jamAmbil('SECEPATNYA');
        return balas(c, `Diambil jam berapa?\n1. Secepatnya (sekitar ${cepat})\nAtau ketik jamnya, contoh *17.30* (${batas}).`);
      },
      jawab(c, teks) {
        if (!c.s.tanggal && (parse.angka(teks) === 1 || /^(secepatnya|sekarang|asap)$/.test(parse.rapikan(teks)))) {
          c.s.jam = 'SECEPATNYA';
          return lanjut(c);
        }
        const menit = parse.jam(teks);
        if (menit === null || !toko.jamAmbil(menit, c.s.tanggal)) {
          const awal = c.s.tanggal ? config.jam.buka : toko.jamTercepat();
          balas(c, `Jamnya belum bisa. Paling cepat ${dariMenit(awal)}, paling lambat ${dariMenit(config.jam.tutup)}.`);
          return LANGKAH.JAM.tampil(c);
        }
        c.s.jam = menit;
        return lanjut(c);
      },
    },

    RINGKASAN: {
      tampil(c) {
        if (rapikanJadwal(c) && !c.s.tanggal) return ke(c, 'TANGGAL');
        if (c.s.jam === undefined && !c.s.tanggal) c.s.jam = 'SECEPATNYA';
        const jamAmbil = toko.jamAmbil(c.s.jam, c.s.tanggal);
        if (!jamAmbil) {
          delete c.s.jam;
          return ke(c, 'JAM');
        }
        return balas(c, [
          teksRingkasan(c, jamAmbil),
          '',
          '_Kalau mau ubah, ketik *tambah*, *saus*, *minum*, *hapus*, *jam*, *outlet*, atau *batal*._',
          '',
          // Pre-order untuk hari lain wajib dibayar di muka
          c.s.tanggal ? 'Balas *1* untuk bayar pakai QR.' : '1. QR (transfer sekarang)\n2. Cash di kasir\n\nBayarnya mau gimana, Kak?',
        ].join('\n'));
      },
      jawab(c, teks) {
        const t = parse.rapikan(teks);
        if (/^(1|qr|qris|transfer|tf)$/.test(t)) return konfirmasiPesanan(c, 'QR');
        if (/^(2|cash|tunai|kes|cash di kasir|bayar di kasir|di kasir)$/.test(t)) {
          if (!c.s.tanggal) return konfirmasiPesanan(c, 'TUNAI');
          balas(c, 'Pre-order untuk hari lain bayarnya pakai QR ya, Kak 🙏');
          return LANGKAH.RINGKASAN.tampil(c);
        }
        if (TAMBAH_MENU.test(t)) return ke(c, 'KATEGORI');
        if (/^((tambah|ganti) )?(saus|sambal|snack)$/.test(t) && tersedia(c.s.outlet, ['saus', 'snack']).length) return ke(c, 'TAMBAHAN');
        if (/^((tambah|ganti) )?(minum|minuman)$/.test(t) && tersedia(c.s.outlet, ['minum']).length) return ke(c, 'MINUM');
        if (/^hapus( item| menu)?$/.test(t)) return ke(c, 'HAPUS');
        if (/^(ganti )?jam$/.test(t)) return ke(c, minHari(c) ? 'TANGGAL' : 'JAM');
        if (/^(ganti )?outlet$/.test(t)) return mulaiPilihOutlet(c);
        // Customer boleh langsung mengetik jamnya, misal "17.30"
        const menit = parse.jam(teks);
        if (menit !== null && toko.jamAmbil(menit, c.s.tanggal)) {
          c.s.jam = menit;
          return LANGKAH.RINGKASAN.tampil(c);
        }
        balas(c, c.s.tanggal ? 'Balas *1* untuk bayar ya 🙏' : 'Mau bayar pakai apa, Kak? Balas *1* QR atau *2* cash 🙏');
        return undefined;
      },
    },

    HAPUS: {
      tampil(c) {
        const daftar = c.s.keranjang.map((k) => `${k.qty}x ${namaItem(k)}`);
        balas(c, `Hapus yang mana?\n${daftarNomor(daftar)}\n0 untuk kembali.`);
      },
      jawab(c, teks) {
        const n = parse.angka(teks);
        if (n === 0) return ke(c, 'RINGKASAN');
        if (n === null || !c.s.keranjang[n - 1]) {
          balas(c, 'Nomornya tidak ada di daftar.');
          return LANGKAH.HAPUS.tampil(c);
        }
        c.s.keranjang.splice(n - 1, 1);
        if (punyaMenuUtama(c)) return ke(c, 'RINGKASAN');
        balas(c, 'Pilih minimal satu paket atau ala carte ya.');
        return ke(c, 'KATEGORI');
      },
    },

    KOMPLAIN: {
      tampil: (c) => balas(c, 'Ceritakan komplainnya ya Kak, boleh juga kirim foto. Ini langsung masuk ke kantor pusat.\nKalau tidak jadi, bilang batal aja.'),
      jawab: (c, teks) => simpanKomplain(c, teks),
    },

    BANTUAN: {
      tampil: (c) => balas(c, `Tulis pesannya untuk manager ${petaOutlet.get(c.s.outletBantuan).nama}.\nKalau tidak jadi, bilang batal aja.`),
      jawab(c, teks) {
        const p = toko.pesananAktifPelanggan(c.jid).find((x) => x.outlet === c.s.outletBantuan);
        teruskanKeKasir(c, c.s.outletBantuan, p, teks);
        balas(c, 'Sudah aku teruskan ke manager ya 🙏');
        return kembaliDariSisipan(c);
      },
    },

    RATING: {
      tampil: (c) => balas(c, 'Gimana pesanannya, Kak? *Recommended* atau *tidak*? Sekalian ceritain kalau mau 😊'),
      jawab(c, teks) {
        const r = parse.rekomendasi(teks);
        const p = toko.pesanan(c.s.pesananRating);
        if (!r || !p) {
          // Bukan jawaban rating: jangan menahan customer, proses sebagai chat biasa
          c.s = { langkah: 'AWAL', keranjang: [] };
          return diAwal(c, teks);
        }
        simpanRating(c, p, r.suka, r.ulasan);
        if (!r.suka && !r.ulasan) return ke(c, 'ULASAN');
        balas(c, !r.suka ? 'Maaf ya Kak 🙏 Masukannya sudah aku teruskan ke pusat.' : 'Terima kasih banyak, Kak! Ditunggu pesanan berikutnya 😊');
        c.s = { langkah: 'AWAL', keranjang: [] };
        return undefined;
      },
    },

    ULASAN: {
      tampil: (c) => balas(c, 'Maaf ya Kak 🙏 Boleh cerita apa yang kurang?'),
      jawab(c, teks) {
        const p = toko.pesanan(c.s.pesananRating);
        const t = parse.rapikan(teks);
        c.s = { langkah: 'AWAL', keranjang: [] };
        if (!p || parse.sapaanAtauMulai(teks)) return diAwal(c, teks);
        if (/^(0|lewati|skip|(ga|gak|nggak|ngga|enggak|tidak)( (usah|ada))?( (kak|deh))?)$/.test(t)) return balas(c, 'Baik, terima kasih ya 🙏');
        simpanUlasan(p, teks);
        return balas(c, 'Terima kasih masukannya, sudah diteruskan ke pusat 🙏');
      },
    },
  };

  // ---------- komplain dan bantuan ----------
  const nomorHp = (jid) => jid.split('@')[0];

  function teruskanKeKasir(c, outlet, p, teks) {
    toko.kirimKasir(outlet, [
      `💬 Dari ${c.p.nama || 'customer'} (${nomorHp(c.jid)})${p ? ` | pesanan ${kode(p.nomor)}` : ''}:`,
      `"${String(teks).slice(0, 500)}"`,
      p ? `Balas: balas ${p.nomor} <pesan>` : 'Hubungi langsung nomornya.',
    ].join('\n'));
  }

  function simpanKomplain(c, teks, gambar = null) {
    const p = db.prepare('SELECT * FROM pesanan WHERE jid = ? ORDER BY id DESC LIMIT 1').get(c.jid);
    const isi = String(teks || '').slice(0, 500) || '(foto)';
    const outlet = p?.outlet || c.s.outlet || c.p.outlet_terakhir || null;
    const { lastInsertRowid } = db.prepare('INSERT INTO komplain (jid, nama, outlet, pesanan_id, teks, dibuat_at, tanggal, gambar) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(c.jid, c.p.nama, outlet, p?.id || null, isi, toko.iso(), toko.hariIni(), gambar);
    toko.kirimPusat([
      `🚨 KOMPLAIN ${lastInsertRowid} | ${outlet ? petaOutlet.get(outlet)?.nama || outlet : 'outlet tidak diketahui'}${p ? ` | pesanan ${kode(p.nomor)} (${p.tanggal})` : ''}`,
      `${c.p.nama || 'Customer'} (${nomorHp(c.jid)}):`,
      `"${isi}"`,
    ].join('\n'), { gambar, simpan: false, petunjukWa: `Balas: balas ${lastInsertRowid} <pesan>  |  selesai ${lastInsertRowid}` });
    balas(c, 'Komplainnya sudah diterima kantor pusat. Maaf atas ketidaknyamanannya, Kak 🙏');
    return c.s.langkah === 'AGEN' ? undefined : kembaliDariSisipan(c);
  }

  // Setelah komplain/bantuan, kembali ke langkah sebelumnya supaya draf pesanan tidak hilang
  function kembaliDariSisipan(c) {
    const sebelumnya = c.s.sebelumSisipan;
    delete c.s.sebelumSisipan;
    if (sebelumnya && sebelumnya !== 'AWAL') return ke(c, sebelumnya);
    c.s.langkah = 'AWAL';
    return undefined;
  }

  function sisipan(c, langkah) {
    if (!['KOMPLAIN', 'BANTUAN'].includes(c.s.langkah)) {
      c.s.sebelumSisipan = ['RATING', 'ULASAN'].includes(c.s.langkah) ? 'AWAL' : c.s.langkah;
    }
    ke(c, langkah);
  }

  // ---------- perintah yang berlaku di langkah mana pun ----------
  function perintahBatal(c) {
    if (['KOMPLAIN', 'BANTUAN'].includes(c.s.langkah)) {
      balas(c, 'Oke, tidak jadi.');
      return kembaliDariSisipan(c);
    }
    if (!['AWAL', 'RATING', 'ULASAN'].includes(c.s.langkah)) {
      toko.resetSesi(c.jid);
      c.buang = true;
      return balas(c, 'Oke, pesanan yang lagi dibuat aku batalkan. Chat aja kalau mau mulai lagi 🙏');
    }
    return batalkanPesanan(c);
  }

  function batalkanPesanan(c) {
    const aktif = toko.pesananAktifPelanggan(c.jid);
    if (aktif.length === 0) return balas(c, 'Tidak ada pesanan yang bisa dibatalkan.');
    const p = aktif.find((x) => x.status === 'MENUNGGU_BAYAR' && !x.bukti_at);
    if (p && toko.ubahStatus(p.id, ['MENUNGGU_BAYAR'], 'BATAL', { batal_alasan: 'dibatalkan customer' })) {
      toko.catat(c.jid, 'BATAL_OLEH_CUSTOMER', p.id);
      toko.kirimKasir(p.outlet, `❌ ${kode(p.nomor)} (${p.nama}) dibatalkan customer sebelum bayar.`);
      return balas(c, `Pesanan ${kode(p.nomor)} dibatalkan.${p.metode === 'TUNAI' ? '' : ' Kalau ternyata sudah terlanjur transfer, kabari aku ya.'}`);
    }
    // Sudah ada uang atau sudah disiapkan: keputusan ada di kasir, bot tidak membatalkan sendiri
    const q = aktif[aktif.length - 1];
    teruskanKeKasir(c, q.outlet, q, 'Customer minta BATAL');
    return balas(c, `Pesanan ${kode(q.nomor)} sudah ada pembayaran, jadi pembatalannya diputuskan manager. Permintaanmu sudah aku teruskan 🙏`);
  }

  function perintahStatus(c) {
    const aktif = toko.pesananAktifPelanggan(c.jid);
    if (aktif.length === 0) return balas(c, 'Tidak ada pesanan yang sedang berjalan. Ketik *pesan* untuk mulai.');
    return balas(c, aktif.map((p) => {
      const o = petaOutlet.get(p.outlet);
      let status = LABEL_STATUS[p.status];
      if (p.status === 'MENUNGGU_BAYAR' && p.metode === 'TUNAI') status = 'menunggu pembayaran cash di kasir';
      else if (p.status === 'MENUNGGU_BAYAR' && p.bukti_at) status = 'bukti bayar sedang dicek manager';
      return `Pesanan ${kode(p.nomor)} di ${o?.nama || p.outlet}: *${status}*, ambil ${toko.labelAmbil(p.tanggal_ambil)} jam ${p.jam_ambil}, total ${rp(p.total)}`;
    }).join('\n'));
  }

  function perintahBantuan(c) {
    const aktif = toko.pesananAktifPelanggan(c.jid);
    const outlet = aktif[aktif.length - 1]?.outlet || c.s.outlet || c.p.outlet_terakhir;
    if (!outlet || !petaOutlet.has(outlet)) return balas(c, 'Pilih outlet dulu ya, atau ketik *komplain* untuk menghubungi kantor pusat.');
    c.s.outletBantuan = outlet;
    return sisipan(c, 'BANTUAN');
  }

  const KEMBALI = {
    GRUP: 'KATEGORI', ITEM: 'KATEGORI', PILIHAN: 'KATEGORI', TAMBAHAN: 'KATEGORI', MINUM: 'TAMBAHAN', OUTLET: 'MINUM',
    NAMA: 'MINUM', TANGGAL: 'MINUM', JAM: 'RINGKASAN', RINGKASAN: 'MINUM', HAPUS: 'RINGKASAN',
  };

  function perintahKembali(c) {
    if (c.s.langkah === 'KONFIRMASI_USULAN') return ke(c, c.s.asal);
    let tujuan = KEMBALI[c.s.langkah];
    // Lewati langkah yang daftarnya sedang kosong
    while (['TAMBAHAN', 'MINUM'].includes(tujuan) && !tersedia(c.s.outlet, KATEGORI_PER_LANGKAH[tujuan]).length) tujuan = KEMBALI[tujuan];
    if (!tujuan) return LANGKAH[c.s.langkah] ? LANGKAH[c.s.langkah].tampil(c) : mulai(c);
    if (c.s.langkah === 'PILIHAN') delete c.s.antrePilihan;
    if (c.s.langkah === 'JAM' && c.s.tanggal) tujuan = 'TANGGAL';
    if (c.s.langkah === 'ITEM' && c.s.grup) tujuan = 'GRUP';
    if (c.s.langkah === 'OUTLET' && !c.s.keranjang.length) tujuan = 'KATEGORI';
    // Kembali ke saus/minum berarti ditawarkan lagi
    if (['TAMBAHAN', 'MINUM'].includes(tujuan)) delete c.s.sudahTawar;
    return ke(c, tujuan);
  }

  // Chat saat tidak sedang menyusun pesanan
  function diAwal(c, teks) {
    const aktif = toko.pesananAktifPelanggan(c.jid);
    const unpaid = aktif.find((p) => p.status === 'MENUNGGU_BAYAR');
    if (unpaid?.metode === 'TUNAI') {
      return balas(c, `Pesanan ${kode(unpaid.nomor)} (${rp(unpaid.total)}) menunggu pembayaran cash. Sebutkan nomornya ke kasir ${petaOutlet.get(unpaid.outlet)?.nama || unpaid.outlet}, atau ketik *batal*.`);
    }
    if (unpaid) {
      return balas(c, unpaid.bukti_at
        ? `Bukti bayar pesanan ${kode(unpaid.nomor)} sedang dicek manager ya, tunggu sebentar 🙏`
        : `Pesanan ${kode(unpaid.nomor)} (${rp(unpaid.total)}) menunggu pembayaran. Kirim foto bukti bayarnya ke sini, atau ketik *batal*.`);
    }
    if (aktif.length && !parse.sapaanAtauMulai(teks)) {
      perintahStatus(c);
      return balas(c, 'Ketik *pesan* untuk order lagi, atau *bantuan* untuk menghubungi manager outlet.');
    }
    return mulai(c);
  }

  function terimaGambar(c, pesan) {
    if (c.s.langkah === 'KOMPLAIN') return simpanKomplain(c, pesan.teks, pesan.gambar);
    const aktif = toko.pesananAktifPelanggan(c.jid).find((p) => p.status === 'MENUNGGU_BAYAR');
    const kedaluwarsa = aktif ? null : db.prepare("SELECT * FROM pesanan WHERE jid = ? AND tanggal = ? AND status = 'KEDALUWARSA' ORDER BY id DESC LIMIT 1")
      .get(c.jid, toko.hariIni());
    const p = aktif || kedaluwarsa;
    if (!p && c.agen) {
      // Foto susulan untuk komplain yang barusan disampaikan lewat obrolan
      const baruSaja = new Date(toko.sekarang() - 30 * 60000).toISOString();
      if (pesan.gambar && db.prepare('SELECT 1 FROM komplain WHERE jid = ? AND dibuat_at >= ?').get(c.jid, baruSaja)) {
        return simpanKomplain(c, pesan.teks || 'foto susulan', pesan.gambar);
      }
      return balas(c, 'Kalau fotonya soal komplain, ceritain dulu kejadiannya ya Kak, lalu kirim lagi fotonya 🙏');
    }
    if (!p) return balas(c, 'Maaf, aku baru bisa baca pesan teks. Untuk komplain dengan foto, ketik *komplain* dulu ya.');
    if (p.metode === 'TUNAI') return balas(c, `Pesanan ${kode(p.nomor)} dibayar cash di kasir ya, tidak perlu kirim bukti. Kalau mau ganti ke transfer, bilang aja.`);
    if (!pesan.gambar) return balas(c, 'Fotonya gagal terunduh, boleh kirim ulang ya 🙏');

    db.prepare('UPDATE pesanan SET bukti_at = ?, jumlah_diingatkan = 0, diingatkan_at = NULL WHERE id = ?').run(toko.iso(), p.id);
    toko.catat(c.jid, 'KIRIM_BUKTI', p.id);
    // Foto susulan tidak diberi stiker lagi
    if (!p.bukti_at) toko.kirimStiker(c.jid, 'bukti');
    toko.kirimKasir(p.outlet, [
      `📎 Bukti bayar ${kode(p.nomor)} | ${p.nama} | tagihan ${rp(p.total)}`,
      kedaluwarsa ? '⚠️ Pesanan ini sudah KEDALUWARSA. Cek dulu masih bisa dikerjakan atau tidak.' : '',
      `Cek uangnya di mutasi, jangan hanya dari foto. Kalau masuk balas: lunas ${p.nomor}`,
    ].filter(Boolean).join('\n'), pesan.gambar);
    return balas(c, `Bukti bayar ${kode(p.nomor)} diteruskan ke manager. Tunggu konfirmasinya ya 🙏`);
  }

  const KLAIM_BAYAR = /^(sudah|udah|udh|sdh|dah)\s*(bayar|transfer|tf|dibayar)( (ya|kak|min))*$/;

  // Obrolan diserahkan ke agent, kecuali jawaban yang memang ditunggu kode (rating, klaim bayar, sisa langkah menu)
  function keAgen(c, t, teks) {
    if (['KOMPLAIN', 'BANTUAN'].includes(c.s.langkah)) return false;
    if (c.s.langkah === 'RATING' && parse.rekomendasi(teks)) return false;
    if (c.s.langkah === 'ULASAN' && !parse.sapaanAtauMulai(teks) && !/\b(pesan|order|paket)\b/.test(t)) return false;
    if (KLAIM_BAYAR.test(t) && toko.pesananAktifPelanggan(c.jid).some((p) => p.status === 'MENUNGGU_BAYAR')) return false;
    if (['RATING', 'ULASAN'].includes(c.s.langkah)) {
      // Penilaian yang belum dijawab tetap diingat, biar agent bisa mencatatnya ("enak kok, rekomen deh")
      c.s = { langkah: 'AWAL', keranjang: [], pesananRating: c.s.langkah === 'RATING' ? c.s.pesananRating : undefined };
      toko.simpanSesi(c.jid, c.s);
    }
    return true;
  }

  function proses(c, pesan) {
    const teks = (pesan.teks || '').trim();
    if (pesan.media === 'gambar') return terimaGambar(c, pesan);
    if (pesan.lokasi) {
      if (c.agen) return { agen: true };
      if (c.s.langkah !== 'OUTLET') return balas(c, 'Lokasi dipakai saat memilih outlet ya 🙏');
      const dekat = outletPicker.terdekat(toko.outletAktif(), pesan.lokasi);
      if (dekat.length === 0) return balas(c, 'Belum bisa mencari outlet dari lokasi. Ketik nama daerahnya saja ya.');
      c.s.opsi = dekat.map((d) => ({ label: `${d.outlet.nama} (${d.outlet.alamat}, ±${d.km.toFixed(1)} km)`, kode: [d.outlet.kode] }));
      return ke(c, 'OUTLET');
    }
    if (pesan.media === 'stiker') return undefined;
    if (!teks) return pesan.media ? balas(c, 'Maaf, aku baru bisa baca pesan teks 🙏') : undefined;

    const t = parse.rapikan(teks);
    if (c.agen && keAgen(c, t, teks)) return { agen: true };
    if (t === 'batal') return perintahBatal(c);
    if (t === 'status') return perintahStatus(c);
    if (/^(komplain|komplen|keluhan)$/.test(t)) return sisipan(c, 'KOMPLAIN');
    if (/^(bantuan|kasir|manager|help)$/.test(t)) return perintahBantuan(c);
    if (t === 'ulang') return mulai(c);

    if (KLAIM_BAYAR.test(t)) {
      const p = toko.pesananAktifPelanggan(c.jid).find((x) => x.status === 'MENUNGGU_BAYAR');
      if (p?.metode === 'TUNAI') {
        toko.kirimKasir(p.outlet, `💬 ${p.nama} bilang sudah bayar cash ${kode(p.nomor)} (${rp(p.total)}). Kalau uangnya sudah diterima, balas: lunas ${p.nomor}`);
        return balas(c, 'Sudah aku sampaikan ke manager ya 🙏');
      }
      if (p) {
        if (!p.bukti_at) {
          db.prepare('UPDATE pesanan SET bukti_at = ? WHERE id = ?').run(toko.iso(), p.id);
          toko.kirimStiker(c.jid, 'bukti');
          toko.kirimKasir(p.outlet, `💬 ${p.nama} bilang sudah bayar ${kode(p.nomor)} (${rp(p.total)}), TANPA foto. Cek mutasi, kalau masuk balas: lunas ${p.nomor}`);
        }
        return balas(c, 'Manager akan mengecek pembayarannya. Kalau ada, kirim juga foto buktinya ya 🙏');
      }
    }

    if (c.s.langkah === 'AWAL') return diAwal(c, teks);
    if (t === 'kembali') return perintahKembali(c);
    if (!['KOMPLAIN', 'BANTUAN', 'RATING', 'ULASAN', 'NAMA'].includes(c.s.langkah) && parse.sapaanAtauMulai(teks)) {
      return LANGKAH[c.s.langkah].tampil(c);
    }
    return LANGKAH[c.s.langkah].jawab(c, teks);
  }

  // Draf bisa merujuk menu atau outlet yang sudah dihapus dari data/*.json: buang, jangan sampai bot macet
  function drafMasihBerlaku(s) {
    if (!['AWAL', 'AGEN'].includes(s.langkah) && !LANGKAH[s.langkah]) return false;
    // Alur lama menanyakan nama sebelum ada pesanan apa pun; sekarang nama hanya ditanya kalau keranjang terisi
    if (s.langkah === 'NAMA' && !s.keranjang?.length) return false;
    const menu = [...(s.keranjang || []).map((k) => k.id), ...(s.daftar || []), ...(s.usulan || []).map((u) => u.id), ...(s.antrePilihan || []).map((a) => a.id)];
    const outlet = [s.outlet, s.outletBantuan, ...(s.opsi || []).flatMap((o) => o.kode)].filter(Boolean);
    if (!menu.every((id) => petaMenu.has(id)) || !outlet.every((k) => petaOutlet.has(k))) return false;
    // Pilihan di keranjang harus masih cocok dengan menu sekarang
    return (s.keranjang || []).every((k) => {
      const dimensi = petaMenu.get(k.id).pilihan;
      return (k.pilihan || []).length === dimensi.length && dimensi.every((d, i) => d.opsi.some((o) => o.nama === k.pilihan[i]));
    });
  }

  // Mengembalikan { agen } kalau diserahkan ke agent, { tafsir } kalau butuh penafsir; selain itu undefined.
  function tangani(pesan, { bolehAI = false, agen = false } = {}) {
    const c = { jid: pesan.jid, p: toko.pelanggan(pesan.jid), s: toko.sesi(pesan.jid), bolehAI, agen, tafsiran: pesan.tafsiran };
    if (!drafMasihBerlaku(c.s)) c.s = { langkah: 'AWAL', keranjang: [] };
    // Agent tidak tersedia (atau mati di tengah jalan): lanjutkan dengan menu, keranjang tetap dibawa
    if (!agen && c.s.langkah === 'AGEN' && pesan.media !== 'gambar') {
      c.s = { langkah: 'KATEGORI', keranjang: c.s.ganti ? [] : c.s.keranjang || [], outlet: c.s.outlet, jam: c.s.jam, tanggal: c.s.tanggal, sapa: !c.s.keranjang?.length };
      if (!dalamJamTerima() || semuaOutletTutup()) mulai(c);
      else ke(c, 'KATEGORI');
      if (!c.buang) toko.simpanSesi(c.jid, c.s);
      return undefined;
    }
    const hasil = proses(c, pesan);
    if (hasil?.tafsir || hasil?.agen) return hasil;
    if (!c.buang) toko.simpanSesi(c.jid, c.s);
    return undefined;
  }

  // Dipanggil setelah pesanan diambil. Tidak menyela customer yang sedang menyusun pesanan baru.
  function mintaRating(p) {
    if (p.kanal === 'KASIR') return;
    const s = toko.sesi(p.jid);
    // Sekadar habis ngobrol dengan agent (keranjang kosong) bukan sedang menyusun pesanan
    if (s.langkah !== 'AWAL' && !(s.langkah === 'AGEN' && !s.keranjang?.length)) return;
    const c = { jid: p.jid, p: toko.pelanggan(p.jid), s: { langkah: 'AWAL', keranjang: [], pesananRating: p.id } };
    toko.kirimStiker(p.jid, 'selesai');
    ke(c, 'RATING');
    toko.simpanSesi(p.jid, c.s);
  }

  // Bagian yang dipakai bersama agent, supaya aturan dan pesannya sama persis
  const api = {
    catatPesanan, teksRingkasan, buangYangHabis, rapikanJadwal, minHari, punyaMenuUtama, pesananSebelumnya,
    batalkanPesanan, simpanKomplain, teruskanKeKasir, gambar, kirimCaraBayar,
    bisaDiubah, bukaUntukDiubah, lepasPesananLama, gantiCaraBayar, simpanRating,
  };

  return { tangani, mintaRating, api };
}

module.exports = { buatAlurCustomer };
