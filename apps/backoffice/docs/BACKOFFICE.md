# Back office saja (mode kantor)

Untuk resto yang pemesanannya sudah ditangani bot lain (mis. bot dine-in dengan skema Kang Bawor). Kodenya ada di
`apps/backoffice` pada repo C-BOS, di samping bot di `apps/bot-banjoemas`, tetapi **dijalankan terpisah**: `.env`,
database, web, dan proses PM2 sendiri. Data antar resto tidak bercampur.

```mermaid
flowchart LR
    C["Customer"] --> B["Bot pemesanan<br/>(tidak diubah)"]
    B --> D[("database bot")]
    D -->|dibaca tiap menit| K["Back office<br/>MODE=kantor"]
    K -.->|daftar kasir dan dapur| D
    M["Manager: biaya, menipis"] --> K
    S["Kru: stok di web /s/KODE"] --> K
    K --> O["Owner: web dan WhatsApp"]
```

## Yang aktif dan tidak

| Aktif | Tidak ada di mode kantor |
| --- | --- |
| Dashboard, transaksi, analitik | Chat customer |
| Stok bahan dan resep | Antrean dapur dan kasir |
| Biaya (manager lewat WhatsApp) | Kiriman dapur pusat (menunya disembunyikan) |
| Laba rugi, Tanya AI, laporan | Balasan ke customer (chat mereka diabaikan) |
| Komplain dan rekomendasi (hanya dibaca) | |

## Komplain dan rekomendasi

Dua halaman ini isinya salinan dari bot pemesanan, jadi hanya untuk dibaca:

- **Rekomendasi**: penilaian "recommended / tidak" dari tamu sesudah makan, beserta alasannya kalau tidak. Tiap
  penilaian ditempelkan ke pesanan lunas milik tamu itu di kunjungan yang sama (yang terakhir dibayar); penilaian
  tanpa pesanan lunas yang cocok dilewati. Ada juga di dashboard dan halaman cabang.
- **Komplain**: pesan urgent yang diteruskan bot ke kasir (komplain, alergi, hal mendesak), lengkap dengan nomor meja
  dan pesanannya. Terbuka sampai kasir menutupnya di bot pemesanan (`selesai <nomor>`). Balas dan tutup dari sini
  sengaja tidak ada: nomor customer tidak disalin, dan yang bicara dengan tamu adalah kasir.

**Manager (kepala cabang) menangani komplain lewat WhatsApp**, di bot pemesanan, bukan di sini. Daftarkan nomornya di
Data outlet > kotak Manager. Laporan penanganannya (apa yang sudah dilakukan, atau permintaan tamu yang menunggu
keputusan owner) tampil di kartu komplain sebagai "Laporan manager", dan dikirim ke WhatsApp nomor pusat (owner) yang
diatur di web ini. Tidak ada yang perlu diisi di `.env` bot pemesanan; syaratnya bridge antar keduanya aktif.

Komplain hanya tercatat isinya oleh bot pemesanan versi yang menyimpan tabel `komplain_customer`; komplain sebelum
versi itu dipasang tidak muncul. Bot pemesanan yang lebih lama tetap bisa dipakai, hanya halaman komplainnya kosong.

## Batasan penjualan yang ditarik

- Hanya pesanan yang **ditandai lunas di bot pemesanan**. Yang dicatat waiter di luar bot (mis. langsung di POS)
  tidak terhitung, jadi omzet dan modal bisa lebih kecil dari kenyataan.
- Dihitung pada hari dibayar (WIB), termasuk yang dibayar lewat tengah malam.
- Item yang dibatalkan sesudah lunas ikut dikoreksi sampai 7 hari.
- Cara bayar (tunai atau QRIS) tidak dicatat di sumbernya, jadi ditulis "Waiter".
- Pilihan seperti panas/dingin tidak memengaruhi resep.
- Nama dan nomor customer tidak disalin, hanya nomor meja.
- Penjualan hanya dibaca. Satu-satunya yang ditulis ke database bot pemesanan adalah daftar kasir dan dapur
  (tabel `operators`), dari kotak Kasir & Dapur di Web > Data outlet. Kalau daftar itu sempat diubah orang lain
  sesudah halamannya dibuka, simpanan ditolak: muat ulang halamannya lalu ulangi.

## Coba di laptop

```powershell
cd apps\backoffice
node alat/impor_menu.js "..\bot-banjoemas" data-banjoemas BNJ
$env:DATA_DIR="data-banjoemas"; $env:MODE="kantor"; $env:SUMBER_PENJUALAN="..\bot-banjoemas\resto-bot.db"
node src/sim.js --web
```

Ketik `/tugas` untuk menarik penjualan. Kalau database bot di laptop belum punya pesanan lunas, angkanya kosong.
Sesudah selesai, tutup terminal itu supaya pengaturan tadi tidak terbawa.

## Pasang di VPS

Langkahnya ada di [PASANG-VPS.md](../../../docs/PASANG-VPS.md) (pasang pertama, pembaruan, pindah dari clone lama);
HTTPS dan reverse proxy di [DEPLOY.md](DEPLOY.md). Bot pemesanan dan back office satu repo dan satu folder, jadi
bot-nya ada di `../bot-banjoemas`. Ringkasnya:

