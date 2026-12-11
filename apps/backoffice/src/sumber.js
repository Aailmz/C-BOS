// Menarik penjualan lunas dari database bot pemesanan dine-in (skema Kang Bawor), supaya stok, laba rugi,
// dan laporan di sini terisi. Penjualannya hanya dibaca; yang ditulis cuma tabel operators (simpanStaf, dari web).
// Pesanan di tabel kita adalah salinannya: kalau di sumber berubah (item habis, dibatalkan), salinannya mengikuti.
const crypto = require('crypto');
const Database = require('better-sqlite3');
const { JID_KASIR } = require('./toko');
const { normalisasiNomor } = require('./config');
const { buatStok } = require('./stok');
const { tanggal, menitHari, dariMenit, tambahHari } = require('./waktu');

// Perubahan sesudah lunas masih diperiksa sampai sekian hari
const HARI_PERIKSA = 7;

// Waktu di sumber: "YYYY-MM-DD HH:MM:SS" dalam UTC
const dariSumber = (s) => new Date(`${String(s).replace(' ', 'T')}Z`);
const keSumber = (d) => d.toISOString().slice(0, 19).replace('T', ' ');
// Kunjungan dan komplain di sumber memakai dua bentuk waktu: "YYYY-MM-DD HH:MM:SS" (UTC) dan ISO dengan akhiran Z
const waktuSumber = (s) => new Date(/(?:Z|[+-]\d\d:?\d\d)$/i.test(String(s)) ? String(s) : `${String(s).replace(' ', 'T')}Z`);
// Penilaian di sumber: 'RECOMMENDED' | 'TIDAK', atau angka 1-5 dari data lama (3 ke atas = recommended)
function rekomendasiDari(nilai) {
  const t = String(nilai ?? '').trim().toUpperCase();
  if (t === 'RECOMMENDED') return 1;
  if (t === 'TIDAK') return 0;
  return /^[1-5]$/.test(t) ? Number(t >= 3) : null;
}

