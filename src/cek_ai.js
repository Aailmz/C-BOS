// Menguji AI asli dari .env: percakapan customer (agent) dari awal sampai pesanan jadi, lalu terjemahan ketikan kasir.
// Memakai database di memori, jadi tidak menyentuh data asli atau WhatsApp. Jalankan: npm run cek-ai
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const { muatConfig } = require('./config');
const { buatAI } = require('./ai');
const { buatLLM } = require('./agen/llm');
const { bukaDb } = require('./db');
const { buatApp } = require('./app');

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

// Percakapan dengan koreksi di tengah jalan. Mengembalikan true kalau pesanan yang jadi sesuai.
async function cekAgen() {
  const kode = config.outlet[0].kode;
  const kasir = '6280000000101@s.whatsapp.net';
  const cust = '6280000000500@s.whatsapp.net';
  const uji = muatConfig({ ...process.env, KASIR: `${kode}:6280000000101`, PUSAT: '', WEB_PASSWORD: '', JAM_BUKA: '00:00', LAST_ORDER: '23:58', JAM_TUTUP: '23:59' });
  const db = bukaDb(':memory:');
  const asli = buatLLM(uji);
  let gagal = 0;
  const llm = (...a) => asli(...a).catch((err) => { gagal += 1; throw err; });
  const app = buatApp({ db, config: uji, llm });
  await app.terima({ id: 'k', jid: kasir, teks: 'buka' });

  const naskah = [
    'halo kak',
    'mau paket mantap 1 dua dong, yang original',
    'eh salah, yang original satu aja. terus tambah satu lagi yang western',
    'udah itu aja, ga usah sambel sama minum',
    'atas nama Budi ya',
    'oke udah bener, tampilin totalnya dong',
    'cash aja deh',
  ];
  let n = 0;
  for (const teks of naskah) {
    if (db.prepare('SELECT 1 FROM pesanan').get()) break;
    const batas = db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM outbox').get().m;
    console.log(`\nCUSTOMER: ${teks}`);
    const mulai = Date.now();
    await app.terima({ id: `c${++n}`, jid: cust, teks });
    for (const b of db.prepare('SELECT teks FROM outbox WHERE id > ? AND tujuan = ?').all(batas, cust)) console.log(`BOT: ${b.teks}`);
    console.log(`(${Date.now() - mulai} ms)`);
  }

  const p = db.prepare('SELECT * FROM pesanan').get();
  const isi = p ? db.prepare('SELECT menu_id, qty, pilihan FROM pesanan_item WHERE pesanan_id = ?').all(p.id)
    .map((i) => `${i.qty}x ${i.menu_id} ${i.pilihan || ''}`).sort() : [];
  const cocok = !gagal && p?.metode === 'TUNAI' && p.nama === 'Budi' && JSON.stringify(isi) === JSON.stringify(['1x MT1 ["Original"]', '1x MT1 ["Western"]']);
  console.log(`\n${cocok ? 'OK' : 'BEDA'}  percakapan customer: ${p ? `pesanan ${p.metode} atas nama ${p.nama}: ${isi.join(', ')}` : 'pesanan tidak jadi dibuat'}${gagal ? ` (AI gagal ${gagal} kali)` : ''}\n`);
}

async function main() {
  await cekAgen();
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

main().catch((err) => {
  console.error('Pemeriksaan gagal:', err.message);
  process.exit(1);
});
