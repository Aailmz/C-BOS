# Alur sistem dan daftar tes

Diagram tampil di GitHub. Di VS Code, pasang ekstensi *Markdown Preview Mermaid Support* kalau diagramnya hanya muncul
sebagai teks, lalu tekan `Ctrl+Shift+V`.

## Persiapan (simulator, tanpa WhatsApp)

```
node src/sim.js --web
```

| Apa | Di mana |
| --- | --- |
| Web owner | http://localhost:3100, password `demo-roscik-123` |
| Layar outlet | Web owner > Data outlet > Outlet Contoh 1 > buat PIN, lalu http://localhost:3100/s/CTH1 |
| WhatsApp customer, manager, pusat | Terminal: `/c`, `/k CTH1`, `/p` untuk berganti peran, `/gambar` untuk kirim foto |

Sesudah mengklik sesuatu di web, tekan Enter di terminal supaya pesan WhatsApp-nya tampil. Data hilang saat
simulator ditutup.

## 0. Peta besar

```mermaid
flowchart LR
    C["Customer<br/>WhatsApp"]
    K["Kasir dan dapur<br/>web /s/KODE + PIN"]
    M["Manager outlet<br/>WhatsApp"]
    O["Owner / pusat<br/>web + WhatsApp"]

    S[("Satu sistem<br/>satu database")]

    C -->|pesan, bukti bayar, penilaian| S
    K -->|jual, lunas, siap, stok| S
    M -->|lunas, biaya, menipis| S
    O -->|setujui biaya, kirim bahan, resep| S

    S -->|nomor pesanan, QR, kabar siap| C
    S -->|antrean dapur, kiriman datang| K
    S -->|pesanan baru, pengingat| M
    S -->|laba rugi, peringatan, laporan| O
```

Urutan tes yang disarankan:

```mermaid
flowchart LR
    T0["Persiapan"] --> T1["1. Hitung stok awal"] --> T2["2. Pesanan WA"] --> T3["3. Jual di kasir"]
    T3 --> T4["4. Stok dan menipis"] --> T5["5. Kiriman"] --> T6["6. Biaya"] --> T7["7. Laba, AI, laporan"]
```

## 1. Hitung stok awal

Layar outlet > tab **Bahan** > isi Ayam `50`, Beras `5000` > Simpan.

- [ ] Web owner > Stok bahan: Ayam 50, Beras 5.000, tanpa selisih (hitungan pertama = stok awal)
- [ ] Layar kru tidak memperlihatkan stok menurut catatan

## 2. Pesanan customer lewat WhatsApp

```mermaid
flowchart TD
    A["Manager ketik buka"] --> B["Customer chat"]
    B --> C["Pilih menu, rasa, saus, minum"]
    C --> D["Sebut nama"]
    D --> E["Ringkasan + pajak 10%"]
    E --> F{"Cara bayar"}
    F -->|QR| G["QR bernominal dikirim"]
    F -->|Cash| H["Datang ke kasir, sebut nomor"]
    G --> I["Customer kirim bukti"]
    G -->|30 menit tanpa bukti| X["KEDALUWARSA"]
    H -->|lewat 30 menit dari jam datang| X
    I --> J{"Uang masuk?<br/>dicek manusia"}
    H --> J
    J -->|tidak| Y["batal + alasan<br/>BATAL"]
    J -->|ya: lunas| L["DIPROSES<br/>bahan terpotong"]
    L -->|siap| M["SIAP<br/>customer dikabari"]
    M -->|diambil| N["DIAMBIL"]
    N --> R["Ditanya penilaian"]
    R -->|tidak recommended| P["Diteruskan ke pusat"]
```

Ketik di terminal, satu per baris:

```
/k CTH1
buka
/c
halo
1
1
1
1
0
0
Budi
1
/gambar
/k CTH1
lunas 1
siap 1
diambil 1
/c
👍
```

- [ ] Total Rp30.250 (Rp27.500 + pajak Rp2.750)
- [ ] Bukti bayar **tidak** membuat lunas sendiri; baru lunas sesudah `lunas 1`
- [ ] Customer menerima kabar lunas, kabar siap, lalu ditanya penilaian
- [ ] Stok Ayam di web turun 1

