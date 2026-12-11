# Menjalankan di VPS (berdampingan dengan bot lain, pakai PM2)

Roscik punya `.env`, database, sesi WhatsApp, dan proses PM2 sendiri, jadi tidak menyentuh bot lain. Kodenya ada di
`apps/backoffice` pada repo C-BOS (folder `~/cbos`). Urutan umum pasang, pembaruan, dan pindah dari clone lama ada di
[PASANG-VPS.md](../../../docs/PASANG-VPS.md); halaman ini khusus Roscik dan HTTPS.

## 0. Periksa VPS dulu

```bash
free -h                  # sisa RAM: sediakan 300 MB ke atas
df -h /                  # sisa disk: 2 GB ke atas
node -v                  # harus 22 ke atas
pm2 list
sudo ss -tlnp | grep -E ':80 |:443 |:3100 '
```

Kalau Node di bawah 22, **jangan langsung upgrade global**, karena bot lain ikut kena. Pasang versi 22 terpisah dengan
`nvm install 22`, lalu isi `interpreter` di `ecosystem.config.js` (akar repo) dengan hasil `nvm which 22` dan jalankan `npm ci`
dengan Node yang sama. Kalau port 3100 sudah dipakai, pilih port lain di `WEB_PORT`.

## 1. Ambil kode

Repo privat, jadi VPS butuh akses. Cara paling sempit adalah *deploy key* (hanya baca, hanya repo ini):

```bash
ssh-keygen -t ed25519 -f ~/.ssh/roscik_deploy -N ""
cat ~/.ssh/roscik_deploy.pub     # tempel di GitHub: repo > Settings > Deploy keys (tanpa write access)
GIT_SSH_COMMAND="ssh -i ~/.ssh/roscik_deploy" git clone https://github.com/Aailmz/C-BOS.git ~/cbos
cd ~/cbos
git config core.sshCommand "ssh -i ~/.ssh/roscik_deploy"
npm ci --omit=dev
cd apps/backoffice
```

## 2. Isi rahasia (langsung di VPS, jangan lewat git atau chat)

```bash
cp .env.example .env
chmod 600 .env
openssl rand -base64 18          # hasilnya untuk WEB_PASSWORD
nano .env
```

Yang perlu diisi: `KASIR`, `WEB_PASSWORD`, dan `AI_API_KEY`, `AI_BASE_URL`, `AI_MODEL`. Tiga yang terakhir
namanya sama dengan di bot Banjoemas, jadi bisa disalin dari `.env` bot itu. `PUSAT` boleh kosong.

Repo berisi **QR contoh** (`data/qr/CTH*.png`, bukan rekening Roscik) hanya untuk uji coba. Jangan dipakai transfer
sungguhan, dan ganti sebelum dipakai customer. QR asli tidak ikut git, dikirim dari laptop:

```bash
scp data/qr/CTH1.png user@IP_VPS:~/cbos/apps/backoffice/data/qr/
```

Cek AI sebelum bot dinyalakan:

```bash
npm run cek-ai
```

Pertama keluar satu percakapan customer (pesan, koreksi, sampai bayar cash), lalu terjemahan ketikan kasir. Baca
balasannya: itu gaya bicara yang akan dilihat customer. Kalau percakapan customer `BEDA` berulang kali, atau banyak
baris kasir `BEDA`, pertimbangkan model lain. Model harus mendukung *tool calling*.

## 3. Nyalakan

Matikan dulu bot Roscik di laptop. Satu nomor hanya boleh dipakai satu bot.

```bash
cd ~/cbos
# nama proses ditulis di depan perintah (jangan export): npm run perbarui perlu awalan yang sama, lihat PASANG-VPS.md
NAMA_PM2_BACKOFFICE=roscik-bot pm2 start ecosystem.config.js --only roscik-bot
pm2 logs roscik-bot --raw        # scan QR dengan nomor tes, lalu Ctrl+C
pm2 save
```

Sesi WhatsApp tersimpan di `auth_session/`. Kalau logout: hapus folder itu, `pm2 restart roscik-bot`, scan lagi.

## 4. Membuka web pusat

Web hanya mendengarkan di `127.0.0.1`. **Jangan** buka port 3100 ke internet: tanpa HTTPS, password terkirim polos.

### Cara cepat, tanpa setting apa pun (SSH tunnel)

Dari laptop:

```bash
ssh -L 3100:127.0.0.1:3100 user@IP_VPS
```

