// Perintah singkat kasir untuk hal rutin, dikerjakan KODE tanpa AI: cepat, pasti, dan tidak memakai kuota AI.
// Pesan yang tidak cocok persis dengan salah satu pola diteruskan ke AI seperti biasa (return null).
const db = require('./db');
const config = require('./config');
const agent = require('./agent');
const { cariKandidatMenu } = require('./matcher');
const nota = require('./nota');
const { rp, tanggalBot, nomorPesanan } = require('./format');

const BANTUAN = [
  'Perintah singkat:',
  '1. lunas meja 5 / lunas pesanan 7',
  '2. meja 5 kosong / paksa kosong meja 5',
  '3. habis mendoan / ada mendoan / menu habis',
  '4. booking / booking hari ini / booking besok',
  '5. booking 3 ok / booking 3 tolak <alasan> / booking 3 batal',
  '6. deposit booking 3 masuk',
  '7. tunggakan 12 lunas / tunggakan 12 batal',
  '8. selesai 08xxxx (aktifkan bot lagi untuk customer itu)',
  '9. kirim broadcast / batal broadcast',
  '10. ok 12 / ok 12 13 / ok semua (tiket sudah diterima dapur)',
  '11. belum bayar (daftar tagihan) / antrean (tiket belum diterima)',
  'Bisa juga reply tiketnya lalu balas "ok", "lunas", atau "habis <menu>".',
  'Di luar ini tulis bebas aja seperti biasa.',
].join('\n');

const BANTUAN_DAPUR = [
  'Perintah singkat dapur:',
  '1. ok 12 / ok 12 13 / ok semua (tiket sudah diterima dapur)',
  '2. antrean (tiket yang belum diterima dapur)',
  '3. habis mendoan / ada mendoan / menu habis',
  '4. habis mendoan pesanan 7 / habis mendoan meja 5',
  'Bisa juga reply tiketnya lalu balas "ok" atau "habis <menu>".',
].join('\n');

const tunggu = (ms) => new Promise((r) => setTimeout(r, ms));
const gagal = (r) => r.pesan || 'Tidak bisa diproses.';

function teksMenuHabis() {
  const habis = db.getAllMenu().filter((m) => !m.tersedia).map((m) => m.nama);
  return habis.length ? `Menu yang ditandai habis:\n${habis.map((n, i) => `${i + 1}. ${n}`).join('\n')}\nKalau sudah ada lagi, balas "ada <menu>".` : '';
}

async function teksBooking(kapan) {
  const r = await agent.EKSEKUTOR_OPERATOR.lihat_booking({ kapan });
  const judul = { hari_ini: 'hari ini', besok: 'besok', semua: 'yang akan datang' }[kapan];
  return r.jumlah ? `Reservasi ${judul}:\n${r.daftar.join('\n')}` : `Tidak ada reservasi ${judul}.`;
}

// Hanya nama/alias yang cocok persis: salah tebak di sini langsung mengubah stok
async function ubahStok(nama, tersedia, konteks) {
  const m = cariKandidatMenu(nama);
  if (m.statusMatch !== 'YAKIN' || m.skorTerbaik !== 1) return null;
  db.setMenuTersedia(m.kandidatTerbaik.id, tersedia);
  await agent.kabariKasirLain(konteks, `Stok: ${m.kandidatTerbaik.nama} ${tersedia ? 'tersedia lagi' : 'habis'}`, { peran: 'semua' });
  return `Oke, ${m.kandidatTerbaik.nama} ditandai ${tersedia ? 'tersedia lagi' : 'habis'}.`;
}

async function laporHabisPesanan(namaMenu, target, konteks) {
  const r = await agent.EKSEKUTOR_OPERATOR.lapor_menu_habis_setelah_bayar({ nama_menu: namaMenu, ...target }, konteks);
  if (r.sukses) return `✅ ${r.item_habis} ditandai habis, customer (${r.customer || 'pemesan'}) sudah dikabari untuk pilih ganti atau batal.`;
  return gagal(r);
}

