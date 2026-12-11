// Mengerucutkan outlet: kota -> area -> outlet, dengan jalan pintas ketik nama daerah atau share lokasi.
// Dibuat untuk ratusan outlet, jadi daftar yang ditampilkan selalu pendek.
const { rapikan } = require('./parse');

const MAKS_OUTLET = 5;
const MAKS_OPSI = 10;

function kelompokkan(outlet, kunci) {
  const peta = new Map();
  for (const o of outlet) {
    if (!peta.has(o[kunci])) peta.set(o[kunci], []);
    peta.get(o[kunci]).push(o.kode);
  }
  return [...peta].sort(([a], [b]) => a.localeCompare(b)).map(([label, kode]) => ({ label, kode }));
}

// Opsi yang ditampilkan untuk sekumpulan kandidat. Satu opsi = satu atau beberapa outlet.
function susunOpsi(kandidat) {
  const satuan = (list) => list.map((o) => ({ label: `${o.nama} (${o.alamat}, ${o.area})`, kode: [o.kode] }));
  if (kandidat.length <= MAKS_OUTLET) return satuan(kandidat);
  for (const kunci of ['kota', 'area']) {
    const grup = kelompokkan(kandidat, kunci);
    if (grup.length > 1 && grup.length <= MAKS_OPSI) return grup;
  }
  return satuan(kandidat.slice(0, MAKS_OPSI));
}

function cariTeks(outlet, teks) {
  const kata = rapikan(teks).replace(/^(di |daerah |dekat |sekitar )+/, '').split(' ').filter((k) => k.length >= 3);
  if (kata.length === 0) return [];
  return outlet.filter((o) => {
    const isi = `${o.kode} ${o.nama} ${o.kota} ${o.area} ${o.alamat}`.toLowerCase();
    return kata.every((k) => isi.includes(k));
  });
}

function jarakKm(a, b) {
  const r = (d) => (d * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2
    + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

function terdekat(outlet, lokasi, jumlah = 3) {
  return outlet
    .filter((o) => Number.isFinite(o.lat) && Number.isFinite(o.lng))
    .map((o) => ({ outlet: o, km: jarakKm(lokasi, o) }))
    .sort((a, b) => a.km - b.km)
    .slice(0, jumlah);
}

module.exports = { susunOpsi, cariTeks, terdekat };
