# Pasang dan perbarui C-BOS di VPS

Satu repo, satu folder (`~/cbos`), dua proses PM2:

| Proses PM2 | Folder | Tugas |
| --- | --- | --- |
| `kang-bawor` | `apps/bot-banjoemas` | Bot WhatsApp customer, kasir, dapur, manager. Pegang nomor WhatsApp resto |
| `cbos-banjoemas` | `apps/backoffice` | Back office dan web pusat. Pakai WhatsApp bot lewat bridge (tanpa nomor kedua) |

Semua yang khas satu resto **tidak ikut git** dan tinggal di folder app masing-masing: `.env`, `auth_session/` (sesi
WhatsApp), `*.db`, `data_menu/` dan `data-banjoemas/` (menu), `backup/` dan `runtime/`. Memperbarui kode tidak
menyentuhnya.

Untuk HTTPS, reverse proxy, dan cara membuka web: [DEPLOY.md](../apps/backoffice/docs/DEPLOY.md) bagian 4.

## 1. Pasang pertama kali

Butuh Node 22 ke atas, PM2, dan git. Tidak perlu compiler: SQLite sudah datang sebagai binary siap pakai
(lihat [.npmrc](../.npmrc)).

```bash
node -v && pm2 -v && free -h              # Node 22+, sisa RAM 300 MB ke atas
git clone https://github.com/Aailmz/C-BOS.git ~/cbos          # repo privat: kalau diminta login, pakai deploy key (DEPLOY.md bagian 1)
cd ~/cbos && npm ci --omit=dev
```

**Bot** (`apps/bot-banjoemas`). Salin folder `data_menu/` dari laptop (tidak ikut git), lalu:

```bash
cd ~/cbos/apps/bot-banjoemas
cp .env.example .env && chmod 600 .env && nano .env     # kunci AI, nomor kasir, rekening DP; isi BRIDGE_* kalau pakai bridge
node seed.js                                             # isi menu dari data_menu/menu.json
```

**Back office** (`apps/backoffice`), pasangan bot di VPS yang sama:

```bash
cd ~/cbos/apps/backoffice
node alat/impor_menu.js ../bot-banjoemas data-banjoemas BNJ
cp .env.example .env && chmod 600 .env && nano .env
```

Isi `.env` back office (selengkapnya di [BACKOFFICE.md](../apps/backoffice/docs/BACKOFFICE.md)):

```
MODE=kantor
DATA_DIR=data-banjoemas
SUMBER_PENJUALAN=../bot-banjoemas/resto-bot.db
WA_BRIDGE_URL=http://127.0.0.1:3199          # sama dengan BRIDGE_PORT di .env bot
WA_BRIDGE_SECRET=token_acak_minimal_10_karakter   # sama dengan BRIDGE_SECRET di .env bot
KASIR=BNJ:08xxxxxxxxxx
WEB_PASSWORD=...
WEB_PORT=3101
```

Nyalakan dari akar repo, satu kali untuk keduanya:

```bash
cd ~/cbos
pm2 start ecosystem.config.js            # atau salah satu: --only kang-bawor / --only cbos-banjoemas
pm2 logs kang-bawor --raw                # scan QR dengan nomor bot, lalu Ctrl+C
pm2 save && pm2 startup                  # ikuti perintah yang dicetak, supaya hidup lagi sesudah reboot
```

PM2 menjalankan tiap proses dari folder app-nya (`cwd` di [ecosystem.config.js](../ecosystem.config.js)). Jangan
menyalakan bot dengan `node apps/bot-banjoemas/index.js` dari akar repo: sesi WhatsApp dicari relatif ke folder tempat
bot dijalankan, jadi bot akan minta scan QR lagi.

### Opsional: asisten owner lewat Claude Code

Bawaannya asisten di WhatsApp pusat memakai `AI_KONSUL_*`. Untuk memakai Claude Code (`ASISTEN_PENYEDIA=claude`, cara
kerjanya di [README back office](../apps/backoffice/README.md)), di VPS yang sama:

