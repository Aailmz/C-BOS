// Laba rugi sederhana per outlet dalam satu bulan. Bukan pembukuan akuntansi.
// Penjualan tidak termasuk pajak. Modal dihitung saat bahan terpakai, jadi belanja bahan tidak dikurangkan lagi.
const { buatStok } = require('./stok');
const { buatBiaya } = require('./biaya');

const ANGKA = ['pesanan', 'tanpaBahan', 'penjualan', 'pajak', 'modal', 'terbuang', 'hilang', 'kiriman', 'dihitung', 'belanja', 'menunggu'];
const kosong = () => ({ ...Object.fromEntries(ANGKA.map((k) => [k, 0])), biaya: {} });

// Turunan yang sama untuk satu outlet maupun gabungan
function lengkapi(x) {
  const kotor = x.penjualan - x.modal - x.terbuang - x.hilang - x.kiriman;
  const operasional = Object.values(x.biaya).reduce((s, n) => s + n, 0);
  return { ...x, kotor, operasional, bersih: kotor - operasional };
}

function gabung(daftar) {
  const total = kosong();
  for (const x of daftar) {
    for (const k of ANGKA) total[k] += x[k];
    for (const [k, n] of Object.entries(x.biaya)) total.biaya[k] = (total.biaya[k] || 0) + n;
  }
  return lengkapi(total);
}

function buatLaba(toko) {
  const { db } = toko;
  const stok = buatStok(toko);
  const biaya = buatBiaya(toko);

  // periode: "YYYY-MM" atau { dari, sampai }. Hanya outlet yang punya catatan di periode itu.
  function perOutlet(periode) {
    stok.catatPemakaian();
    const { dari, sampai } = typeof periode === 'string' ? { dari: `${periode}-01`, sampai: `${periode}-31` } : periode;
    const peta = new Map();
    const di = (outlet) => {
      if (!peta.has(outlet)) peta.set(outlet, { outlet, ...kosong() });
      return peta.get(outlet);
    };

    // Pre-order yang hari ambilnya belum tiba belum dihitung, sama seperti pemakaian bahannya
    const sampaiJual = sampai < toko.hariIni() ? sampai : toko.hariIni();
    for (const r of db.prepare(`SELECT outlet, COUNT(*) AS n, SUM(subtotal) AS penjualan, SUM(pajak) AS pajak,
        SUM(NOT EXISTS (SELECT 1 FROM mutasi_bahan m WHERE m.pesanan_id = p.id AND m.jenis = 'PAKAI')) AS tanpa
      FROM pesanan p WHERE lunas_at IS NOT NULL AND status IN ('DIPROSES','SIAP','DIAMBIL') AND tanggal_ambil BETWEEN ? AND ?
      GROUP BY outlet`).all(dari, sampaiJual)) {
      Object.assign(di(r.outlet), { pesanan: r.n, penjualan: r.penjualan, pajak: r.pajak, tanpaBahan: r.tanpa });
    }

    for (const r of db.prepare(`SELECT outlet,
        -SUM(CASE WHEN jenis = 'PAKAI' THEN qty * harga ELSE 0 END) AS modal,
        -SUM(CASE WHEN jenis = 'BUANG' THEN qty * harga ELSE 0 END) AS terbuang,
        -SUM(CASE WHEN jenis = 'HITUNG' THEN qty * harga ELSE 0 END) AS hilang,
        SUM(jenis = 'HITUNG') AS dihitung
      FROM mutasi_bahan WHERE tanggal BETWEEN ? AND ? GROUP BY outlet`).all(dari, sampai)) {
      Object.assign(di(r.outlet), { modal: Math.round(r.modal), terbuang: Math.round(r.terbuang), hilang: Math.round(r.hilang), dihitung: r.dihitung });
    }

    // Kurang di jalan dari dapur pusat: tidak pernah masuk stok, jadi dihitung terpisah. Dibebankan ke outlet tujuan.
    for (const r of db.prepare(`SELECT k.outlet, SUM((i.dikirim - i.diterima) * i.harga) AS n FROM kiriman_item i JOIN kiriman k ON k.id = i.kiriman_id
      WHERE k.status = 'DITERIMA' AND k.diterima_tanggal BETWEEN ? AND ? GROUP BY k.outlet`).all(dari, sampai)) {
      di(r.outlet).kiriman = Math.round(r.n);
    }

    for (const r of biaya.total({ dari, sampai })) {
      if (r.kategori === 'BAHAN') di(r.outlet).belanja += r.nominal;
      else di(r.outlet).biaya[r.kategori] = r.nominal;
    }
    for (const r of db.prepare("SELECT outlet, SUM(nominal) AS n FROM biaya WHERE status = 'MENUNGGU' AND tanggal BETWEEN ? AND ? GROUP BY outlet").all(dari, sampai)) {
      di(r.outlet).menunggu = r.n;
    }
    return [...peta.values()].map(lengkapi);
  }

  return { perOutlet };
}

module.exports = { buatLaba, gabung };
