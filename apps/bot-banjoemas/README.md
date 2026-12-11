# Kang Bawor

Bot WhatsApp pemesanan dine-in. Customer memesan dan membayar lewat chat; kasir dan dapur mengonfirmasi lewat
WhatsApp. Back office C-BOS (`apps/backoffice` di repo yang sama, `MODE=kantor`) berjalan sebagai proses terpisah dan menarik
penjualan dari database bot ini.

## Pasang di VPS

Satu repo (C-BOS) berisi bot ini dan back office; panduan lengkap, termasuk pembaruan dan pindah dari clone lama, ada di
[docs/PASANG-VPS.md](../../docs/PASANG-VPS.md). Bagian bot saja:

Butuh Node 22, PM2, dan satu nomor WhatsApp untuk bot. Folder `data_menu/` (menu, info resto, halaman menu) tidak ikut
git: salin dari laptop. Yang tidak ada di sana diambil dari `data_default/`.

```bash
git clone https://github.com/Aailmz/C-BOS.git ~/cbos
cd ~/cbos && npm ci --omit=dev
cd apps/bot-banjoemas
cp .env.example .env && chmod 600 .env && nano .env
node seed.js                          # isi menu dari data_menu/menu.json
cd ~/cbos && pm2 start ecosystem.config.js --only kang-bawor
pm2 logs kang-bawor --raw             # scan QR, atau ketik kode pairing kalau PAIRING_NUMBER diisi; lalu Ctrl+C
pm2 save
```

Proses PM2 bernama `kang-bawor` dan dijalankan dari folder bot ini (diatur di `ecosystem.config.js` di akar repo).
Sesudah `data_menu/menu.json` berubah, jalankan lagi `node seed.js` di folder ini lalu `pm2 restart kang-bawor`.

## Isi `.env`

