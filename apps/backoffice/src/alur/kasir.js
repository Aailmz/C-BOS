// Perintah singkat kasir. Hanya berlaku untuk outlet si kasir, dan hanya pesanan hari ini. Tanpa AI.
const { rp, kode, LABEL_STATUS, STATUS_AKTIF } = require('../toko');
const { rapikan } = require('../parse');
const { labelTanggal } = require('../waktu');
const { buatStok } = require('../stok');

const BANTUAN = [
  '*Perintah manager*',
  'buka / tutup',
  'pesanan : daftar pesanan hari ini',
  'terjadwal : pre-order untuk hari lain',
  'lihat 12',
  'lunas 12 : uang sudah masuk',
  'siap 12 : siap diambil',
  'diambil 12',
  'diambil semua : semua yang sudah siap',
  'batal 12 <alasan>',
  'refund 12 : uang sudah dikembalikan',
  'habis <kode/nama> / ada <kode/nama>',
  'habis ayam / ada ayam : semua menu berayam',
  'stok : daftar yang habis',
  'menipis : bahan yang hampir habis',
  'menu : daftar kode menu',
  'balas 12 <pesan ke customer>',
  'pindah 12 <kode outlet> : salah outlet, belum dimasak',
  'biaya : lapor pengeluaran (siapkan foto notanya)',
].join('\n');

// Ditandai diambil jauh sesudah siap berarti kasirnya lupa: janggal kalau customer baru ditanya sekarang
const BATAS_RATING_MS = 2 * 3600 * 1000;

