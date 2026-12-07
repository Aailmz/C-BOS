// Bahan menipis dan kiriman dapur pusat.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { buatWeb } = require('../src/web/server');
const { buatStok } = require('../src/stok');
const { buatKiriman } = require('../src/kiriman');
const { buatLaba, gabung } = require('../src/laba');
const { buat, PUSAT, KASIR1 } = require('./bantu');

const PASSWORD = 'rahasia-sekali-123';
const PIN = '482913';
const DATA_ASLI = path.join(__dirname, '..', 'data');

async function siapkan(opsi = {}) {
  const w = buat({ ...opsi, dirData: DATA_ASLI });
  await w.siap;
  const toko = w.app.toko;
  const stok = buatStok(toko);
  const kiriman = buatKiriman(toko);
  const id = (nama) => w.db.prepare('SELECT id FROM bahan WHERE nama = ?').get(nama).id;
  const sisa = (nama) => stok.keadaan('CTH1').find((b) => b.id === id(nama)).stok;
  const hitung = (isian) => stok.hitung({ outlet: 'CTH1', isian: Object.entries(isian).map(([n, v]) => [id(n), String(v)]), oleh: 'uji' });
  const jual = (menu, qty) => {
    const p = toko.buatPesanan({ outlet: 'CTH1', jid: 'kasir', nama: 'Uji', jam: '12:00', keranjang: [{ id: menu, qty, pilihan: menu === 'MT2' ? ['Western', 'Teh Pucuk'] : [] }], metode: 'TUNAI' });
    toko.ubahStatus(p.id, ['MENUNGGU_BAYAR'], 'DIPROSES', { lunas_at: toko.iso() });
    stok.catatPemakaian();
  };
  const kirimBahan = (isian, kunci) => kiriman.kirim({ outlet: 'CTH1', isian: Object.entries(isian).map(([n, v]) => [id(n), String(v)]), catatan: '', kunci });
  const keTujuan = (tujuan) => w.db.prepare('SELECT teks FROM outbox WHERE tujuan = ? ORDER BY id').all(tujuan).map((r) => r.teks).join('\n---\n');
  return { ...w, toko, stok, kiriman, id, sisa, hitung, jual, kirimBahan, keTujuan };
}

test('menipis dari batas minimum atau rata-rata pemakaian, hanya untuk bahan yang pernah dihitung', async () => {
  const w = await siapkan();
  const nama = () => w.stok.menipis('CTH1').map((b) => b.nama);
  w.hitung({ Ayam: 10, Beras: 5000 });
  assert.deepEqual(nama(), []);

  w.jual('MT2', 4); // 4 ayam
  assert.deepEqual(nama(), [], 'hari ini belum jadi patokan rata-rata');
  w.maju(24 * 60);
  assert.deepEqual(nama(), ['Ayam'], 'sisa 6, terpakai 4 sehari, tidak cukup 2 hari');
  assert.equal(w.stok.menipis('CTH1')[0].hariLagi, 1);

  w.db.prepare('UPDATE bahan SET minimum = 3 WHERE id = ?').run(w.id('Ayam'));
  assert.deepEqual(nama(), [], 'batas minimum menggantikan hitungan otomatis');
  w.db.prepare('UPDATE bahan SET minimum = 6000 WHERE id = ?').run(w.id('Beras'));
  assert.deepEqual(nama(), ['Beras']);
  w.db.prepare("UPDATE bahan SET minimum = 100 WHERE nama = 'Saus western'").run();
  assert.deepEqual(nama(), ['Beras'], 'belum pernah dihitung');
});

test('daftar menipis: pusat melihat sisa, HP outlet tidak, pemberitahuan pagi sekali', async () => {
  const w = await siapkan();
  w.db.prepare('UPDATE bahan SET minimum = 20 WHERE id = ?').run(w.id('Ayam'));
  assert.match(await w.kirim(PUSAT, 'menipis'), /Tidak ada bahan/);
  w.hitung({ Ayam: 7 });

  assert.match(await w.kirim(PUSAT, 'menipis'), /Ayam: sisa 7/);
  const outlet = await w.kirim(KASIR1, 'menipis');
  assert.match(outlet, /Ayam: menipis/);
  assert.doesNotMatch(outlet, /7/);

  w.maju(24 * 60);
  w.tugas();
  assert.match(w.balasan(PUSAT), /Bahan menipis/);
  assert.match(w.balasan(KASIR1), /Bahan menipis hari ini/);
  w.tugas();
  assert.doesNotMatch(w.balasan(PUSAT), /Bahan menipis/);
});

