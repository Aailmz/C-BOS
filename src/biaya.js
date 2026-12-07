// Biaya cabang. Yang dilaporkan manager lewat WhatsApp menunggu persetujuan owner; yang diisi owner di web
// langsung berlaku. Tidak ada yang dihapus: salah catat dibatalkan, jejaknya tetap ada.
const { rp, bisaDikirimi } = require('./toko');

// BAHAN adalah pembelian stok, bukan beban: modalnya dihitung saat bahannya terpakai, supaya tidak dobel
const KATEGORI = {
  LISTRIK: 'Listrik', AIR: 'Air', GAS: 'Gas', BAHAN: 'Belanja bahan', KEBERSIHAN: 'Kebersihan',
  GAJI: 'Gaji', SEWA: 'Sewa', LAINNYA: 'Lainnya',
};
// Gaji dan sewa diisi pusat, bukan dilaporkan dari outlet
const KATEGORI_OUTLET = ['LISTRIK', 'AIR', 'GAS', 'BAHAN', 'KEBERSIHAN', 'LAINNYA'];
const MAKS_NOMINAL = 1000000000;

// "150000", "150.000", "Rp150rb", "1,5 juta". null kalau bukan nominal yang jelas.
function bacaNominal(teks) {
  const t = String(teks || '').toLowerCase().replace(/^\s*rp\.?\s*/, '').replace(/,-$/, '').trim();
  const m = /^(\d{1,3}(?:\.\d{3})+|\d+(?:[.,]\d{1,2})?)\s*(rb|ribu|k|jt|juta)?$/.exec(t);
  if (!m) return null;
  const angka = Number(/^\d{1,3}(\.\d{3})+$/.test(m[1]) ? m[1].replace(/\./g, '') : m[1].replace(',', '.'));
  const kali = { rb: 1000, ribu: 1000, k: 1000, jt: 1000000, juta: 1000000 }[m[2]] || 1;
  const hasil = Math.round(angka * kali);
  return hasil > 0 && hasil <= MAKS_NOMINAL ? hasil : null;
}

function buatBiaya(toko) {
  const { db, petaOutlet } = toko;
  const namaOutlet = (k) => petaOutlet.get(k)?.nama || k;

  const satu = (id) => db.prepare('SELECT * FROM biaya WHERE id = ?').get(id);
  const uraian = (b) => `#${b.id} ${namaOutlet(b.outlet)} | ${KATEGORI[b.kategori]} ${rp(b.nominal)} | ${b.keterangan}`;

  function tulis({ outlet, kategori, nominal, keterangan, foto = null, pelapor, status, tanggal }) {
    const { lastInsertRowid } = db.prepare(`INSERT INTO biaya (outlet, tanggal, kategori, nominal, keterangan, foto, pelapor, status, dibuat_at, diputus_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(outlet, tanggal || toko.hariIni(), kategori, nominal, keterangan, foto, pelapor, status, toko.iso(), status === 'DISETUJUI' ? toko.iso() : null);
    toko.catat(pelapor, 'BIAYA_DICATAT', null, `${lastInsertRowid} ${outlet} ${kategori} ${nominal}`);
    return satu(Number(lastInsertRowid));
  }

  // Dari outlet: menunggu owner
  function ajukan(isian) {
    const b = tulis({ ...isian, status: 'MENUNGGU' });
    toko.kirimPusat(`🧾 Biaya menunggu persetujuan\n${uraian(b)}`, { gambar: b.foto, simpan: false, petunjukWa: `Balas: setuju ${b.id}  atau  tolak ${b.id} <alasan>` });
    return b;
  }

  // Diisi owner di web. Mengembalikan daftar galat, atau null kalau tercatat.
  function catatPusat({ outlet, kategori, nominal, keterangan, tanggal }) {
    const galat = [];
    const jumlah = bacaNominal(nominal);
    if (!petaOutlet.has(outlet)) galat.push('Pilih outletnya.');
    if (!Object.hasOwn(KATEGORI, kategori)) galat.push('Pilih kategorinya.');
    if (!jumlah) galat.push('Nominal harus angka, misalnya 1500000 atau 1,5 juta.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal || '') || Number.isNaN(Date.parse(tanggal))) galat.push('Tanggal tidak valid.');
    if (galat.length) return galat;
    tulis({ outlet, kategori, nominal: jumlah, tanggal, keterangan: String(keterangan || '').replace(/\s+/g, ' ').trim().slice(0, 200) || KATEGORI[kategori], pelapor: 'web', status: 'DISETUJUI' });
    return null;
  }

  // Hanya yang masih menunggu yang bisa diputus, jadi dua jawaban yang balapan tidak sama-sama berlaku
  function putuskan(id, setuju, oleh, alasan = '') {
    const hasil = db.prepare("UPDATE biaya SET status = ?, diputus_at = ?, diputus_oleh = ?, alasan = ? WHERE id = ? AND status = 'MENUNGGU'")
      .run(setuju ? 'DISETUJUI' : 'DITOLAK', toko.iso(), oleh, alasan || null, id);
    if (!hasil.changes) return null;
    const b = satu(id);
    toko.catat(oleh, setuju ? 'BIAYA_SETUJU' : 'BIAYA_TOLAK', null, `${id} ${alasan}`.trim());
    if (bisaDikirimi(b.pelapor)) {
      toko.kirim(b.pelapor, setuju
        ? `✅ Biaya disetujui pusat\n${uraian(b)}`
        : `❌ Biaya ditolak pusat\n${uraian(b)}${alasan ? `\nAlasan: ${alasan}` : ''}`);
    }
    return b;
  }

  function batalkan(id, oleh) {
    const hasil = db.prepare("UPDATE biaya SET status = 'DIBATALKAN', diputus_at = ?, diputus_oleh = ? WHERE id = ? AND status = 'DISETUJUI'").run(toko.iso(), oleh, id);
    if (hasil.changes) toko.catat(oleh, 'BIAYA_BATAL', null, String(id));
    return !!hasil.changes;
  }

  const menunggu = () => db.prepare("SELECT * FROM biaya WHERE status = 'MENUNGGU' ORDER BY id LIMIT 50").all();
  const jumlahMenunggu = () => db.prepare("SELECT COUNT(*) AS n FROM biaya WHERE status = 'MENUNGGU'").get().n;
  const daftar = ({ dari, sampai, outlet = null }) => db.prepare(`SELECT * FROM biaya WHERE tanggal BETWEEN @dari AND @sampai
    AND status <> 'MENUNGGU'${outlet ? ' AND outlet = @outlet' : ''} ORDER BY tanggal DESC, id DESC LIMIT 300`).all({ dari, sampai, outlet });
  // Hanya yang disetujui yang dihitung
  const total = ({ dari, sampai, outlet = null }) => db.prepare(`SELECT outlet, kategori, SUM(nominal) AS nominal FROM biaya
    WHERE tanggal BETWEEN @dari AND @sampai AND status = 'DISETUJUI'${outlet ? ' AND outlet = @outlet' : ''} GROUP BY outlet, kategori`).all({ dari, sampai, outlet });

  return { ajukan, catatPusat, putuskan, batalkan, satu, uraian, menunggu, jumlahMenunggu, daftar, total };
}

module.exports = { buatBiaya, bacaNominal, KATEGORI, KATEGORI_OUTLET };