async function lunas(arg, konteks) {
  const r = await agent.EKSEKUTOR_OPERATOR.konfirmasi_bayar(arg, konteks);
  if (r.sukses) {
    return r.tiket_dapur_dikirim
      ? `✅ Lunas: ${r.pesanan.join(', ')} (${rp(r.total)}). Customer dikabari & tiket sudah diteruskan ke dapur.`
      : `✅ Lunas: ${r.pesanan.join(', ')} (${rp(r.total)}). Customer sudah dikabari.`;
  }
  if (r.ada_banyak_kandidat) {
    return `Ada beberapa tagihan yang cocok:\n${r.daftar.map((d) => `- pesanan ${d.nomor_pesanan} | meja ${d.meja || '-'} | ${d.nama || '-'}`).join('\n')}\nBalas "lunas pesanan <nomor>".`;
  }
  return gagal(r);
}

async function kosongkanMeja(nomorMeja, paksa, konteks) {
  const r = await agent.EKSEKUTOR_OPERATOR.selesaikan_meja({ nomor_meja: nomorMeja, paksa }, konteks);
  if (r.sukses) return `✅ Meja ${r.nomor_meja} sudah kosong.${r.pesanan_dibatalkan ? ` Dibatalkan karena belum dibayar: ${r.pesanan_dibatalkan.join(', ')}.` : ''}`;
  if (r.ada_belum_bayar) {
    return `Meja ${nomorMeja} masih ada yang belum dibayar:\n${r.daftar.map((d) => `- ${d.pesanan || 'tagihan'} | ${d.nama} | ${rp(d.nominal)}`).join('\n')}\nKalau sudah dibayar balas "lunas meja ${nomorMeja}". Kalau tetap dikosongkan dan tagihannya dibatalkan, balas "paksa kosong meja ${nomorMeja}".`;
  }
  return gagal(r);
}

const namaPemesan = (p) => [p.sapaan, p.nama].filter(Boolean).join(' ') || p.customer_jid.split('@')[0];
const mejaPesanan = (p) => p.nomor_meja || p.nomor_meja_customer || '-';

function teksBelumBayar() {
  const daftar = db.getPesananBelumLunas();
  if (daftar.length === 0) return 'Semua pesanan sudah lunas.';
  let semua = 0;
  const baris = daftar
    .map((p) => {
      const total = nota.hitungDariItem(db.getItemsByPesananId(p.id)).grandTotal;
      semua += total;
      const praOrder = p.jadwal_status === 'MENUNGGU' || p.jadwal_status === 'DITANYA' ? ` | pre-order jam ${p.jam_datang}` : '';
      const ketStatus = p.status === 'MENUNGGU_BAYAR'
        ? (p.bukti_at ? ' | QRIS (ada bukti, CEK)' : ' | QRIS (tunggu bayar)')
        : (p.bukti_at ? ' | open bill (ada bukti, CEK)' : ' | open bill');
      return { meja: String(mejaPesanan(p)), teks: `meja ${mejaPesanan(p)} | ${nomorPesanan(p)} | ${p.nama || p.customer_jid.split('@')[0]} | ${rp(total)}${ketStatus}${praOrder}` };
    })
    .sort((a, b) => a.meja.localeCompare(b.meja, 'id', { numeric: true }));
  return `Belum bayar (${daftar.length} pesanan, total ${rp(semua)}):\n${baris.map((b) => `- ${b.teks}`).join('\n')}\nBalas "lunas meja <nomor>" atau "lunas pesanan <nomor>".`;
}

const barisTiket = (p) => {
  const menit = Math.max(0, Math.floor((Date.now() - new Date(p.tiket_dikirim_at).getTime()) / 60000));
  const isi = db.getItemsByPesananId(p.id).filter((i) => i.status_item === 'AKTIF').map((i) => `${i.qty}x ${i.nama_snapshot}`).join(', ');
  return `- ${nomorPesanan(p)} | meja ${mejaPesanan(p)} | ${namaPemesan(p)} | ${menit} menit | ${isi}`;
};

