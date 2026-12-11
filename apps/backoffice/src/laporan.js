// Ringkasan berkala dalam Markdown, untuk diunggah sebagai sumber di NotebookLM. Disusun kode, tanpa AI.
// Berisi angka keuangan; nama dan nomor customer tidak ikut.
const fs = require('fs');
const path = require('path');
const { rp, bisaDikirimi } = require('./toko');
const { buatKeuangan, tanpaNomor } = require('./keuangan');
const { buatAnalitik } = require('./analitik');
const { buatStok, fmtJumlah } = require('./stok');
const { jidDariNomor } = require('./config');
const { tambahHari, labelTanggal, menitHari, dariMenit } = require('./waktu');

const JENIS = { harian: 'Hari ini', mingguan: '7 hari terakhir', 'bulan-ini': 'Bulan ini', bulanan: 'Bulan lalu', triwulan: 'Triwulan lalu' };

const awalBulan = (t) => `${t.slice(0, 7)}-01`;
const awalTriwulan = (t) => `${t.slice(0, 4)}-${String(Math.floor((Number(t.slice(5, 7)) - 1) / 3) * 3 + 1).padStart(2, '0')}-01`;

// { dari, sampai, sebelum: { dari, sampai } }. Pembandingnya periode sepanjang itu tepat sebelumnya.
function periode(jenis, hariIni) {
  const rentang = (dari, sampai) => ({ dari, sampai });
  if (jenis === 'harian') {
    const kemarin = tambahHari(hariIni, -1);
    return { ...rentang(hariIni, hariIni), sebelum: rentang(kemarin, kemarin) };
  }
  if (jenis === 'mingguan') return { ...rentang(tambahHari(hariIni, -7), tambahHari(hariIni, -1)), sebelum: rentang(tambahHari(hariIni, -14), tambahHari(hariIni, -8)) };
  if (jenis === 'bulan-ini') {
    const akhirLalu = tambahHari(awalBulan(hariIni), -1);
    const samaTanggal = `${akhirLalu.slice(0, 7)}-${hariIni.slice(8)}`;
    return { ...rentang(awalBulan(hariIni), hariIni), sebelum: rentang(awalBulan(akhirLalu), samaTanggal < akhirLalu ? samaTanggal : akhirLalu) };
  }
  const awal = jenis === 'triwulan' ? awalTriwulan : awalBulan;
  const sampai = tambahHari(awal(hariIni), -1);
  const sebelumSampai = tambahHari(awal(sampai), -1);
  return { ...rentang(awal(sampai), sampai), sebelum: rentang(awal(sebelumSampai), sebelumSampai) };
}

const rupiah = (n) => (n < 0 ? `-${rp(-n)}` : rp(n));
const persen = (n, dari) => (dari ? `${Math.round((n / dari) * 100)}%` : '-');
const sel = (x) => String(x ?? '').replace(/\|/g, '/').replace(/\s+/g, ' ');
const tabel = (kepala, baris) => (baris.length
  ? [`| ${kepala.join(' | ')} |`, `| ${kepala.map(() => '---').join(' | ')} |`, ...baris.map((b) => `| ${b.map(sel).join(' | ')} |`)].join('\n')
  : 'Tidak ada.');