Selama terminal itu terbuka, web ada di `http://localhost:3100`. Cukup untuk demo dari laptop sendiri.

### Supaya bisa dibuka orang lain: HTTPS tanpa punya domain

`sslip.io` memberi nama gratis dari alamat IP. Untuk IP `203.0.113.5` namanya `203-0-113-5.sslip.io`.
Port 80 dan 443 harus terbuka di firewall VPS dan di panel penyedia.

**Port 80/443 kosong: pakai Caddy** (sertifikat otomatis). Pasang sesuai petunjuk resmi
<https://caddyserver.com/docs/install>, lalu isi `/etc/caddy/Caddyfile`:

```
203-0-113-5.sslip.io {
    # Jalur bridge hanya untuk bot pemesanan di VPS yang sama, jangan dibuka ke internet
    respond /_bridge/* 404
    reverse_proxy 127.0.0.1:3100
}
```

```bash
sudo systemctl reload caddy
```

**Nginx sudah dipakai: tambahkan server block**, jangan pasang Caddy. File `/etc/nginx/sites-available/roscik`:

```nginx
server {
    listen 80;
    server_name 203-0-113-5.sslip.io;

    # Jalur bridge hanya untuk bot pemesanan di VPS yang sama, jangan dibuka ke internet
    location /_bridge/ {
        return 404;
    }

    location / {
        proxy_pass http://127.0.0.1:3100;
        client_max_body_size 4m;   # unggah gambar QR
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/roscik /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d 203-0-113-5.sslip.io
```

Web back office sendiri juga menolak permintaan `/_bridge/` yang membawa header proxy (`X-Forwarded-For` dan
sejenisnya), tapi blokir di proxy di atas tetap dipasang sebagai lapis pertama.

Kalau sertifikat untuk `sslip.io` ditolak karena batas permintaan, pakai nama gratis dari <https://www.duckdns.org>.
Kalau port 80/443 dipegang program lain, cek dulu program apa sebelum mengubah apa pun.

## Mengisi data outlet dari web

Buka web, menu **Outlet**: tambah atau ubah outlet, link Maps, nomor kasir, lalu unggah QR-nya. Langsung berlaku,
tanpa restart.

- Sebelum ada simpanan pertama, bot membaca `data/outlet.json` dan `KASIR` di `.env`. Sesudahnya **database yang
  berlaku**, dan kedua sumber itu tidak dipakai lagi.
- QR unggahan ada di `runtime/qr/` (tidak ikut git, ikut `npm run backup`).
- Outlet tidak dihapus, hanya bisa dinonaktifkan, supaya riwayat pesanannya tetap terbaca.
- Siapa pun yang punya password web bisa mengganti QR. Pakai password kuat dan jangan dibagi-bagi.

## 5. Backup harian

```bash
npm run backup     # coba sekali
crontab -e
```

```
0 16 * * * cd /home/USER/cbos/apps/backoffice && /usr/bin/env node alat/backup.js >> runtime/backup.log 2>&1
```

Jam cron mengikuti jam server (cek dengan `date`; kalau UTC, `0 16` berarti 23.00 WIB). Kalau Node dipasang lewat nvm,
ganti `/usr/bin/env node` dengan jalur lengkap dari `which node`.

Salinan di VPS yang sama tidak menolong kalau VPS-nya hilang. Ambil berkala dari laptop:

```bash
scp "user@IP_VPS:~/cbos/apps/backoffice/runtime/backup/*.db" ./backup-roscik/
```

Database berisi nama dan nomor customer, jadi simpan di tempat tertutup.

## 6. Memperbarui

```bash
cd ~/cbos
npm run perbarui
```

Backup database dulu, ambil kode, pasang dependensi hanya kalau berubah, lalu nyalakan ulang dan pastikan prosesnya
stabil. Cara kembali ke versi sebelumnya ada di [PASANG-VPS.md](../../../docs/PASANG-VPS.md).

## Kalau ada masalah

| Gejala | Periksa |
| --- | --- |
| Web menulis "Bot sedang tidak terhubung" | `pm2 logs roscik-bot --lines 50` |
| "Sesi ini dibuka di tempat lain" | Ada bot lain dengan nomor yang sama (laptop masih jalan) |
| Web tidak bisa dibuka | `WEB_PASSWORD` terisi? `curl -I http://127.0.0.1:3100/login` di VPS |
| Restart terus | `pm2 logs roscik-bot`, biasanya `.env` salah isi atau versi Node beda dari saat `npm ci` |
