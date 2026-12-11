// Klien NotebookLM (Gemini Notebook API, public preview) untuk satu akun Google pribadi milik owner.
// Hanya satu hal yang dikerjakan: mengunggah laporan Markdown (laporan.js) sebagai sumber di satu notebook.
// Tidak ada membaca isi notebook, bertanya, atau menghapus: API-nya belum menyediakan penghapusan, jadi unggahan
// itu permanen sampai owner menghapusnya sendiri di NotebookLM. Karena itu catatan unggahan disimpan di database
// dan laporan yang sama tidak diunggah dua kali ke notebook yang sama tanpa "ulang".
// Token masuk (refresh token) ada di runtime/notebooklm.json bersama id notebook yang dipakai; berkas itu rahasia.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const API = 'https://notebook.googleapis.com/v1';
const URL_TOKEN = 'https://oauth2.googleapis.com/token';
const URL_MASUK = 'https://accounts.google.com/o/oauth2/v2/auth';
const SCOPE = 'https://www.googleapis.com/auth/notebook';
const MAKS_BYTE = 1000000; // batas teks sebaris per sumber
const TUNGGU_MAKS_MS = 120000;
const ULANG_MAKS = 2;

const BELUM_MASUK = 'NotebookLM belum terhubung. Admin menjalankan "npm run notebooklm-masuk" di server, lalu login dengan akun Google pribadi owner.';
const IZIN_HABIS = 'Izin NotebookLM habis atau dicabut. Admin menjalankan "npm run notebooklm-masuk" lagi untuk masuk ulang.';

// Pesan galat ditulis untuk owner: tanpa detail teknis. Detailnya masuk log oleh pemanggil.
class GalatNotebook extends Error {
  constructor(pesan, { perluMasuk = false, status = 0, akunTidakAda = false } = {}) {
    super(pesan);
    this.perluMasuk = perluMasuk;
    this.status = status;
    this.akunTidakAda = akunTidakAda;
  }
}

const bacaJson = async (res) => {
  try {
    return JSON.parse((await res.text()) || '{}');
  } catch {
    return {};
  }
};

function terjemahkan(status, j) {
  const e = j.error || {};
  const pesan = String(e.message || '');
  const opsi = { status };
  if (/WORKSPACE_ACCOUNT_NOT_SUPPORTED/.test(JSON.stringify(j))) {
    return new GalatNotebook('Akun Google yang terhubung adalah akun Workspace. API NotebookLM saat ini hanya untuk akun Google pribadi.', opsi);
  }
  if (status === 401) return new GalatNotebook(IZIN_HABIS, { ...opsi, perluMasuk: true });
  if (status === 403) return new GalatNotebook('Google menolak izinnya. Pastikan API NotebookLM aktif di proyek Google Cloud dan akun owner terdaftar sebagai pengguna uji.', opsi);
  if (status === 404 && /account not found/i.test(pesan)) {
    return new GalatNotebook('Akun Google itu belum pernah membuka NotebookLM. Buka notebook.google.com sekali dengan akun itu, lalu coba lagi.', { ...opsi, akunTidakAda: true });
  }
  if (status === 429) return new GalatNotebook('Kuota NotebookLM sedang penuh. Coba lagi beberapa menit lagi.', opsi);
  if (status >= 500) return new GalatNotebook('NotebookLM sedang bermasalah. Coba lagi nanti.', opsi);
  if (status === 400) return new GalatNotebook(`NotebookLM menolak permintaannya: ${pesan.replace(/\s+/g, ' ').slice(0, 150) || 'tidak ada keterangan'}`, opsi);
  return new GalatNotebook(`NotebookLM menjawab galat ${status}.`, opsi);
}

// Sumber yang gagal diproses NotebookLM (state FAILED)
function galatSumber(error) {
  const kode = error?.code;
  if (kode === 8) return new GalatNotebook('Notebook sudah penuh (batas jumlah sumber). Ketik "notebooklm baru", lalu unggah lagi.');
  if (kode === 3) return new GalatNotebook(`NotebookLM menolak isi laporannya: ${String(error.message || '').slice(0, 150)}`);
  return new GalatNotebook(`NotebookLM gagal memproses laporannya${error?.message ? ` (${String(error.message).slice(0, 100)})` : ''}.`);
}

const jedaUlang = (j, percobaan) => {
  const info = (j.error?.details || []).find((d) => d.retryDelay);
  const detik = info ? Number.parseFloat(info.retryDelay) : NaN;
  return Math.min(Number.isFinite(detik) ? detik * 1000 : 2000 * 2 ** percobaan, 15000);
};

