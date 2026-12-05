// Memindahkan data contoh ke database bot, atau mengosongkannya lagi.
// Antrean kirim (outbox) TIDAK ikut dipindah, jadi pembuatan data tidak mengirim pesan apa pun.
const fs = require('fs');
const path = require('path');
const { AWALAN_CONTOH } = require('../config');

// Urutan hapus mengikuti kunci asing; urutan isi kebalikannya
const TABEL_DATA = ['pelanggan', 'pesanan', 'pesanan_item', 'nomor_urut', 'outlet', 'kasir', 'rating', 'komplain', 'peringatan', 'riwayat', 'log_aksi'];
const TABEL_SEMENTARA = ['sesi', 'stok_habis', 'outlet_buka', 'tertunda_kasir', 'outbox', 'pesan_masuk', 'pengingat'];

function kosongkan(db) {
  db.transaction(() => {
    for (const t of [...TABEL_SEMENTARA, ...[...TABEL_DATA].reverse()]) db.prepare(`DELETE FROM ${t}`).run();
    db.prepare("DELETE FROM sqlite_sequence").run();
  })();
}

// nomorAsli: [{ nomor, outlet }] nomor manager sungguhan yang ikut didaftarkan, supaya demo lewat WA tetap jalan
function pasang(db, sumber, nomorAsli = []) {
  kosongkan(db);
  db.transaction(() => {
    for (const t of TABEL_DATA) {
      const baris = sumber.prepare(`SELECT * FROM ${t}`).all();
      if (!baris.length) continue;
      const kolom = Object.keys(baris[0]);
      const tulis = db.prepare(`INSERT INTO ${t} (${kolom.join(', ')}) VALUES (${kolom.map((k) => `@${k}`).join(', ')})`);
      for (const b of baris) tulis.run(b);
    }
    for (const k of nomorAsli) {
      db.prepare('INSERT OR REPLACE INTO kasir (nomor, outlet) VALUES (?, ?)').run(k.nomor, k.outlet);
    }
  })();
}

// Nomor manager sungguhan yang sekarang terdaftar, dari database atau dari .env
function nomorTerdaftar(db, config) {
  const dariDb = db.prepare('SELECT nomor, outlet FROM kasir').all();
  const semua = dariDb.length ? dariDb : [...config.kasir].map(([nomor, outlet]) => ({ nomor, outlet }));
  return semua.filter((k) => !k.nomor.startsWith(AWALAN_CONTOH));
}

// QR contoh untuk cabang yang belum punya QR, supaya demo bayar lewat WA ada gambarnya
function siapkanQr(config, outlet) {
  const contoh = path.join(config.dirQr, 'CTH1.png');
  if (!fs.existsSync(contoh)) return [];
  fs.mkdirSync(config.dirQrUnggah, { recursive: true });
  return outlet.filter((o) => !['png', 'jpg', 'jpeg'].some((x) => fs.existsSync(path.join(config.dirQrUnggah, `${o.kode}.${x}`)))).map((o) => {
    fs.copyFileSync(contoh, path.join(config.dirQrUnggah, `${o.kode}.png`));
    return o.kode;
  });
}

module.exports = { pasang, kosongkan, nomorTerdaftar, siapkanQr };
