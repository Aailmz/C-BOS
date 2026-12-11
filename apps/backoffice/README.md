# Roscik PoS: bot pre-order WhatsApp (prototype)

Customer pre-order lewat WhatsApp, bayar QR statis, lalu ambil di outlet. Satu nomor untuk semua outlet.
Manager outlet bekerja lewat WhatsApp, owner dan kantor pusat memantau lewat web.

Penjelasan sistem: [docs/CBOS.md](docs/CBOS.md). Diagram alur dan daftar tes: [docs/ALUR-TES.md](docs/ALUR-TES.md).
Back office untuk resto lain yang sudah punya bot pemesanan: [docs/BACKOFFICE.md](docs/BACKOFFICE.md).

> Status: **prototype**. Menu dan harga sudah diisi dari halaman order Roscik. Outlet di `data/outlet.json` masih **dummy**.

## Menjalankan

Butuh Node.js 22 ke atas.

```bash
npm install          # sekali, dari akar repo C-BOS; perintah berikut dijalankan di folder apps/backoffice
npm test        # semua tes otomatis
npm run sim     # coba semua alur di terminal, tanpa WhatsApp
npm run sim -- --web   # sama, plus web pusat di http://localhost:3100
npm run cek-ai  # uji AI asli: satu percakapan customer + ketikan kasir (butuh AI_* di .env)
```

Dengan WhatsApp:

1. Salin `.env.example` menjadi `.env`, isi `KASIR`, dan `WEB_PASSWORD` untuk web pusat.
2. Data outlet, nomor kasir, dan QR bisa diisi dari web (menu **Outlet**). QR bawaan di `data/qr/` hanya contoh.
3. `npm start`, lalu scan QR dengan WhatsApp **nomor tes** (bukan nomor yang akan dipakai resmi).
4. Dari nomor kasir kirim `buka`, lalu chat dari nomor customer.

Nomor kasir dan pusat tidak bisa dipakai sebagai customer. Menjalankan di server: [docs/DEPLOY.md](docs/DEPLOY.md).

## Alur

**Customer (AI aktif):** ngobrol biasa, tanpa angka atau kata perintah. Agent memahami ketikan bebas, mengerjakan
koreksi ("jadi 3 aja", "ganti western"), menjawab soal menu, dan menuntun sesuai urutan: paket / ala carte, saus,
minum, ringkasan, bayar QR (kirim bukti, tunggu kasir) atau cash di kasir (sebut nomor, bayar). Sesudah `lunas`
pesanan disiapkan, diambil, lalu penilaian recommended atau tidak (boleh sekalian komentar, atau 👍 / 👎). Yang tidak recommended diteruskan ke pusat
bersama ulasannya.
Selama **belum dibayar dan belum kirim bukti**, customer boleh menambah atau mengganti isi pesanan, atau pindah QR ke
cash. Ganti cara bayar tetap di nomor yang sama; ganti isi menjadi nomor baru, dan pesanan lama baru dibatalkan saat
penggantinya dikonfirmasi. Sesudah dibayar, tambahan menjadi pesanan terpisah.
Setiap menawarkan menu, bot mengirim daftar bernomor ke bawah beserta gambarnya (disusun kode). Customer boleh
menjawab dengan nomor atau kata; bot tidak menyuruh pakai nomor.
Selama bot menyiapkan balasan, customer melihat "sedang mengetik". Outlet ambil disebut sejak item pertama masuk,
dan konfirmasi pesanan membawa link Google Maps outlet.
Chat beruntun ditunggu `JEDA_BALAS_DETIK` (bawaan 2 detik) lalu dijawab sekaligus.
Yang ditanya hanya kalau perlu: **outlet** (kalau lebih dari satu yang buka dan belum pernah pesan), **nama** (sekali,
menjelang ringkasan pertama; berikutnya disapa pakai nama), **tanggal** (hampers).

**Customer (cadangan, AI mati atau gagal):** urutan yang sama lewat menu bernomor, keranjang terbawa. Perintah yang
berlaku di sini: `batal`, `kembali`, `ulang`, `status`, `bantuan` (ke kasir), `komplain` (ke pusat).

