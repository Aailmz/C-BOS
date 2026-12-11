// Keranjang layar kasir. Harga di sini hanya untuk tampilan; yang dicatat dihitung ulang di server.
(() => {
  const nota = document.getElementById('nota');
  const daftar = document.getElementById('isi-nota');
  const pilih = document.getElementById('pilih');
  const pajak = Number(nota.dataset.pajak) || 0;
  const rp = (n) => `Rp${n.toLocaleString('id-ID')}`;
  const keranjang = [];

  const buat = (tag, teks, kelas) => {
    const el = document.createElement(tag);
    if (teks !== undefined) el.textContent = teks;
    if (kelas) el.className = kelas;
    return el;
  };
  const tombol = (teks, aksi) => {
    const el = buat('button', teks, 'polos');
    el.type = 'button';
    el.addEventListener('click', aksi);
    return el;
  };

  function gambar() {
    daftar.replaceChildren(...keranjang.map((b, i) => {
      const li = buat('li');
      const nama = b.pilihan.length ? `${b.nama} (${b.pilihan.join(', ')})` : b.nama;
      const atur = buat('span', undefined, 'atur');
      atur.append(
        tombol('−', () => { if (--b.qty < 1) keranjang.splice(i, 1); gambar(); }),
        buat('b', String(b.qty)),
        tombol('+', () => { b.qty = Math.min(99, b.qty + 1); gambar(); }),
      );
      li.append(buat('span', nama), atur);
      return li;
    }));
    const sub = keranjang.reduce((s, b) => s + b.harga * b.qty, 0);
    const kena = Math.round((sub * pajak) / 100);
    document.getElementById('kosong').hidden = keranjang.length > 0;
    document.getElementById('rincian').textContent = sub && pajak ? `Subtotal ${rp(sub)} + pajak ${pajak}% ${rp(kena)}` : '';
    document.getElementById('total').textContent = sub ? `Total ${rp(sub + kena)}` : '';
    nota.elements.isi.value = JSON.stringify(keranjang.map(({ id, qty, pilihan }) => ({ id, qty, pilihan })));
    for (const el of nota.querySelectorAll('button[name="metode"]')) el.disabled = !keranjang.length;
  }

  function tambah(menu, pilihan) {
    const ada = keranjang.find((b) => b.id === menu.id && b.pilihan.join('|') === pilihan.join('|'));
    if (ada) ada.qty = Math.min(99, ada.qty + 1);
    else keranjang.push({ ...menu, pilihan, qty: 1 });
    gambar();
  }

  // Menu berpilihan (rasa, minuman) ditanya satu per satu
  function tanya(menu, daftarPilihan, terpilih = []) {
    const d = daftarPilihan[terpilih.length];
    if (!d) {
      pilih.hidden = true;
      tambah(menu, terpilih);
      return;
    }
    document.getElementById('pilih-judul').textContent = `${menu.nama}: ${d.nama}`;
    document.getElementById('pilih-opsi').replaceChildren(...d.opsi.map((o) => tombol(o, () => tanya(menu, daftarPilihan, [...terpilih, o]))));
    pilih.hidden = false;
  }

  document.getElementById('pilih-batal').addEventListener('click', () => { pilih.hidden = true; });
  for (const el of document.querySelectorAll('.menu-item')) {
    el.addEventListener('click', () => {
      const { id, nama, harga } = el.dataset;
      tanya({ id, nama, harga: Number(harga) }, JSON.parse(el.dataset.pilihan));
    });
  }
  // Ketukan kedua diabaikan. Server juga menolak kunci formulir yang sama.
  let terkirim = false;
  nota.addEventListener('submit', (e) => {
    if (terkirim) return e.preventDefault();
    terkirim = true;
    return undefined;
  });
  gambar();
})();
