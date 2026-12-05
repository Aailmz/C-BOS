// Membuat data contoh untuk presentasi. Percakapan dijalankan lewat bot yang ASLI (agent, keranjang, harga,
// ringkasan, status, pengingat) dengan jam tiruan; yang dikarang hanya ketikan customer, balasan bebas AI,
// dan perintah manager. Hasilnya database di memori, belum menyentuh data siapa pun.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { muatConfig, jidDariNomor, AWALAN_CONTOH } = require('../config');
const { bukaDb } = require('../db');
const { buatApp } = require('../app');
const { tanggal, tambahHari } = require('../waktu');

const MENIT = 60 * 1000;

// Perbedaan antar cabang dibuat-buat supaya grafiknya berarti
const WATAK = {
  GDL: { ramai: 1.25, cash: 0.28, cek: [1, 5], lambat: 0.03, komplain: 0.015, rating: [1, 2, 5, 22, 70], tren: 0.1 },
  KKS: { ramai: 1.15, cash: 0.46, cek: [1, 7], lambat: 0.06, komplain: 0.025, rating: [1, 2, 7, 28, 62], tren: 0.05 },
  RDS: { ramai: 0.95, cash: 0.3, cek: [1, 4], lambat: 0.02, komplain: 0.008, rating: [0, 0, 2, 12, 86], tren: 0.15 },
  JTJ: { ramai: 0.65, cash: 0.35, cek: [1, 8], lambat: 0.05, komplain: 0.02, rating: [1, 2, 6, 25, 66], tren: 0.55 },
  KYP: { ramai: 0.75, cash: 0.33, cek: [2, 12], lambat: 0.18, komplain: 0.045, rating: [3, 5, 12, 30, 50], tren: -0.1 },
};

const NAMA = ('Budi Sari Dodi Rina Agus Wulan Fajar Nabila Rudi Intan Bayu Putri Hendra Maya Yoga Lestari Arif Dinda Reza Citra '
  + 'Ilham Novi Teguh Anisa Galih Ratna Dimas Vina Eko Mira Fauzan Tika Irfan Sinta Wahyu Dewi Aldi Fitri Yusuf Amel '
  + 'Rangga Bella Surya Nadia Farhan Lina Gilang Ayu Hafiz Ika Rizal Salsa Andre Yuni Taufik Dian Bagas Nurul Ferry Kiki '
  + 'Zaki Meli Adit Rahma Doni Suci Iqbal Tari Ivan Lia Roni Hana Asep Eni Wawan Yanti Heru Ratih Joko Nia').split(' ');

// [kode, bobot, sebutan customer]
const UTAMA = [
  ['MT1', 14, ['paket mantap 1', 'mantap 1', 'pkt mantap 1']], ['MT2', 9, ['mantap 1 plus', 'paket mantap 1 plus']],
  ['MT3', 9, ['mantap 2', 'paket mantap 2']], ['MT4', 6, ['mantap 2 plus', 'paket mantap 2 yg plus']],
  ['MT5', 7, ['mantap 3', 'paket mantap 3']], ['MT6', 4, ['mantap 3 plus']],
  ['A1', 6, ['ayam 1/4', '1/4 ekor']], ['A2', 8, ['setengah ekor', 'ayam 1/2', '1/2 ekor ayam']], ['A3', 7, ['1 ekor ayam', 'ayam utuh', 'seekor']],
  ['CB1', 6, ['paket duo', 'duo roscik']], ['CB2', 4, ['paket keluarga', 'yg keluarga']],
  ['TR1', 2, ['trio 1', 'paket trio 1']], ['TR2', 2, ['trio 2']], ['TR3', 2, ['trio 3']],
  ['MK1', 2, ['makmur 1', 'paket makmur 1']], ['MK2', 1, ['makmur 1 plus']], ['MK3', 2, ['makmur 2']], ['MK5', 1, ['makmur 3']],
  ['RB1', 1, ['ricebox rica nasi putih', '4 pax ricebox']], ['RB2', 1, ['ricebox rica nasi mandhi']],
];
const SAUS = [['S1', 12, ['sambal korek', 'sambel korek']], ['S3', 6, ['sambal hejo', 'sambel ijo']], ['S2', 5, ['sambal dower']],
  ['S6', 4, ['cheese sauce', 'saus keju']], ['S7', 3, ['hot cheese']], ['S9', 2, ['onion mayo']], ['S10', 2, ['bbq sauce', 'saus bbq']]];
const MINUM = [['M2', 6, ['teh pucuk', 'es teh pucuk']], ['M1', 5, ['le minerale', 'air mineral']], ['M3', 2, ['teh pucuk gede', 'teh pucuk 1,3 liter']]];
const NASI = [['N1', 6, ['nasi putih', 'nasput']], ['N3', 3, ['nasi kebuli']], ['N2', 3, ['nasi mandhi']]];