**Kasir** boleh menulis bebas kalau AI aktif ("si budi udah transfer", "ayam abis nih"), lihat bagian AI.
Perintah singkat selalu jalan, dengan atau tanpa AI: `buka`, `tutup`, `pesanan`, `lihat 12`, `lunas 12`, `siap 12`, `diambil 12`, `batal 12 <alasan>`,
`refund 12`, `habis <kode>`, `ada <kode>`, `habis ayam`, `ada ayam`, `stok`, `terjadwal`, `menu`, `balas 12 <pesan>`, `pindah 12 <outlet>`,
`terima <outlet> 12`, `tolak <outlet> 12`.

**Biaya cabang:** manager mengetik `biaya` di WhatsApp, mengirim foto nota, memilih kategori, lalu mengetik nominal
dan keterangan; `batal` untuk keluar, dan laporan yang ditinggal 15 menit hangus. Perintah pesanan tetap jalan selagi
mengisi. Owner menyetujui atau menolak di web (menu Biaya) atau WhatsApp pusat: `biaya`, `setuju <no>`,
`tolak <no> <alasan>`. Gaji dan sewa diisi owner di web dan langsung berlaku. Hanya yang disetujui yang dihitung;
salah catat dibatalkan, bukan dihapus. "Belanja bahan" dipisah dari biaya operasional karena itu pembelian stok.
Foto nota tidak dibaca otomatis (tidak ada OCR).

**Stok bahan:** pesanan lunas memotong bahan sesuai resep, pada hari ambilnya; batal mengembalikan. Kru di layar
*Bahan* mengisi hitungan sisa (boleh sebagian), barang datang (total harga boleh kosong; kalau diisi, harga bahan jadi
rata-rata), dan bahan terbuang (wajib foto). Hitungan pertama tiap bahan menjadi stok awal; sesudahnya beda dengan
catatan tercatat sebagai selisih, dan yang kurang dikabarkan ke pusat. Kru tidak diperlihatkan stok menurut catatan.
Owner melihat angkanya di menu *Stok bahan* dan mengatur bahan, harga, serta takaran per menu di halaman resepnya.
`data/resep.json` hanya isi pertama dan angkanya **contoh**; sesudah itu database yang berlaku.

**Bahan menipis:** sisa tidak lebih dari batas minimum yang diisi owner di halaman resep; tanpa batas minimum, sisa
tidak lebih dari kira-kira 2 hari pemakaian (rata-rata hari jualan dalam 7 hari terakhir). Hanya bahan yang pernah
dihitung. Tampil di menu *Stok bahan*, dikirim tiap pagi saat jam buka ke manager dan pusat, dan bisa diminta dengan
mengetik `menipis`. Pesan ke outlet tidak memuat angka sisa.

**Kiriman dapur pusat:** owner mencatat kiriman di menu *Kiriman*, manager dikabari, lalu kru menghitung dan
mengonfirmasi di layar *Bahan* tanpa melihat jumlah yang dikirim. Stok cabang baru bertambah saat diterima. Yang tidak
sama dikabarkan ke pusat, dan nilainya masuk laba rugi cabang tujuan. Konfirmasi tidak bisa diubah; salah ketik
membetulkan stoknya di hitungan sisa berikutnya. Produksi dan stok di dapur pusat sendiri tidak dicatat.

**Laba rugi (web):** per bulan, gabungan dan per cabang. Laba bersih = penjualan tanpa pajak − modal bahan terpakai −
bahan terbuang − selisih stok − selisih kiriman − biaya operasional yang disetujui. Belanja bahan tidak dikurangkan lagi, jadi bahan
yang dibeli tapi tidak ada di daftar bahan tidak masuk hitungan. Pre-order yang hari ambilnya belum tiba belum
dihitung. Halamannya memberi tahu kalau angkanya belum lengkap (resep contoh, pesanan tanpa resep, belum hitung sisa,
gaji atau sewa belum dicatat, biaya belum disetujui). Ini alat pantau, bukan pembukuan akuntansi.

