# C-BOS

Sistem operasional resto lewat WhatsApp: bot untuk customer, kasir, dapur, dan manager, ditambah back office dan web
pusat untuk owner. Satu repo untuk semuanya.

| Folder | Isi |
| --- | --- |
| [apps/bot-banjoemas](apps/bot-banjoemas/README.md) | Kang Bawor: bot WhatsApp pemesanan dine-in (customer, kasir, dapur, manager) |
| [apps/backoffice](apps/backoffice/README.md) | Back office dan web pusat: penjualan, stok, biaya, laba rugi, Tanya AI, chat WhatsApp owner. Juga memuat bot Roscik (pre-order) |
| [packages/shared](packages/shared) | Kode yang dipakai keduanya: normalisasi nomor, kontrak bridge, QRIS, backup database |
| [scripts](scripts) | `perbarui.js`, pembaruan VPS satu perintah |
| [docs](docs) | Pemasangan di VPS |

Bot dan back office tetap proses terpisah (masing-masing punya `.env`, database, dan folder sendiri); mereka bertukar
data lewat database dan satu jalur HTTP lokal (bridge) yang kontraknya diuji di `packages/shared/test`.

## Mulai di laptop

Butuh Node 22 ke atas.

```bash
npm install          # sekali, dari akar repo: memasang semua app sekaligus
npm test             # semua tes: shared, bot, back office, skrip pembaruan
```

Mencoba back office dengan data contoh 30 hari, tanpa WhatsApp:

```bash
npm run demo         # isi data contoh, lalu web di http://localhost:3100
```

Perlu `apps/bot-banjoemas/data_menu/` (menu klien, tidak ikut git; minta salinannya). Petunjuk lengkap dan password demo
ada di [DEMO-BANJOEMAS.md](apps/backoffice/docs/DEMO-BANJOEMAS.md).

Perintah lain dari akar repo:

| Perintah | Untuk |
| --- | --- |
| `npm run demo-data` | Hanya mengisi data contoh (tanpa menyalakan web) |
| `npm run start:bot` | Menyalakan bot Kang Bawor (butuh `.env` dan nomor WhatsApp) |
| `npm run start:backoffice` | Menyalakan back office |
| `npm run perbarui` | Memperbarui VPS ke versi terbaru. Hanya di VPS, lihat di bawah |
| `npm test -w @cbos/shared` | Tes satu bagian saja (`@cbos/bot-banjoemas`, `@cbos/backoffice`) |

## Di VPS

Pasang pertama, pembaruan satu perintah, kembali ke versi sebelumnya, dan pindah dari dua folder lama:
[docs/PASANG-VPS.md](docs/PASANG-VPS.md).

```bash
cd ~/cbos && npm run perbarui
```

## Yang tidak ikut git

`.env`, `auth_session/` (sesi WhatsApp), `*.db`, `backup/`, `runtime/`, `data_menu/`, `data-*/`, dan QR pembayaran asli.
Itu data satu resto, dibuat atau disalin di mesin tempat app berjalan. Jangan dikirim lewat git atau chat.
