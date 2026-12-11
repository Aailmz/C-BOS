// Tugas berkala (dijalankan tiap menit): kedaluwarsa pembayaran, pengingat kasir, bersih-bersih.
// Pengingat hanya bertanya. Status pesanan tidak pernah diubah sendiri, kecuali kedaluwarsa karena belum dibayar.
const { rp, kode, LABEL_STATUS } = require('./toko');
const { menitHari, keMenit, dariMenit } = require('./waktu');
const { buatStok } = require('./stok');
const { buatLaporan } = require('./laporan');
const { AWALAN_CONTOH, jidDariNomor } = require('./config');

const MENIT = 60 * 1000;
const JEDA_INGATKAN_MENIT = 5;
const MAKS_INGATKAN = 3;
const DIAMBIL = { maks: 3, jedaMenit: 30 };
const TELAT = { maks: 3, jedaMenit: 10 };
const PINDAH = { maks: 2, jedaMenit: 5 };
const SEBELUM_HANGUS_MENIT = 10;
const SEBELUM_TUTUP_MENIT = 30;
// Kapan laporan dikirim ke pusat: jenis, jam paling cepat (menit), dan harinya
const JADWAL_LAPORAN = [
  ['harian', 22 * 60 + 30, () => true],
  ['mingguan', 6 * 60, (tgl) => new Date(`${tgl}T12:00:00Z`).getUTCDay() === 1],
  ['bulanan', 6 * 60, (tgl) => tgl.endsWith('-01')],
  ['triwulan', 6 * 60, (tgl) => /-(01|04|07|10)-01$/.test(tgl)],
];

