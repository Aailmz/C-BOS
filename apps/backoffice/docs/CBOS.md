# C-BOS: dokumentasi sistem yang sudah dibangun

Sistem operasional restoran multi-cabang take-away berbasis WhatsApp, dibangun di atas bot Roscik. Dokumen ini
menjelaskan apa yang **sudah ada**, bukan seluruh isi PRD. Diagram alurnya ada di [ALUR-TES.md](ALUR-TES.md).

**Status (8 Desember 2026):** prototipe untuk demo dan uji coba satu cabang. Lulus tes otomatis. Fitur stok, biaya,
kiriman, laba rugi, dan AI untuk owner **belum diuji di lapangan**. Resep, harga bahan, dan data outlet masih contoh.

## 1. Tujuan

Owner bisa melihat modal bahan dan biaya tiap cabang tanpa menunggu rekap manual: pesanan masuk lewat WhatsApp atau
kasir, bahan terpotong dari resep, biaya dilaporkan dari cabang, lalu laba rugi terhitung sendiri.

## 2. Pemakai

| Peran | Lewat apa | Yang dikerjakan |
| --- | --- | --- |
| Customer | WhatsApp (satu nomor untuk semua cabang) | Pesan, bayar, ambil, beri penilaian, komplain |
| Kasir dan dapur | Web `/s/<kode>`, PIN 6 angka per outlet | Jual langsung, konfirmasi bayar, antrean dapur, tandai habis, stok bahan, terima kiriman |
| Manager cabang | WhatsApp dari nomor yang didaftarkan | Buka/tutup, konfirmasi bayar, lapor biaya, cek bahan menipis |
| Owner / pusat | Web (satu password) dan WhatsApp | Pantau, setujui biaya, kirim bahan, atur outlet, resep, dan harga bahan |

Peran investor tidak dibuat.

## 3. Fitur

### Pemesanan dan pembayaran
- Pre-order lewat WhatsApp, dengan AI yang memahami ketikan bebas. Kalau AI mati, otomatis memakai menu bernomor.
- Pajak 10% ditambahkan di atas harga menu.
- Bayar QRIS (nominal terisi otomatis) atau cash di kasir.
- **Uang masuk selalu dicek manusia.** Bukti bayar atau pengakuan customer tidak mengubah status.
- Pengingat otomatis ke manager untuk pesanan yang terlambat ditangani, lalu naik ke pusat.

### Kasir dan dapur
- Penjualan langsung masuk antrean, stok, dan laporan yang sama dengan pre-order.
- Butuh internet; tidak ada mode offline dan tidak ada cetak struk.

### Biaya cabang
- Manager mengirim foto nota lewat WhatsApp, memilih kategori, mengisi nominal dan keterangan.
- Owner menyetujui atau menolak. Gaji dan sewa diisi owner.
- Hanya yang disetujui yang dihitung. Foto nota tidak dibaca otomatis.

### Stok bahan
- Bahan terpotong dari resep satu tingkat saat pesanan lunas.
- Kru mencatat hitungan sisa, barang datang, dan bahan terbuang (wajib foto).
- Selisih antara hitungan dan catatan dilaporkan ke pusat.
- Daftar bahan menipis dikirim tiap pagi.

### Kiriman dapur pusat
- Owner mencatat bahan olahan yang dikirim; cabang menghitung ulang saat menerima.
- Selisih dilaporkan ke pusat. Produksi dan stok di dapur pusat sendiri tidak dicatat.

### Laba rugi, AI, dan laporan
- Laba rugi bulanan per cabang dan gabungan.
- **Tanya AI** di web: menjawab pertanyaan dari data, tidak bisa mengubah apa pun.
- **Asisten owner** di WhatsApp pusat: konsultan yang sama, dengan tool untuk membaca data rinci dan mengusulkan
  tindakan (setuju atau tolak biaya, balas dan tutup komplain). Tindakan baru jalan kalau owner membalas `ya <kode>`;
  AI tidak pernah mengubah data sendiri. Ia juga punya modul keahlian (akuntansi, marketing, bisnis, laporan) dan bisa
  mengirim file laporan NotebookLM ke owner; hasil analisisnya laporan manajemen, bukan laporan keuangan atau pajak resmi.
- **Laporan untuk NotebookLM**: file ringkasan harian, mingguan, bulanan, dan triwulan, dikirim otomatis ke pusat.
  Mengunggahnya ke NotebookLM bisa manual, atau lewat perintah `notebooklm harian` dan usulan asisten (opsional, akun
  Google pribadi owner); membuat videonya tetap dikerjakan owner di NotebookLM.

### Pemantauan
Dashboard, perbandingan cabang, transaksi, chat customer, analitik jam dan menu, komplain, dan penilaian.

## 4. Cara angka dihitung

