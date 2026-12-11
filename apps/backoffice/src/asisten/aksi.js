// Tindakan yang boleh diusulkan asisten. Daftar ini sengaja pendek dan sama dengan perintah WhatsApp pusat yang
// sudah ada (setuju/tolak biaya, balas dan tutup komplain): asisten tidak punya hak lebih dari nomor pusat.
// Tidak ada tindakan untuk pesanan, pembayaran, refund, nominal, harga, stok, atau penghapusan data.
// siapkan() memeriksa dan menyusun ringkasan dari DATA; jalankan() memeriksa ulang karena keadaan bisa berubah
// selama owner berpikir.
const { rp } = require('../toko');
const { buatBiaya } = require('../biaya');
const { buatLaporan, JENIS: JENIS_LAPORAN } = require('../laporan');
const { GalatNotebook } = require('../notebooklm');

const MAKS_PESAN = 500;
// Pesan ke customer tidak boleh membawa tautan, supaya komplain berisi suntikan tidak bisa menyelundupkan link
const ADA_TAUTAN = /https?:\/\/|www\.|\.(?:com|net|org|id|me|co|link|xyz)\b/i;

const rapikanSatuBaris = (teks, maks) => String(teks || '').replace(/\s+/g, ' ').trim().slice(0, maks);

function buatAksi({ toko, pusat, notebooklm = null }) {
  const { db, config } = toko;
  const biaya = buatBiaya(toko);
  const laporan = buatLaporan(toko);
  const ambang = config.asisten.ambangBiaya;
  const komplain = (id) => db.prepare('SELECT * FROM komplain WHERE id = ?').get(id);
  const bulat = (n) => (Number.isInteger(n) && n > 0 ? n : null);
  const KANTOR = 'Komplain di mode kantor hanya untuk dibaca. Balas customer dan tutup komplainnya lewat kasir di bot pemesanan.';

  return {
    biaya_putuskan: {
      siapkan({ no, keputusan, alasan }) {
        const id = bulat(Number(no));
        if (!id) return { galat: 'Nomor biaya tidak valid.' };
        if (keputusan !== 'setuju' && keputusan !== 'tolak') return { galat: 'Keputusan harus "setuju" atau "tolak".' };
        const b = biaya.satu(id);
        if (!b) return { galat: `Biaya ${id} tidak ada.` };
        if (b.status !== 'MENUNGGU') return { galat: `Biaya ${id} sudah diputuskan (${b.status}).` };
        const setuju = keputusan === 'setuju';
        if (setuju && b.nominal > ambang) {
          return { galat: `Biaya ${id} bernilai ${rp(b.nominal)}, di atas batas ${rp(ambang)} untuk persetujuan lewat asisten. Owner menyetujuinya sendiri dengan perintah: setuju ${id}` };
        }
        const sebab = setuju ? '' : rapikanSatuBaris(alasan, 200);
        return {
          data: { id, setuju, alasan: sebab },
          ringkasan: `${setuju ? 'SETUJUI' : 'TOLAK'} biaya\n${biaya.uraian(b)}${sebab ? `\nAlasan: ${sebab}` : ''}`,
        };
      },
      jalankan({ id, setuju, alasan }, jid) {
        const b = biaya.satu(id);
        if (!b || b.status !== 'MENUNGGU') return { ok: false, pesan: `Biaya ${id} sudah tidak menunggu persetujuan.` };
        if (setuju && b.nominal > ambang) return { ok: false, pesan: `Biaya ${id} di atas batas ${rp(ambang)}. Setujui dengan perintah: setuju ${id}` };
        const hasil = biaya.putuskan(id, setuju, jid, alasan);
        return hasil
          ? { ok: true, pesan: `${setuju ? '✅ Disetujui' : '❌ Ditolak'}: ${biaya.uraian(hasil)}` }
          : { ok: false, pesan: `Biaya ${id} sudah diputuskan.` };
      },
    },

    komplain_balas: {
      siapkan({ no, pesan }) {
        if (config.kantor) return { galat: KANTOR };
        const id = bulat(Number(no));
        const isi = String(pesan || '').replace(/[ \t]+/g, ' ').trim();
        if (!id) return { galat: 'Nomor komplain tidak valid.' };
        if (!isi) return { galat: 'Pesannya kosong.' };
        if (isi.length > MAKS_PESAN) return { galat: `Pesan maksimal ${MAKS_PESAN} karakter.` };
        if (ADA_TAUTAN.test(isi)) return { galat: 'Pesan ke customer tidak boleh memuat tautan.' };
        const k = komplain(id);
        if (!k) return { galat: `Komplain ${id} tidak ada.` };
        if (k.selesai_at) return { galat: `Komplain ${id} sudah ditutup.` };
        return {
          data: { id, pesan: isi },
          ringkasan: `KIRIM pesan ini ke customer (komplain ${id}, ${toko.petaOutlet.get(k.outlet)?.nama || k.outlet || '-'}):\n"${isi}"`,
        };
      },
      jalankan({ id, pesan }, jid) {
        const k = komplain(id);
        if (!k || k.selesai_at) return { ok: false, pesan: `Komplain ${id} sudah ditutup atau tidak ada.` };
        return pusat.balasKomplain(id, pesan, jid)
          ? { ok: true, pesan: `✅ Terkirim ke customer (komplain ${id}).` }
          : { ok: false, pesan: KANTOR };
      },
    },

    komplain_tutup: {
      siapkan({ no }) {
        if (config.kantor) return { galat: KANTOR };
        const id = bulat(Number(no));
        if (!id) return { galat: 'Nomor komplain tidak valid.' };
        const k = komplain(id);
        if (!k) return { galat: `Komplain ${id} tidak ada.` };
        if (k.selesai_at) return { galat: `Komplain ${id} sudah ditutup.` };
        return {
          data: { id },
          ringkasan: `TUTUP komplain ${id} (${toko.petaOutlet.get(k.outlet)?.nama || k.outlet || '-'}, ${k.tanggal})\n"${rapikanSatuBaris(k.teks, 120)}"`,
        };
      },
      jalankan({ id }, jid) {
        const k = komplain(id);
        if (!k || k.selesai_at) return { ok: false, pesan: `Komplain ${id} sudah ditutup atau tidak ada.` };
        return pusat.tutupKomplain(id, jid)
          ? { ok: true, pesan: `✅ Komplain ${id} ditutup.` }
          : { ok: false, pesan: KANTOR };
      },
    },

    // Yang dipilih asisten hanya jenis laporannya. Isinya disusun kode, tujuannya selalu notebook milik owner,
    // dan owner melihat ringkasan ini sebelum menjawab "ya".
    ...(notebooklm ? {
      notebooklm_unggah: {
        siapkan({ jenis }) {
          if (!Object.hasOwn(JENIS_LAPORAN, jenis)) return { galat: `jenis harus salah satu dari: ${Object.keys(JENIS_LAPORAN).join(', ')}.` };
          const l = laporan.buat(jenis);
          if (!l || l.kosong) return { galat: 'Belum ada data untuk periode itu.' };
          const alasan = notebooklm.cekUnggah(l);
          if (alasan) return { galat: alasan };
          const tujuan = notebooklm.status().namaNotebook || config.notebooklm.namaNotebook;
          return {
            data: { jenis },
            ringkasan: `UNGGAH laporan ke NotebookLM\n${l.judul}\nNotebook: "${tujuan}" di akun Google yang terhubung.\nIsinya ringkasan keuangan, cabang, menu, biaya, bahan, dan komplain tanpa nama dan nomor customer. Sumber di NotebookLM belum bisa dihapus lewat sistem; owner menghapusnya sendiri di sana.`,
          };
        },
        jalankan({ jenis }, jid) {
          const l = laporan.buat(jenis);
          if (!l || l.kosong) return { ok: false, pesan: 'Belum ada data untuk periode itu.' };
          const alasan = notebooklm.cekUnggah(l);
          if (alasan) return { ok: false, pesan: alasan };
          return {
            ok: true,
            pesan: `⏳ Mengunggah "${l.judul}" ke NotebookLM, bisa sampai 2 menit.`,
            async lanjut() {
              try {
                return { ok: true, pesan: notebooklm.uraikan(await notebooklm.unggahLaporan(l, { jenis, oleh: `asisten:${jid}` })) };
              } catch (err) {
                if (!(err instanceof GalatNotebook)) throw err;
                console.error('❌ Unggah NotebookLM:', err.status || '', err.message);
                return { ok: false, pesan: err.message };
              }
            },
          };
        },
      },
    } : {}),
  };
}

module.exports = { buatAksi };