function teksBelumDikonfirmasi(daftar = db.getTiketBelumDikonfirmasi()) {
  if (daftar.length === 0) return 'Tidak ada tiket yang menunggu konfirmasi.';
  return `Belum diterima dapur:\n${daftar.map(barisTiket).join('\n')}\nBalas "ok ${daftar[0].no_harian}"${daftar.length > 1 ? ' atau "ok semua"' : ''}.`;
}

// Kasir/dapur menyatakan tiket sudah diterima. Kasir lain dikabari supaya tidak ikut mengecek.
async function terimaTiket(daftar, konteks) {
  const baru = daftar.filter((p) => db.tandaiTiketDilihat(p.id, konteks.jid));
  if (baru.length === 0) {
    const sudah = daftar.map((p) => db.getPesananById(p.id)).filter((p) => p.tiket_dilihat_at);
    if (sudah.length === 0) return `Pesanan ${daftar.map(nomorPesanan).join(', ')} tidak perlu dikonfirmasi.`;
    return `Sudah diterima: ${sudah.map((p) => `${nomorPesanan(p)} (${agent.sebutKasir(p.tiket_dilihat_oleh)})`).join(', ')}.`;
  }
  const nomor = baru.map(nomorPesanan).join(', ');
  await agent.kabariKasirLain(konteks, `Pesanan ${nomor} sudah diterima dapur`, { peran: 'semua' });
  return `👍 Oke, ${nomor} diterima.`;
}

async function terimaNomor(teksNomor, konteks) {
  const nomor = [...new Set(teksNomor.match(/\d+/g).map(Number))];
  const daftar = nomor.map((n) => db.getPesananByNomorHarian(n));
  const hilang = nomor.filter((_, i) => !daftar[i]);
  const hasil = daftar.some(Boolean) ? await terimaTiket(daftar.filter(Boolean), konteks) : '';
  return [hasil, hilang.length > 0 ? `Pesanan ${hilang.join(', ')} hari ini tidak ditemukan.` : ''].filter(Boolean).join('\n');
}

async function terimaSemua(konteks) {
  const daftar = db.getTiketBelumDikonfirmasi();
  return daftar.length > 0 ? terimaTiket(daftar, konteks) : 'Tidak ada tiket yang menunggu konfirmasi.';
}

// ---------- reply ke tiket ----------
const POLA_TERIMA = /^(?:ok|oke|okey|siap|sip|noted|terima|diterima)(?: (?:siap|diterima|kak|mas|mbak))?(?: ?[👍🙏]+)?$/iu;
const POLA_LUNAS = /^(?:lunas|(?:udah|sudah) (?:bayar|lunas))$/i;

const rapikan = (teks) => String(teks || '').trim().replace(/\s+/g, ' ').replace(/[.!]+$/, '');

// Kasir me-reply pesan tentang pesanan tertentu. Return teks balasan, atau null kalau bukan jawaban singkat.
async function tangkapBalasanTiket(teks, daftar, konteks) {
  const t = rapikan(teks);
  if (daftar.length === 0) return null;
  if (POLA_TERIMA.test(t)) return terimaTiket(daftar, konteks);
  if (!POLA_LUNAS.test(t)) return null;
  if (db.isDapur(konteks.jid)) return 'Konfirmasi lunas khusus kasir ya.';

  const belumLunas = daftar.map((p) => db.getPesananById(p.id)).filter((p) => p && ['OPEN_BILL', 'MENUNGGU_BAYAR'].includes(p.status));
  if (belumLunas.length === 0) return `Pesanan ${daftar.map(nomorPesanan).join(', ')} sudah tidak menunggu pembayaran.`;
  if (new Set(belumLunas.map((p) => p.customer_jid)).size > 1) {
    return `Pesan itu memuat beberapa customer. Balas satu-satu: ${belumLunas.map((p) => `"lunas pesanan ${p.no_harian}"`).join(', ')}.`;
  }
  const menunggu = belumLunas.filter((p) => p.status === 'MENUNGGU_BAYAR');
  const open = belumLunas.filter((p) => p.status === 'OPEN_BILL');
  if (menunggu.length === 1 && open.length === 0) {
    const r = await agent.lunasiPesananMenungguBayar(menunggu[0], konteks);
    return `✅ Lunas: ${r.pesanan.join(', ')} (${rp(r.total)}). Customer dikabari & tiket sudah diteruskan ke dapur.`;
  }
  if (open.length > 0 && menunggu.length === 0) {
    const r = await agent.lunasiOpenBill(open, konteks);
    return `✅ Lunas: ${r.pesanan.join(', ')} (${rp(r.total)}). Customer sudah dikabari.`;
  }
  return `Ada pesanan dengan status berbeda. Balas satu-satu: ${belumLunas.map((p) => `"lunas pesanan ${p.no_harian}"`).join(', ')}.`;
}

