// Agent percakapan customer. AI memahami obrolan dan memilih tool; KODE yang memegang data:
// keranjang, harga, stok, outlet, ringkasan, pembuatan pesanan, dan pembayaran. Pesan keluar yang menyangkut uang
// disusun kode, bukan AI.
const parse = require('../parse');
const outletPicker = require('../pilih_outlet');
const { rp, kode, LABEL_STATUS } = require('../toko');
const { dariMenit, keMenit, menitHari, labelTanggal } = require('../waktu');
const { INSTRUKSI } = require('./prompt');
const { satuPertanyaan } = require('../dialog');

const MAKS_PUTARAN = 6;
const MAKS_RIWAYAT = 24;
const MAKS_OUTLET_DI_STATE = 15;
// "18rb", "18k", "Rp18.000", "18.000", "Rp500"
const ANGKA_HARGA = /(?:Rp\s?)?(\d+(?:[.,]\d+)?)\s?(?:rb|ribu|k)\b|(?:Rp\s?)?(?<![\d.])(\d{1,3}(?:\.\d{3})+)(?!\d)|Rp\s?(\d+)/gi;

const fungsi = (name, description, properties = {}, required = []) => ({
  type: 'function',
  function: { name, description, parameters: { type: 'object', properties, required } },
});
const teks = (description) => ({ type: 'string', description });

const LABEL_KATEGORI = { paket: 'Paket', alacarte: 'Ala Carte', saus: 'Saus & Sambal', snack: 'Snack', minum: 'Minuman' };

// Bagian menu yang bisa ditampilkan: kategori, dan kelompok di dalamnya
const bagianMenu = (config) => [...new Set(config.menu.item.flatMap((m) => (m.grup ? [m.kategori, m.grup] : [m.kategori])))];

const LINK = /https?:\/\/\S+/g;
const tanpaTandaBaca = (link) => link.replace(/[.,;:!?)*_]+$/, '');

// Teks buatan AI dirapikan: daftar jadi bernomor, nominal jadi Rp, kode internal tidak ikut terkirim
function rapikanJawaban(teks, config) {
  let nomor = 0;
  let hasil = String(teks || '').trim()
    .replace(/\*\*/g, '*')
    .replace(/\s*[—–]\s*/g, ', ')
    .split('\n')
    .map((baris) => {
      const butir = /^\s*(?:[-•▪‣]|\*(?=\s))\s+(.*)$/.exec(baris);
      if (!butir) {
        if (!/^\s*\d+\./.test(baris)) nomor = 0;
        return baris;
      }
      nomor += 1;
      return `${nomor}. ${butir[1]}`;
    })
    .join('\n');
  // Link dilewati: koordinat di dalamnya bukan nominal
  const rapikanNominal = (bagian) => bagian
    .replace(/(?<![\d.,])(?:Rp\s?)?(\d+(?:[.,]\d+)?)\s?(?:rb|ribu|k)\b/gi, (_, n) => rp(Number(n.replace(',', '.')) * 1000))
    .replace(/(?<![\d.,]|Rp|Rp )(\d{1,3}(?:\.\d{3})+)(?![\d.]|\s?(?:ml|l|gr|gram|g|kg|km|m)\b)/gi, 'Rp$1');
  hasil = hasil.split(/(https?:\/\/\S+)/).map((bagian, i) => (i % 2 ? bagian : rapikanNominal(bagian))).join('');
  for (const o of config.outlet) hasil = hasil.split(`${o.kode} ${o.nama}`).join(o.nama);
  const kodeDalamKurung = [...config.outlet.map((o) => o.kode), ...config.menu.item.map((m) => m.id)].join('|');
  return hasil.replace(new RegExp(`\\s*[\\[(](?:kode[_ ]?\\w*[=: ]*)?(?:${kodeDalamKurung})[\\])]`, 'g'), '');
}

function daftarTool(config) {
  return [
    fungsi('ubah_pesanan', 'Tambah, ubah jumlah, ganti pilihan, atau hapus item di keranjang. Bisa beberapa sekaligus.', {
      operasi: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            aksi: { type: 'string', enum: ['tambah', 'ubah_jumlah', 'ganti_pilihan', 'hapus', 'kosongkan'] },
            menu_id: teks('kode menu dari STATE, untuk aksi tambah'),
            baris: { type: 'integer', description: 'nomor baris keranjang, untuk ubah_jumlah, ganti_pilihan, hapus' },
            jumlah: { type: 'integer', description: 'tambah: banyaknya; ubah_jumlah: jumlah akhir' },
            pilihan: { type: 'array', items: { type: 'string' }, description: 'nama pilihan, misal ["Western","Teh Pucuk"]' },
          },
          required: ['aksi'],
        },
      },
    }, ['operasi']),
    fungsi('cari_outlet', 'Cari outlet dari nama daerah, jalan, atau nama outlet.', { kata: teks('kata pencarian') }, ['kata']),
    fungsi('pilih_outlet', 'Tetapkan outlet tempat ambil.', { kode_outlet: teks('kode outlet') }, ['kode_outlet']),
    fungsi('simpan_nama', 'Simpan nama panggilan customer yang baru saja ia sebut.', { nama: teks('nama') }, ['nama']),
    fungsi('atur_waktu', 'Atur jam ambil, dan tanggal untuk menu yang harus dipesan sebelumnya.', {
      jam: teks('"HH:MM" atau "secepatnya"'),
      tanggal: teks('YYYY-MM-DD, hanya untuk pre-order hari lain'),
    }),
    fungsi('tampilkan_ringkasan', 'Kirim ringkasan pesanan dan pertanyaan cara bayar ke customer.'),
    fungsi('buat_pesanan', 'Buat pesanan sesudah customer melihat ringkasan dan memilih cara bayar.',
      { cara_bayar: { type: 'string', enum: ['QR', 'CASH'] } }, ['cara_bayar']),
    fungsi('tampilkan_menu', 'Kirim daftar pilihan bernomor beserta harga dan gambarnya. Pakai setiap kali menawarkan menu. Isi bagian, ATAU menu_id untuk menu tertentu (satu menu = fotonya).', {
      bagian: { type: 'string', enum: bagianMenu(config) },
      menu_id: { type: 'array', items: { type: 'string' } },
      pembuka: teks('kalimat pendek di atas daftar, misal "Paket Trio 3 masuk ya Kak. Mau tambah saus?"'),
      penutup: teks('kalimat pendek di bawah daftar'),
    }),
    fungsi('status_pesanan', 'Lihat pesanan customer yang sedang berjalan.'),
    fungsi('ubah_pesanan_dibuat', 'Buka pesanan yang sudah bernomor tapi BELUM dibayar supaya isi, outlet, atau jamnya bisa diubah. Pesanan lama tetap berlaku sampai penggantinya dikonfirmasi.'),
    fungsi('batalkan_perubahan', 'Batal mengubah pesanan: draf perubahan dibuang, pesanan lama tetap seperti semula.'),
    fungsi('ganti_cara_bayar', 'Ganti cara bayar pesanan bernomor yang belum dibayar, tanpa mengubah isinya.',
      { cara_bayar: { type: 'string', enum: ['QR', 'CASH'] } }, ['cara_bayar']),
    fungsi('beri_rating', 'Catat nilai 1 sampai 5 untuk pesanan yang baru diambil, kalau customer menyebut angkanya.',
      { nilai: { type: 'integer' } }, ['nilai']),
    fungsi('kirim_cara_bayar', 'Kirim ulang QR atau cara bayar untuk pesanan yang belum dibayar.'),
    fungsi('batalkan_pesanan', 'Batalkan pesanan yang SUDAH dibuat, atas permintaan customer.'),
    fungsi('komplain', 'Teruskan komplain ke kantor pusat.', { isi: teks('isi komplain dengan kata-kata customer') }, ['isi']),
    fungsi('hubungi_kasir', 'Teruskan pertanyaan atau permintaan ke manager outlet.', { pesan: teks('pesannya') }, ['pesan']),
  ];
}

