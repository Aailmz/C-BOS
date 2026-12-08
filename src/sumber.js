// Menarik penjualan lunas dari database bot pemesanan dine-in (skema Kang Bawor), supaya stok, laba rugi,
// dan laporan di sini terisi. Database itu hanya dibaca. Pesanan di tabel kita adalah salinannya:
// kalau di sumber berubah (item habis, dibatalkan), salinannya mengikuti.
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
    const hasil = { baru: 0, berubah: 0, asing: new Set() };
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

  // Baca daftar operator (kasir & dapur) dari database bot pemesanan
  function bacaStaf() {
    let asal;
    try {
      asal = new Database(config.sumber.db, { readonly: true, fileMustExist: true, timeout: 5000 });
      const adaTabel = asal.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'operators'").get();
      if (!adaTabel) return { kasir: [], dapur: [] };
      const adaRole = asal.prepare('PRAGMA table_info(operators)').all().some((c) => c.name === 'role');
      const rows = asal.prepare(`SELECT jid, nama, is_utama${adaRole ? ', role' : ''} FROM operators ORDER BY is_utama DESC, created_at ASC`).all();
      const kasir = [];
      const dapur = [];
      for (const r of rows) {
        if ((adaRole ? r.role : 'kasir') === 'dapur') dapur.push(formatStaf(r));
        else kasir.push(formatStaf(r));
      }
      return { kasir, dapur };
    } catch (err) {
      return { kasir: [], dapur: [], galat: err.message };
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

  // Simpan daftar Kasir & Dapur ke tabel operators di database bot pemesanan (langsung berlaku tanpa restart bot)
  function simpanStaf({ kasirTeks = '', dapurTeks = '' }) {
    const k = parseDaftarStaf(kasirTeks, 'kasir');
    const d = parseDaftarStaf(dapurTeks, 'dapur');
    const galat = [...k.galat, ...d.galat];
    if (k.daftar.length === 0) galat.push('Minimal harus ada 1 nomor kasir.');
    const terlihat = new Set();
    for (const item of [...k.daftar, ...d.daftar]) {
      if (terlihat.has(item.nomor)) galat.push(`Nomor dobel (tidak boleh masuk dua kali atau di kasir sekaligus dapur): 0${item.nomor.slice(2)}`);
      terlihat.add(item.nomor);
    }
    if (galat.length > 0) return { galat };

    let asal;
    try {
      asal = new Database(config.sumber.db, { fileMustExist: true, timeout: 5000 });
      const adaRole = asal.prepare('PRAGMA table_info(operators)').all().some((c) => c.name === 'role');
      if (!adaRole) asal.exec("ALTER TABLE operators ADD COLUMN role TEXT DEFAULT 'kasir'");
      asal.transaction(() => {
        asal.prepare('DELETE FROM operators').run();
        const ins = asal.prepare('INSERT INTO operators (jid, nama, is_utama, role) VALUES (?, ?, ?, ?)');
        k.daftar.forEach((item, idx) => ins.run(item.jid, item.nama, idx === 0 ? 1 : 0, 'kasir'));
        d.daftar.forEach((item) => ins.run(item.jid, item.nama, 0, 'dapur'));
      })();
      return { ok: true, kasir: k.daftar.length, dapur: d.daftar.length };
    } catch (err) {
      return { galat: [`Gagal menyimpan ke database bot pemesanan: ${err.message}`] };
    } finally {
      if (asal) asal.close();
    }
  }

  return { jalankan, tarik, terakhir: () => baca('sumber_terakhir'), galat: () => galat, bacaStaf, simpanStaf };
}

module.exports = { buatSumber };