// Teks yang diteruskan ke perintah/AI saat kasir me-reply: nomor pesanan ditempelkan supaya tidak perlu diketik
function lengkapiBalasan(teks, daftar, kutipan) {
  const nomor = daftar.map((p) => p.no_harian);
  const t = rapikan(teks);
  // "habis mendoan" sebagai reply = soal pesanan itu, bukan menandai stok habis untuk semua
  if (nomor.length === 1 && /^habis .+|.+ habis$/i.test(t) && !/\b(meja|pesanan)\b|#/i.test(t)) return `${t} pesanan ${nomor[0]}`;
  if (PERINTAH.some(([re]) => re.test(t)) && !/^habis .+|.+ habis$/i.test(t)) return teks; // perintah lengkap: apa adanya
  if (nomor.length > 0) return `(balasan untuk pesanan ${nomor.join(', ')}) ${teks}`;
  return kutipan ? `(balasan untuk pesan "${kutipan.split('\n')[0].slice(0, 120)}") ${teks}` : teks;
}

// Broadcast dikirim di belakang layar dengan jeda acak (mengurangi risiko nomor diblokir WhatsApp)
function kirimBroadcast(konteks) {
  const draf = db.getPendingState(konteks.jid, 'broadcast');
  if (!draf) return 'Tidak ada draf broadcast (atau sudah lewat 30 menit). Minta dibuatkan lagi ya.';
  db.clearPendingState(konteks.jid, 'broadcast');
  const penerima = db.getPenerimaBroadcast();
  const jeda = config.pengaturan().broadcastJedaMs;

  (async () => {
    let terkirim = 0;
    for (const c of penerima) {
      try {
        await konteks.kirimPesan(c.jid, draf.pesan);
        db.simpanChatHistory(c.jid, 'assistant', draf.pesan);
        terkirim++;
      } catch (err) {
        console.error(`❌ Broadcast gagal ke ${c.jid}:`, err.message);
      }
      await tunggu(jeda + Math.random() * jeda);
    }
    await konteks.kirimPesan(konteks.jid, `📣 Broadcast selesai: ${terkirim} dari ${penerima.length} terkirim.`);
  })().catch((err) => console.error('❌ Broadcast terhenti:', err.message));

  return `Mengirim ke ${penerima.length} customer, pelan-pelan. Nanti aku kabari kalau selesai.`;
}

const MEJA = '([a-z]{0,4}\\d{1,3}[a-z]?)';
const pola = (teks) => new RegExp(`^${teks}$`, 'i');

// Format: [regex, handler, mandiri, bolehDapur]
const PERINTAH = [
  [pola('(?:bantuan|perintah|help|menu perintah)'), (m, k) => (db.isDapur(k.jid) ? BANTUAN_DAPUR : BANTUAN), true, true],

  [pola('(?:belum bayar|belum lunas|daftar tagihan|tagihan|meja belum bayar)'), () => teksBelumBayar(), true, false],
  [pola('(?:antrean|antrian|belum diterima|belum dikonfirmasi)'), () => teksBelumDikonfirmasi(), true, true],
  [pola('(?:ok|oke|terima|diterima) semua'), (m, k) => terimaSemua(k), true, true],
  [pola('(?:ok|oke|terima|diterima) (?:pesanan )?(#?\\d{1,4}(?:(?: ?, ?| | dan )#?\\d{1,4})*)'), (m, k) => terimaNomor(m[1], k), true, true],

  [pola(`lunas meja ${MEJA}`), (m, k) => lunas({ nomor_meja: m[1] }, k), true, false],
  [pola(`meja ${MEJA} (?:udah|sudah) (?:bayar|lunas)`), (m, k) => lunas({ nomor_meja: m[1] }, k), true, false],
  [pola('lunas (?:pesanan |#)#?(\\d{1,4})'), (m, k) => lunas({ nomor_pesanan: Number(m[1]) }, k), true, false],
  // Bentuk yang tertulis di tiket pre-order: "pesanan 7 udah bayar"
  [pola('(?:pesanan |#)#?(\\d{1,4}) (?:(?:udah|sudah) )?(?:bayar|lunas)'), (m, k) => lunas({ nomor_pesanan: Number(m[1]) }, k), true, false],

  [pola(`paksa kosong(?:kan)? meja ${MEJA}`), (m, k) => kosongkanMeja(m[1], true, k), true, false],
  [pola(`kosong(?:kan)? meja ${MEJA}`), (m, k) => kosongkanMeja(m[1], false, k), true, false],
  [pola(`meja ${MEJA} (?:(?:udah|sudah) )?(?:kosong|kelar|selesai)`), (m, k) => kosongkanMeja(m[1], false, k), true, false],

  [pola('(?:menu habis|daftar habis|list habis)'), () => teksMenuHabis() || 'Tidak ada menu yang ditandai habis.', true, true],

  [pola('booking( hari ini| besok)?'), (m) => teksBooking(m[1] ? m[1].trim().replace(' ', '_') : 'semua'), true, false],
  [pola('booking #?(\\d+) (diterima|terima|ok|oke|ditolak|tolak|batal|batalkan|dibatalkan)(?: (.+))?'), async (m, k) => {
    const kata = m[2].toLowerCase();
    const aksi = /terima|^ok/.test(kata) ? 'terima' : /tolak/.test(kata) ? 'tolak' : 'batal';
    // "booking 3 ok nanti aku cek dulu" bukan persetujuan polos: biar AI yang membaca
    if (aksi === 'terima' && m[3]) return null;
    const r = await agent.EKSEKUTOR_OPERATOR.konfirmasi_booking({ nomor_booking: Number(m[1]), aksi, alasan: m[3] }, k);
    if (!r.sukses) return gagal(r);
    return `✅ Booking #${r.nomor_booking} ${r.status}. Customer sudah dikabari.${r.dp_sudah_masuk ? ` DP ${rp(r.dp_sudah_masuk)} sudah masuk, urus pengembaliannya ya.` : ''}`;
  }, false, false],
  [pola('(?:deposit|dp) booking #?(\\d+) (?:(?:udah|sudah) )?masuk'), async (m, k) => {
    const r = await agent.EKSEKUTOR_OPERATOR.konfirmasi_deposit_booking({ nomor_booking: Number(m[1]) }, k);
    return r.sukses ? `✅ DP booking #${r.nomor_booking} (${rp(r.deposit)}) dicatat. Customer sudah dikabari.` : gagal(r);
  }, false, false],

  [pola('tunggakan #?(\\d+) (lunas|batal)'), async (m) => {
    const r = await agent.EKSEKUTOR_OPERATOR.selesaikan_tunggakan({ nomor_tunggakan: Number(m[1]), aksi: m[2].toLowerCase() });
    return r.sukses ? `✅ Tunggakan ${r.nomor_tunggakan} (pesanan ${r.pesanan}, ${r.tanggal}) ditandai ${r.aksi}.` : gagal(r);
  }, false, false],

  [pola('selesai (\\+?[\\d\\- ]{8,20})'), async (m) => {
    const r = await agent.EKSEKUTOR_OPERATOR.selesaikan_eskalasi({ nomor: m[1] });
    return r.sukses ? `✅ Bot aktif lagi untuk ${r.customer || r.nomor}.` : gagal(r);
  }, false, false],

  [pola('kirim broadcast'), (m, k) => kirimBroadcast(k), false, false],
  [pola('batal broadcast'), (m, k) => { db.clearPendingState(k.jid, 'broadcast'); return 'Oke, draf broadcast dibuang.'; }, false, false],

  // Lapor item habis di pesanan/meja tertentu (boleh dipakai dapur & kasir, termasuk hasil reply "habis <menu>")
  [pola('habis (.+?) (?:pesanan |#)#?(\\d{1,4})'), (m, k) => laporHabisPesanan(m[1], { nomor_pesanan: Number(m[2]) }, k), false, true],
  [pola(`habis (.+?) meja ${MEJA}`), (m, k) => laporHabisPesanan(m[1], { nomor_meja: m[2] }, k), false, true],
  [pola('(.+?) habis (?:pesanan |#)#?(\\d{1,4})'), (m, k) => laporHabisPesanan(m[1], { nomor_pesanan: Number(m[2]) }, k), false, true],
  [pola(`(.+?) habis meja ${MEJA}`), (m, k) => laporHabisPesanan(m[1], { nomor_meja: m[2] }, k), false, true],

  // Stok global paling akhir. Pesan yang menyebut meja/pesanan selain pola di atas -> biar AI (khusus kasir).
  [pola('habis (.+)'), (m, k) => (/\b(meja|pesanan)\b|[#?]/i.test(m[1]) ? null : ubahStok(m[1], false, k)), false, true],
  [pola('(.+) habis'), (m, k) => (/\b(meja|pesanan)\b|[#?]/i.test(m[1]) ? null : ubahStok(m[1], false, k)), false, true],
  [pola('ada (.+)'), (m, k) => (/\b(meja|pesanan)\b|[#?]/i.test(m[1]) ? null : ubahStok(m[1], true, k)), false, true],
];

// Perintah yang tidak perlu menunggu balasan AI sebelumnya. daftarBalasan = pesanan dari tiket yang di-reply.
function perintahMandiri(teks, daftarBalasan = []) {
  const t = rapikan(teks);
  if (daftarBalasan.length > 0 && (POLA_TERIMA.test(t) || POLA_LUNAS.test(t))) return true;
  return PERINTAH.some(([re, , mandiri]) => mandiri && re.test(t));
}

async function tangkapPerintahKasir(teks, konteks) {
  const t = rapikan(teks);
  const dapur = konteks?.jid ? db.isDapur(konteks.jid) : false;
  for (const [re, jalankan, , bolehDapur] of PERINTAH) {
    const m = t.match(re);
    if (!m) continue;
    if (dapur && !bolehDapur) return `Perintah itu khusus kasir ya.\n\n${BANTUAN_DAPUR}`;
    return jalankan(m, konteks);
  }
  return null;
}

// Ringkasan sekali sehari saat resto buka: menu yang masih ditandai habis dan reservasi hari ini
async function teksLaporanPagi() {
  const bagian = [];
  const habis = teksMenuHabis();
  if (habis) bagian.push(habis);
  if (db.getBookingAktif(tanggalBot(), tanggalBot()).length > 0) bagian.push(await teksBooking('hari_ini'));
  return bagian.length ? `☀️ Info buka hari ini\n\n${bagian.join('\n\n')}` : null;
}

module.exports = {
  BANTUAN_DAPUR, tangkapPerintahKasir, tangkapBalasanTiket, lengkapiBalasan, perintahMandiri, teksBelumDikonfirmasi, teksLaporanPagi,
};
