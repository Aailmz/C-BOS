// Stok bahan per outlet. Semua perubahan dicatat sebagai mutasi dan stok adalah jumlahnya.
// Pemakaian dipotong dari resep untuk pesanan lunas yang hari ambilnya sudah tiba.
const { rp } = require('./toko');
const { bacaNominal } = require('./biaya');
const { tambahHari } = require('./waktu');

const MAKS_JUMLAH = 10000000;
// Bahan tanpa batas minimum dianggap menipis kalau tinggal cukup sekian hari, dari rata-rata sekian hari jualan terakhir
const HARI_CUKUP = 2;
const HARI_RATA = 7;
const bulat = (n) => Math.round(n * 1000) / 1000;
const fmtJumlah = (n) => Number(bulat(n)).toLocaleString('id-ID', { maximumFractionDigits: 3 });

// "2", "2,5", "0.25", "1.500" (seribu lima ratus). null kalau bukan angka.
function bacaJumlah(teks) {
  const t = String(teks ?? '').trim();
  let angka = null;
  if (/^[1-9]\d{0,2}(\.\d{3})+(,\d{1,3})?$/.test(t)) angka = Number(t.replace(/\./g, '').replace(',', '.'));
  else if (/^\d+([.,]\d{1,3})?$/.test(t)) angka = Number(t.replace(',', '.'));
  return angka !== null && angka <= MAKS_JUMLAH ? angka : null;
}

