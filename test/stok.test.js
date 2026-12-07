// Stok bahan: pemakaian dari resep, hitungan kru, barang datang, yang terbuang, dan halaman web-nya.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { buatWeb } = require('../src/web/server');
const { buatStok, bacaJumlah } = require('../src/stok');
const { buat, PUSAT } = require('./bantu');

const PASSWORD = 'rahasia-sekali-123';
const PIN = '482913';

// Menu dan resep asli (resep.json ada di folder data, bukan di data uji)
const DATA_ASLI = path.join(__dirname, '..', 'data');

async function siapkan(opsi = {}) {
  const w = buat({ ...opsi, dirData: DATA_ASLI });
  await w.siap;
  const stok = buatStok(w.app.toko);
  const id = (nama) => w.db.prepare('SELECT id FROM bahan WHERE nama = ?').get(nama).id;
  const sisa = (nama, outlet = 'CTH1') => stok.keadaan(outlet).find((b) => b.id === id(nama)).stok;
  // Pesanan lunas tanpa lewat percakapan
  const jual = (menu, qty = 1, pilihan = [], outlet = 'CTH1') => {
    const p = w.app.toko.buatPesanan({ outlet, jid: 'kasir', nama: 'Uji', jam: '12:00', keranjang: [{ id: menu, qty, pilihan }], metode: 'TUNAI' });
    w.app.toko.ubahStatus(p.id, ['MENUNGGU_BAYAR'], 'DIPROSES', { lunas_at: w.app.toko.iso() });
    stok.catatPemakaian();
    return p.id;
  };
  const hitung = (isian, outlet = 'CTH1') => stok.hitung({ outlet, isian: Object.entries(isian).map(([n, v]) => [id(n), String(v)]), oleh: 'uji' });
  return { ...w, stok, id, sisa, jual, hitung };
}

test('jumlah dibaca dengan koma atau titik, ribuan tidak dikira desimal', () => {
  for (const [teks, hasil] of [['2', 2], ['2,5', 2.5], ['0.25', 0.25], ['1.500', 1500], ['1.500,5', 1500.5], ['0', 0]]) assert.equal(bacaJumlah(teks), hasil, teks);
  for (const teks of ['', '-1', 'dua', '1,2,3', '99999999999']) assert.equal(bacaJumlah(teks), null, teks);
});

test('pesanan lunas memotong bahan sesuai resep dan pilihannya, hanya sekali', async () => {
  const w = await siapkan();
  w.jual('MT2', 2, ['Western', 'Teh Pucuk']);
  w.stok.catatPemakaian();
  assert.equal(w.sisa('Ayam'), -2);
  assert.equal(w.sisa('Beras'), -240);
  assert.equal(w.sisa('Saus western'), -60);
  assert.equal(w.sisa('Teh Pucuk 350 ml'), -2);
  assert.equal(w.sisa('Le Minerale 600 ml'), 0);
  assert.equal(w.sisa('Ayam', 'CTH3'), 0, 'outlet lain tidak ikut');
});

test('yang belum dibayar dan yang diambil hari lain belum memotong; batal mengembalikan', async () => {
  const w = await siapkan();
  const toko = w.app.toko;
  const p = toko.buatPesanan({ outlet: 'CTH1', jid: 'kasir', nama: 'Uji', jam: '12:00', keranjang: [{ id: 'A1', qty: 1, pilihan: ['Original'] }], metode: 'QR' });
  w.stok.catatPemakaian();
  assert.equal(w.sisa('Ayam'), 0);

  toko.ubahStatus(p.id, ['MENUNGGU_BAYAR'], 'DIPROSES', { lunas_at: toko.iso() });
  w.db.prepare("UPDATE pesanan SET tanggal_ambil = date(tanggal_ambil, '+3 days') WHERE id = ?").run(p.id);
  w.stok.catatPemakaian();
  assert.equal(w.sisa('Ayam'), 0, 'pre-order hari lain belum dimasak');
  w.maju(3 * 24 * 60);
  w.tugas();
  assert.equal(w.sisa('Ayam'), -1);

  toko.ubahStatus(p.id, ['DIPROSES'], 'BATAL');
  w.stok.catatPemakaian();
  w.stok.catatPemakaian();
  assert.equal(w.sisa('Ayam'), 0);
});

