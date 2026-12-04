// Menguji AI asli dari .env dengan kalimat contoh. Tidak menyentuh database atau WhatsApp. Jalankan: npm run cek-ai
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const { muatConfig } = require('./config');
const { buatAI } = require('./ai');

const config = muatConfig();
const ai = buatAI(config);
if (!ai) {
  console.error('AI_API_KEY, AI_BASE_URL, dan AI_MODEL belum lengkap di .env.');
  process.exit(1);
}

const menu = config.menu.item.map(({ id, nama }) => ({ id, nama }));
const bahan = [...new Set(config.menu.item.flatMap((i) => i.bahan || []))];
const outlet = config.outlet.map(({ kode, nama }) => ({ kode, nama }));

// [ketikan kasir, yang diharapkan]. aksi null = AI harus mengaku tidak yakin.
const KASIR = [
  ['si budi udah transfer ya', { aksi: 'lunas', nama: 'budi' }],
  ['no 12 duitnya udh masuk', { aksi: 'lunas', nomor: 12 }],
  ['punya sari udah mateng', { aksi: 'siap', nama: 'sari' }],
  ['yang nomer 3 udah diambil orangnya', { aksi: 'diambil', nomor: 3 }],
  ['cancel pesanan 5, kompornya mati', { aksi: 'batal', nomor: 5 }],
  ['ayamnya abis nih', { aksi: 'habis', menu: '*ayam' }],
  ['ayam udah ada lagi', { aksi: 'ada', menu: '*ayam' }],
  ['ada orderan apa aja hari ini', { aksi: 'pesanan' }],
  ['budi udah bayar belum sih', { aksi: ['lihat', 'pesanan', null] }],
  ['nanti aja gue lunasin yang 4', { aksi: null }],
  ['jangan dibatalin dulu yang 7', { aksi: null }],
  ['makasih ya', { aksi: null }],
];
const CUSTOMER = [
  ['mau paket mantap 1 dua ya', true],
  ['ada parkiran ga?', false],
];

async function main() {
  let salah = 0;
  for (const [teks, harap] of KASIR) {
    const mulai = Date.now();
    const hasil = await ai({ jenis: 'kasir', teks, menu, bahan, outlet });
    const cocok = Object.entries(harap).every(([k, v]) => {
      const dapat = k === 'aksi' ? hasil?.aksi ?? null : hasil?.[k];
      if (Array.isArray(v)) return v.includes(dapat);
      return k === 'nama' ? String(dapat).toLowerCase().includes(v) : dapat === v;
    });
    if (!cocok) salah += 1;
    console.log(`${cocok ? 'OK   ' : 'BEDA '} kasir    "${teks}" -> ${JSON.stringify(hasil)} (${Date.now() - mulai} ms)`);
  }
  for (const [teks, adaItem] of CUSTOMER) {
    const mulai = Date.now();
    const hasil = await ai({ teks, katalog: menu });
    const cocok = hasil.length > 0 === adaItem;
    if (!cocok) salah += 1;
    console.log(`${cocok ? 'OK   ' : 'BEDA '} customer "${teks}" -> ${JSON.stringify(hasil)} (${Date.now() - mulai} ms)`);
  }
  console.log(`\n${KASIR.length + CUSTOMER.length - salah} dari ${KASIR.length + CUSTOMER.length} sesuai harapan.`);
  console.log('Kalau semuanya null dan ada pesan "AI tidak tersedia", periksa key, base URL, dan nama model.');
}

main();
