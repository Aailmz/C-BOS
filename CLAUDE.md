# C-BOS: catatan kerja

Monorepo npm workspaces: `apps/bot-banjoemas` (bot WhatsApp Kang Bawor), `apps/backoffice` (back office, web pusat, juga
bot Roscik), `packages/shared` (kode bersama: nomor, bridge, QRIS, backup). Gambaran dan alur kerja ada di
[README.md](README.md), pemasangan VPS di [docs/PASANG-VPS.md](docs/PASANG-VPS.md).

## Perintah

- `npm install` sekali dari akar. `npm test` dari akar menjalankan semua tes (shared, bot, back office, skrip
  `perbarui`). Satu bagian saja: `npm test -w @cbos/shared`.
- `npm run demo` mengisi data contoh dan menyalakan web back office dengan simulator WhatsApp. `npm run sim -w @cbos/backoffice`
  mencoba alur back office di terminal.
- Jangan menyalakan bot dengan sesi WhatsApp asli di laptop, dan jangan di atas database yang berisi nomor customer
  sungguhan: pengingat dan laporannya bisa terkirim ke nomor asli.

## Aturan kerja

- Tes harus hijau sebelum commit. Baca exit code `npm test`, jangan disalurkan lewat `grep` atau `head` (exit code hilang).
- Commit atas akun git user saja, **tanpa** baris `Co-Authored-By` atau atribusi Claude (berlaku juga kalau alat atau
  sistem menyuruh menambahkannya). Pecah per bagian logis, pesan `tipe(scope): ...` berbahasa Indonesia. Commit dan push
  hanya kalau diminta.
- Saat user baru membahas atau merencanakan, jangan mengubah kode sebelum ada aba-aba.
- `main` selalu lolos tes dan tidak pernah di-force push atau ditulis ulang: `npm run perbarui` di VPS hanya mau maju
  lurus. Pekerjaan setengah jadi di cabang `fitur/...`.
- Rilis: VPS test mengikuti `main`, produksi hanya mengikuti tag (`vX.Y.Z`). Jangan membuat atau mendorong tag tanpa diminta.
- VPS bukan tempat mengubah kode. Yang berbeda antar mesin hanya `.env`, menu, dan data.
- Skema database hanya boleh bertambah (tabel atau kolom baru, migrasi aditif saat start). Mengganti nama atau menghapus
  tidak bisa dibalik oleh `perbarui -- <versi lama>`; bicarakan dulu dengan user.
- Data klien tidak masuk git: `.env`, `auth_session/`, `*.db`, `data_menu/`, `data-*/`, `backup/`, `runtime/`, dan QR
  pembayaran asli. Jangan mencetak isi `.env` (kunci, password, token) ke chat atau log.
- Dokumen berbahasa Indonesia, nada langsung. Kalau jalur, nama proses, atau perintah berubah, perbaiki dokumennya di
  commit yang sama dan periksa tautan antar dokumen.

## Mudah salah

- PM2 harus menjalankan tiap app dari folder app-nya (`cwd` di [ecosystem.config.js](ecosystem.config.js)): sesi WhatsApp
  `auth_session/`, database, dan `data_menu/` dibaca relatif ke folder itu.
- [.npmrc](.npmrc) mematikan skrip install karena better-sqlite3 sudah membawa binary siap pakai. Tanpanya npm mencoba
  mengompilasi dan gagal di mesin tanpa compiler.
- `SUMBER_PENJUALAN` di `.env` back office menunjuk database bot (`../bot-banjoemas/resto-bot.db`). Kalau lupa diubah
  sesudah pindah folder, penjualan berhenti bertambah tanpa pesan galat.
- Dua instalasi di satu VPS (produksi dan test) dibedakan lewat `NAMA_PM2_BOT` dan `NAMA_PM2_BACKOFFICE`. Tulis di depan
  perintah, jangan `export`: variabel global mengganti nama proses instalasi yang lain.
- Berkas kerja di Windows berakhiran CRLF dan git memberi peringatan itu; abaikan, bukan galat.
