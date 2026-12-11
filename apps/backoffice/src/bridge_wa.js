// Transport WhatsApp melalui jembatan HTTP lokal ke bot lain (mis. Kang Bawor),
// supaya cukup memakai 1 nomor WhatsApp tanpa membuka sesi Baileys kedua.
const fs = require('fs');
const path = require('path');
const { AWALAN_CONTOH } = require('./config');
const { HEADER_RAHASIA, JALUR } = require('@cbos/shared/bridge');

const INTERVAL_CEK_MS = 15 * 1000;

function buatBridgeWa({ url, secret, fetchImpl = fetch }) {
  const dasar = String(url || '').replace(/\/+$/, '');
  const header = { [HEADER_RAHASIA]: secret, 'content-type': 'application/json' };
  let tersambung = false;
  let timer = null;

  // Keadaan bridge dicatat ke log hanya saat berubah, supaya salah setel (secret beda, port beda) kelihatan
  // tanpa membanjiri log setiap 15 detik
  let keadaan = null;
  const catat = (baru, teks, log = console.warn) => {
    if (baru !== keadaan) log(teks);
    keadaan = baru;
  };

  async function cekStatus() {
    try {
      const res = await fetchImpl(`${dasar}${JALUR.status}`, {
        headers: { [HEADER_RAHASIA]: secret },
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) {
        tersambung = false;
        catat(`http-${res.status}`, res.status === 403
          ? '⚠️  Bridge WA menolak (403): WA_BRIDGE_SECRET harus sama dengan BRIDGE_SECRET bot pemesanan.'
          : `⚠️  Bridge WA menjawab HTTP ${res.status}.`);
        return false;
      }
      const data = await res.json();
      tersambung = !!data.tersambung;
      if (tersambung) catat('ok', '✅ Bridge WA tersambung: pesan keluar lewat WhatsApp bot pemesanan.', console.log);
      else catat('wa-putus', '⚠️  Bridge WA hidup, tapi WhatsApp bot pemesanan sedang tidak tersambung.');
      return tersambung;
    } catch (err) {
      tersambung = false;
      catat('mati', `⚠️  Bridge WA tidak terjangkau di ${dasar} (${err.message}). Bot pemesanan mati, atau BRIDGE_PORT-nya beda?`);
      return false;
    }
  }

  async function mulai() {
    await cekStatus();
    timer = setInterval(() => { cekStatus().catch(() => {}); }, INTERVAL_CEK_MS);
    if (timer.unref) timer.unref();
  }

  function hentikan() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  async function kirimSatu(baris) {
    if (baris.tujuan.startsWith(AWALAN_CONTOH)) {
      console.log(`ℹ️  Melewati pesan ke nomor contoh ${baris.tujuan}`);
      return;
    }
    const body = { tujuan: baris.tujuan, teks: baris.teks || '' };
    if (baris.gambar && fs.existsSync(baris.gambar)) {
      body.gambarBase64 = fs.readFileSync(baris.gambar).toString('base64');
      body.gambarExt = path.extname(baris.gambar).toLowerCase() || '.jpg';
      // Laporan .md dikirim sebagai dokumen oleh bot pemesanan, dengan nama file ini
      body.namaFile = path.basename(baris.gambar);
    }
    const res = await fetchImpl(`${dasar}${JALUR.kirim}`, {
      method: 'POST',
      headers: header,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`Bridge kirim gagal (${res.status}): ${detail.slice(0, 120)}`);
    }
    tersambung = true;
  }

  return { mulai, hentikan, cekStatus, tersambung: () => tersambung, kirimSatu, mengetik: () => {} };
}

module.exports = { buatBridgeWa };