function buatLaporan(toko) {
  const { db, config, petaOutlet } = toko;
  const keuangan = buatKeuangan(toko);
  const analitik = buatAnalitik(toko);
  const stok = buatStok(toko);
  const nama = (k) => petaOutlet.get(k)?.nama || k || 'tidak diketahui';

  function buat(jenis) {
    if (!Object.hasOwn(JENIS, jenis)) return null;
    const p = periode(jenis, toko.hariIni());
    const u = keuangan.rinci(p);
    const dulu = keuangan.rinci(p.sebelum).total;
    const t = u.total;
    // Gaji dan sewa dicatat bulanan, jadi laba bersih hanya masuk akal untuk periode sebulan ke atas
    const panjang = !['harian', 'mingguan'].includes(jenis);
    const tanggalan = p.dari === p.sampai ? labelTanggal(p.dari) : `${labelTanggal(p.dari)} sampai ${labelTanggal(p.sampai)}`;
    const judul = `Laporan ${config.menu.merek}: ${JENIS[jenis].toLowerCase()} (${tanggalan})`;

    const catatan = [
      config.kantor
        ? 'Penjualan tidak termasuk pajak dan dihitung di hari pesanan dibayar. Sumbernya pesanan yang tercatat lunas di bot pemesanan resto; yang tidak lewat bot tidak ada di sini.'
        : 'Penjualan tidak termasuk pajak dan dihitung di hari pesanan diambil. Sumbernya pre-order WhatsApp dan yang dicatat di kasir; yang tidak dicatat tidak ada di sini.',
      'Laba kotor = penjualan − modal bahan − bahan terbuang − selisih stok − selisih kiriman dapur pusat. Laba bersih = laba kotor − biaya operasional. Ini alat pantau, bukan laporan akuntansi.',
      'Tidak ada data iklan, kampanye, atau pesaing.',
      ...(panjang ? [] : ['Gaji dan sewa dicatat bulanan, jadi laba bersih tidak dihitung untuk periode sependek ini.']),
      ...(stok.resepContoh() ? ['PERINGATAN: resep dan harga bahan masih contoh, jadi modal bahan dan laba belum nyata.'] : []),
      ...(analitik.adaDataContoh() ? ['PERINGATAN: berisi data contoh untuk presentasi, bukan penjualan sungguhan.'] : []),
      ...(t.pesananTanpaCatatanBahan ? [`${t.pesananTanpaCatatanBahan} pesanan tidak punya catatan bahan, jadi modal terhitung lebih kecil.`] : []),
      ...(t.pesanan && !t.adaHitungStok ? ['Tidak ada hitung sisa bahan yang bisa dibandingkan, jadi bahan yang hilang belum terlihat.'] : []),
      ...(t.biayaMenungguPersetujuan ? [`Ada biaya ${rp(t.biayaMenungguPersetujuan)} yang belum disetujui dan belum dikurangkan.`] : []),
    ];

    const banding = dulu.penjualan
      ? `periode sebelumnya ${rp(dulu.penjualan)}, ${t.penjualan >= dulu.penjualan ? 'naik' : 'turun'} ${Math.abs(Math.round(((t.penjualan - dulu.penjualan) / dulu.penjualan) * 100))}%`
      : 'periode sebelumnya tidak ada penjualan';
    const margin = t.penjualan ? t.labaKotor / t.penjualan : 0;
    const ringkasan = [
      `Penjualan: ${rp(t.penjualan)} dari ${t.pesanan} pesanan (${banding})`,
      `Modal bahan: ${rp(t.modalBahan)} (${persen(t.modalBahan, t.penjualan)} dari penjualan${dulu.penjualan ? `; periode sebelumnya ${persen(dulu.modalBahan, dulu.penjualan)}` : ''})`,
      `Bahan terbuang: ${rupiah(t.bahanTerbuang)}`,
      `Saat sisa bahan dihitung, ${t.selisihStokKurang < 0 ? 'yang ada lebih banyak' : 'yang ada lebih sedikit'} dari catatan senilai ${rp(Math.abs(t.selisihStokKurang))}`,
      ...(t.selisihKirimanKurang ? [`Kiriman dari dapur pusat yang diterima ${t.selisihKirimanKurang < 0 ? 'lebih banyak' : 'lebih sedikit'} dari yang dikirim, senilai ${rp(Math.abs(t.selisihKirimanKurang))}`] : []),
      `Laba kotor: ${rupiah(t.labaKotor)} (${persen(t.labaKotor, t.penjualan)})`,
      `Biaya operasional yang tercatat: ${rp(t.totalBiayaOperasional)}`,
      ...(panjang ? [`Laba bersih: ${rupiah(t.labaBersih)} (${persen(t.labaBersih, t.penjualan)})`] : []),
      ...(panjang && margin > 0 && t.totalBiayaOperasional ? [`Perkiraan titik impas: penjualan ${rp(Math.round(t.totalBiayaOperasional / margin))} untuk menutup biaya operasional periode ini`] : []),
    ];

    const rentang = { dari: p.dari, sampai: p.sampai };
    const cabang = [...u.cabang].sort((a, b) => b.penjualan - a.penjualan).map((c) => {
      const a = analitik.angka({ ...rentang, outlet: c.kode });
      return [c.cabang, rp(c.penjualan), persen(c.modalBahan, c.penjualan), rupiah(c.bahanTerbuang + c.selisihStokKurang + c.selisihKirimanKurang), rp(c.totalBiayaOperasional),
        rupiah(c.labaKotor), ...(panjang ? [rupiah(c.labaBersih)] : []), a.ratingN ? `${Math.round(a.persenRekomendasi)}% dari ${a.ratingN}` : '-'];
    });

    // Sampai sebulan ditampilkan per hari, lebih dari itu per bulan
    const kunci = jenis === 'triwulan' ? 'substr(tanggal_ambil, 1, 7)' : 'tanggal_ambil';
    const deret = db.prepare(`SELECT ${kunci} AS waktu, COUNT(*) AS n, SUM(subtotal) AS penjualan FROM pesanan
      WHERE lunas_at IS NOT NULL AND status IN ('DIPROSES','SIAP','DIAMBIL') AND tanggal_ambil BETWEEN ? AND ? GROUP BY waktu ORDER BY waktu`).all(p.dari, p.sampai);

    const a = analitik.angka(rentang);
    const komplain = db.prepare('SELECT outlet, tanggal, teks, selesai_at FROM komplain WHERE tanggal BETWEEN ? AND ? ORDER BY id DESC LIMIT 30').all(p.dari, p.sampai);
    const ulasan = db.prepare('SELECT outlet, tanggal, ulasan FROM rating WHERE rekomendasi = 0 AND ulasan IS NOT NULL AND tanggal BETWEEN ? AND ? ORDER BY dibuat_at DESC LIMIT 20').all(p.dari, p.sampai);
    const butir = (daftar) => (daftar.length ? daftar.map((x) => `- ${x}`).join('\n') : 'Tidak ada.');

    const bagian = [
      `# ${judul}`,
      `Dibuat ${labelTanggal(toko.hariIni())} jam ${dariMenit(menitHari(toko.sekarang()))} WIB.`,
      `## Cara membaca\n${butir(catatan)}`,
      `## Ringkasan\n${butir(ringkasan)}`,
      `## Per cabang\n${tabel(['Cabang', 'Penjualan', 'Modal bahan', 'Terbuang dan hilang','Biaya operasional', 'Laba kotor', ...(panjang ? ['Laba bersih'] : []), 'Recommended'], cabang)}`,
      ...(jenis === 'harian' ? [] : [`## Penjualan ${jenis === 'triwulan' ? 'per bulan' : 'per hari'}\n${tabel(['Waktu', 'Pesanan', 'Penjualan'], deret.map((d) => [d.waktu, d.n, rp(d.penjualan)]))}`]),
      `## Menu terlaris\n${tabel(['Menu', 'Porsi', 'Nilai'], analitik.menuTerlaris(rentang, 10).map((m) => [m.nama, m.qty, rp(m.omzet)]))}`,
      `## Biaya operasional per kategori\n${tabel(['Kategori', 'Nominal'], Object.entries(t.biayaOperasional).sort((x, y) => y[1] - x[1]).map(([k, n]) => [k, rp(n)]))}\n\nBelanja bahan ${rp(t.belanjaBahan)} (tidak dikurangkan dari laba).`,
      `## Pengeluaran terbesar\n${tabel(['Tanggal', 'Cabang', 'Kategori', 'Nominal', 'Keterangan'], u.biayaTerbesar.map((b) => [b.tanggal, b.cabang, b.kategori, rp(b.nominal), b.keterangan]))}`,
      `## Bahan terbuang\n${tabel(['Tanggal', 'Cabang', 'Bahan', 'Jumlah', 'Nilai', 'Alasan'], u.terbuang.map((x) => [x.tanggal, x.cabang, x.bahan, `${fmtJumlah(x.jumlah)} ${x.satuan}`, rp(x.rupiah), x.alasan]))}`,
      `## Selisih stok per bahan (minus = kurang)\n${tabel(['Cabang', 'Bahan', 'Selisih', 'Nilai'], u.selisihStok.map((x) => [x.cabang, x.bahan, `${fmtJumlah(x.jumlah)} ${x.satuan}`, rupiah(x.rupiah)]))}`,
      ...(u.kirimanTidakSama.length ? [`## Kiriman dapur pusat yang tidak sama\n${tabel(['Tanggal', 'Cabang', 'Bahan', 'Dikirim', 'Diterima'], u.kirimanTidakSama.map((x) => [x.tanggal, x.cabang, x.bahan, `${fmtJumlah(x.dikirim)} ${x.satuan}`, `${fmtJumlah(x.diterima)} ${x.satuan}`]))}`] : []),
      // Pelanggan, komplain, dan ulasan datang dari chat customer, yang tidak ada di mode kantor
      ...(config.kantor ? [] : [`## Pelanggan dan layanan\n${butir([
        `Pelanggan WhatsApp: ${a.pelanggan}, yang pesan lebih dari sekali: ${a.langganan}`,
        `Pesanan batal atau tidak dibayar: ${Math.round(a.persenGagal)}%`,
        `Recommended: ${a.ratingN ? `${Math.round(a.persenRekomendasi)}% dari ${a.ratingN} penilaian` : 'belum ada penilaian'}`,
        ...analitik.alasanGagal(rentang).slice(0, 5).map((x) => `Penyebab gagal: ${tanpaNomor(x.alasan)} (${x.n} kali)`),
      ])}`,
      `## Komplain\n${butir(komplain.map((k) => `${k.tanggal}, ${nama(k.outlet)}, ${k.selesai_at ? 'selesai' : 'terbuka'}: ${sel(tanpaNomor(k.teks))}`))}`,
      `## Ulasan yang tidak merekomendasikan\n${butir(ulasan.map((x) => `${x.tanggal}, ${nama(x.outlet)}: ${sel(tanpaNomor(x.ulasan))}`))}`]),
    ];

    return {
      judul,
      nama: `${config.menu.merek.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'laporan'}-${jenis}-${p.sampai}.md`,
      teks: `${bagian.join('\n\n')}\n`,
      kosong: !u.cabang.length && !komplain.length,
    };
  }

  // Dikirim ke WhatsApp sebagai file. false kalau periodenya tidak punya data.
  function kirim(jid, jenis) {
    const l = buat(jenis);
    if (!l || l.kosong) return false;
    fs.mkdirSync(config.dirLaporan, { recursive: true });
    const file = path.join(config.dirLaporan, l.nama);
    fs.writeFileSync(file, l.teks);
    toko.kirim(jid, `📄 ${l.judul}\nUnggah ke NotebookLM sebagai sumber, lalu buat Video Overview atau Infographic. Contoh perintahnya ada di web, menu Laporan.`, file);
    return true;
  }

  const kirimPusat = (jenis) => [...config.pusat].map(jidDariNomor).filter(bisaDikirimi).forEach((jid) => kirim(jid, jenis));

  return { buat, kirim, kirimPusat };
}

module.exports = { buatLaporan, periode, JENIS };