**Kru outlet (web, `/s/<kode>`):** masuk dengan PIN 6 angka yang dibuat owner di menu Data outlet. Layar *Dapur*
(antrean, tandai siap), *Jual* (penjualan langsung, tunai atau QRIS bernominal), *Pesanan* (konfirmasi bayar, diambil,
buka/tutup, batalkan penjualan kasir), *Stok* (habis/ada), dan *Bahan* (lihat Stok bahan). Tombolnya menjalankan perintah manager yang sama, jadi
pesan ke customer dan catatannya tidak beda. Butuh internet; tidak ada mode offline. Dari HP lain web harus dibuka
lewat HTTPS (docs/DEPLOY.md), dan `WEB_PASSWORD` harus terisi supaya webnya aktif.

**Owner / pusat (web):** dashboard (omzet, chat jadi pesanan, sorotan, peringkat cabang), halaman per cabang dengan
nama dan nomor manager, daftar transaksi dengan saringan dan perjalanan tiap pesanan, chat customer, analitik
(jam ramai, menu terlaris, QR/cash, penyebab batal, kecepatan outlet), komplain (balas ke WhatsApp customer, tutup),
rekomendasi customer, stok bahan dan resep, kiriman dapur pusat, biaya cabang, laba rugi, "Perlu perhatian", dan data outlet. Angkanya dari pre-order WhatsApp dan penjualan di layar kasir. Opsional lewat WhatsApp
(`PUSAT`): `rekap`, `rekap <outlet>`, `komplain`, `balas <no> <pesan>`, `selesai <no>`, `menipis`, `laporan`, dan perintah biaya di atas.

**Tanya AI (web dan WhatsApp pusat):** di web lewat tombol pojok kanan bawah; di WhatsApp, nomor `PUSAT` cukup
menulis pertanyaan biasa (yang bukan perintah; kata seperti "menu" atau "laporan" hanya dianggap perintah kalau
berdiri sendiri). AI berperan sebagai konsultan sekaligus manager restoran: diajak membahas masa lalu (tren bulanan,
penyebab naik turun), kondisi sekarang, dan rencana ke depan, dengan bahasa sehari-hari dan obrolan dua arah (AI
menanggapi, bertanya balik, dan ingat 12 tanya jawab terakhir). Soal penjualan, cabang, menu, komplain, biaya, stok, dan laba. Isi
`AI_KONSUL_API_KEY` di `.env` (DeepSeek); kalau kosong dipakai `AI_*`, kalau dua-duanya kosong fitur ini mati.
Yang dikirim ke penyedia AI di setiap pertanyaan: ringkasan angka per cabang, daftar menu terjual, omzet per bulan
(enam bulan terakhir), **angka keuangan
bulan ini dan bulan lalu** (laba rugi, biaya beserta keterangannya, bahan terbuang dan alasannya, selisih stok dan
kiriman), bahan yang menipis dan kiriman yang belum diterima, serta isi komplain dan ulasan 30 hari terakhir. Nama dan nomor customer tidak dikirim (deretan nomor di dalam teks
disamarkan), tetapi nama yang ditulis orang di komplain, ulasan, atau keterangan biaya tetap ikut. Di web, AI hanya
menjawab. Riwayat web hilang saat keluar; di WhatsApp dilupakan sesudah 12 jam diam. Keduanya hilang saat bot direstart.

