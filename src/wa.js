// Satu-satunya file yang tahu soal Baileys. Untuk pindah ke API resmi, ganti file ini saja.
const fs = require('fs');
const path = require('path');
const baileys = require('@whiskeysockets/baileys');
const qrcode = require('qrcode-terminal');
const { redamLog } = require('./redam_log');
const { AWALAN_CONTOH } = require('./config');

redamLog();

const {
  default: makeWASocket, useMultiFileAuthState, DisconnectReason, downloadMediaMessage,
  fetchLatestWaWebVersion, fetchLatestBaileysVersion, Browsers,
} = baileys;

const LOGGER_DIAM = { level: 'silent', info() {}, error() {}, warn() {}, debug() {}, trace() {}, fatal() {}, child() { return this; } };
// Pesan yang tertahan terlalu lama saat bot mati tidak diproses: konteksnya sudah basi
const BATAS_BASI_DETIK = 60 * 60;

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

function jenisMedia(isi) {
  if (isi.imageMessage) return 'gambar';
  if (isi.audioMessage) return 'voice';
  if (isi.videoMessage) return 'video';
  if (isi.documentMessage) return 'dokumen';
  if (isi.stickerMessage) return 'stiker';
  if (isi.locationMessage || isi.liveLocationMessage) return 'lokasi';
  if (isi.contactMessage || isi.contactsArrayMessage) return 'kontak';
  return null;
}

// Mengubah pesan Baileys ke bentuk netral. null = diabaikan (grup, status, pesan sendiri, basi, reaksi, dll).
function normalkan(message, sekarangDetik = Date.now() / 1000) {
  const key = message?.key;
  if (!message?.message || !key || key.fromMe) return null;
  const jidAsli = key.remoteJid;
  if (!jidAsli || !/@(s\.whatsapp\.net|lid)$/.test(jidAsli)) return null;
  const waktu = Number(message.messageTimestamp || 0);
  if (waktu && sekarangDetik - waktu > BATAS_BASI_DETIK) return null;

  const lain = [key.senderPn, key.remoteJidAlt].filter(Boolean);
  const jid = jidAsli.endsWith('@lid') ? lain.find((j) => j.endsWith('@s.whatsapp.net')) || jidAsli : jidAsli;

  const isi = bukaPembungkus(message);
  const teks = (isi.conversation || isi.extendedTextMessage?.text || isi.imageMessage?.caption
    || isi.videoMessage?.caption || isi.documentMessage?.caption || '').trim();
  const media = jenisMedia(isi);
  if (!teks && !media) return null;

  const loc = isi.locationMessage || isi.liveLocationMessage;
  const lokasi = loc && Number.isFinite(loc.degreesLatitude)
    ? { lat: loc.degreesLatitude, lng: loc.degreesLongitude }
    : null;

  return { id: `${jidAsli}:${key.id}`, jid, nomorLain: [jidAsli, ...lain], teks, media, lokasi };
}

function buatWhatsApp({ dirAuth, dirBukti, onPesan }) {
  let sock = null;
  let tersambung = false;

  async function versi() {
    try {
      const live = await fetchLatestWaWebVersion();
      if (live.isLatest) return live.version;
    } catch (err) {
      console.warn('fetchLatestWaWebVersion gagal, fallback:', err.message);
    }
    return (await fetchLatestBaileysVersion()).version;
  }

  async function simpanGambar(message) {
    try {
      const buffer = await downloadMediaMessage(message, 'buffer', {}, { logger: LOGGER_DIAM, reuploadRequest: sock.updateMediaMessage });
      fs.mkdirSync(dirBukti, { recursive: true });
      const file = path.join(dirBukti, `${Date.now()}_${String(message.key.id).replace(/\W/g, '')}.jpg`);
      fs.writeFileSync(file, buffer);
      return file;
    } catch (err) {
      console.error('❌ Gagal mengunduh gambar:', err.message);
      return null;
    }
  }

  async function mulai() {
    const { state, saveCreds } = await useMultiFileAuthState(dirAuth);
    sock = makeWASocket({ auth: state, version: await versi(), browser: Browsers.ubuntu('Chrome'), logger: LOGGER_DIAM });
    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
      if (qr) {
        console.log('\nScan QR ini dari WhatsApp nomor bot (Perangkat tertaut):\n');
        qrcode.generate(qr, { small: true });
      }
      if (connection === 'open') {
        tersambung = true;
        console.log('✅ Terhubung ke WhatsApp.');
      }
      if (connection === 'close') {
        tersambung = false;
        const kode = lastDisconnect?.error?.output?.statusCode;
        if (kode === DisconnectReason.connectionReplaced) {
          console.error('❌ Sesi ini dibuka di tempat lain. Pastikan hanya satu bot yang jalan, lalu jalankan ulang.');
          return;
        }
        if (kode === DisconnectReason.loggedOut) {
          console.error('❌ Nomor bot logout. Hapus folder auth_session lalu jalankan ulang untuk scan QR.');
          return;
        }
        console.log('Koneksi terputus, menyambung ulang...');
        const sambungUlang = () => mulai().catch((err) => {
          console.error('❌ Gagal menyambung:', err.message);
          setTimeout(sambungUlang, 10000);
        });
        setTimeout(sambungUlang, 3000);
      }
    });

    sock.ev.on('messages.upsert', ({ type, messages }) => {
      if (type !== 'notify') return; // sinkronisasi histori diabaikan
      for (const message of messages) {
        const pesan = normalkan(message);
        if (!pesan) continue;
        console.log(`📩 ${pesan.jid}: ${pesan.media ? `[${pesan.media}] ` : ''}${pesan.teks}`);
        onPesan(pesan, pesan.media === 'gambar' ? () => simpanGambar(message) : null);
      }
    });
  }

  async function kirimSatu({ tujuan, teks, gambar }) {
    // Nomor data contoh: dianggap terkirim, tidak diteruskan ke WhatsApp
    if (tujuan.startsWith(AWALAN_CONTOH)) return;
    if (!tersambung) throw new Error('belum terhubung');
    if (gambar?.endsWith('.webp')) {
      // Stiker yang gagal tidak boleh menahan pesan sesudahnya (misalnya QR)
      try {
        await sock.sendMessage(tujuan, { sticker: fs.readFileSync(gambar) });
      } catch (err) {
        console.warn('Stiker dilewati:', err.message);
      }
      return;
    }
    if (gambar && fs.existsSync(gambar)) {
      // Laporan dikirim sebagai dokumen, sisanya foto
      const isi = fs.readFileSync(gambar);
      await sock.sendMessage(tujuan, gambar.endsWith('.md')
        ? { document: isi, mimetype: 'text/markdown', fileName: path.basename(gambar), caption: teks }
        : { image: isi, caption: teks });
    } else await sock.sendMessage(tujuan, { text: teks });
  }

  async function mengetik(jid, aktif) {
    if (tersambung) await sock.sendPresenceUpdate(aktif ? 'composing' : 'paused', jid);
  }

  return { mulai, kirimSatu, mengetik, tersambung: () => tersambung };
}

module.exports = { buatWhatsApp, normalkan };