function buatSumber(toko) {
  const { db, config } = toko;
  if (!config.sumber) return null;
  const stok = buatStok(toko);
  const { outlet } = config.sumber;

  // Menu kita dicocokkan lewat sku (diisi alat/impor_menu.js)
  const perSku = new Map(config.menu.item.filter((m) => m.sku).map((m) => [m.sku, m]));

  const baca = (kunci) => db.prepare('SELECT nilai FROM pengaturan WHERE kunci = ?').get(kunci)?.nilai || null;
  const simpan = (kunci, nilai) => db.prepare('INSERT OR REPLACE INTO pengaturan (kunci, nilai) VALUES (?, ?)').run(kunci, nilai);

  // Tanpa SUMBER_MULAI, yang ditarik mulai hari pertama disambungkan: pesanan uji coba lama tidak ikut
  function mulai() {
    if (config.sumber.mulai) return config.sumber.mulai;
    if (!baca('sumber_mulai')) simpan('sumber_mulai', toko.hariIni());
    return baca('sumber_mulai');
  }

  // Diambil dalam satu transaksi baca, supaya pesanan dan itemnya dari keadaan yang sama
  function ambil(sejak, dilacak) {
    const asal = new Database(config.sumber.db, { readonly: true, fileMustExist: true });
    try {
      return asal.transaction(() => {
        const lunas = asal.prepare("SELECT * FROM pesanan WHERE status = 'SELESAI' AND paid_at >= ? ORDER BY paid_at, id").all(sejak);
        const ada = new Set(lunas.map((p) => p.id));
        const satu = asal.prepare('SELECT * FROM pesanan WHERE id = ?');
        const lain = dilacak.filter((id) => !ada.has(id)).map((id) => satu.get(id)).filter(Boolean);
        const item = asal.prepare("SELECT * FROM pesanan_item WHERE pesanan_id = ? AND status_item = 'AKTIF' ORDER BY id");
        return [...lunas, ...lain].map((p) => ({ p, item: item.all(p.id) }));
      })();
    } finally {
      asal.close();
    }
  }

  // Penilaian (kunjungan) dan komplain dari sumber. Tabelnya tidak ada di bot pemesanan lama: dianggap kosong.
  // Penilaian ditempelkan ke pesanan lunas milik customer yang sama di kunjungan itu (yang terakhir dibayar);
  // tanpa pesanan lunas yang cocok, penilaian dilewati. Nomor dan nama customer tidak dibawa keluar.
  function ambilUlasan(sejak, batasAwal) {
    const asal = new Database(config.sumber.db, { readonly: true, fileMustExist: true });
    try {
      return asal.transaction(() => {
        const ada = (tabel) => !!asal.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(tabel);
        const hasil = { rating: [], komplain: [] };
        const kolomPesanan = new Set(asal.prepare('PRAGMA table_info(pesanan)').all().map((c) => c.name));
        if (!kolomPesanan.has('customer_jid')) return hasil;
        const lunas = asal.prepare("SELECT id, created_at, paid_at FROM pesanan WHERE customer_jid = ? AND status = 'SELESAI' AND paid_at IS NOT NULL");
        const dibuat = asal.prepare('SELECT id, created_at FROM pesanan WHERE id = ?');

        if (ada('kunjungan')) {
          const mundur = keSumber(new Date(dariSumber(sejak) - 86400000));
          const baris = asal.prepare("SELECT * FROM kunjungan WHERE rating IS NOT NULL AND TRIM(rating) != '' AND mulai_at >= ? ORDER BY id").all(mundur);
          for (const k of baris) {
            const rekomendasi = rekomendasiDari(k.rating);
            if (rekomendasi === null) continue;
            const mulaiMs = waktuSumber(k.mulai_at).getTime();
            const akhirMs = k.selesai_at ? waktuSumber(k.selesai_at).getTime() : mulaiMs + 12 * 3600000;
            const cocok = lunas.all(k.customer_jid)
              .map((p) => ({ ...p, ms: waktuSumber(p.paid_at).getTime() }))
              .filter((p) => p.ms >= mulaiMs - 5 * 60000 && p.ms <= akhirMs)
              .sort((a, b) => b.ms - a.ms || b.id - a.id)[0];
            if (!cocok) continue;
            const ulasan = String(k.alasan || '').trim().slice(0, 500);
            hasil.rating.push({ pesanan: { id: cocok.id, dibuat: cocok.created_at || '' }, rekomendasi, ulasan: ulasan || null, waktu: waktuSumber(k.selesai_at || k.mulai_at) });
          }
        }

        if (ada('komplain_customer')) {
          for (const k of asal.prepare('SELECT * FROM komplain_customer WHERE created_at >= ? ORDER BY id').all(batasAwal)) {
            const p = k.pesanan_id ? dibuat.get(k.pesanan_id) : null;
            hasil.komplain.push({
              id: k.id, dibuat: k.created_at, meja: k.nomor_meja, teks: String(k.teks).slice(0, 1000), catatan: k.catatan_manager ? String(k.catatan_manager).slice(0, 1000) : null,
              pesanan: p ? { id: p.id, dibuat: p.created_at || '' } : null,
              masuk: waktuSumber(k.created_at), selesai: k.selesai_at ? waktuSumber(k.selesai_at) : null,
            });
          }
        }
        return hasil;
      })();
    } finally {
      asal.close();
    }
  }

  const pesananKita = (p) => (p ? db.prepare('SELECT pesanan_id FROM impor_pesanan WHERE sumber_id = ? AND sumber_dibuat = ?').get(p.id, p.dibuat)?.pesanan_id || null : null);

  // Dijalankan sesudah pesanannya ditarik, di transaksi yang sama
  function tulisUlasan({ rating, komplain }) {
    const hasil = { rating: 0, komplain: 0 };
    for (const r of rating) {
      const id = pesananKita(r.pesanan);
      if (!id) continue;
      const dibuat = r.waktu.toISOString();
      const ubah = db.prepare(`INSERT INTO rating (pesanan_id, outlet, jid, rekomendasi, ulasan, dibuat_at, tanggal) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (pesanan_id) DO UPDATE SET rekomendasi = excluded.rekomendasi, ulasan = excluded.ulasan
        WHERE rating.rekomendasi != excluded.rekomendasi OR COALESCE(rating.ulasan, '') != COALESCE(excluded.ulasan, '')`)
        .run(id, outlet, JID_KASIR, r.rekomendasi, r.ulasan, dibuat, tanggal(r.waktu));
      hasil.rating += ubah.changes;
    }
    for (const k of komplain) {
      const pesananId = pesananKita(k.pesanan);
      const selesai = k.selesai ? k.selesai.toISOString() : null;
      const sidik = JSON.stringify([k.teks, selesai, pesananId, k.catatan]);
      const lama = db.prepare('SELECT komplain_id, sidik FROM impor_komplain WHERE sumber_id = ? AND sumber_dibuat = ?').get(k.id, k.dibuat);
      if (!lama) {
        const id = db.prepare('INSERT INTO komplain (jid, nama, outlet, pesanan_id, teks, dibuat_at, tanggal, selesai_at, catatan) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(JID_KASIR, k.meja ? `Meja ${k.meja}` : 'Tanpa meja', outlet, pesananId, k.teks, k.masuk.toISOString(), tanggal(k.masuk), selesai, k.catatan).lastInsertRowid;
        db.prepare('INSERT INTO impor_komplain (sumber_id, sumber_dibuat, komplain_id, sidik) VALUES (?, ?, ?, ?)').run(k.id, k.dibuat, id, sidik);
        hasil.komplain += 1;
      } else if (lama.sidik !== sidik) {
        db.prepare('UPDATE komplain SET teks = ?, selesai_at = ?, pesanan_id = ?, catatan = ? WHERE id = ?').run(k.teks, selesai, pesananId, k.catatan, lama.komplain_id);
        db.prepare('UPDATE impor_komplain SET sidik = ? WHERE sumber_id = ? AND sumber_dibuat = ?').run(sidik, k.id, k.dibuat);
        hasil.komplain += 1;
      }
    }
    return hasil;
  }

  // Bentuk salinan dari satu pesanan sumber. null = tidak dihitung sebagai penjualan (belum/tidak lunas, kosong).
  function salinan({ p, item }) {
    if (p.status !== 'SELESAI' || !p.paid_at) return null;
    const baris = item.filter((i) => i.qty > 0).map((i) => {
      const sku = i.varian_sku || i.menu_id;
      const m = perSku.get(sku);
      return { menu_id: m?.id || sku, nama: m?.nama || i.nama_snapshot || sku, harga: i.harga_satuan_snapshot || 0, qty: i.qty, asing: m ? null : i.nama_snapshot || sku };
    });
    if (!baris.length) return null;
    const subtotal = p.subtotal ?? baris.reduce((s, b) => s + b.harga * b.qty, 0);
    // grand_total dihitung ulang kalau ada item yang dibatalkan sesudah lunas (uangnya dikembalikan),
    // sedangkan total_dibayar tidak. Yang lama sekali hanya punya total_dibayar.
    const total = p.grand_total ?? (p.total_dibayar || subtotal);
    return { baris, subtotal, total, pajak: Math.max(0, total - subtotal), dibayar: dariSumber(p.paid_at) };
  }

  function nomorKosong(tgl, usul) {
    const dipakai = db.prepare('SELECT 1 FROM pesanan WHERE tanggal = ? AND outlet = ? AND nomor = ?').get(tgl, outlet, usul);
    return dipakai ? db.prepare('SELECT MAX(nomor) + 1 AS n FROM pesanan WHERE tanggal = ? AND outlet = ?').get(tgl, outlet).n : usul;
  }

  const tulisItem = (id, baris) => {
    for (const b of baris) db.prepare('INSERT INTO pesanan_item (pesanan_id, menu_id, nama, harga, qty) VALUES (?, ?, ?, ?, ?)').run(id, b.menu_id, b.nama, b.harga, b.qty);
  };

  function tambah(p, s) {
    const tgl = tanggal(s.dibayar);
    const lunas = s.dibayar.toISOString();
    const dibuat = p.created_at ? dariSumber(p.created_at).toISOString() : lunas;
    // Nama customer sengaja tidak disalin
    const nama = p.nomor_meja ? `Meja ${p.nomor_meja}` : 'Tanpa meja';
    const id = db.prepare(`INSERT INTO pesanan (tanggal, tanggal_ambil, outlet, nomor, jid, nama, status, jam_ambil, subtotal, pajak, total, dibuat_at, lunas_at, diambil_at, metode, kanal)
      VALUES (?, ?, ?, ?, ?, ?, 'DIAMBIL', ?, ?, ?, ?, ?, ?, ?, 'WAITER', 'KASIR')`)
      .run(tgl, tgl, outlet, nomorKosong(tgl, p.no_harian || p.id), JID_KASIR, nama, dariMenit(menitHari(s.dibayar)), s.subtotal, s.pajak, s.total, dibuat, lunas, lunas).lastInsertRowid;
    tulisItem(id, s.baris);
    db.prepare("INSERT INTO log_aksi (waktu, aktor, aksi, pesanan_id, detail) VALUES (?, 'sumber', 'LUNAS', ?, ?)").run(lunas, id, String(s.total));
    return id;
  }

  function ubah(id, s) {
    if (!s) {
      // Pemakaian bahannya dikembalikan oleh catatPemakaian
      db.prepare("UPDATE pesanan SET status = 'BATAL', batal_alasan = 'dibatalkan di sistem pemesanan' WHERE id = ?").run(id);
      return;
    }
    // Isi berubah: kembalikan pemakaian lama, lalu dipotong ulang dari isi yang baru
    stok.ulangPemakaian(id);
    db.prepare('DELETE FROM pesanan_item WHERE pesanan_id = ?').run(id);
    tulisItem(id, s.baris);
    db.prepare("UPDATE pesanan SET status = 'DIAMBIL', batal_alasan = NULL, subtotal = ?, pajak = ?, total = ? WHERE id = ?").run(s.subtotal, s.pajak, s.total, id);
  }

  const sidikDari = (s) => (s ? JSON.stringify([s.subtotal, s.total, s.baris.map((b) => [b.menu_id, b.harga, b.qty])]) : '');

  function tarik() {
    const awal = mulai();
    // 00:00 WIB hari mulai = 17:00 UTC hari sebelumnya
    const batasAwal = `${tambahHari(awal, -1)} 17:00:00`;
    // Dihitung dari tarikan terakhir yang berhasil, supaya server yang sempat mati tidak melewatkan penjualan
    const terakhir = baca('sumber_terakhir');
    const mundur = terakhir ? keSumber(new Date(new Date(terakhir) - HARI_PERIKSA * 86400000)) : batasAwal;
    const sejak = mundur > batasAwal ? mundur : batasAwal;
    const dilacak = db.prepare('SELECT sumber_id FROM impor_pesanan WHERE dibayar >= ?').all(sejak).map((x) => x.sumber_id);

    const data = ambil(sejak, dilacak);
    const ulasan = ambilUlasan(sejak, batasAwal);
    const hasil = { baru: 0, berubah: 0, rating: 0, komplain: 0, asing: new Set() };
    db.transaction(() => {
      for (const d of data) {
        // created_at ikut jadi kunci: database sumber yang dibuat ulang memakai id yang sama dari awal
        const lama = db.prepare('SELECT * FROM impor_pesanan WHERE sumber_id = ? AND sumber_dibuat = ?').get(d.p.id, d.p.created_at || '');
        const s = salinan(d);
        const sidik = sidikDari(s);
        if (!lama) {
          if (!s) continue;
          const id = tambah(d.p, s);
          db.prepare('INSERT INTO impor_pesanan (sumber_id, sumber_dibuat, pesanan_id, dibayar, sidik) VALUES (?, ?, ?, ?, ?)')
            .run(d.p.id, d.p.created_at || '', id, d.p.paid_at, sidik);
          hasil.baru += 1;
        } else if (lama.sidik !== sidik) {
          ubah(lama.pesanan_id, s);
          db.prepare('UPDATE impor_pesanan SET sidik = ? WHERE pesanan_id = ?').run(sidik, lama.pesanan_id);
          hasil.berubah += 1;
        } else continue;
        for (const b of s?.baris || []) if (b.asing) hasil.asing.add(b.asing);
      }
      const u = tulisUlasan(ulasan);
      hasil.rating = u.rating;
      hasil.komplain = u.komplain;
      simpan('sumber_terakhir', toko.iso());
    })();
    return hasil;
  }

  // Dipanggil tiap menit. Sumber yang tidak bisa dibaca tidak boleh mengganggu tugas lain.
  let galat = null;
  function jalankan() {
    try {
      const h = tarik();
      if (galat) console.log('Sumber penjualan bisa dibaca lagi.');
      galat = null;
      if (h.asing.size) console.warn(`⚠️  Menu di sumber penjualan yang belum ada di menu.json: ${[...h.asing].join(', ')}. Jalankan alat/impor_menu.js lagi.`);
      return h;
    } catch (err) {
      if (err.message !== galat) console.error(`❌ Sumber penjualan ${config.sumber.db}:`, err.message);
      galat = err.message;
      return null;
    }
  }

  // Format nomor untuk tampilan edit: 62812...@s.whatsapp.net -> 0812... (ditambah nama kalau ada)
  const formatStaf = (row) => {
    const num = String(row.jid || '').split('@')[0].replace(/^62/, '0');
    return row.nama ? `${num} ${row.nama}` : num;
  };

  // Isi tabel operators; tabel lama tanpa kolom role dianggap kasir semua
  function barisStaf(asal) {
    const adaRole = asal.prepare('PRAGMA table_info(operators)').all().some((c) => c.name === 'role');
    return asal.prepare(`SELECT jid, nama, is_utama, ${adaRole ? "COALESCE(role, 'kasir')" : "'kasir'"} AS role
      FROM operators ORDER BY is_utama DESC, created_at ASC`).all();
  }

  // Sidik isi daftar staf. Form web membawanya, supaya simpanan dari halaman yang sudah lama dibuka tidak
  // menimpa perubahan sesudahnya (dari tab web lain, atau kasir yang ditambah lewat WhatsApp bot pemesanan).
  const versiStaf = (rows) => crypto.createHash('sha1')
    .update(JSON.stringify(rows.map((r) => [r.jid, r.nama || '', r.is_utama ? 1 : 0, r.role]).sort((a, b) => a[0].localeCompare(b[0]))))
    .digest('hex').slice(0, 16);

  // Baca daftar operator (kasir & dapur) dari database bot pemesanan
  function bacaStaf() {
    let asal;
    try {
      asal = new Database(config.sumber.db, { readonly: true, fileMustExist: true, timeout: 5000 });
      const adaTabel = asal.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'operators'").get();
      if (!adaTabel) return { kasir: [], dapur: [], manager: [], versi: versiStaf([]) };
      const rows = barisStaf(asal);
      return {
        kasir: rows.filter((r) => r.role !== 'dapur' && r.role !== 'manager').map(formatStaf),
        dapur: rows.filter((r) => r.role === 'dapur').map(formatStaf),
        manager: rows.filter((r) => r.role === 'manager').map(formatStaf),
        versi: versiStaf(rows),
      };
    } catch (err) {
      return { kasir: [], dapur: [], manager: [], galat: err.message };
    } finally {
      if (asal) asal.close();
    }
  }

  // Parse teks satu staf per baris: "081234567890" atau "081234567890 Budi"
  function parseDaftarStaf(teks, label) {
    const daftar = [];
    const galat = [];
    const baris = String(teks || '').split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
    for (const b of baris) {
      const m = /^(\+?[\d\-]{9,20})(?:\s+(.+))?$/.exec(b);
      const nomor = m && normalisasiNomor(m[1]);
      if (!nomor || nomor.length < 10 || nomor.length > 15) {
        galat.push(`Nomor ${label} tidak valid: "${b}"`);
        continue;
      }
      const nama = m[2] ? m[2].trim().slice(0, 60) : null;
      daftar.push({ jid: `${nomor}@s.whatsapp.net`, nomor, nama });
    }
    return { daftar, galat };
  }

  // Simpan daftar Kasir & Dapur ke tabel operators di database bot pemesanan (langsung berlaku tanpa restart bot).
  // Satu-satunya tulisan ke database itu. Hanya baris yang berubah yang disentuh, jadi tanggal daftar staf lama
  // tetap. versi = dari bacaStaf() saat form dibuka; kalau isinya sudah berubah sejak itu, simpanan ditolak.
  // managerTeks = null: daftar manager (kepala cabang) tidak diubah
  function simpanStaf({ kasirTeks = '', dapurTeks = '', managerTeks = null, versi = null }) {
    const k = parseDaftarStaf(kasirTeks, 'kasir');
    const d = parseDaftarStaf(dapurTeks, 'dapur');
    const m = managerTeks === null ? { daftar: [], galat: [] } : parseDaftarStaf(managerTeks, 'manager');
    const galat = [...k.galat, ...d.galat, ...m.galat];
    if (k.daftar.length === 0) galat.push('Minimal harus ada 1 nomor kasir.');
    const terlihat = new Set();
    for (const item of [...k.daftar, ...d.daftar, ...m.daftar]) {
      if (terlihat.has(item.nomor)) galat.push(`Nomor dobel (tidak boleh masuk dua kali atau merangkap kasir, dapur, dan manager): 0${item.nomor.slice(2)}`);
      terlihat.add(item.nomor);
    }
    if (galat.length > 0) return { galat };

    let asal;
    try {
      asal = new Database(config.sumber.db, { fileMustExist: true, timeout: 5000 });
      const adaRole = asal.prepare('PRAGMA table_info(operators)').all().some((c) => c.name === 'role');
      if (!adaRole) asal.exec("ALTER TABLE operators ADD COLUMN role TEXT DEFAULT 'kasir'");
      // IMMEDIATE: kunci tulis diambil di awal, supaya pengecekan versi dan perubahannya tidak disela bot pemesanan
      const basi = asal.transaction(() => {
        const lama = barisStaf(asal);
        if (versi && versi !== versiStaf(lama)) return true;
        const managerLama = lama.filter((r) => r.role === 'manager').map((r) => ({ jid: r.jid, nama: r.nama, nomor: r.jid.split('@')[0] }));
        const baru = [
          ...k.daftar.map((item, idx) => ({ ...item, utama: idx === 0 ? 1 : 0, role: 'kasir' })),
          ...d.daftar.map((item) => ({ ...item, utama: 0, role: 'dapur' })),
          ...(managerTeks === null ? managerLama : m.daftar).map((item) => ({ ...item, utama: 0, role: 'manager' })),
        ];
        // Nomor manager yang tidak diubah tidak boleh bentrok dengan kasir atau dapur yang baru diketik
        const dobel = managerTeks === null ? managerLama.find((x) => [...k.daftar, ...d.daftar].some((y) => y.jid === x.jid)) : null;
        if (dobel) return { dobel: dobel.nomor };
        const dipakai = new Set(baru.map((x) => x.jid));
        const hapus = asal.prepare('DELETE FROM operators WHERE jid = ?');
        for (const r of lama) if (!dipakai.has(r.jid)) hapus.run(r.jid);
        const ada = new Set(lama.map((r) => r.jid));
        const ubah = asal.prepare('UPDATE operators SET nama = ?, is_utama = ?, role = ? WHERE jid = ?');
        const tambah = asal.prepare('INSERT INTO operators (jid, nama, is_utama, role) VALUES (?, ?, ?, ?)');
        for (const x of baru) {
          if (ada.has(x.jid)) ubah.run(x.nama, x.utama, x.role, x.jid);
          else tambah.run(x.jid, x.nama, x.utama, x.role);
        }
        return false;
      }).immediate();
      if (basi && basi.dobel) return { galat: [`Nomor dobel: 0${basi.dobel.slice(2)} sudah terdaftar sebagai manager.`] };
      if (basi) {
        return { galat: ['Daftar kasir & dapur sudah berubah sejak halaman ini dibuka (dari tab lain atau lewat WhatsApp). Muat ulang halaman, lalu ulangi perubahannya.'] };
      }
      return { ok: true, kasir: k.daftar.length, dapur: d.daftar.length, manager: managerTeks === null ? undefined : m.daftar.length };
    } catch (err) {
      return { galat: [`Gagal menyimpan ke database bot pemesanan: ${err.message}`] };
    } finally {
      if (asal) asal.close();
    }
  }

  return { jalankan, tarik, terakhir: () => baca('sumber_terakhir'), galat: () => galat, bacaStaf, simpanStaf };
}

module.exports = { buatSumber };
