#!/usr/bin/env node
// Memperbarui C-BOS di VPS dengan satu perintah, dari akar repo:
//   npm run perbarui                     ke versi terbaru di main
//   npm run perbarui -- <tag atau hash>  ke versi tertentu (cara kembali ke versi sebelumnya)
//   npm run perbarui -- --simulasi       tampilkan langkahnya saja, tidak ada yang diubah
//   npm run perbarui -- --paksa          lanjut walau ada perubahan lokal yang belum di-commit
//
// Urutannya: periksa, backup database, ambil kode, (pasang dependensi hanya kalau berubah), nyalakan ulang back office
// dulu lalu bot (supaya bot langsung dapat daftar nomor dari back office), pastikan prosesnya stabil.
// Bukan `npm run update`: itu bentrok dengan perintah bawaan `npm update` yang menaikkan versi dependensi.
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const AKAR = path.join(__dirname, '..');
const CABANG_UTAMA = 'main';

class Galat extends Error {}

function jalankanNyata(perintah, argumen) {
  const h = spawnSync(perintah, argumen, { cwd: AKAR, encoding: 'utf8', shell: process.platform === 'win32' });
  return { status: h.error ? 127 : h.status, stdout: h.stdout || '', stderr: `${h.stderr || ''}${h.error ? h.error.message : ''}` };
}

// Back office lebih dulu daripada bot
function daftarApp(ekosistem = require('../ecosystem.config.js')) {
  return ekosistem.apps
    .map((a) => ({ nama: a.name, folder: path.basename(a.cwd), workspace: `@cbos/${path.basename(a.cwd)}` }))
    .sort((x, y) => (x.folder === 'backoffice' ? -1 : 0) - (y.folder === 'backoffice' ? -1 : 0));
}

