// Penjualan langsung di kasir. Masuk tabel pesanan yang sama dengan pre-order, supaya antrean dapur,
// stok, dan omzetnya satu.
const { JID_KASIR } = require('./toko');
const { menitHari, dariMenit } = require('./waktu');

const MAKS_BARIS = 30;
const MAKS_QTY = 99;

function buatPenjualan(toko) {
  const { db, petaMenu, petaOutlet } = toko;

  // Menu yang bisa dijual langsung: yang harus dipesan jauh hari tidak ikut
  const bisaDijual = (m) => !m.minHari;

  function periksa(outlet, isi) {
    if (!Array.isArray(isi) || !isi.length) return { galat: 'Belum ada menu yang dipilih.' };
    if (isi.length > MAKS_BARIS) return { galat: 'Terlalu banyak baris dalam satu transaksi.' };
    const habis = toko.idHabis(outlet);
    const keranjang = [];
    for (const b of isi) {
      const m = petaMenu.get(b?.id);
      if (!m || !bisaDijual(m)) return { galat: 'Ada menu yang tidak dikenal. Muat ulang halaman.' };
      if (!Number.isInteger(b.qty) || b.qty < 1 || b.qty > MAKS_QTY) return { galat: `Jumlah ${m.nama} tidak wajar.` };
      const pilihan = Array.isArray(b.pilihan) ? b.pilihan : [];
      if (pilihan.length !== m.pilihan.length || !pilihan.every((nama, i) => m.pilihan[i].opsi.some((o) => o.nama === nama))) {
        return { galat: `Pilihan untuk ${m.nama} belum lengkap.` };
      }
      if (toko.bermasalah(habis, m.id, pilihan)) return { galat: `${m.nama} sedang ditandai habis.` };
      keranjang.push({ id: m.id, qty: b.qty, pilihan });
    }
    return { keranjang };
  }

  // kunci: tanda unik dari formulir, supaya tombol yang tertekan dua kali tidak jadi dua transaksi
  function catat({ outlet, isi, metode, nama, kunci }) {
    if (!petaOutlet.has(outlet)) return { galat: 'Outlet tidak ada.' };
    if (!['TUNAI', 'QR'].includes(metode)) return { galat: 'Pilih tunai atau QRIS.' };
    if (!/^[a-f0-9]{16,64}$/.test(kunci || '')) return { galat: 'Formulir tidak valid. Muat ulang halaman.' };
    return db.transaction(() => {
      const sidik = `kasir:${kunci}`;
      if (db.prepare('SELECT 1 FROM pesan_masuk WHERE id = ?').get(sidik)) return { galat: 'Transaksi ini sudah tercatat.' };
      const { keranjang, galat } = periksa(outlet, isi);
      if (galat) return { galat };
      db.prepare('INSERT INTO pesan_masuk (id, diterima_at) VALUES (?, ?)').run(sidik, toko.iso());
      const bersih = String(nama || '').replace(/\s+/g, ' ').trim().slice(0, 40) || 'Datang langsung';
      const baru = toko.buatPesanan({ outlet, jid: JID_KASIR, nama: bersih, jam: dariMenit(menitHari(toko.sekarang())), keranjang, metode });
      db.prepare("UPDATE pesanan SET kanal = 'KASIR' WHERE id = ?").run(baru.id);
      toko.catat(`web:${outlet}`, 'BUAT_PESANAN', baru.id, 'kasir');
      // Tunai diterima di tempat. QRIS menunggu kasir memastikan uangnya masuk.
      if (metode === 'TUNAI') {
        toko.ubahStatus(baru.id, ['MENUNGGU_BAYAR'], 'DIPROSES', { lunas_at: toko.iso() });
        toko.catat(`web:${outlet}`, 'LUNAS', baru.id, String(baru.total));
      }
      return { pesanan: toko.pesanan(baru.id) };
    })();
  }

  return { catat, bisaDijual };
}

module.exports = { buatPenjualan };
