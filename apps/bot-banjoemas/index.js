require('dotenv').config();

const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestWaWebVersion,   // tambah
  fetchLatestBaileysVersion, // tambah (fallback)
  Browsers,                  // tambah
} = require('@whiskeysockets/baileys');
const qrcode = require('qrcode-terminal');
const path = require('path');
const fs = require('fs');

const db = require('./db');
const { rp, nomorPesanan, tanggalBot, hariOperasional } = require('./format');
const config = require('./config');
const nota = require('./nota');
const agent = require('./agent');
const perintah = require('./perintah_kasir');
const bridge = require('./bridge');
const { buatAntreanBalasan } = require('./antrean_balasan');
const { buatBatasPesan } = require('./batas_pesan');
const stiker = require('./stiker');

let sock;

const LOGGER_DIAM = { info() {}, error() {}, warn() {}, debug() {}, trace() {}, fatal() {}, child() { return this; } };

const TIMEOUT_KEPUTUSAN_HABIS_MS = 10 * 60 * 1000; // 10 menit

async function cekTimeoutKeputusanHabis() {
  if (!sock?.user) return; // WA belum/tidak terkoneksi
  const itemPending = db.getItemMenungguKeputusanHabis();
  const sekarang = Date.now();

  for (const item of itemPending) {
    const waktuLapor = new Date(item.habis_dilaporkan_at).getTime();
    if (sekarang - waktuLapor < TIMEOUT_KEPUTUSAN_HABIS_MS) continue;

    // Timeout: auto-batal. Uang hanya dikembalikan kalau pesanannya memang sudah dibayar (SELESAI).
    db.setStatusItemPesanan(item.id, 'DIBATALKAN_HABIS');
    db.hitungUlangSubtotalAktif(item.pesanan_id);
    // Pesanannya sendiri sudah dibatalkan atau jadi tunggakan: cukup tutup itemnya, tidak perlu mengabari siapa pun
    if (!['SELESAI', 'OPEN_BILL'].includes(item.status_pesanan)) continue;

    const sudahBayar = item.status_pesanan === 'SELESAI';
    const nominal = config.denganPpn(item.harga_satuan_snapshot * item.qty); // termasuk PPN
    if (sudahBayar) {
      db.catatRefund({
        pesanan_id: item.pesanan_id,
        pesanan_item_id: item.id,
        nominal,
        alasan: `${item.nama_snapshot} habis, customer tidak respon dalam 10 menit, auto-dibatalkan`,
      });
    }

    // Status item sudah berubah, jadi item ini tidak akan diproses lagi: kabar ke kasir (yang memegang uang refund)
    // dikirim dulu dan diantrekan ulang kalau gagal; kabar ke customer juga tidak boleh hilang saat WA putus.
    const customer = db.getCustomer(item.customer_jid);
    await agent.kirimKeSemuaKasir(
      { kirimPesan },
      `⏱️ AUTO-BATAL (timeout 10 menit) | Pesanan ${nomorPesanan(db.getPesananById(item.pesanan_id))} (meja ${item.nomor_meja || '-'}, ${customer.nama || 'customer'})\nItem: ${item.nama_snapshot}\n`
        + (sudahBayar
          ? `Refund: ${rp(nominal)} (termasuk PPN)\n\nMohon proses pengembalian uangnya nggih.`
          : `Belum dibayar, jadi TIDAK ada refund. Tagihan berkurang ${rp(nominal)} (termasuk PPN).`)
    );

    const pesanCustomer = sudahBayar
      ? `Karena belum ada balasan, ${item.nama_snapshot} dibatalin otomatis ya Mas/Mbak, uangnya (${rp(nominal)}) dikembalikan tunai di kasir. Maaf banget ya 🙏`
      : `Karena belum ada balasan, ${item.nama_snapshot} dibatalin otomatis ya Mas/Mbak, jadi tidak masuk tagihan. Maaf banget ya 🙏`;
    await balasCustomer(item.customer_jid, pesanCustomer);
    db.simpanChatHistory(item.customer_jid, 'assistant', pesanCustomer);

    console.log(`⏱️  Auto-batal item #${item.id} (${item.nama_snapshot}) karena timeout.`);
  }
}

// Tutup sisa kunjungan hari sebelumnya, lalu laporkan pesanan yang belum tercatat lunas ke kasir (saat resto buka).
async function cekKunjunganLama() {
  db.tutupKunjunganLama();
  if (!sock?.user || !config.statusBuka().buka) return;
  const daftar = db.getTunggakanBelumDilaporkan();
  if (daftar.length === 0) return;

  const baris = daftar.map((p) => {
    const nama = [p.sapaan, p.nama].filter(Boolean).join(' ') || p.customer_jid.split('@')[0];
    const total = nota.hitungDariItem(db.getItemsByPesananId(p.id)).grandTotal;
    const praOrder = p.jadwal_status && p.jadwal_status !== 'DIKONFIRMASI' ? ' | pre-order, belum sempat dimasak' : '';
    // QRIS bayar depan baru diteruskan ke dapur sesudah lunas: kasir perlu tahu makanannya belum dibuat
    const qris = p.tunggakan_asal === 'MENUNGGU_BAYAR' ? ' | QRIS bayar depan, bukti sudah dikirim customer, BELUM diteruskan ke dapur' : '';
    return `- tunggakan ${p.id}: pesanan ${nomorPesanan(p)} tgl ${p.tanggal} | meja ${p.nomor_meja || '-'} | ${nama} | ${rp(total)}${praOrder}${qris}`;
  });
  const terkirim = await agent.kirimKeSemuaKasir({ kirimPesan }, [
    '🧾 BELUM TERCATAT LUNAS dari hari sebelumnya:',
    ...baris,
    '',
    `Balas "tunggakan ${daftar[0].id} lunas" kalau sudah dibayar, atau "tunggakan ${daftar[0].id} batal" kalau tidak ditagih.`,
  ].join('\n'), { antreUlang: false });
  if (terkirim.length > 0) db.tandaiTunggakanDilaporkan(daftar.map((p) => p.id));
}

// Pesan ke kasir yang gagal terkirim dicoba lagi. Yang sudah lebih dari 6 jam dibuang (sudah basi).
let sedangKirimAntrean = false;
async function cekAntreanKasir() {
  if (!sock?.user || sedangKirimAntrean) return;
  sedangKirimAntrean = true;
  try {
    for (const a of db.getAntreanKasir()) {
      if (Date.now() - new Date(a.created_at).getTime() > 6 * 3600 * 1000) {
        db.hapusAntreanKasir(a.id);
        console.error(`⚠️  Pesan ke kasir ${a.jid} dibuang (lebih dari 6 jam gagal): ${a.pesan.split('\n')[0]}`);
        continue;
      }
      try {
        await kirimPesan(a.jid, a.pesan);
      } catch (err) {
        console.error(`❌ Kirim ulang ke kasir ${a.jid} gagal:`, err.message);
        continue;
      }
      db.hapusAntreanKasir(a.id);
      db.simpanChatHistory(a.jid, 'assistant', a.pesan);
    }
  } finally {
    sedangKirimAntrean = false;
  }
}

// Balasan ke customer tidak pernah melempar error: kalau WhatsApp sedang putus, balasan diantrekan dan dikirim
// begitu tersambung lagi (lihat antrean_balasan.js)
const antreanBalasan = buatAntreanBalasan({ db, kirimPesan: (jid, teks) => kirimPesan(jid, teks), tersambung: () => !!sock?.user });
const balasCustomer = (jid, teks) => antreanBalasan.balas(jid, teks);
async function cekAntreanBalasan() {
  return antreanBalasan.cek();
}

// ========== BRIDGE BACK OFFICE ==========
const bridgeBackOfficeAktif = () => !!(process.env.BRIDGE_BACKOFFICE_URL && process.env.BRIDGE_SECRET);

// Nomor manager & owner di back office (deretan angka 62...). null = belum pernah diketahui, jadi semua chat
// diteruskan dan back office yang memilah. Disimpan di database supaya tetap dikenali walau saat bot restart
// back office sedang mati.
let nomorBackOffice = (() => {
  const tersimpan = db.getInfoResto('nomor_backoffice');
  return Array.isArray(tersimpan) ? new Set(tersimpan) : null;
})();

// Satu chat bisa membawa beberapa bentuk alamat pengirim (LID dan nomor HP): semuanya dicocokkan
const nomorLainPesan = (message) => [message.key?.remoteJid, message.key?.remoteJidAlt, message.key?.senderPn].filter(Boolean);
const dariNomorBackOffice = (sender, message) => !!nomorBackOffice
  && [sender, ...nomorLainPesan(message)].some((j) => nomorBackOffice.has(bridge.nomorDigit(j)));

// ========== BATAS PESAN PER NOMOR ==========
// Satu nomor customer yang membanjiri chat (spam, bot lain) tidak boleh menghabiskan kuota AI. Kasir dan nomor
// back office tidak dibatasi. Batasnya diatur lewat info_resto.json / .env (lihat config.pengaturan).
const batasPesan = buatBatasPesan();
const TEKS_BATAS = {
  pendek: 'Pesannya banyak banget dalam waktu singkat, aku jeda sebentar ya. Coba kirim lagi beberapa menit lagi 🙏',
  harian: 'Maaf, chat dari nomor ini hari ini sudah terlalu banyak. Kalau butuh bantuan, langsung ke kasir ya 🙏',
};
// true = pesan ini diabaikan (customer cukup diberi tahu sekali)
function lewatBatasPesan(sender, message) {
  if (db.isOperator(sender) || dariNomorBackOffice(sender, message)) return false;
  const atur = config.pengaturan();
  const hasil = batasPesan.cek(sender, { per5Menit: atur.batasPesan5Menit, harian: atur.batasPesanHarian }, hariOperasional());
  if (hasil.boleh) return false;
  if (hasil.kabari) {
    console.warn(`⚠️  ${sender} melewati batas pesan ${hasil.jenis === 'harian' ? 'harian' : '5 menit'}, pesannya diabaikan dulu`);
    kirimPesan(sender, TEKS_BATAS[hasil.jenis]).catch((err) => console.error(`❌ Gagal mengabari batas pesan ke ${sender}:`, err.message));
  }
  return true;
}