// pm2 jlist kadang didahului pesan lain, dan pesan itu pun diawali "[" ("[PM2] Spawning PM2 daemon").
// JSON-nya sendiri diawali "[{" atau "[]".
function bacaJlist(teks) {
  const awal = String(teks).search(/^\[[{\]]/m);
  if (awal < 0) throw new Galat('Keluaran pm2 jlist tidak terbaca. Apakah pm2 terpasang dan prosesnya sudah pernah dinyalakan?');
  return JSON.parse(String(teks).slice(awal)).map((p) => ({ nama: p.name, status: p.pm2_env?.status, restart: p.pm2_env?.restart_time }));
}

const perluInstal = (berkasBerubah) => berkasBerubah.some((f) => f === 'package-lock.json' || /(^|\/)package\.json$/.test(f));

async function perbarui({
  ref = null, simulasi = false, paksa = false, run = jalankanNyata, cetak = console.log,
  tunggu = (ms) => new Promise((r) => setTimeout(r, ms)), apps = daftarApp(), jeda = [6000, 4000],
} = {}) {
  // ubah: perintah yang mengubah keadaan, tidak dijalankan saat --simulasi
  function jalan(perintah, argumen, { ubah = false } = {}) {
    const teks = `${perintah} ${argumen.join(' ')}`;
    if (ubah && simulasi) {
      cetak(`   [simulasi] ${teks}`);
      return { status: 0, stdout: '', stderr: '' };
    }
    const h = run(perintah, argumen);
    if (h.status !== 0) throw new Galat(`Gagal: ${teks}\n${(h.stderr || h.stdout).trim().split('\n').slice(-6).join('\n')}`);
    return h;
  }
  const keluaran = (perintah, argumen) => jalan(perintah, argumen).stdout.trim();
  const keadaanProses = () => bacaJlist(keluaran('pm2', ['jlist']));

  // Proses C-BOS yang memang terpasang di PM2 pada mesin ini (VPS boleh hanya menjalankan salah satunya)
  function periksa() {
    if (keluaran('git', ['status', '--porcelain', '--untracked-files=no']) && !paksa) {
      throw new Galat('Ada perubahan lokal yang belum di-commit di VPS, jadi tidak dilanjutkan (supaya tidak tertimpa).\nLihat: git status. Kalau memang boleh diabaikan: npm run perbarui -- --paksa');
    }
    const berjalan = new Set(keadaanProses().map((p) => p.nama));
    const ada = apps.filter((a) => berjalan.has(a.nama));
    if (!ada.length) throw new Galat(`Tidak ada proses ${apps.map((a) => a.nama).join(' / ')} di PM2. Pasang dulu: docs/PASANG-VPS.md`);
    return ada;
  }

  function cariTujuan() {
    jalan('git', ['fetch', '--tags', '--prune']);
    const tujuan = ref && ref !== CABANG_UTAMA ? ref : `origin/${CABANG_UTAMA}`;
    if (tujuan.startsWith('-')) throw new Galat(`Versi "${tujuan}" tidak sah: nama tag atau hash tidak boleh diawali "-".`);
    let hash;
    try {
      // rev-list mengurai tag (juga yang beranotasi), cabang, dan hash menjadi hash commit
      hash = keluaran('git', ['rev-list', '-n', '1', tujuan, '--']);
    } catch {
      throw new Galat(`Versi "${tujuan}" tidak ditemukan. Tag dan hash yang ada: git tag, git log --oneline`);
    }
    return { hash, dari: keluaran('git', ['rev-parse', 'HEAD']) };
  }

  function terapkanKode(hash) {
    if (ref && ref !== CABANG_UTAMA) {
      jalan('git', ['checkout', '--detach', hash], { ubah: true });
      return;
    }
    // Bekerja juga kalau sebelumnya terlepas di versi lama (HEAD detached) sesudah kembali ke versi tertentu
    jalan('git', ['checkout', CABANG_UTAMA], { ubah: true });
    jalan('git', ['merge', '--ff-only', `origin/${CABANG_UTAMA}`], { ubah: true });
  }

  function pasangDependensi(ada) {
    for (const a of ada) jalan('pm2', ['stop', a.nama], { ubah: true });
    cetak('Memasang dependensi...');
    jalan('npm', ['ci', '--omit=dev'], { ubah: true });
  }

  // Dinyalakan, lalu diamati dua kali: harus online dan jumlah restartnya tidak naik (bukan jatuh bangun)
  async function nyalakanUlang(a) {
    cetak(`Menyalakan ulang ${a.nama}...`);
    jalan('pm2', ['restart', a.nama], { ubah: true });
    if (simulasi) return;
    await tunggu(jeda[0]);
    const pertama = keadaanProses().find((p) => p.nama === a.nama);
    await tunggu(jeda[1]);
    const kedua = keadaanProses().find((p) => p.nama === a.nama);
    const stabil = pertama?.status === 'online' && kedua?.status === 'online' && pertama.restart === kedua.restart;
    if (!stabil) {
      throw new Galat(`${a.nama} tidak stabil setelah dinyalakan ulang (status ${kedua?.status || 'hilang'}, restart ${pertama?.restart}->${kedua?.restart}). Lihat: pm2 logs ${a.nama} --lines 50`);
    }
    cetak(`   ${a.nama} berjalan stabil.`);
  }

  // 1. Periksa dan tentukan tujuan
  const ada = periksa();
  const { hash, dari } = cariTujuan();
  if (dari === hash) {
    cetak(`Sudah di versi ${dari.slice(0, 7)}. Tidak ada yang diperbarui.`);
    return { diperbarui: false, dari, ke: dari };
  }
  const instal = perluInstal(keluaran('git', ['diff', '--name-only', dari, hash]).split('\n').filter(Boolean));
  cetak(`Memperbarui ${dari.slice(0, 7)} -> ${hash.slice(0, 7)}  (proses: ${ada.map((a) => a.nama).join(', ')})`);
  const perubahan = keluaran('git', ['log', '--oneline', '--max-count=15', `${dari}..${hash}`]);
  if (perubahan) cetak(perubahan.split('\n').map((b) => `   ${b}`).join('\n'));
  cetak(instal ? '   dependensi berubah: akan dipasang ulang' : '   dependensi tidak berubah: tidak perlu dipasang ulang');

  // 2. Backup dulu; kalau gagal, belum ada yang berubah
  for (const a of ada) {
    cetak(`Backup database ${a.nama}...`);
    jalan('npm', ['run', 'backup', '-w', a.workspace], { ubah: true });
  }

  // 3. Dari sini kegagalan berarti keadaan setengah jalan: beri jalan kembali
  try {
    terapkanKode(hash);
    if (instal) pasangDependensi(ada);
    for (const a of ada) await nyalakanUlang(a); // berurutan: back office harus sehat sebelum bot disentuh
  } catch (err) {
    if (!(err instanceof Galat)) throw err;
    throw new Galat(`${err.message}\n\nPembaruan berhenti di tengah. Kembali ke versi sebelumnya:\n   npm run perbarui -- ${dari}\nDatabase sudah dicadangkan sebelum langkah ini (folder backup masing-masing app).`);
  }

  if (simulasi) {
    cetak(`Simulasi selesai: tidak ada yang diubah, masih di ${dari.slice(0, 7)}. Jalankan tanpa --simulasi untuk memperbarui.`);
    return { diperbarui: false, dari, ke: dari, instal, proses: ada.map((a) => a.nama) };
  }
  cetak(`Selesai: sekarang di ${hash.slice(0, 7)}.`);
  return { diperbarui: true, dari, ke: hash, instal, proses: ada.map((a) => a.nama) };
}

function bacaArgumen(argv) {
  return { simulasi: argv.includes('--simulasi'), paksa: argv.includes('--paksa'), ref: argv.find((a) => !a.startsWith('--')) || null };
}

if (require.main === module) {
  perbarui(bacaArgumen(process.argv.slice(2))).catch((err) => {
    console.error(err instanceof Galat ? `\n❌ ${err.message}` : err);
    process.exit(1);
  });
}

module.exports = { perbarui, daftarApp, bacaJlist, perluInstal, bacaArgumen, Galat };
