// Angka untuk dashboard owner, dari pre-order WhatsApp dan penjualan yang dicatat di layar kasir.
// Omzet = pesanan yang sudah dilunasi dan tidak dibatalkan, dihitung pada tanggal dipesan.
const { tambahHari } = require('./waktu');
const { AWALAN_CONTOH } = require('./config');

const LUNAS = "lunas_at IS NOT NULL AND status <> 'BATAL'";
// Pesanan yang diganti customer bukan pesanan gagal: penggantinya sudah terhitung
const NYATA = "batal_alasan IS NOT 'diubah customer'";
const GAGAL = `status IN ('BATAL','KEDALUWARSA') AND ${NYATA}`;

function median(angka) {
  if (!angka.length) return null;
  const urut = [...angka].sort((a, b) => a - b);
  const tengah = Math.floor(urut.length / 2);
  return urut.length % 2 ? urut[tengah] : (urut[tengah - 1] + urut[tengah]) / 2;
}

function buatAnalitik(toko) {
  const { db, config } = toko;

  function rentang(hari) {
    const sampai = toko.hariIni();
    const dari = tambahHari(sampai, 1 - hari);
    return { hari, dari, sampai, sebelumDari: tambahHari(dari, -hari), sebelumSampai: tambahHari(dari, -1) };
  }

  const saring = (outlet, kolom = 'outlet') => (outlet ? ` AND ${kolom} = @outlet` : '');
  const semua = (sql, p) => db.prepare(sql).all(p);
  const satu = (sql, p) => db.prepare(sql).get(p);

  function angka({ dari, sampai, outlet = null }) {
    const p = { dari, sampai, outlet };
    const w = `tanggal BETWEEN @dari AND @sampai${saring(outlet)}`;
    const a = satu(`SELECT
        COALESCE(SUM(${NYATA}), 0) AS pesanan,
        COALESCE(SUM(${LUNAS}), 0) AS lunas,
        COALESCE(SUM(CASE WHEN ${LUNAS} THEN total END), 0) AS omzet,
        COALESCE(SUM(status = 'DIAMBIL'), 0) AS selesai,
        COALESCE(SUM(status = 'BATAL' AND ${NYATA}), 0) AS batal,
        COALESCE(SUM(status = 'KEDALUWARSA'), 0) AS kedaluwarsa,
        COALESCE(SUM(CASE WHEN ${GAGAL} THEN total END), 0) AS hilang,
        COALESCE(SUM(perlu_refund = 1 AND refund_at IS NULL), 0) AS refundBelum,
        COALESCE(SUM(CASE WHEN perlu_refund = 1 AND refund_at IS NULL THEN total END), 0) AS refundBelumRp,
        COUNT(DISTINCT CASE WHEN ${LUNAS} AND kanal = 'WA' THEN jid END) AS pelanggan
      FROM pesanan WHERE ${w}`, p);
    const langganan = satu(`SELECT COUNT(*) AS n FROM (SELECT jid FROM pesanan WHERE ${w} AND ${LUNAS} AND kanal = 'WA' GROUP BY jid HAVING COUNT(*) > 1)`, p).n;
    const r = satu(`SELECT COUNT(*) AS n, 100.0 * AVG(rekomendasi) AS persen FROM rating WHERE ${w}`, p);
    const k = satu(`SELECT COUNT(*) AS n, COALESCE(SUM(selesai_at IS NULL), 0) AS terbuka FROM komplain WHERE ${w}`, p);
    return {
      ...a, langganan,
      rata: a.lunas ? Math.round(a.omzet / a.lunas) : 0,
      persenGagal: a.pesanan ? ((a.batal + a.kedaluwarsa) / a.pesanan) * 100 : 0,
      ratingN: r.n, persenRekomendasi: r.persen,
      komplain: k.n, komplainTerbuka: k.terbuka,
    };
  }

  function harian({ dari, sampai, outlet = null }) {
    const baris = new Map(semua(`SELECT tanggal, COALESCE(SUM(${LUNAS}), 0) AS pesanan, COALESCE(SUM(CASE WHEN ${LUNAS} THEN total END), 0) AS omzet
      FROM pesanan WHERE tanggal BETWEEN @dari AND @sampai${saring(outlet)} GROUP BY tanggal`, { dari, sampai, outlet }).map((b) => [b.tanggal, b]));
    const hasil = [];
    for (let t = dari; t <= sampai; t = tambahHari(t, 1)) hasil.push(baris.get(t) || { tanggal: t, pesanan: 0, omzet: 0 });
    return hasil;
  }

  // Omzet per jam dibayar (WIB), untuk grafik "hari ini"
  function omzetPerJam({ dari, sampai, outlet = null }) {
    const baris = new Map(semua(`SELECT CAST(strftime('%H', lunas_at, '+7 hours') AS INTEGER) AS jam, COUNT(*) AS pesanan, COALESCE(SUM(total), 0) AS omzet FROM pesanan
      WHERE tanggal BETWEEN @dari AND @sampai AND ${LUNAS}${saring(outlet)} GROUP BY jam`, { dari, sampai, outlet }).map((b) => [b.jam, b]));
    const buka = Math.floor(config.jam.buka / 60);
    const tutup = Math.ceil(config.jam.tutup / 60);
    return Array.from({ length: tutup - buka }, (_, i) => baris.get(buka + i) || { jam: buka + i, pesanan: 0, omzet: 0 }).map((b, i) => ({ ...b, jam: buka + i }));
  }

  function perJam({ dari, sampai, outlet = null }) {
    const baris = new Map(semua(`SELECT CAST(strftime('%H', dibuat_at, '+7 hours') AS INTEGER) AS jam, COUNT(*) AS n FROM pesanan
      WHERE tanggal BETWEEN @dari AND @sampai AND ${NYATA}${saring(outlet)} GROUP BY jam`, { dari, sampai, outlet }).map((b) => [b.jam, b.n]));
    const buka = Math.floor(config.jam.buka / 60);
    const tutup = Math.ceil(config.jam.tutup / 60);
    return Array.from({ length: tutup - buka }, (_, i) => ({ jam: buka + i, n: baris.get(buka + i) || 0 }));
  }

  // Rata-rata omzet per hari dalam seminggu, Senin dulu
  function perHari(opsi) {
    const jumlah = Array.from({ length: 7 }, () => ({ omzet: 0, hari: 0 }));
    for (const h of harian(opsi)) {
      const i = (new Date(`${h.tanggal}T12:00:00+07:00`).getUTCDay() + 6) % 7;
      jumlah[i].omzet += h.omzet;
      jumlah[i].hari += 1;
    }
    return ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'].map((nama, i) => ({ nama, omzet: jumlah[i].hari ? Math.round(jumlah[i].omzet / jumlah[i].hari) : 0 }));
  }

  function menuTerlaris({ dari, sampai, outlet = null }, batas = 10) {
    const baris = semua(`SELECT i.menu_id, SUM(i.qty) AS qty, SUM(i.qty * i.harga) AS omzet
      FROM pesanan_item i JOIN pesanan p ON p.id = i.pesanan_id
      WHERE p.tanggal BETWEEN @dari AND @sampai AND p.lunas_at IS NOT NULL AND p.status <> 'BATAL'${saring(outlet, 'p.outlet')}
      GROUP BY i.menu_id ORDER BY omzet DESC`, { dari, sampai, outlet });
    return baris.slice(0, batas).map((b) => ({ ...b, nama: toko.petaMenu.get(b.menu_id)?.nama || b.menu_id }));
  }

  const bayar = ({ dari, sampai, outlet = null }) => semua(`SELECT metode, COUNT(*) AS n, SUM(total) AS omzet FROM pesanan
    WHERE tanggal BETWEEN @dari AND @sampai AND ${LUNAS}${saring(outlet)} GROUP BY metode ORDER BY metode`, { dari, sampai, outlet });

  const alasanGagal = ({ dari, sampai, outlet = null }) => semua(`SELECT
      CASE WHEN status = 'KEDALUWARSA' AND metode = 'TUNAI' THEN 'Cash: tidak datang membayar'
           WHEN status = 'KEDALUWARSA' THEN 'QR: tidak dibayar'
           WHEN batal_alasan = 'dibatalkan customer' THEN 'Dibatalkan customer'
           ELSE 'Dibatalkan outlet: ' || COALESCE(batal_alasan, 'tanpa alasan') END AS alasan,
      COUNT(*) AS n, SUM(total) AS nilai
    FROM pesanan WHERE tanggal BETWEEN @dari AND @sampai AND ${GAGAL}${saring(outlet)} GROUP BY alasan ORDER BY nilai DESC`, { dari, sampai, outlet });

  // Menit, nilai tengah: seberapa cepat outlet mengecek bayar, menyiapkan, dan seberapa lama pesanan menunggu diambil
  function kecepatan({ dari, sampai, outlet = null }) {
    const baris = semua(`SELECT metode, bukti_at, lunas_at, siap_at, diambil_at FROM pesanan
      WHERE tanggal BETWEEN @dari AND @sampai AND lunas_at IS NOT NULL${saring(outlet)}`, { dari, sampai, outlet });
    const selisih = (a, b) => median(baris.filter((x) => x[a] && x[b]).map((x) => (new Date(x[b]) - new Date(x[a])) / 60000));
    return { cekBayar: selisih('bukti_at', 'lunas_at'), siapkan: selisih('lunas_at', 'siap_at'), tungguAmbil: selisih('siap_at', 'diambil_at') };
  }

  // Satu "percakapan" = satu customer pada satu hari
  function corong({ dari, sampai }) {
    const p = { dari, sampai };
    const chat = `SELECT DISTINCT jid, date(waktu, '+7 hours') AS tgl FROM riwayat WHERE peran = 'user' AND date(waktu, '+7 hours') BETWEEN @dari AND @sampai`;
    const pesan = (syarat) => satu(`SELECT COUNT(*) AS n FROM (${chat}) c WHERE EXISTS
      (SELECT 1 FROM pesanan o WHERE o.jid = c.jid AND o.tanggal = c.tgl AND ${syarat})`, p).n;
    return [
      { tahap: 'Chat masuk', n: satu(`SELECT COUNT(*) AS n FROM (${chat})`, p).n },
      { tahap: 'Jadi pesanan', n: pesan('1') },
      { tahap: 'Dibayar', n: pesan('o.lunas_at IS NOT NULL') },
      { tahap: 'Diambil', n: pesan("o.status = 'DIAMBIL'") },
    ];
  }

  const perOutlet = (r) => config.outlet.map((o) => ({ o, ...angka({ ...r, outlet: o.kode }), ...kecepatan({ ...r, outlet: o.kode }) }))
    .sort((a, b) => b.omzet - a.omzet);

  // Kalimat yang menunjuk apa yang perlu ditindaklanjuti owner
  function sorotan(r, cabang = perOutlet(r)) {
    const total = angka(r);
    const hasil = [];
    const berisi = cabang.filter((c) => c.pesanan >= 10);
    const ujung = (f) => [...berisi].sort((a, b) => f(b) - f(a))[0];
    if (berisi.length > 1) {
      const gagal = ujung((c) => c.persenGagal);
      if (gagal.persenGagal > total.persenGagal * 1.15) {
        hasil.push({ nada: 'awas', outlet: gagal.o.kode, teks: `${gagal.o.nama}: ${gagal.persenGagal.toFixed(0)}% pesanan batal atau tidak dibayar (rata-rata semua cabang ${total.persenGagal.toFixed(0)}%).` });
      }
      const lambat = ujung((c) => c.cekBayar || 0);
      if (lambat.cekBayar) hasil.push({ nada: 'awas', outlet: lambat.o.kode, teks: `${lambat.o.nama} paling lama mengecek pembayaran: nilai tengah ${Math.round(lambat.cekBayar)} menit.` });
      const rating = [...berisi].filter((c) => c.ratingN >= 5).sort((a, b) => a.persenRekomendasi - b.persenRekomendasi)[0];
      if (rating) hasil.push({ nada: 'awas', outlet: rating.o.kode, teks: `Paling sedikit direkomendasikan: ${rating.o.nama}, ${Math.round(rating.persenRekomendasi)}% dari ${rating.ratingN} penilaian.` });
      hasil.push({ nada: 'baik', outlet: berisi[0].o.kode, teks: `Omzet tertinggi: ${berisi[0].o.nama}.` });
    }
    if (total.refundBelum) hasil.push({ nada: 'awas', teks: `${total.refundBelum} refund belum dikembalikan ke customer, total Rp${total.refundBelumRp.toLocaleString('id-ID')}.` });
    if (total.hilang) hasil.push({ nada: 'info', teks: `Rp${total.hilang.toLocaleString('id-ID')} tidak jadi masuk karena batal atau tidak dibayar.` });
    const jam = [...perJam(r)].sort((a, b) => b.n - a.n)[0];
    if (jam?.n) hasil.push({ nada: 'info', teks: `Jam tersibuk ${String(jam.jam).padStart(2, '0')}.00: siapkan stok dan orang sebelumnya.` });
    return hasil;
  }

  const adaDataContoh = () => !!db.prepare('SELECT 1 FROM pesanan WHERE jid LIKE ? LIMIT 1').get(`${AWALAN_CONTOH}%`);

  return { rentang, angka, harian, omzetPerJam, perJam, perHari, menuTerlaris, bayar, alasanGagal, kecepatan, corong, perOutlet, sorotan, adaDataContoh };
}

module.exports = { buatAnalitik };