// Dari alamat pengalihan yang ditempel owner (atau kode saja) ke { kode, state, galat }; null kalau tidak terbaca
function bacaTempelan(teks) {
  const isi = String(teks || '').trim();
  if (!isi) return null;
  if (!/^https?:\/\//i.test(isi)) return { kode: isi, state: null, galat: null };
  try {
    const q = new URL(isi).searchParams;
    return { kode: q.get('code'), state: q.get('state'), galat: q.get('error') };
  } catch {
    return null;
  }
}

// Berkas token: refresh token, notebook yang dipakai, dan berapa notebook yang pernah dibuat
function buatPenyimpan(cfg) {
  const baca = () => {
    try {
      return JSON.parse(fs.readFileSync(cfg.berkasToken, 'utf8'));
    } catch {
      return null;
    }
  };
  const simpan = (isi) => {
    fs.mkdirSync(path.dirname(cfg.berkasToken), { recursive: true });
    const sementara = `${cfg.berkasToken}.tmp`;
    fs.writeFileSync(sementara, JSON.stringify(isi, null, 2), { mode: 0o600 });
    fs.renameSync(sementara, cfg.berkasToken);
  };
  return { baca, simpan };
}

// Langkah masuk (dipakai skrip notebooklm_masuk.js): PKCE dengan redirect ke 127.0.0.1
function buatMasuk({ config, fetchFn = fetch }) {
  const cfg = config.notebooklm;
  const { baca, simpan } = buatPenyimpan(cfg);

  function mulai(redirect) {
    const verifier = crypto.randomBytes(48).toString('base64url');
    const state = crypto.randomBytes(16).toString('hex');
    const q = new URLSearchParams({
      client_id: cfg.clientId,
      redirect_uri: redirect,
      response_type: 'code',
      scope: SCOPE,
      access_type: 'offline',
      prompt: 'consent',
      code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      state,
    });
    return { url: `${URL_MASUK}?${q}`, verifier, state };
  }

  async function selesai({ kode, verifier, redirect }) {
    const res = await fetchFn(URL_TOKEN, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: cfg.clientId, client_secret: cfg.clientSecret, code: kode, code_verifier: verifier, redirect_uri: redirect, grant_type: 'authorization_code',
      }),
    });
    const j = await bacaJson(res);
    if (!res.ok || !j.refresh_token) {
      throw new Error(j.error_description || j.error || (res.ok ? 'Google tidak memberi refresh token (cabut izin lama di akun Google lalu ulangi)' : `Google menjawab ${res.status}`));
    }
    // Notebook yang sudah dipakai tetap dipakai kalau owner hanya masuk ulang
    simpan({ ...(baca() || {}), refresh_token: j.refresh_token, masuk_at: new Date().toISOString() });
  }

  return { mulai, selesai };
}