let galatNomorBackOffice = null; // dicatat ke log hanya saat berubah
async function segarkanNomorBackOffice() {
  if (!bridgeBackOfficeAktif()) return;
  let daftar;
  let owner;
  try {
    ({ nomor: daftar, owner } = await bridge.ambilStafBackOffice({ url: process.env.BRIDGE_BACKOFFICE_URL, secret: process.env.BRIDGE_SECRET }));
  } catch (err) {
    // Back office mati atau versi lama: daftar terakhir tetap dipakai
    if (err.message !== galatNomorBackOffice) {
      console.warn(`⚠️  Daftar nomor back office tidak bisa diambil (${err.message}). ${nomorBackOffice ? 'Daftar terakhir tetap dipakai.' : 'Semua chat tetap diteruskan ke back office untuk dipilah.'}`);
    }
    galatNomorBackOffice = err.message;
    return;
  }
  galatNomorBackOffice = null;
  // Nomor owner (pusat) dipakai untuk laporan komplain dari manager; diatur di web back office
  if (JSON.stringify(db.getInfoResto('nomor_owner') || []) !== JSON.stringify(owner)) db.setInfoResto('nomor_owner', owner);
  const lama = nomorBackOffice ? [...nomorBackOffice].sort().join(',') : null;
  if (lama === daftar.join(',')) return;
  nomorBackOffice = new Set(daftar);
  db.setInfoResto('nomor_backoffice', daftar);
  console.log(`🔗 Nomor back office diperbarui: ${daftar.length} nomor`);
}

// Chat manager/owner saat back office tidak bisa dihubungi: diberi tahu, paling sering sekali per 10 menit
const kabarBackOfficeMati = new Map(); // jid -> waktu pemberitahuan terakhir
async function kabariBackOfficeMati(jid) {
  console.warn(`⚠️  Chat dari nomor back office ${jid} tidak bisa diteruskan (back office tidak terjangkau)`);
  if (Date.now() - (kabarBackOfficeMati.get(jid) || 0) < 10 * 60 * 1000) return;
  kabarBackOfficeMati.set(jid, Date.now());
  try {
    await kirimPesan(jid, '⚠️ Back office sedang tidak bisa dihubungi, jadi pesan ini belum diproses. Coba kirim lagi beberapa menit lagi ya.');
  } catch (err) {
    console.error(`❌ Gagal mengabari ${jid} soal back office:`, err.message);
  }
}

// Percakapan manual yang sudah lama sepi: bot aktif lagi, supaya customer tidak terbisukan selamanya
async function cekEskalasiKedaluwarsa() {
  const menit = config.pengaturan().eskalasiBatasMenit;
  if (!sock?.user || menit === 0) return;
  for (const c of db.getEskalasiKedaluwarsa(menit)) {
    db.setStatusCs(c.jid, 'BOT');
    await agent.kirimKeSemuaKasir({ kirimPesan }, `🔁 Bot aktif lagi untuk ${agent.sebutCustomer(c, c.jid)} (WA ${c.jid.split('@')[0]}), sudah ${menit} menit tidak ada percakapan.`);
  }
}

// Tiket yang belum dibalas "ok": diingatkan tiap N menit, maksimal 3 kali, digabung dalam satu pesan
async function cekTiketBelumDikonfirmasi() {
  const menit = config.pengaturan().konfirmasiTiketMenit;
  if (!sock?.user || menit === 0) return;
  const jatuhTempo = db.getTiketBelumDikonfirmasi().filter((p) => p.tiket_pengingat < 3
    && Date.now() - new Date(p.tiket_pengingat_at || p.tiket_dikirim_at).getTime() >= menit * 60 * 1000);
  if (jatuhTempo.length === 0) return;
  for (const p of jatuhTempo) db.catatPengingatTiket(p.id);
  await agent.kirimTiketKeKasir({ kirimPesan }, `⏳ ${perintah.teksBelumDikonfirmasi(jatuhTempo)}`, jatuhTempo.map((p) => p.id), { antreUlang: false, peran: 'dapur' });
}

// Customer pre-order tidak menjawab "jadi datang?" padahal jamnya sudah dekat: kasir yang memutuskan
async function cekPreOrderBelumDijawab() {
  if (!sock?.user) return;
  for (const p of db.getPreOrderBelumDijawab(10)) {
    db.tandaiPreOrderDilaporkan(p.id);
    const nama = [p.sapaan, p.nama].filter(Boolean).join(' ') || p.customer_jid.split('@')[0];
    await agent.kirimKeSemuaKasir({ kirimPesan }, `⚠️ PRE-ORDER BELUM DIKONFIRMASI | Pesanan ${nomorPesanan(p)} | ${nama} | jam ${p.jam_datang} | WA ${p.customer_jid.split('@')[0]}\nBELUM dimasak. Putuskan mau dimasak sekarang atau ditunggu. Kalau tidak jadi, balas "batalkan pesanan ${p.no_harian}".`);
  }
}

// Pengingat H-1 untuk reservasi yang sudah terkonfirmasi (dikirim saat jam buka, bukan tengah malam)
async function cekPengingatBooking() {
  if (!sock?.user || !config.statusBuka().buka) return;
  for (const b of db.getBookingPerluDiingatkan(tanggalBot(new Date(Date.now() + 24 * 3600 * 1000)))) {
    const sapa = agent.sebutCustomer(db.getCustomer(b.customer_jid), b.customer_jid);
    const pesan = `Halo ${sapa}, ngingetin aja, besok ada reservasimu: ${agent.ringkasBooking(b)}. Kalau ada perubahan kabari ke sini ya 🙏`;
    await kirimPesan(b.customer_jid, pesan);
    db.tandaiBookingDiingatkan(b.id);
    db.simpanChatHistory(b.customer_jid, 'assistant', pesan);
  }
}

// Sekali sehari saat buka: menu yang masih ditandai habis dan reservasi hari ini
async function cekLaporanPagi() {
  if (!sock?.user || !config.statusBuka().buka) return;
  const hari = hariOperasional();
  if (db.getInfoResto('laporan_pagi') === hari) return;
  db.setInfoResto('laporan_pagi', hari);
  const teks = await perintah.teksLaporanPagi();
  if (teks) await agent.kirimKeSemuaKasir({ kirimPesan }, teks);
}

// Sekali sehari saat resto tutup (atau jam REKAP_HARIAN_JAM): kirim rekap performa harian Kang Bawor ke kasir
async function cekRekapHarian() {
  if (!sock?.user) return;
  const hari = config.waktunyaRekapHarian();
  if (!hari) return;
  if (db.getInfoResto('rekap_harian_terkirim') === hari) return;
  const teks = perintah.teksRekapHarian(hari);
  const terkirim = await agent.kirimKeSemuaKasir({ kirimPesan }, teks, { peran: 'kasir' });
  if (terkirim.length > 0) {
    db.setInfoResto('rekap_harian_terkirim', hari);
    console.log(`📊 Rekap harian ${hari} terkirim ke ${terkirim.length} kasir.`);
  }
}

// File data yang salah ketik: bot tetap memakai isi lama, tapi kasir/pemilik perlu tahu
async function cekDataRusak() {
  if (!sock?.user) return;
  config.info();
  config.kuis();
  const masalah = config.masalahDataBaru();
  if (masalah.length > 0) {
    await agent.kirimKeSemuaKasir({ kirimPesan }, `⚠️ File data tidak terbaca, bot masih memakai isi sebelumnya:\n${masalah.join('\n')}`);
  }
}

// Resto sudah buka: pesanan yang dicatat sebelum buka ditanyakan mau lanjut ke pembayaran atau tidak
let sedangTanyaBuka = false;
async function cekPesananMenungguBuka() {
  if (!sock?.user || sedangTanyaBuka || !config.statusBuka().bisaPesan) return;
  sedangTanyaBuka = true;
  try {
    for (const p of db.getPesananMenungguBuka()) {
      if (db.getStatusCs(p.customer_jid) === 'ESKALASI') continue; // sedang ditangani kasir
      // Lewat antrean customer itu, supaya tidak balapan dengan chat yang sedang diproses
      await antrekan(p.customer_jid, async () => {
        const draft = db.getDraftAtauMenungguBayarByCustomer(p.customer_jid);
        if (draft?.id !== p.id || draft.buka_ditanya) return; // sudah dibatalkan / berubah
        const pesan = agent.siapkanTanyaLanjut(draft);
        try {
          await kirimPesan(p.customer_jid, pesan);
        } catch (err) {
          db.setBukaDitanya(p.id, false); // dicoba lagi menit berikutnya
          throw err;
        }
        db.simpanChatHistory(p.customer_jid, 'assistant', pesan);
        console.log(`⏰ Resto buka: pesanan ${nomorPesanan(draft)} ditanyakan ke ${p.customer_jid}.`);
      });
    }
  } finally {
    sedangTanyaBuka = false;
  }
}

// Pre-order yang jam datangnya tinggal <= 30 menit dan customer belum sampai: tanya apakah tetap datang.
// Jawaban customer ditangani agent lewat tool jadwal_kedatangan (ya -> mulai masak, tidak -> batal, ubah jam).
async function cekJadwalPreOrder() {
  if (!sock?.user) return;
  for (const p of db.getPreOrderPerluDitanya(30)) {
    const sapa = [p.sapaan, p.nama].filter(Boolean).join(' ') || 'Mas/Mbak';
    const nomor = nomorPesanan(p);
    const pesan = `Halo ${sapa}, pesanan ${nomor} buat jam ${p.jam_datang} nanti ya. Tetap sampai resto tepat waktu? Kalau iya, langsung kami masak biar pas sampai udah siap 🍛`;
    db.setJadwalPesanan(p.id, { jadwalStatus: 'DITANYA' }); // ditandai dulu supaya tidak terkirim dobel kalau kirimPesan lambat
    await kirimPesan(p.customer_jid, pesan);
    db.simpanChatHistory(p.customer_jid, 'assistant', pesan);
    console.log(`⏰ Konfirmasi jadwal ${nomor} dikirim ke ${p.customer_jid} (jam ${p.jam_datang}).`);
  }
}

async function resolveVersion() {
  try {
    const live = await fetchLatestWaWebVersion();
    if (live.isLatest) return live.version;
  } catch (err) {
    console.warn('fetchLatestWaWebVersion gagal, fallback:', err.message);
  }
  const fallback = await fetchLatestBaileysVersion();
  return fallback.version;
}

// Nomor WA bot untuk tautkan pakai kode. Angka saja berawalan kode negara; "08..." diubah jadi "628...".
function nomorPairing() {
  return (process.env.PAIRING_NUMBER || '').replace(/\D/g, '').replace(/^0/, '62');
}

async function muatSesi() {
  const sesi = await useMultiFileAuthState('auth_session');
  // Pairing yang tidak selesai meninggalkan sesi setengah jadi yang ditolak WA: hapus supaya bisa minta kode baru
  if (!sesi.state.creds.me || sesi.state.creds.account) return sesi;
  fs.rmSync('auth_session', { recursive: true, force: true });
  return useMultiFileAuthState('auth_session');
}

