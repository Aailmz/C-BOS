// Membaca .env dan data/*.json. Data yang salah membuat bot gagal start dengan pesan jelas,
// bukan berjalan dengan harga atau outlet yang keliru.
const fs = require('fs');
const path = require('path');
const { keMenit } = require('./waktu');
const { normalisasiNomor } = require('@cbos/shared/nomor');

const AKAR = path.join(__dirname, '..');
const KATEGORI = ['paket', 'alacarte', 'saus', 'snack', 'minum'];

// Awalan nomor data contoh. 0800 bukan nomor seluler, jadi tidak mungkin milik pengguna WhatsApp.
const AWALAN_CONTOH = '62800';

const jidDariNomor = (nomor) => `${normalisasiNomor(nomor)}@s.whatsapp.net`;

function bacaJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`Gagal membaca ${file}: ${err.message}`);
  }
}

function validasiMenu(menu) {
  if (!Array.isArray(menu.item) || menu.item.length === 0) throw new Error('menu.json: "item" kosong');
  const id = new Set();
  for (const m of menu.item) {
    const label = `menu.json item ${m.id || m.nama || '?'}`;
    if (!/^[A-Z]{1,3}\d{1,3}$/.test(m.id || '')) throw new Error(`${label}: id harus seperti P1 atau AB12`);
    if (id.has(m.id)) throw new Error(`${label}: id dobel`);
    id.add(m.id);
    if (!m.nama) throw new Error(`${label}: nama kosong`);
    if (!KATEGORI.includes(m.kategori)) throw new Error(`${label}: kategori harus salah satu dari ${KATEGORI.join(', ')}`);
    if (!Number.isInteger(m.harga) || m.harga < 0) throw new Error(`${label}: harga harus bilangan bulat >= 0`);
    if (m.bahan && !(Array.isArray(m.bahan) && m.bahan.every((x) => /^[a-z ]+$/.test(x)))) {
      throw new Error(`${label}: bahan harus daftar kata huruf kecil`);
    }
    if (m.min_hari !== undefined && !(Number.isInteger(m.min_hari) && m.min_hari >= 1 && m.min_hari <= 30)) {
      throw new Error(`${label}: min_hari harus 1-30`);
    }
    if (m.pilihan && !['paket', 'alacarte'].includes(m.kategori)) throw new Error(`${label}: pilihan hanya untuk paket dan alacarte`);
  }
  if (!menu.item.some((m) => m.kategori === 'paket' || m.kategori === 'alacarte')) {
    throw new Error('menu.json: minimal satu paket atau ala carte');
  }
  // pilihan: [{ nama, opsi: ["teks" atau { nama, menu: id yang stoknya diikuti }] }]
  const item = menu.item.map((m) => {
    const pilihan = (m.pilihan || []).map((d) => {
      const opsi = (d.opsi || []).map((o) => (typeof o === 'string' ? { nama: o, menu: null } : { nama: o.nama, menu: o.menu || null }));
      if (!d.nama || opsi.length < 2 || opsi.some((o) => !o.nama)) throw new Error(`menu.json item ${m.id}: tiap pilihan butuh nama dan minimal 2 opsi`);
      for (const o of opsi) if (o.menu && !id.has(o.menu)) throw new Error(`menu.json item ${m.id}: opsi merujuk menu ${o.menu} yang tidak ada`);
      return { nama: d.nama, opsi };
    });
    return { ...m, pilihan, bahan: m.bahan || [], minHari: m.min_hari || 0 };
  });
  const pajak = menu.pajak_persen ?? 0;
  if (typeof pajak !== 'number' || pajak < 0 || pajak > 100) throw new Error('menu.json: pajak_persen 0-100');
  return {
    item,
    pajakPersen: pajak,
    dummy: !!menu.dummy,
    keteranganGrup: menu.keterangan_grup || {},
    gambarDaftar: menu.gambar_daftar || {},
    // Nama usaha yang tampil di web, laporan, dan pesan pusat
    merek: String(menu.merek || 'Roscik').trim().slice(0, 60),
  };
}

function validasiOutlet(data) {
  if (!Array.isArray(data.outlet) || data.outlet.length === 0) throw new Error('outlet.json: "outlet" kosong');
  const kode = new Set();
  for (const o of data.outlet) {
    const label = `outlet.json ${o.kode || o.nama || '?'}`;
    if (!/^[A-Z0-9]{2,8}$/.test(o.kode || '')) throw new Error(`${label}: kode harus 2-8 huruf kapital/angka`);
    if (kode.has(o.kode)) throw new Error(`${label}: kode dobel`);
    kode.add(o.kode);
    for (const f of ['nama', 'kota', 'area', 'alamat']) if (!o[f]) throw new Error(`${label}: ${f} kosong`);
    if (o.maps !== undefined && !/^https:\/\/\S+$/.test(o.maps)) throw new Error(`${label}: maps harus link https://`);
  }
  return data.outlet;
}