function buatNotebookLM({ toko, fetchFn = fetch, tunda = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const { db, config } = toko;
  const cfg = config.notebooklm;
  const { baca, simpan } = buatPenyimpan(cfg);
  let akses = null; // { token, habis }
  let giliran = Promise.resolve();

  const sudahMasuk = () => !!baca()?.refresh_token;
  // Unggahan dikerjakan satu per satu: urutan dan hitungan sumber di notebook tetap jelas
  const berurutan = (kerja) => {
    const hasil = giliran.then(kerja, kerja);
    giliran = hasil.catch(() => {});
    return hasil;
  };

  async function tokenAkses() {
    if (akses && akses.habis > Date.now() + 60000) return akses.token;
    const s = baca();
    if (!s?.refresh_token) throw new GalatNotebook(BELUM_MASUK, { perluMasuk: true });
    const res = await fetchFn(URL_TOKEN, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, refresh_token: s.refresh_token, grant_type: 'refresh_token' }),
    });
    const j = await bacaJson(res);
    if (!res.ok || !j.access_token) {
      akses = null;
      if (j.error === 'invalid_grant') throw new GalatNotebook(IZIN_HABIS, { perluMasuk: true });
      throw new GalatNotebook(`Google menolak permintaan izin (${j.error || res.status}).`);
    }
    akses = { token: j.access_token, habis: Date.now() + (Number(j.expires_in) || 3600) * 1000 };
    return akses.token;
  }

  async function api(method, alamat, isi) {
    for (let percobaan = 0; ; percobaan += 1) {
      const res = await fetchFn(alamat, {
        method,
        headers: {
          authorization: `Bearer ${await tokenAkses()}`,
          'x-goog-user-project': cfg.project,
          ...(isi ? { 'content-type': 'application/json' } : {}),
        },
        body: isi ? JSON.stringify(isi) : undefined,
      });
      const j = await bacaJson(res);
      if (res.ok) return j;
      if (res.status === 401 && percobaan === 0) {
        akses = null; // token kedaluwarsa lebih awal dari perkiraan: minta yang baru sekali
        continue;
      }
      if ((res.status === 429 || res.status >= 500) && percobaan < ULANG_MAKS) {
        await tunda(jedaUlang(j, percobaan));
        continue;
      }
      throw terjemahkan(res.status, j);
    }
  }

  async function buatNotebook() {
    const s = baca();
    const urutan = (s.jumlahNotebook || 0) + 1;
    const nama = urutan > 1 ? `${cfg.namaNotebook} ${urutan}` : cfg.namaNotebook;
    const j = await api('POST', `${API}/notebooks`, { display_name: nama });
    if (!j.name) throw new GalatNotebook('NotebookLM tidak mengembalikan id notebook.');
    simpan({ ...s, notebook: j.name, namaNotebook: nama, jumlahNotebook: urutan });
    return j.name;
  }

  const unggahSumber = (notebook, judul, teks) => api('POST', `${API}/${notebook}/sources`, {
    display_name: judul.slice(0, 500),
    mime_type: 'text/markdown',
    text_content: { content: teks },
  });

  // Pemrosesan sumber tidak seketika. Kalau lewat batas tunggu, laporannya sudah terkirim dan tinggal diproses.
  async function tungguAktif(sumber) {
    let state = sumber.state;
    let jeda = 2000;
    let total = 0;
    for (;;) {
      if (state === 'ACTIVE') return 'ACTIVE';
      if (state === 'FAILED') throw galatSumber(sumber.error);
      if (total >= TUNGGU_MAKS_MS) return state || 'PROCESSING';
      await tunda(jeda);
      total += jeda;
      jeda = Math.min(jeda * 1.5, 10000);
      Object.assign(sumber, await api('GET', `${API}/${sumber.name}`));
      state = sumber.state;
    }
  }

  const tanggalWib = (iso) => new Date(Date.parse(iso) + 7 * 3600000).toISOString().slice(0, 16).replace('T', ' ');

  // String = alasan laporan ini tidak boleh diunggah sekarang; null = boleh
  function cekUnggah(l, { ulang = false } = {}) {
    if (!sudahMasuk()) return BELUM_MASUK;
    if (Buffer.byteLength(l.teks) > MAKS_BYTE) return 'Laporan terlalu besar untuk satu sumber NotebookLM (maksimal 1 MB).';
    const notebook = baca()?.notebook;
    if (!ulang && notebook) {
      const ada = db.prepare('SELECT dibuat_at FROM unggahan_notebooklm WHERE nama = ? AND notebook = ? ORDER BY id DESC LIMIT 1').get(l.nama, notebook);
      if (ada) return `Laporan ini sudah diunggah ${tanggalWib(ada.dibuat_at)} WIB. Mengunggah lagi menambah sumber kembar di NotebookLM (sumber belum bisa dihapus lewat sistem).`;
    }
    return null;
  }

  // l = hasil laporan.buat(jenis). Melempar GalatNotebook dengan pesan yang aman dibaca owner.
  function unggahLaporan(l, { jenis, oleh, ulang = false }) {
    return berurutan(async () => {
      const alasan = cekUnggah(l, { ulang });
      if (alasan) throw new GalatNotebook(alasan);
      let notebook = baca().notebook;
      const barusan = !notebook;
      if (barusan) notebook = await buatNotebook();
      let sumber;
      try {
        sumber = await unggahSumber(notebook, l.judul, l.teks);
      } catch (err) {
        // Notebook yang tersimpan sudah dihapus owner di NotebookLM: buat yang baru (sekali saja)
        if (barusan || err.status !== 404 || err.akunTidakAda) throw err;
        notebook = await buatNotebook();
        sumber = await unggahSumber(notebook, l.judul, l.teks);
      }
      const state = await tungguAktif(sumber);
      db.prepare('INSERT INTO unggahan_notebooklm (nama, jenis, notebook, sumber, oleh, dibuat_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(l.nama, jenis, notebook, sumber.name || '', oleh, toko.iso());
      toko.catat(oleh, 'NOTEBOOKLM_UNGGAH', null, `${l.nama} ${notebook}`.slice(0, 300));
      return { judul: l.judul, namaNotebook: baca().namaNotebook || cfg.namaNotebook, state };
    });
  }

  // Unggahan berikutnya membuka notebook baru (notebook lama penuh atau owner ingin yang bersih)
  function notebookBaru() {
    const s = baca();
    if (!s?.refresh_token) return false;
    simpan({ ...s, notebook: undefined, namaNotebook: undefined });
    return true;
  }

  function status() {
    const s = baca();
    return {
      masuk: !!s?.refresh_token,
      namaNotebook: s?.notebook ? s.namaNotebook || cfg.namaNotebook : null,
      unggahan: db.prepare('SELECT nama, dibuat_at FROM unggahan_notebooklm ORDER BY id DESC LIMIT 3').all()
        .map((u) => ({ nama: u.nama, waktu: tanggalWib(u.dibuat_at) })),
    };
  }

  const uraikan = (h) => `✅ Terunggah ke NotebookLM: ${h.judul}\nNotebook: ${h.namaNotebook}${h.state === 'ACTIVE' ? '' : '\nMasih diproses NotebookLM; sumbernya muncul di notebook sebentar lagi.'}`;

  return { sudahMasuk, cekUnggah, unggahLaporan, notebookBaru, status, uraikan, GalatNotebook };
}

module.exports = { buatNotebookLM, buatMasuk, bacaTempelan, GalatNotebook, BELUM_MASUK, SCOPE };
