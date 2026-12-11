// Angka keuangan satu periode untuk dibaca di luar halaman web (Tanya AI dan laporan NotebookLM),
// sudah memakai nama cabang dan tanpa nomor telepon.
const { buatLaba, gabung } = require('./laba');
const { KATEGORI } = require('./biaya');
const { buatKiriman } = require('./kiriman');

// Nomor telepon atau rekening yang diketik orang di komplain, ulasan, atau keterangan tidak ikut keluar
const tanpaNomor = (teks) => String(teks || '').replace(/\+?\d(?:[\s.-]?\d){7,}/g, '[nomor]').slice(0, 300);

function buatKeuangan(toko) {
  const { db, petaOutlet } = toko;
  const laba = buatLaba(toko);
  const kiriman = buatKiriman(toko);
  const nama = (k) => petaOutlet.get(k)?.nama || k;

  const pos = (x) => ({
    pesanan: x.pesanan,
    penjualan: x.penjualan,
    modalBahan: x.modal,
    bahanTerbuang: x.terbuang,
    selisihStokKurang: x.hilang,
    selisihKirimanKurang: x.kiriman,
    labaKotor: x.kotor,
    biayaOperasional: Object.fromEntries(Object.entries(x.biaya).map(([k, n]) => [KATEGORI[k], n])),
    totalBiayaOperasional: x.operasional,
    labaBersih: x.bersih,
    belanjaBahan: x.belanja,
    biayaMenungguPersetujuan: x.menunggu,
    pesananTanpaCatatanBahan: x.tanpaBahan,
    adaHitungStok: x.dihitung > 0,
  });

  function rinci({ dari, sampai }) {
    const cabang = laba.perOutlet({ dari, sampai });
    const biayaTerbesar = db.prepare(`SELECT outlet, tanggal, kategori, nominal, keterangan FROM biaya
      WHERE status = 'DISETUJUI' AND tanggal BETWEEN ? AND ? ORDER BY nominal DESC, id LIMIT 10`).all(dari, sampai)
      .map((b) => ({ cabang: nama(b.outlet), tanggal: b.tanggal, kategori: KATEGORI[b.kategori], nominal: b.nominal, keterangan: tanpaNomor(b.keterangan) }));
    const terbuang = db.prepare(`SELECT m.outlet, m.tanggal, b.nama, b.satuan, -m.qty AS jumlah, -m.qty * m.harga AS rupiah, m.catatan
      FROM mutasi_bahan m JOIN bahan b ON b.id = m.bahan_id WHERE m.jenis = 'BUANG' AND m.tanggal BETWEEN ? AND ? ORDER BY rupiah DESC, m.id LIMIT 15`).all(dari, sampai)
      .map((x) => ({ cabang: nama(x.outlet), tanggal: x.tanggal, bahan: x.nama, jumlah: x.jumlah, satuan: x.satuan, rupiah: Math.round(x.rupiah), alasan: tanpaNomor(x.catatan) }));
    // Minus = lebih sedikit dari catatan
    const selisih = db.prepare(`SELECT m.outlet, b.nama, b.satuan, SUM(m.qty) AS jumlah, SUM(m.qty * m.harga) AS rupiah
      FROM mutasi_bahan m JOIN bahan b ON b.id = m.bahan_id WHERE m.jenis = 'HITUNG' AND m.tanggal BETWEEN ? AND ?
      GROUP BY m.outlet, m.bahan_id HAVING ABS(SUM(m.qty)) > 0.0001 ORDER BY rupiah LIMIT 15`).all(dari, sampai)
      .map((x) => ({ cabang: nama(x.outlet), bahan: x.nama, jumlah: Math.round(x.jumlah * 1000) / 1000, satuan: x.satuan, rupiah: Math.round(x.rupiah) }));

    return {
      total: pos(gabung(cabang)),
      cabang: cabang.map((c) => ({ kode: c.outlet, cabang: nama(c.outlet), ...pos(c) })),
      biayaTerbesar,
      terbuang,
      selisihStok: selisih,
      kirimanTidakSama: kiriman.selisih({ dari, sampai }).slice(0, 15)
        .map((x) => ({ cabang: nama(x.outlet), tanggal: x.tanggal, bahan: x.nama, dikirim: x.dikirim, diterima: x.diterima, satuan: x.satuan, rupiah: Math.round(x.rupiah) })),
    };
  }

  return { rinci };
}

module.exports = { buatKeuangan, tanpaNomor };