```bash
cd ~/cbos/apps/backoffice
node alat/impor_menu.js ../bot-banjoemas data-banjoemas BNJ
cp .env.example .env && chmod 600 .env && nano .env
```

```
MODE=kantor
DATA_DIR=data-banjoemas
SUMBER_PENJUALAN=../bot-banjoemas/resto-bot.db
KASIR=BNJ:08xxxxxxxxxx
PUSAT=08xxxxxxxxxx
WEB_PASSWORD=...
WEB_PORT=3101
JAM_BUKA=10:00
LAST_ORDER=23:30
JAM_TUTUP=23:59
```

```bash
cd ~/cbos && pm2 start ecosystem.config.js --only cbos-banjoemas
pm2 logs cbos-banjoemas --raw    # tanpa bridge: scan QR dengan nomor internal, lalu Ctrl+C
pm2 save
```

- Tanpa bridge, pakai **nomor WhatsApp sendiri**, bukan nomor yang dipakai bot pemesanan. Untuk satu nomor saja,
  lihat [Satu nomor bersama bot pemesanan](#satu-nomor-bersama-bot-pemesanan-bridge).
- User Linux-nya harus bisa membaca dan menulis database bot pemesanan, file `-wal` dan `-shm`-nya, dan foldernya
  (kotak Kasir & Dapur menulis ke sana). Paling mudah: jalankan dengan user yang sama dengan bot pemesanan.
- `data-banjoemas/` tidak ikut git. Sesudah menu berubah, jalankan lagi `impor_menu.js` lalu `pm2 restart cbos-banjoemas`;
  resep yang sudah diisi tetap menempel.

## Satu nomor bersama bot pemesanan (bridge)

Opsional. Back office memakai WhatsApp bot pemesanan lewat HTTP lokal di VPS, jadi tidak perlu nomor kedua dan
tidak ada scan QR. Bot pemesanan meneruskan chat dari nomor manager dan pusat ke back office; chat customer tetap
dilayani bot pemesanan.

`.env` back office:

```
WA_BRIDGE_URL=http://127.0.0.1:3199
WA_BRIDGE_SECRET=token_acak_minimal_10_karakter
WEB_PASSWORD=...
```

`.env` bot pemesanan, lalu restart bot itu:

```
BRIDGE_PORT=3199
BRIDGE_BACKOFFICE_URL=http://127.0.0.1:3101
BRIDGE_SECRET=token_yang_sama_dengan_WA_BRIDGE_SECRET
```

- `WEB_PASSWORD` wajib diisi: chat masuk diterima lewat web back office. Kalau kosong, log back office memberi
  peringatan dan biaya, omzet, setuju, dan perintah lain dari manager/pusat tidak sampai.
- `BRIDGE_BACKOFFICE_URL` langsung ke `127.0.0.1` dan `WEB_PORT` back office, bukan lewat domain atau proxy.
- Tutup `/_bridge/` di reverse proxy (contoh Caddy dan Nginx di [DEPLOY.md](DEPLOY.md#4-membuka-web-pusat)).
  Back office juga menolak permintaan bridge yang membawa header proxy, dan mengunci bridge 15 menit sesudah 10
  kali secret salah.
- Kalau ada yang tidak cocok, log bot pemesanan menyebut sebabnya: secret beda, alamat salah, atau back office versi
  lama.
- Bot pemesanan mengambil daftar nomor manager dan pusat dari back office tiap menit. Sesudah daftar itu ada, chat
  customer tidak lagi dikirim ke back office. Selama daftar belum ada (mis. back office versi lama), semua chat
  ditanyakan dulu ke back office seperti sebelumnya.
- Kalau back office mati, chat customer tetap dilayani. Nomor manager/pusat yang bukan kasir bot pemesanan dapat
  kabar bahwa pesannya belum diproses, paling sering sekali per 10 menit per nomor.

### Nomor yang merangkap kasir di bot pemesanan

Perintah yang dikenali bot pemesanan tetap dijawab bot pemesanan. Jadi untuk nomor pusat yang juga kasir:

| Ketik | Dijawab |
| --- | --- |
| `rekap`, `rekap kemarin`, `bantuan` | Bot pemesanan |
| `omzet`, `omzet <kode outlet>`, `bantuan kantor` | Back office |
| `biaya`, `menipis`, `laporan`, `setuju`, `tolak`, `komplain` | Back office |

Manager yang juga kasir: `biaya` dan `menipis` ke back office. Selama mengisi biaya, isian ke back office, kecuali
perintah bot pemesanan seperti `lunas meja 5` atau `rekap kemarin`.

### Urutan pasang

Back office dulu, lalu bot pemesanan, supaya bot pemesanan langsung mendapat daftar nomor. Urutan sebaliknya juga
aman: bot pemesanan versi baru tetap jalan dengan back office versi lama, hanya pemilahan chat-nya memakai cara lama.

## Sesudah menyala

1. Web > Data outlet: cek data, buat PIN layar outlet.
2. Web > Stok bahan > Resep dan harga bahan: isi bahan dan takaran. Mulai dari menu terlaris.
3. Layar outlet `/s/BNJ`: hitung sisa bahan sebagai stok awal.
4. Manager coba kirim `biaya` ke nomor internal.
5. Cocokkan omzet satu hari dengan catatan kasir resto, supaya ketahuan seberapa banyak penjualan yang tidak lewat bot.
