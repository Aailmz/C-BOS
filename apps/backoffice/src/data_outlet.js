// Data outlet, nomor kasir, dan QR yang dikelola dari web pusat.
// Sampai pertama kali disimpan lewat web, sumbernya data/outlet.json dan KASIR di .env. Sesudah itu database yang
// berlaku. Perubahan langsung terpakai tanpa restart: objek yang sudah dipegang modul lain diubah di tempat.
const fs = require('fs');
const path = require('path');
const { normalisasiNomor, jidDariNomor } = require('./config');
const { keMenit, dariMenit } = require('./waktu');
const { bacaDariGambar } = require('./qris');

const MAKS_KASIR = 5;
const MAKS_PUSAT = 5;
const JENIS_LAPORAN = ['harian', 'mingguan', 'bulanan', 'triwulan'];
const MAKS_QR_BYTE = 3 * 1024 * 1024;
const EKSTENSI_QR = ['png', 'jpg', 'jpeg'];

// Dikenali dari isinya, bukan dari nama file yang diunggah
function jenisGambar(buf) {
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  return null;
}

function buatDataOutlet(toko) {
  const { db, config, petaOutlet } = toko;

  const dikelolaWeb = () => !!db.prepare('SELECT 1 FROM outlet LIMIT 1').get();
  const bacaPengaturan = (kunci) => {
    const row = db.prepare('SELECT nilai FROM pengaturan WHERE kunci = ?').get(kunci);
    if (!row) return null;
    try { return JSON.parse(row.nilai); } catch { return null; }
  };
  const tulisPengaturan = (kunci, nilai) => db.prepare('INSERT OR REPLACE INTO pengaturan (kunci, nilai) VALUES (?, ?)').run(kunci, JSON.stringify(nilai));

  function muatPengaturan() {
    let berubahStaf = false;
    const pusat = bacaPengaturan('web_pusat');
    if (Array.isArray(pusat)) {
      config.pusat.clear();
      for (const n of pusat) config.pusat.add(n);
      berubahStaf = true;
    }
    const jam = bacaPengaturan('web_jam');
    if (jam && Number.isInteger(jam.buka) && Number.isInteger(jam.lastOrder) && Number.isInteger(jam.tutup)) {
      config.jam.buka = jam.buka;
      config.jam.lastOrder = jam.lastOrder;
      config.jam.tutup = jam.tutup;
    }
    const laporan = bacaPengaturan('web_laporan_otomatis');
    if (Array.isArray(laporan)) {
      config.laporanOtomatis.clear();
      for (const j of laporan) if (JENIS_LAPORAN.includes(j)) config.laporanOtomatis.add(j);
    }
    return berubahStaf;
  }

  function muat() {
    const berubahPusat = muatPengaturan();
    if (!dikelolaWeb()) {
      if (berubahPusat) toko.segarkanStaf();
      return berubahPusat;
    }
    const outlet = db.prepare('SELECT * FROM outlet ORDER BY rowid').all().map((o) => ({ ...o, aktif: !!o.aktif }));
    config.outlet.splice(0, config.outlet.length, ...outlet);
    petaOutlet.clear();
    for (const o of outlet) petaOutlet.set(o.kode, o);
    config.kasir.clear();
    for (const k of db.prepare('SELECT * FROM kasir ORDER BY rowid').all()) config.kasir.set(k.nomor, k.outlet);
    toko.segarkanStaf();
    return true;
  }

  const nomorKasir = (kode) => [...config.kasir].filter(([, k]) => k === kode).map(([n]) => n);

  const TULIS_OUTLET = `INSERT INTO outlet (kode, nama, kota, area, alamat, lat, lng, maps, manager, aktif)
    VALUES (@kode, @nama, @kota, @area, @alamat, @lat, @lng, @maps, @manager, @aktif)
    ON CONFLICT(kode) DO UPDATE SET nama = @nama, kota = @kota, area = @area, alamat = @alamat,
      lat = @lat, lng = @lng, maps = @maps, manager = @manager, aktif = @aktif`;

  const baris = (o) => ({
    kode: o.kode, nama: o.nama, kota: o.kota, area: o.area, alamat: o.alamat,
    lat: Number.isFinite(o.lat) ? o.lat : null, lng: Number.isFinite(o.lng) ? o.lng : null,
    maps: o.maps || null, manager: o.manager || null, aktif: o.aktif === false ? 0 : 1,
  });

  // Simpanan pertama: seluruh data yang sekarang berlaku dipindahkan dulu, supaya tidak ada yang hilang
  function pindahkanKeDb() {
    if (dikelolaWeb()) return;
    for (const o of config.outlet) db.prepare(TULIS_OUTLET).run(baris(o));
    for (const [nomor, outlet] of config.kasir) db.prepare('INSERT INTO kasir (nomor, outlet) VALUES (?, ?)').run(nomor, outlet);
  }

  function periksa(isian, baru) {
    const rapi = (x, maks = 120) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, maks);
    const o = {
      kode: rapi(isian.kode).toUpperCase(),
      nama: rapi(isian.nama),
      kota: rapi(isian.kota),
      area: rapi(isian.area),
      alamat: rapi(isian.alamat, 200),
      maps: rapi(isian.maps, 400),
      manager: rapi(isian.manager, 60),
      aktif: !!isian.aktif,
      lat: null,
      lng: null,
    };
    const galat = [];
    if (!/^[A-Z0-9]{2,8}$/.test(o.kode)) galat.push('Kode harus 2 sampai 8 huruf atau angka, tanpa spasi.');
    else if (baru && petaOutlet.has(o.kode)) galat.push(`Kode ${o.kode} sudah dipakai.`);
    else if (!baru && !petaOutlet.has(o.kode)) galat.push('Outlet tidak ditemukan.');
    for (const [kunci, label] of [['nama', 'Nama'], ['kota', 'Kota'], ['area', 'Area'], ['alamat', 'Alamat']]) {
      if (!o[kunci]) galat.push(`${label} wajib diisi.`);
    }
    if (o.maps && !/^https:\/\/\S+$/.test(o.maps)) galat.push('Link Maps harus diawali https:// dan tanpa spasi.');

    const lat = rapi(isian.lat).replace(',', '.');
    const lng = rapi(isian.lng).replace(',', '.');
    if (lat || lng) {
      o.lat = Number(lat);
      o.lng = Number(lng);
      if (!lat || !lng || !(Math.abs(o.lat) <= 90) || !(Math.abs(o.lng) <= 180)) galat.push('Latitude dan longitude harus diisi dua-duanya, berupa angka.');
    }

    const kasir = [];
    for (const mentah of String(isian.kasir ?? '').split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean)) {
      const nomor = normalisasiNomor(mentah);
      if (!/^62\d{8,14}$/.test(nomor)) galat.push(`Nomor "${mentah.slice(0, 30)}" tidak valid. Tulis diawali 08 atau 62.`);
      else if (config.pusat.has(nomor)) galat.push(`Nomor ${nomor} sudah dipakai sebagai pusat.`);
      else if (config.kasir.has(nomor) && config.kasir.get(nomor) !== o.kode) galat.push(`Nomor ${nomor} sudah jadi manager outlet ${config.kasir.get(nomor)}.`);
      else if (!kasir.includes(nomor)) kasir.push(nomor);
    }
    if (kasir.length > MAKS_KASIR) galat.push(`Maksimal ${MAKS_KASIR} nomor manager per outlet.`);
    return { o, kasir, galat };
  }

  function simpan(isian, { baru = false } = {}) {
    const { o, kasir, galat } = periksa(isian, baru);
    if (galat.length) return { galat };

    db.transaction(() => {
      const lama = baru ? [] : nomorKasir(o.kode);
      const ditambah = kasir.filter((n) => !lama.includes(n));
      const dicabut = lama.filter((n) => !kasir.includes(n));
      const kabarKasir = ditambah.length || dicabut.length;

      pindahkanKeDb();
      db.prepare(TULIS_OUTLET).run(baris(o));
      db.prepare('DELETE FROM kasir WHERE outlet = ?').run(o.kode);
      for (const n of kasir) db.prepare('INSERT INTO kasir (nomor, outlet) VALUES (?, ?)').run(n, o.kode);

      // Yang dicabut dikabari selagi masih tercatat sebagai staf
      for (const n of dicabut) toko.kirim(jidDariNomor(n), `Nomor ini tidak lagi terdaftar sebagai manager ${o.nama} (diubah lewat web pusat).`);
      muat();
      if (!o.aktif) toko.setOutletBuka(o.kode, false);
      for (const n of ditambah) toko.kirim(jidDariNomor(n), `Nomor ini sekarang terdaftar sebagai manager ${o.nama}. Balas "bantuan" untuk daftar perintah.`);
      if (kabarKasir) {
        toko.kirimPusat(`👤 Nomor manager ${o.nama} diubah lewat web.${ditambah.length ? `\nDitambah: ${ditambah.join(', ')}` : ''}${dicabut.length ? `\nDicabut: ${dicabut.join(', ')}` : ''}`);
        for (const n of kasir.filter((x) => !ditambah.includes(x))) toko.kirim(jidDariNomor(n), `Daftar nomor manager ${o.nama} diubah lewat web pusat. Kalau ini tidak kamu ketahui, segera hubungi pusat.`);
      }
      toko.catat('web', baru ? 'TAMBAH_OUTLET' : 'UBAH_OUTLET', null, `${o.kode} aktif=${o.aktif ? 1 : 0} kasir=${kasir.join(' ')}`);
    })();
    return { kode: o.kode };
  }

  // QR unggahan mengalahkan QR bawaan repo. null kalau tidak ada keduanya.
  function qr(kode) {
    for (const [asal, folder] of [['unggahan', config.dirQrUnggah], ['bawaan', config.dirQr]]) {
      const file = EKSTENSI_QR.map((x) => path.join(folder, `${kode}.${x}`)).find((f) => fs.existsSync(f));
      if (file) return { file, asal, nominal: !!bacaDariGambar(file) };
    }
    return null;
  }

  function simpanQr(kode, buf) {
    const o = petaOutlet.get(kode);
    if (!o) return { galat: 'Outlet tidak ditemukan.' };
    if (!buf?.length) return { galat: 'Pilih file gambar QR dulu.' };
    if (buf.length > MAKS_QR_BYTE) return { galat: 'Gambar terlalu besar, maksimal 3 MB.' };
    const ekstensi = jenisGambar(buf);
    if (!ekstensi) return { galat: 'File harus gambar PNG atau JPG.' };

    fs.mkdirSync(config.dirQrUnggah, { recursive: true });
    const tujuan = path.join(config.dirQrUnggah, `${o.kode}.${ekstensi}`);
    fs.writeFileSync(`${tujuan}.tmp`, buf);
    for (const x of EKSTENSI_QR) fs.rmSync(path.join(config.dirQrUnggah, `${o.kode}.${x}`), { force: true });
    fs.renameSync(`${tujuan}.tmp`, tujuan);

    db.transaction(() => {
      toko.catat('web', 'GANTI_QR', null, o.kode);
      const keterangan = bacaDariGambar(tujuan)
        ? 'Nominal pesanan akan terisi otomatis saat discan.'
        : 'Gambar ini tidak terbaca sebagai QRIS, jadi dikirim apa adanya dan customer mengetik nominalnya sendiri.';
      toko.kirimPusat(`🔳 QR pembayaran ${o.nama} diganti lewat web. ${keterangan}`);
      // Kasir menerima gambarnya supaya bisa memastikan rekening tujuannya benar
      toko.kirimKasir(o.kode, `QR pembayaran ${o.nama} diganti lewat web pusat. Ini QR yang sekarang dikirim ke customer. Cek nama merchantnya; kalau bukan milik outlet, segera hubungi pusat.`, tujuan);
    })();
    return { kode: o.kode };
  }

  function pengaturan() {
    return {
      pusat: [...config.pusat],
      jam_buka: dariMenit(config.jam.buka),
      last_order: dariMenit(config.jam.lastOrder),
      jam_tutup: dariMenit(config.jam.tutup),
      laporan: [...config.laporanOtomatis],
    };
  }

  function simpanPengaturan(isian) {
    const galat = [];
    const pusat = [];
    for (const mentah of String(isian.pusat ?? '').split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean)) {
      const nomor = normalisasiNomor(mentah);
      if (!/^62\d{8,14}$/.test(nomor)) galat.push(`Nomor owner "${mentah.slice(0, 30)}" tidak valid. Tulis diawali 08 atau 62.`);
      else if (config.kasir.has(nomor)) galat.push(`Nomor ${nomor} sudah dipakai sebagai manager outlet ${config.kasir.get(nomor)}.`);
      else if (!pusat.includes(nomor)) pusat.push(nomor);
    }
    if (pusat.length > MAKS_PUSAT) galat.push(`Maksimal ${MAKS_PUSAT} nomor owner/pusat.`);

    let buka;
    let lastOrder;
    let tutup;
    try { buka = keMenit(isian.jam_buka); } catch { galat.push('Jam buka harus berformat HH:MM.'); }
    try { lastOrder = keMenit(isian.last_order); } catch { galat.push('Last order harus berformat HH:MM.'); }
    try { tutup = keMenit(isian.jam_tutup); } catch { galat.push('Jam tutup harus berformat HH:MM.'); }
    if (Number.isInteger(buka) && Number.isInteger(lastOrder) && Number.isInteger(tutup)) {
      if (!(buka < lastOrder && lastOrder <= tutup)) {
        galat.push('Urutan jam harus: Jam buka < Last order ≤ Jam tutup.');
      }
    }

    const laporan = [...new Set((Array.isArray(isian.laporan) ? isian.laporan : []).map((x) => String(x).trim().toLowerCase()).filter((x) => JENIS_LAPORAN.includes(x)))];
    if (galat.length) return { galat };

    db.transaction(() => {
      const lama = [...config.pusat];
      const ditambah = pusat.filter((n) => !lama.includes(n));
      const dicabut = lama.filter((n) => !pusat.includes(n));

      for (const n of dicabut) {
        toko.kirim(jidDariNomor(n), `Nomor ini tidak lagi terdaftar sebagai WhatsApp Owner/Pusat ${config.menu.merek} (diubah lewat web).`);
      }

      tulisPengaturan('web_pusat', pusat);
      tulisPengaturan('web_jam', { buka, lastOrder, tutup });
      tulisPengaturan('web_laporan_otomatis', laporan);
      muat();

      for (const n of ditambah) {
        toko.kirim(jidDariNomor(n), `Nomor ini sekarang terdaftar sebagai WhatsApp Owner/Pusat ${config.menu.merek}. Balas "bantuan" untuk daftar perintah.`);
      }
      toko.catat('web', 'UBAH_PENGATURAN', null, `pusat=${pusat.join(' ')} jam=${dariMenit(buka)}-${dariMenit(lastOrder)}-${dariMenit(tutup)} laporan=${laporan.join(',')}`);
    })();
    return { ok: true };
  }

  return { muat, simpan, qr, simpanQr, nomorKasir, dikelolaWeb, pengaturan, simpanPengaturan, MAKS_QR_BYTE };
}

module.exports = { buatDataOutlet };