```bash
npm install -g @anthropic-ai/claude-code      # `claude` harus ada di PATH proses PM2, atau isi ASISTEN_CLAUDE_BIN dengan jalur lengkapnya
claude setup-token                            # dijalankan sendiri di server; ikuti langkahnya, tokennya berlaku sekitar 1 tahun
nano ~/cbos/apps/backoffice/.env              # ASISTEN_PENYEDIA=claude  dan  CLAUDE_CODE_OAUTH_TOKEN=<token tadi>
pm2 restart cbos-banjoemas
cd ~/cbos/apps/backoffice && npm run cek-asisten    # semua pemeriksaan harus ✅
```

- Token diketik atau ditempel sendiri di server, tidak lewat chat. Jangan menyalin `~/.claude/.credentials.json` dari
  laptop ke VPS.
- Token langganan pribadi hanya untuk pemakaian sendiri. Untuk resto yang membayar C-BOS, isi `ANTHROPIC_API_KEY`
  (tagihan per pemakaian); kalau keduanya terisi, kunci API yang dipakai. Jangan menaruh token langganan pribadi di
  VPS klien.
- Pusat diberi tahu lewat WhatsApp 10 hari sebelum izin akses habis. Perbarui dengan `claude setup-token` lagi, ganti
  nilainya di `.env`, lalu `pm2 restart cbos-banjoemas`.
- Isi `AI_KONSUL_*` juga kalau mau ada cadangan: tanpa itu, saat Claude Code gagal owner menerima pesan "AI-nya sedang
  tidak bisa dihubungi".

### Opsional: unggah laporan ke NotebookLM

Memakai Gemini Notebook API (public preview) atas akun Google **pribadi** owner; akun Workspace ditolak. Sekali saja,
kira-kira 15 menit, dikerjakan owner atau admin dengan akun Google owner:

