// Perintah nomor pusat: memantau outlet dan menangani komplain. Tanpa AI.
const { rp, kode } = require('../toko');
const { rapikan } = require('../parse');
const { buatBiaya } = require('../biaya');
const { buatLaporan } = require('../laporan');
const { buatStok } = require('../stok');

const bantuan = (kantor, notebooklm = false) => [
  '*Perintah pusat*',
  'rekap (atau omzet) : ringkasan hari ini per outlet',
  'rekap <kode outlet> (atau omzet <kode outlet>)',
  // Komplain datang dari chat customer, yang di mode kantor tidak dilayani di sini
  ...(kantor ? [] : [
    'komplain : komplain yang belum selesai',
    'balas <no komplain> <pesan>',
    'selesai <no komplain>',
  ]),
  'biaya : pengeluaran outlet yang menunggu persetujuan',
  'setuju <no biaya> / tolak <no biaya> <alasan>',
  'menipis : bahan yang hampir habis per outlet',
  'laporan [harian|mingguan|bulan ini|bulanan|triwulan] : file untuk NotebookLM',
  ...(notebooklm ? ['notebooklm [harian|mingguan|bulan ini|bulanan|triwulan] : unggah laporan ke NotebookLM (juga: notebooklm status, notebooklm baru)'] : []),
].join('\n');

const CATATAN_KANTOR = '_Hanya pesanan yang tercatat lunas di bot pemesanan resto. Yang tidak lewat bot tidak terhitung._';