function buatAlurKasir(toko, { mintaRating }) {
  const { db, petaMenu, petaOutlet, config } = toko;
  const stokBahan = buatStok(toko);

  function selesaikan(jid, p, dari) {
    if (!toko.ubahStatus(p.id, dari, 'DIAMBIL', { diambil_at: toko.iso() })) return false;
    toko.catat(jid, 'DIAMBIL', p.id);
    if (!p.siap_at || toko.sekarang() - new Date(p.siap_at) <= BATAS_RATING_MS) mintaRating(toko.pesanan(p.id));
    return true;
  }

  function cariMenu(teks) {
    const t = rapikan(teks);
    const lewatId = petaMenu.get(t.toUpperCase());
    if (lewatId) return [lewatId];
    const persis = config.menu.item.filter((m) => m.nama.toLowerCase() === t);
    return persis.length ? persis : config.menu.item.filter((m) => m.nama.toLowerCase().includes(t));
  }

  // Apakah ketikan ini pasti perintah singkat (kalau tidak, boleh ditafsirkan AI)
  function dikenali(teks) {
    const asli = String(teks || '').trim().replace(/\s+/g, ' ');
    if (asli.endsWith('?') && !/^balas /i.test(asli)) return false;
    const t = rapikan(asli);
    if (/^(bantuan|help|perintah|halo|hai|buka|tutup|pesanan|terjadwal|menu|stok|menipis)$/.test(t)) return true;
    let m = /^(habis|ada) (.+)$/.exec(t);
    if (m) return toko.daftarBahan.includes(m[2]) || cariMenu(m[2]).length > 0;
    if (/^(terima|tolak) [a-z0-9]{2,8} #?\d{1,4}$/.test(t)) return true;
    m = /^(lihat|lunas|siap|diambil|ambil|batal|refund|balas|pindah) #?\d{1,4}(?: (.+))?$/i.exec(/^balas /i.test(asli) ? asli : asli.replace(/[.!]+$/, ''));
    if (!m) return false;
    const aksi = m[1].toLowerCase();
    if (aksi === 'pindah') return !m[2] || petaOutlet.has(m[2].trim().toUpperCase());
    return ['batal', 'balas'].includes(aksi) || !m[2];
  }

  // jawab: dipakai layar web supaya balasannya tampil di sana, bukan dikirim lewat WhatsApp
  function tangani({ jid, outlet, teks, media, jawab }) {
    if (media === 'stiker') return undefined;
    const balas = jawab || ((isi) => toko.kirim(jid, isi));
    const o = petaOutlet.get(outlet);
    const asli = String(teks || '').trim().replace(/\s+/g, ' ');
    const t = rapikan(asli);
    if (!t) return balas('Tulis perintahnya ya. Balas "bantuan" untuk daftar perintah.');
    if (/^(bantuan|help|perintah|halo|hai)$/.test(t)) return balas(BANTUAN);
    if (asli.endsWith('?') && !/^(balas |lihat |pesanan|terjadwal|menu|stok|menipis)/i.test(asli)) {
      return balas('Itu terbaca sebagai pertanyaan, jadi tidak ada yang diubah. Cek "pesanan" atau "stok". Kalau perintah, kirim tanpa tanda tanya.');
    }

    if (t === 'buka' && o.aktif === false) return balas(`${o.nama} sedang dinonaktifkan oleh pusat, jadi tidak bisa dibuka.`);
    if (t === 'buka') {
      toko.setOutletBuka(outlet, true);
      toko.catat(jid, 'BUKA', null, outlet);
      const terjadwal = db.prepare(`SELECT * FROM pesanan WHERE tanggal_ambil = ? AND tanggal < ? AND outlet = ? AND status IN (${STATUS_AKTIF.map(() => '?').join(',')}) ORDER BY jam_ambil`)
        .all(toko.hariIni(), toko.hariIni(), outlet, ...STATUS_AKTIF);
      balas(`✅ ${o.nama} BUKA, menerima pre-order hari ini.`);
      if (terjadwal.length) balas(`📅 Pre-order terjadwal untuk HARI INI:\n\n${terjadwal.map((p) => `${toko.teksPesanan(p)}\n${LABEL_STATUS[p.status]}`).join('\n\n')}`);
      return undefined;
    }
    if (t === 'tutup') {
      toko.setOutletBuka(outlet, false);
      toko.catat(jid, 'TUTUP', null, outlet);
      const sisa = db.prepare(`SELECT * FROM pesanan WHERE tanggal_ambil = ? AND outlet = ? AND status IN (${STATUS_AKTIF.map(() => '?').join(',')}) ORDER BY nomor`)
        .all(toko.hariIni(), outlet, ...STATUS_AKTIF);
      return balas(`🔒 ${o.nama} TUTUP, tidak menerima pre-order baru.${sisa.length ? `\nMasih ada ${sisa.length} pesanan berjalan: ${sisa.map((p) => kode(p.nomor)).join(', ')}` : ''}`);
    }
    if (t === 'pesanan') {
      const daftar = db.prepare(`SELECT * FROM pesanan WHERE tanggal_ambil = ? AND outlet = ? AND status IN (${STATUS_AKTIF.map(() => '?').join(',')}) ORDER BY jam_ambil, nomor`)
        .all(toko.hariIni(), outlet, ...STATUS_AKTIF);
      if (daftar.length === 0) return balas('Tidak ada pesanan berjalan.');
      return balas(daftar.map((p) => `${kode(p.nomor)} | ${p.jam_ambil} | ${p.nama} | ${rp(p.total)} | ${LABEL_STATUS[p.status]}${p.metode === 'TUNAI' ? ' | cash' : ''}${p.status === 'MENUNGGU_BAYAR' && p.bukti_at ? ' (ada bukti, CEK)' : ''}`).join('\n'));
    }
    if (t === 'terjadwal') {
      const daftar = db.prepare(`SELECT * FROM pesanan WHERE tanggal_ambil > ? AND outlet = ? AND status IN (${STATUS_AKTIF.map(() => '?').join(',')}) ORDER BY tanggal_ambil, jam_ambil`)
        .all(toko.hariIni(), outlet, ...STATUS_AKTIF);
      return balas(daftar.length
        ? daftar.map((p) => `${kode(p.nomor)} | ${labelTanggal(p.tanggal_ambil)} ${p.jam_ambil} | ${p.nama} | ${rp(p.total)} | ${LABEL_STATUS[p.status]}`).join('\n')
        : 'Tidak ada pre-order untuk hari lain.');
    }
    if (t === 'menu') {
      const habis = toko.idHabis(outlet);
      return balas(config.menu.item.map((m) => `${m.id} ${m.nama}${habis.has(m.id) ? ' (HABIS)' : ''}`).join('\n'));
    }
    if (t === 'stok') {
      const tanda = toko.tandaHabis(outlet);
      return balas(tanda.length
        ? `Ditandai habis:\n${tanda.map((x) => (x.startsWith('*') ? `bahan ${x.slice(1)}` : `${x} ${petaMenu.get(x)?.nama || ''}`)).join('\n')}`
        : 'Semua menu tersedia.');
    }
    if (t === 'menipis') {
      stokBahan.catatPemakaian();
      const daftar = stokBahan.menipis(outlet);
      return balas(daftar.length
        ? ['Bahan menipis:', ...stokBahan.barisMenipis(daftar, { denganJumlah: false })].join('\n')
        : 'Tidak ada bahan yang menipis menurut catatan.');
    }

    let m = /^(habis|ada) (.+)$/.exec(t);
    if (m) return ubahStok(jid, outlet, balas, m[2], m[1] === 'habis');

    m = /^(terima|tolak) ([a-z0-9]{2,8}) #?(\d{1,4})$/.exec(t);
    if (m) return jawabPindah(jid, outlet, balas, m[1], m[2].toUpperCase(), Number(m[3]));

    // Bentuk ini disusun sesudah kasir menyetujui "diambil semua"
    m = /^diambil semua (\d{1,4}(?:,\d{1,4})*)$/.exec(t);
    if (m) {
      const selesai = m[1].split(',').map((n) => toko.pesananNomor(outlet, Number(n)))
        .filter((x) => x && x.outlet === outlet && selesaikan(jid, x, ['SIAP']));
      return balas(selesai.length ? `✅ Selesai: ${selesai.map((x) => kode(x.nomor)).join(', ')}.` : 'Tidak ada yang bisa ditandai diambil. Cek "pesanan".');
    }

    m = /^(lihat|lunas|siap|diambil|ambil|batal|refund|balas|pindah) #?(\d{1,4})(?: (.+))?$/i.exec(/^balas /i.test(asli) ? asli : asli.replace(/[.!]+$/, ''));
    if (!m) return balas('Perintah tidak dikenali. Balas "bantuan" untuk daftar perintah.');
    const aksi = m[1].toLowerCase();
    const lanjutan = m[3]?.trim();
    const p = toko.pesananNomor(outlet, Number(m[2]));
    if (!p || p.outlet !== outlet) return balas(`Pesanan ${kode(Number(m[2]))} tidak ada di ${o.nama}.`);
    if (['siap', 'diambil', 'ambil'].includes(aksi) && p.tanggal_ambil > toko.hariIni()) {
      return balas(`${kode(p.nomor)} dijadwalkan untuk ${labelTanggal(p.tanggal_ambil)}, belum bisa ditandai ${aksi}.`);
    }
    const salahStatus = () => balas(`${kode(p.nomor)} (${p.nama}) statusnya "${LABEL_STATUS[toko.pesanan(p.id).status]}", jadi tidak bisa di-"${aksi}".`);
    // "lunas 12 nanti ya" bukan konfirmasi: perintah yang mengubah status tidak boleh berekor
    if (lanjutan && ['lihat', 'lunas', 'siap', 'diambil', 'ambil', 'refund'].includes(aksi)) {
      return balas(`Kalau maksudnya ${aksi} ${p.nomor}, kirim tanpa tambahan kata ya.`);
    }

    switch (aksi) {
      case 'lihat':
        return balas(`${toko.teksPesanan(p)}\nStatus: ${LABEL_STATUS[p.status]}\nCustomer: ${p.jid.split('@')[0]}`);

      case 'lunas': {
        // KEDALUWARSA boleh dihidupkan lagi: uangnya sudah masuk, kasir yang memutuskan
        if (!toko.ubahStatus(p.id, ['MENUNGGU_BAYAR', 'KEDALUWARSA'], 'DIPROSES', { lunas_at: toko.iso() })) return salahStatus();
        toko.catat(jid, 'LUNAS', p.id, String(p.total));
        toko.kirimStiker(p.jid, 'lunas');
        toko.kirimStiker(p.jid, 'proses');
        // Customer cash biasanya sedang menunggu di outlet, jadi jam rencananya tidak diulang
        toko.kirim(p.jid, p.metode === 'TUNAI'
          ? `✅ Pembayaran pesanan *${kode(p.nomor)}* diterima. Pesanan sedang disiapkan, aku kabari kalau sudah siap ya, Kak ${p.nama}.`
          : `✅ Pembayaran pesanan *${kode(p.nomor)}* diterima. Pesanan sedang disiapkan, ambil di ${o.nama} ${toko.labelAmbil(p.tanggal_ambil)} jam *${p.jam_ambil}* ya, Kak ${p.nama}.`);
        return balas(`✅ LUNAS ${rp(p.total)}. Kerjakan:\n${toko.teksPesanan(p)}`);
      }

      case 'siap': {
        if (!toko.ubahStatus(p.id, ['DIPROSES'], 'SIAP', { siap_at: toko.iso() })) return salahStatus();
        toko.catat(jid, 'SIAP', p.id);
        toko.kirim(p.jid, `🍗 Pesanan *${kode(p.nomor)}* sudah siap diambil di ${o.nama} (${o.alamat}). Sebutkan nomor pesanannya ke kasir ya.${o.maps ? `\n📍 ${o.maps}` : ''}`);
        return balas(`✅ ${kode(p.nomor)} siap, customer sudah dikabari.`);
      }

      case 'diambil':
      case 'ambil': {
        if (!selesaikan(jid, p, ['DIPROSES', 'SIAP'])) return salahStatus();
        return balas(`✅ ${kode(p.nomor)} (${p.nama}) selesai.`);
      }

      case 'batal': {
        if (!lanjutan) return balas(`Sertakan alasannya: batal ${p.nomor} <alasan>`);
        const perluRefund = p.lunas_at || p.bukti_at ? 1 : 0;
        if (!toko.ubahStatus(p.id, STATUS_AKTIF, 'BATAL', { batal_alasan: lanjutan, perlu_refund: perluRefund, pindah_ke: null })) return salahStatus();
        toko.catat(jid, 'BATAL_OLEH_KASIR', p.id, lanjutan);
        toko.kirim(p.jid, `Maaf Kak ${p.nama}, pesanan ${kode(p.nomor)} dibatalkan manager: ${lanjutan}.${perluRefund ? ' Kalau sudah membayar, pengembalian uangnya diurus manager ya.' : ''}`);
        if (perluRefund) toko.kirimPusat(`💸 Perlu dicek refund | ${o.nama} | ${kode(p.nomor)} | ${p.nama} (${p.jid.split('@')[0]}) | ${rp(p.total)} | alasan: ${lanjutan}`);
        return balas(`✅ ${kode(p.nomor)} dibatalkan.${perluRefund ? ` Kalau uangnya sudah masuk, kembalikan lalu balas: refund ${p.nomor}` : ''}`);
      }

      case 'refund': {
        if (!p.perlu_refund || p.refund_at) return balas(p.refund_at ? 'Refund pesanan ini sudah dicatat.' : 'Pesanan ini tidak menunggu refund.');
        db.prepare('UPDATE pesanan SET refund_at = ? WHERE id = ?').run(toko.iso(), p.id);
        toko.catat(jid, 'REFUND', p.id, String(p.total));
        toko.kirimPusat(`✅ Refund dicatat | ${o.nama} | ${kode(p.nomor)} | ${rp(p.total)}`);
        return balas(`✅ Refund ${kode(p.nomor)} dicatat.`);
      }

      case 'balas': {
        if (!lanjutan) return balas(`Tulis pesannya: balas ${p.nomor} <pesan>`);
        toko.kirim(p.jid, `💬 Manager ${o.nama}: ${lanjutan}`);
        return balas('✅ Terkirim ke customer.');
      }

      case 'pindah': {
        const tujuan = petaOutlet.get(String(lanjutan || '').toUpperCase());
        if (!tujuan || tujuan.kode === outlet) return balas(`Sebutkan kode outlet tujuan: pindah ${p.nomor} <kode>. Kode yang ada: ${toko.outletAktif().map((x) => x.kode).filter((k) => k !== outlet).slice(0, 10).join(', ')}`);
        if (p.status !== 'DIPROSES') return balas('Hanya pesanan yang sudah lunas dan belum siap yang bisa dipindah.');
        const masalah = alasanTidakBisaPindah(p, tujuan.kode);
        if (masalah) return balas(masalah);
        db.prepare('UPDATE pesanan SET pindah_ke = ? WHERE id = ?').run(tujuan.kode, p.id);
        db.prepare('DELETE FROM pengingat WHERE kunci = ?').run(`pindah:${p.id}`);
        toko.catat(jid, 'MINTA_PINDAH', p.id, tujuan.kode);
        toko.kirimKasir(tujuan.kode, [
          `🔀 ${o.nama} minta memindahkan pesanan ke outlet kamu:`,
          toko.teksPesanan(p),
          `Balas: terima ${outlet} ${p.nomor}  atau  tolak ${outlet} ${p.nomor}`,
        ].join('\n'));
        return balas(`Permintaan pindah dikirim ke ${tujuan.nama}. Pastikan ${kode(p.nomor)} BELUM dimasak, dan jangan dimasak sambil menunggu.`);
      }

      default:
        return balas('Perintah tidak dikenali.');
    }
  }

  function alasanTidakBisaPindah(p, tujuan) {
    const nama = petaOutlet.get(tujuan).nama;
    if (!toko.outletSudahBuka(tujuan)) return `${nama} belum buka.`;
    const habis = toko.idHabis(tujuan);
    const kosong = toko.itemPesanan(p.id).filter((i) => toko.bermasalah(habis, i.menu_id, toko.pilihanItem(i)));
    return kosong.length ? `Di ${nama} sedang habis: ${kosong.map((i) => i.nama).join(', ')}.` : null;
  }

  function jawabPindah(jid, outlet, balas, jawaban, asal, nomor) {
    const p = petaOutlet.has(asal) ? toko.pesananNomor(asal, nomor) : null;
    if (!p || p.pindah_ke !== outlet || p.status !== 'DIPROSES') return balas('Tidak ada permintaan pindah itu (mungkin sudah dibatalkan atau selesai).');
    const dari = petaOutlet.get(asal);
    const ke = petaOutlet.get(outlet);

    if (jawaban === 'tolak') {
      db.prepare('UPDATE pesanan SET pindah_ke = NULL WHERE id = ?').run(p.id);
      toko.catat(jid, 'TOLAK_PINDAH', p.id, outlet);
      toko.kirimKasir(asal, `${ke.nama} menolak pemindahan ${kode(p.nomor)}. Pesanan tetap di outlet kamu.`);
      return balas('Oke, ditolak.');
    }
    const masalah = alasanTidakBisaPindah(p, outlet);
    if (masalah) return balas(masalah);
    const nomorBaru = toko.nomorBaru(outlet, p.tanggal_ambil > p.tanggal);
    db.prepare('UPDATE pesanan SET outlet = ?, nomor = ?, pindah_ke = NULL, telat_diingatkan = 0 WHERE id = ?').run(outlet, nomorBaru, p.id);
    db.prepare('DELETE FROM pengingat WHERE kunci IN (?, ?)').run(`telat:${p.id}`, `hangus:${p.id}`);
    toko.catat(jid, 'PINDAH', p.id, `${asal} ${kode(p.nomor)} -> ${outlet} ${kode(nomorBaru)}`);
    toko.kirimKasir(asal, `✅ ${kode(p.nomor)} dipindah ke ${ke.nama}. Jangan dimasak.`);
    toko.kirim(p.jid, `Pesananmu dipindah ke *${ke.nama}* (${ke.alamat}). Nomor barunya *${kode(nomorBaru)}*, jam ambil ${p.jam_ambil} ya 🙏${ke.maps ? `\n📍 ${ke.maps}` : ''}`);
    toko.kirimPusat(`🔀 Pesanan dipindah | uang ${rp(p.total)} masuk di ${dari.nama}, dikerjakan ${ke.nama} (${kode(nomorBaru)})`);
    return balas(`✅ Diterima. Kerjakan:\n${toko.teksPesanan(toko.pesanan(p.id))}`);
  }

  function ubahStok(jid, outlet, balas, cari, habis) {
    let tanda;
    let label;
    if (toko.daftarBahan.includes(cari)) {
      tanda = `*${cari}`;
      label = `Semua menu berbahan ${cari}`;
    } else {
      const cocok = cariMenu(cari);
      if (cocok.length === 0) return balas(`Menu "${cari}" tidak ketemu. Balas "menu" untuk daftar kodenya.`);
      if (cocok.length > 1) return balas(`Ada beberapa yang cocok, pakai kodenya:\n${cocok.map((x) => `${x.id} ${x.nama}`).join('\n')}`);
      tanda = cocok[0].id;
      label = cocok[0].nama;
    }
    const sebelum = toko.idHabis(outlet);
    toko.setHabis(outlet, tanda, habis);
    toko.catat(jid, habis ? 'HABIS' : 'ADA', null, `${outlet} ${tanda}`);
    const sesudah = toko.idHabis(outlet);

    if (!habis) {
      const masih = petaMenu.has(tanda) && sesudah.has(tanda);
      return balas(masih
        ? `Tanda habis ${label} dicabut, tapi masih tertutup karena bahannya habis. Cek "stok".`
        : `✅ ${label} tersedia lagi.`);
    }

    // Hanya pesanan hari ini yang baru jadi tidak bisa dipenuhi karena perubahan ini
    const aktif = db.prepare("SELECT * FROM pesanan WHERE tanggal_ambil = ? AND outlet = ? AND status IN ('MENUNGGU_BAYAR','DIPROSES') ORDER BY nomor")
      .all(toko.hariIni(), outlet);
    const dibatalkan = [];
    const perluDicek = [];
    for (const p of aktif) {
      const kena = toko.itemPesanan(p.id).find((i) => {
        const pilihan = toko.pilihanItem(i);
        return toko.bermasalah(sesudah, i.menu_id, pilihan) && !toko.bermasalah(sebelum, i.menu_id, pilihan);
      });
      if (!kena) continue;
      // Belum ada uang sama sekali: dibatalkan otomatis supaya customer tidak membayar menu yang habis
      if (p.status === 'MENUNGGU_BAYAR' && !p.bukti_at
        && toko.ubahStatus(p.id, ['MENUNGGU_BAYAR'], 'BATAL', { batal_alasan: `${kena.nama} habis` })) {
        dibatalkan.push(kode(p.nomor));
        toko.kirim(p.jid, `Maaf Kak ${p.nama}, ${kena.nama} ternyata habis, jadi pesanan ${kode(p.nomor)} dibatalkan. Jangan dibayar ya. Kalau mau pilih menu lain, chat aja ya 🙏`);
      } else {
        perluDicek.push(kode(p.nomor));
      }
    }
    const jumlah = sesudah.size - sebelum.size;
    return balas([
      tanda.startsWith('*') ? `✅ ${label} ditutup (${jumlah} menu). Buka lagi: ada ${cari}` : `✅ ${label} ditandai habis.`,
      dibatalkan.length ? `Belum dibayar, otomatis dibatalkan: ${dibatalkan.join(', ')}` : '',
      perluDicek.length ? `⚠️ Sudah ada pembayaran, cek: ${perluDicek.join(', ')}. Hubungi customernya (balas <no> <pesan>) atau batal <no> <alasan>.` : '',
    ].filter(Boolean).join('\n'));
  }

  return { tangani, dikenali };
}

module.exports = { buatAlurKasir };
