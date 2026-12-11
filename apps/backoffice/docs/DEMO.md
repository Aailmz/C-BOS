# Presentasi ke client

## Isi data contoh (di VPS)

Jalankan beberapa jam sebelum presentasi, sesudah ada jam makan, supaya tab "Hari ini" ada isinya.

```bash
cd ~/cbos && npm run perbarui         # nama proses roscik-bot: lihat DEPLOY.md bagian 3
pm2 stop roscik-bot
npm run demo-isi -w @cbos/backoffice -- --ya --manager=08XXXXXXXXXX:GDL   # nomor HP manager untuk demo WA
pm2 start roscik-bot
```

- Database lama dicadangkan ke `apps/backoffice/runtime/backup/sebelum-demo-*.db`, lalu **dihapus** dan diisi data contoh.
- Nomor kasir yang sudah terdaftar ikut dipindahkan ke cabang contoh; keluarannya menyebutkan siapa ke cabang mana.
- Nomor berawalan `62800` adalah contoh. Bot tidak pernah mengirim apa pun ke nomor itu.
- Semua halaman diberi label "Data contoh".

## Link untuk client (gratis, tanpa domain)

Cloudflare Quick Tunnel memberi alamat HTTPS acak tanpa daftar akun dan tanpa membuka port.

```bash
uname -m    # harus x86_64
wget https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64.deb
sudo dpkg -i cloudflared-linux-amd64.deb
pm2 start "$(which cloudflared)" --name roscik-web --interpreter none -- tunnel --url http://127.0.0.1:3100
pm2 logs roscik-web --lines 40 --nostream | grep trycloudflare.com
```

- Alamat **berubah** kalau proses `roscik-web` atau VPS direstart. Ambil alamatnya menjelang presentasi.
- Layanan ini tanpa jaminan. Cadangan: `ssh -L 3100:127.0.0.1:3100 user@IP_VPS`, lalu buka `http://localhost:3100`.
- Siapa pun yang tahu alamat dan password bisa mengganti QR. Pakai `WEB_PASSWORD` yang kuat.
- Sesudah presentasi: `pm2 delete roscik-web`.

## Demo WhatsApp

Butuh dua HP: satu manager (nomor yang dipakai di `--manager`), satu customer. Pre-order hanya diterima **10.00 sampai 21.30 WIB**.

1. Manager kirim `buka` ke nomor bot. Hanya cabangnya yang buka, jadi customer otomatis diarahkan ke sana.
2. Customer pesan seperti biasa, pilih QR atau cash. QR yang tampil masih contoh, jangan ditransfer.
3. Manager balas `lunas 1`, `siap 1`, `diambil 1` (sesuaikan nomornya).
4. Pesanan dan chatnya langsung terlihat di web.

## Urutan menunjukkan web

1. **Dashboard**: omzet, chat jadi pesanan, sorotan, peringkat cabang.
2. **Cabang**, lalu satu cabang: manager, jam ramai, menu terlaris, penyebab tidak jadi.
3. **Transaksi** dengan saringan "Dibatalkan", buka satu: perjalanan pesanan dan chatnya.
4. **Chat customer** dengan saringan "Tidak jadi pesanan".
5. **Komplain**: balasan terkirim ke WhatsApp customer.

Yang perlu disampaikan jujur: angka dan perbedaan antar cabang dibuat untuk contoh, bukan kinerja cabang sebenarnya.
Alamat cabang dari Google, koordinatnya perkiraan, nama manager fiktif.

## Sesudah presentasi

```bash
pm2 stop roscik-bot
npm run demo-isi -w @cbos/backoffice -- --kosongkan --ya
pm2 start roscik-bot
```
