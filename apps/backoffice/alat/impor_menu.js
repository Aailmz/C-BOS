// Membuat folder data back office dari menu bot pemesanan dine-in (skema Kang Bawor).
// Jalankan: node alat/impor_menu.js <folder bot itu> [folder tujuan] [kode outlet]
// Aman dijalankan ulang sesudah menu berubah: id menu lama dipertahankan, jadi resep tidak lepas,
// dan outlet.json serta nama merek yang sudah diubah tidak ditimpa.
const fs = require('fs');
const path = require('path');

const AKAR = path.join(__dirname, '..');
const baca = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const tulis = (file, isi) => fs.writeFileSync(file, `${JSON.stringify(isi, null, 2)}\n`);

function imporMenu({ asal, tujuan, kodeOutlet = 'RST1' }) {
  const menu = baca(path.join(asal, 'data_menu', 'menu.json'));
  const info = baca(path.join(asal, 'data_menu', 'info_resto.json'));
  const fileMenu = path.join(tujuan, 'menu.json');
  const fileOutlet = path.join(tujuan, 'outlet.json');
  const lama = fs.existsSync(fileMenu) ? baca(fileMenu) : { item: [] };

  const idLama = new Map(lama.item.filter((m) => m.sku).map((m) => [m.sku, m.id]));
  let terakhir = Math.max(0, ...lama.item.map((m) => Number(/\d+$/.exec(m.id)?.[0] || 0)));
  const grup = new Map(menu.kategori.map((k) => [k.id, k.nama]));

  const item = menu.item.flatMap((m) => m.varian.map((v) => ({
    id: idLama.get(v.sku) || `M${++terakhir}`,
    sku: v.sku,
    nama: m.varian.length > 1 ? `${m.nama} (${v.label})` : m.nama,
    kategori: m.jenis === 'minuman' ? 'minum' : 'alacarte',
    grup: grup.get(m.kategori) || m.kategori,
    harga: v.harga,
  })));
  // Yang sudah hilang dari menu sumber tetap disimpan, supaya penjualan lama dan resepnya tidak jadi tanpa nama
  const ada = new Set(item.map((m) => m.sku));
  const hilang = lama.item.filter((m) => m.sku && !ada.has(m.sku));

  fs.mkdirSync(tujuan, { recursive: true });
  const nama = String(info.nama_resto || menu.restoran?.nama || menu.restoran || 'Resto').trim();
  tulis(fileMenu, {
    merek: lama.merek || nama,
    pajak_persen: info.pajak?.ppn_persen ?? 0,
    item: [...item, ...hilang],
  });

  const outletBaru = !fs.existsSync(fileOutlet);
  if (outletBaru) {
    const alamat = String(info.alamat || '').trim() || '-';
    const bagian = alamat.split(',').map((x) => x.replace(/\b\d{5}\b/, '').trim()).filter(Boolean);
    const kota = bagian.at(-1) || '-';
    tulis(fileOutlet, { outlet: [{ kode: kodeOutlet, nama, kota, area: bagian.at(-2) || kota, alamat }] });
  }

  // Pilihan (level pedas, panas/dingin, dll) tidak ikut: resepnya mengikuti menu saja
  const berpilihan = menu.item.filter((m) => m.pilihan?.length).length;
  return { jumlah: item.length, baru: item.filter((m) => !idLama.has(m.sku)).length, hilang: hilang.length, berpilihan, outletBaru };
}

if (require.main === module) {
  const [asal, tujuan = 'data-kantor', kodeOutlet] = process.argv.slice(2);
  if (!asal) {
    console.error('Pakai: node alat/impor_menu.js <folder bot pemesanan> [folder tujuan] [kode outlet]');
    process.exit(1);
  }
  const folder = path.resolve(AKAR, tujuan);
  if (folder === path.join(AKAR, 'data')) {
    console.error('Folder data/ milik bot ini sendiri, pakai nama lain.');
    process.exit(1);
  }
  const h = imporMenu({ asal: path.resolve(asal), tujuan: folder, kodeOutlet: kodeOutlet?.toUpperCase() });
  require('../src/config').muatConfig({}, folder);
  console.log(`${h.jumlah} menu ditulis ke ${folder} (${h.baru} baru${h.hilang ? `, ${h.hilang} lama dipertahankan` : ''}).`);
  if (h.outletBaru) console.log('outlet.json dibuat dengan satu outlet. Cek isinya.');
  if (h.berpilihan) console.log(`${h.berpilihan} menu punya pilihan (mis. panas/dingin); resepnya dipakai sama untuk semua pilihan.`);
}

module.exports = { imporMenu };