test('stok bertambah saat kiriman diterima, selisihnya sampai ke pusat dan laba rugi', async () => {
  const w = await siapkan();
  const harga = w.stok.bahan(w.id('Ayam')).harga;
  const { kiriman } = w.kirimBahan({ Ayam: 20, Beras: 1000 }, 'a'.repeat(32));
  w.kirimBahan({ Ayam: 20 }, 'a'.repeat(32));
  assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM kiriman').get().n, 1, 'formulir terkirim dua kali');
  assert.match(w.keTujuan(KASIR1), /Kiriman #001[\s\S]*- Ayam/);
  assert.doesNotMatch(w.keTujuan(KASIR1), /20|1\.000/, 'jumlah tidak bocor ke yang menghitung');
  assert.equal(w.sisa('Ayam'), 0);

  const terima = (jumlah, outlet = 'CTH1') => w.kiriman.terima({ id: kiriman.id, outlet, jumlah, oleh: 'uji' });
  assert.match(terima({ [w.id('Ayam')]: '18' }).galat, /Beras/);
  assert.match(terima({ [w.id('Ayam')]: '18', [w.id('Beras')]: '1000' }, 'CTH3').galat, /sudah diterima/);
  assert.equal(w.sisa('Ayam'), 0);

  assert.equal(terima({ [w.id('Ayam')]: '18', [w.id('Beras')]: '1000' }).selisih, 1);
  assert.equal(w.sisa('Ayam'), 18);
  assert.equal(w.sisa('Beras'), 1000);
  assert.match(w.keTujuan(PUSAT), /Ayam: dikirim 20, diterima 18/);
  assert.match(terima({ [w.id('Ayam')]: '20', [w.id('Beras')]: '1000' }).galat, /sudah diterima/);
  assert.match(w.kiriman.batalkan(kiriman.id).galat, /sudah diterima/);

  const total = gabung(buatLaba(w.toko).perOutlet('2026-12'));
  assert.equal(total.kiriman, 2 * harga);
  assert.equal(total.kotor, -2 * harga);
});

test('kiriman yang dibatalkan tidak bisa diterima, isian salah ditolak', async () => {
  const w = await siapkan();
  assert.match(w.kirimBahan({}).galat, /Belum ada bahan/);
  assert.match(w.kirimBahan({ Ayam: '0' }).galat, /lebih dari 0/);
  const { kiriman } = w.kirimBahan({ Ayam: 5 });
  assert.equal(w.kiriman.jumlahMenunggu('CTH1'), 1);
  w.kiriman.batalkan(kiriman.id);
  assert.equal(w.kiriman.jumlahMenunggu('CTH1'), 0);
  assert.match(w.kiriman.terima({ id: kiriman.id, outlet: 'CTH1', jumlah: { [w.id('Ayam')]: '5' }, oleh: 'uji' }).galat, /dibatalkan/);
  assert.equal(w.sisa('Ayam'), 0);
});

test('owner mengirim lewat web, kru menerima tanpa melihat jumlah yang dikirim', async (t) => {
  const w = await siapkan({ env: { WEB_PASSWORD: PASSWORD } });
  const server = buatWeb({ toko: w.toko, pusat: w.app.pusat, dataOutlet: w.app.dataOutlet, config: w.config, llmKonsul: null });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); server.closeAllConnections(); });
  const dasar = `http://127.0.0.1:${server.address().port}`;
  const csrfDari = (html) => /name="csrf" value="([a-f0-9]+)"/.exec(html)[1];
  async function masuk(jalur, isi) {
    const res = await fetch(dasar + jalur, { redirect: 'manual', method: 'POST', body: new URLSearchParams(isi) });
    const [cookie] = res.headers.get('set-cookie').split(';');
    const minta = (u, opsi = {}) => fetch(dasar + u, { redirect: 'manual', ...opsi, headers: { cookie } });
    return { minta, buka: async (u) => (await minta(u)).text() };
  }

  const owner = await masuk('/login', { password: PASSWORD });
  const csrfOwner = csrfDari(await owner.buka('/kiriman'));
  const kirimOwner = (u, isi) => owner.minta(u, { method: 'POST', body: new URLSearchParams({ csrf: csrfOwner, ...isi }) });
  await kirimOwner('/kelola/pin', { kode: 'CTH1', pin: PIN });
  assert.equal((await kirimOwner('/kiriman/kirim', { outlet: 'CTH1' })).status, 400);
  assert.equal((await kirimOwner('/kiriman/kirim', { outlet: 'CTH1', [`k_${w.id('Ayam')}`]: '37' })).status, 303);
  assert.match(await owner.buka('/kiriman'), /Ayam 37 potong/);

  const kru = await masuk('/s/CTH1/masuk', { pin: PIN });
  const layar = await kru.buka('/s/CTH1/bahan');
  assert.match(layar, /Kiriman #001 dari dapur pusat/);
  assert.match(layar, /class="lencana">1</);
  assert.doesNotMatch(layar, />37<|37 potong|value="37"/);
  const isi = { id: '1', [`t_${w.id('Ayam')}`]: '37' };
  const tanpaCsrf = await kru.minta('/s/CTH1/terima', { method: 'POST', body: new URLSearchParams(isi) });
  assert.equal(tanpaCsrf.status, 403);
  await kru.minta('/s/CTH1/terima', { method: 'POST', body: new URLSearchParams({ csrf: csrfDari(layar), ...isi }) });
  assert.equal(w.sisa('Ayam'), 37);
  assert.doesNotMatch(await kru.buka('/s/CTH1/bahan'), /Kiriman #001 dari dapur pusat/);

  w.hitung({ Beras: 10 });
  await kirimOwner('/resep/bahan', { [`b${w.id('Beras')}_nama`]: 'Beras', [`b${w.id('Beras')}_satuan`]: 'gram', [`b${w.id('Beras')}_harga`]: '14', [`b${w.id('Beras')}_minimum`]: '5.000', [`b${w.id('Beras')}_aktif`]: '1' });
  assert.equal(w.stok.bahan(w.id('Beras')).minimum, 5000);
  const stok = await owner.buka('/stok?outlet=CTH1');
  assert.match(stok, /Perlu dibeli atau dikirim/);
  assert.match(stok, /10 gram/);
});