function bacaKasir(teks, outlet) {
  const peta = new Map(); // nomor -> kode outlet
  for (const bagian of String(teks || '').split(',').map((s) => s.trim()).filter(Boolean)) {
    const [kodeMentah, nomorMentah] = bagian.split(':');
    const kode = String(kodeMentah).trim().toUpperCase();
    const nomor = normalisasiNomor(nomorMentah);
    if (!nomor) throw new Error(`KASIR: "${bagian}" harus berformat KODE:nomor`);
    if (!outlet.some((o) => o.kode === kode)) throw new Error(`KASIR: outlet ${kode} tidak ada di outlet.json`);
    if (peta.has(nomor) && peta.get(nomor) !== kode) throw new Error(`KASIR: nomor ${nomor} dipakai di dua outlet`);
    peta.set(nomor, kode);
  }
  return peta;
}

// Penjualan dibaca dari database bot pemesanan lain (mis. bot dine-in). Yang ditulis ke sana hanya daftar kasir
// dan dapur dari web (sumber.simpanStaf)
function bacaSumber(env, kantor, outlet) {
  if (!env.SUMBER_PENJUALAN) return null;
  // Kalau bot ini juga mencatat penjualan sendiri, angkanya bisa terhitung dua kali
  if (!kantor) throw new Error('SUMBER_PENJUALAN hanya boleh dipakai bersama MODE=kantor');
  const tujuan = String(env.SUMBER_OUTLET || outlet[0].kode).trim().toUpperCase();
  if (!outlet.some((o) => o.kode === tujuan)) throw new Error(`SUMBER_OUTLET: outlet ${tujuan} tidak ada di outlet.json`);
  const mulai = String(env.SUMBER_MULAI || '').trim() || null;
  if (mulai && !/^\d{4}-\d{2}-\d{2}$/.test(mulai)) throw new Error('SUMBER_MULAI harus berformat YYYY-MM-DD');
  return { db: path.resolve(AKAR, env.SUMBER_PENJUALAN), outlet: tujuan, mulai };
}

// Unggah laporan ke NotebookLM lewat akun Google pribadi owner. Aktif kalau ketiganya terisi; sebagian saja = salah ketik.
// Token masuknya disimpan di runtime/ (di luar git), bukan di .env.
function bacaNotebooklm(env, menu, akar) {
  const ambil = (k) => String(env[k] || '').trim();
  const clientId = ambil('NOTEBOOKLM_CLIENT_ID');
  const clientSecret = ambil('NOTEBOOKLM_CLIENT_SECRET');
  const project = ambil('NOTEBOOKLM_PROJECT');
  const terisi = [clientId, clientSecret, project].filter(Boolean).length;
  if (terisi > 0 && terisi < 3) throw new Error('NOTEBOOKLM_CLIENT_ID, NOTEBOOKLM_CLIENT_SECRET, dan NOTEBOOKLM_PROJECT harus diisi bersama-sama');
  return {
    aktif: terisi === 3,
    clientId,
    clientSecret,
    project,
    namaNotebook: ambil('NOTEBOOKLM_NAMA_NOTEBOOK').slice(0, 100) || `C-BOS ${menu.merek}`,
    berkasToken: path.join(akar, 'runtime', 'notebooklm.json'),
  };
}