test('pesanan yang dipindah outlet sesudah dipotong ikut pindah pemakaiannya', async () => {
  const w = await siapkan();
  const id = w.jual('A2', 1, ['Original']);
  w.db.prepare("UPDATE pesanan SET outlet = 'CTH3', nomor = 77 WHERE id = ?").run(id);
  w.stok.catatPemakaian();
  w.stok.catatPemakaian();
  assert.deepEqual([w.sisa('Ayam', 'CTH1'), w.sisa('Ayam', 'CTH3')], [0, -2]);
});

test('hitungan pertama jadi stok awal; sesudahnya yang kurang dilaporkan ke pusat', async () => {
  const w = await siapkan();
  w.jual('MT1', 1, ['Original']);
  assert.deepEqual(w.hitung({ Ayam: 20, Beras: '5.000' }), { jumlah: 2 });
  assert.equal(w.sisa('Ayam'), 20);
  assert.equal(w.balasan(PUSAT), '', 'stok awal bukan selisih');

  w.jual('MT1', 4, ['Original']);
  w.hitung({ Ayam: 13, Beras: 4520 });
  assert.equal(w.sisa('Ayam'), 13);
  assert.match(w.balasan(PUSAT), /Stok kurang[\s\S]*Ayam: kurang 3 potong \(Rp21\.000\)/);
  assert.doesNotMatch(w.balasan(PUSAT), /Beras/);

  const hari = w.app.toko.hariIni();
  const ayam = w.stok.ringkas({ outlet: 'CTH1', dari: hari, sampai: hari }).find((x) => x.bahan_id === w.id('Ayam'));
  assert.deepEqual([ayam.pakai, ayam.selisih, ayam.selisih_rp], [5, -3, -21000]);

  assert.match(w.hitung({ Ayam: 'banyak', Beras: 1 }).galat, /Ayam/);
  assert.equal(w.sisa('Beras'), 4520, 'satu isian salah, tidak ada yang tersimpan');
});

test('barang datang mengubah harga rata-rata', async () => {
  const w = await siapkan();
  w.hitung({ Ayam: 10 });
  w.stok.masuk({ outlet: 'CTH1', bahanId: w.id('Ayam'), jumlah: '10', total: '115rb', oleh: 'uji' });
  assert.equal(w.stok.bahan(w.id('Ayam')).harga, 9250);
  w.stok.masuk({ outlet: 'CTH1', bahanId: w.id('Ayam'), jumlah: '5', total: '', oleh: 'uji' });
  assert.equal(w.stok.bahan(w.id('Ayam')).harga, 9250);
  assert.equal(w.sisa('Ayam'), 25);
});

