# Roscik PoS: bot pre-order WhatsApp (prototype)

Customer pre-order lewat WhatsApp, bayar QR statis, lalu ambil di outlet. Satu nomor untuk semua outlet.
Kasir bekerja lewat WhatsApp, kantor pusat memantau outlet dan menerima komplain.

> Status: **prototype**. Menu dan harga sudah diisi dari halaman order Roscik. Outlet di `data/outlet.json` masih **dummy**.

## Menjalankan

Butuh Node.js 20 ke atas.

```bash
npm install
npm test        # semua tes otomatis
npm run sim     # coba semua alur di terminal, tanpa WhatsApp
```

Dengan WhatsApp:

1. Salin `.env.example` menjadi `.env`, isi `KASIR` dan `PUSAT`.
2. Taruh gambar QR per outlet di `data/qr/<KODE>.png` (atau `.jpg`).
3. `npm start`, lalu scan QR dengan WhatsApp **nomor tes** (bukan nomor yang akan dipakai resmi).
4. Dari nomor kasir kirim `buka`, lalu chat dari nomor customer.

Nomor kasir dan pusat tidak bisa dipakai sebagai customer.

## Alur

**Customer:** nama, pilih outlet, paket / ala carte, kelompok menu, rasa ayam, saus & snack, minum, jam ambil, ringkasan, bayar, kirim bukti,
tunggu kasir, ambil, rating.
Bisa diketik kapan saja: `batal`, `kembali`, `ulang`, `status`, `bantuan` (ke kasir), `komplain` (ke pusat).

**Kasir:** `buka`, `tutup`, `pesanan`, `lihat 12`, `lunas 12`, `siap 12`, `diambil 12`, `batal 12 <alasan>`,
`refund 12`, `habis <kode>`, `ada <kode>`, `stok`, `menu`, `balas 12 <pesan>`, `pindah 12 <outlet>`,
`terima <outlet> 12`, `tolak <outlet> 12`.

**Pusat:** `rekap`, `rekap <outlet>`, `komplain`, `balas <no> <pesan>`, `selesai <no>`.

## Aturan yang dipegang kode

- Pesanan hanya menjadi lunas lewat perintah `lunas` dari kasir outlet tersebut. Foto bukti atau pengakuan
  customer tidak mengubah status.
- Satu customer hanya boleh punya satu pesanan yang belum dibayar.
- Belum dibayar dan tanpa bukti: kedaluwarsa setelah `BATAS_BAYAR_MENIT`. Dengan bukti: kasir diingatkan,
  lalu dinaikkan ke pusat.
- Sudah ada pembayaran: bot tidak membatalkan atau menjanjikan refund sendiri.
- Outlet hanya menerima pesanan setelah kasir `buka` pada hari itu dan masih dalam jam terima pesanan.
- Perubahan data dan pesan keluar disimpan dalam satu transaksi (outbox), pesan masuk dobel diabaikan.

## AI

Opsional dan mati secara bawaan. Kalau `AI_*` di `.env` diisi, AI hanya dipakai saat customer mengetik bebas di
langkah memilih menu: ia mengembalikan kode item dan jumlah, divalidasi kode, lalu **harus disetujui customer**.
AI tidak menulis balasan, tidak menentukan harga, dan tidak mengubah status. Yang dikirim ke penyedia AI hanya
teks ketikan itu dan daftar menu (tanpa nama atau nomor customer, kecuali customer sendiri menulisnya).

## Data

- `data/menu.json`: menu dan harga (seragam untuk semua outlet). `pajak_persen` 0 berarti harga sudah termasuk pajak;
  kalau ternyata belum, isi persennya. `grup` mengelompokkan daftar panjang, `pilihan` ditanyakan ke customer
  (misalnya rasa ayam), `keterangan_grup` tampil di atas daftar.
- `data/outlet.json`: outlet. `lat`/`lng` dipakai untuk pencarian dari share lokasi.
- Ubah `"dummy": true` menjadi `false` setelah diisi data asli. Perubahan data berlaku setelah bot dijalankan ulang.
- Database SQLite di `runtime/`, berisi data customer. Jangan di-commit.

## Struktur

```
src/app.js          router peran, antrean per pengirim, transaksi
src/alur/           percakapan customer, perintah kasir, perintah pusat
src/toko.js         aturan bisnis dan akses data
src/wa.js           satu-satunya bagian yang tahu Baileys
src/kirim.js        pengirim outbox dengan percobaan ulang
src/tugas.js        tugas berkala (kedaluwarsa, pengingat)
```

## Asumsi sementara (perlu dikonfirmasi)

Bayar QR di muka, pre-order hari yang sama, menu dan harga seragam, disiapkan setelah lunas, refund manual,
jam 10.00-22.00 dengan pesanan terakhir 21.30, harga sudah termasuk pajak.

Tentang menu, yang juga perlu dicek:

- Harga diambil dari halaman order delivery. Pastikan sama dengan harga ambil di outlet.
- Pilihan rasa Original/Western dipasang di ayam, Paket Mantap, Trio, Combo, dan Makmur; tidak di ricebox dan hampers.
- Keterangan jenis nasi per nomor paket disimpulkan dari foto menu.
- Minuman bawaan paket "Plus" belum bisa dipilih customer.
- Belum ada menu snack.

## Belum ada

Integrasi POS, panel web pusat, QRIS dinamis, WhatsApp API resmi, stiker, DM Instagram, Roscik Poin, big order.
Rekap pusat hanya menghitung pesanan lewat WhatsApp, bukan seluruh penjualan outlet.

Baileys bukan API resmi WhatsApp, jadi nomor bisa diblokir. Untuk rollout banyak outlet gunakan API resmi.