// DATA_DIR: folder menu dan outlet kalau bukan data/, mis. untuk resto lain dari kode yang sama
function muatConfig(env = process.env, dirData = path.resolve(AKAR, env.DATA_DIR || 'data')) {
  const menu = validasiMenu(bacaJson(path.join(dirData, 'menu.json')));
  const outlet = validasiOutlet(bacaJson(path.join(dirData, 'outlet.json')));
  const kasir = bacaKasir(env.KASIR, outlet);
  const pusat = new Set(String(env.PUSAT || '').split(',').map(normalisasiNomor).filter(Boolean));
  for (const n of pusat) if (kasir.has(n)) throw new Error(`Nomor ${n} tidak boleh jadi kasir sekaligus pusat`);
  // MODE=kantor: back office saja. Chat customer tidak dibalas; penjualan datang dari bot lain.
  const mode = String(env.MODE || '').trim().toLowerCase();
  if (mode && mode !== 'kantor') throw new Error('MODE diisi "kantor" atau dikosongkan');
  const kantor = mode === 'kantor';

  const angka = (nama, bawaan) => {
    const n = Number(env[nama] || bawaan);
    if (!Number.isInteger(n) || n <= 0) throw new Error(`${nama} harus bilangan bulat positif`);
    return n;
  };
  const jam = {
    buka: keMenit(env.JAM_BUKA || '10:00'),
    lastOrder: keMenit(env.LAST_ORDER || '21:30'),
    tutup: keMenit(env.JAM_TUTUP || '22:00'),
  };
  if (!(jam.buka < jam.lastOrder && jam.lastOrder <= jam.tutup)) {
    throw new Error('Urutan jam harus: JAM_BUKA < LAST_ORDER <= JAM_TUTUP');
  }

  // Web pusat hanya aktif kalau passwordnya diisi
  let web = null;
  if (env.WEB_PASSWORD) {
    if (env.WEB_PASSWORD.length < 10) throw new Error('WEB_PASSWORD minimal 10 karakter');
    web = { password: env.WEB_PASSWORD, port: angka('WEB_PORT', 3100), host: env.WEB_HOST || '127.0.0.1' };
  }

  // Opsional: pakai WhatsApp milik bot lain (mis. Kang Bawor) lewat bridge HTTP lokal, tanpa sesi Baileys sendiri
  let bridge = null;
  if (env.WA_BRIDGE_URL) {
    const secret = String(env.WA_BRIDGE_SECRET || '').trim();
    if (secret.length < 10) throw new Error('WA_BRIDGE_SECRET minimal 10 karakter jika WA_BRIDGE_URL diisi');
    bridge = { url: String(env.WA_BRIDGE_URL).trim().replace(/\/+$/, ''), secret };
  }

  const jedaBalas = Number(env.JEDA_BALAS_DETIK || 2);
  if (!(jedaBalas >= 0 && jedaBalas <= 30)) throw new Error('JEDA_BALAS_DETIK harus 0 sampai 30');

  const ai = env.AI_API_KEY && env.AI_BASE_URL && env.AI_MODEL
    ? { key: env.AI_API_KEY, baseUrl: env.AI_BASE_URL, model: env.AI_MODEL }
    : null;
  // Konsultasi owner di web. Diisi AI_KONSUL_API_KEY = DeepSeek (atau lainnya); kosong = ikut AI bot.
  const aiKonsul = env.AI_KONSUL_API_KEY
    ? { key: env.AI_KONSUL_API_KEY, baseUrl: env.AI_KONSUL_BASE_URL || 'https://api.deepseek.com', model: env.AI_KONSUL_MODEL || 'deepseek-flash' }
    : ai;

  // Asisten owner di WhatsApp pusat: baca data rinci dan mengusulkan tindakan yang baru jalan kalau owner membalas "ya <kode>".
  // ASISTEN_AKSI=tidak mengembalikan Tanya AI WhatsApp ke jawaban saja, tanpa tool.
  const aksi = String(env.ASISTEN_AKSI || 'ya').trim().toLowerCase();
  if (aksi !== 'ya' && aksi !== 'tidak') throw new Error('ASISTEN_AKSI diisi "ya" atau "tidak"');
  // Mesin asisten: model API format OpenAI (AI_KONSUL_*), atau Claude Code yang sudah login di mesin ini
  const penyedia = String(env.ASISTEN_PENYEDIA || 'deepseek').trim().toLowerCase();
  if (penyedia !== 'deepseek' && penyedia !== 'claude') throw new Error('ASISTEN_PENYEDIA diisi "deepseek" atau "claude"');
  const asisten = {
    penyedia,
    claude: {
      // Di Windows arahkan ke claude.exe, bukan claude.cmd
      bin: String(env.ASISTEN_CLAUDE_BIN || 'claude').trim(),
      model: String(env.ASISTEN_CLAUDE_MODEL || 'sonnet').trim(),
    },
    aksi: aksi === 'ya',
    nama: String(env.NAMA_ASISTEN || '').trim().slice(0, 40) || `Asisten Bisnis ${menu.merek}`,
    // Biaya di atas ini tidak bisa disetujui lewat asisten; owner memakai perintah "setuju <no>"
    ambangBiaya: angka('ASISTEN_AMBANG_BIAYA', 1000000),
  };

  return {
    web,
    bridge,
    kantor,
    notebooklm: bacaNotebooklm(env, menu, AKAR),
    sumber: bacaSumber(env, kantor, outlet),
    menu,
    // Isi pertama bahan dan resep; sesudah itu database yang berlaku (diubah dari web)
    resepAwal: fs.existsSync(path.join(dirData, 'resep.json')) ? bacaJson(path.join(dirData, 'resep.json')) : null,
    jedaBalasMs: Math.round(jedaBalas * 1000),
    outlet,
    kasir,
    pusat,
    jam,
    siapMenit: angka('SIAP_MENIT', 20),
    batasBayarMenit: angka('BATAS_BAYAR_MENIT', 30),
    maksQty: 20,
    dirQr: path.join(dirData, 'qr'),
    // QR yang diunggah dari web. Di luar folder repo supaya git pull tidak bentrok.
    dirQrUnggah: path.join(AKAR, 'runtime', 'qr'),
    // QR bernominal buatan bot, satu file per kombinasi QRIS dan nominal
    dirQrNominal: path.join(AKAR, 'runtime', 'qr-nominal'),
    dirGambar: path.join(dirData, 'gambar'),
    dirStiker: path.join(dirData, 'stiker'),
    dirBukti: path.join(AKAR, 'runtime', 'bukti'),
    dirLaporan: path.join(AKAR, 'runtime', 'laporan'),
    // Laporan yang dikirim sendiri ke nomor pusat. LAPORAN_OTOMATIS= (kosong) mematikannya.
    laporanOtomatis: new Set(String(env.LAPORAN_OTOMATIS ?? 'harian,mingguan,bulanan,triwulan').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean)),
    dbPath: path.resolve(AKAR, env.DB_PATH || 'runtime/roscik.db'),
    ai,
    aiKonsul,
    asisten,
  };
}

module.exports = { muatConfig, normalisasiNomor, jidDariNomor, KATEGORI, AWALAN_CONTOH };
