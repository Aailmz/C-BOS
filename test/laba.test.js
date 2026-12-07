// Laba rugi: penjualan tanpa pajak, modal dari resep, terbuang, selisih, dan biaya yang disetujui.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { buatWeb } = require('../src/web/server');
const { buatStok } = require('../src/stok');
const { buatBiaya } = require('../src/biaya');
const { buatLaba, gabung } = require('../src/laba');
const { buat } = require('./bantu');

const DATA_ASLI = path.join(__dirname, '..', 'data');
const PASSWORD = 'rahasia-sekali-123';

async function siapkan() {
  const w = buat({ dirData: DATA_ASLI, env: { WEB_PASSWORD: PASSWORD } });
  await w.siap;
  const toko = w.app.toko;
  const stok = buatStok(toko);
  const biaya = buatBiaya(toko);
  const id = (nama) => w.db.prepare('SELECT id FROM bahan WHERE nama = ?').get(nama).id;
  const jual = (menu, qty, outlet = 'CTH1') => {
    const p = toko.buatPesanan({ outlet, jid: 'kasir', nama: 'Uji', jam: '12:00', keranjang: [{ id: menu, qty, pilihan: [] }], metode: 'TUNAI' });
    toko.ubahStatus(p.id, ['MENUNGGU_BAYAR'], 'DIPROSES', { lunas_at: toko.iso() });
    return toko.pesanan(p.id);
  };
  const bulan = toko.hariIni().slice(0, 7);
  const catat = (kategori, nominal, outlet = 'CTH1') => biaya.catatPusat({ outlet, kategori, nominal: String(nominal), tanggal: toko.hariIni(), keterangan: '' });
  return { ...w, toko, stok, biaya, id, jual, bulan, catat };
}

test('laba = penjualan tanpa pajak - modal - terbuang - selisih - biaya operasional', async () => {
  const w = await siapkan();
  const hitung = (n) => w.stok.hitung({ outlet: 'CTH1', isian: [[w.id('Teh Pucuk 350 ml'), String(n)]], oleh: 'uji' });
  hitung(24);
  const p = w.jual('M2', 10);
  w.stok.buang({ outlet: 'CTH1', bahanId: w.id('Teh Pucuk 350 ml'), jumlah: '1', alasan: 'pecah', oleh: 'uji' });
  hitung(11); // catatan 13, ada 11

  w.catat('LISTRIK', 5000);
  w.catat('BAHAN', 100000);
  w.biaya.ajukan({ outlet: 'CTH1', kategori: 'GAS', nominal: 9000, keterangan: 'gas', pelapor: 'web' });

  const x = gabung(buatLaba(w.toko).perOutlet(w.bulan));
  assert.equal(x.penjualan, p.subtotal);
  assert.equal(x.pajak, p.pajak);
  assert.deepEqual([x.modal, x.terbuang, x.hilang, x.belanja, x.menunggu, x.tanpaBahan], [28000, 2800, 5600, 100000, 9000, 0]);
  assert.equal(x.kotor, p.subtotal - 36400);
  assert.equal(x.bersih, p.subtotal - 36400 - 5000);
});

test('pre-order hari mendatang, yang batal, dan pesanan tanpa resep ditangani', async () => {
  const w = await siapkan();
  const nanti = w.jual('M2', 1);
  w.db.prepare("UPDATE pesanan SET tanggal_ambil = date(tanggal_ambil, '+2 days') WHERE id = ?").run(nanti.id);
  const batal = w.jual('M2', 1);
  w.toko.ubahStatus(batal.id, ['DIPROSES'], 'BATAL');
  assert.deepEqual(buatLaba(w.toko).perOutlet(w.bulan), []);

  w.db.prepare("DELETE FROM resep WHERE kunci = 'M1'").run();
  w.jual('M1', 1);
  const [x] = buatLaba(w.toko).perOutlet(w.bulan);
  assert.deepEqual([x.pesanan, x.tanpaBahan, x.modal], [1, 1, 0]);
});

test('halaman laba: gabungan, per cabang, dan peringatan angka yang belum lengkap', async (t) => {
  const w = await siapkan();
  w.jual('M2', 10, 'CTH1');
  w.jual('M2', 2, 'CTH3');
  w.catat('GAJI', 1000000, 'CTH3');
  const server = buatWeb({ toko: w.toko, pusat: w.app.pusat, dataOutlet: w.app.dataOutlet, config: w.config, llmKonsul: null });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); server.closeAllConnections(); });
  const dasar = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(`${dasar}/laba`, { redirect: 'manual' })).status, 303);
  const masuk = await fetch(`${dasar}/login`, { redirect: 'manual', method: 'POST', body: new URLSearchParams({ password: PASSWORD }) });
  const [cookie] = masuk.headers.get('set-cookie').split(';');
  const buka = async (u) => (await fetch(dasar + u, { headers: { cookie } })).text();

  const semua = await buka('/laba');
  assert.match(semua, /masih contoh/);
  assert.match(semua, /Per cabang/);
  assert.match(semua, /-Rp993\.600/, 'cabang bergaji besar rugi: 12.000 - 5.600 - 1.000.000');
  assert.match(semua, /Biaya gaji bulan ini belum dicatat: [^<]+\./, 'cabang yang lengkap tidak menutupi yang belum');
  assert.match(await buka('/laba?outlet=CTH1'), /Biaya gaji bulan ini belum dicatat/);
  assert.doesNotMatch(await buka('/laba?outlet=CTH3'), /Biaya gaji bulan ini belum dicatat/);
  assert.doesNotMatch(await buka('/laba?bulan=2020-01'), /Rp12\.000/);
});