**Asisten owner (WhatsApp pusat):** di WhatsApp, konsultan yang sama punya nama (`NAMA_ASISTEN`, bawaan "Asisten Bisnis
<merek>") dan tool: membaca data lebih rinci (penjualan per tanggal atau cabang, menu terlaris, laba rugi, stok, biaya
dan komplain yang menunggu) serta **mengusulkan** tindakan: menyetujui atau menolak biaya, membalas komplain, dan
menutup komplain. Mengusulkan bukan menjalankan: AI tidak pernah menulis ke data restoran. Sistem mengirim ringkasan
yang disusun kode dari data (bukan oleh AI), dan tindakannya baru jalan kalau nomor pusat yang sama membalas
`ya <kode>` dalam 10 menit (`batal <kode>` membatalkan). Kodenya tidak pernah diberikan ke AI, balasan "ya" ditangani
kode sebelum sampai ke AI, dan keadaan diperiksa ulang saat dijalankan. Batas lain: maksimal 5 usulan menunggu dan 20
tindakan per 24 jam; biaya di atas `ASISTEN_AMBANG_BIAYA` (bawaan Rp1.000.000) tidak bisa disetujui lewat asisten
(tetap `setuju <no>`); pesan ke customer tidak boleh memuat tautan; di mode kantor tidak ada tool komplain. Tidak ada
tool untuk pesanan, pembayaran, refund, nominal, harga, stok, atau menghapus data. Semua usulan dan eksekusi tercatat di
`log_aksi` (aktor `asisten:<nomor>`) dan tabel `usulan_aksi`. Asisten juga punya modul keahlian (akuntansi, marketing,
bisnis, laporan): berkas markdown di `src/asisten/keahlian/` yang dibacanya lewat tool `keahlian` sebagai pedoman cara
berpikir, bukan data, jadi sama untuk model apa pun dan bisa kamu ubah sebagai teks biasa. Hasil analisisnya laporan
manajemen, bukan laporan keuangan atau pajak resmi. Tool `kirim_laporan` mengirim file laporan NotebookLM ke nomor owner
yang bertanya (tidak bisa ke nomor lain); mengunggahnya ke NotebookLM tetap dikerjakan owner. `ASISTEN_AKSI=tidak`
mengembalikan WhatsApp ke jawaban saja. Kalimat yang diawali kata perintah ("setuju ...", "tolak ...", "balas ...") tetap dijawab daftar perintah, bukan AI.

Mesin asistennya dipilih lewat `ASISTEN_PENYEDIA`: `deepseek` (bawaan, `AI_KONSUL_*`) atau `claude` (Claude Code lewat
`claude -p`). Alat, aturan, penjaga klaim, dan konfirmasi `ya <kode>` sama untuk keduanya; yang beda hanya siapa yang
memilih tool. Dengan `claude`, CLI dijalankan terkunci: tanpa tool bawaan (tidak ada shell, berkas, atau web), tanpa
skill atau pengaturan pengguna, dari folder kosong dengan env minimal (kunci DeepSeek, password web, dan secret bridge
tidak ikut), dan tanpa menyimpan sesi. Satu-satunya alatnya server MCP di `127.0.0.1` milik proses back office sendiri,
dengan token sekali pakai yang terikat ke nomor owner yang bertanya, jadi back office tetap satu-satunya yang menyentuh
database. Kalau CLI gagal (belum login, izin habis, lewat 120 detik) dan `AI_KONSUL_*` terisi, jawaban dilanjutkan di
model itu; kalau tidak, owner menerima pesan generik dan galat lengkapnya hanya di log. Mulai 10 hari sebelum izin
akses habis, pusat diberi tahu (maksimal sekali per 12 jam). Tanya AI di web tetap memakai `AI_KONSUL_*`. Pemasangan di
VPS ada di [PASANG-VPS.md](../../docs/PASANG-VPS.md); `npm run cek-asisten` mencoba mesin aslinya (database di memori,
tanpa WhatsApp).

**Laporan untuk NotebookLM:** file Markdown berisi ringkasan keuangan, cabang, menu, biaya, bahan, dan komplain.
Unduh di web (menu Laporan, ada contoh perintah NotebookLM) atau ketik `laporan [harian|mingguan|bulan ini|bulanan|
triwulan]` dari nomor pusat. Dikirim sendiri ke pusat: harian 22.30, mingguan Senin 06.00, bulanan tanggal 1,
triwulan awal triwulan; atur dengan `LAPORAN_OTOMATIS` (kosong = mati). Periode tanpa data tidak dikirim. Membuat
Video Overview atau infografiknya tetap dikerjakan owner di NotebookLM.