Tanpa AI (seperti di atas) customer memakai menu bernomor. Dengan `AI_*` di `.env`, urutannya sama tetapi customer
mengetik bebas.

## 3. Penjualan langsung di kasir

```mermaid
flowchart TD
    A["Tab Jual: pilih menu"] --> B{"Bayar"}
    B -->|Tunai| D["DIPROSES<br/>masuk antrean dapur"]
    B -->|QRIS| C["Tampil QR bernominal"]
    C --> E{"Uang masuk?"}
    E -->|ya: Sudah dibayar| D
    E -->|tidak: Batalkan| X["BATAL"]
    D --> F["Tab Dapur: Siap"] --> G["Tab Pesanan: Sudah diambil"]
```

- [ ] Jual 3 porsi Paket Mantap 1, tunai: langsung muncul di tab Dapur, stok Ayam turun 3
- [ ] Jual lagi pakai QRIS, scan dengan m-banking: nominal terisi otomatis. **Jangan dibayar**, itu QR contoh. Lalu Batalkan di tab Pesanan
- [ ] Penjualan yang dibatalkan tidak memotong stok

## 4. Stok, bahan terbuang, dan bahan menipis

```mermaid
flowchart TD
    J["Pesanan lunas"] -->|resep| P["Stok menurut catatan"]
    D["Barang datang"] -->|tambah| P
    B["Bahan terbuang + foto"] -->|kurang| P
    H["Kru hitung fisik"] --> C{"Sama dengan catatan?"}
    P --> C
    C -->|kurang| W["Pusat dikabari<br/>masuk laba rugi"]
    C -->|sama / lebih| OK["Catatan disesuaikan"]
    P --> M{"Sisa di bawah minimum,<br/>atau kurang dari 2 hari pakai?"}
    M -->|ya| N["Daftar menipis<br/>web, WA, kiriman pagi"]
```

- [ ] Bahan > hitung Ayam `40`: pusat menerima "Stok kurang"
- [ ] Bahan > terbuang 1 Ayam: ditolak tanpa foto, tercatat dengan foto
- [ ] Web owner > Stok bahan > Resep dan harga bahan > minimum Ayam `100` > Simpan, lalu terminal `/p`, `menipis`: Ayam muncul **dengan** sisa
- [ ] Terminal `/k CTH1`, `menipis`: Ayam muncul **tanpa** angka sisa

## 5. Kiriman dapur pusat

```mermaid
flowchart TD
    A["Owner: menu Kiriman"] --> B["DIKIRIM<br/>stok belum bertambah"]
    B --> C["Manager dikabari lewat WA"]
    B -->|salah catat| X["Batalkan"]
    C --> D["Kru hitung barang<br/>tanpa lihat jumlah kirim"]
    D --> E["DITERIMA<br/>stok bertambah"]
    E --> F{"Sama dengan yang dikirim?"}
    F -->|tidak| G["Pusat dikabari<br/>selisih masuk laba rugi cabang"]
    F -->|ya| OK["Selesai"]
```

- [ ] Kiriman > Outlet Contoh 1, Ayam `20`: tab Bahan di outlet berlencana 1
- [ ] Layar kru tidak memperlihatkan angka 20
- [ ] Terima `18`: pusat dikabari selisih 2, stok bertambah 18
- [ ] Buat satu kiriman lagi lalu batalkan: hilang dari layar kru

## 6. Biaya cabang

```mermaid
flowchart TD
    A["Manager ketik biaya"] --> B["Foto nota"] --> C["Kategori"] --> D["Nominal"] --> E["Keterangan"] --> F{"ya / batal"}
    F -->|ya| G["MENUNGGU"]
    F -->|batal| X["Tidak disimpan"]
    G --> H{"Owner"}
    H -->|setuju| I["DISETUJUI<br/>masuk laba rugi"]
    H -->|tolak + alasan| J["DITOLAK"]
    K["Gaji dan sewa:<br/>diisi owner di web"] --> I
    I -->|salah catat| L["DIBATALKAN"]
```

```
/k CTH1
biaya
/gambar
3
25000
gas
ya
/p
biaya
setuju 1
```