async function startBot() {
  const { state, saveCreds } = await muatSesi();
  const version = await resolveVersion();

  sock = makeWASocket({
    auth: state,
    version,
    browser: Browsers.ubuntu('Chrome'), // hindari bug DARWIN/macOS yang masih open di rc14
  });

  sock.ev.on('creds.update', saveCreds);

  let kodeDiminta = false;
  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update;

    // 'qr' hanya muncul kalau belum tertaut. Ada PAIRING_NUMBER: pakai kode, kalau kosong: pakai QR.
    if (qr) {
      const nomor = nomorPairing();
      if (!nomor) {
        console.log('\nScan QR code ini dengan WhatsApp kamu (Linked Devices):\n');
        qrcode.generate(qr, { small: true });
      } else if (!kodeDiminta) {
        kodeDiminta = true; // event qr berulang, kodenya cukup diminta sekali per koneksi
        try {
          const kode = await sock.requestPairingCode(nomor);
          console.log(`\n🔑 Kode pairing untuk ${nomor}: ${kode.slice(0, 4)}-${kode.slice(4)}`);
          console.log('Di HP bot: WhatsApp > Perangkat Tertaut > Tautkan Perangkat > "Tautkan dengan nomor telepon saja".\n');
        } catch (err) {
          console.error('❌ Gagal minta kode pairing:', err.message);
        }
      }
    }

    if (connection === 'close') {
      const shouldReconnect =
        lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut;
      console.log('Koneksi terputus. Reconnect:', shouldReconnect);
      if (shouldReconnect) setTimeout(startBot, 3000);
    } else if (connection === 'open') {
      console.log('\n✅ The Banjoemas terkoneksi ke WhatsApp!\n');
      console.log('Bot siap menerima pesan.\n');
      // Yang gagal terkirim selama putus langsung dikirim, tidak menunggu timer menit berikutnya
      cekAntreanBalasan().catch((err) => console.error('❌ Error cekAntreanBalasan:', err.message));
      cekAntreanKasir().catch((err) => console.error('❌ Error cekAntreanKasir:', err.message));
    }
  });

  sock.ev.on('messages.upsert', (m) => {
    // 'append' = pesan susulan yang masuk selagi bot putus (histori lama disaring lewat umurnya)
    if (m.type !== 'notify' && m.type !== 'append') return undefined;
    if (m.type === 'notify') for (const msg of m.messages) if (msg?.key?.fromMe) catatBalasanManual(msg);
    // Satu event bisa memuat beberapa pesan: semuanya diproses
    return Promise.all(m.messages.filter((msg) => layakDiproses(msg, m.type)).map(terimaPesan));
  });

  return sock;
}

// Perintah kasir yang terlambat berbahaya ("meja 5 kosong" bisa mengenai tamu baru), jadi batasnya jauh lebih pendek
const SUSULAN_KASIR_MENIT = 5;
const chatTerlewat = new Set(); // pengirim yang pesan susulannya sudah terlalu lama untuk dibalas
let timerTerlewat = null;

const bukanChatPribadi = (jid) => !jid || /@(g\.us|broadcast|newsletter)$/.test(jid);

function layakDiproses(msg, jenis) {
  if (!msg?.message || msg.key.fromMe) return false;
  const { remoteJid, id } = msg.key;
  if (jenis === 'append') {
    if (bukanChatPribadi(remoteJid)) return false;
    const detik = msg.messageTimestamp?.toNumber?.() ?? Number(msg.messageTimestamp);
    if (!detik) return false;
    const umurMenit = (Date.now() / 1000 - detik) / 60;
    const jid = normalizeJid(msg);
    const batas = db.isOperator(jid) ? Math.min(SUSULAN_KASIR_MENIT, config.pengaturan().pesanSusulanMenit) : config.pengaturan().pesanSusulanMenit;
    if (umurMenit > batas) {
      // Lebih dari sehari = histori lama, bukan chat yang terlewat
      if (umurMenit <= 24 * 60 && (!id || db.catatPesanMasuk(`${remoteJid}:${id}`))) laporkanTerlewat(jid);
      return false;
    }
  }
  return !id || db.catatPesanMasuk(`${remoteJid}:${id}`);
}

// Dikumpulkan dulu beberapa detik supaya kasir menerima satu pesan, bukan satu per chat
function laporkanTerlewat(jid) {
  chatTerlewat.add(jid);
  clearTimeout(timerTerlewat);
  timerTerlewat = setTimeout(() => {
    const daftar = [...chatTerlewat].map((j) => `- ${db.isOperator(j) ? 'perintah kasir' : 'chat'} dari ${j.split('@')[0]}`);
    chatTerlewat.clear();
    agent.kirimKeSemuaKasir({ kirimPesan }, `⚠️ Bot sempat terputus. Pesan ini sudah terlalu lama jadi TIDAK diproses, tolong cek di HP resto:\n${daftar.join('\n')}`)
      .catch((err) => console.error('❌ Gagal lapor chat terlewat:', err.message));
  }, 5000);
}

// Pesan dari pengirim yang sama diproses berurutan, supaya chat beruntun saling melihat hasilnya dan urutan histori benar.
// Pengirim yang berbeda tetap diproses bersamaan.
const antreanPesan = new Map(); // jid -> promise pesan terakhir

function antrekan(jid, tugas) {
  const berikut = (antreanPesan.get(jid) || Promise.resolve())
    .then(tugas)
    .catch((err) => console.error('❌ Error memproses pesan:', err.message));
  antreanPesan.set(jid, berikut);
  return berikut.finally(() => { if (antreanPesan.get(jid) === berikut) antreanPesan.delete(jid); });
}

function terimaPesan(message) {
  if (!message?.message || message.key.fromMe) return undefined;

  // Hanya chat pribadi: grup, status WA (status@broadcast), daftar siaran, dan channel diabaikan
  const remoteJidMentah = message.key.remoteJid;
  if (bukanChatPribadi(remoteJidMentah)) {
    console.log(`(Pesan bukan chat pribadi diabaikan: ${remoteJidMentah})`);
    return undefined;
  }

  const sender = normalizeJid(message);
  const isi = bukaPembungkus(message);
  const teksBiasa = (isi.conversation || isi.extendedTextMessage?.text || '').trim();
  // Banjir pesan dari satu nomor customer diredam sebelum sampai ke AI (reaksi dll tidak ikut dihitung)
  if ((teksBiasa || deteksiJenisMedia(isi)) && lewatBatasPesan(sender, message)) return undefined;
  const jeda = config.pengaturan().jedaGabungMs;
  if (teksBiasa && jeda > 0 && !db.isOperator(sender)) return tampung(sender, message, teksBiasa, jeda);

  lepasTampungan(sender); // foto dll tidak boleh mendahului teks yang masih ditampung
  // Perintah rutin kasir punya jalur sendiri, tidak menunggu perintah lain yang sedang diproses AI
  const cepat = teksBiasa && db.isOperator(sender)
    && perintah.perintahMandiri(teksBiasa, db.getPesananDariPesanTiket(bacaKutipan(isi).id));
  return antrekan(cepat ? `cepat:${sender}` : sender, () => prosesPesan(sender, message));
}

// Pesan yang di-reply: id dan teksnya
function bacaKutipan(isi) {
  const info = isi.extendedTextMessage?.contextInfo;
  const q = info?.quotedMessage;
  return { id: info?.stanzaId || null, teks: q?.conversation || q?.extendedTextMessage?.text || '' };
}

// Chat customer yang dikirim beruntun ("mau mendoan 2", "sama es teh") digabung jadi satu sebelum dibalas.
// Ditunggu sampai jeda tanpa pesan baru, paling lama 3x jeda sejak pesan pertama.
const tampungan = new Map(); // jid -> { teks, pesan, mulai, timer, janji, selesai }

function tampung(jid, message, teks, jeda) {
  let t = tampungan.get(jid);
  if (!t) {
    t = { teks: [], pesan: [], mulai: Date.now() };
    t.janji = new Promise((resolve) => { t.selesai = resolve; });
    tampungan.set(jid, t);
  }
  t.teks.push(teks);
  t.pesan.push(message);
  clearTimeout(t.timer);
  t.timer = setTimeout(() => lepasTampungan(jid), Math.max(0, Math.min(jeda, t.mulai + jeda * 3 - Date.now())));
  return t.janji;
}

function lepasTampungan(jid) {
  const t = tampungan.get(jid);
  if (!t) return;
  tampungan.delete(jid);
  clearTimeout(t.timer);
  const gabungan = { teks: t.teks.join('\n'), kunci: t.pesan.map((p) => p.key) };
  antrekan(jid, () => prosesPesan(jid, t.pesan[t.pesan.length - 1], gabungan)).then(t.selesai);
}

// Buka pembungkus (mode pesan sementara, view once, dokumen bercaption)
function bukaPembungkus(message) {
  let isi = message.message;
  for (let i = 0; i < 3; i++) {
    const dalam = isi.ephemeralMessage?.message || isi.viewOnceMessage?.message
      || isi.viewOnceMessageV2?.message || isi.documentWithCaptionMessage?.message;
    if (!dalam) break;
    isi = dalam;
  }
  return isi;
}

// Centang biru + "sedang mengetik..." selama pesan diproses. Gagal pun tidak mengganggu balasan.
function tandaiSedangMengetik(jid, kunci) {
  const coba = (f) => Promise.resolve().then(f).catch(() => {});
  if (config.pengaturan().tandaiDibaca) coba(() => sock.readMessages(kunci));
  coba(() => sock.sendPresenceUpdate('composing', jid));
  const ulang = setInterval(() => coba(() => sock.sendPresenceUpdate('composing', jid)), 8000);
  return () => {
    clearInterval(ulang);
    coba(() => sock.sendPresenceUpdate('paused', jid));
  };
}

