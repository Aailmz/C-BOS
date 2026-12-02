// Perintah singkat kasir untuk hal rutin, dikerjakan KODE tanpa AI: cepat, pasti, dan tidak memakai kuota AI.
// Pesan yang tidak cocok persis dengan salah satu pola diteruskan ke AI seperti biasa (return null).
const db = require('./db');
const config = require('./config');
const agent = require('./agent');
const { cariKandidatMenu } = require('./matcher');
const { rp, tanggalBot } = require('./format');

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
  'Di luar ini tulis bebas aja seperti biasa.',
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
function ubahStok(nama, tersedia) {
  const m = cariKandidatMenu(nama);
  if (m.statusMatch !== 'YAKIN' || m.skorTerbaik !== 1) return null;
  db.setMenuTersedia(m.kandidatTerbaik.id, tersedia);
  return `Oke, ${m.kandidatTerbaik.nama} ditandai ${tersedia ? 'tersedia lagi' : 'habis'}.`;
}

async function lunas(arg, konteks) {
  const r = await agent.EKSEKUTOR_OPERATOR.konfirmasi_bayar(arg, konteks);
  if (r.sukses) return `✅ Lunas: ${r.pesanan.join(', ')} (${rp(r.total)}). Customer sudah dikabari.`;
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

const PERINTAH = [
  [pola('(?:bantuan|perintah|help|menu perintah)'), () => BANTUAN],

  [pola(`lunas meja ${MEJA}`), (m, k) => lunas({ nomor_meja: m[1] }, k)],
  [pola(`meja ${MEJA} (?:udah|sudah) (?:bayar|lunas)`), (m, k) => lunas({ nomor_meja: m[1] }, k)],
  [pola('lunas (?:pesanan |#)#?(\\d{1,4})'), (m, k) => lunas({ nomor_pesanan: Number(m[1]) }, k)],

  [pola(`paksa kosong(?:kan)? meja ${MEJA}`), (m, k) => kosongkanMeja(m[1], true, k)],
  [pola(`kosong(?:kan)? meja ${MEJA}`), (m, k) => kosongkanMeja(m[1], false, k)],
  [pola(`meja ${MEJA} (?:(?:udah|sudah) )?(?:kosong|kelar|selesai)`), (m, k) => kosongkanMeja(m[1], false, k)],

  [pola('(?:menu habis|daftar habis|list habis)'), () => teksMenuHabis() || 'Tidak ada menu yang ditandai habis.'],

  [pola('booking( hari ini| besok)?'), (m) => teksBooking(m[1] ? m[1].trim().replace(' ', '_') : 'semua')],
  [pola('booking #?(\\d+) (diterima|terima|ok|oke|ditolak|tolak|batal|batalkan|dibatalkan)(?: (.+))?'), async (m, k) => {
    const kata = m[2].toLowerCase();
    const aksi = /terima|^ok/.test(kata) ? 'terima' : /tolak/.test(kata) ? 'tolak' : 'batal';
    // "booking 3 ok nanti aku cek dulu" bukan persetujuan polos: biar AI yang membaca
    if (aksi === 'terima' && m[3]) return null;
    const r = await agent.EKSEKUTOR_OPERATOR.konfirmasi_booking({ nomor_booking: Number(m[1]), aksi, alasan: m[3] }, k);
    if (!r.sukses) return gagal(r);
    return `✅ Booking #${r.nomor_booking} ${r.status}. Customer sudah dikabari.${r.dp_sudah_masuk ? ` DP ${rp(r.dp_sudah_masuk)} sudah masuk, urus pengembaliannya ya.` : ''}`;
  }],
  [pola('(?:deposit|dp) booking #?(\\d+) (?:(?:udah|sudah) )?masuk'), async (m, k) => {
    const r = await agent.EKSEKUTOR_OPERATOR.konfirmasi_deposit_booking({ nomor_booking: Number(m[1]) }, k);
    return r.sukses ? `✅ DP booking #${r.nomor_booking} (${rp(r.deposit)}) dicatat. Customer sudah dikabari.` : gagal(r);
  }],

  [pola('tunggakan #?(\\d+) (lunas|batal)'), async (m) => {
    const r = await agent.EKSEKUTOR_OPERATOR.selesaikan_tunggakan({ nomor_tunggakan: Number(m[1]), aksi: m[2].toLowerCase() });
    return r.sukses ? `✅ Tunggakan ${r.nomor_tunggakan} (pesanan ${r.pesanan}, ${r.tanggal}) ditandai ${r.aksi}.` : gagal(r);
  }],

  [pola('selesai (\\+?[\\d\\- ]{8,20})'), async (m) => {
    const r = await agent.EKSEKUTOR_OPERATOR.selesaikan_eskalasi({ nomor: m[1] });
    return r.sukses ? `✅ Bot aktif lagi untuk ${r.customer || r.nomor}.` : gagal(r);
  }],

  [pola('kirim broadcast'), (m, k) => kirimBroadcast(k)],
  [pola('batal broadcast'), (m, k) => { db.clearPendingState(k.jid, 'broadcast'); return 'Oke, draf broadcast dibuang.'; }],

  // Stok paling akhir. Pesan yang menyebut meja/pesanan ("habis mendoan meja 5") soal pesanan tertentu: urusan AI.
  [pola('habis (.+)'), (m) => (/\b(meja|pesanan)\b|[#?]/i.test(m[1]) ? null : ubahStok(m[1], false))],
  [pola('(.+) habis'), (m) => (/\b(meja|pesanan)\b|[#?]/i.test(m[1]) ? null : ubahStok(m[1], false))],
  [pola('ada (.+)'), (m) => (/\b(meja|pesanan)\b|[#?]/i.test(m[1]) ? null : ubahStok(m[1], true))],
];

async function tangkapPerintahKasir(teks, konteks) {
  const t = String(teks || '').trim().replace(/\s+/g, ' ').replace(/[.!]+$/, '');
  for (const [re, jalankan] of PERINTAH) {
    const m = t.match(re);
    if (m) return jalankan(m, konteks);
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

module.exports = { tangkapPerintahKasir, teksLaporanPagi };
