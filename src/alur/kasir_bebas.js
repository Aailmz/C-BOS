// Kasir boleh menulis bebas. Kalimatnya ditafsirkan AI menjadi salah satu perintah singkat yang sudah ada,
// lalu dijalankan lewat jalur yang sama (alur/kasir.js). Yang mengubah sesuatu wajib dikonfirmasi dulu.
// Nomor pesanan dan nama hanya dipakai kalau memang tertulis di ketikan kasir, supaya AI tidak bisa mengarang.
const { rp, kode, LABEL_STATUS, STATUS_AKTIF } = require('../toko');
const { rapikan } = require('../parse');

const MENIT_BERLAKU = 3;
const YA = /^(ya|y|iya|yoi|ok|oke|okay|betul|benar|bener|gas|sip|lanjut)( (kak|min|dong|deh))?$/;
const TIDAK = /^(tidak|tdk|nggak|ngga|enggak|gak|ga|bukan|batal|jangan|salah|cancel)( (kak|min|dong|deh|jadi))?$/;
const LANGSUNG = ['pesanan', 'terjadwal', 'stok', 'menu'];
const AMBIL_SEMUA = /^(((udah|sudah) )?(di ?)?ambil semua(nya)?|semua(nya)? ((udah|sudah) )?(di ?)?ambil)( (kak|min))?$/;

const KANDIDAT_STATUS = {
  lunas: ['MENUNGGU_BAYAR', 'KEDALUWARSA'],
  siap: ['DIPROSES'],
  diambil: ['DIPROSES', 'SIAP'],
  batal: STATUS_AKTIF,
  pindah: ['DIPROSES'],
};