async function prosesPesan(sender, message, gabungan = {}) {
  const isi = bukaPembungkus(message);
  const text = (
    gabungan.teks ||
    isi.conversation ||
    isi.extendedTextMessage?.text ||
    isi.imageMessage?.caption ||
    isi.videoMessage?.caption ||
    isi.documentMessage?.caption ||
    ''
  ).trim();
  const media = deteksiJenisMedia(isi);
  if (!text && !media) return; // reaksi, protokol, dll: diabaikan diam-diam

  const operator = db.isOperator(sender);
  // Kasir yang me-reply tiket pesanan jelas sedang bicara dengan Kang Bawor, bukan back office
  const balasTiket = operator && db.getPesananDariPesanTiket(bacaKutipan(isi).id).length > 0;

  // Opsional: teruskan pesan Manager/Owner ke back office (cbos-banjoemas) lewat bridge lokal (1 nomor WA).
  // Kalau daftar nomor back office sudah diketahui, chat customer tidak ikut dikirim ke sana.
  const nomorLain = nomorLainPesan(message);
  const dariBackOffice = dariNomorBackOffice(sender, message);
  if (bridgeBackOfficeAktif() && !balasTiket && (nomorBackOffice === null || dariBackOffice)) {
    const hasil = await bridge.teruskanKeBackOffice({
      url: process.env.BRIDGE_BACKOFFICE_URL,
      secret: process.env.BRIDGE_SECRET,
      pesan: {
        id: message.key?.id,
        jid: sender,
        nomorLain,
        teks: text,
        media: isi.imageMessage ? 'gambar' : isi.stickerMessage ? 'stiker' : media,
        hanyaJikaPerintahBackOffice: operator,
        // Nomor yang merangkap kasir: perintah kasir Kang Bawor tidak boleh diambil back office
        perintahBotPemesanan: operator && perintah.cocokPerintahKasir(text),
      },
      unduhFoto: isi.imageMessage
        ? () => downloadMediaMessage(message, 'buffer', {}, { logger: LOGGER_DIAM, reuploadRequest: sock.updateMediaMessage })
        : null,
    });
    if (hasil.ditangani) return;
    // Manager/owner (bukan kasir Kang Bawor) jangan dilayani sebagai customer hanya karena back office mati
    if (hasil.gagal && dariBackOffice && !operator) {
      await kabariBackOfficeMati(sender);
      return;
    }
  }

  if (operator) {
    // Alur foto QR (dormant, QRIS belum dipakai) hanya berlaku kalau memang ada permintaan QR yang menunggu
    const alurQr = db.getPermintaanQrMenunggu().length > 0 || !!db.getPendingState(sender, 'qr_foto');
    if (isi.imageMessage && alurQr) {
      console.log(`\n📎 foto dari kasir ${sender}${text ? ` (caption: "${text}")` : ''}`);
      await handleOperatorMedia(sender, message, isi);
      return;
    }
    if (!text) {
      if (media !== 'stiker') await kirimPesan(sender, `Aku belum bisa baca ${media}, tulis aja perintahnya ya. Balas "bantuan" untuk daftar perintah singkat.`);
      return;
    }
  }

  // Chat yang sedang ditangani kasir dibiarkan belum dibaca
  const berhenti = operator || db.sedangEskalasi(sender) || media === 'stiker'
    ? null
    : tandaiSedangMengetik(message.key.remoteJid, gabungan.kunci || [message.key]);
  try {
    if (!operator && (isi.imageMessage || isi.documentMessage)) {
      const bukti = await teruskanBuktiTransfer(sender, message, isi);
      if (bukti?.ditangani) {
        const catatanUser = text ? `[customer mengirim ${media}: ${text}]` : `[customer mengirim ${media}]`;
        await balasCustomer(sender, bukti.balasan);
        db.simpanChatHistory(sender, 'user', catatanUser);
        db.simpanChatHistory(sender, 'assistant', bukti.balasan);
        return;
      }
    }

    if (!text) {
      console.log(`\n📎 ${media} masuk dari ${sender}`);
      await handlePesanNonTeks(sender, media);
      return;
    }

    console.log(`\n📩 Pesan masuk dari ${sender}: "${text}"`);
    await handleIncomingMessage(sender, text, bacaKutipan(isi));
  } finally {
    berhenti?.();
  }
}

// Foto/dokumen dari customer yang punya pesanan menunggu bayar QRIS, open bill, atau DP booking diteruskan utuh ke kasir.
async function teruskanBuktiTransfer(jid, message, isi) {
  if (db.getStatusCs(jid) === 'ESKALASI') return null;

  const customer = db.getCustomer(jid);
  const nama = agent.sebutCustomer(customer, jid);
  const draft = db.getDraftAtauMenungguBayarByCustomer(jid);
  const menungguBayar = draft?.status === 'MENUNGGU_BAYAR' ? draft : null;
  const openBill = !menungguBayar ? db.getPesananOpenBillByCustomer(jid) : [];
  const bookingDp = !menungguBayar && openBill.length === 0
    ? db.getBookingAktifByCustomer(jid).find((x) => x.status === 'MENUNGGU_DEPOSIT')
    : null;

  if (!menungguBayar && openBill.length === 0 && !bookingDp) return null;

  let caption;
  let balasan;
  let pesananIds = [];
  if (menungguBayar) {
    const total = nota.hitungDariItem(db.getItemsByPesananId(menungguBayar.id)).grandTotal;
    const meja = menungguBayar.nomor_meja || customer.nomor_meja || '-';
    caption = [
      `📎 Bukti bayar Pesanan ${nomorPesanan(menungguBayar)} | Meja ${meja} | ${nama} | tagihan ${rp(total)}`,
      'Cek uangnya di GoPay Merchant, jangan hanya dari foto.',
      `Kalau sudah masuk, balas: "lunas pesanan ${menungguBayar.no_harian}" (atau reply pesan ini "lunas").`,
    ].join('\n');
    balasan = `Bukti bayar pesanan ${nomorPesanan(menungguBayar)} diteruskan ke kasir. Tunggu konfirmasinya ya 🙏`;
    pesananIds = [menungguBayar.id];
  } else if (openBill.length > 0) {
    const { total } = nota.teksNotaGabungan(openBill);
    const meja = customer.nomor_meja || openBill[0].nomor_meja || '-';
    const daftarNo = openBill.map((p) => nomorPesanan(p)).join(', ');
    const perintahLunas = db.getCustomerDiMeja(meja).length > 1 || meja === '-'
      ? openBill.map((p) => `"lunas pesanan ${p.no_harian}"`).join(', ')
      : `"lunas meja ${meja}"`;
    caption = [
      `📎 Bukti bayar BILL Meja ${meja} (${daftarNo}) | ${nama} | total ${rp(total.grandTotal)}`,
      'Cek uangnya di GoPay Merchant, jangan hanya dari foto.',
      `Kalau sudah masuk, balas: ${perintahLunas} (atau reply pesan ini "lunas").`,
    ].join('\n');
    balasan = 'Bukti bayar bill-nya diteruskan ke kasir. Tunggu konfirmasinya ya 🙏';
    pesananIds = openBill.map((p) => p.id);
  } else {
    caption = `Kemungkinan bukti transfer DP booking #${bookingDp.id} dari ${nama}. Cek mutasi, kalau masuk balas "deposit booking ${bookingDp.id} masuk".`;
    balasan = 'Makasih, bukti transfernya aku teruskan ke tim buat dicek ya 🙏';
  }

  try {
    const buffer = await downloadMediaMessage(message, 'buffer', {}, { logger: LOGGER_DIAM, reuploadRequest: sock.updateMediaMessage });
    if (pesananIds.length > 0) db.catatBuktiBayar(pesananIds);
    const kiriman = isi.imageMessage
      ? { image: buffer, caption }
      : { document: buffer, mimetype: isi.documentMessage.mimetype || 'application/pdf', fileName: isi.documentMessage.fileName || 'bukti-transfer', caption };
    let terkirim = 0;
    for (const op of db.getOperatorsUntuk('kasir')) {
      const res = await sock.sendMessage(op.jid, kiriman).catch((err) => {
        console.error(`❌ Gagal teruskan bukti ke ${op.jid}:`, err.message);
        return null;
      });
      if (!res) {
        // Fotonya tidak bisa diantrekan, tapi keterangannya dikirim ulang begitu WA tersambung lagi
        db.tambahAntreanKasir(op.jid, `${caption}\n\n(Foto buktinya gagal diteruskan ke sini. Minta customer kirim ulang kalau perlu.)`);
        continue;
      }
      terkirim++;
      if (res.key?.id && pesananIds.length > 0) db.catatPesanTiket(res.key.id, pesananIds);
      db.simpanChatHistory(op.jid, 'assistant', caption);
    }
    // Jangan bilang "diteruskan" kalau tidak ada satu kasir pun yang menerimanya
    if (terkirim === 0) balasan = 'Bukti bayarnya sudah aku catat ya. Kasir akan mengecek pembayarannya, tunggu konfirmasinya 🙏';
    return { ditangani: true, balasan };
  } catch (err) {
    console.error('❌ Gagal meneruskan bukti transfer:', err.message);
    return { ditangani: true, balasan: 'Fotonya gagal terunduh, boleh kirim ulang ya 🙏' };
  }
}

// ---------- PERCAKAPAN MANUAL (customer sedang ditangani kasir) ----------
const balasanManual = new Map(); // jid -> waktu kasir terakhir membalas dari HP resto

// Pesan yang diketik dari HP resto ke customer yang sedang dieskalasi: batas waktunya dihitung ulang
function catatBalasanManual(message) {
  if (!message.message) return;
  const { remoteJid, remoteJidAlt } = message.key;
  const jid = remoteJid?.endsWith('@lid') && remoteJidAlt ? remoteJidAlt : remoteJid;
  if (!jid || !db.sedangEskalasi(jid)) return;
  db.sentuhEskalasi(jid);
  balasanManual.set(jid, Date.now());
}

// Chat customer yang botnya nonaktif diteruskan ke kasir, kecuali kasir sedang membalasnya langsung dari HP resto
async function teruskanChatEskalasi(jid, isiChat) {
  db.sentuhEskalasi(jid);
  if (Date.now() - (balasanManual.get(jid) || 0) < 10 * 60 * 1000) return;
  const c = db.getCustomer(jid);
  await agent.kirimKeSemuaKasir(
    { kirimPesan },
    `💬 ${agent.sebutCustomer(c, jid)}${c.nomor_meja ? ` (meja ${c.nomor_meja})` : ''}, bot nonaktif:\n"${isiChat}"\nBalas dari HP resto, atau balas "selesai ${jid.split('@')[0]}" kalau sudah beres.`
  );
  // Kepala cabang ikut membaca, dan membalasnya lewat asistennya
  await agent.kirimKeSemuaKasir(
    { kirimPesan },
    `💬 ${agent.sebutCustomer(c, jid)}${c.nomor_meja ? ` (meja ${c.nomor_meja})` : ''} membalas (WA ${jid.split('@')[0]}):\n"${isiChat}"\nMau dibalas apa? Kasih arahan ke aku, atau bilang "tutup" kalau sudah beres.`,
    { peran: 'manager' }
  );
}

function normalizeJid(message) {
  const remoteJid = message.key.remoteJid;
  const altJid = message.key.senderPn || message.key.remoteJidAlt || null;
  if (remoteJid && remoteJid.endsWith('@lid') && altJid) {
    return altJid;
  }
  return remoteJid;
}