- [ ] Sebelum disetujui, Laba rugi menampilkan peringatan ada biaya menunggu
- [ ] Sesudah `setuju 1`, baris Gas Rp25.000 muncul di Laba rugi
- [ ] Web owner > Biaya: tambah Gaji, langsung berlaku

## 7. Laba rugi, Tanya AI, dan laporan

```mermaid
flowchart LR
    S["Penjualan tanpa pajak"] --> L["Laba kotor"]
    M["- modal bahan<br/>- terbuang<br/>- selisih stok<br/>- selisih kiriman"] --> L
    L --> N["Laba bersih"]
    O["- biaya operasional<br/>yang disetujui"] --> N
    N --> W["Web: Laba rugi"]
    N --> A["Tanya AI<br/>web / WA pusat"]
    N --> R["File laporan<br/>untuk NotebookLM"]
```

- [ ] Penjualan di Laba rugi **tanpa pajak**. Dashboard dan `rekap` menghitung **dengan** pajak, jadi angkanya memang beda
- [ ] Ada peringatan resep masih contoh
- [ ] Terminal `/p`, `laporan harian`: file `.md` disebut di terminal, tanpa nama dan nomor customer
- [ ] Web owner > Laporan: bisa diunduh
- [ ] Tanya AI (hanya kalau `AI_KONSUL_API_KEY` atau `AI_*` diisi): jawabannya cocok dengan angka di web
- [ ] Asisten di WhatsApp pusat: "tolong setujui biaya 1" membalas dengan pesan 🔔 Usulan beserta `ya <kode>`, dan biayanya masih menunggu
- [ ] Balas `ya <kode>` dari nomor pusat yang sama: biaya disetujui. `batal <kode>`, kode kedaluwarsa (10 menit), atau nomor lain: tidak ada yang berubah
- [ ] Biaya di atas `ASISTEN_AMBANG_BIAYA` ditolak asisten dan disuruh memakai `setuju <no>`
- [ ] "Kirimkan laporan bulan ini ke aku": file `.md` datang ke nomor pusat itu saja, dan asisten tidak mengaku sudah mengunggahnya ke NotebookLM
- [ ] "Food cost kita sehat nggak?": jawabannya memakai angka dari data, menyebut kisaran umum sebagai pandangan umum, dan menyebut kalau resep masih contoh
- [ ] NotebookLM (hanya kalau `NOTEBOOKLM_*` diisi), sesudah `npm run notebooklm-masuk`: "notebooklm status" menjawab terhubung; "notebooklm harian" membalas ⏳ lalu ✅ dan sumbernya muncul di notebook "C-BOS ..." di notebook.google.com
- [ ] NotebookLM: mengetik "notebooklm harian" lagi ditolak (sudah diunggah); "notebooklm harian ulang" mengunggah lagi; akun Workspace atau akun yang belum pernah membuka notebook.google.com mendapat pesan yang jelas
- [ ] NotebookLM lewat asisten: "masukkan laporan bulan ini ke notebooklm" membalas dengan usulan 🔔 UNGGAH; belum ada yang masuk ke NotebookLM sebelum `ya <kode>`, lalu hasilnya ✅ menyusul
- [ ] Mesin Claude Code (hanya kalau `ASISTEN_PENYEDIA=claude`): `npm run cek-asisten` lulus semua pemeriksaan. Asisten memperkenalkan diri dengan `NAMA_ASISTEN` tanpa menyebut vendor atau model
- [ ] Mesin Claude Code, CLI dimatikan atau belum login: owner tetap dijawab model cadangan (atau pesan generik kalau `AI_KONSUL_*` kosong), tanpa kata "login" atau nama mesin di WhatsApp

## Yang tidak bisa dites di simulator

| Hal | Cara mengetesnya |
| --- | --- |
| Pesan, foto, dan file lewat WhatsApp | `npm start` dengan nomor tes |
| Upload foto dari HP outlet | Web lewat HTTPS (`DEPLOY.md`) |
| Pengingat, kedaluwarsa, laporan terjadwal | Butuh menunggu jamnya; sudah dicakup `npm test` |
| QRIS asli milik resto | Unggah di Data outlet, scan, cek nama penerima dan nominal |