test('layar kru dan halaman owner: hitung, barang datang, terbuang berfoto, ubah resep dan harga', async (t) => {
  const w = await siapkan({ env: { WEB_PASSWORD: PASSWORD } });
  w.config.dirBukti = fs.mkdtempSync(path.join(os.tmpdir(), 'roscik-bukti-'));
  t.after(() => fs.rmSync(w.config.dirBukti, { recursive: true, force: true }));
  const server = buatWeb({ toko: w.app.toko, pusat: w.app.pusat, dataOutlet: w.app.dataOutlet, config: w.config, llmKonsul: null });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); server.closeAllConnections(); });
  const dasar = `http://127.0.0.1:${server.address().port}`;

  async function masuk(url, isi) {
    const res = await fetch(dasar + url, { redirect: 'manual', method: 'POST', body: new URLSearchParams(isi) });
    const [cookie] = res.headers.get('set-cookie').split(';');
    const minta = (u, opsi = {}) => fetch(dasar + u, { redirect: 'manual', ...opsi, headers: { cookie } });
    const buka = async (u) => (await minta(u)).text();
    return { minta, buka };
  }
  const csrfDari = (html) => /name="csrf" value="([a-f0-9]+)"/.exec(html)[1];

  const owner = await masuk('/login', { password: PASSWORD });
  const csrfOwner = csrfDari(await owner.buka('/resep'));
  const kirimOwner = (u, isi) => owner.minta(u, { method: 'POST', body: new URLSearchParams({ csrf: csrfOwner, ...isi }) });
  await kirimOwner('/kelola/pin', { kode: 'CTH1', pin: PIN });

  const kru = await masuk('/s/CTH1/masuk', { pin: PIN });
  const layar = await kru.buka('/s/CTH1/bahan');
  const csrf = csrfDari(layar);
  const kirim = (u, isi) => kru.minta(u, { method: 'POST', body: new URLSearchParams({ csrf, ...isi }) });

  await kirim('/s/CTH1/hitung', { [`s_${w.id('Ayam')}`]: '8' });
  assert.equal(w.sisa('Ayam'), 8);
  assert.doesNotMatch(await kru.buka('/s/CTH1/bahan'), /name="s_\d+"[^>]*value=/, 'stok sistem tidak diperlihatkan ke kru');
  await kirim('/s/CTH1/masuk-bahan', { bahan: w.id('Ayam'), jumlah: '2', total: '' });
  assert.equal(w.sisa('Ayam'), 10);

  const terbuang = (foto) => {
    const form = new FormData();
    for (const [k, v] of Object.entries({ csrf, bahan: w.id('Ayam'), jumlah: '1', alasan: 'gosong' })) form.set(k, String(v));
    if (foto) form.set('foto', new Blob([foto]), 'a.jpg');
    return kru.minta('/s/CTH1/buang', { method: 'POST', body: form });
  };
  await terbuang(null);
  await terbuang(Buffer.from('bukan gambar'));
  assert.equal(w.sisa('Ayam'), 10, 'tanpa foto tidak dicatat');
  const foto = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  assert.equal((await terbuang(foto)).status, 303);
  assert.equal(w.sisa('Ayam'), 9);

  const stok = await owner.buka('/stok?outlet=CTH1');
  assert.match(stok, /masih contoh/);
  assert.match(stok, /gosong/);
  const idFoto = /\/stok\/foto\?id=(\d+)/.exec(stok)[1];
  const res = await owner.minta(`/stok/foto?id=${idFoto}`);
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), foto);

  const ayam = w.id('Ayam');
  assert.equal((await kirimOwner('/resep/menu', { id: 'A1', bahan_0_0: ayam, qty_0_0: '2' })).status, 303);
  assert.deepEqual(w.stok.isiResep('A1').map((r) => [r.bahan_id, r.qty]), [[ayam, 2]]);
  assert.equal((await kirimOwner('/resep/menu', { id: 'A1', bahan_0_0: ayam, qty_0_0: 'dua' })).status, 400);

  assert.equal((await kirimOwner('/resep/bahan', { [`b${ayam}_nama`]: 'Ayam', [`b${ayam}_satuan`]: 'potong', [`b${ayam}_harga`]: '12.000', [`b${ayam}_aktif`]: '1', n0_nama: 'Minyak', n0_satuan: 'ml', n0_harga: '20' })).status, 303);
  assert.equal(w.stok.bahan(ayam).harga, 12000);
  assert.equal(w.stok.bahan(w.id('Minyak')).harga, 20);
  assert.equal((await kirimOwner('/resep/bahan', { n0_nama: 'ayam', n0_satuan: 'ekor' })).status, 400);
  assert.match(await owner.buka('/resep'), /Rp24\.000/, 'modal A1 = 2 potong x 12.000');

  await kirimOwner('/resep/asli', {});
  assert.doesNotMatch(await owner.buka('/stok'), /masih contoh/);
});