function jalankanTugas(toko) {
  const { db, config, petaOutlet } = toko;
  const sekarang = toko.sekarang();
  const hariIni = toko.hariIni();
  const lewat = (iso, menit) => sekarang - new Date(iso) >= menit * MENIT;
  const namaOutlet = (k) => petaOutlet.get(k)?.nama || k;

  // Urutan pengingat ke berapa yang boleh dikirim sekarang (sekaligus dicatat). 0 = belum waktunya atau sudah habis.
  function giliran(kunci, maks, jedaMenit = 0) {
    const r = db.prepare('SELECT * FROM pengingat WHERE kunci = ?').get(kunci);
    if (r && (r.jumlah >= maks || !lewat(r.terakhir, jedaMenit))) return 0;
    const ke = (r?.jumlah || 0) + 1;
    db.prepare(`INSERT INTO pengingat (kunci, jumlah, terakhir) VALUES (?, ?, ?)
      ON CONFLICT(kunci) DO UPDATE SET jumlah = excluded.jumlah, terakhir = excluded.terakhir`).run(kunci, ke, toko.iso());
    return ke;
  }

  db.transaction(() => {
    // Belum dibayar dan tidak ada bukti/klaim apa pun
    for (const p of db.prepare("SELECT * FROM pesanan WHERE status = 'MENUNGGU_BAYAR' AND bukti_at IS NULL").all()) {
      // Cash dibayar saat datang, jadi batasnya dihitung dari jam rencana datang, bukan dari saat memesan
      const belumLewat = p.metode === 'TUNAI'
        ? menitHari(sekarang) <= keMenit(p.jam_ambil) + config.batasBayarMenit
        : !lewat(p.dibuat_at, config.batasBayarMenit);
      if (p.tanggal === hariIni && belumLewat) continue;
      if (!toko.ubahStatus(p.id, ['MENUNGGU_BAYAR'], 'KEDALUWARSA')) continue;
      if (p.tanggal !== hariIni) continue;
      toko.kirim(p.jid, p.metode === 'TUNAI'
        ? `Pesanan ${kode(p.nomor)} hangus karena belum dibayar di kasir. Kalau masih mau, chat aja ya 🙏`
        : `Pesanan ${kode(p.nomor)} kedaluwarsa karena belum ada pembayaran, jadi jangan dibayar ya. Kalau masih mau, chat aja. Kalau sudah terlanjur transfer, kirim buktinya ke sini 🙏`);
      toko.kirimKasir(p.outlet, `⌛ ${kode(p.nomor)} (${p.nama}) kedaluwarsa, belum dibayar. Kalau ternyata uangnya sudah diterima, balas: lunas ${p.nomor}`);
    }

    // Ada bukti tapi kasir belum memutuskan: ingatkan, lalu naikkan ke pusat
    for (const p of db.prepare("SELECT * FROM pesanan WHERE status = 'MENUNGGU_BAYAR' AND bukti_at IS NOT NULL AND tanggal_ambil >= ?").all(hariIni)) {
      if (p.jumlah_diingatkan > MAKS_INGATKAN || !lewat(p.diingatkan_at || p.bukti_at, JEDA_INGATKAN_MENIT)) continue;
      db.prepare('UPDATE pesanan SET jumlah_diingatkan = jumlah_diingatkan + 1, diingatkan_at = ? WHERE id = ?').run(toko.iso(), p.id);
      if (p.jumlah_diingatkan < MAKS_INGATKAN) {
        toko.kirimKasir(p.outlet, `⏳ ${p.nama} menunggu konfirmasi bayar ${kode(p.nomor)} (${rp(p.total)}). Masuk: lunas ${p.nomor} | tidak masuk: batal ${p.nomor} <alasan>`);
      } else {
        toko.kirimPusat(`⚠️ Manager ${namaOutlet(p.outlet)} belum merespons pembayaran ${kode(p.nomor)} (${p.nama}, ${rp(p.total)}).`);
        toko.kirim(p.jid, `Maaf Kak, manager belum sempat mengecek pembayaran ${kode(p.nomor)}. Sudah kami teruskan ke pusat 🙏`);
      }
    }

    // Cash yang hampir hangus: bisa jadi uangnya sudah diterima tapi belum dicatat
    for (const p of db.prepare("SELECT * FROM pesanan WHERE status = 'MENUNGGU_BAYAR' AND metode = 'TUNAI' AND bukti_at IS NULL AND tanggal = ?").all(hariIni)) {
      const sisa = keMenit(p.jam_ambil) + config.batasBayarMenit - menitHari(sekarang);
      if (sisa > SEBELUM_HANGUS_MENIT || !giliran(`hangus:${p.id}`, 1)) continue;
      toko.kirimKasir(p.outlet, `⌛ ${kode(p.nomor)} (${p.nama}, cash ${rp(p.total)}) akan hangus ${Math.max(1, sisa)} menit lagi.\nKalau uangnya sudah diterima, balas: lunas ${p.nomor}`);
    }

    // Lewat jam ambil tapi belum ditandai siap: ingatkan, lalu naikkan ke pusat
    for (const p of db.prepare("SELECT * FROM pesanan WHERE status = 'DIPROSES' AND pindah_ke IS NULL AND kanal = 'WA' AND tanggal_ambil = ?").all(hariIni)) {
      // Yang baru dilunasi sesudah jam ambil diberi waktu dulu
      if (menitHari(sekarang) <= keMenit(p.jam_ambil) || (p.lunas_at && !lewat(p.lunas_at, TELAT.jedaMenit))) continue;
      const ke = giliran(`telat:${p.id}`, TELAT.maks + 1, TELAT.jedaMenit);
      if (!ke) continue;
      if (ke <= TELAT.maks) toko.kirimKasir(p.outlet, `⏰ ${kode(p.nomor)} (${p.nama}) sudah lewat jam ambil ${p.jam_ambil} dan belum "siap". Kalau sudah, balas: siap ${p.nomor}`);
      else toko.kirimPusat(`⚠️ Manager ${namaOutlet(p.outlet)} belum menandai siap ${kode(p.nomor)} (${p.nama}), jam ambil ${p.jam_ambil}.`);
    }

    // Sudah siap tapi belum ditandai diambil. Yang jatuh tempo bersamaan digabung jadi satu pesan per outlet.
    const menunggu = new Map();
    for (const p of db.prepare("SELECT * FROM pesanan WHERE status = 'SIAP' AND kanal = 'WA' AND tanggal_ambil = ?").all(hariIni)) {
      if (!lewat(p.siap_at, DIAMBIL.jedaMenit) || menitHari(sekarang) < keMenit(p.jam_ambil) + DIAMBIL.jedaMenit) continue;
      if (!giliran(`diambil:${p.id}`, DIAMBIL.maks, DIAMBIL.jedaMenit)) continue;
      menunggu.set(p.outlet, [...(menunggu.get(p.outlet) || []), p]);
    }
    for (const [outlet, daftar] of menunggu) {
      toko.kirimKasir(outlet, [
        '⏳ Sudah siap tapi belum ditandai diambil:',
        ...daftar.map((p) => `${kode(p.nomor)} ${p.nama}, siap sejak ${dariMenit(menitHari(new Date(p.siap_at)))}`),
        `Kalau sudah diambil, balas: diambil ${daftar[0].nomor}${daftar.length > 1 ? ' (atau: diambil semua)' : ''}`,
      ].join('\n'));
    }

    // Permintaan pindah outlet yang belum dijawab
    for (const p of db.prepare("SELECT * FROM pesanan WHERE status = 'DIPROSES' AND pindah_ke IS NOT NULL AND tanggal_ambil >= ?").all(hariIni)) {
      const minta = db.prepare("SELECT waktu FROM log_aksi WHERE aksi = 'MINTA_PINDAH' AND pesanan_id = ? ORDER BY id DESC LIMIT 1").get(p.id);
      if (!minta || !lewat(minta.waktu, PINDAH.jedaMenit)) continue;
      const ke = giliran(`pindah:${p.id}`, PINDAH.maks + 1, PINDAH.jedaMenit);
      if (!ke) continue;
      if (ke <= PINDAH.maks) {
        toko.kirimKasir(p.pindah_ke, `🔀 Permintaan pindah ${kode(p.nomor)} (${p.nama}) dari ${namaOutlet(p.outlet)} belum dijawab.\nBalas: terima ${p.outlet} ${p.nomor}  atau  tolak ${p.outlet} ${p.nomor}`);
      } else {
        toko.kirimKasir(p.outlet, `🔀 ${namaOutlet(p.pindah_ke)} belum menjawab permintaan pindah ${kode(p.nomor)} (${p.nama}). Hubungi outletnya. Kalau tidak bisa ditunggu, kerjakan sendiri lalu balas: siap ${p.nomor}`);
      }
    }

    // Menjelang tutup: satu daftar yang masih menggantung, sekali per outlet per hari
    if (menitHari(sekarang) >= config.jam.tutup - SEBELUM_TUTUP_MENIT) {
      const sisa = new Map();
      for (const p of db.prepare("SELECT * FROM pesanan WHERE status IN ('MENUNGGU_BAYAR','DIPROSES','SIAP') AND kanal = 'WA' AND tanggal_ambil = ? ORDER BY nomor").all(hariIni)) {
        sisa.set(p.outlet, [...(sisa.get(p.outlet) || []), p]);
      }
      for (const [outlet, daftar] of sisa) {
        if (!giliran(`tutup:${outlet}:${hariIni}`, 1)) continue;
        toko.kirimKasir(outlet, [
          `🔔 Menjelang tutup, masih ada ${daftar.length} pesanan belum tuntas:`,
          ...daftar.map((p) => `${kode(p.nomor)} | ${p.nama} | ${rp(p.total)} | ${LABEL_STATUS[p.status]}`),
          ...(daftar.some((p) => p.status === 'SIAP') ? ['Kalau yang siap diambil sudah beres semua, balas: diambil semua'] : []),
        ].join('\n'));
      }
    }

    // Sisa hari sebelumnya yang belum dituntaskan: lapor pusat sekali
    for (const p of db.prepare("SELECT * FROM pesanan WHERE tanggal_ambil < ? AND kanal = 'WA' AND telat_diingatkan < 2 AND (status IN ('DIPROSES','SIAP') OR (status = 'MENUNGGU_BAYAR' AND bukti_at IS NOT NULL))").all(hariIni)) {
      db.prepare('UPDATE pesanan SET telat_diingatkan = 2 WHERE id = ?').run(p.id);
      toko.kirimPusat(`🧾 Belum tuntas dari ${p.tanggal_ambil} | ${namaOutlet(p.outlet)} | ${kode(p.nomor)} | ${p.nama} (${p.jid.split('@')[0]}) | ${rp(p.total)} | ${p.status}`);
    }

    // Potong stok untuk pesanan yang baru lunas atau hari ambilnya baru tiba
    const stok = buatStok(toko);
    stok.catatPemakaian();

    // Sekali tiap pagi saat buka: bahan yang menipis, ke manager outletnya dan ke pusat
    if (menitHari(sekarang) >= config.jam.buka && giliran(`menipis:${hariIni}`, 1)) {
      const bagian = [];
      for (const o of toko.outletAktif()) {
        const daftar = stok.menipis(o.kode);
        if (!daftar.length) continue;
        toko.kirimKasir(o.kode, ['📉 Bahan menipis hari ini:', ...stok.barisMenipis(daftar, { denganJumlah: false })].join('\n'));
        bagian.push([`*${o.nama}*`, ...stok.barisMenipis(daftar)].join('\n'));
      }
      if (bagian.length) for (const n of config.pusat) toko.kirim(jidDariNomor(n), `📉 Bahan menipis\n${bagian.join('\n\n')}`);
    }

    for (const [jenis, jam, cocok] of JADWAL_LAPORAN) {
      // Resto yang tutup larut: laporan harian menunggu tutup, paling lambat 23.50 supaya masih di hari yang sama
      const mulai = jenis === 'harian' ? Math.max(jam, Math.min(config.jam.tutup, 23 * 60 + 50)) : jam;
      if (!config.pusat.size || !config.laporanOtomatis.has(jenis) || menitHari(sekarang) < mulai || !cocok(hariIni)) continue;
      if (giliran(`laporan:${jenis}:${hariIni}`, 1)) buatLaporan(toko).kirimPusat(jenis);
    }

    db.prepare('DELETE FROM pengingat WHERE terakhir < ?').run(new Date(sekarang - 3 * 24 * 60 * MENIT).toISOString());
    db.prepare(`DELETE FROM riwayat WHERE waktu < ? AND jid NOT LIKE '${AWALAN_CONTOH}%'`).run(new Date(sekarang - 3 * 24 * 60 * MENIT).toISOString());
    db.prepare('DELETE FROM pesan_masuk WHERE diterima_at < ?').run(new Date(sekarang - 3 * 24 * 60 * MENIT).toISOString());
  })();
}

module.exports = { jalankanTugas };
