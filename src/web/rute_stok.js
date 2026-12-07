// Rute owner untuk stok bahan, resep, dan kiriman dapur pusat. Login dan csrf sudah diperiksa server.js sebelum sampai di sini.
const crypto = require('crypto');
const layar = require('./tampilan_stok');
const { buatStok, fmtJumlah } = require('../stok');
const { buatKiriman } = require('../kiriman');

const MAKS_BARIS = 40;

function buatRuteStok({ toko, config, kirim, alihkan, info, kirimFoto, bulanDari }) {
  const { petaOutlet, petaMenu } = toko;
  const stok = buatStok(toko);
  const kiriman = buatKiriman(toko);
  const namaOutlet = (k) => petaOutlet.get(k)?.nama || k;

  function halamanKiriman(res, csrf, { outlet, isian, catatan, kunci, galat, pesan, status = 200 } = {}) {
    stok.catatPemakaian();
    const aktif = toko.outletAktif();
    const tujuan = petaOutlet.has(outlet) ? outlet : aktif.length === 1 && aktif[0].kode;
    return kirim(res, status, layar.kiriman({
      outletSemua: aktif, outlet: tujuan, bahan: stok.daftarBahan(), menipis: new Set(tujuan ? stok.menipis(tujuan).map((b) => b.id) : []),
      daftar: kiriman.daftar(), namaOutlet, isian, catatan, kunci: kunci || crypto.randomBytes(16).toString('hex'), galat, pesan, csrf, info: info(),
    }));
  }

  const halamanResep = (res, csrf, { galat, pesan, status = 200 } = {}) => kirim(res, status, layar.resep({
    menu: stok.modalMenu(), bahan: stok.daftarBahan({ semua: true }), contoh: stok.resepContoh(), galat, pesan, csrf, info: info(),
  }));

  // Bahan yang sudah tidak dipakai tetap tampil di resep yang masih memuatnya
  function halamanResepMenu(res, csrf, m, { bagian, galat, status = 200 }) {
    const dipakai = new Set(bagian.flatMap((g) => g.baris.map((x) => x.bahanId)));
    const bahan = stok.daftarBahan({ semua: true }).filter((b) => b.aktif || dipakai.has(b.id));
    return kirim(res, status, layar.resepMenu({ m, bagian, bahan, galat, csrf, info: info() }));
  }

  const GET = {
    '/stok': (res, url, csrf) => {
      stok.catatPemakaian();
      const o = petaOutlet.get(url.searchParams.get('outlet')) || config.outlet.find((x) => x.aktif !== false) || config.outlet[0];
      const bulan = bulanDari(url.searchParams.get('bulan'));
      const rentang = { outlet: o.kode, dari: `${bulan}-01`, sampai: `${bulan}-31` };
      return kirim(res, 200, layar.stok({
        o, outletSemua: config.outlet, bulan,
        bahan: stok.keadaan(o.kode),
        menipis: stok.menipis(o.kode),
        ringkas: stok.ringkas(rentang),
        catatan: stok.catatan(rentang),
        contoh: stok.resepContoh(),
        csrf,
        info: info(),
      }));
    },
    '/kiriman': (res, url, csrf) => halamanKiriman(res, csrf, {
      outlet: url.searchParams.get('outlet'),
      pesan: { dikirim: 'Kiriman dicatat dan manager cabang dikabari.', batal: 'Kiriman dibatalkan.' }[url.searchParams.get('ok')],
    }),
    '/stok/foto': (res, url) => kirimFoto(res, stok.mutasi(Number(url.searchParams.get('id')) || 0)?.foto),
    '/resep': (res, url, csrf) => halamanResep(res, csrf, {
      pesan: { bahan: 'Bahan tersimpan.', resep: 'Resep tersimpan. Berlaku untuk pesanan berikutnya.', asli: 'Peringatan dihilangkan.' }[url.searchParams.get('ok')],
    }),
    '/resep/menu': (res, url, csrf) => {
      const m = petaMenu.get(url.searchParams.get('id'));
      if (!m) return kirim(res, 404, 'Menu tidak ada.');
      const bagian = stok.kunciResep(m).map((k) => ({ ...k, baris: stok.isiResep(k.kunci).map((r) => ({ bahanId: r.bahan_id, qty: fmtJumlah(r.qty) })) }));
      return halamanResepMenu(res, csrf, m, { bagian });
    },
  };

  const POST = {
    '/kiriman/kirim': (res, form, s) => {
      const isian = Object.fromEntries(stok.daftarBahan().map((b) => [b.id, form.get(`k_${b.id}`) || '']));
      const data = { outlet: form.get('outlet'), catatan: form.get('catatan') || '', kunci: /^[a-f0-9]{32}$/.test(form.get('kunci') || '') ? form.get('kunci') : null };
      const hasil = kiriman.kirim({ ...data, isian: Object.entries(isian).map(([id, v]) => [Number(id), v]) });
      if (hasil.galat) return halamanKiriman(res, s.csrf, { ...data, isian, galat: hasil.galat, status: 400 });
      return alihkan(res, '/kiriman?ok=dikirim');
    },
    '/kiriman/batalkan': (res, form, s) => {
      const hasil = kiriman.batalkan(Number(form.get('id')) || 0);
      if (hasil.galat) return halamanKiriman(res, s.csrf, { galat: hasil.galat, status: 400 });
      return alihkan(res, '/kiriman?ok=batal');
    },
    '/resep/bahan': (res, form, s) => {
      const ambil = (awalan) => ({ nama: form.get(`${awalan}nama`), satuan: form.get(`${awalan}satuan`), harga: form.get(`${awalan}harga`), minimum: form.get(`${awalan}minimum`), aktif: form.get(`${awalan}aktif`) === '1' });
      const rows = [
        ...stok.daftarBahan({ semua: true }).filter((b) => form.has(`b${b.id}_nama`)).map((b) => ({ id: b.id, ...ambil(`b${b.id}_`) })),
        ...[0, 1, 2].map((i) => ambil(`n${i}_`)),
      ];
      const galat = stok.simpanBahan(rows);
      if (galat) return halamanResep(res, s.csrf, { galat, status: 400 });
      return alihkan(res, '/resep?ok=bahan');
    },
    '/resep/menu': (res, form, s) => {
      const m = petaMenu.get(form.get('id'));
      if (!m) return kirim(res, 404, 'Menu tidak ada.');
      const bagian = stok.kunciResep(m).map((k, i) => ({
        ...k,
        baris: [...Array(MAKS_BARIS).keys()]
          .map((n) => ({ bahanId: Number(form.get(`bahan_${i}_${n}`)) || 0, qty: String(form.get(`qty_${i}_${n}`) || '').trim() }))
          .filter((x) => x.qty),
      }));
      const galat = stok.simpanResep(m.id, bagian.flatMap((g) => g.baris.map((x) => ({ kunci: g.kunci, ...x }))));
      if (galat) return halamanResepMenu(res, s.csrf, m, { bagian, galat, status: 400 });
      return alihkan(res, '/resep?ok=resep');
    },
    '/resep/asli': (res) => {
      stok.tandaiResepAsli();
      return alihkan(res, '/resep?ok=asli');
    },
  };

  return { GET, POST };
}

module.exports = { buatRuteStok };