**Unggah laporan ke NotebookLM (opsional):** kalau `NOTEBOOKLM_CLIENT_ID`, `NOTEBOOKLM_CLIENT_SECRET`, dan
`NOTEBOOKLM_PROJECT` terisi, laporan yang sama bisa diunggah sebagai sumber ke satu notebook di akun Google pribadi owner,
lewat Gemini Notebook API (public preview: hanya akun pribadi, bukan Workspace). Sekali saja admin menjalankan
`npm run notebooklm-masuk` dan owner login di Google; izinnya (refresh token) tersimpan di `runtime/notebooklm.json`,
di luar git. Dari WhatsApp pusat:

- `notebooklm harian` (atau `mingguan`, `bulan ini`, `bulanan`, `triwulan`) mengunggah laporannya; `ulang` di belakangnya
  mengunggah lagi. `notebooklm status` melihat sambungan dan unggahan terakhir. `notebooklm baru` membuka notebook baru
  untuk unggahan berikutnya (notebook lama penuh: batasnya 50 sumber di akun gratis).
- Asisten bisa **mengusulkan** unggahan (`usul_unggah_notebooklm`): yang dipilihnya hanya jenis laporan, isinya disusun
  kode (tanpa nama dan nomor customer), tujuannya selalu notebook milik owner, dan baru jalan sesudah `ya <kode>`.

API-nya belum bisa menghapus sumber, jadi unggahan permanen sampai owner menghapusnya sendiri di NotebookLM; karena itu
laporan yang sama tidak diunggah dua kali ke notebook yang sama (tabel `unggahan_notebooklm`, kecuali `ulang`). Sumber
diproses asinkron: hasilnya dikabarkan sesudah selesai, atau "masih diproses" kalau lewat 2 menit. Semua galat Google
dijawab dengan pesan yang bisa dibaca owner (akun Workspace, belum pernah membuka notebook.google.com, kuota, izin
habis); detail teknisnya hanya di log.

Orang di outlet yang sekarang disebut **manager** (sementara); nama internal di kode masih `kasir`.
Data contoh untuk presentasi: `docs/DEMO.md`. Data sebulan untuk back office Banjoemas di laptop: `docs/DEMO-BANJOEMAS.md`.

## Pengingat otomatis

Dikirim ke WhatsApp kasir. Bot hanya mengingatkan, status pesanan tidak diubah sendiri.

| Keadaan | Pengingat |
| --- | --- |
| Bukti bayar belum dicek | 3x tiap 5 menit, lalu pusat |
| Lewat jam ambil, belum `siap` | 3x tiap 10 menit, lalu pusat |
| Sudah siap, belum `diambil` | 30 menit sesudah jam ambil, maksimal 3x tiap 30 menit |
| Cash hampir hangus | sekali, 10 menit sebelumnya |
| Permintaan pindah belum dijawab | 2x tiap 5 menit, lalu outlet asal dikabari |
| 30 menit sebelum jam tutup | satu daftar pesanan yang belum tuntas |

`diambil semua` menandai semua yang berstatus siap, sesudah dikonfirmasi. Rating tidak diminta kalau `diambil`
baru ditandai lebih dari 2 jam sesudah siap.

## Aturan yang dipegang kode

- Pesanan hanya menjadi lunas lewat perintah `lunas` dari kasir outlet tersebut. Foto bukti atau pengakuan
  customer tidak mengubah status.
- Cash: tidak dimasak sebelum kasir mengetik `lunas`. Hangus kalau belum dibayar sampai `BATAS_BAYAR_MENIT`
  sesudah jam rencana datang. Pre-order untuk hari lain (hampers) hanya bisa QR.
- Satu customer hanya boleh punya satu pesanan yang belum dibayar.
- Belum dibayar dan tanpa bukti: kedaluwarsa setelah `BATAS_BAYAR_MENIT`. Dengan bukti: kasir diingatkan,
  lalu dinaikkan ke pusat.
- Sudah ada pembayaran: bot tidak membatalkan atau menjanjikan refund sendiri.
- Menu dengan `min_hari` (hampers: 3) membuat seluruh pesanan diambil di tanggal tersebut. Nomornya 901 ke atas dan
  tidak diulang tiap hari; kasir melihatnya dengan `terjadwal` dan diingatkan saat `buka` pada harinya.