function buatKasirBebas(toko, kasir) {
  const { db, config, petaMenu, petaOutlet } = toko;

  // ---------- yang menunggu jawaban kasir ----------
  function tertunda(jid) {
    const r = db.prepare('SELECT * FROM tertunda_kasir WHERE jid = ?').get(jid);
    if (!r || toko.sekarang() - new Date(r.dibuat_at) > MENIT_BERLAKU * 60000) return null;
    return JSON.parse(r.data);
  }
  const lupakan = (jid) => db.prepare('DELETE FROM tertunda_kasir WHERE jid = ?').run(jid);
  function simpan(jid, data) {
    db.prepare(`INSERT INTO tertunda_kasir (jid, data, dibuat_at) VALUES (?, ?, ?)
      ON CONFLICT(jid) DO UPDATE SET data = excluded.data, dibuat_at = excluded.dibuat_at`).run(jid, JSON.stringify(data), toko.iso());
  }

  function tanyaKonfirmasi(jid, perintah, kalimat, p = null) {
    simpan(jid, { jenis: 'konfirmasi', perintah, pesananId: p?.id || null, nomor: p?.nomor || null });
    toko.kirim(jid, `${kalimat}\nBalas *ya* atau *tidak*.`);
  }

  // ---------- mencari pesanan yang dimaksud ----------
  function pesananOutlet(outlet) {
    return db.prepare('SELECT * FROM pesanan WHERE outlet = ? AND (tanggal = ? OR tanggal_ambil >= ?) ORDER BY id')
      .all(outlet, toko.hariIni(), toko.hariIni());
  }

  function kandidat(outlet, aksi) {
    return pesananOutlet(outlet).filter((p) => {
      if (aksi === 'refund') return p.perlu_refund && !p.refund_at;
      if (['siap', 'diambil'].includes(aksi) && p.tanggal_ambil > toko.hariIni()) return false;
      return !KANDIDAT_STATUS[aksi] || KANDIDAT_STATUS[aksi].includes(p.status);
    });
  }

  const SAPAAN_NAMA = /^(pak|bapak|bu|ibu|mas|mbak|mba|kak|bang|abang|om|tante|si)$/;
  const namaCocok = (nama, dicari) => {
    const kata = nama.toLowerCase().split(/\s+/);
    const semua = dicari.toLowerCase().split(/\s+/);
    const inti = semua.filter((d) => !SAPAAN_NAMA.test(d));
    return (inti.length ? inti : semua).every((d) => kata.some((k) => k.startsWith(d)));
  };

  // ---------- menjadikan tafsiran sebagai perintah ----------
  function lanjutkanAksi(jid, outlet, p, tafsir) {
    const { aksi, pesan, tujuan } = tafsir;
    const alasan = tafsir.alasan?.replace(/[?.!\s]+$/, '');
    const ringkas = `${kode(p.nomor)}, ${p.nama}, ${rp(p.total)}`;
    const keadaan = `\n_Status sekarang: ${LABEL_STATUS[p.status]}${p.status === 'MENUNGGU_BAYAR' && p.bukti_at ? ', sudah kirim bukti' : ''}_`;

    switch (aksi) {
      case 'lihat':
        return kasir.tangani({ jid, outlet, teks: `lihat ${p.nomor}` });
      case 'lunas':
        return tanyaKonfirmasi(jid, `lunas ${p.nomor}`, `Tandai *LUNAS* ${ringkas}? Pastikan uangnya sudah masuk.${keadaan}`, p);
      case 'siap':
        return tanyaKonfirmasi(jid, `siap ${p.nomor}`, `Tandai *SIAP DIAMBIL* ${ringkas}? Customer akan dikabari.${keadaan}`, p);
      case 'diambil':
        return tanyaKonfirmasi(jid, `diambil ${p.nomor}`, `Tandai *SUDAH DIAMBIL* ${ringkas}?${keadaan}`, p);
      case 'refund':
        return tanyaKonfirmasi(jid, `refund ${p.nomor}`, `Catat uang ${ringkas} *SUDAH DIKEMBALIKAN*?`, p);
      case 'batal':
        if (!alasan) {
          simpan(jid, { jenis: 'alasan', pesananId: p.id, nomor: p.nomor });
          return toko.kirim(jid, `Batalkan ${ringkas}. Alasannya apa? (akan dikirim ke customer)`);
        }
        return tanyaKonfirmasi(jid, `batal ${p.nomor} ${alasan}`, `*BATALKAN* ${ringkas}?\nAlasan: ${alasan}${keadaan}`, p);
      case 'balas':
        if (!pesan) return toko.kirim(jid, `Tulis pesannya: balas ${p.nomor} <pesan>`);
        return tanyaKonfirmasi(jid, `balas ${p.nomor} ${pesan}`, `Kirim ke ${p.nama} (${kode(p.nomor)}):\n"${pesan}"`, p);
      case 'pindah': {
        const o = tujuan && petaOutlet.get(tujuan);
        if (!o || tujuan === outlet) return toko.kirim(jid, `Sebutkan kode outlet tujuannya: pindah ${p.nomor} <kode>`);
        return tanyaKonfirmasi(jid, `pindah ${p.nomor} ${tujuan}`, `Minta *PINDAH* ${ringkas} ke ${o.nama}? Hanya kalau belum dimasak.`, p);
      }
      default:
        return undefined;
    }
  }

  function jalankanTafsiran(jid, outlet, teks, tafsir) {
    const balas = (isi) => toko.kirim(jid, isi);
    if (!tafsir) return balas('Aku belum paham. Kirim satu hal per pesan ya, atau balas "bantuan" untuk perintah singkat.');
    const { aksi } = tafsir;

    if (LANGSUNG.includes(aksi)) return kasir.tangani({ jid, outlet, teks: aksi });
    if (aksi === 'buka') return tanyaKonfirmasi(jid, 'buka', '*BUKA* outlet dan terima pre-order hari ini?');
    if (aksi === 'tutup') return tanyaKonfirmasi(jid, 'tutup', '*TUTUP* outlet dan berhenti terima pre-order?');

    if (aksi === 'habis' || aksi === 'ada') {
      if (!tafsir.menu) return balas(`Menu yang mana? Contoh: ${aksi} ayam, atau ${aksi} <kode menu>.`);
      const bahan = tafsir.menu.startsWith('*') ? tafsir.menu.slice(1) : null;
      const sasaran = bahan || tafsir.menu;
      const label = bahan ? `semua menu berbahan ${bahan}` : petaMenu.get(tafsir.menu).nama;
      return tanyaKonfirmasi(jid, `${aksi} ${sasaran}`, aksi === 'habis'
        ? `Tandai *HABIS*: ${label}? Pesanan yang belum dibayar dan memakai ini akan dibatalkan.`
        : `Tandai *TERSEDIA* lagi: ${label}?`);
    }

    if (aksi === 'terima' || aksi === 'tolak') {
      const minta = db.prepare("SELECT * FROM pesanan WHERE pindah_ke = ? AND status = 'DIPROSES'").all(outlet)
        .filter((p) => !tafsir.tujuan || p.outlet === tafsir.tujuan);
      if (minta.length !== 1) {
        return balas(minta.length
          ? `Ada beberapa permintaan. Balas salah satu:\n${minta.map((p) => `${aksi} ${p.outlet} ${p.nomor}`).join('\n')}`
          : 'Tidak ada permintaan pindah ke outlet ini.');
      }
      const [p] = minta;
      return tanyaKonfirmasi(jid, `${aksi} ${p.outlet} ${p.nomor}`,
        `*${aksi.toUpperCase()}* pindahan ${kode(p.nomor)}, ${p.nama}, dari ${petaOutlet.get(p.outlet)?.nama || p.outlet}?`);
    }

    // Selebihnya menyangkut satu pesanan
    const nomorTertulis = tafsir.nomor && new RegExp(`(^|\\D)0*${tafsir.nomor}(\\D|$)`).test(teks) ? tafsir.nomor : null;
    const nama = tafsir.nama && teks.toLowerCase().includes(tafsir.nama.toLowerCase()) ? tafsir.nama : null;
    const tanyaDulu = (daftarPesanan, pembuka) => {
      simpan(jid, { jenis: 'pilih', tafsir, nomor: daftarPesanan.map((p) => p.nomor) });
      return balas(`${pembuka} Balas nomor pesanannya.\n${daftarPesanan.slice(0, 10).map((p) => `${kode(p.nomor)} | ${p.nama} | ${rp(p.total)} | ${LABEL_STATUS[p.status]}`).join('\n')}`);
    };

    if (nomorTertulis) {
      const p = toko.pesananNomor(outlet, nomorTertulis);
      if (!p || p.outlet !== outlet) return balas(`Pesanan ${kode(nomorTertulis)} tidak ada di outlet ini.`);
      if (nama && !namaCocok(p.nama, nama)) return tanyaDulu([p], `${kode(p.nomor)} atas nama ${p.nama}, bukan ${nama}. Kalau memang ini:`);
      return lanjutkanAksi(jid, outlet, p, tafsir);
    }

    // AI menyebut nomor/nama yang tidak ditulis kasir, atau ada angka yang tidak terbaca: jangan menebak
    const ragu = (tafsir.nomor && !nomorTertulis) || (tafsir.nama && !nama) || /\d/.test(teks);
    let daftar = kandidat(outlet, aksi);
    if (nama) daftar = daftar.filter((p) => namaCocok(p.nama, nama));
    if (daftar.length === 0) {
      return balas(nama ? `Tidak ketemu pesanan atas nama ${nama} yang bisa di-"${aksi}". Cek "pesanan".` : `Tidak ada pesanan yang bisa di-"${aksi}". Cek "pesanan".`);
    }
    if (daftar.length === 1 && !ragu) return lanjutkanAksi(jid, outlet, daftar[0], tafsir);
    return tanyaDulu(daftar, 'Yang mana?');
  }

  // Jawaban atas pertanyaan sebelumnya. Mengembalikan true kalau pesan ini sudah ditangani.
  function jawabTertunda(jid, outlet, teks, data) {
    const t = rapikan(teks);
    lupakan(jid);
    if (TIDAK.test(t)) {
      toko.kirim(jid, 'Oke, tidak jadi.');
      return true;
    }
    const masihSama = () => toko.pesananNomor(outlet, data.nomor)?.id === data.pesananId;
    if (data.jenis === 'konfirmasi' && YA.test(t)) {
      if (data.pesananId && !masihSama()) toko.kirim(jid, 'Pesanannya sudah berubah, jadi tidak dijalankan. Cek "pesanan".');
      else kasir.tangani({ jid, outlet, teks: data.perintah });
      return true;
    }
    if (data.jenis === 'pilih') {
      const m = /^#?(\d{1,4})$/.exec(t);
      if (m && data.nomor.includes(Number(m[1]))) {
        lanjutkanAksi(jid, outlet, toko.pesananNomor(outlet, Number(m[1])), data.tafsir);
        return true;
      }
    }
    if (data.jenis === 'alasan' && !kasir.dikenali(teks) && !YA.test(t) && masihSama()) {
      lanjutkanAksi(jid, outlet, toko.pesananNomor(outlet, data.nomor), { aksi: 'batal', alasan: teks.trim().slice(0, 200) });
      return true;
    }
    return false; // pesan lain: pertanyaan tadi dianggap gugur
  }

  function mintaTafsir(teks) {
    const kata = teks.toLowerCase();
    const outlet = config.outlet.length <= 50
      ? config.outlet
      : config.outlet.filter((o) => [o.kode, o.nama, o.area].some((x) => kata.includes(x.toLowerCase())));
    return {
      jenis: 'kasir',
      teks,
      menu: config.menu.item.map(({ id, nama }) => ({ id, nama })),
      bahan: toko.daftarBahan,
      outlet: outlet.map((o) => ({ kode: o.kode, nama: o.nama })),
    };
  }

  // Banyak sekaligus selalu dikonfirmasi, dengan daftar yang dikunci saat ditanyakan
  function tanyaAmbilSemua(jid, outlet) {
    const daftar = db.prepare("SELECT * FROM pesanan WHERE outlet = ? AND status = 'SIAP' AND tanggal_ambil = ? ORDER BY nomor").all(outlet, toko.hariIni());
    if (!daftar.length) return toko.kirim(jid, 'Tidak ada pesanan berstatus siap diambil.');
    return tanyaKonfirmasi(jid, `diambil semua ${daftar.map((p) => p.nomor).join(',')}`,
      `Tandai *SUDAH DIAMBIL* ${daftar.length} pesanan ini?\n${daftar.map((p) => `${kode(p.nomor)} | ${p.nama} | ${rp(p.total)}`).join('\n')}`);
  }

  function tangani(pesan, { bolehAI = false } = {}) {
    const { jid, outlet, media, tafsiran } = pesan;
    const teks = String(pesan.teks || '').trim();
    if (!teks) return kasir.tangani(pesan);

    if (tafsiran !== undefined) return jalankanTafsiran(jid, outlet, teks, tafsiran);

    const data = tertunda(jid);
    if (data && jawabTertunda(jid, outlet, teks, data)) return undefined;
    lupakan(jid);
    const t = rapikan(teks);
    if (!media && AMBIL_SEMUA.test(t)) return tanyaAmbilSemua(jid, outlet);
    if (YA.test(t) || TIDAK.test(t)) return toko.kirim(jid, 'Tidak ada yang menunggu konfirmasi. Tulis saja maunya apa, atau balas "bantuan".');

    if (bolehAI && !media && teks.length <= 300 && !kasir.dikenali(teks)) return { tafsir: mintaTafsir(teks) };
    return kasir.tangani(pesan);
  }

  return { tangani };
}

module.exports = { buatKasirBebas };