const JAM_RAMAI = [[10, 3], [11, 9], [12, 11], [13, 7], [14, 3], [15, 3], [16, 5], [17, 10], [18, 12], [19, 10], [20, 5]];

const SEBUTAN_OUTLET = {
  GDL: ['gandul', 'yg di gandul', 'cinere gandul'], KKS: ['kukusan', 'yang kukusan aja', 'beji kukusan'],
  RDS: ['raden saleh', 'yg raden saleh', 'sukmajaya'], JTJ: ['jatijajar', 'yang di jatijajar'], KYP: ['kayu putih', 'yg kayu putih'],
};

function pengacak(benih) {
  let a = benih >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function buatDataContoh({ dirData, outlet, sekarang = new Date(), hari = 30, benih = 11, kepadatan = 11 }) {
  const acak = pengacak(benih);
  const antara = (a, b) => a + Math.floor(acak() * (b - a + 1));
  const satu = (d) => d[Math.floor(acak() * d.length)];
  const mungkin = (p) => acak() < p;
  const berbobot = (daftar, bobot = (x) => x[1]) => {
    let x = acak() * daftar.reduce((s, d) => s + bobot(d), 0);
    return daftar.find((d) => (x -= bobot(d)) <= 0) || daftar[daftar.length - 1];
  };

  // ---------- aplikasi tiruan ----------
  const dirQr = fs.mkdtempSync(path.join(os.tmpdir(), 'roscik-demo-'));
  for (const o of outlet) fs.writeFileSync(path.join(dirQr, `${o.kode}.png`), '');
  const config = muatConfig({}, dirData);
  config.outlet = outlet.map(({ nomor, ...o }) => ({ ...o, aktif: true }));
  config.kasir = new Map(outlet.map((o) => [o.nomor, o.kode]));
  config.pusat = new Set();
  config.web = {}; // peringatan dianggap terbaca lewat web
  config.dirQr = dirQr;
  config.dirQrUnggah = dirQr;
  config.dirStiker = path.join(dirQr, 'tanpa-stiker');

  const db = bukaDb(':memory:');
  // Puluhan ribu giliran: query yang sama cukup disiapkan sekali
  const siapkan = db.prepare.bind(db);
  const tersimpan = new Map();
  db.prepare = (sql) => tersimpan.get(sql) || tersimpan.set(sql, siapkan(sql)).get(sql);
  for (const o of outlet) {
    db.prepare('INSERT INTO outlet (kode, nama, kota, area, alamat, lat, lng, maps, manager, aktif) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)')
      .run(o.kode, o.nama, o.kota, o.area, o.alamat, o.lat, o.lng, o.maps, o.manager);
    db.prepare('INSERT INTO kasir (nomor, outlet) VALUES (?, ?)').run(o.nomor, o.kode);
  }

  let jam = new Date(sekarang);
  const maju = (menit) => { jam = new Date(jam.getTime() + menit * MENIT); };
  let antrean = [];
  const llm = async () => {
    const balasan = antrean.shift();
    if (!balasan) throw new Error('naskah habis');
    return balasan;
  };
  const app = buatApp({ db, config, sekarang: () => jam, ai: null, llm });
  const { toko, pusat } = app;

  // ---------- pembantu percakapan ----------
  let urut = 0;
  let terakhir = '';
  const panggil = (nama, argumen = {}) => ({ role: 'assistant', content: null, tool_calls: [{ id: `d${++urut}`, type: 'function', function: { name: nama, arguments: JSON.stringify(argumen) } }] });
  const sekaligus = (...d) => ({ role: 'assistant', content: null, tool_calls: d.flatMap((x) => x.tool_calls) });
  const ucap = (content) => ({ role: 'assistant', content });
  const tambah = (menu_id, jumlah, pilihan) => ({ aksi: 'tambah', menu_id, jumlah, pilihan });
  const ubah = (...operasi) => panggil('ubah_pesanan', { operasi });
  const daftarMenu = (bagian, pembuka, penutup) => panggil('tampilkan_menu', { bagian, pembuka, penutup });

  async function chat(c, teks, skrip = [], tambahan = {}) {
    maju(0.3 + acak() * 1.4);
    antrean = [...skrip];
    terakhir = `[${teks}] ${skrip.map((s) => s.tool_calls?.map((t) => t.function.name).join('+') || 'ucap').join(',')}`;
    jejak.length = 0;
    await app.terima({ id: `x${++urut}`, jid: c.jid, teks, ...tambahan });
  }
  async function manager(kode, teks) {
    await app.terima({ id: `m${++urut}`, jid: jidDariNomor(outlet.find((o) => o.kode === kode).nomor), teks });
  }
  const tugas = () => app.jalankanTugas();
  const pesananBaru = (jid) => db.prepare('SELECT * FROM pesanan WHERE jid = ? ORDER BY id DESC LIMIT 1').get(jid);
  const masihJalan = (p) => toko.pesanan(p.id);
  const sesi = (jid) => toko.sesi(jid);
  const namaMenu = (id) => toko.petaMenu.get(id).nama;
  // Pembuatan data tidak boleh mundur melewati "sekarang"
  const terlalu = (w) => w > sekarang;

  // ---------- pelanggan ----------
  const pelanggan = [];
  let nomorUrut = 0;
  function pilihPelanggan(kode, mulai) {
    const lama = pelanggan.filter((x) => x.favorit === kode && x.bebas < mulai && x.pernahPesan);
    if (lama.length > 8 && mungkin(0.36)) return satu(lama);
    nomorUrut += 1;
    const c = { jid: `${AWALAN_CONTOH}${String(20000000 + nomorUrut * 137).padStart(8, '0')}@s.whatsapp.net`, nama: satu(NAMA), favorit: kode, bebas: 0, pernahPesan: false };
    pelanggan.push(c);
    return c;
  }

  // ---------- menyusun isi pesanan ----------
  function pilihanUntuk(id) {
    return toko.petaMenu.get(id).pilihan.map((d) => (d.nama === 'Rasa' ? (mungkin(0.65) ? 'Original' : 'Western') : satu(d.opsi).nama));
  }
  const sebutRasa = (x) => (x === 'Original' ? satu(['original', 'ori', 'yg ori']) : x === 'Western' ? satu(['western', 'yg western']) : x.toLowerCase());
  function jumlahUntuk(id) {
    if (toko.petaMenu.get(id).harga >= 65000) return mungkin(0.85) ? 1 : 2;
    return berbobot([[1, 54], [2, 28], [3, 11], [4, 5], [6, 2]])[0];
  }

  // Dari sapaan sampai ringkasan tampil. false kalau customer berhenti di tengah.
  async function susunPesanan(c, kode, { berhentiDi = null } = {}) {
    const lama = c.pernahPesan;
    const item = berbobot(UTAMA);
    const id = item[0];
    const qty = jumlahUntuk(id);
    const pilihan = pilihanUntuk(id);
    const bagian = ['A1', 'A2', 'A3'].includes(id) ? 'alacarte' : 'paket';
    const sebut = `${satu(item[2])}${pilihan.length ? ` ${pilihan.map(sebutRasa).join(' ')}` : ''} ${qty > 1 || mungkin(0.4) ? satu([`${qty}`, `${qty} ya`, `${qty} porsi`]) : ''}`.trim();
    const langsung = mungkin(lama ? 0.3 : 0.12);

    if (langsung) {
      // Semua disebut di satu pesan
      const perluNama = !lama;
      await chat(c, `${satu(['halo kak', 'kak', 'siang kak', 'min'])} mau pesen ${sebut}, ambil di ${satu(SEBUTAN_OUTLET[kode])}${perluNama ? ` atas nama ${c.nama}` : ''}`, [
        sekaligus(ubah(tambah(id, qty, pilihan)), panggil('pilih_outlet', { kode_outlet: kode }),
          ...(perluNama ? [panggil('simpan_nama', { nama: c.nama })] : []), panggil('tampilkan_ringkasan')),
      ]);
      return true;
    }

    await chat(c, satu(['halo kak', 'halo', 'p', 'kak mau pesen dong', 'assalamualaikum, mau order', 'siang kak bisa pesan?', 'min mau pesen ayam', 'mau order kak']), [
      ucap(`${lama ? `Halo Kak ${c.nama}! Senang ketemu lagi 👋` : 'Halo Kak! 👋 Selamat datang di Roscik.'}\n1. Paket\n2. Ala carte\n\nMau yang mana, Kak?`),
    ]);
    if (berhentiDi === 'sapaan') return false;
    await chat(c, bagian === 'paket' ? satu(['paket', 'paket dong', '1', 'liat paketnya kak']) : satu(['ala carte', 'alacarte', '2', 'ayamnya aja']), [
      daftarMenu(bagian, '', 'Mau yang mana, Kak?'),
    ]);
    if (berhentiDi === 'menu') return false;

    const sausSekali = [daftarMenu('saus', `Sip, ${qty}x ${namaMenu(id)} masuk ya.`, 'Mau sambalnya sekalian?')];
    if (pilihan.length && mungkin(0.3)) {
      await chat(c, `${satu(item[2])} ${qty}`, [ubah(tambah(id, qty)), ucap(pilihan.length > 1 ? 'Siap. Rasanya mau original atau western, dan minumnya Le Minerale atau Teh Pucuk?' : 'Siap Kak.\n1. Original\n2. Western\n\nRasanya mau yang mana?')]);
      await chat(c, pilihan.map(sebutRasa).join(' sama '), [ubah(tambah(id, qty, pilihan)), ...sausSekali]);
    } else {
      await chat(c, sebut, [ubah(tambah(id, qty, pilihan)), ...sausSekali]);
    }

    // Koreksi di tengah jalan
    if (mungkin(0.12)) {
      if (pilihan[0] && mungkin(0.5)) {
        const baru = pilihan[0] === 'Original' ? 'Western' : 'Original';
        await chat(c, satu([`eh yang tadi ganti ${baru.toLowerCase()} aja kak`, `maaf kak jadinya ${baru.toLowerCase()} ya`]), [
          ubah({ aksi: 'ganti_pilihan', baris: 1, pilihan: [baru] }), ucap(`Oke, aku ganti jadi ${baru} ya. Mau sambalnya sekalian?`),
        ]);
      } else {
        const jadi = qty + antara(1, 2);
        await chat(c, satu([`eh jadi ${jadi} aja kak`, `tambah deh, jadiin ${jadi}`]), [
          ubah({ aksi: 'ubah_jumlah', baris: 1, jumlah: jadi }), ucap(`Siap, aku ganti jadi ${jadi} ya. Mau sambalnya sekalian?`),
        ]);
      }
    }
    // Menu kedua
    if (bagian === 'alacarte' && mungkin(0.65)) {
      const n = berbobot(NASI);
      const banyak = antara(1, Math.max(2, qty));
      await chat(c, `tambah ${satu(n[2])} ${banyak} dong`, [ubah(tambah(n[0], banyak)), ucap(`Oke, ${banyak}x ${namaMenu(n[0])} masuk. Mau sambalnya sekalian?`)]);
    } else if (mungkin(0.1)) {
      const kedua = berbobot(UTAMA.filter((x) => x[0] !== id && x[0].startsWith('M')));
      const p2 = pilihanUntuk(kedua[0]);
      await chat(c, `sama ${satu(kedua[2])} ${p2.map(sebutRasa).join(' ')} 1`, [ubah(tambah(kedua[0], 1, p2)), ucap('Sip, itu juga masuk. Mau sambalnya sekalian?')]);
    }

    const sudahAdaMinum = /Plus/.test(namaMenu(id));
    const keMinum = sudahAdaMinum ? ucap('Oke Kak. Minumnya sudah termasuk paket ya, ada lagi?') : daftarMenu('minum', 'Oke Kak.', 'Mau minum sekalian?');
    if (mungkin(0.38)) {
      const s = berbobot(SAUS);
      const banyak = mungkin(0.7) ? 1 : 2;
      await chat(c, `${satu(s[2])} ${banyak}${satu(['', ' ya', ' deh'])}`, [ubah(tambah(s[0], banyak)), keMinum]);
    } else {
      await chat(c, satu(['ga usah', 'gausah kak', 'skip', 'ngga kak', 'tidak usah']), [keMinum]);
    }
    if (berhentiDi === 'minum') return false;

    const perluOutlet = !sesi(c.jid).outlet;
    const tanyaLanjut = ucap(perluOutlet ? 'Siap. Mau ambil di cabang mana, Kak?' : lama ? 'Siap. Ada lagi yang mau ditambah?' : 'Siap. Atas nama siapa, Kak?');
    if (!sudahAdaMinum && mungkin(0.3)) {
      const m = berbobot(MINUM);
      const banyak = antara(1, Math.max(1, Math.min(qty, 3)));
      await chat(c, `${satu(m[2])} ${banyak}`, [ubah(tambah(m[0], banyak)), tanyaLanjut]);
    } else {
      await chat(c, satu(['ga usah kak', 'udah itu aja', 'cukup', 'gausah, udah itu', 'itu aja kak']), [tanyaLanjut]);
    }

    if (perluOutlet) {
      if (lama) {
        await chat(c, satu(SEBUTAN_OUTLET[kode]), [sekaligus(panggil('pilih_outlet', { kode_outlet: kode }), panggil('tampilkan_ringkasan'))]);
        return true;
      }
      await chat(c, satu(SEBUTAN_OUTLET[kode]), [panggil('pilih_outlet', { kode_outlet: kode }), ucap('Oke Kak. Atas nama siapa?')]);
    } else if (lama) {
      await chat(c, satu(['ga ada', 'udah kak', 'itu aja']), [panggil('tampilkan_ringkasan')]);
      return true;
    }
    if (berhentiDi === 'nama') return false;

    const sebutNama = satu([c.nama, `atas nama ${c.nama}`, `an ${c.nama} kak`, `${c.nama} aja`]);
    const waktuLain = mungkin(0.18);
    const menit = Math.ceil((toko.jamTercepat() + antara(40, 110)) / 15) * 15;
    if (waktuLain && menit <= config.jam.lastOrder) {
      const hm = `${String(Math.floor(menit / 60)).padStart(2, '0')}:${String(menit % 60).padStart(2, '0')}`;
      await chat(c, `${sebutNama}, ambilnya jam ${hm.replace(':', '.')} ya`, [
        sekaligus(panggil('simpan_nama', { nama: c.nama }), panggil('atur_waktu', { jam: hm }), panggil('tampilkan_ringkasan')),
      ]);
    } else {
      await chat(c, sebutNama, [sekaligus(panggil('simpan_nama', { nama: c.nama }), panggil('tampilkan_ringkasan'))]);
    }
    return true;
  }

  async function bayar(c, metode) {
    const teks = metode === 'TUNAI' ? satu(['cash aja', 'cash kak', 'bayar di sana aja', 'tunai ya', 'cash di kasir']) : satu(['qr', 'qris aja', 'transfer kak', 'QR ya', 'tf aja']);
    const sebelum = pesananBaru(c.jid)?.id;
    await chat(c, teks, [panggil('buat_pesanan', { cara_bayar: metode === 'TUNAI' ? 'CASH' : 'QR' })]);
    const p = pesananBaru(c.jid);
    if (!p || p.id === sebelum) return null;
    c.pernahPesan = true;
    return p;
  }

  async function kirimBukti(c) {
    maju(antara(1, 9));
    await chat(c, '', [], { media: 'gambar', gambar: path.join(dirQr, 'bukti.jpg') });
    if (mungkin(0.1)) await chat(c, 'sudah transfer ya', []);
    else if (mungkin(0.12)) await chat(c, satu(['udah ya kak', 'done kak']), [ucap('Siap Kak, buktinya lagi dicek manager outlet ya 🙏')]);
  }

  // ---------- sesudah dibayar: manager menyiapkan, customer mengambil ----------
  async function selesaikan(c, id, w, { komplain = false } = {}) {
    let p = toko.pesanan(id);
    const kode = p.outlet;
    const telat = mungkin(w.lambat);
    maju(telat ? antara(30, 55) : antara(8, 18));
    if (telat) tugas();
    await manager(kode, `siap ${p.nomor}`);
    const jamAmbil = new Date(`${p.tanggal_ambil}T${p.jam_ambil.replace('.', ':')}:00+07:00`);
    if (jam < jamAmbil) jam = new Date(jamAmbil.getTime() + antara(-5, 15) * MENIT);
    else maju(antara(3, 25));
    if (mungkin(w.lambat * 0.5)) { // lupa menandai diambil sampai diingatkan
      maju(35);
      tugas();
      maju(antara(5, 30));
    }
    await manager(kode, `diambil ${p.nomor}`);
    p = toko.pesanan(id);
    if (p.status !== 'DIAMBIL') return;

    if (komplain) {
      maju(antara(15, 120));
      const isi = satu([
        'ayamnya agak gosong di bagian paha', 'sambalnya ketinggalan padahal udah dibayar', 'pesanan saya kurang 1 nasi', 'ayamnya kurang matang di dalam',
        'nunggunya lama banget padahal udah datang sesuai jam', 'dapet rasa original padahal pesennya western', 'ayamnya udah dingin pas diambil', 'minumnya ga dikasih',
        'sausnya tumpah di kantong', 'struk sama isinya ga sama', 'ayamnya ada bagian yang masih merah', 'sambal korek diganti sambal lain tanpa dikasih tau',
        'petugasnya bilang pesanan saya belum masuk padahal udah transfer',
      ]);
      await chat(c, `kak mau komplain, ${isi}`, [panggil('komplain', { isi })]);
      const k = db.prepare('SELECT * FROM komplain ORDER BY id DESC LIMIT 1').get();
      const baru = sekarang - jam < 36 * 60 * MENIT;
      if (k && (!baru || mungkin(0.4))) {
        maju(antara(10, 240));
        pusat.balasKomplain(k.id, satu([
          `Mohon maaf sekali Kak ${c.nama}. Sudah kami tegur outletnya, pesanan berikutnya kami beri tambahan sambal gratis ya.`,
          `Maaf ya Kak ${c.nama}, ini jadi evaluasi kami. Boleh datang lagi ke outlet untuk kami ganti.`,
          `Mohon maaf atas ketidaknyamanannya Kak. Tim kami akan hubungi outlet terkait.`,
        ]), 'web');
        maju(antara(5, 90));
        if (mungkin(0.7)) await chat(c, satu(['oke kak makasih responnya', 'baik, ditunggu ya', 'sip makasih']), [ucap('Sama-sama Kak, terima kasih sudah memberi tahu 🙏')]);
        if (!baru || mungkin(0.3)) pusat.tutupKomplain(k.id, 'web');
      }
      return;
    }

    if (mungkin(0.46) && sesi(c.jid).langkah === 'RATING') {
      maju(antara(8, 70));
      if (sesi(c.jid).langkah !== 'RATING') return;
      const nilai = berbobot([1, 2, 3, 4, 5].map((n, i) => [n, w.rating[i]]))[0];
      if (nilai >= 4) {
        await chat(c, satu([`${nilai}`, `${nilai} kak`, `${nilai} mantap`, `${nilai} enak banget ayamnya`, `${nilai}, sambelnya juara`, `${nilai} cepet pelayanannya`, '⭐'.repeat(nilai)]), []);
      } else {
        await chat(c, `${nilai}`, []);
        await chat(c, satu(['antrinya lama kak', 'ayamnya agak kering', 'sambalnya kurang banyak', 'udah dingin pas sampe rumah', 'pesanan sempet kelewat sama mbaknya',
          'nunggu 20 menit padahal udah sesuai jam', 'bumbunya kurang meresap hari ini', 'nasinya agak keras', 'kemasannya bocor kuahnya', 'kulitnya kurang garing',
          'porsinya terasa lebih kecil dari biasanya', 'parkirnya susah jadi ribet', 'sendoknya ga dikasih']), []);
      }
    } else if (mungkin(0.12)) {
      maju(antara(20, 90));
      toko.resetSesi(c.jid);
      await chat(c, satu(['makasih kak', 'udah diambil ya, makasih', 'enak kak makasih 🙏']), [ucap('Sama-sama Kak, ditunggu pesanan berikutnya 😊')]);
    }
  }

  async function lunasi(c, p, w) {
    const lama = antara(w.cek[0], w.cek[1]) + (mungkin(w.lambat * 0.6) ? antara(6, 15) : 0);
    for (let sisa = lama; sisa > 0; sisa -= 6) {
      maju(Math.min(6, sisa));
      // Pengingat pertama baru ada sesudah 5 menit
      if (lama >= 5) tugas();
    }
    await manager(p.outlet, `lunas ${p.nomor}`);
    return masihJalan(p).status === 'DIPROSES';
  }

  // ---------- skenario ----------
  const SKENARIO = {
    async pesan(c, kode, w, opsi = {}) {
      if (!await susunPesanan(c, kode)) return;
      if (mungkin(0.05)) await chat(c, satu(['bentar ya kak', 'sebentar aku tanya dulu']), [ucap('Siap Kak, santai aja 😊')]);
      const metode = mungkin(w.cash) ? 'TUNAI' : 'QR';
      const p = await bayar(c, metode);
      if (!p) return;
      if (metode === 'QR') await kirimBukti(c);
      else {
        const rencana = new Date(`${p.tanggal_ambil}T${p.jam_ambil.replace('.', ':')}:00+07:00`);
        if (rencana > jam) jam = new Date(rencana.getTime() - antara(8, 18) * MENIT);
      }
      if (!await lunasi(c, p, w)) return;
      await selesaikan(c, p.id, w, opsi);
    },

    async komplain(c, kode, w) {
      await SKENARIO.pesan(c, kode, w, { komplain: true });
    },

    async tinggalRingkasan(c, kode) {
      if (!await susunPesanan(c, kode)) return;
      if (mungkin(0.45)) await chat(c, satu(['bentar ya kak tanya suami dulu', 'ntar aku kabarin lagi ya', 'kayaknya nanti aja deh']), [ucap('Siap Kak, kabari aja kalau sudah mau lanjut 😊')]);
    },

    async tinggalTengah(c, kode) {
      await susunPesanan(c, kode, { berhentiDi: satu(['sapaan', 'menu', 'menu', 'minum', 'nama']) });
    },

    async tidakBayar(c, kode) {
      if (!await susunPesanan(c, kode)) return;
      const p = await bayar(c, 'QR');
      if (!p) return;
      maju(config.batasBayarMenit + 1);
      tugas();
      if (mungkin(0.2)) await chat(c, 'maaf kak tadi kelupaan', [ucap('Tidak apa-apa Kak. Mau aku bantu pesan lagi?')]);
    },

    async cashTidakDatang(c, kode) {
      if (!await susunPesanan(c, kode)) return;
      const p = await bayar(c, 'TUNAI');
      if (!p) return;
      const rencana = new Date(`${p.tanggal_ambil}T${p.jam_ambil.replace('.', ':')}:00+07:00`);
      jam = new Date(rencana.getTime() + (config.batasBayarMenit - 8) * MENIT);
      tugas();
      maju(12);
      tugas();
    },

    async batalCustomer(c, kode) {
      if (!await susunPesanan(c, kode)) return;
      const p = await bayar(c, mungkin(0.5) ? 'QR' : 'TUNAI');
      if (!p) return;
      maju(antara(2, 12));
      await chat(c, satu(['kak maaf batal aja ya', 'batalin pesanan tadi ya kak, ada urusan mendadak', 'ga jadi kak, batal ya']), [panggil('batalkan_pesanan')]);
    },

    async stokHabis(c, kode, w) {
      if (!await susunPesanan(c, kode)) return;
      const p = await bayar(c, 'QR');
      if (!p) return;
      await kirimBukti(c);
      if (!await lunasi(c, p, w)) return;
      maju(antara(3, 15));
      await manager(kode, `batal ${p.nomor} ${satu(['ayamnya ternyata habis', 'stok nasi kebuli habis', 'pemanggang bermasalah'])}`);
      if (mungkin(0.5)) await chat(c, satu(['yah, terus uangnya gimana kak?', 'refundnya gimana ya?']), [panggil('hubungi_kasir', { pesan: 'Customer menanyakan pengembalian uang' }), ucap('Sudah aku teruskan ke manager outlet ya Kak, uangnya akan dikembalikan 🙏')]);
      if (sekarang - jam > 30 * 60 * MENIT || mungkin(0.4)) {
        maju(antara(10, 90));
        await manager(kode, `refund ${p.nomor}`);
      }
    },

    async pindah(c, kode, w) {
      const tujuan = satu(outlet.filter((o) => o.kode !== kode)).kode;
      if (!await susunPesanan(c, kode)) return;
      const p = await bayar(c, 'QR');
      if (!p) return;
      await kirimBukti(c);
      if (!await lunasi(c, p, w)) return;
      await chat(c, `kak maaf aku salah pilih cabang, harusnya ${satu(SEBUTAN_OUTLET[tujuan])}`, [
        panggil('hubungi_kasir', { pesan: `Salah cabang, mestinya ${outlet.find((o) => o.kode === tujuan).nama}` }),
        ucap('Sudah aku teruskan ke manager outlet ya Kak, tunggu kabarnya sebentar.'),
      ]);
      maju(antara(2, 6));
      await manager(kode, `pindah ${p.nomor} ${tujuan}`);
      maju(antara(1, 4));
      await manager(tujuan, `terima ${kode} ${p.nomor}`);
      const baru = toko.pesanan(p.id);
      if (baru.outlet === tujuan) await selesaikan(c, p.id, WATAK[tujuan] || w);
    },

    async ubahSesudahJadi(c, kode, w) {
      if (!await susunPesanan(c, kode)) return;
      const p = await bayar(c, 'QR');
      if (!p) return;
      maju(antara(1, 5));
      const s = berbobot(SAUS);
      await chat(c, `eh kak bisa tambah ${satu(s[2])} 1 ga?`, [sekaligus(panggil('ubah_pesanan_dibuat'), ubah(tambah(s[0], 1)), panggil('tampilkan_ringkasan'))]);
      const baru = await bayar(c, 'QR');
      if (!baru) return;
      await kirimBukti(c);
      if (!await lunasi(c, baru, w)) return;
      await selesaikan(c, baru.id, w);
    },

    async hampers(c, kode, w) {
      const qty = antara(1, 3);
      const ambil = tambahHari(tanggal(jam), antara(3, 5));
      await chat(c, satu(['kak ada hampers ga?', 'mau tanya hampers kak']), [panggil('tampilkan_menu', { menu_id: ['HP1'], penutup: 'Mau pesan berapa, Kak?' })]);
      await chat(c, `${qty} ya buat tanggal ${Number(ambil.slice(8))}, jam 11, ambil di ${satu(SEBUTAN_OUTLET[kode])}${c.pernahPesan ? '' : `. an ${c.nama}`}`, [
        sekaligus(ubah(tambah('HP1', qty)), panggil('pilih_outlet', { kode_outlet: kode }), ...(c.pernahPesan ? [] : [panggil('simpan_nama', { nama: c.nama })]),
          panggil('atur_waktu', { tanggal: ambil, jam: '11:00' }), panggil('tampilkan_ringkasan')),
      ]);
      const p = await bayar(c, 'QR');
      if (!p) return;
      await kirimBukti(c);
      if (!await lunasi(c, p, w)) return;
      const waktuAmbil = new Date(`${p.tanggal_ambil}T10:20:00+07:00`);
      if (terlalu(new Date(waktuAmbil.getTime() + 2 * 60 * MENIT))) return; // masih terjadwal
      jam = waktuAmbil;
      await selesaikan(c, p.id, w);
    },

    async tanya(c, kode) {
      const o = outlet.find((x) => x.kode === kode);
      const topik = satu([
        ['kak buka sampe jam berapa?', ucap('Buka jam 10.00 sampai 22.00, Kak. Pre-order diterima sampai 21.30.')],
        ['cabangnya dimana aja ya?', ucap(`Cabang kami:\n${outlet.map((x, i) => `${i + 1}. ${x.nama}, ${x.area}`).join('\n')}\n\nKakak paling dekat yang mana?`)],
        ['kalo buat 4 orang enaknya paket apa?', panggil('tampilkan_menu', { menu_id: ['CB2', 'RB1', 'MK3'], pembuka: 'Ini yang pas buat ramean, Kak.', penutup: 'Ada yang cocok?' })],
        ['1 ekor berapaan kak?', panggil('tampilkan_menu', { menu_id: ['A3'], penutup: 'Mau sekalian dipesan?' })],
        ['bisa delivery ga kak?', ucap('Untuk sekarang pesan dulu di chat lalu diambil di outlet ya Kak. Mau aku bantu pesan?')],
        ['sambalnya ada apa aja?', daftarMenu('saus', '', 'Ada yang mau dicoba?')],
        ['ada promo ga min?', ucap('Aku belum punya info promo, Kak. Mau lihat menu paketnya?')],
        [`parkiran di ${o.area} luas ga?`, ucap('Aku belum punya info soal parkir, Kak. Mau aku tanyakan ke manager outletnya?')],
        ['ayamnya halal kan?', ucap('Info detailnya belum aku punya, Kak. Mau aku teruskan ke manager outlet?')],
        ['menunya apa aja kak', daftarMenu('paket', 'Ini paket kami, Kak.', 'Mau lihat yang mana?')],
      ]);
      await chat(c, topik[0], [topik[1]]);
      if (mungkin(0.55)) await chat(c, satu(['oke makasih kak', 'siap, nanti aku kabarin', 'oh gitu, makasih ya', 'ntar deh kak']), [ucap('Sama-sama Kak, ditunggu pesanannya ya 😊')]);
    },

    async luarJam(c) {
      await chat(c, satu(['kak masih bisa pesen?', 'halo masih buka?', 'mau pesen buat pagi ini bisa?']), [ucap('Pre-order diterima jam 10.00 sampai 21.30 ya Kak. Nanti chat lagi aja 🙏')]);
    },
  };

  const CAMPURAN = [['pesan', 610], ['tanya', 165], ['tinggalTengah', 100], ['tinggalRingkasan', 80], ['tidakBayar', 40], ['cashTidakDatang', 25],
    ['batalCustomer', 20], ['ubahSesudahJadi', 20], ['stokHabis', 9], ['pindah', 5], ['hampers', 7], ['luarJam', 12]];

  // ---------- jadwal seluruh percakapan, dikerjakan urut waktu ----------
  const hariIni = tanggal(sekarang);
  const jadwal = [];
  for (let i = hari - 1; i >= 0; i--) {
    const tgl = tambahHari(hariIni, -i);
    const hariKe = new Date(`${tgl}T12:00:00+07:00`).getUTCDay();
    const akhirPekan = hariKe === 6 || hariKe === 0 ? 1.4 : hariKe === 5 ? 1.2 : 1;
    const maju01 = (hari - 1 - i) / (hari - 1 || 1);
    for (const o of outlet) {
      const w = WATAK[o.kode] || WATAK.GDL;
      const banyak = Math.round(kepadatan * 1.3 * w.ramai * akhirPekan * (1 + w.tren * (maju01 - 0.5)) * (0.85 + acak() * 0.3));
      for (let n = 0; n < banyak; n++) {
        let jenis = berbobot(CAMPURAN)[0];
        if (jenis === 'pesan' && mungkin(w.komplain)) jenis = 'komplain';
        if ((jenis === 'tidakBayar' || jenis === 'stokHabis') && o.kode === 'RDS' && mungkin(0.6)) jenis = 'pesan';
        let menit = berbobot(JAM_RAMAI)[0] * 60 + antara(0, 59);
        if (jenis === 'luarJam') menit = mungkin(0.5) ? antara(7 * 60, 9 * 60 + 50) : antara(21 * 60 + 40, 23 * 60);
        const mulai = new Date(new Date(`${tgl}T00:00:00+07:00`).getTime() + menit * MENIT + antara(0, 59) * 1000);
        // Percakapan hari ini hanya yang seluruh kelanjutannya sudah sempat terjadi
        if (mulai > new Date(sekarang - 3 * 60 * MENIT)) continue;
        jadwal.push({ mulai, jenis, kode: o.kode, w });
      }
    }
  }
  jadwal.sort((a, b) => a.mulai - b.mulai);

  const asliLog = console.log;
  const asliWarn = console.warn;
  const asliError = console.error;
  const keluhan = [];
  const jejak = [];
  console.log = (...x) => jejak.push(x.join(' '));
  console.warn = (...x) => keluhan.push(x.join(' '));
  console.error = (...x) => keluhan.push(`${x.join(' ')} || ${terakhir} || ${jejak.slice(-3).join(' ;; ')}`);
  let sisaNaskah = 0;
  try {
    for (const j of jadwal) {
      jam = new Date(j.mulai);
      for (const o of outlet) toko.setOutletBuka(o.kode, true);
      const c = pilihPelanggan(j.kode, j.mulai.getTime());
      c.bebas = j.mulai.getTime() + 4 * 3600 * 1000;
      toko.resetSesi(c.jid);
      await SKENARIO[j.jenis](c, j.kode, j.w);
      if (antrean.length) {
        sisaNaskah += 1;
        antrean = [];
      }
    }
  } finally {
    console.log = asliLog;
    console.warn = asliWarn;
    console.error = asliError;
    fs.rmSync(dirQr, { recursive: true, force: true });
  }

  // Yang lama dianggap sudah dilihat pusat
  jam = new Date(sekarang);
  db.prepare('UPDATE peringatan SET dibaca_at = dibuat_at WHERE dibuat_at < ?').run(new Date(sekarang - 30 * 60 * MENIT).toISOString());
  db.prepare("UPDATE komplain SET gambar = NULL").run();

  return { db, jumlahPercakapan: jadwal.length, sisaNaskah, keluhan };
}

module.exports = { buatDataContoh, pengacak };