| Nama | Untuk |
| --- | --- |
| `AI_API_KEY`, `AI_BASE_URL`, `AI_MODEL` | Model AI yang membaca chat |
| `OPERATOR_JID` | JID WhatsApp kasir pertama. Hanya dipakai selama belum ada kasir sama sekali; sesudah itu daftar kasir dan dapur diatur dari WhatsApp atau back office |
| `RESTO_NOMOR_OFFICIAL` | Nomor resto untuk reservasi di atas 30 pax |
| `BOOKING_DP_BANK`, `BOOKING_DP_REKENING`, `BOOKING_DP_ATAS_NAMA` | Rekening DP reservasi 11-30 pax |
| `PAIRING_NUMBER` | Nomor bot untuk tautan pakai kode pairing. Kosong = pakai QR |
| `BRIDGE_PORT`, `BRIDGE_BACKOFFICE_URL`, `BRIDGE_SECRET` | Opsional, lihat [Satu nomor bersama back office](#satu-nomor-bersama-back-office-bridge) |
| `BATAS_PESAN_5_MENIT`, `BATAS_PESAN_HARIAN` | Opsional, lihat [Batas pesan per nomor](#batas-pesan-per-nomor) |
| `STIKER_AKTIF` | Opsional. Stiker Kang Bawor (sapaan, menu, terima kasih) bawaannya aktif, isi `false` untuk mematikan. Berkasnya di `images/stiker/` |

`.env` berisi kunci AI dan rekening: isi langsung di VPS, jangan lewat git atau chat.

## Satu nomor bersama back office (bridge)

Opsional. Back office memakai nomor WhatsApp bot ini, jadi manager dan owner cukup chat ke satu nomor. Chat dari
nomor manager dan pusat diteruskan ke back office; chat customer tetap dilayani di sini.

```
BRIDGE_PORT=3199
BRIDGE_BACKOFFICE_URL=http://127.0.0.1:3101
BRIDGE_SECRET=token_acak_minimal_10_karakter
```

- `BRIDGE_SECRET` sama dengan `WA_BRIDGE_SECRET` di back office. `BRIDGE_PORT` sama dengan port di `WA_BRIDGE_URL`
  back office.
- `BRIDGE_BACKOFFICE_URL` langsung ke `127.0.0.1` dan `WEB_PORT` back office, bukan lewat domain atau proxy.
- Kalau tidak tersambung, log bot ini menyebut sebabnya (secret beda, alamat salah, back office versi lama).
- Nomor yang merangkap kasir di sini dan owner di back office: `rekap` dijawab bot ini, `omzet` dan `bantuan kantor`
  dijawab back office.

Penjelasan lengkap ada di `docs/BACKOFFICE.md` repo back office.

## Manager (kepala cabang)

Peran ketiga selain kasir dan dapur. Didaftarkan dari Data outlet di back office (kotak Manager) atau lewat operator
utama (`tambah_operator`, peran `manager`). Manager:

- menerima **komplain urgent** (bukan tiket pesanan, bukan perintah kasir); kasir tetap menerimanya juga;
- ngobrol bebas dengan asisten khusus komplain: melihat komplain, membaca chat tamu, menulis dan mengirim pesan ke
  tamu sebagai kepala cabang, lalu menutup komplain;
- tidak boleh menjanjikan ganti rugi, diskon, atau gratis. Permintaan seperti itu dilaporkan ke owner
  (nomor pusat di back office, dibawa lewat bridge, jadi tidak ada yang perlu diisi di sini), dan laporannya menempel di komplain yang terbaca di back office;
- dibalas lewat chat yang sama saat tamu menjawab, selama bot dinonaktifkan untuk tamu itu.

Nomor yang merangkap manager di back office tetap bisa mengetik `biaya` dan `menipis` seperti biasa.

## Batas pesan per nomor

Supaya satu nomor yang membanjiri chat tidak menghabiskan kuota AI. Bawaannya 20 pesan per 5 menit dan 300 pesan
per hari operasional (hari berganti jam 05.00). Pesan yang lewat batas diabaikan, dan customer diberi tahu sekali.
Kasir, dapur, dan nomor back office tidak dibatasi. Hitungannya di memori, jadi mulai dari nol lagi saat bot restart.

Ubah di `data_menu/info_resto.json`, terbaca tanpa restart. `0` berarti tanpa batas:

```json
"batas_pesan_5_menit": 20,
"batas_pesan_harian": 300
```

`BATAS_PESAN_5_MENIT` dan `BATAS_PESAN_HARIAN` di `.env` mengalahkan isian itu.

## Backup harian

`npm run backup` menyalin database dengan aman walau bot sedang jalan, ke `backup/resto-bot-YYYY-MM-DD.db`, ditambah
salinan `data_menu/*.json`. 14 salinan terakhir disimpan, yang lebih lama dihapus.

```bash
npm run backup     # coba sekali, sekalian membuat folder backup/
crontab -e
```

```
0 21 * * * cd /home/USER/cbos/apps/bot-banjoemas && /usr/bin/env node backup.js >> backup/backup.log 2>&1
```

Jam cron mengikuti jam server (cek dengan `date`; kalau UTC, `0 21` berarti 04.00 WIB). Kalau Node dipasang lewat nvm,
ganti `/usr/bin/env node` dengan jalur lengkap dari `which node`.

Salinan di VPS yang sama tidak menolong kalau VPS-nya hilang. Ambil berkala dari laptop:

```bash
scp "user@IP_VPS:~/cbos/apps/bot-banjoemas/backup/*.db" ./backup-kang-bawor/
```

Database berisi nomor WhatsApp dan riwayat chat customer, jadi simpan di tempat tertutup.

### Mengembalikan dari backup

```bash
cd ~/cbos/apps/bot-banjoemas
pm2 stop kang-bawor
mkdir -p ~/kang-bawor-lama && mv resto-bot.db* ~/kang-bawor-lama/   # database lama beserta -wal dan -shm
cp backup/resto-bot-YYYY-MM-DD.db resto-bot.db
pm2 start kang-bawor
```

File `-wal` dan `-shm` lama jangan ikut tertinggal di samping database hasil restore. Untuk menu dan info resto:
`cp backup/data_menu/*.json data_menu/`.

## Memperbarui

```bash
cd ~/cbos
npm run perbarui
```

Backup database dulu, ambil kode, pasang dependensi hanya kalau berubah, nyalakan ulang back office lalu bot, dan
pastikan keduanya stabil. Kembali ke versi sebelumnya: [docs/PASANG-VPS.md](../../docs/PASANG-VPS.md).

Bot sengaja keluar kalau ada galat yang tidak tertangani, supaya PM2 menyalakannya lagi dalam keadaan bersih. Jadi
jalankan selalu lewat PM2, dan lihat sebabnya di `pm2 logs kang-bawor`.

## Data contoh 30 hari (demo)

Untuk mencoba back office atau presentasi tanpa menunggu pesanan sungguhan:

```bash
npm run demo-isi            # sama dengan: node data_demo.js
```

Hasilnya `resto-bot-demo.db`, database terpisah berisi 30 hari terakhir (sekitar 1.300 pesanan lunas, pelanggan, penilaian, komplain,
refund, dan beberapa tunggakan). `resto-bot.db` yang asli tidak tersentuh, dan skrip menolak menimpanya. Pilihan:
`--hari=45`, `--benih=3` (pola acak lain), `--keluaran=D:\demo.db`. Nomor pelanggan contoh berawalan `62800`.

Database ini dibaca back office Banjoemas (`apps/backoffice`, [DEMO-BANJOEMAS.md](../backoffice/docs/DEMO-BANJOEMAS.md)). **Jangan menjalankan bot yang tersambung
ke WhatsApp asli di atasnya**: pengingat dan laporannya bisa terkirim ke nomor sungguhan.

## Tes

```bash
npm test
```

Tes memakai database sementara, jadi `resto-bot.db` tidak tersentuh.