- Outlet hanya menerima pesanan setelah kasir `buka` pada hari itu dan masih dalam jam terima pesanan.
- QR yang diunggah dan terbaca sebagai QRIS diisi nominal pesanan sebelum dikirim (`src/qris.js`). Ini bukan jalur resmi
  dari penyedia QRIS dan tidak memberi tahu apakah uangnya masuk. Gambar yang tidak terbaca dikirim apa adanya.
- Perubahan data dan pesan keluar disimpan dalam satu transaksi (outbox), pesan masuk dobel diabaikan.

## AI

Aktif kalau `AI_*` di `.env` diisi (endpoint format OpenAI). Untuk customer, model harus mendukung *tool calling*.

**Customer (agent):** AI memegang obrolan dan memilih tool; **kode** yang memegang data (`src/agen/`).

- Keranjang, harga, stok, outlet, dan pembuatan pesanan hanya lewat tool yang divalidasi kode. Menu karangan, stok
  habis, dan nama yang tidak disebut customer ditolak.
- Ringkasan, nomor pesanan, QR, dan instruksi bayar disusun kode, bukan AI.
- Satu balasan paling banyak satu pertanyaan, selalu di paling akhir (`src/dialog.js`). Teks buatan AI yang
  melanggar disusun ulang oleh kode.
- Pesanan baru bisa dibuat kalau ringkasan terbaru sudah tampil di pesan sebelumnya **dan** pesan terakhir customer
  menyebut cara bayarnya.
- Balasan yang mengaku sudah mencatat / sudah lunas / sudah diteruskan padahal tidak, atau menyebut harga yang tidak
  ada, ditahan dan diperbaiki sekali; kalau masih salah, diganti pesan dari kode.
- Pesanan yang sudah ada uang atau bukti bayarnya tidak bisa diubah. Kalau pembayaran masuk saat customer sedang
  mengubah, draf perubahannya dibuang supaya tidak terpesan dua kali.
- Penilaian hanya dicatat kalau customer menyebutnya (recommended atau tidak), bukan ditebak AI dari nada chat.
- AI tidak bisa menandai lunas. Itu tetap hanya perintah kasir.
- Yang dikirim ke penyedia AI: isi chat customer 6 jam terakhir (termasuk balasan bot dan pesan kasir), nama,
  keranjang, status pesanan, daftar menu dan outlet. Nomor telepon tidak dikirim, kecuali diketik di chat.
  Riwayat chat dihapus dari database setelah 3 hari.

Pengaman di atas mencegah kesalahan yang menyangkut data dan uang, tapi AI tetap bisa salah paham atau salah bicara.
Ringkasan sebelum bayar adalah pemeriksaan terakhir oleh customer.

**Kasir:** untuk ketikan yang bukan perintah singkat. AI hanya menerjemahkan ke salah satu perintah yang sudah ada.

- Yang mengubah sesuatu (lunas, siap, diambil, batal, refund, pindah, stok, buka/tutup, balas) selalu ditanyakan
  "ya / tidak" dulu. Pertanyaan konfirmasi berlaku 3 menit.
- Nomor dan nama pesanan hanya dipakai kalau benar tertulis di ketikan kasir. Dua pesanan yang cocok, tafsiran yang
  meragukan, atau nomor dan nama yang tidak sejalan membuat bot bertanya dulu.
- Yang dikirim ke penyedia AI: ketikan kasir, daftar menu, dan daftar outlet. Data pesanan dan customer dari database
  tidak dikirim.
- Kalau AI gagal atau mati, tidak ada yang dijalankan dan perintah singkat tetap bisa dipakai.

Perintah singkat (`lunas 12`) langsung dijalankan tanpa konfirmasi. Ketikan berakhiran tanda tanya tidak pernah
mengubah apa pun.

AI tetap bisa salah menafsirkan ketikan kasir. Pengamannya adalah kasir membaca pertanyaan konfirmasi sebelum menjawab "ya".

## Data

