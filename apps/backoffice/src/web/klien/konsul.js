// Panel "Tanya AI" di pojok kanan bawah. Satu-satunya JavaScript di dashboard.
// Isi chat selalu dipasang lewat textContent, tidak pernah sebagai HTML.
(() => {
  const akar = document.querySelector('.konsul');
  if (!akar) return;
  const panel = akar.querySelector('.konsul-panel');
  const isi = akar.querySelector('.konsul-isi');
  const form = akar.querySelector('form');
  const kotak = form.querySelector('textarea');
  const kirim = form.querySelector('button');
  const saran = akar.querySelector('.konsul-saran');
  const buka = akar.querySelector('.konsul-buka');
  const { csrf } = akar.dataset;
  let dimuat = false;
  let sibuk = false;

  function tambah(peran, teks) {
    const b = document.createElement('div');
    b.className = `konsul-pesan ${peran}`;
    b.textContent = teks;
    isi.append(b);
    saran.hidden = true;
    isi.scrollTop = isi.scrollHeight;
    return b;
  }

  function kosongkan() {
    isi.querySelectorAll('.konsul-pesan').forEach((b) => b.remove());
    saran.hidden = false;
  }

  async function minta(url, data) {
    const res = await fetch(url, data ? { method: 'POST', body: new URLSearchParams({ csrf, ...data }) } : {});
    const hasil = await res.json().catch(() => ({ galat: 'Sesi berakhir. Muat ulang halaman.' }));
    if (!res.ok) throw new Error(hasil.galat || 'Ada kendala.');
    return hasil;
  }

  async function muat() {
    if (dimuat) return;
    dimuat = true;
    try {
      const { riwayat } = await minta('/konsul');
      for (const m of riwayat) tambah(m.role === 'user' ? 'saya' : 'ai', m.content);
    } catch (err) {
      dimuat = false;
      tambah('galat', err.message);
    }
  }

  function atur(terbuka) {
    panel.hidden = !terbuka;
    buka.setAttribute('aria-expanded', String(terbuka));
    // Diingat supaya panel tetap terbuka saat pindah halaman
    sessionStorage.setItem('konsul', terbuka ? '1' : '');
    if (terbuka) muat().then(() => { kotak.focus(); isi.scrollTop = isi.scrollHeight; });
  }

  async function tanya(pertanyaan) {
    if (sibuk || !pertanyaan) return;
    sibuk = true;
    kirim.disabled = true;
    kotak.value = '';
    tambah('saya', pertanyaan);
    const tunggu = tambah('ai tunggu', 'Sedang membaca data...');
    try {
      const { jawaban } = await minta('/konsul', { pesan: pertanyaan });
      tunggu.textContent = jawaban;
      tunggu.classList.remove('tunggu');
    } catch (err) {
      tunggu.remove();
      tambah('galat', err.message);
      kotak.value = pertanyaan;
    }
    sibuk = false;
    kirim.disabled = false;
    isi.scrollTop = isi.scrollHeight;
  }

  buka.addEventListener('click', () => atur(panel.hidden));
  akar.querySelector('[data-aksi="tutup"]').addEventListener('click', () => atur(false));
  akar.querySelector('[data-aksi="hapus"]').addEventListener('click', async () => {
    if (sibuk) return;
    try {
      await minta('/konsul/hapus', {});
      kosongkan();
    } catch (err) {
      tambah('galat', err.message);
    }
  });
  saran.addEventListener('click', (e) => {
    if (e.target.tagName === 'BUTTON') tanya(e.target.textContent);
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    tanya(kotak.value.trim());
  });
  // Enter mengirim, Shift+Enter baris baru
  kotak.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      form.requestSubmit();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.hidden) atur(false);
  });

  // Penyegaran berkala ditahan selama panel terbuka, supaya ketikan dan jawaban tidak hilang
  if (document.body.dataset.segarkan) {
    setInterval(() => { if (panel.hidden) window.location.reload(); }, 60000);
  }
  if (sessionStorage.getItem('konsul')) atur(true);
})();
