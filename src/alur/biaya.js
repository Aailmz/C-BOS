// Lapor biaya lewat WhatsApp outlet: foto nota, lalu kategori, nominal, dan keterangan diketik manual.
// HP yang sama dipakai untuk perintah pesanan, jadi perintah seperti "lunas 12" tetap lewat selagi mengisi.
const { rp } = require('../toko');
const { rapikan } = require('../parse');
const { buatBiaya, bacaNominal, KATEGORI, KATEGORI_OUTLET } = require('../biaya');

const UMUR_DRAF_MS = 15 * 60 * 1000;
const KELUAR = '_Ketik "batal" untuk keluar dari laporan biaya._';

function buatAlurBiaya(toko, kasir) {
  const { db } = toko;
  const biaya = buatBiaya(toko);

  const daftarKategori = () => KATEGORI_OUTLET.map((k, i) => `${i + 1}. ${KATEGORI[k]}`).join('\n');
  const ambil = (jid) => {
    const r = db.prepare('SELECT * FROM draf_biaya WHERE jid = ?').get(jid);
    if (!r || toko.sekarang() - new Date(r.diubah_at) > UMUR_DRAF_MS) return null;
    return JSON.parse(r.data);
  };
  const simpan = (jid, data) => db.prepare(`INSERT INTO draf_biaya (jid, data, diubah_at) VALUES (?, ?, ?)
    ON CONFLICT(jid) DO UPDATE SET data = excluded.data, diubah_at = excluded.diubah_at`).run(jid, JSON.stringify(data), toko.iso());
  const hapus = (jid) => db.prepare('DELETE FROM draf_biaya WHERE jid = ?').run(jid);

  // true = pesan ini bagian dari laporan biaya dan sudah dijawab
  function tangani({ jid, outlet, teks, media, gambar }) {
    const asli = String(teks || '').trim();
    const t = rapikan(asli.replace(/^\//, ''));
    const mulai = /^biaya\b/.test(t);
    let d = ambil(jid);
    if (!mulai && !d) return false;
    if (media === 'stiker') return true;
    const balas = (isi) => toko.kirim(jid, isi);

    if (mulai) {
      d = { langkah: 'FOTO' };
      // Pertanyaan "ya / tidak" perintah lain tidak boleh ikut terjawab oleh laporan ini
      db.prepare('DELETE FROM tertunda_kasir WHERE jid = ?').run(jid);
    } else if (t === 'batal') {
      hapus(jid);
      balas('Oke, laporan biaya dibatalkan.');
      return true;
    } else if (!media && kasir.dikenali(asli)) {
      return false;
    }

    if (d.langkah === 'FOTO') {
      if (media !== 'gambar') {
        simpan(jid, d);
        balas(`Kirim *foto notanya* dulu ya.\n${KELUAR}`);
        return true;
      }
      if (!gambar) {
        simpan(jid, d);
        balas('Fotonya gagal diterima, coba kirim ulang ya.');
        return true;
      }
      simpan(jid, { langkah: 'KATEGORI', foto: gambar });
      balas(`Notanya masuk. Ini biaya apa? Balas angkanya:\n${daftarKategori()}`);
      return true;
    }

    // Foto susulan mengganti foto nota
    if (media) {
      if (media === 'gambar' && gambar) simpan(jid, { ...d, foto: gambar });
      balas(media === 'gambar' && gambar ? 'Foto notanya aku ganti. Lanjut jawab pertanyaan tadi ya.' : `Jawab dengan ketikan ya.\n${KELUAR}`);
      return true;
    }

    if (d.langkah === 'KATEGORI') {
      const kategori = KATEGORI_OUTLET[Number(t) - 1] || KATEGORI_OUTLET.find((k) => KATEGORI[k].toLowerCase() === t);
      if (!kategori) {
        balas(`Pilih salah satu angkanya:\n${daftarKategori()}\n${KELUAR}`);
        return true;
      }
      simpan(jid, { ...d, langkah: 'NOMINAL', kategori });
      balas(`${KATEGORI[kategori]}. Berapa nominalnya? (angka saja, contoh 150000)`);
      return true;
    }

    if (d.langkah === 'NOMINAL') {
      const nominal = bacaNominal(asli);
      if (!nominal) {
        balas(`Nominalnya angka ya, contoh 150000 atau 150rb.\n${KELUAR}`);
        return true;
      }
      simpan(jid, { ...d, langkah: 'KETERANGAN', nominal });
      balas(`${rp(nominal)}. Keterangan singkatnya?`);
      return true;
    }

    if (d.langkah === 'KETERANGAN') {
      const keterangan = asli.replace(/\s+/g, ' ').slice(0, 200);
      if (!keterangan) return true;
      simpan(jid, { ...d, langkah: 'KONFIRMASI', keterangan });
      balas(`Cek dulu ya:\n${KATEGORI[d.kategori]}\n*${rp(d.nominal)}*\n${keterangan}\n\nBalas *ya* untuk dikirim ke pusat, atau *batal*.`);
      return true;
    }

    if (!/^(ya|iya|y|ok|oke)$/.test(t)) {
      balas('Balas *ya* untuk dikirim ke pusat, atau *batal*.');
      return true;
    }
    hapus(jid);
    const b = biaya.ajukan({ outlet, kategori: d.kategori, nominal: d.nominal, keterangan: d.keterangan, foto: d.foto, pelapor: jid });
    balas(`✅ Terkirim ke pusat (biaya #${b.id}), menunggu persetujuan.`);
    return true;
  }

  return { tangani, sedangIsi: (jid) => !!ambil(jid), langkah: (jid) => ambil(jid)?.langkah || null };
}

module.exports = { buatAlurBiaya };