function tunggu(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function kirimPesan(jid, text, jedaMsSebelum = 0) {
  if (jedaMsSebelum > 0) await tunggu(jedaMsSebelum);
  return sock.sendMessage(jid, { text });
}

const DATA_MENU_DIR = path.join(__dirname, 'data_menu');

// Kirim satu file gambar by path absolut, aman kalau file tidak ada.
async function kirimGambarJikaAda(jid, filePathAbsolut, caption) {
  if (!filePathAbsolut || !fs.existsSync(filePathAbsolut)) {
    return false;
  }
  try {
    await sock.sendMessage(jid, { image: fs.readFileSync(filePathAbsolut), caption: caption || undefined });
    return true;
  } catch (err) {
    console.error('❌ Gagal kirim gambar:', err.message);
    return false;
  }
}

// Stiker Kang Bawor sebagai hiasan: tidak pernah melempar error dan tidak diantrekan kalau WA putus.
async function kirimStiker(jid, nama) {
  if (!sock) return false;
  return stiker.kirimStiker((j, konten) => sock.sendMessage(j, konten), jid, nama);
}

// Stiker yang dititipkan agent (agent.stikerSetelahBalasan) dikirim SETELAH balasan teks ke customer
async function kirimStikerTertunda(jid) {
  const daftar = db.getPendingState(jid, 'stiker_balasan');
  if (!daftar) return;
  db.clearPendingState(jid, 'stiker_balasan');
  for (const nama of daftar) await kirimStiker(jid, nama);
}

// Kirim kartu 1 menu spesifik (dipakai saat tanya_detail_menu).
// Fallback: kartu menu -> foto polos menu -> foto kategori -> (tidak ada apa-apa, teks saja).
async function kirimKartuMenu(jid, menu) {
  if (menu.kartu_path) {
    const ok = await kirimGambarJikaAda(jid, path.join(DATA_MENU_DIR, menu.kartu_path));
    if (ok) return 'kartu';
  }
  if (menu.foto_path) {
    const ok = await kirimGambarJikaAda(jid, path.join(DATA_MENU_DIR, menu.foto_path));
    if (ok) return 'foto';
  }
  return 'tidak_ada';
}

// ---------- MENU PER HALAMAN PDF ----------
// Kartu per-MENU (data_menu/kartu) tetap dipakai untuk menu spesifik. Kumpulan menu (kategori / kelompok / semua)
// dikirim sebagai halaman buku menu (data_menu/halaman_menu/pNN.jpg, dibuat oleh ekspor_menu.py),
// dipetakan lewat data_menu/halaman_menu.json. Halaman yang sudah dikirim tidak dikirim ulang dalam satu kunjungan.
const FILE_HALAMAN = () => config.jalurData('halaman_menu.json');
const DIR_HALAMAN = path.join(DATA_MENU_DIR, 'halaman_menu');

function petaHalaman() {
  try { return JSON.parse(fs.readFileSync(FILE_HALAMAN(), 'utf8')); } catch { return null; }
}

const fileHalaman = (n) => path.join(DIR_HALAMAN, `p${String(n).padStart(2, '0')}.jpg`);

// Kirim daftar halaman (nomor). `batch` (Set) hanya dipakai untuk satu permintaan yang memuat beberapa kategori
// (misal gorengan + rebusan sama-sama di halaman 3): halaman yang sudah ada di batch itu tidak dikirim dobel.
// Permintaan baru dari customer SELALU dikirim lagi, tidak peduli kapan terakhir dikirim, supaya dia tidak perlu scroll ke atas.
// Caption hanya kalau diisi di halaman_menu.json (kosong = tanpa caption).
async function kirimHalamanMenu(jid, daftarHalaman, batch = null) {
  const peta = petaHalaman();
  let terkirim = 0; let dilewati = 0; let adaFile = false;
  for (const n of daftarHalaman) {
    if (!fs.existsSync(fileHalaman(n))) continue;
    adaFile = true;
    if (batch && batch.has(n)) { dilewati++; continue; }
    const caption = peta?.caption_halaman?.[String(n)] || undefined;
    const ok = await kirimGambarJikaAda(jid, fileHalaman(n), caption);
    if (ok) { terkirim++; if (batch) batch.add(n); await tunggu(400); }
  }
  return { terkirim, dilewati, adaFile };
}

// Kirim halaman untuk 1 kategori. Return 'kartu' (terkirim atau sudah pernah), atau 'tidak_ada' kalau tidak ada gambar yang cocok.
async function kirimKartuKategori(jid, kategori, batch = null) {
  const peta = petaHalaman();
  const halaman = peta?.kategori?.[kategori.id];
  if (halaman && halaman.length > 0) {
    const hasil = await kirimHalamanMenu(jid, halaman, batch);
    if (hasil.adaFile) return 'kartu';
  }
  // Cadangan: kartu kategori lama / foto sampul (kalau halaman PDF belum diekspor)
  if (kategori.kartu_path) {
    const ok = await kirimGambarJikaAda(jid, path.join(DATA_MENU_DIR, kategori.kartu_path));
    if (ok) return 'kartu';
  }
  if (kategori.foto_path) {
    const caption = kategori.foto_ilustrasi ? '(foto ilustrasi)' : undefined;
    const ok = await kirimGambarJikaAda(jid, path.join(DATA_MENU_DIR, kategori.foto_path), caption);
    if (ok) return 'foto';
  }
  return 'tidak_ada';
}

// Minta menu = buku menu LENGKAP sebagai gambar (semua halaman berurutan).
async function kirimSemuaKartuKategori(jid) {
  const peta = petaHalaman();
  if (peta?.buku_menu?.length) {
    const hasil = await kirimHalamanMenu(jid, peta.buku_menu);
    if (hasil.terkirim > 0) { await kirimStiker(jid, 'menu'); await kirimStiker(jid, 'sambutan'); } // setelah semua halaman terkirim
    if (hasil.adaFile) return true;
  }
  console.log('⚠️  Halaman buku menu belum ada, jalankan: python ekspor_menu.py');
  return false;
}

function buatKonteksUntukAgent(jid) {
  return {
    jid,
    kirimPesan,
    kirimGambar: kirimGambarJikaAda,
    kirimStiker,
    kirimQrKeCustomer,
    kirimKartuMenu,
    kirimKartuKategori,
    kirimSemuaKartuKategori,
  };
}

function deteksiJenisMedia(isi) {
  if (isi.imageMessage) return 'gambar';
  if (isi.audioMessage) return 'voice note';
  if (isi.videoMessage) return 'video';
  if (isi.documentMessage) return 'dokumen';
  if (isi.stickerMessage) return 'stiker';
  if (isi.locationMessage || isi.liveLocationMessage) return 'lokasi';
  if (isi.contactMessage || isi.contactsArrayMessage) return 'kontak';
  return null;
}

async function handlePesanNonTeks(jid, jenisMedia) {
  if (db.isOperator(jid)) return;

  if (!db.isCustomerRegistered(jid)) {
    await prosesSambutanCustomerBaru(jid, { kirimSapaan: true });
    return;
  }
  if (jenisMedia === 'stiker') return;

  const catatanUser = `[customer mengirim ${jenisMedia}]`;

  if (db.getStatusCs(jid) === 'ESKALASI') {
    db.simpanChatHistory(jid, 'user', catatanUser);
    await teruskanChatEskalasi(jid, catatanUser);
    return;
  }

  const customer = db.getCustomer(jid);
  let balasan;

  const menungguDp = db.getBookingAktifByCustomer(jid).find((b) => b.status === 'MENUNGGU_DEPOSIT');
  if (menungguDp) {
    // Kemungkinan bukti transfer DP Cablaka: teruskan info ke semua kasir (kasir yang memastikan di mutasi rekening)
    await agent.kirimKeSemuaKasir(
      { kirimPesan },
      `ℹ️ ${customer.nama || jid.split('@')[0]} (WA ${jid.split('@')[0]}) mengirim ${jenisMedia}, kemungkinan bukti transfer DP booking #${menungguDp.id}. Mohon cek mutasi rekening nggih, kalau sudah masuk balas: "deposit booking ${menungguDp.id} sudah masuk"`
    );
    balasan = 'Makasih, bukti transfernya aku teruskan ke tim buat dicek ya 🙏';
  } else if (jenisMedia === 'lokasi') {
    balasan = `Kalau lagi cari jalan ke sini, alamatnya: ${config.info().alamat} 🙏`;
  } else {
    balasan = 'Maaf ya Mas/Mbak, aku baru bisa baca pesan teks. Boleh ditulis aja pesannya?';
  }

  await balasCustomer(jid, balasan);
  db.simpanChatHistory(jid, 'user', catatanUser);
  db.simpanChatHistory(jid, 'assistant', balasan);
}

async function handleIncomingMessage(jid, text, kutipan) {
  if (db.isOperator(jid)) {
    await handleOperatorMessage(jid, text, kutipan);
  } else {
    await handleCustomerMessage(jid, text);
  }
}

// "stop promo" / "mau promo" dijawab kode, berlaku juga saat chat sedang ditangani kasir
async function tangkapPromo(jid, text) {
  const t = text.trim();
  const berhenti = /^(stop|berhenti|unsubscribe) (kirim )?promo[.! ]*$/i.test(t);
  if (!berhenti && !/^(mau|aktifkan|langganan) promo( lagi)?[.! ]*$/i.test(t)) return false;
  db.setTolakPromo(jid, berhenti);
  const balasan = berhenti
    ? 'Oke, info promo tidak akan dikirim lagi. Kalau berubah pikiran, balas "mau promo" ya 🙏'
    : 'Siap, info promo akan dikirim lagi 😊';
  await balasCustomer(jid, balasan);
  db.simpanChatHistory(jid, 'user', text);
  db.simpanChatHistory(jid, 'assistant', balasan);
  return true;
}

// Teks dari QR di meja: "Halo, aku di meja 5"
const POLA_MEJA = /^(?:(?:halo|hai|hallo|hi)[,!. ]*)?(?:(?:aku|saya|kami)\s+)?(?:(?:lagi\s+)?di\s+)?meja\s*(?:nomor\s*|no\.?\s*)?([a-z]{0,4}\d{1,3}[a-z]?)[.! ]*$/i;

async function handleCustomerMessage(jid, text) {
  if (await tangkapPromo(jid, text)) return;
  const sudahTerdaftar = db.isCustomerRegistered(jid);

  if (!sudahTerdaftar) {
    await prosesSambutanCustomerBaru(jid);
    // Lanjut proses pesan pertama ini juga lewat agent (misal langsung "mau pesan mendoan 2")
  }

  await routeCustomerTerdaftar(jid, text);
}

// Customer baru: cukup didaftarkan. Sapaan "Sugeng rawuh" + pertanyaan "makan berat atau nyemil dulu"
// dibuat oleh agent di balasan pertamanya (lihat buatKonteksDinamisCustomer), dan menu TIDAK dikirim
// semua sekaligus, tapi per fase (alur 3 fase).
// kirimSapaan=true dipakai kalau pesan pertama bukan teks (agent tidak jalan), jadi sapaan dikirim di sini.
async function prosesSambutanCustomerBaru(jid, { kirimSapaan = false } = {}) {
  db.registerCustomer(jid);
  db.setLayanan(jid, { rencana: 'SEKARANG' }); // chat pertama = sudah duduk di meja (default), tidak perlu ditanya

  if (kirimSapaan) {
    const sapaan = `Sugeng rawuh di The Banjoemas Resto & Cafe, Mas/Mbak. Aku ${config.namaAi()} 🙏 Mau mulai dari mana?\n1. Makan berat\n2. Nyemil`;
    await balasCustomer(jid, sapaan);
    db.simpanChatHistory(jid, 'assistant', sapaan);
    await kirimStiker(jid, 'sambutan');
  }

  console.log(`✅ Customer baru terdaftar: ${jid}`);
}

// Klaim bayar tanpa foto ("sudah bayar", "udah tf"): persis roscik-bot, dicatat dan diteruskan ke kasir tanpa memanggil AI.
const POLA_KLAIM_BAYAR = /^(?:sudah|udah|udh|sdh|dah)\s*(?:bayar|transfer|tf|dibayar|lunas|qris)(?:\s+(?:ya|yaa|kak|kang|bawor|mas|mbak|min|barusan|tadi|nih|kok))*[.!🙏✅\s]*$/iu;

async function tangkapKlaimBayar(jid, text, konteks) {
  if (!POLA_KLAIM_BAYAR.test(String(text || '').trim())) return null;
  const customer = db.getCustomer(jid);
  const nama = agent.sebutCustomer(customer, jid);
  const draft = db.getDraftAtauMenungguBayarByCustomer(jid);
  if (draft?.status === 'MENUNGGU_BAYAR') {
    if (!draft.bukti_at) {
      db.catatBuktiBayar(draft.id);
      const total = nota.hitungDariItem(db.getItemsByPesananId(draft.id)).grandTotal;
      const meja = draft.nomor_meja || customer.nomor_meja || '-';
      await agent.kirimTiketKeKasir(konteks, [
        `💬 ${nama} bilang sudah bayar Pesanan ${nomorPesanan(draft)} (meja ${meja}, ${rp(total)}), TANPA foto.`,
        `Cek GoPay Merchant, kalau masuk balas: "lunas pesanan ${draft.no_harian}" (atau reply "lunas").`,
      ].join('\n'), [draft.id]);
    }
    return 'Kasir akan mengecek pembayarannya ya. Kalau ada, kirim juga foto buktinya ke sini 🙏';
  }
  const open = db.getPesananOpenBillByCustomer(jid);
  if (open.length > 0) {
    if (!open.some((p) => p.bukti_at)) {
      db.catatBuktiBayar(open.map((p) => p.id));
      const { total } = nota.teksNotaGabungan(open);
      const meja = customer.nomor_meja || open[0].nomor_meja || '-';
      const daftarNo = open.map((p) => nomorPesanan(p)).join(', ');
      const perintahLunas = db.getCustomerDiMeja(meja).length > 1 || meja === '-'
        ? open.map((p) => `"lunas pesanan ${p.no_harian}"`).join(', ')
        : `"lunas meja ${meja}"`;
      await agent.kirimTiketKeKasir(konteks, [
        `💬 ${nama} bilang sudah bayar BILL Meja ${meja} (${daftarNo}, ${rp(total.grandTotal)}), TANPA foto.`,
        `Cek GoPay Merchant / waiter, kalau masuk balas: ${perintahLunas} (atau reply "lunas").`,
      ].join('\n'), open.map((p) => p.id));
    }
    return 'Kasir akan mengecek pembayarannya ya. Kalau bayar via QRIS, boleh kirim juga foto buktinya ke sini 🙏';
  }
  return null;
}

async function routeCustomerTerdaftar(jid, text) {
  if (db.getStatusCs(jid) === 'ESKALASI') {
    db.simpanChatHistory(jid, 'user', text);
    console.log(`(Customer ${jid} sedang status ESKALASI, bot tidak membalas.)`);
    await teruskanChatEskalasi(jid, text);
    return;
  }

  const historiChat = db.getChatHistory(jid);
  const konteks = buatKonteksUntukAgent(jid);

  // Sebelum jam buka: diberi tahu DI AWAL (sekali sehari, teks dari kode), pesanan tetap dilayani
  let infoBuka = null;
  if (config.belumBuka() && !db.sudahInfoBelumBuka(jid)) {
    infoBuka = config.teksInfoBelumBuka();
    await balasCustomer(jid, infoBuka);
    db.tandaiInfoBelumBuka(jid);
  }

  // Default: customer sudah di resto. Kunjungan baru (state direset) tidak perlu ditanya lagi "di mana".
  // Kalau dia bilang akan datang jam sekian, AI mengubahnya lewat atur_layanan.
  db.getAlur(jid); // reset state kemarin dulu
  // Kecuali pesanan yang dicatat sebelum buka: kedatangannya memang sedang ditanyakan
  if (!db.getCustomer(jid).rencana_datang && !db.getDraftAtauMenungguBayarByCustomer(jid)?.buka_ditanya) {
    db.setLayanan(jid, { rencana: 'SEKARANG' });
  }

  // Nomor meja yang ditulis polos (dari QR di meja) dicatat kode; balasannya tetap disusun AI
  const meja = text.split('\n').map((baris) => baris.trim().match(POLA_MEJA)).find(Boolean);
  if (meja) await agent.EKSEKUTOR_CUSTOMER.konfirmasi_kedatangan({ nomor_meja: meja[1] }, konteks);

  // Rating pelayanan dan kuis dijawab KODE (recommended/tidak / nomor pilihan kuis), tanpa AI
  const cepat = await agent.tangkapRatingDanKuis(jid, text, konteks) || await tangkapKlaimBayar(jid, text, konteks);
  if (cepat) {
    await balasCustomer(jid, cepat);
    db.simpanChatHistory(jid, 'user', text);
    db.simpanChatHistory(jid, 'assistant', cepat);
    await kirimStikerTertunda(jid);
    return;
  }

  // Jawaban "dipanggil apa" (Mas/Mbak) disimpan oleh kode, tidak menunggu AI memanggil tool
  agent.tangkapJawabanSapaan(jid, text, historiChat);
  await agent.tangkapJawabanKedatangan(jid, text, historiChat);

  const hasil = await agent.jalankanAgent({
    systemPrompt: agent.SYSTEM_PROMPT_CUSTOMER + agent.buatBlokInfoResto() + agent.buatKonteksDinamisCustomer(jid),
    tools: agent.TOOLS_CUSTOMER,
    historiChat,
    pesanBaru: text,
    eksekutorTools: agent.EKSEKUTOR_CUSTOMER,
    konteks,
  });

  db.simpanChatHistory(jid, 'user', text);
  if (infoBuka) db.simpanChatHistory(jid, 'assistant', infoBuka);

  if (hasil.error) {
    console.error('❌ Agent error (customer):', hasil.error);
    // Kalau pesanan/permintaan sudah terlanjur diproses, jangan menyuruh mengulang (bisa dobel)
    const pengganti = agent.balasanSetelahGangguan(jid, hasil.toolBerhasil) || hasil.jawabanFinal || 'Maaf ya, lagi ada kendala. Boleh diulang?';
    await balasCustomer(jid, pengganti);
    db.simpanChatHistory(jid, 'assistant', pengganti);
    await kirimStikerTertunda(jid);
    return;
  }

  if (hasil.jawabanFinal) {
    const balasan = agent.rapikanBalasanCustomer(jid, hasil.jawabanFinal, {
      pertama: historiChat.length === 0,
      rincianDitampilkan: (hasil.toolBerhasil || []).includes('tampilkan_rincian_order'),
      toolBerhasil: hasil.toolBerhasil || [],
      sudahDilayani: (hasil.toolBerhasil || []).some((t) => ['lihat_menu', 'buat_order', 'rekomendasi_menu', 'cari_menu_atribut', 'tanya_detail_menu'].includes(t)),
    });
    await balasCustomer(jid, balasan);
    db.simpanChatHistory(jid, 'assistant', balasan);
    // Sapaan pertama ke customer baru; kalau dia langsung memesan, stiker "ajak order" tidak relevan lagi
    if (historiChat.length === 0 && !(hasil.toolBerhasil || []).includes('buat_order')) await kirimStiker(jid, 'sambutan');
  } else if (!(hasil.toolBerhasil || []).length) {
    // AI tidak menjawab dan tidak ada tindakan: jangan diam. Tanya balik dengan pilihan bernomor.
    const tanya = 'Maaf, aku kurang nangkep maksudnya. Mau yang mana nih?\n1. Lihat menu\n2. Pesan makanan/minuman\n3. Info resto (jam buka, live music, booking)\n4. Panggil waiter';
    await balasCustomer(jid, tanya);
    db.simpanChatHistory(jid, 'assistant', tanya);
  }

  await kirimStikerTertunda(jid);

  // Pesan tambahan dari sistem (misal tawaran kuis) dikirim SETELAH balasan AI sebagai pesan terpisah
  const tambahan = db.getPendingState(jid, 'tambahan_balasan');
  if (tambahan) {
    db.clearPendingState(jid, 'tambahan_balasan');
    await tunggu(600);
    await balasCustomer(jid, tambahan);
    db.simpanChatHistory(jid, 'assistant', tambahan);
  }
}

// Kepala cabang: ngobrol bebas dengan asisten khusus komplain, tanpa perintah kasir
async function handleManagerMessage(jid, text) {
  const hasil = await agent.jalankanAgent({
    systemPrompt: agent.SYSTEM_PROMPT_MANAGER,
    tools: agent.TOOLS_MANAGER,
    historiChat: db.getChatHistory(jid),
    pesanBaru: text,
    eksekutorTools: agent.EKSEKUTOR_MANAGER,
    konteks: buatKonteksUntukAgent(jid),
  });
  db.simpanChatHistory(jid, 'user', text);
  if (hasil.error) {
    console.error('❌ Agent error (manager):', hasil.error);
    const sudah = hasil.toolBerhasil || [];
    await kirimPesan(jid, sudah.length > 0
      ? `Tindakannya sudah jalan (${sudah.join(', ')}), tapi balasanku gagal dibuat. Jangan diulang dulu, cek hasilnya ya.`
      : hasil.jawabanFinal || 'Maaf, ada kendala. Coba lagi ya.');
    return;
  }
  if (hasil.jawabanFinal) {
    await kirimPesan(jid, hasil.jawabanFinal);
    db.simpanChatHistory(jid, 'assistant', hasil.jawabanFinal);
  }
}

async function handleOperatorMessage(jid, teksAsli, kutipan = {}) {
  if (db.isManager(jid)) return handleManagerMessage(jid, teksAsli);
  let text = teksAsli;
  // Kasir menjawab "foto QR ini untuk yang mana?" -> kode yang meneruskan, tanpa AI
  if (await tangkapJawabanFotoQr(jid, text)) {
    db.simpanChatHistory(jid, 'user', text);
    return;
  }

  const konteks = buatKonteksUntukAgent(jid);
  let cepat = null;
  if (kutipan.id) {
    const daftar = db.getPesananDariPesanTiket(kutipan.id);
    cepat = await perintah.tangkapBalasanTiket(text, daftar, konteks);
    // Dilengkapi SEBELUM dicocokkan ke perintah: "habis mendoan" tidak boleh keburu jadi perintah stok
    if (!cepat) text = perintah.lengkapiBalasan(text, daftar, kutipan.teks);
  }
  if (!cepat) cepat = await perintah.tangkapPerintahKasir(text, konteks);
  if (cepat) {
    db.simpanChatHistory(jid, 'user', text);
    await kirimPesan(jid, cepat);
    db.simpanChatHistory(jid, 'assistant', cepat);
    return;
  }

  // Nomor dapur tidak diberi akses AI operator penuh (lunas, booking, broadcast, dll.)
  if (db.isDapur(jid)) {
    const balasanDapur = `Maaf, perintah dapur cukup pakai format singkat ya:\n\n${perintah.BANTUAN_DAPUR}`;
    db.simpanChatHistory(jid, 'user', text);
    await kirimPesan(jid, balasanDapur);
    db.simpanChatHistory(jid, 'assistant', balasanDapur);
    return;
  }

  const historiChat = db.getChatHistory(jid);
  const hasil = await agent.jalankanAgent({
    systemPrompt: agent.SYSTEM_PROMPT_OPERATOR,
    tools: agent.TOOLS_OPERATOR,
    historiChat,
    pesanBaru: text,
    eksekutorTools: agent.EKSEKUTOR_OPERATOR,
    konteks,
  });

  db.simpanChatHistory(jid, 'user', text);

  if (hasil.error) {
    console.error('❌ Agent error (operator):', hasil.error);
    const sudah = hasil.toolBerhasil || [];
    await kirimPesan(jid, sudah.length > 0
      ? `Perintahnya sudah dijalankan (${sudah.join(', ')}), tapi balasanku gagal dibuat. Jangan diulang dulu, cek hasilnya ya.`
      : hasil.jawabanFinal || 'Maaf, ada kendala. Coba lagi ya.');
    return;
  }

  if (hasil.jawabanFinal) {
    await kirimPesan(jid, hasil.jawabanFinal);
    db.simpanChatHistory(jid, 'assistant', hasil.jawabanFinal);
  }
}

// ========== QR DINAMIS: kasir membuat QR per pesanan di POS, memfoto, lalu mengirim fotonya ke bot ==========
const DIR_QR_MASUK = path.join(__dirname, 'images', 'qr_masuk');

// Caption yang menyertai foto QR ke customer. Dibuat KODE (bukan AI) supaya angkanya selalu sama dengan nota.
function captionQr(p) {
  if (p.jenis === 'PESANAN') {
    const pesanan = db.getPesananById(p.ref_ids[0]);
    const customer = db.getCustomer(p.customer_jid);
    const items = db.getItemsByPesananId(pesanan.id);
    const preOrder = !!pesanan.jam_datang && customer.status_kedatangan !== 'DI_RESTO';
    let lokasi = '';
    if (preOrder) lokasi = ` (datang jam ${pesanan.jam_datang})`;
    else if (pesanan.nomor_meja) lokasi = ` (meja ${pesanan.nomor_meja})`;
    return [
      `Pesanan ${nomorPesanan(pesanan)}${lokasi}:`,
      ...nota.barisItem(items),
      ...nota.barisTotal(nota.hitungDariItem(items)),
      `Scan QR ini ya, bayar persis ${rp(p.nominal)} 🙏`,
      preOrder ? `Nanti di resto, lapor ke waiter sebut nomor pesanan ${nomorPesanan(pesanan)} ya.` : '',
    ].filter(Boolean).join('\n');
  }
  if (p.jenis === 'BILL') {
    const daftar = p.ref_ids.map((id) => db.getPesananById(id)).filter(Boolean);
    const { teks, total } = nota.teksNotaGabungan(daftar);
    return `${p.label}:\n${teks}\nScan QR ini ya, bayar persis ${rp(total.grandTotal)} 🙏`;
  }
  if (p.jenis === 'TAGIHAN') {
    const t = db.getTagihanById(p.ref_ids[0]);
    const pesanan = db.getPesananById(t.pesanan_id);
    return `Kekurangan bayar untuk pesanan ${nomorPesanan(pesanan)}: ${rp(p.nominal)} (sudah termasuk PPN).\nScan QR ini ya, bayar persis ${rp(p.nominal)} 🙏`;
  }
  if (p.jenis === 'DEPOSIT') {
    const b = db.getBooking(p.ref_ids[0]);
    return `Deposit booking #${b.id} (${b.tanggal} jam ${b.jam}): ${rp(p.nominal)}.\nScan QR ini ya, bayar persis ${rp(p.nominal)} 🙏`;
  }
  return `Scan QR ini ya, bayar persis ${rp(p.nominal)} 🙏`;
}

// Kirim foto QR yang sudah disimpan kasir ke customer pemesan
async function kirimQrKeCustomer(permintaanId) {
  const p = db.getPermintaanQr(permintaanId);
  if (!p || !p.qr_path || !fs.existsSync(p.qr_path)) {
    console.log(`⚠️  Foto QR permintaan #${permintaanId} tidak ditemukan.`);
    return false;
  }
  try {
    await sock.sendMessage(p.customer_jid, { image: fs.readFileSync(p.qr_path), caption: captionQr(p) });
    console.log(`✅ QR ${p.label} (${rp(p.nominal)}) terkirim ke ${p.customer_jid}`);
    return true;
  } catch (err) {
    console.error('❌ Gagal kirim QR:', err.message);
    return false;
  }
}

function mejaPermintaan(p) {
  if (p.jenis === 'DEPOSIT') return null;
  const c = db.getCustomer(p.customer_jid);
  const dariPesanan = p.jenis === 'TAGIHAN' ? null : db.getPesananById(p.ref_ids[0])?.nomor_meja;
  return db.normalisasiMeja(c.nomor_meja) || db.normalisasiMeja(dariPesanan);
}

// Mencari permintaan dari teks caption kasir: "pesanan 7", "#7", "meja 5", "booking 3", atau angka saja
function permintaanDariTeks(teks) {
  const t = String(teks || '').toLowerCase();
  const menunggu = db.getPermintaanQrMenunggu();
  if (menunggu.length === 0) return { daftar: [], dicari: false };

  const booking = t.match(/booking\s*#?\s*(\d+)/);
  if (booking) return { daftar: menunggu.filter((p) => p.jenis === 'DEPOSIT' && p.ref_ids.includes(Number(booking[1]))), dicari: true };

  const meja = t.match(/meja\s*([a-z]{0,4}\d{1,3}[a-z]?)/);
  if (meja) {
    const m = db.normalisasiMeja(meja[1]);
    return { daftar: menunggu.filter((p) => mejaPermintaan(p) === m), dicari: true };
  }

  const nomor = t.match(/(?:pesanan|pes|order|#|no\.?|nomor)\s*#?\s*(\d{1,4})/) || t.match(/^\s*#?(\d{1,4})\s*$/);
  if (nomor) {
    const n = Number(nomor[1]);
    return {
      daftar: menunggu.filter((p) => ['PESANAN', 'BILL'].includes(p.jenis) && p.ref_ids.some((id) => db.getPesananById(id)?.no_harian === n)),
      dicari: true,
    };
  }
  return { daftar: [], dicari: false };
}

const deskripsiPermintaan = (p) => `${p.label} | ${agent.sebutCustomer(db.getCustomer(p.customer_jid), p.customer_jid)} | ${rp(p.nominal)}`;

// Simpan foto di permintaan, teruskan ke customer, kabari semua kasir. Gagal kirim = permintaan kembali menunggu.
async function teruskanQrKeCustomer(permintaan, qrPath) {
  db.setPermintaanQrTerkirim(permintaan.id, qrPath);
  const ok = await kirimQrKeCustomer(permintaan.id);
  if (!ok) db.db.prepare(`UPDATE permintaan_qr SET status = 'MENUNGGU' WHERE id = ?`).run(permintaan.id);
  const info = ok
    ? `✅ QR ${deskripsiPermintaan(permintaan)} sudah diteruskan ke customer.`
    : `❌ QR ${permintaan.label} gagal diteruskan ke customer. Coba kirim lagi fotonya.`;
  await agent.kirimKeSemuaKasir({ kirimPesan }, info);
  return ok;
}

// Ambigu: simpan foto, tanya kasir dengan pilihan bernomor. Jawabannya ditangkap di tangkapJawabanFotoQr.
async function tanyaPermintaan(jid, qrPath, daftar, kalimat) {
  db.setPendingState(jid, 'qr_foto', { qrPath, ids: daftar.map((p) => p.id) });
  await kirimPesan(jid, `${kalimat}\n${daftar.map((p, n) => `${n + 1}. ${deskripsiPermintaan(p)}`).join('\n')}\nBalas nomornya ya.`);
}

// Kasir mengirim foto. Penentuan pesanan: (1) reply ke tiket, (2) caption, (3) satu-satunya yang menunggu. Kalau ambigu, TANYA.
async function handleOperatorMedia(jid, message, isi) {
  const gambar = isi.imageMessage;
  if (!gambar) return;

  let buffer;
  try {
    buffer = await downloadMediaMessage(message, 'buffer', {}, { logger: LOGGER_DIAM, reuploadRequest: sock.updateMediaMessage });
  } catch (err) {
    console.error('❌ Gagal mengunduh foto kasir:', err.message);
    await kirimPesan(jid, 'Fotonya gagal terunduh, boleh kirim ulang ya.');
    return;
  }
  fs.mkdirSync(DIR_QR_MASUK, { recursive: true });
  const qrPath = path.join(DIR_QR_MASUK, `qr_${Date.now()}.jpg`);
  fs.writeFileSync(qrPath, buffer);

  const caption = (gambar.caption || '').trim();
  const stanzaId = gambar.contextInfo?.stanzaId;
  let target = stanzaId ? db.getPermintaanDariTiket(stanzaId) : null;
  if (target && target.status !== 'MENUNGGU') {
    const alasan = target.status === 'BATAL' ? 'sudah DIBATALKAN (pesanan berubah)' : 'sudah pernah diproses';
    await kirimPesan(jid, `Tiket ${target.label} ${alasan}, jadi fotonya tidak diteruskan. Kalau tetap perlu, tulis nomor pesanan di caption.`);
    return;
  }

  if (!target) {
    const { daftar, dicari } = permintaanDariTeks(caption);
    if (daftar.length === 1) {
      target = daftar[0];
    } else if (daftar.length > 1) {
      await tanyaPermintaan(jid, qrPath, daftar, 'Ada beberapa yang cocok, foto QR ini untuk yang mana?');
      return;
    } else if (dicari) {
      await kirimPesan(jid, `Tidak ada permintaan QR yang menunggu untuk "${caption}". Cek nomornya ya.`);
      return;
    }
  }

  if (!target) {
    const menunggu = db.getPermintaanQrMenunggu();
    if (menunggu.length === 0) {
      await kirimPesan(jid, 'Tidak ada permintaan QR yang sedang menunggu. Kalau ini untuk pesanan tertentu, tulis nomor pesanannya di caption.');
      return;
    }
    if (menunggu.length > 1) {
      await tanyaPermintaan(jid, qrPath, menunggu, 'Foto QR ini untuk yang mana?');
      return;
    }
    target = menunggu[0];
  }

  await teruskanQrKeCustomer(target, qrPath);
}

// Jawaban kasir atas pertanyaan "untuk yang mana" ("1", "2", atau nomor pesanan). Mengembalikan true kalau ditangani.
async function tangkapJawabanFotoQr(jid, text) {
  const pending = db.getPendingState(jid, 'qr_foto');
  if (!pending) return false;
  const t = String(text || '').trim().toLowerCase();
  const kandidat = pending.ids.map((id) => db.getPermintaanQr(id)).filter((p) => p && p.status === 'MENUNGGU');
  if (kandidat.length === 0) { db.clearPendingState(jid, 'qr_foto'); return false; }

  let target = null;
  const angka = t.match(/^(?:nomor |no |pilihan )?(\d{1,2})$/);
  if (angka && kandidat[Number(angka[1]) - 1]) target = kandidat[Number(angka[1]) - 1];
  if (!target) {
    const { daftar } = permintaanDariTeks(t);
    const cocok = daftar.filter((p) => kandidat.some((k) => k.id === p.id));
    if (cocok.length === 1) target = cocok[0];
  }
  if (!target) {
    if (/^(batal|skip|nggak|gak|tidak)\b/.test(t)) {
      db.clearPendingState(jid, 'qr_foto');
      await kirimPesan(jid, 'Oke, fotonya tidak diteruskan.');
      return true;
    }
    return false; // bukan jawaban pertanyaan, biarkan agent menangani
  }
  db.clearPendingState(jid, 'qr_foto');
  await teruskanQrKeCustomer(target, pending.qrPath);
  return true;
}

process.on('unhandledRejection', (err) => {
  console.error('❌ Unhandled rejection (bot tetap jalan):', err?.stack || err?.message || err);
});

// Sesudah uncaught exception, keadaan proses tidak bisa dipercaya lagi (Node menyarankan berhenti). Bot keluar supaya
// PM2 menyalakannya lagi dengan bersih: sesi WhatsApp dan semua data ada di disk, balasan yang tertunda ikut terkirim.
process.on('uncaughtException', (err) => {
  try {
    fs.writeSync(2, `❌ Uncaught exception, bot keluar untuk dinyalakan ulang PM2:\n${err?.stack || err}\n`);
  } catch {
    // stderr sudah tertutup: tetap keluar
  }
  process.exit(1);
});

function printHelp() {
  console.log('\nCommand yang bisa dipakai di terminal ini:');
  console.log('  hapuspesanan <id>      -> hapus 1 pesanan beserta itemnya. Contoh: hapuspesanan 12');
  console.log('  hapussemuapesanan      -> hapus SEMUA pesanan (reset total, hati-hati!)');
  console.log('  help                   -> tampilkan daftar command ini lagi\n');
}

process.stdin.on('data', (data) => {
  const input = data.toString().trim();
  const inputLower = input.toLowerCase();

  if (inputLower.startsWith('hapuspesanan ')) {
    const parts = input.split(' ');
    const pesananId = parseInt(parts[1]);
    if (!pesananId) {
      console.log('Format salah. Contoh: hapuspesanan 12');
      return;
    }
    const berhasil = db.hapusPesanan(pesananId);
    console.log(berhasil ? `✅ Pesanan #${pesananId} dihapus.` : `❌ Pesanan #${pesananId} tidak ditemukan.`);
    return;
  }

  if (inputLower === 'hapussemuapesanan') {
    const jumlah = db.hapusSemuaPesanan();
    console.log(`✅ ${jumlah} pesanan dihapus (reset total).`);
    return;
  }

  if (inputLower === 'help') {
    printHelp();
  } else if (input) {
    console.log(`Command "${input}" tidak dikenali. Ketik "help" untuk lihat daftar command.`);
  }
});

// Timer didaftarkan SEKALI di luar startBot, supaya tidak menumpuk tiap reconnect
// Permintaan QR yang belum dijawab kasir: ingatkan (3 menit pertama, lalu tiap 5 menit, maksimal 4 kali)
async function cekPengingatQr() {
  if (!sock?.user) return;
  const batasMenit = Number(config.info().pengingat_qr_menit || 3);
  for (const p of db.getPermintaanQrMenunggu()) {
    if (p.pengingat >= 4) continue;
    const acuan = p.pengingat_at || p.created_at.replace(' ', 'T') + 'Z';
    const selang = Date.now() - new Date(acuan).getTime();
    if (selang < (p.pengingat === 0 ? batasMenit : 5) * 60 * 1000) continue;
    db.catatPengingatQr(p.id);
    await agent.kirimKeSemuaKasir({ kirimPesan }, `⏳ Customer masih menunggu QR ${deskripsiPermintaan(p)}. Kirim foto QR-nya ke sini sebagai reply tiket MINTA QR ya.`);
  }
}

// Meja yang belum kosong setelah 3 jam sejak pesanan pertama: tanya semua kasir "sudah kosong?". Diulang tiap 30 menit.
async function cekTimeoutMeja() {
  if (!sock?.user) return;
  const batasJam = Number(config.info().timeout_meja_jam || 3);
  for (const k of db.getKunjunganPerluDitanya(batasJam)) {
    const c = db.getCustomer(k.customer_jid);
    const meja = k.nomor_meja || c.nomor_meja || '-';
    const lama = Math.floor((Date.now() - new Date(k.mulai_at).getTime()) / 3600000);
    db.updateKunjungan(k.id, { ditanya_kasir_at: new Date().toISOString(), jumlah_ditanya: k.jumlah_ditanya + 1 });
    await agent.kirimKeSemuaKasir(
      { kirimPesan },
      `⏰ Meja ${meja} (${agent.sebutCustomer(c, k.customer_jid)}) sudah ${lama} jam. Sudah kosong? Kalau sudah, balas "meja ${meja} kosong" ya.`
    );
  }
}

// Bukti bayar yang sudah masuk tapi belum dikonfirmasi kasir: ingatkan tiap 5 menit, maksimal 3 kali (persis roscik-bot)
async function cekPengingatBuktiBayar() {
  if (!sock?.user) return;
  const daftar = db.getPesananMenungguVerifikasiBukti();
  if (daftar.length === 0) return;

  const perCustomer = new Map();
  for (const p of daftar) {
    const kunci = `${p.customer_jid}:${p.status}`;
    if (!perCustomer.has(kunci)) perCustomer.set(kunci, []);
    perCustomer.get(kunci).push(p);
  }

  for (const grup of perCustomer.values()) {
    const acuan = grup[0].bukti_pengingat_at || grup[0].bukti_at;
    if (!acuan || Date.now() - new Date(acuan).getTime() < 5 * 60 * 1000) continue;
    for (const p of grup) db.catatPengingatBukti(p.id);
    const p0 = grup[0];
    const nama = [p0.sapaan, p0.nama].filter(Boolean).join(' ') || p0.customer_jid.split('@')[0];
    const meja = p0.nomor_meja || p0.nomor_meja_customer || '-';
    const total = p0.status === 'OPEN_BILL'
      ? nota.teksNotaGabungan(grup).total.grandTotal
      : nota.hitungDariItem(db.getItemsByPesananId(p0.id)).grandTotal;
    const label = grup.map((p) => nomorPesanan(p)).join(', ');
    const perintahLunas = p0.status === 'MENUNGGU_BAYAR'
      ? `"lunas pesanan ${p0.no_harian}"`
      : (meja !== '-' && db.getCustomerDiMeja(meja).length <= 1 ? `"lunas meja ${meja}"` : grup.map((p) => `"lunas pesanan ${p.no_harian}"`).join(', '));
    await agent.kirimTiketKeKasir(
      { kirimPesan },
      `⏳ Bukti bayar ${label} (${nama}, meja ${meja}, ${rp(total)}) belum dicek. Cek GoPay Merchant, kalau sudah masuk balas: ${perintahLunas} (atau reply "lunas").`,
      grup.map((p) => p.id),
      { antreUlang: false }
    );
  }
}

setInterval(() => {
  for (const tugas of [cekAntreanBalasan, cekAntreanKasir, segarkanNomorBackOffice, cekTiketBelumDikonfirmasi, cekPengingatBuktiBayar, cekEskalasiKedaluwarsa, cekPreOrderBelumDijawab, cekPengingatBooking, cekLaporanPagi, cekRekapHarian, cekDataRusak, cekPesananMenungguBuka]) {
    tugas().catch((err) => console.error(`❌ Error ${tugas.name}:`, err.message));
  }
  cekKunjunganLama().catch((err) => console.error('❌ Error cek kunjungan lama:', err.message));
  cekTimeoutKeputusanHabis().catch((err) => console.error('❌ Error cek timeout:', err.message));
  cekJadwalPreOrder().catch((err) => console.error('❌ Error cek jadwal pre-order:', err.message));
  cekPengingatQr().catch((err) => console.error('❌ Error cek pengingat QR:', err.message));
  cekTimeoutMeja().catch((err) => console.error('❌ Error cek timeout meja:', err.message));
}, 60 * 1000);

config.cekEnvReservasi();

if (!db.getInfoResto('aturan_layanan')) {
  console.log('⚠️  info_resto kosong. Jalankan "node seed.js" supaya aturan layanan dan catatan alergen masuk ke prompt.');
}

if (require.main === module && process.env.BRIDGE_PORT && process.env.BRIDGE_SECRET) {
  bridge.mulaiBridge({
    port: process.env.BRIDGE_PORT,
    secret: process.env.BRIDGE_SECRET,
    getStatusWa: () => !!sock?.user,
    kirimPesan,
    kirimMedia: (jid, konten) => sock.sendMessage(jid, konten),
  });
}
if (require.main === module) {
  segarkanNomorBackOffice().catch((err) => console.error('❌ Error segarkanNomorBackOffice:', err.message));
}

startBot();
// Dipakai skrip uji (require dari luar). Saat dijalankan langsung (node index.js) tidak ada efeknya.
if (require.main !== module) {
  module.exports = {
    handleOperatorMedia, handleOperatorMessage, tangkapJawabanFotoQr, permintaanDariTeks, kirimQrKeCustomer,
    cekPengingatQr, cekTimeoutMeja, cekPesananMenungguBuka, cekTiketBelumDikonfirmasi, cekRekapHarian, kirimKartuKategori, kirimSemuaKartuKategori, routeCustomerTerdaftar, captionQr,
  };
}