function buatAlurPusat(toko) {
  const { db, config, petaOutlet } = toko;
  const biaya = buatBiaya(toko);
  const laporan = buatLaporan(toko);
  const stok = buatStok(toko);

  // Angka dari pre-order WA dan penjualan yang dicatat di layar kasir
  function ringkas(outlet) {
    const tgl = toko.hariIni();
    const p = db.prepare(`SELECT
        COALESCE(SUM(batal_alasan IS NOT 'diubah customer'), 0) AS masuk,
        COALESCE(SUM(status IN ('DIPROSES','SIAP')), 0) AS berjalan,
        COALESCE(SUM(status = 'DIAMBIL'), 0) AS selesai,
        COALESCE(SUM(status IN ('BATAL','KEDALUWARSA') AND batal_alasan IS NOT 'diubah customer'), 0) AS batal,
        COALESCE(SUM(CASE WHEN status IN ('DIPROSES','SIAP','DIAMBIL') THEN total END), 0) AS omzet,
        COALESCE(SUM(perlu_refund = 1 AND refund_at IS NULL), 0) AS refund
      FROM pesanan WHERE tanggal_ambil = ? AND outlet = ?`).get(tgl, outlet);
    const mendatang = db.prepare("SELECT COUNT(*) AS n FROM pesanan WHERE tanggal_ambil > ? AND outlet = ? AND status IN ('MENUNGGU_BAYAR','DIPROSES','SIAP')").get(tgl, outlet).n;
    const r = db.prepare('SELECT COUNT(*) AS n, SUM(rekomendasi) AS suka FROM rating WHERE tanggal = ? AND outlet = ?').get(tgl, outlet);
    const k = db.prepare('SELECT COUNT(*) AS n FROM komplain WHERE outlet = ? AND selesai_at IS NULL').get(outlet).n;
    return { ...p, ratingJumlah: r.n, ratingSuka: r.suka, komplain: k, mendatang, habis: toko.tandaHabis(outlet).map((t) => t.replace('*', '')), buka: toko.outletSudahBuka(outlet) };
  }

  function rekapSemua() {
    const data = config.outlet.map((o) => ({ o, r: ringkas(o.kode) }));
    const buka = data.filter((d) => d.r.buka);
    const aktif = data.filter((d) => d.r.buka || d.r.masuk || d.r.komplain || d.r.mendatang);
    const belum = data.filter((d) => !d.r.buka).map((d) => d.o.kode);
    const total = data.reduce((s, d) => s + d.r.omzet, 0);
    if (config.kantor) {
      return [
        `📊 *Penjualan tercatat, ${toko.hariIni()}*`,
        `Omzet: ${rp(total)}`,
        '',
        ...data.map(({ o, r }) => `*${o.kode}* ${o.nama}: ${r.selesai} pesanan lunas | ${rp(r.omzet)}`),
        '',
        CATATAN_KANTOR,
      ].join('\n');
    }
    return [
      `📊 *Penjualan tercatat, ${toko.hariIni()}*`,
      `Outlet buka: ${buka.length}/${data.length} | Omzet: ${rp(total)}`,
      '',
      ...aktif.map(({ o, r }) => [
        `*${o.kode}* ${o.nama} ${r.buka ? '🟢' : '🔴'}`,
        `pesanan ${r.masuk} (jalan ${r.berjalan}, selesai ${r.selesai}, batal ${r.batal}) | ${rp(r.omzet)}`,
        [
          r.ratingJumlah ? `recommended ${r.ratingSuka}/${r.ratingJumlah}` : '',
          r.komplain ? `komplain terbuka ${r.komplain}` : '',
          r.habis.length ? `habis ${r.habis.join(', ')}` : '',
          r.refund ? `refund belum beres ${r.refund}` : '',
          r.mendatang ? `terjadwal ${r.mendatang}` : '',
        ].filter(Boolean).join(' | '),
      ].filter(Boolean).join('\n')),
      belum.length ? `\nTidak buka: ${belum.slice(0, 30).join(', ')}${belum.length > 30 ? ` dan ${belum.length - 30} lainnya` : ''}` : '',
      '\n_Pre-order WA dan yang dicatat di kasir. Penjualan yang tidak dicatat tidak terhitung._',
    ].filter(Boolean).join('\n');
  }

  function rekapOutlet(kodeOutlet) {
    const o = petaOutlet.get(kodeOutlet);
    if (!o) return `Outlet ${kodeOutlet} tidak ada.`;
    const r = ringkas(o.kode);
    const daftar = db.prepare('SELECT * FROM pesanan WHERE tanggal_ambil = ? AND outlet = ? ORDER BY nomor DESC LIMIT 15').all(toko.hariIni(), o.kode);
    return [
      config.kantor ? `*${o.nama}*` : `*${o.nama}* ${r.buka ? '🟢 buka' : '🔴 tidak buka'}`,
      `Omzet: ${rp(r.omzet)} | selesai ${r.selesai} | berjalan ${r.berjalan} | batal ${r.batal}`,
      r.habis.length ? `Habis: ${r.habis.map((id) => toko.petaMenu.get(id)?.nama || id).join(', ')}` : '',
      r.mendatang ? `Pre-order hari mendatang: ${r.mendatang}` : '',
      ...daftar.map((p) => (config.kantor ? `${kode(p.nomor)} ${p.nama} ${rp(p.total)}` : `${kode(p.nomor)} ${p.status} ${rp(p.total)}`)),
    ].filter(Boolean).join('\n');
  }

  function balasKomplain(id, pesan, aktor) {
    const k = db.prepare('SELECT * FROM komplain WHERE id = ?').get(id);
    if (!k || !pesan || config.kantor) return false;
    toko.kirim(k.jid, `💬 Kantor pusat ${config.menu.merek}: ${pesan}`);
    toko.catat(aktor, 'BALAS_KOMPLAIN', k.pesanan_id, `${k.id}: ${pesan}`);
    return true;
  }

  function tutupKomplain(id, aktor) {
    const k = db.prepare('SELECT * FROM komplain WHERE id = ?').get(id);
    if (!k || config.kantor) return false;
    db.prepare('UPDATE komplain SET selesai_at = ? WHERE id = ? AND selesai_at IS NULL').run(toko.iso(), k.id);
    toko.catat(aktor, 'KOMPLAIN_SELESAI', k.pesanan_id, String(k.id));
    return true;
  }

  // bolehTanya: teks yang bukan perintah dikembalikan sebagai { tanya } untuk dijawab AI
  function tangani({ jid, teks, media }, { bolehTanya = false } = {}) {
    const balas = (isi) => toko.kirim(jid, isi);
    const asli = String(teks || '').trim().replace(/\s+/g, ' ');
    const t = rapikan(asli);
    // "omzet" = "rekap": dipakai nomor yang juga kasir bot pemesanan, yang "rekap"-nya sudah milik bot itu
    if (t === 'rekap' || t === 'omzet') return balas(rekapSemua());

    let m = /^(?:rekap|omzet) ([a-z0-9]{2,8})$/.exec(t);
    if (m) return balas(rekapOutlet(m[1].toUpperCase()));

    if (t === 'menipis') {
      stok.catatPemakaian();
      const bagian = toko.outletAktif().map((o) => [o, stok.menipis(o.kode)]).filter(([, d]) => d.length)
        .map(([o, d]) => [`*${o.nama}*`, ...stok.barisMenipis(d)].join('\n'));
      return balas(bagian.length ? `Bahan menipis\n${bagian.join('\n\n')}` : 'Tidak ada bahan yang menipis menurut catatan.');
    }

    m = /^laporan(?: (harian|mingguan|bulan ini|bulanan|triwulan))?$/.exec(t);
    if (m) {
      const jenis = (m[1] || 'mingguan').replace(' ', '-');
      return laporan.kirim(jid, jenis) ? undefined : balas('Belum ada data untuk periode itu.');
    }

    if (t === 'biaya') {
      const daftar = biaya.menunggu();
      return balas(daftar.length ? ['Menunggu persetujuan:', ...daftar.map(biaya.uraian)].join('\n') : 'Tidak ada biaya yang menunggu persetujuan.');
    }
    const keputusan = /^(setuju|tolak) #?(\d+)(?: (.+))?$/i.exec(asli);
    if (keputusan) {
      const [, aksi, id, alasan] = keputusan;
      const setuju = aksi.toLowerCase() === 'setuju';
      if (setuju && alasan) return balas(`Kalau maksudnya menyetujui, kirim: setuju ${id}`);
      const b = biaya.putuskan(Number(id), setuju, jid, alasan);
      return balas(b ? `${setuju ? '✅ Disetujui' : '❌ Ditolak'}: ${biaya.uraian(b)}` : `Biaya ${id} tidak ada atau sudah diputuskan.`);
    }

    if (t === 'komplain') {
      const daftar = db.prepare('SELECT * FROM komplain WHERE selesai_at IS NULL ORDER BY id LIMIT 20').all();
      return balas(daftar.length
        ? daftar.map((k) => `${k.id}. ${k.outlet || '-'} | ${k.nama || '-'} | ${k.tanggal}\n"${k.teks.slice(0, 120)}"`).join('\n')
        : 'Tidak ada komplain terbuka.');
    }

    m = /^(balas|selesai) #?(\d+)(?: (.+))?$/i.exec(asli);
    if (m) {
      const k = db.prepare('SELECT * FROM komplain WHERE id = ?').get(Number(m[2]));
      if (!k) return balas(`Komplain ${m[2]} tidak ada.`);
      // Komplain di mode kantor salinan dari bot pemesanan: tidak ada nomor customer di sini, dan penutupnya kasir di sana
      if (config.kantor) return balas('Komplain di sini hanya untuk dibaca. Balas customer dan tutup komplainnya lewat kasir di bot pemesanan.');
      if (m[1].toLowerCase() === 'balas') {
        if (!m[3]) return balas(`Tulis pesannya: balas ${k.id} <pesan>`);
        balasKomplain(k.id, m[3], jid);
        return balas('✅ Terkirim ke customer.');
      }
      if (m[3]) return balas(`Kalau mau menutup komplain, kirim: selesai ${k.id}`);
      tutupKomplain(k.id, jid);
      return balas(`✅ Komplain ${k.id} ditutup.`);
    }

    // Perintah yang salah ketik dijawab daftar perintah, supaya tidak dikira sudah dijalankan oleh AI.
    // Kata seperti "menu" atau "laporan" hanya dianggap perintah kalau berdiri sendiri (atau nyaris), jadi
    // "menu apa yang paling untung?" dan "laporan minggu lalu kok turun?" tetap dijawab AI seperti di web.
    const perintahSalahKetik = /^(setuju|tolak|balas|selesai)\b/.test(t) || /^(bantuan|help|menu)$/.test(t) || /^laporan( \S+)?$/.test(t);
    if (bolehTanya && t && !media && !perintahSalahKetik) return { tanya: asli };
    const daftarPerintah = bantuan(config.kantor, config.notebooklm.aktif);
    return balas(bolehTanya ? `${daftarPerintah}\n\nPertanyaan lain boleh langsung ditulis, dijawab AI.` : daftarPerintah);
  }

  return { tangani, ringkas, balasKomplain, tutupKomplain };
}

module.exports = { buatAlurPusat };
