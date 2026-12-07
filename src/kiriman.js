// Kiriman bahan olahan dari dapur pusat ke outlet: dikirim pusat, diterima dengan dihitung ulang di outlet.
// Produksi dan stok dapur pusat sendiri tidak dicatat.
const { rp, kode } = require('./toko');
const { buatStok, bacaJumlah, fmtJumlah } = require('./stok');
const { labelTanggal } = require('./waktu');

const bulat = (n) => Math.round(n * 1000) / 1000;

function buatKiriman(toko) {
  const { db, petaOutlet } = toko;
  const stok = buatStok(toko);
  const namaOutlet = (k) => petaOutlet.get(k)?.nama || k;

  const item = (id) => db.prepare(`SELECT i.*, b.nama, b.satuan FROM kiriman_item i JOIN bahan b ON b.id = i.bahan_id
    WHERE i.kiriman_id = ? ORDER BY i.bahan_id`).all(id);
  const satu = (id) => db.prepare('SELECT * FROM kiriman WHERE id = ?').get(id);
  const denganItem = (daftar) => daftar.map((k) => ({ ...k, item: item(k.id) }));
  const menunggu = (outlet = null) => denganItem(db.prepare(`SELECT * FROM kiriman WHERE status = 'DIKIRIM'${outlet ? ' AND outlet = ?' : ''} ORDER BY id`)
    .all(...(outlet ? [outlet] : [])));
  const jumlahMenunggu = (outlet) => db.prepare("SELECT COUNT(*) AS n FROM kiriman WHERE status = 'DIKIRIM' AND outlet = ?").get(outlet).n;
  // Yang belum diterima selalu tampil, sisanya dibatasi
  const daftar = (batas = 40) => denganItem(db.prepare("SELECT * FROM kiriman ORDER BY status = 'DIKIRIM' DESC, id DESC LIMIT ?").all(batas));

  // isian: [[bahanId, teks jumlah]], yang kosong dilewati
  function kirim({ outlet, isian, catatan, kunci = null }) {
    if (!petaOutlet.has(outlet)) return { galat: 'Pilih cabang tujuannya.' };
    const terisi = isian.filter(([, v]) => String(v || '').trim() !== '');
    if (!terisi.length) return { galat: 'Belum ada bahan yang diisi.' };
    const salah = terisi.find(([id, v]) => !stok.bahan(id) || !bacaJumlah(v));
    if (salah) return { galat: `Jumlah ${stok.bahan(salah[0])?.nama || 'bahan'} harus angka lebih dari 0.` };
    const ada = kunci && db.prepare('SELECT * FROM kiriman WHERE kunci = ?').get(kunci);
    if (ada) return { kiriman: ada };

    return db.transaction(() => {
      const id = db.prepare("INSERT INTO kiriman (outlet, status, catatan, kunci, tanggal, dikirim_at) VALUES (?, 'DIKIRIM', ?, ?, ?, ?)")
        .run(outlet, String(catatan || '').replace(/\s+/g, ' ').trim().slice(0, 200) || null, kunci, toko.hariIni(), toko.iso()).lastInsertRowid;
      for (const [bahanId, v] of terisi) {
        const b = stok.bahan(bahanId);
        db.prepare('INSERT INTO kiriman_item (kiriman_id, bahan_id, dikirim, harga) VALUES (?, ?, ?, ?)').run(id, b.id, bacaJumlah(v), b.harga);
      }
      // Jumlahnya sengaja tidak ikut, supaya yang menerima benar-benar menghitung
      toko.kirimKasir(outlet, [
        `🚚 Kiriman ${kode(id)} dari dapur pusat sedang dikirim:`,
        ...item(id).map((i) => `- ${i.nama}`),
        'Begitu sampai, hitung lalu isi jumlahnya di layar outlet, tab Bahan.',
      ].join('\n'));
      toko.catat('web', 'KIRIM_BAHAN', null, `${outlet} #${id}`);
      return { kiriman: satu(id) };
    })();
  }

  function batalkan(id) {
    const k = satu(id);
    if (!k || !db.prepare("UPDATE kiriman SET status = 'DIBATALKAN' WHERE id = ? AND status = 'DIKIRIM'").run(id).changes) {
      return { galat: 'Kiriman itu sudah diterima atau dibatalkan.' };
    }
    toko.kirimKasir(k.outlet, `🚚 Kiriman ${kode(k.id)} dari dapur pusat dibatalkan.`);
    toko.catat('web', 'BATAL_KIRIMAN', null, `${k.outlet} #${k.id}`);
    return { kiriman: satu(id) };
  }

  // jumlah: Map atau objek bahanId -> teks. Semua harus diisi, yang tidak ada ditulis 0.
  function terima({ id, outlet, jumlah, oleh }) {
    const k = satu(id);
    if (!k || k.outlet !== outlet || k.status !== 'DIKIRIM') return { galat: 'Kiriman itu sudah diterima atau dibatalkan.' };
    const isi = item(id).map((i) => ({ ...i, diterima: bacaJumlah(jumlah[i.bahan_id]) }));
    const kosong = isi.find((i) => i.diterima === null);
    if (kosong) return { galat: `Isi jumlah ${kosong.nama}. Kalau tidak ada, tulis 0. Belum ada yang disimpan.` };

    return db.transaction(() => {
      stok.catatPemakaian();
      db.prepare("UPDATE kiriman SET status = 'DITERIMA', diterima_tanggal = ?, diterima_at = ?, diterima_oleh = ? WHERE id = ?")
        .run(toko.hariIni(), toko.iso(), oleh, id);
      for (const i of isi) {
        db.prepare('UPDATE kiriman_item SET diterima = ? WHERE kiriman_id = ? AND bahan_id = ?').run(i.diterima, id, i.bahan_id);
        if (i.diterima > 0) {
          db.prepare(`INSERT INTO mutasi_bahan (outlet, bahan_id, jenis, qty, harga, catatan, oleh, tanggal, dibuat_at)
            VALUES (?, ?, 'MASUK', ?, ?, ?, ?, ?, ?)`).run(outlet, i.bahan_id, i.diterima, i.harga, `kiriman ${kode(id)} dari dapur pusat`, oleh, toko.hariIni(), toko.iso());
        }
      }
      const beda = isi.filter((i) => bulat(i.diterima - i.dikirim) !== 0);
      if (beda.length) {
        toko.kirimPusat([
          `🚚 Kiriman ${kode(id)} ke ${namaOutlet(outlet)} (${labelTanggal(k.tanggal)}) tidak sama:`,
          ...beda.map((i) => {
            const nilai = Math.round(Math.abs(i.dikirim - i.diterima) * i.harga);
            return `- ${i.nama}: dikirim ${fmtJumlah(i.dikirim)}, diterima ${fmtJumlah(i.diterima)} ${i.satuan}${nilai ? ` (${i.diterima < i.dikirim ? 'kurang' : 'lebih'} ${rp(nilai)})` : ''}`;
          }),
        ].join('\n'));
      }
      toko.catat(oleh, 'TERIMA_KIRIMAN', null, `${outlet} #${id}`);
      return { kiriman: satu(id), selisih: beda.length };
    })();
  }

  // Selisih kiriman yang diterima dalam periode, per bahan. rupiah positif = kurang dari yang dikirim.
  const selisih = ({ dari, sampai }) => db.prepare(`SELECT k.id, k.outlet, k.diterima_tanggal AS tanggal, b.nama, b.satuan, i.dikirim, i.diterima, (i.dikirim - i.diterima) * i.harga AS rupiah
    FROM kiriman_item i JOIN kiriman k ON k.id = i.kiriman_id JOIN bahan b ON b.id = i.bahan_id
    WHERE k.status = 'DITERIMA' AND k.diterima_tanggal BETWEEN ? AND ? AND ABS(i.dikirim - i.diterima) > 0.0001
    ORDER BY rupiah DESC, k.id`).all(dari, sampai);

  return { satu, item, daftar, menunggu, jumlahMenunggu, kirim, batalkan, terima, selisih };
}

module.exports = { buatKiriman };