- `data/menu.json`: menu dan harga (seragam untuk semua outlet). `pajak_persen` ditambahkan di atas harga menu (sekarang 10);
  isi 0 kalau harga sudah termasuk pajak. `grup` mengelompokkan daftar panjang, `pilihan` ditanyakan ke customer
  (rasa, minuman paket Plus; opsi bisa mengikuti stok menu lain), `bahan` dipakai perintah `habis <bahan>`,
  `min_hari` untuk pesan beberapa hari sebelumnya, `keterangan_grup` tampil di atas daftar.
- `data/resep.json`: daftar bahan, harga, dan takaran contoh. Hanya dibaca selagi database belum punya bahan.
- `data/stiker/`: stiker WhatsApp (`.webp` 512x512, di bawah 100 KB). Dikirim tepat sebelum pesan teksnya:
  `sapa` (balasan pertama sesudah 6 jam tidak ada obrolan, kalau ada outlet yang menerima pesanan), `pesanan`
  (pesanan tercatat), `bukti` (bukti atau pengakuan bayar diterima, tunggu dicek), `lunas` lalu `proses` (manager
  mengetik `lunas`), `selesai` (pesanan diambil, sebelum ditanya penilaian). Ganti stiker cukup dengan menimpa filenya; hapus filenya kalau tidak mau dikirim.
- `data/gambar/`: foto per menu (`item/`) dan gambar daftar (`daftar/`). Setelah mengubah menu atau foto jalankan
  `python alat/gambar_daftar.py` (butuh Pillow), karena nama dan harga tertulis di gambarnya.
- `data/outlet.json`: data awal outlet. Sesudah ada simpanan dari web, database yang berlaku.
  `lat`/`lng` dipakai untuk pencarian dari share lokasi,
  `maps` (link https) dikirim di konfirmasi pesanan. Yang sekarang link contoh.
- Ubah `"dummy": true` menjadi `false` setelah diisi data asli. Perubahan data berlaku setelah bot dijalankan ulang.
- Database SQLite di `runtime/`, berisi data customer. Jangan di-commit.

## Struktur

```
src/app.js          router peran, antrean per pengirim, transaksi
src/alur/           percakapan customer, perintah kasir (singkat dan bebas), pusat
src/web/            web pusat
src/agen/           agent percakapan customer (instruksi, tool, pengaman)
src/ai.js           penafsir ketikan kasir (dan cadangan menu customer)
src/toko.js         aturan bisnis dan akses data
src/wa.js           satu-satunya bagian yang tahu Baileys
src/kirim.js        pengirim outbox dengan percobaan ulang
src/tugas.js        tugas berkala (kedaluwarsa, pengingat)
```

## Asumsi sementara (perlu dikonfirmasi)

Bayar QR di muka atau cash di kasir (disiapkan setelah dibayar), pre-order hari yang sama (kecuali hampers, H-3), menu dan harga seragam, disiapkan setelah lunas,
refund manual, jam 10.00-22.00 dengan pesanan terakhir 21.30, harga menu belum termasuk pajak 10%.

Tentang menu, yang juga perlu dicek:

- Pilihan rasa Original/Western hanya di ayam satuan, Paket Mantap, dan Combo. Trio, Makmur, ricebox, hampers tidak.
- Paket Plus: customer memilih Le Minerale atau Teh Pucuk, satu jenis untuk seluruh paket.
- Semua paket, termasuk ricebox dan hampers, dianggap berayam (ikut tertutup oleh `habis ayam`).
- Keterangan jenis nasi per nomor paket disimpulkan dari foto menu.
- Foto dipotong dari screenshot, resolusinya kecil. Pili-pili, saus 60 ml, dan ricebox belum punya foto.
- Stok diperiksa untuk hari ini, juga saat memesan hampers untuk hari lain.

## Belum ada

Kasir offline dan printer struk, akun web per orang (sekarang satu password), kelola menu dari web, QRIS dinamis resmi (lunas otomatis), WhatsApp API resmi, DM Instagram, Roscik Poin, big order.
Rekap hanya menghitung yang tercatat; penjualan yang tidak dimasukkan kasir tidak ikut.

Baileys bukan API resmi WhatsApp, jadi nomor bisa diblokir. Untuk rollout banyak outlet gunakan API resmi.
