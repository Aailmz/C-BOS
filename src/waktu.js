// Semua tanggal dan jam bisnis memakai WIB, tidak tergantung zona waktu server.
const FORMAT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jakarta',
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function bagian(date) {
  return Object.fromEntries(FORMAT.formatToParts(date).map((p) => [p.type, p.value]));
}

function tanggal(date) {
  const b = bagian(date);
  return `${b.year}-${b.month}-${b.day}`;
}

// Menit sejak 00:00 WIB
function menitHari(date) {
  const b = bagian(date);
  return Number(b.hour) * 60 + Number(b.minute);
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
