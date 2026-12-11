// Usulan tindakan dari asisten AI. AI hanya bisa menulis di sini; yang menjalankan tindakan adalah kode,
// sesudah owner sendiri membalas "ya <kode>" ke pesan konfirmasi yang disusun kode dari data (bukan oleh AI).
// Kodenya tidak pernah diberikan ke AI.
const crypto = require('node:crypto');

// Tanpa 0/O/1/I/L supaya tidak salah baca
const HURUF = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const PANJANG_KODE = 4;
const BERLAKU_MENIT = 10;
const MAKS_MENUNGGU = 5;
const MAKS_JALAN_24_JAM = 20;
const POLA = /^(ya|batal) #?([a-z0-9]{4})$/;

const rapikan = (teks) => String(teks || '').toLowerCase().replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '').trim();

const ALASAN_STATUS = {
  DIJALANKAN: 'Usulan itu sudah dijalankan.',
  DIBATALKAN: 'Usulan itu sudah dibatalkan.',
  KEDALUWARSA: 'Usulan itu sudah kedaluwarsa. Minta asisten mengajukannya lagi kalau masih perlu.',
};

// jenisAksi: { [jenis]: { siapkan(data) -> { galat } | { data, ringkasan }, jalankan(data, jid) -> { ok, pesan } } }
// jalankan boleh mengembalikan { ok: true, pesan, lanjut } untuk kerja yang butuh jaringan: pesan terkirim sekarang,
// lanjut() dijalankan sesudahnya (usulannya sudah diklaim, jadi "ya" kedua tidak bisa menjalankannya lagi) dan
// hasil akhirnya dikirim terpisah.
function buatUsulan(toko, jenisAksi) {
  const { db } = toko;
  const aktor = (jid) => `asisten:${jid}`;
  const berjalan = new Set();

  const bentukKode = () => Array.from({ length: PANJANG_KODE }, () => HURUF[crypto.randomInt(HURUF.length)]).join('');
  const jam = (jamLalu) => new Date(toko.sekarang().getTime() - jamLalu * 3600 * 1000).toISOString();

  function kedaluwarsakan() {
    db.prepare("UPDATE usulan_aksi SET status = 'KEDALUWARSA', diputus_at = ? WHERE status = 'MENUNGGU' AND berlaku_sampai < ?")
      .run(toko.iso(), toko.iso());
  }

  const jumlahJalan = () => db.prepare("SELECT COUNT(*) AS n FROM usulan_aksi WHERE status = 'DIJALANKAN' AND diputus_at >= ?").get(jam(24)).n;

  function pesanKonfirmasi(u) {
    return [
      '🔔 Usulan asisten, BELUM dijalankan',
      u.ringkasan,
      '',
      `Balas *ya ${u.kode}* untuk menjalankan, atau *batal ${u.kode}*.`,
      `Berlaku ${BERLAKU_MENIT} menit.`,
    ].join('\n');
  }

  // Dipanggil dari tool asisten. Tidak mengubah data apa pun selain tabel usulan.
  function ajukan({ jid, jenis, data }) {
    const aksi = jenisAksi[jenis];
    if (!aksi) return { sukses: false, pesan: 'Jenis tindakan tidak dikenal.' };
    kedaluwarsakan();
    const siap = aksi.siapkan(data || {});
    if (siap.galat) return { sukses: false, pesan: siap.galat };

    const isi = JSON.stringify(siap.data);
    const menunggu = db.prepare("SELECT * FROM usulan_aksi WHERE jid = ? AND status = 'MENUNGGU'").all(jid);
    // Usulan yang sama diajukan dua kali: pakai yang lama, jangan menumpuk
    const kembar = menunggu.find((u) => u.jenis === jenis && u.data === isi);
    if (kembar) return { sukses: true, usulan: kembar, pesanKonfirmasi: pesanKonfirmasi(kembar) };
    if (menunggu.length >= MAKS_MENUNGGU) return { sukses: false, pesan: `Sudah ada ${menunggu.length} usulan yang menunggu konfirmasi owner. Minta owner menjawabnya dulu.` };
    if (jumlahJalan() >= MAKS_JALAN_24_JAM) return { sukses: false, pesan: 'Batas tindakan lewat asisten untuk 24 jam terakhir sudah tercapai. Owner mengerjakannya dengan perintah manual.' };

    const berlaku = new Date(toko.sekarang().getTime() + BERLAKU_MENIT * 60000).toISOString();
    for (let coba = 0; coba < 10; coba += 1) {
      const kode = bentukKode();
      try {
        db.prepare(`INSERT INTO usulan_aksi (kode, jid, jenis, data, ringkasan, status, dibuat_at, berlaku_sampai)
          VALUES (?, ?, ?, ?, ?, 'MENUNGGU', ?, ?)`).run(kode, jid, jenis, isi, siap.ringkasan, toko.iso(), berlaku);
      } catch (err) {
        if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') continue; // kode kebetulan sama dengan yang lama
        throw err;
      }
      const u = db.prepare('SELECT * FROM usulan_aksi WHERE kode = ?').get(kode);
      toko.catat(aktor(jid), 'ASISTEN_USUL', null, `${kode} ${jenis} ${isi}`.slice(0, 500));
      return { sukses: true, usulan: u, pesanKonfirmasi: pesanKonfirmasi(u) };
    }
    return { sukses: false, pesan: 'Gagal membuat kode usulan, coba lagi.' };
  }

  // Pesan owner yang berbentuk "ya <kode>" atau "batal <kode>" untuk usulannya sendiri. Selain itu null.
  function kenali(jid, teks) {
    const m = POLA.exec(rapikan(teks));
    if (!m) return null;
    const u = db.prepare('SELECT * FROM usulan_aksi WHERE kode = ? AND jid = ?').get(m[2].toUpperCase(), jid);
    return u ? { kata: m[1], kode: u.kode } : null;
  }

  const cocok = (jid, teks) => !!kenali(jid, teks);

  // Kerja lanjutan sesudah "ya": hasil akhirnya dicatat dan dikirim ke owner. Galat apa pun tidak boleh lolos tanpa jejak.
  function lanjutkan(u, kerja, jid) {
    const janji = Promise.resolve()
      .then(kerja)
      .catch((err) => {
        console.error(`❌ Usulan ${u.kode} (${u.jenis}) gagal:`, err.message);
        return { ok: false, pesan: 'Gagal dijalankan.' };
      })
      .then((hasil) => {
        if (hasil.ok) {
          db.prepare('UPDATE usulan_aksi SET hasil = ? WHERE id = ?').run(hasil.pesan, u.id);
          toko.catat(aktor(jid), 'ASISTEN_JALAN', null, `${u.kode} ${u.jenis} ${u.data}`.slice(0, 500));
          toko.kirim(jid, hasil.pesan);
        } else {
          db.prepare("UPDATE usulan_aksi SET status = 'GAGAL', hasil = ? WHERE id = ?").run(hasil.pesan, u.id);
          toko.catat(aktor(jid), 'ASISTEN_GAGAL', null, `${u.kode} ${hasil.pesan}`.slice(0, 300));
          toko.kirim(jid, `⚠️ Tidak dijalankan: ${hasil.pesan}`);
        }
      })
      .catch((err) => console.error(`❌ Mencatat hasil usulan ${u.kode}:`, err.message));
    berjalan.add(janji);
    void janji.finally(() => berjalan.delete(janji));
  }

  // Menunggu semua kerja lanjutan selesai (dipakai tes dan saat mematikan proses)
  const selesai = () => Promise.all(berjalan).then(() => undefined);

  // true = pesan ini milik usulan dan sudah dijawab. false = bukan urusan usulan, proses seperti biasa.
  function tangani(jid, teks) {
    const dikenali = kenali(jid, teks);
    if (!dikenali) return false;
    kedaluwarsakan();
    const balas = (isi) => toko.kirim(jid, isi);
    const u = db.prepare('SELECT * FROM usulan_aksi WHERE kode = ? AND jid = ?').get(dikenali.kode, jid);

    if (u.status !== 'MENUNGGU') {
      balas(u.status === 'GAGAL' ? `Usulan itu tidak jadi dijalankan: ${u.hasil}` : ALASAN_STATUS[u.status]);
      return true;
    }
    if (dikenali.kata === 'batal') {
      db.prepare("UPDATE usulan_aksi SET status = 'DIBATALKAN', diputus_at = ? WHERE id = ? AND status = 'MENUNGGU'").run(toko.iso(), u.id);
      toko.catat(aktor(jid), 'ASISTEN_BATAL', null, u.kode);
      balas(`❌ Usulan dibatalkan, tidak ada yang diubah.\n${u.ringkasan}`);
      return true;
    }

    const jalankan = db.transaction(() => {
      // Klaim dulu: dua balasan "ya" yang berebut tidak bisa sama-sama menjalankan
      if (!db.prepare("UPDATE usulan_aksi SET status = 'DIJALANKAN', diputus_at = ? WHERE id = ? AND status = 'MENUNGGU'").run(toko.iso(), u.id).changes) {
        return { ok: false, pesan: 'Usulan itu sudah diproses.', sudahDiproses: true };
      }
      if (jumlahJalan() > MAKS_JALAN_24_JAM) return { ok: false, pesan: 'Batas tindakan lewat asisten untuk 24 jam terakhir sudah tercapai.' };
      const hasil = jenisAksi[u.jenis].jalankan(JSON.parse(u.data), jid);
      if (hasil.ok && !hasil.lanjut) toko.catat(aktor(jid), 'ASISTEN_JALAN', null, `${u.kode} ${u.jenis} ${u.data}`.slice(0, 500));
      return hasil;
    });
    const hasil = jalankan();
    if (hasil.sudahDiproses) {
      balas(hasil.pesan);
      return true;
    }
    if (hasil.ok && hasil.lanjut) {
      balas(hasil.pesan);
      lanjutkan(u, hasil.lanjut, jid);
      return true;
    }
    if (!hasil.ok) {
      db.prepare("UPDATE usulan_aksi SET status = 'GAGAL', hasil = ? WHERE id = ?").run(hasil.pesan, u.id);
      toko.catat(aktor(jid), 'ASISTEN_GAGAL', null, `${u.kode} ${hasil.pesan}`.slice(0, 300));
      balas(`⚠️ Tidak dijalankan: ${hasil.pesan}`);
      return true;
    }
    db.prepare('UPDATE usulan_aksi SET hasil = ? WHERE id = ?').run(hasil.pesan, u.id);
    balas(hasil.pesan);
    return true;
  }

  return { ajukan, tangani, cocok, kedaluwarsakan, selesai, BERLAKU_MENIT, MAKS_MENUNGGU, MAKS_JALAN_24_JAM };
}

module.exports = { buatUsulan };
