// Batas jumlah pesan per nomor customer, supaya satu nomor (spam, bot lain, orang iseng) tidak menghabiskan kuota AI.
// Hitungan di memori: hilang saat restart, dan itu cukup untuk meredam banjir pesan.
const JENDELA_MS = 5 * 60 * 1000;

function buatBatasPesan({ sekarang = () => Date.now() } = {}) {
  const catatan = new Map(); // jid -> { hari, jumlahHari, waktu: [ms dalam 5 menit terakhir], kabarPendek, kabarHarian }

  // batas: { per5Menit, harian }, 0 = tanpa batas. hari: tanggal hari operasional (hitungan harian mulai lagi).
  // { boleh } atau { boleh: false, jenis: 'pendek' | 'harian', kabari }. kabari = baru kali ini lewat batas,
  // jadi customer cukup diberi tahu sekali, bukan tiap pesan.
  function cek(jid, { per5Menit = 0, harian = 0 } = {}, hari = '') {
    const t = sekarang();
    let c = catatan.get(jid);
    if (!c || c.hari !== hari) {
      if (catatan.size > 5000) for (const [k, v] of catatan) if (v.hari !== hari) catatan.delete(k);
      c = { hari, jumlahHari: 0, waktu: [], kabarPendek: false, kabarHarian: false };
      catatan.set(jid, c);
    }
    c.jumlahHari++;
    c.waktu = c.waktu.filter((w) => t - w < JENDELA_MS);
    c.waktu.push(t);

    if (harian > 0 && c.jumlahHari > harian) {
      const kabari = !c.kabarHarian;
      c.kabarHarian = true;
      return { boleh: false, jenis: 'harian', kabari };
    }
    if (per5Menit > 0 && c.waktu.length > per5Menit) {
      const kabari = !c.kabarPendek;
      c.kabarPendek = true;
      return { boleh: false, jenis: 'pendek', kabari };
    }
    c.kabarPendek = false;
    return { boleh: true };
  }

  return { cek };
}

module.exports = { buatBatasPesan };