function buatStok(toko) {
  const { db, config, petaMenu, petaOutlet } = toko;
  const namaOutlet = (k) => petaOutlet.get(k)?.nama || k;

  const bahan = (id) => db.prepare('SELECT * FROM bahan WHERE id = ?').get(id);
  const daftarBahan = ({ semua = false } = {}) => db.prepare(`SELECT * FROM bahan ${semua ? '' : 'WHERE aktif = 1'} ORDER BY id`).all();

  // ---------- resep ----------
  const kunciResep = (m) => [
    { kunci: m.id, label: 'Selalu dipakai' },
    ...m.pilihan.flatMap((d) => d.opsi.map((o) => ({ kunci: `${m.id}:${o.nama}`, label: `Tambahan kalau ${d.nama.toLowerCase()} ${o.nama}` }))),
  ];
  const isiResep = (kunci) => db.prepare('SELECT * FROM resep WHERE kunci = ? ORDER BY bahan_id').all(kunci);

  // Isi pertama dari data/resep.json, hanya selagi belum ada bahan sama sekali
  function siapkanAwal() {
    const awal = config.resepAwal;
    if (!awal || db.prepare('SELECT 1 FROM bahan LIMIT 1').get()) return;
    db.transaction(() => {
      const id = new Map();
      for (const b of awal.bahan) {
        id.set(b.nama, db.prepare('INSERT INTO bahan (nama, satuan, harga) VALUES (?, ?, ?)').run(b.nama, b.satuan, b.harga).lastInsertRowid);
      }
      const sah = new Set(config.menu.item.flatMap((m) => kunciResep(m).map((k) => k.kunci)));
      for (const [kunci, isi] of Object.entries(awal.resep)) {
        if (!sah.has(kunci)) continue;
        for (const [nama, qty] of Object.entries(isi)) {
          if (!id.has(nama)) throw new Error(`resep.json ${kunci}: bahan "${nama}" tidak ada`);
          db.prepare('INSERT INTO resep (kunci, bahan_id, qty) VALUES (?, ?, ?)').run(kunci, id.get(nama), qty);
        }
      }
      if (awal.contoh) db.prepare("INSERT OR REPLACE INTO pengaturan (kunci, nilai) VALUES ('resep_contoh', '1')").run();
    })();
  }
  const resepContoh = () => !!db.prepare("SELECT 1 FROM pengaturan WHERE kunci = 'resep_contoh'").get();
  const tandaiResepAsli = () => db.prepare("DELETE FROM pengaturan WHERE kunci = 'resep_contoh'").run();

  // Mengganti seluruh resep satu menu. baris: [{ kunci, bahanId, qty }]
  function simpanResep(menuId, baris) {
    const m = petaMenu.get(menuId);
    if (!m) return 'Menu tidak ada.';
    const sah = kunciResep(m).map((k) => k.kunci);
    const gabung = new Map();
    for (const { kunci, bahanId, qty } of baris) {
      if (!sah.includes(kunci) || !bahan(bahanId)) return 'Ada bahan yang belum dipilih.';
      const jumlah = bacaJumlah(qty);
      if (!jumlah) return `Takaran ${bahan(bahanId).nama} harus angka lebih dari 0.`;
      const k = `${kunci}\n${bahanId}`;
      gabung.set(k, { kunci, bahanId, jumlah: (gabung.get(k)?.jumlah || 0) + jumlah });
    }
    db.transaction(() => {
      for (const k of sah) db.prepare('DELETE FROM resep WHERE kunci = ?').run(k);
      for (const x of gabung.values()) db.prepare('INSERT INTO resep (kunci, bahan_id, qty) VALUES (?, ?, ?)').run(x.kunci, x.bahanId, bulat(x.jumlah));
    })();
    toko.catat('web', 'UBAH_RESEP', null, menuId);
    return null;
  }

  // Perkiraan modal satu porsi. Untuk pilihan (rasa, minuman) dipakai rata-rata opsinya.
  function modalMenu() {
    const harga = new Map(daftarBahan({ semua: true }).map((b) => [b.id, b.harga]));
    const nilai = (kunci) => isiResep(kunci).reduce((s, r) => s + r.qty * harga.get(r.bahan_id), 0);
    return config.menu.item.map((m) => ({
      m,
      adaResep: isiResep(m.id).length > 0,
      modal: Math.round(nilai(m.id) + m.pilihan.reduce((s, d) => s + d.opsi.reduce((t, o) => t + nilai(`${m.id}:${o.nama}`), 0) / d.opsi.length, 0)),
    }));
  }

  // rows: [{ id (kosong = baru), nama, satuan, harga, minimum, aktif }]
  function simpanBahan(rows) {
    const bersih = (x, maks) => String(x || '').replace(/\s+/g, ' ').trim().slice(0, maks);
    const galat = [];
    try {
      db.transaction(() => {
        for (const r of rows) {
          const nama = bersih(r.nama, 40);
          const satuan = bersih(r.satuan, 12);
          const angkaAtauNol = (x) => (String(x || '').trim() === '' ? 0 : bacaJumlah(x));
          const harga = angkaAtauNol(r.harga);
          const minimum = angkaAtauNol(r.minimum);
          if (!r.id && !nama && !satuan) continue;
          if (!nama || !satuan) galat.push(`Nama dan satuan ${nama || 'bahan'} harus diisi.`);
          else if (harga === null) galat.push(`Harga ${nama} harus angka.`);
          else if (minimum === null) galat.push(`Minimum ${nama} harus angka, atau dikosongkan.`);
          else if (r.id) db.prepare('UPDATE bahan SET nama = ?, satuan = ?, harga = ?, minimum = ?, aktif = ? WHERE id = ?').run(nama, satuan, harga, minimum, r.aktif ? 1 : 0, r.id);
          else db.prepare('INSERT INTO bahan (nama, satuan, harga, minimum) VALUES (?, ?, ?, ?)').run(nama, satuan, harga, minimum);
        }
        if (galat.length) throw new Error('batal');
      })();
    } catch (err) {
      if (/UNIQUE/.test(err.message)) galat.push('Ada nama bahan yang dobel.');
      else if (err.message !== 'batal') throw err;
    }
    if (!galat.length) toko.catat('web', 'UBAH_BAHAN');
    return galat.length ? galat : null;
  }

  // ---------- mutasi ----------
  const tulis = ({ outlet, bahanId, jenis, qty, harga, pesananId = null, catatan = null, foto = null, oleh, tanggal }) => db.prepare(`
    INSERT INTO mutasi_bahan (outlet, bahan_id, jenis, qty, harga, pesanan_id, catatan, foto, oleh, tanggal, dibuat_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(outlet, bahanId, jenis, bulat(qty), harga, pesananId, catatan, foto, oleh, tanggal || toko.hariIni(), toko.iso());

  const stokSistem = (outlet, bahanId) => db.prepare('SELECT COALESCE(SUM(qty), 0) AS n FROM mutasi_bahan WHERE outlet = ? AND bahan_id = ?').get(outlet, bahanId).n;

  // Aman dipanggil kapan saja: tiap pesanan hanya dipotong sekali
  const catatPemakaian = db.transaction(() => {
    // Dibatalkan atau dipindah outlet sesudah dipotong: kembalikan dulu
    const balik = db.prepare(`SELECT p.id, p.status, m.outlet, m.bahan_id, m.tanggal, SUM(m.qty) AS qty, MAX(m.harga) AS harga
      FROM pesanan p JOIN mutasi_bahan m ON m.pesanan_id = p.id AND m.jenis = 'PAKAI'
      WHERE p.bahan_dicatat = 1 AND (p.status = 'BATAL' OR m.outlet <> p.outlet)
      GROUP BY p.id, m.outlet, m.bahan_id HAVING ABS(SUM(m.qty)) > 0.0001`).all();
    for (const x of balik) {
      tulis({ outlet: x.outlet, bahanId: x.bahan_id, jenis: 'PAKAI', qty: -x.qty, harga: x.harga, pesananId: x.id, oleh: 'sistem', tanggal: x.tanggal });
      db.prepare('UPDATE pesanan SET bahan_dicatat = ? WHERE id = ?').run(x.status === 'BATAL' ? 2 : 0, x.id);
    }

    const baru = db.prepare(`SELECT id, outlet, tanggal_ambil FROM pesanan
      WHERE bahan_dicatat = 0 AND lunas_at IS NOT NULL AND status IN ('DIPROSES','SIAP','DIAMBIL') AND tanggal_ambil <= ?`).all(toko.hariIni());
    for (const p of baru) {
      const pakai = new Map();
      for (const i of toko.itemPesanan(p.id)) {
        for (const kunci of [i.menu_id, ...toko.pilihanItem(i).map((o) => `${i.menu_id}:${o}`)]) {
          for (const r of isiResep(kunci)) pakai.set(r.bahan_id, (pakai.get(r.bahan_id) || 0) + r.qty * i.qty);
        }
      }
      for (const [bahanId, qty] of pakai) {
        tulis({ outlet: p.outlet, bahanId, jenis: 'PAKAI', qty: -qty, harga: bahan(bahanId).harga, pesananId: p.id, oleh: 'sistem', tanggal: p.tanggal_ambil });
      }
      db.prepare('UPDATE pesanan SET bahan_dicatat = 1 WHERE id = ?').run(p.id);
    }
  });

  // Isi pesanan berubah sesudah dipotong: kembalikan dulu, supaya dipotong ulang dari isi yang baru
  const ulangPemakaian = db.transaction((pesananId) => {
    const pakai = db.prepare(`SELECT outlet, bahan_id, tanggal, SUM(qty) AS qty, MAX(harga) AS harga FROM mutasi_bahan
      WHERE pesanan_id = ? AND jenis = 'PAKAI' GROUP BY outlet, bahan_id HAVING ABS(SUM(qty)) > 0.0001`).all(pesananId);
    for (const x of pakai) tulis({ outlet: x.outlet, bahanId: x.bahan_id, jenis: 'PAKAI', qty: -x.qty, harga: x.harga, pesananId, oleh: 'sistem', tanggal: x.tanggal });
    db.prepare('UPDATE pesanan SET bahan_dicatat = 0 WHERE id = ?').run(pesananId);
  });

  // Hasil hitung fisik. isian: [[bahanId, teks jumlah]], yang kosong dilewati.
  // Hitungan pertama tiap bahan menjadi stok awal; sesudahnya bedanya dengan catatan adalah selisih.
  function hitung({ outlet, isian, oleh }) {
    const terisi = isian.filter(([, v]) => String(v || '').trim() !== '');
    if (!terisi.length) return { galat: 'Belum ada yang diisi.' };
    const salah = terisi.find(([id, v]) => !bahan(id) || bacaJumlah(v) === null);
    if (salah) return { galat: `Isian ${bahan(salah[0])?.nama || 'bahan'} harus angka. Belum ada yang disimpan.` };

    return db.transaction(() => {
      catatPemakaian();
      const kurang = [];
      for (const [id, v] of terisi) {
        const b = bahan(id);
        const beda = bulat(bacaJumlah(v) - stokSistem(outlet, b.id));
        const pernah = db.prepare("SELECT 1 FROM mutasi_bahan WHERE outlet = ? AND bahan_id = ? AND jenis IN ('AWAL','HITUNG')").get(outlet, b.id);
        tulis({ outlet, bahanId: b.id, jenis: pernah ? 'HITUNG' : 'AWAL', qty: beda, harga: b.harga, oleh });
        if (pernah && beda < 0) kurang.push(`- ${b.nama}: kurang ${fmtJumlah(-beda)} ${b.satuan}${b.harga ? ` (${rp(Math.round(-beda * b.harga))})` : ''}`);
      }
      if (kurang.length) toko.kirimPusat(`📦 Stok kurang dari catatan di ${namaOutlet(outlet)}\n${kurang.join('\n')}`);
      toko.catat(oleh, 'HITUNG_STOK', null, `${outlet} ${terisi.length} bahan`);
      return { jumlah: terisi.length };
    })();
  }

  // Barang datang. total (harga beli seluruhnya) boleh kosong; kalau diisi, harga rata-rata ikut berubah.
  function masuk({ outlet, bahanId, jumlah, total, oleh }) {
    const b = bahan(bahanId);
    const qty = bacaJumlah(jumlah);
    const bayar = String(total || '').trim() === '' ? 0 : bacaNominal(total);
    if (!b) return { galat: 'Pilih bahannya.' };
    if (!qty) return { galat: 'Jumlah harus angka lebih dari 0.' };
    if (bayar === null) return { galat: 'Total harga harus angka, atau dikosongkan.' };
    return db.transaction(() => {
      catatPemakaian();
      let { harga } = b;
      if (bayar) {
        const ada = db.prepare('SELECT COALESCE(SUM(s), 0) AS n FROM (SELECT MAX(0, SUM(qty)) AS s FROM mutasi_bahan WHERE bahan_id = ? GROUP BY outlet)').get(b.id).n;
        harga = bulat(harga && ada ? (ada * harga + bayar) / (ada + qty) : bayar / qty);
        db.prepare('UPDATE bahan SET harga = ? WHERE id = ?').run(harga, b.id);
      }
      tulis({ outlet, bahanId: b.id, jenis: 'MASUK', qty, harga, catatan: bayar ? `dibeli ${rp(bayar)}` : null, oleh });
      return { bahan: b, qty };
    })();
  }

  function buang({ outlet, bahanId, jumlah, alasan, foto, oleh }) {
    const b = bahan(bahanId);
    const qty = bacaJumlah(jumlah);
    const catatan = String(alasan || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!b) return { galat: 'Pilih bahannya.' };
    if (!qty) return { galat: 'Jumlah harus angka lebih dari 0.' };
    if (!catatan) return { galat: 'Tulis alasannya.' };
    catatPemakaian();
    tulis({ outlet, bahanId: b.id, jenis: 'BUANG', qty: -qty, harga: b.harga, catatan, foto, oleh });
    toko.catat(oleh, 'BAHAN_TERBUANG', null, `${outlet} ${b.nama} ${qty}`);
    return { bahan: b, qty };
  }

  // ---------- bacaan ----------
  function keadaan(outlet) {
    const peta = new Map(db.prepare(`SELECT bahan_id, SUM(qty) AS stok, MAX(CASE WHEN jenis IN ('AWAL','HITUNG') THEN tanggal END) AS dihitung
      FROM mutasi_bahan WHERE outlet = ? GROUP BY bahan_id`).all(outlet).map((x) => [x.bahan_id, x]));
    return daftarBahan().map((b) => ({ ...b, stok: bulat(peta.get(b.id)?.stok || 0), dihitung: peta.get(b.id)?.dihitung || null }));
  }

  // Per bahan dalam satu periode. Rupiah memakai harga saat mutasinya dicatat.
  const ringkas = ({ outlet = null, dari, sampai }) => db.prepare(`SELECT bahan_id,
      SUM(CASE WHEN jenis = 'MASUK' THEN qty ELSE 0 END) AS masuk,
      -SUM(CASE WHEN jenis = 'PAKAI' THEN qty ELSE 0 END) AS pakai,
      -SUM(CASE WHEN jenis = 'PAKAI' THEN qty * harga ELSE 0 END) AS pakai_rp,
      -SUM(CASE WHEN jenis = 'BUANG' THEN qty ELSE 0 END) AS buang,
      -SUM(CASE WHEN jenis = 'BUANG' THEN qty * harga ELSE 0 END) AS buang_rp,
      SUM(CASE WHEN jenis = 'HITUNG' THEN qty ELSE 0 END) AS selisih,
      SUM(CASE WHEN jenis = 'HITUNG' THEN qty * harga ELSE 0 END) AS selisih_rp
    FROM mutasi_bahan WHERE tanggal BETWEEN @dari AND @sampai${outlet ? ' AND outlet = @outlet' : ''} GROUP BY bahan_id`).all({ outlet, dari, sampai });

  // Yang perlu dibeli atau dikirim. Hanya bahan yang pernah dihitung, karena sebelum itu stoknya belum diketahui.
  function menipis(outlet) {
    const dari = tambahHari(toko.hariIni(), -HARI_RATA);
    const sampai = tambahHari(toko.hariIni(), -1);
    // Dibagi jumlah hari yang ada pemakaian, supaya hari libur tidak mengecilkan rata-rata
    const hari = db.prepare("SELECT COUNT(DISTINCT tanggal) AS n FROM mutasi_bahan WHERE outlet = ? AND jenis = 'PAKAI' AND tanggal BETWEEN ? AND ?").get(outlet, dari, sampai).n;
    const pakai = new Map(ringkas({ outlet, dari, sampai }).map((x) => [x.bahan_id, x.pakai]));
    const jalan = new Map(db.prepare(`SELECT i.bahan_id, SUM(i.dikirim) AS n FROM kiriman_item i JOIN kiriman k ON k.id = i.kiriman_id
      WHERE k.outlet = ? AND k.status = 'DIKIRIM' GROUP BY i.bahan_id`).all(outlet).map((x) => [x.bahan_id, x.n]));
    return keadaan(outlet).filter((b) => b.dihitung).flatMap((b) => {
      const rata = hari ? (pakai.get(b.id) || 0) / hari : 0;
      const batas = b.minimum || rata * HARI_CUKUP;
      if (batas <= 0 || b.stok > batas) return [];
      return [{ ...b, rata: bulat(rata), hariLagi: rata > 0 ? Math.floor(Math.max(0, b.stok) / rata) : null, dikirim: jalan.get(b.id) || 0 }];
    });
  }

  // Satu baris per bahan. denganJumlah dimatikan untuk HP outlet, supaya hitungan kru tidak mencontek catatan.
  const barisMenipis = (daftar, { denganJumlah = true } = {}) => daftar.map((b) => {
    let keterangan = denganJumlah ? `sisa ${fmtJumlah(b.stok)} ${b.satuan}` : 'menipis';
    if (b.stok <= 0) keterangan = 'habis menurut catatan';
    else if (b.hariLagi !== null) keterangan += b.hariLagi < 1 ? ', tidak cukup sehari' : `, cukup ±${b.hariLagi} hari`;
    return `- ${b.nama}: ${keterangan}${b.dikirim ? ' (kiriman sedang di jalan)' : ''}`;
  });

  // Barang masuk dan terbuang, untuk diperiksa owner
  const catatan = ({ outlet, dari, sampai }) => db.prepare(`SELECT m.*, b.nama, b.satuan FROM mutasi_bahan m JOIN bahan b ON b.id = m.bahan_id
    WHERE m.outlet = ? AND m.tanggal BETWEEN ? AND ? AND m.jenis IN ('MASUK','BUANG') ORDER BY m.id DESC LIMIT 100`).all(outlet, dari, sampai);
  const mutasi = (id) => db.prepare('SELECT * FROM mutasi_bahan WHERE id = ?').get(id);

  return {
    siapkanAwal, resepContoh, tandaiResepAsli, bahan, daftarBahan, simpanBahan, kunciResep, isiResep, simpanResep, modalMenu,
    catatPemakaian, ulangPemakaian, hitung, masuk, buang, keadaan, ringkas, menipis, barisMenipis, catatan, mutasi,
  };
}

module.exports = { buatStok, bacaJumlah, fmtJumlah };