1. Di [Google Cloud Console](https://console.cloud.google.com) buat proyek (atau pakai yang ada). Catat **Project ID**-nya
   (bukan nomor proyek): itu isi `NOTEBOOKLM_PROJECT`.
2. Aktifkan API `notebook.googleapis.com` di proyek itu (APIs & Services > Library, atau
   `gcloud services enable notebook.googleapis.com --project=<PROJECT_ID>`).
3. OAuth consent screen: tipe External, tambahkan akun Google owner sebagai **test user**, dan tambahkan scope
   `https://www.googleapis.com/auth/notebook` di Data Access.
4. Credentials > Create credentials > OAuth client ID, tipe **Desktop app**. Salin Client ID dan Client secret ke
   `NOTEBOOKLM_CLIENT_ID` dan `NOTEBOOKLM_CLIENT_SECRET` di `.env` back office (`chmod 600 .env`; jangan dikirim lewat chat).
5. Dengan akun Google yang sama, buka <https://notebook.google.com> sekali. Tanpa itu unggahan pertama gagal dengan pesan
   "akun belum pernah membuka NotebookLM".
6. Di folder back office (di laptop atau VPS): `npm run notebooklm-masuk`. Buka tautan yang dicetak di browser dan
   setujui. Kalau perintahnya dijalankan di VPS, halaman pengalihannya gagal dimuat: salin seluruh alamat dari bilah
   browser, tempel di terminal, Enter. Hasilnya `runtime/notebooklm.json`.
7. `pm2 restart cbos-banjoemas`, lalu dari WhatsApp pusat ketik `notebooklm status` dan `notebooklm harian`.

- `runtime/notebooklm.json` rahasia seperti `.env`: tidak ikut git, tidak dibagikan. Jangan menyalinnya dari laptop ke
  VPS klien; masuk ulang di mesin yang memakainya.
- Aplikasi OAuth yang masih berstatus Testing umumnya membuat refresh token kedaluwarsa dalam 7 hari (aturan umum
  OAuth Google, tidak disebut di dokumen API ini). Kalau unggahan mulai menjawab "Izin NotebookLM habis", jalankan
  `npm run notebooklm-masuk` lagi, atau ubah status aplikasi jadi In production di consent screen (akan muncul layar
  "aplikasi belum diverifikasi" saat login; wajar untuk pemakaian satu orang).
- Notebook di akun gratis dibatasi 50 sumber. Kalau penuh, `notebooklm baru` membuka notebook baru.

## 2. Memperbarui

Dua tahap: **test mengikuti `main`, produksi hanya mengikuti tag.** Fitur diuji di test lebih dulu, dan hanya versi yang
sudah terbukti baik diberi tag lalu dipasang di produksi. Pekerjaan setengah jadi yang sudah masuk `main` tidak ikut
tersebar.

```bash
# 1. VPS test: mengikuti main
perbarui-test                            # alias, lihat "Dua instalasi" di bawah

# 2. Laptop, kalau test sudah terbukti baik: beri tag (nomor lanjutan dari git tag --list)
git tag v0.2.0 && git push origin v0.2.0

# 3. VPS produksi: pasang versi bertag itu
cd ~/cbos
npm run perbarui -- --simulasi v0.2.0    # lihat dulu langkahnya, tidak ada yang diubah
npm run perbarui -- v0.2.0
```

**Di produksi selalu sebutkan tagnya.** `npm run perbarui` tanpa argumen mengikuti `main`, yang bisa memuat versi yang
belum diuji. VPS yang tidak punya pasangan test boleh memakainya.

Urutan yang dijalankan skrip, dan berhenti di langkah yang gagal:

1. Menolak lanjut kalau ada perubahan lokal yang belum di-commit di VPS (supaya tidak tertimpa), atau kalau tidak ada
   proses C-BOS di PM2.
2. Mengambil kode dan tag dari GitHub dan menampilkan daftar perubahan. Kalau sudah di versi tujuan, selesai di sini.
3. **Backup database** tiap app (`backup/` di bot, `runtime/backup/` di back office). Kalau gagal, belum ada yang diubah.
4. Memindahkan kode ke versi tujuan. Untuk `main` hanya maju lurus dan tidak pernah menimpa; untuk tag atau hash,
   berpindah ke versi itu.
5. `npm ci` **hanya kalau** `package.json` atau `package-lock.json` berubah. Prosesnya dihentikan dulu selama itu.
6. Menyalakan ulang **back office dulu, lalu bot** (bot langsung mendapat daftar nomor dari back office), dan memeriksa
   dua kali dalam sekitar 10 detik bahwa prosesnya `online` dan tidak jatuh bangun.

Tiap proses mati hanya selama restart-nya sendiri. Kalau dependensi berubah, keduanya mati selama `npm ci`, jadi
lakukan di luar jam ramai.

### Kembali ke versi sebelumnya

Kalau pembaruan gagal, pesan galatnya sudah memuat perintah kembalinya. Secara umum:

```bash
git tag --list                           # tag yang ada (atau: git log --oneline -15 untuk hash)
npm run perbarui -- v0.1.0               # kembali ke tag sebelumnya
```

Produksi yang memakai tag atau hash berada dalam keadaan "terlepas" dari `main` (`git status` menyebut *HEAD detached*).
Itu normal dan memang tujuannya. Kembali mengikuti `main` hanya dengan `npm run perbarui` tanpa argumen, yang di test
dipakai sehari-hari.

**Soal database:** struktur tabel baru ditambahkan otomatis saat bot atau back office menyala, dan satu perubahan di
back office mengganti nama tabel. Kembali ke kode lama tidak membatalkan perubahan itu, dan versi lama tidak dijamin
bisa membaca database yang sudah diubah versi baru. Kalau sesudah kembali prosesnya tetap gagal, pulihkan database dari
salinan yang diambil tepat sebelum pembaruan (bot: README bot bagian "Mengembalikan dari backup").

### Dua instalasi (misalnya produksi dan test) atau nama PM2 lain

Satu VPS boleh punya beberapa clone, masing-masing dengan database dan nomor WhatsApp sendiri (mis. `~/cbos` untuk
produksi dan `~/cbos-test` untuk uji). Nama prosesnya diganti lewat variabel lingkungan, dan `npm run perbarui`
membacanya dari tempat yang sama. **Tulis variabelnya di depan perintah, jangan `export` atau taruh di `~/.profile`**:
variabel global akan ikut mengganti nama proses clone yang lain.

```bash
cd ~/cbos-test
NAMA_PM2_BOT=banjoemas-test-pos NAMA_PM2_BACKOFFICE=cbos-banjoemas-test pm2 start ecosystem.config.js
NAMA_PM2_BOT=banjoemas-test-pos NAMA_PM2_BACKOFFICE=cbos-banjoemas-test npm run perbarui
```

Supaya tidak mengetik panjang: `alias perbarui-test='cd ~/cbos-test && NAMA_PM2_BOT=banjoemas-test-pos NAMA_PM2_BACKOFFICE=cbos-banjoemas-test npm run perbarui'`
di `~/.bashrc`. Memperbarui test dulu, baru produksi, jadi kerusakan ketahuan sebelum menyentuh produksi.

VPS yang hanya menjalankan salah satu app juga boleh: yang dipakai hanya proses yang ada di PM2.

## 3. Pindah dari dua folder lama ke repo ini (sekali saja)

Sebelum monorepo, bot dan back office adalah dua clone terpisah (misalnya `~/kang-bawor` dan `~/cbos-banjoemas`).
Pindahnya sekitar 10 menit dengan bot mati selama itu. Folder lama **tidak dihapus**: itu jalan kembali kalau ada yang
meleset.

```bash
# 1. Cadangkan dulu, di masing-masing folder lama
cd ~/kang-bawor && node backup.js
cd ~/cbos-banjoemas && node alat/backup.js

# 2. Pasang kode baru (belum dinyalakan)
git clone https://github.com/Aailmz/C-BOS.git ~/cbos && cd ~/cbos && npm ci --omit=dev

# 3. Hentikan yang lama. Nomor WhatsApp yang sama tidak boleh dipakai dua proses sekaligus
pm2 stop kang-bawor cbos-banjoemas

# 4. Salin keadaan (yang tidak ikut git). Berkas yang memang tidak ada di folder lama dilewati
cd ~/kang-bawor
cp -a .env auth_session resto-bot.db* data_menu backup ~/cbos/apps/bot-banjoemas/
cd ~/cbos-banjoemas
cp -a .env auth_session runtime data-banjoemas ~/cbos/apps/backoffice/
cp -a data/qr/. ~/cbos/apps/backoffice/data/qr/
```

`cp` mengeluh untuk nama yang tidak ada (mis. `auth_session` di back office yang memakai bridge) dan tetap menyalin
sisanya, jadi keluhan itu wajar. `resto-bot.db*` ikut membawa file `-wal` dan `-shm`: ketiganya harus bersama.

```bash
# 5. Yang paling sering terlewat: back office masih menunjuk database bot yang lama
nano ~/cbos/apps/backoffice/.env
#   SUMBER_PENJUALAN=../bot-banjoemas/resto-bot.db      (bukan jalur ke ~/kang-bawor lagi)

# 6. Ganti definisi PM2 yang lama dengan yang baru (nama sama, folder berbeda)
pm2 delete kang-bawor cbos-banjoemas
cd ~/cbos && pm2 start ecosystem.config.js && pm2 save
```

Periksa sebelum dianggap beres:

- `pm2 logs kang-bawor --lines 30`: bot tersambung **tanpa** minta scan QR. Kalau minta, `auth_session/` tidak ikut
  tersalin atau terletak di folder yang salah.
- Web back office bisa dibuka, dan angka penjualan hari ini naik kalau ada pesanan baru (itu tanda
  `SUMBER_PENJUALAN` sudah benar).
- Kirim satu pesan uji dari nomor kasir.
- Pasang ulang cron backup dengan jalur baru (bagian 4) dan hapus yang lama.

Jalan kembali selama folder lama masih utuh: `pm2 delete kang-bawor cbos-banjoemas`, lalu nyalakan lagi dari folder
lama seperti sebelumnya. Pesanan yang masuk sesudah pindah ada di database baru, bukan di yang lama.

Folder lama baru dihapus setelah beberapa hari berjalan normal dan backup baru terbukti terambil.

## 4. Backup harian

Dua cron, satu per app:

```
0 21 * * * cd /home/USER/cbos/apps/bot-banjoemas && /usr/bin/env node backup.js >> backup/backup.log 2>&1
0 16 * * * cd /home/USER/cbos/apps/backoffice && /usr/bin/env node alat/backup.js >> runtime/backup.log 2>&1
```

Jam cron mengikuti jam server (`date`). Salinan di VPS yang sama tidak menolong kalau VPS-nya hilang, jadi ambil berkala
dari laptop:

```bash
scp "user@IP_VPS:~/cbos/apps/bot-banjoemas/backup/*.db" ./backup-kang-bawor/
scp "user@IP_VPS:~/cbos/apps/backoffice/runtime/backup/*.db" ./backup-backoffice/
```

`npm run perbarui` juga membuat salinan tepat sebelum mengubah apa pun, jadi tidak perlu menunggu cron.

## 5. Kalau ada masalah

| Gejala | Penyebab dan jalan keluar |
| --- | --- |
| "Ada perubahan lokal yang belum di-commit" | Seseorang mengubah berkas berversi di VPS. `git status` dan `git diff` untuk melihat. Kalau boleh dibuang: `git checkout -- <berkas>`; kalau mau tetap lanjut: `npm run perbarui -- --paksa`. Jangan membuat commit di VPS: pembaruan hanya maju lurus dan akan menolak |
| "Tidak ada proses ... di PM2" | Nama proses beda dengan yang dicari. `pm2 list`, lalu atur `NAMA_PM2_BOT` / `NAMA_PM2_BACKOFFICE` seperti di atas |
| "tidak stabil setelah dinyalakan ulang" | `pm2 logs <nama> --lines 50`. Biasanya `.env` kurang isi atau berkas yang dibutuhkan versi baru tidak ada. Jalankan perintah kembali yang tercetak di pesan galat |
| Bot minta scan QR lagi | `auth_session/` hilang, atau bot dijalankan dari folder yang salah. Lewat PM2 dengan `ecosystem.config.js`, folder sudah benar |
| Penjualan di back office tidak bertambah | `SUMBER_PENJUALAN` masih menunjuk database lama |
| `npm ci` gagal menyebut `node-gyp` atau compiler | `.npmrc` di akar repo tidak terbaca: jalankan dari `~/cbos`, bukan dari folder lain. Cadangannya: `npm ci --omit=dev --ignore-scripts` |
| Asisten owner tidak menjawab dengan Claude Code | `pm2 logs cbos-banjoemas --lines 50`, cari "Mesin utama asisten gagal". Kalau ada "(login)": token salah atau habis, ulangi `claude setup-token`. Kalau "tidak bisa menjalankan claude": CLI tidak ada di PATH proses PM2, isi `ASISTEN_CLAUDE_BIN` dengan jalur lengkap |
| Unggah NotebookLM menjawab "Izin NotebookLM habis atau dicabut" | Refresh token hangus (aplikasi masih Testing, atau izin dicabut di akun Google). `npm run notebooklm-masuk` lagi |
| "Sesi ini dibuka di tempat lain" | Ada proses lain (folder lama atau laptop) yang masih memakai nomor WhatsApp yang sama |
