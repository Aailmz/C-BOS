// Transport WhatsApp melalui jembatan HTTP lokal ke bot lain (mis. Kang Bawor),
// supaya cukup memakai 1 nomor WhatsApp tanpa membuka sesi Baileys kedua.
const fs = require('fs');
const path = require('path');
const { AWALAN_CONTOH } = require('./config');

const INTERVAL_CEK_MS = 15 * 1000;

function buatBridgeWa({ url, secret, fetchImpl = fetch }) {
  const dasar = String(url || '').replace(/\/+$/, '');
  const header = { 'x-bridge-secret': secret, 'content-type': 'application/json' };
  let tersambung = false;
  let timer = null;

  async function cekStatus() {
    try {
      const res = await fetchImpl(`${dasar}/status`, {
        headers: { 'x-bridge-secret': secret },
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) {
        tersambung = false;
        return false;
      }
      const data = await res.json();
      tersambung = !!data.tersambung;
      return tersambung;
    } catch {
      tersambung = false;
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
    const res = await fetchImpl(`${dasar}/kirim`, {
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
