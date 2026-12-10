# Demo Banjoemas di laptop (data sebulan)

Untuk mencoba back office Banjoemas (dashboard, stok, laba rugi, Tanya AI) dengan data satu bulan, tanpa menunggu
pesanan sungguhan dan tanpa menyentuh database yang dipakai bot.

```mermaid
flowchart LR
    A["data_demo.js<br/>(harga-petani-pos)"] --> B[("resto-bot-demo.db<br/>penjualan Kang Bawor")]
    B -->|ditarik| C["npm run demo-banjoemas<br/>(roscik-bot)"]
    C --> D[("runtime/banjoemas-demo.db<br/>+ resep, stok, biaya")]
    D --> E["npm run banjoemas-web<br/>web + simulator WhatsApp"]
```

## Langkah (PowerShell)

1. Penjualan Kang Bawor, 30 hari terakhir sampai sekarang:

```powershell
cd "D:\TUGAS 3.0\Harga Petani\harga-petani-pos"
npm run demo-isi
```

2. Back office Banjoemas: menarik penjualan itu, lalu mengisi resep, stok, dan biaya:

```powershell
cd "D:\TUGAS 3.0\Harga Petani\roscik-bot"
npm run demo-banjoemas
```

3. Jalankan webnya (sekaligus simulator WhatsApp di terminal yang sama):

```powershell
npm run banjoemas-web
```

Buka `http://localhost:3100`, password `demo-roscik-123`. Berhenti dengan `/keluar` di terminal itu.

## Tanya AI

Tombol Tanya AI (pojok kanan bawah web) dan obrolan WhatsApp pusat butuh key AI. Buat berkas `.env` di folder roscik-bot
(contoh: `.env.example`) dan isi minimal:

```
AI_KONSUL_API_KEY=isi_key_deepseek
```

Tanpa key, webnya tetap jalan, hanya tombol Tanya AI yang tidak muncul. Isi ringkasan angka (bukan nama atau nomor customer)
dikirim ke penyedia AI di setiap pertanyaan, seperti pemakaian biasa.

Mencoba obrolan owner di terminal simulator: ketik `/p` (jadi pusat), lalu tulis pertanyaan apa saja, misalnya:

- `gimana penjualan sebulan ini?`
- `hari apa dan jam berapa yang paling ramai?`
- `menu apa yang paling laku, dan yang kurang laku?`
- `kalau aku naikin harga kopi 10 ribu, aman nggak?`
- `bulan depan enaknya fokus ke apa?`

Perintah tetap jalan lewat `/p`: `omzet`, `menipis`, `biaya`, `setuju <nomor biaya>`, `laporan bulanan`.

## Isi datanya

| Bagian | Isi |
| --- | --- |
| Penjualan | Sekitar 1.300 pesanan lunas selama 30 hari: ramai di akhir pekan dan jam makan, tren naik pelan, satu hari hujan (turun), satu hari acara (naik) |
| Cerita yang sengaja ada | Satu hari hujan (omzet turun) dan satu hari acara (naik), refund karena menu habis sesudah bayar, 3 tunggakan open bill. Penilaian tamu turun di akhir pekan minggu ketiga karena dapur kewalahan, dan komplain "makanan belum datang" menumpuk di hari yang sama |
| Penilaian dan komplain | Sekitar 790 penilaian (kurang lebih 90 persen recommended, alasan tidak recommended dari daftar tetap) dan sekitar 25 komplain berisi nomor meja dan pesanannya, satu masih terbuka. Dibaca di halaman Komplain dan Rekomendasi (hanya dibaca) |
| Resep dan bahan | 31 bahan dan resep untuk semua menu, ditandai **contoh** (modal sekitar 22 sampai 40 persen harga jual) |
| Stok | Hitungan awal, belanja tiap tiga hari, sedikit bahan terbuang, dua kali hitung ulang dengan selisih kecil, tiga bahan menipis |
| Biaya | Sewa, gaji, listrik, air, gas, kebersihan, lainnya, dan belanja bahan; dua biaya menunggu persetujuan, satu ditolak |

Semua angka karangan untuk demo, bukan kondisi sebenarnya Banjoemas. Resep dan harga bahan perlu diganti angka asli
sebelum laba dan modal dipercaya.

## Mengulang dan mengubah

- Jalankan ulang langkah 1 dan 2 kapan saja; database demo dibuat dari nol dan tanggalnya ikut maju sampai hari ini.
- `node data_demo.js --hari=45 --benih=3` di folder harga-petani-pos: lebih panjang, atau pola acak lain
  (benih sama menghasilkan data yang sama).
- Sumber lain: `npm run demo-banjoemas -- --sumber=D:\lain.db`.
- Hanya `resto-bot-demo.db` dan `runtime/banjoemas-demo.db` yang ditulis. `resto-bot.db` dan `runtime/roscik.db`
  tidak tersentuh, dan skrip menolak menimpanya.
- Jangan menjalankan bot Kang Bawor yang tersambung ke WhatsApp asli di atas `resto-bot-demo.db`.