```
Laba kotor  = penjualan − modal bahan terpakai − bahan terbuang − selisih stok − selisih kiriman
Laba bersih = laba kotor − biaya operasional yang disetujui
```

- Penjualan **tanpa pajak**, dihitung di hari pesanan diambil. Omzet di dashboard memakai total **dengan pajak** dan
  tanggal pesan, jadi kedua angka itu memang berbeda.
- Belanja bahan tidak dikurangkan lagi, karena modalnya sudah dihitung saat bahan terpakai.
- Harga bahan memakai rata-rata dari pembelian.
- Ini alat pantau, **bukan pembukuan akuntansi** dan bukan dasar pelaporan pajak.

## 5. Data yang keluar ke pihak ketiga

| Ke mana | Isinya |
| --- | --- |
| WhatsApp | Semua percakapan dan pesan sistem |
| Penyedia AI, untuk chat customer | Isi chat 6 jam terakhir, nama, keranjang, status pesanan, menu, outlet. Nomor telepon tidak dikirim, kecuali diketik di chat |
| Penyedia AI, untuk ketikan manager | Ketikan manager, daftar menu dan outlet |
| Penyedia AI, untuk Tanya AI dan asisten owner | Angka penjualan dan **keuangan**, biaya beserta keterangannya, stok, komplain, ulasan, termasuk hasil tool yang diminta asisten. Nama dan nomor customer tidak dikirim, kecuali yang tertulis di dalam teks komplain atau keterangan |
| Claude (hanya kalau `ASISTEN_PENYEDIA=claude`), untuk asisten owner di WhatsApp pusat | Sama dengan baris Tanya AI di atas, lewat Claude Code yang berjalan di server ini. Alat yang dipakainya hanya alat C-BOS; ia tidak bisa membaca berkas atau menjalankan perintah di server |
| NotebookLM, kalau diunggah owner sendiri | Isi file laporan |
| Google (hanya kalau `NOTEBOOKLM_*` diisi), untuk unggah laporan ke NotebookLM | Isi file laporan yang diunggah dan nama berkasnya, ke notebook di akun Google pribadi owner. Izin masuknya (refresh token) ada di `runtime/notebooklm.json` di server. Sumber di NotebookLM belum bisa dihapus lewat sistem |

AI bersifat opsional; tanpa kunci AI, fitur pemesanan, kasir, stok, biaya, dan laba rugi tetap jalan.

## 6. Keputusan yang masih perlu disetujui

| Hal | Yang berlaku sekarang |
| --- | --- |
| Selisih kiriman dapur pusat | Dibebankan ke laba rugi cabang tujuan |
| Bahan menipis tanpa batas minimum | Sisa kurang dari kira-kira 2 hari pemakaian |
| Pencatat kiriman | Hanya dari web owner; staf dapur pusat belum punya layar sendiri |
| Laporan otomatis | Aktif: harian 22.30, mingguan Senin 06.00, bulanan tanggal 1, triwulan |
| Menu dan harga | Sama di semua cabang |

## 7. Yang belum dibuat

- Jurnal akuntansi dan rekonsiliasi
- DM Instagram, pengelolaan konten, iklan, dan pelacakan iklan ke Meta
- Poin, segmentasi pelanggan, dan kampanye
- Payment gateway (lunas otomatis) dan format ekspor pajak daerah
- WhatsApp API resmi dan satu nomor per cabang
- Kasir offline, printer struk, jadwal shift
- Resep bertingkat, tanggal kedaluwarsa (FEFO), usulan pembelian otomatis, work order dapur pusat
- Investor dan bagi hasil
- Akun web per orang

## 8. Yang dibutuhkan dari resto sebelum dipakai sungguhan

1. Daftar bahan, takaran per menu, dan harga beli. Tanpa ini modal dan laba tidak bisa dipercaya.
2. Data cabang: alamat, link peta, nomor manager.
3. Gambar QRIS asli tiap cabang.
4. Nomor WhatsApp khusus untuk bot, dan nomor pusat.
5. Biaya rutin per cabang (gaji, sewa).
6. Server dengan HTTPS, supaya layar outlet bisa dibuka dari HP.

## 9. Risiko

- WhatsApp tersambung lewat pustaka **tidak resmi** (Baileys), jadi nomor bisa diblokir. Untuk banyak cabang perlu API resmi.
- QRIS bernominal bukan jalur resmi penyedia QRIS dan tidak memberi tahu apakah uangnya masuk.
- Akurasi stok dan laba bergantung pada kedisiplinan kru menghitung dan mencatat.

## 10. Teknis singkat

Node.js 22, SQLite (satu file di `runtime/`), web tanpa framework, satu proses. Satu instalasi untuk satu bisnis
dengan banyak cabang (bukan multi-klien). Cara menjalankan di [README](../README.md), pemasangan di server di
[DEPLOY.md](DEPLOY.md).
