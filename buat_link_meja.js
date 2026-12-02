// Link WhatsApp per meja untuk dijadikan QR code di meja. Customer memindai, tinggal tekan kirim, nomor meja tercatat.
// Pakai: node buat_link_meja.js <nomor WA bot> <meja...>
// Contoh: node buat_link_meja.js 081234567890 1-20 VIP1
const [nomor, ...daftar] = process.argv.slice(2);

if (!nomor || daftar.length === 0) {
  console.log('Pakai: node buat_link_meja.js <nomor WA bot> <meja...>\nContoh: node buat_link_meja.js 081234567890 1-20 VIP1');
  process.exit(1);
}

const angka = nomor.replace(/\D/g, '').replace(/^0/, '62');
const meja = daftar.flatMap((d) => {
  const r = d.match(/^(\d+)-(\d+)$/);
  return r ? Array.from({ length: Number(r[2]) - Number(r[1]) + 1 }, (_, i) => String(Number(r[1]) + i)) : [d.toUpperCase()];
});

for (const m of meja) console.log(`Meja ${m}: https://wa.me/${angka}?text=${encodeURIComponent(`Halo, aku di meja ${m}`)}`);