// Kalimat yang tidak boleh keluar kalau tindakannya tidak benar-benar terjadi. Kalimat tanya ("mau aku tambah?") dikecualikan.
const KLAIM = [
  { klaim: 'pesanan sudah dicatat atau diubah', tool: ['ubah_pesanan', 'tampilkan_ringkasan', 'buat_pesanan', 'status_pesanan', 'ubah_pesanan_dibuat', 'batalkan_perubahan', 'ganti_cara_bayar', 'beri_rating'], re: /\b(sudah|udah|udh)\b[^\n]{0,25}\b(masuk|(di|ku)?catat|(di|ku)?tambah\w*|(di|ku)?ganti|(di|ku)?hapus)\b|\b(kucatat|kutambah\w*|kumasuk\w*|aku (catat|tambah\w*|masuk\w*|ganti|hapus))\b/i },
  { klaim: 'pesanan sudah dibuat atau diteruskan', tool: ['buat_pesanan', 'status_pesanan', 'ganti_cara_bayar', 'batalkan_perubahan'], re: /pesanan\w*[^\n]{0,30}\b(sudah|udah)\b[^\n]{0,15}\b(dibuat|diteruskan|diproses|dikirim)|#\d{3}/i },
  { klaim: 'pembayaran sudah diterima', tool: ['status_pesanan'], re: /pembayaran[^\n]{0,25}\b(diterima|berhasil|lunas|masuk)\b|\bsudah lunas\b/i },
  { klaim: 'sudah diteruskan ke manager atau pusat', tool: ['komplain', 'hubungi_kasir', 'batalkan_pesanan', 'buat_pesanan', 'beri_rating'], re: /\b(sudah|udah)\b[^\n]{0,20}\b(kuteruskan|diteruskan|kusampaikan|disampaikan|aku (teruskan|sampaikan))\b/i },
];

// Cara bayar harus benar-benar disebut customer, bukan dipilihkan AI
const SEBUT_BAYAR = {
  TUNAI: /\b(cash|cas|tunai|kes|kasir|(bayar )?di ?(tempat|sana|outlet|toko))\b/i,
  QR: /\b(qr|qris|kris|transfer|trf|tf)\b|scan/i,
};
const ANGKA_KATA = ['satu', 'dua', 'tiga', 'empat', 'lima'];

function buatAgen({ toko, customer, llm }) {
  const { db, config, petaMenu, petaOutlet } = toko;
  const tools = daftarTool(config);
  const api = customer.api;

  const bersihkanKeranjang = (s) => (s.keranjang || []).filter((k) => petaMenu.has(k.id));
  const kunciRingkasan = (s) => JSON.stringify([s.keranjang, s.outlet, s.jam ?? null, s.tanggal ?? null, s.ganti ?? null]);
  const namaBaris = (k) => (k.pilihan?.length ? `${petaMenu.get(k.id).nama} (${k.pilihan.join(', ')})` : petaMenu.get(k.id).nama);

  // ---------- STATE yang dibaca AI ----------
  function teksKeranjang(c) {
    if (!c.s.keranjang.length) return 'kosong';
    const r = toko.rincian(c.s.keranjang);
    return `${r.baris.map((b, i) => `${i + 1}) ${b.qty}x ${b.nama} = ${rp(b.harga * b.qty)}`).join('; ')}. Total ${rp(r.total)}`;
  }

  function teksMenu(c) {
    const habis = c.s.outlet ? toko.idHabis(c.s.outlet) : new Set();
    return config.menu.item.map((m) => [
      m.id, m.nama, rp(m.harga), m.grup || m.kategori,
      m.pilihan.map((d) => `${d.nama}: ${d.opsi.filter((o) => !o.menu || !habis.has(o.menu)).map((o) => o.nama).join('/')}`).join('; '),
      m.minHari ? `pesan ${m.minHari} hari sebelumnya` : '',
      habis.has(m.id) ? 'HABIS' : '',
    ].filter((x) => x !== '').join(' | ')).join('\n');
  }

  const keteranganUbah = (p) => {
    if (p.status !== 'MENUNGGU_BAYAR') return ' (isinya tidak bisa diubah lagi)';
    return p.bukti_at ? ' (bukti bayar sedang dicek manager)' : ' (masih bisa diubah)';
  };

  function teksState(c) {
    const buka = config.outlet.filter((o) => toko.outletTerima(o.kode));
    const o = c.s.outlet && petaOutlet.get(c.s.outlet);
    const aktif = toko.pesananAktifPelanggan(c.jid);
    const lama = api.pesananSebelumnya(c, c.s.outlet);
    const sekarang = menitHari(toko.sekarang());
    const terima = sekarang >= config.jam.buka && sekarang <= config.jam.lastOrder && buka.length > 0;
    const ringkasanBerlaku = c.s.ringkasan?.kunci === kunciRingkasan(c.s);
    return [
      '=== STATE (fakta dari sistem) ===',
      `Sekarang ${labelTanggal(toko.hariIni())} ${toko.hariIni()} jam ${dariMenit(sekarang)} WIB. Pre-order diterima ${dariMenit(config.jam.buka)} sampai ${dariMenit(config.jam.lastOrder)}.`,
      terima ? '' : 'SEKARANG TIDAK MENERIMA PESANAN. Boleh menjawab pertanyaan, jangan mencatat pesanan.',
      `Nama customer: ${c.p.nama || '(belum tahu)'}`,
      `Outlet ambil: ${o ? `${o.nama}, ${o.alamat}, ${o.area} (kode_outlet=${o.kode})${o.maps ? `, maps ${o.maps}` : ''}` : '(belum dipilih)'}`,
      `Outlet yang menerima pesanan sekarang (${buka.length}): ${buka.slice(0, MAKS_OUTLET_DI_STATE).map((x) => `${x.nama}, ${x.area} (kode_outlet=${x.kode})`).join('; ') || '-'}${buka.length > MAKS_OUTLET_DI_STATE ? ' ... pakai cari_outlet' : ''}`,
      `Keranjang: ${teksKeranjang(c)}`,
      c.s.pilihanTerakhir ? `Daftar terakhir yang ditampilkan (kalau customer menyebut nomor, ini artinya): ${c.s.pilihanTerakhir.map((x, i) => `${i + 1}=${x}`).join('; ')}` : '',
      c.lokasi ? teksTerdekat(c) : '',
      `Waktu ambil: ${c.s.tanggal ? `tanggal ${c.s.tanggal}, ` : ''}${c.s.jam === undefined || c.s.jam === 'SECEPATNYA' ? 'secepatnya' : dariMenit(c.s.jam)}`,
      `Ringkasan: ${ringkasanBerlaku ? 'sudah ditampilkan, tinggal menunggu customer memilih bayar' : 'belum ditampilkan (atau pesanan berubah)'}`,
      `Pesanan yang sudah dibuat dan belum selesai: ${aktif.map((p) => `${kode(p.nomor)} ${LABEL_STATUS[p.status]}${keteranganUbah(p)}, ${rp(p.total)}, ${p.metode === 'TUNAI' ? 'cash' : 'QR'}`).join('; ') || 'tidak ada'}`,
      c.s.ganti ? `SEDANG MENGUBAH pesanan ${kode(toko.pesanan(c.s.ganti).nomor)}: keranjang di atas adalah versi barunya. Pesanan lama masih berlaku sampai buat_pesanan berhasil.` : '',
      c.catatanSistem || '',
      c.s.pesananRating ? 'Customer baru saja diminta menilai pesanan yang sudah diambil (1 sampai 5). Kalau pesan ini penilaian, pakai beri_rating.' : '',
      lama ? `Pesanan terakhir customer: ${lama.map((k) => `${k.qty}x ${namaBaris(k)} [${k.id}]`).join(', ')}` : '',
      '=== MENU (kode | nama | harga | bagian | pilihan | catatan) ===',
      teksMenu(c),
      `Keterangan: ${Object.entries(config.menu.keteranganGrup).map(([g, k]) => `${g}: ${k}`).join(' ')}`,
      config.menu.pajakPersen ? `Harga belum termasuk pajak ${config.menu.pajakPersen}%.` : '',
    ].filter(Boolean).join('\n');
  }

  function teksTerdekat(c) {
    const dekat = outletPicker.terdekat(toko.outletAktif(), c.lokasi);
    if (!dekat.length) return 'Customer baru mengirim lokasi, tapi jarak outlet tidak bisa dihitung. Tanyakan nama daerahnya.';
    return `Customer baru mengirim lokasi. Outlet terdekat: ${dekat.map((d) => `${d.outlet.kode} ${d.outlet.nama} (±${d.km.toFixed(1)} km${toko.outletTerima(d.outlet.kode) ? '' : ', belum menerima pesanan'})`).join('; ')}`;
  }

  // Outlet yang terpilih otomatis harus diketahui customer sejak item pertama, bukan baru di ringkasan
  function denganInfoOutlet(c, isi) {
    const o = c.s.outlet && petaOutlet.get(c.s.outlet);
    if (!o || toko.outletAktif().length < 2 || !c.s.keranjang.length || c.s.outletDisebut === o.kode) return isi;
    c.s.outletDisebut = o.kode;
    if (isi.includes(o.nama)) return isi;
    return satuPertanyaan(`${isi}\n\n📍 Nanti diambil di *${o.nama}* (${o.area}) ya. Kalau mau outlet lain, bilang aja.`);
  }

  // ---------- eksekutor tool ----------
  const gagal = (pesan) => ({ sukses: false, pesan });
  const keadaan = (c) => ({ keranjang: teksKeranjang(c), outlet: c.s.outlet || null });

  // Mencocokkan nama pilihan dengan tiap dimensi menu. Mengembalikan { pilihan } atau { kurang }.
  function cocokkanPilihan(c, m, diminta = []) {
    const habis = c.s.outlet ? toko.idHabis(c.s.outlet) : new Set();
    const kata = diminta.map((x) => String(x).toLowerCase().trim());
    const pilihan = [];
    for (const d of m.pilihan) {
      const tersedia = d.opsi.filter((o) => !o.menu || !habis.has(o.menu));
      const cocok = tersedia.find((o) => kata.includes(o.nama.toLowerCase()));
      if (!cocok) return { kurang: { menu: m.nama, tanyakan: d.nama, opsi: tersedia.map((o) => o.nama) } };
      pilihan.push(cocok.nama);
    }
    return { pilihan };
  }

  function bisaMenerima() {
    const m = menitHari(toko.sekarang());
    return m >= config.jam.buka && m <= config.jam.lastOrder;
  }

  const EKSEKUTOR = {
    ubah_pesanan(c, { operasi }) {
      if (!bisaMenerima()) return gagal('Di luar jam pre-order.');
      if (!Array.isArray(operasi) || operasi.length === 0 || operasi.length > 20) return gagal('operasi tidak valid');
      const belumBayar = !c.s.ganti && toko.pesananAktifPelanggan(c.jid).find((p) => p.status === 'MENUNGGU_BAYAR');
      if (belumBayar && operasi.some((op) => op.aksi !== 'kosongkan')) {
        return gagal(belumBayar.bukti_at
          ? `Bukti bayar ${kode(belumBayar.nomor)} sedang dicek manager. Tambahan baru bisa dipesan setelah itu dikonfirmasi.`
          : `Pesanan ${kode(belumBayar.nomor)} belum dibayar. Panggil ubah_pesanan_dibuat dulu, baru ubah isinya.`);
      }
      const asli = [...c.s.keranjang]; // nomor baris merujuk keadaan sebelum diubah
      const habis = c.s.outlet ? toko.idHabis(c.s.outlet) : new Set();
      const hasil = [];
      const masalah = [];
      const jumlahSah = (n) => Number.isInteger(n) && n >= 1 && n <= config.maksQty;

      for (const op of operasi) {
        if (op.aksi === 'kosongkan') {
          c.s.keranjang = [];
          delete c.s.tanggal;
          hasil.push('keranjang dikosongkan');
          continue;
        }
        if (op.aksi === 'tambah') {
          const m = petaMenu.get(String(op.menu_id || '').toUpperCase());
          const qty = op.jumlah ?? 1;
          if (!m) { masalah.push(`menu ${op.menu_id} tidak ada`); continue; }
          if (habis.has(m.id)) { masalah.push(`${m.nama} sedang habis di outlet ini`); continue; }
          if (!jumlahSah(qty)) { masalah.push(`jumlah ${m.nama} harus 1 sampai ${config.maksQty}`); continue; }
          const p = cocokkanPilihan(c, m, op.pilihan);
          if (p.kurang) { masalah.push({ belum_masuk: true, jumlah: qty, menu_id: m.id, ...p.kurang }); continue; }
          const sama = c.s.keranjang.find((k) => k.id === m.id && JSON.stringify(k.pilihan || []) === JSON.stringify(p.pilihan));
          if (sama) sama.qty = Math.min(config.maksQty, sama.qty + qty);
          else c.s.keranjang.push(p.pilihan.length ? { id: m.id, qty, pilihan: p.pilihan } : { id: m.id, qty });
          hasil.push(`+${qty} ${namaBaris({ id: m.id, pilihan: p.pilihan })}`);
          continue;
        }
        const baris = asli[op.baris - 1];
        if (!baris || !c.s.keranjang.includes(baris)) { masalah.push(`baris ${op.baris} tidak ada di keranjang`); continue; }
        if (op.aksi === 'hapus') {
          c.s.keranjang = c.s.keranjang.filter((k) => k !== baris);
          hasil.push(`dihapus: ${namaBaris(baris)}`);
        } else if (op.aksi === 'ubah_jumlah') {
          if (!jumlahSah(op.jumlah)) { masalah.push(`jumlah harus 1 sampai ${config.maksQty}`); continue; }
          baris.qty = op.jumlah;
          hasil.push(`${namaBaris(baris)} jadi ${op.jumlah}`);
        } else if (op.aksi === 'ganti_pilihan') {
          const m = petaMenu.get(baris.id);
          // Pilihan yang tidak disebut tetap seperti sebelumnya
          const gabung = m.pilihan.map((d, i) => (op.pilihan || []).find((x) => d.opsi.some((o) => o.nama.toLowerCase() === String(x).toLowerCase())) || baris.pilihan?.[i]);
          const p = cocokkanPilihan(c, m, gabung.filter(Boolean));
          if (p.kurang) { masalah.push(p.kurang); continue; }
          baris.pilihan = p.pilihan;
          hasil.push(`jadi ${namaBaris(baris)}`);
        } else {
          masalah.push(`aksi ${op.aksi} tidak dikenal`);
        }
      }
      api.rapikanJadwal(c);
      return { sukses: hasil.length > 0, diubah: hasil, masalah, ...keadaan(c) };
    },

    ubah_pesanan_dibuat(c) {
      if (!bisaMenerima()) return gagal('Di luar jam pre-order.');
      if (c.s.ganti) return { sukses: true, catatan: 'Sudah terbuka.', ...keadaan(c) };
      const p = api.bisaDiubah(c.jid);
      if (!p) return gagal('Tidak ada pesanan yang masih bisa diubah. Kalau sudah dibayar atau buktinya sedang dicek manager, pakai hubungi_kasir; tambahan menu jadi pesanan baru sesudah dikonfirmasi.');
      api.bukaUntukDiubah(c, p);
      c.s.outletDisebut = c.s.outlet;
      return { sukses: true, catatan: `Draf berisi ${kode(p.nomor)}. Lakukan perubahannya, lalu tampilkan_ringkasan.`, ...keadaan(c) };
    },

    batalkan_perubahan(c) {
      if (!c.s.ganti) return gagal('Tidak sedang mengubah pesanan.');
      const p = toko.pesanan(c.s.ganti);
      c.s.keranjang = [];
      delete c.s.ganti;
      delete c.s.ringkasan;
      delete c.s.tanggal;
      delete c.s.jam;
      return { sukses: true, catatan: `Pesanan ${kode(p.nomor)} tetap seperti semula.` };
    },

    ganti_cara_bayar(c, { cara_bayar }) {
      if (c.s.ganti) return gagal('Sedang mengubah isi pesanan. Pakai tampilkan_ringkasan lalu buat_pesanan.');
      const p = api.bisaDiubah(c.jid);
      if (!p) return gagal('Tidak ada pesanan yang cara bayarnya masih bisa diganti.');
      const metode = cara_bayar === 'CASH' ? 'TUNAI' : 'QR';
      if (!SEBUT_BAYAR[metode].test(c.pesan)) return gagal('Customer belum menyebut cara bayar itu. Tanyakan: QR atau cash?');
      if (metode === 'TUNAI' && p.tanggal_ambil > toko.hariIni()) return gagal('Pre-order untuk hari lain hanya bisa QR.');
      const terkirim = p.metode === metode ? api.kirimCaraBayar(c) : api.gantiCaraBayar(c, p, metode);
      if (!terkirim) return gagal('QR outlet ini belum tersedia. Cara bayar tidak diganti; pakai hubungi_kasir kalau perlu.');
      c.sudahKirim = true;
      return { sukses: true, catatan: 'Cara bayar baru SUDAH terkirim. Jangan menulis apa pun lagi.' };
    },

    beri_rating(c, { nilai }) {
      const p = c.s.pesananRating && toko.pesanan(c.s.pesananRating);
      if (!p || p.jid !== c.jid) return gagal('Tidak ada pesanan yang menunggu dinilai.');
      if (!Number.isInteger(nilai) || nilai < 1 || nilai > 5) return gagal('Nilai harus 1 sampai 5.');
      const disebut = new RegExp(`(?<!\\d)${nilai}(?!\\d)|\\b${ANGKA_KATA[nilai - 1]}\\b`, 'i').test(c.pesan)
        || (c.pesan.match(/⭐|🌟/gu) || []).length === nilai;
      if (!disebut) return gagal('Customer belum menyebut angkanya. Tanyakan nilainya 1 sampai 5.');
      api.simpanRating(c, p, nilai, c.pesan);
      delete c.s.pesananRating;
      return { sukses: true, catatan: nilai <= 3 ? 'Tercatat dan diteruskan ke pusat. Minta maaf dengan tulus.' : 'Tercatat. Ucapkan terima kasih.' };
    },

    cari_outlet(c, { kata }) {
      const cocok = outletPicker.cariTeks(toko.outletAktif(), String(kata || '')).slice(0, 10);
      return cocok.length
        ? { sukses: true, outlet: cocok.map((o) => ({ kode: o.kode, nama: o.nama, alamat: o.alamat, area: o.area, maps: o.maps, menerima_pesanan: toko.outletTerima(o.kode) })) }
        : gagal('Tidak ada outlet yang cocok.');
    },

    pilih_outlet(c, { kode_outlet }) {
      const k = String(kode_outlet || '').toUpperCase();
      if (!petaOutlet.has(k)) return gagal('Kode outlet tidak ada.');
      if (!toko.outletTerima(k)) return gagal(`${petaOutlet.get(k).nama} belum menerima pesanan sekarang.`);
      c.s.outlet = k;
      const dibuang = api.buangYangHabis(c);
      return { sukses: true, outlet: petaOutlet.get(k).nama, dikeluarkan_karena_habis: dibuang, ...keadaan(c) };
    },

    simpan_nama(c, { nama }) {
      const bersih = parse.nama(nama);
      const disebut = bersih && c.ucapan.some((u) => u.toLowerCase().includes(bersih.toLowerCase()));
      if (!disebut) return gagal('Nama itu tidak disebut customer. Tanyakan namanya.');
      db.prepare('UPDATE pelanggan SET nama = ? WHERE jid = ?').run(bersih, c.jid);
      c.p.nama = bersih;
      return { sukses: true, nama: bersih };
    },

    atur_waktu(c, { jam, tanggal }) {
      const n = api.minHari(c);
      if (tanggal && tanggal !== toko.hariIni()) {
        if (!n) return gagal('Pre-order untuk hari lain hanya untuk menu yang harus dipesan sebelumnya. Yang lain diambil hari ini.');
        const boleh = [0, 1, 2, 3, 4, 5, 6].map((i) => toko.tanggalDepan(n + i));
        if (!boleh.includes(tanggal)) return gagal(`Tanggal yang bisa: ${boleh.join(', ')}`);
        c.s.tanggal = tanggal;
        delete c.s.jam;
      }
      if (jam) {
        if (/^secepatnya$/i.test(jam)) {
          if (c.s.tanggal) return gagal('Untuk hari lain, sebutkan jamnya.');
          c.s.jam = 'SECEPATNYA';
        } else {
          const menit = /^\d{1,2}[:.]\d{2}$/.test(jam) ? keMenit(jam.replace('.', ':').padStart(5, '0')) : null;
          if (menit === null || !toko.jamAmbil(menit, c.s.tanggal)) {
            const awal = c.s.tanggal ? config.jam.buka : toko.jamTercepat();
            return gagal(`Jam itu tidak bisa. Paling cepat ${dariMenit(awal)}, paling lambat ${dariMenit(config.jam.tutup)}.`);
          }
          c.s.jam = menit;
        }
      }
      return { sukses: true, tanggal: c.s.tanggal || toko.hariIni(), jam: c.s.jam === undefined ? null : toko.jamAmbil(c.s.jam, c.s.tanggal) };
    },

    tampilkan_ringkasan(c) {
      const kurang = syaratBelumLengkap(c);
      if (kurang) return gagal(kurang);
      const jamAmbil = toko.jamAmbil(c.s.jam, c.s.tanggal);
      api.stikerRingkasan(c);
      toko.kirim(c.jid, [
        ...(c.s.ganti ? [`Ini perubahan untuk pesanan ${kode(toko.pesanan(c.s.ganti).nomor)}. Yang lama masih berlaku sampai kamu pilih cara bayar di bawah.`, ''] : []),
        api.teksRingkasan(c, jamAmbil),
        '',
        c.s.tanggal
          ? 'Kalau sudah pas, bayarnya pakai QR ya. Ada yang mau diubah, bilang aja 🙏'
          : 'Kalau ada yang mau diubah, bilang aja 🙏\n\nBayarnya mau *QR* (transfer sekarang) atau *cash* di kasir?',
      ].join('\n'));
      c.s.ringkasan = { kunci: kunciRingkasan(c.s), giliran: c.s.giliran };
      c.s.outletDisebut = c.s.outlet;
      c.sudahKirim = true;
      return { sukses: true, catatan: 'Ringkasan dan pertanyaan cara bayar SUDAH terkirim. Jangan menulis apa pun lagi.' };
    },

    buat_pesanan(c, { cara_bayar }) {
      const kurang = syaratBelumLengkap(c);
      if (kurang) return gagal(kurang);
      if (c.s.ringkasan?.kunci !== kunciRingkasan(c.s) || c.s.ringkasan.giliran >= c.s.giliran) {
        return gagal('Customer belum melihat ringkasan terbaru. Panggil tampilkan_ringkasan dan tunggu jawabannya.');
      }
      const metode = cara_bayar === 'CASH' ? 'TUNAI' : 'QR';
      if (!SEBUT_BAYAR[metode].test(c.pesan)) return gagal('Customer belum menyebut cara bayar itu di pesan terakhirnya. Tanyakan: QR atau cash?');
      if (/\?\s*$/.test(c.pesan)) return gagal('Customer masih bertanya. Jawab dulu, lalu pastikan mau bayar pakai apa.');
      if (metode === 'TUNAI' && c.s.tanggal) return gagal('Pre-order untuk hari lain hanya bisa QR.');
      if (c.s.ganti && !api.lepasPesananLama(c, c.s.ganti)) {
        c.s.keranjang = [];
        delete c.s.ganti;
        return gagal('Pesanan lama sudah dibayar atau tidak berlaku, jadi tidak bisa diganti. Pakai status_pesanan lalu jelaskan.');
      }
      api.catatPesanan(c, metode, toko.jamAmbil(c.s.jam, c.s.tanggal));
      c.sudahKirim = true;
      c.selesai = true;
      return { sukses: true, catatan: 'Nomor pesanan dan cara bayarnya SUDAH terkirim. Jangan menulis apa pun lagi.' };
    },

    tampilkan_menu(c, { bagian, menu_id, pembuka, penutup }) {
      const atas = rapikanJawaban(pembuka, config);
      const bawah = rapikanJawaban(penutup, config);
      const salah = pelanggaran(c, `${atas}\n${bawah}`, c.berhasil);
      if (salah) return gagal(`Pembuka atau penutup ditolak. ${salah}`);

      const habis = c.s.outlet ? toko.idHabis(c.s.outlet) : new Set();
      const tersedia = config.menu.item.filter((m) => !habis.has(m.id));
      const barisMenu = (m) => `${m.nama} - ${rp(m.harga)}${m.minHari ? ` (pesan H-${m.minHari})` : ''}`;
      let judul = '';
      let isi;
      let pilihan;
      let file = null;

      if (Array.isArray(menu_id) && menu_id.length) {
        const diminta = menu_id.map((x) => String(x).toUpperCase());
        const item = tersedia.filter((m) => diminta.includes(m.id)).slice(0, 20);
        if (!item.length) return gagal('Menu itu tidak ada atau sedang habis.');
        isi = item.map(barisMenu);
        pilihan = item.map((m) => `${m.id} ${m.nama}`);
        if (item.length === 1) file = api.gambar(item[0].gambar);
      } else {
        const item = tersedia.filter((m) => m.kategori === bagian || m.grup === bagian);
        if (!item.length) return gagal('Tidak ada yang tersedia di bagian itu.');
        const kelompok = LABEL_KATEGORI[bagian] ? [...new Set(item.map((m) => m.grup).filter(Boolean))] : [];
        judul = `*${LABEL_KATEGORI[bagian] || bagian}*`;
        if (kelompok.length > 1) {
          isi = kelompok.map((g) => `${g} - mulai ${rp(Math.min(...item.filter((m) => m.grup === g).map((m) => m.harga)))}`);
          pilihan = kelompok.map((g) => `bagian ${g}`);
        } else {
          isi = item.map(barisMenu);
          pilihan = item.map((m) => `${m.id} ${m.nama}`);
          const keterangan = config.menu.keteranganGrup[bagian];
          if (keterangan) judul += `\n_${keterangan}_`;
        }
        file = api.gambar(config.menu.gambarDaftar[bagian]);
      }

      const daftar = isi.length === 1 ? isi[0] : isi.map((x, i) => `${i + 1}. ${x}`).join('\n');
      const pesan = satuPertanyaan([atas, [judul, daftar].filter(Boolean).join('\n'), bawah || 'Mau yang mana, Kak?'].filter(Boolean).join('\n\n'));
      toko.kirim(c.jid, denganInfoOutlet(c, pesan), file);
      c.s.pilihanTerakhir = pilihan;
      c.sudahKirim = true;
      return { sukses: true, catatan: 'Daftar dan gambarnya SUDAH terkirim. Jangan menulis apa pun lagi.' };
    },

    status_pesanan(c) {
      const aktif = toko.pesananAktifPelanggan(c.jid);
      return {
        sukses: true,
        pesanan: aktif.map((p) => ({ nomor: kode(p.nomor), status: LABEL_STATUS[p.status], outlet: petaOutlet.get(p.outlet)?.nama, jam_ambil: p.jam_ambil, tanggal_ambil: p.tanggal_ambil, total: rp(p.total), bukti_terkirim: !!p.bukti_at })),
      };
    },

    kirim_cara_bayar(c) {
      if (!api.kirimCaraBayar(c)) return gagal('Tidak ada pesanan yang menunggu pembayaran, atau QR outletnya belum ada. Untuk yang kedua pakai hubungi_kasir.');
      c.sudahKirim = true;
      return { sukses: true, catatan: 'Cara bayar sudah terkirim. Jangan menulis apa pun lagi.' };
    },

    batalkan_pesanan(c) {
      if (!/batal|cancel|ga ?jadi|gak ?jadi|nggak jadi|tidak jadi/i.test(c.pesan)) return gagal('Pastikan dulu ke customer apakah pesanannya dibatalkan.');
      if (!toko.pesananAktifPelanggan(c.jid).length) return gagal('Tidak ada pesanan yang sudah dibuat. Kalau maksudnya isi keranjang, pakai ubah_pesanan.');
      // Sedang menyusun pesanan lain: "ga jadi" kemungkinan besar soal isi keranjang
      if (c.s.keranjang.length && !/pesanan|order|#|\d{3}/i.test(c.pesan)) {
        return gagal('Ada keranjang yang sedang disusun. Kalau maksudnya item keranjang pakai ubah_pesanan; kalau pesanan yang sudah dibuat, tanyakan dulu untuk memastikan.');
      }
      api.batalkanPesanan(c);
      if (c.s.ganti) {
        c.s.keranjang = [];
        delete c.s.ganti;
      }
      c.sudahKirim = true;
      return { sukses: true, catatan: 'Jawaban soal pembatalan sudah terkirim. Jangan menulis apa pun lagi.' };
    },

    komplain(c, { isi }) {
      if (!String(isi || '').trim()) return gagal('Tanyakan dulu apa komplainnya.');
      api.simpanKomplain(c, String(isi));
      c.sudahKirim = true;
      return { sukses: true, catatan: 'Customer sudah diberi tahu komplainnya diterima. Jangan menulis apa pun lagi.' };
    },

    hubungi_kasir(c, { pesan }) {
      const aktif = toko.pesananAktifPelanggan(c.jid);
      const p = aktif[aktif.length - 1];
      const outlet = p?.outlet || c.s.outlet || c.p.outlet_terakhir;
      if (!outlet || !petaOutlet.has(outlet)) return gagal('Outletnya belum diketahui. Tanyakan outlet mana.');
      api.teruskanKeKasir(c, outlet, p, pesan);
      return { sukses: true, catatan: `Diteruskan ke manager ${petaOutlet.get(outlet).nama}.` };
    },
  };

  function syaratBelumLengkap(c) {
    if (!bisaMenerima()) return 'Di luar jam pre-order.';
    if (!api.punyaMenuUtama(c)) return 'Keranjang belum berisi paket atau ala carte.';
    if (!c.s.outlet) return 'Outlet belum dipilih. Tanyakan mau ambil di outlet mana.';
    if (!toko.outletTerima(c.s.outlet)) return `${petaOutlet.get(c.s.outlet).nama} sudah tidak menerima pesanan. Tawarkan outlet lain.`;
    const dibuang = api.buangYangHabis(c);
    if (dibuang.length) return `Barusan habis dan sudah dikeluarkan: ${dibuang.join(', ')}. Beri tahu customer.`;
    if (!c.p.nama) return 'Nama belum ada. Tanyakan atas nama siapa.';
    const belumBayar = toko.pesananAktifPelanggan(c.jid).find((p) => p.status === 'MENUNGGU_BAYAR' && p.id !== c.s.ganti);
    if (belumBayar) return `Masih ada pesanan ${kode(belumBayar.nomor)} yang belum dibayar. Selesaikan atau batalkan dulu.`;
    if (api.rapikanJadwal(c)) {
      if (!c.s.tanggal) return `Ada menu yang harus dipesan ${api.minHari(c)} hari sebelumnya. Tanyakan tanggal ambilnya (paling cepat ${toko.tanggalDepan(api.minHari(c))}).`;
      if (c.s.jam === undefined) return 'Tanyakan jam ambilnya di tanggal itu.';
    } else if (c.s.jam === undefined) {
      c.s.jam = 'SECEPATNYA';
    }
    if (!toko.jamAmbil(c.s.jam, c.s.tanggal)) {
      delete c.s.jam;
      return `Jam ambil yang tadi sudah terlalu mepet. Paling cepat ${dariMenit(toko.jamTercepat())}.`;
    }
    return null;
  }

  // Pesanan yang sedang diubah bisa keburu dibayar atau kedaluwarsa
  function periksaPerubahan(c) {
    if (!c.s.ganti) return;
    const lama = toko.pesanan(c.s.ganti);
    if (lama && lama.status === 'MENUNGGU_BAYAR' && !lama.bukti_at) return;
    // Sudah ada uang: salinan isinya dibuang supaya tidak terpesan dua kali
    const adaUang = lama && (lama.bukti_at || ['DIPROSES', 'SIAP', 'DIAMBIL'].includes(lama.status));
    if (adaUang) c.s.keranjang = [];
    delete c.s.ganti;
    delete c.s.ringkasan;
    c.catatanSistem = adaUang
      ? `Perubahan pesanan ${kode(lama.nomor)} TIDAK jadi karena pembayarannya sudah masuk atau sedang dicek. Beri tahu customer.`
      : 'Pesanan yang tadi mau diubah sudah tidak berlaku. Isi keranjang bisa dipesan sebagai pesanan baru; beri tahu customer.';
  }

  // ---------- satu giliran ----------
  function siapkan(pesan) {
    const c = { jid: pesan.jid, p: toko.pelanggan(pesan.jid), s: toko.sesi(pesan.jid), lokasi: pesan.lokasi };
    c.pesan = String(pesan.teks || '').trim() || (pesan.lokasi ? '(mengirim lokasi)' : '');
    if (c.s.langkah !== 'AGEN') {
      c.s = { langkah: 'AGEN', keranjang: bersihkanKeranjang(c.s), outlet: c.s.outlet, jam: c.s.jam, tanggal: c.s.tanggal, pesananRating: c.s.pesananRating };
      const buka = config.outlet.filter((o) => toko.outletTerima(o.kode));
      const terakhir = c.p.outlet_terakhir;
      if (!c.s.outlet && terakhir && toko.outletTerima(terakhir)) c.s.outlet = terakhir;
      else if (!c.s.outlet && buka.length === 1) c.s.outlet = buka[0].kode;
    }
    c.s.keranjang = bersihkanKeranjang(c.s);
    if (c.s.outlet && !petaOutlet.has(c.s.outlet)) delete c.s.outlet;
    c.s.giliran = (c.s.giliran || 0) + 1;
    periksaPerubahan(c);
    return c;
  }

  function riwayat(jid) {
    const batas = new Date(toko.sekarang() - 6 * 3600 * 1000).toISOString();
    return db.prepare('SELECT peran, isi FROM riwayat WHERE jid = ? AND waktu >= ? ORDER BY id DESC LIMIT ?').all(jid, batas, MAKS_RIWAYAT)
      .reverse().map((r) => ({ role: r.peran, content: r.isi }));
  }

  const hargaSah = (c) => {
    const r = toko.rincian(c.s.keranjang);
    const angka = new Set([r.total, r.subtotal, r.pajak, ...r.baris.map((b) => b.harga * b.qty), ...config.menu.item.map((m) => m.harga)]);
    for (const p of toko.pesananAktifPelanggan(c.jid)) angka.add(p.total);
    return angka;
  };

  function pelanggaran(c, jawaban, berhasil) {
    // Menyebut pesanan yang memang ada (nomor, atau pembayaran yang sudah dikonfirmasi kasir) bukan karangan
    const aktif = toko.pesananAktifPelanggan(c.jid);
    let pernyataan = (jawaban.match(/[^.!?\n]+[.!?]*/g) || []).filter((x) => !x.trim().endsWith('?')).join('\n');
    for (const p of aktif) pernyataan = pernyataan.split(kode(p.nomor)).join('');
    const sudahDibayar = aktif.some((p) => p.status !== 'MENUNGGU_BAYAR');
    const klaim = KLAIM.find((k) => k.re.test(pernyataan) && !k.tool.some((t) => berhasil.has(t))
      && !(sudahDibayar && k.klaim === 'pembayaran sudah diterima'));
    if (klaim) return `Balasanmu menyebut ${klaim.klaim}, padahal tool ${klaim.tool[0]} belum berhasil di giliran ini.`;
    const linkSah = new Set(config.outlet.map((o) => o.maps).filter(Boolean));
    if ((jawaban.match(LINK) || []).some((x) => !linkSah.has(tanpaTandaBaca(x)))) return 'Link itu tidak ada di data. Pakai link maps outlet dari STATE, atau jangan beri link.';
    const sah = hargaSah(c);
    for (const m of jawaban.replace(LINK, '').matchAll(ANGKA_HARGA)) {
      const angka = m[1] ? Number(m[1].replace(',', '.')) * 1000 : Number((m[2] || m[3]).replace(/\./g, ''));
      if (!sah.has(angka)) return `Angka ${m[0]} tidak ada di menu atau keranjang.`;
    }
    return null;
  }

  // Mengembalikan true kalau pesan sudah dilayani; false kalau AI gagal sebelum berbuat apa pun.
  async function jalankan(pesan) {
    const c = siapkan(pesan);
    const lalu = riwayat(c.jid);
    c.ucapan = [...lalu.filter((r) => r.role === 'user').map((r) => r.content), c.pesan];
    const messages = [{ role: 'system', content: `${INSTRUKSI}\n\n${teksState(c)}` }, ...lalu];
    if (lalu[lalu.length - 1]?.content.trim() !== c.pesan) messages.push({ role: 'user', content: c.pesan });

    const berhasil = new Set();
    c.berhasil = berhasil;
    const simpan = db.transaction(() => {
      if (c.selesai) toko.resetSesi(c.jid);
      else toko.simpanSesi(c.jid, c.s);
    });
    let koreksi = 0;

    try {
      for (let putaran = 0; putaran < MAKS_PUTARAN; putaran++) {
        const balasan = await llm(messages, tools);
        messages.push(balasan);

        if (!balasan.tool_calls?.length) {
          const jawaban = satuPertanyaan(rapikanJawaban(balasan.content, config));
          if (!jawaban) throw new Error('jawaban kosong');
          const salah = pelanggaran(c, jawaban, berhasil);
          if (!salah) {
            // Daftar bernomor buatan AI sendiri menggantikan daftar yang lama
            if (/^\s*\d+\.\s/m.test(jawaban)) delete c.s.pilihanTerakhir;
            db.transaction(() => toko.kirim(c.jid, denganInfoOutlet(c, jawaban)))();
            break;
          }
          console.warn(`⚠️  Balasan AI ditahan: ${salah}`);
          if (koreksi++ >= 1) {
            db.transaction(() => toko.kirim(c.jid, c.s.keranjang.length
              ? `Maaf Kak, biar nggak salah, ini pesananmu sekarang: ${teksKeranjang(c)}. Mau lanjut atau ada yang diubah? 🙏`
              : 'Maaf Kak, biar aku nggak salah catat, boleh diulang maunya apa? 🙏'))();
            break;
          }
          messages.push({ role: 'user', content: `[KOREKSI SISTEM, bukan dari customer] ${salah} Panggil tool yang sesuai atau perbaiki balasanmu.` });
          continue;
        }

        // Yang mengirim pesan dikerjakan sesudah perubahan di giliran yang sama, ringkasan paling akhir
        const bobot = (x) => ({ tampilkan_menu: 1, tampilkan_ringkasan: 2 })[x.function.name] || 0;
        const urut = [...balasan.tool_calls].sort((a, b) => bobot(a) - bobot(b));
        for (const panggilan of urut) {
          const nama = panggilan.function.name;
          let hasil;
          try {
            const argumen = JSON.parse(panggilan.function.arguments || '{}');
            // Draf disimpan bersama perubahannya, jadi pesanan yang sudah dibuat tidak meninggalkan keranjang lama
            hasil = EKSEKUTOR[nama]
              ? db.transaction(() => { const h = EKSEKUTOR[nama](c, argumen); simpan(); return h; })()
              : gagal('Tool tidak dikenal.');
          } catch (err) {
            console.error(`❌ Tool ${nama}:`, err.message);
            hasil = gagal('Gagal dijalankan.');
          }
          console.log(`🔧 ${nama} -> ${hasil.sukses ? 'ok' : hasil.pesan || 'ditolak'}`);
          if (hasil.sukses) berhasil.add(nama);
          messages.push({ role: 'tool', tool_call_id: panggilan.id, content: JSON.stringify(hasil) });
        }
        if (c.sudahKirim) break; // pesan resmi dari tool sudah mewakili giliran ini
        if (putaran === MAKS_PUTARAN - 1) {
          db.transaction(() => toko.kirim(c.jid, 'Maaf Kak, aku agak bingung. Boleh diulang pelan-pelan? 🙏'))();
        }
      }
    } catch (err) {
      console.error('❌ Agent:', err.message);
      if (berhasil.size === 0) return false;
      if (!c.sudahKirim) {
        const isi = c.s.keranjang.length ? ` Pesananmu sekarang: ${teksKeranjang(c)}.` : '';
        const catatan = c.s.ganti ? ' Perubahannya belum final, pesanan lama masih berlaku.' : '';
        db.transaction(() => toko.kirim(c.jid, `Sudah aku proses ya Kak.${isi}${catatan} 🙏`))();
      }
    }
    simpan();
    return true;
  }

  return { jalankan };
}

module.exports = { buatAgen, rapikanJawaban };
