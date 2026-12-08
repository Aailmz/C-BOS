# Back office saja (mode kantor)

Untuk resto yang pemesanannya sudah ditangani bot lain (mis. bot dine-in dengan skema Kang Bawor). Kodenya sama
dengan bot ini, tetapi **dipasang terpisah**: folder, `.env`, database, nomor WhatsApp, web, dan proses PM2 sendiri.
Data antar resto tidak bercampur.

```mermaid
flowchart LR
    C["Customer"] --> B["Bot pemesanan<br/>(tidak diubah)"]
    B --> D[("database bot")]
    D -->|dibaca tiap menit| K["Back office<br/>MODE=kantor"]
    M["Manager: biaya, menipis"] --> K
    S["Kru: stok di web /s/KODE"] --> K
    K --> O["Owner: web dan WhatsApp"]
```

## Yang aktif dan tidak

| Aktif | Tidak ada di mode kantor |
| --- | --- |
| Dashboard, transaksi, analitik | Chat customer, komplain, penilaian |
| Stok bahan dan resep | Antrean dapur dan kasir |
| Biaya (manager lewat WhatsApp) | Kiriman dapur pusat (menunya disembunyikan) |
| Laba rugi, Tanya AI, laporan | Balasan ke customer (chat mereka diabaikan) |

## Batasan penjualan yang ditarik

- Hanya pesanan yang **ditandai lunas di bot pemesanan**. Yang dicatat waiter di luar bot (mis. langsung di POS)
  tidak terhitung, jadi omzet dan modal bisa lebih kecil dari kenyataan.
- Dihitung pada hari dibayar (WIB), termasuk yang dibayar lewat tengah malam.
- Item yang dibatalkan sesudah lunas ikut dikoreksi sampai 7 hari.
- Cara bayar (tunai atau QRIS) tidak dicatat di sumbernya, jadi ditulis "Waiter".
- Pilihan seperti panas/dingin tidak memengaruhi resep.
- Nama dan nomor customer tidak disalin, hanya nomor meja.
- Database bot pemesanan hanya dibaca.

## Coba di laptop

```powershell
node alat/impor_menu.js "..\harga-petani-pos" data-banjoemas BNJ
$env:DATA_DIR="data-banjoemas"; $env:MODE="kantor"; $env:SUMBER_PENJUALAN="..\harga-petani-pos\resto-bot.db"
node src/sim.js --web
```

Ketik `/tugas` untuk menarik penjualan. Kalau database bot di laptop belum punya pesanan lunas, angkanya kosong.
Sesudah selesai, tutup terminal itu supaya pengaturan tadi tidak terbawa.

## Pasang di VPS

Sama dengan [DEPLOY.md](DEPLOY.md) (periksa RAM dulu, ambil kode, HTTPS, backup), dengan beda berikut. Contoh untuk
Banjoemas; ganti `/jalur/bot-pemesanan` dengan folder bot yang sedang jalan.

```bash
git clone git@github.com:Aailmz/Roscik-PoS.git ~/cbos-banjoemas
cd ~/cbos-banjoemas && npm ci --omit=dev
node alat/impor_menu.js /jalur/bot-pemesanan data-banjoemas BNJ
cp .env.example .env && chmod 600 .env && nano .env
```

```
MODE=kantor
DATA_DIR=data-banjoemas
SUMBER_PENJUALAN=/jalur/bot-pemesanan/resto-bot.db
KASIR=BNJ:08xxxxxxxxxx
PUSAT=08xxxxxxxxxx
WEB_PASSWORD=...
WEB_PORT=3101
JAM_BUKA=10:00
LAST_ORDER=23:30
JAM_TUTUP=23:59
```

```bash
NAMA_PM2=cbos-banjoemas pm2 start ecosystem.config.js
pm2 logs cbos-banjoemas --raw    # scan QR dengan nomor internal, lalu Ctrl+C
pm2 save
```

- Pakai **nomor WhatsApp sendiri**, bukan nomor yang dipakai bot pemesanan.
- User Linux-nya harus bisa membaca database bot pemesanan.
- `data-banjoemas/` tidak ikut git. Sesudah menu berubah, jalankan lagi `impor_menu.js` lalu `pm2 restart cbos-banjoemas`;
  resep yang sudah diisi tetap menempel.

## Sesudah menyala

1. Web > Data outlet: cek data, buat PIN layar outlet.
2. Web > Stok bahan > Resep dan harga bahan: isi bahan dan takaran. Mulai dari menu terlaris.
3. Layar outlet `/s/BNJ`: hitung sisa bahan sebagai stok awal.
4. Manager coba kirim `biaya` ke nomor internal.
5. Cocokkan omzet satu hari dengan catatan kasir resto, supaya ketahuan seberapa banyak penjualan yang tidak lewat bot.
