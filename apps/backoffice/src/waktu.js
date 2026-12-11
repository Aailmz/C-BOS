// Semua tanggal dan jam bisnis memakai WIB, tidak tergantung zona waktu server.
// WIB selalu UTC+7 tanpa daylight saving, jadi cukup digeser. Jauh lebih cepat daripada Intl.
const wib = (date) => new Date(date.getTime() + 7 * 3600 * 1000);

const tanggal = (date) => wib(date).toISOString().slice(0, 10);

// Menit sejak 00:00 WIB
function menitHari(date) {
  const d = wib(date);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

function keMenit(jam) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(jam).trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw new Error(`Format jam salah: "${jam}" (pakai HH:MM)`);
  return Number(m[1]) * 60 + Number(m[2]);
}

function dariMenit(menit) {
  return `${String(Math.floor(menit / 60)).padStart(2, '0')}:${String(menit % 60).padStart(2, '0')}`;
}

// Tanggal "YYYY-MM-DD" digeser n hari
function tambahHari(tgl, n) {
  const d = new Date(`${tgl}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const LABEL = new Intl.DateTimeFormat('id-ID', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'short' });
const labelTanggal = (tgl) => LABEL.format(new Date(`${tgl}T00:00:00Z`));

module.exports = { tanggal, menitHari, keMenit, dariMenit, tambahHari, labelTanggal };
