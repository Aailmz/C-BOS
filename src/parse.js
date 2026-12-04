// Membaca ketikan customer. Sengaja ketat: kalau ragu, kembalikan null supaya bot bertanya lagi.
const rapikan = (teks) => String(teks || '').toLowerCase().replace(/\s+/g, ' ').trim().replace(/[.!?]+$/, '').trim();

// "2", "2x3" (pilihan 2 sebanyak 3), "1, 3x2", "1 dan 3". "1 2" ditolak karena ambigu.
function pilihanBanyak(teks, jumlahOpsi, maksQty) {
  const bagian = rapikan(teks).split(/\s*(?:,|\+|&|\bdan\b)\s*/).filter(Boolean);
  if (bagian.length === 0) return null;
  const hasil = new Map();
  for (const b of bagian) {
    const m = /^(\d{1,2})(?:\s*[x*]\s*(\d{1,3}))?$/.exec(b);
    if (!m) return null;
    const nomor = Number(m[1]);
    const qty = m[2] === undefined ? 1 : Number(m[2]);
    if (nomor < 1 || nomor > jumlahOpsi || qty < 1) return null;
    const total = (hasil.get(nomor - 1) || 0) + qty;
    if (total > maksQty) return null;
    hasil.set(nomor - 1, total);
  }
  return [...hasil].map(([indeks, qty]) => ({ indeks, qty }));
}

function angka(teks) {
  const m = /^(\d{1,3})$/.exec(rapikan(teks));
  return m ? Number(m[1]) : null;
}

// "17.30", "17:30", "jam 17", "17". Jam satu digit ("5") ditolak: bisa berarti 05 atau 17.
function jam(teks) {
  const m = /^(?:jam |pukul )?(\d{2})(?:[.:](\d{2}))?$/.exec(rapikan(teks));
  if (!m) return null;
  const h = Number(m[1]);
  const mnt = Number(m[2] || 0);
  return h <= 23 && mnt <= 59 ? h * 60 + mnt : null;
}

const SAPAAN = /^(halo|hallo|hai|hi|helo|hello|pagi|siang|sore|malam|selamat (pagi|siang|sore|malam)|assalamualaikum|p|permisi|min|kak)$/;
const MULAI = /^(menu|pesan|order|mau pesan|mau order|pesan lagi|order lagi|mulai)$/;

const sapaanAtauMulai = (teks) => SAPAAN.test(rapikan(teks)) || MULAI.test(rapikan(teks));
const ya = (teks) => /^(1|ya|iya|y|ok|oke|okay|betul|benar|bener|sip|gas)$/.test(rapikan(teks));

function nama(teks) {
  const n = String(teks || '').trim().replace(/\s+/g, ' ').replace(/^(nama (saya|aku|ku)|namaku|saya|aku)\s+/i, '').replace(/[.!]+$/, '');
  if (!/^\p{L}[\p{L}' .-]{1,29}$/u.test(n)) return null;
  if (sapaanAtauMulai(n) || /^(batal|kembali|status|bantuan|komplain|ulang|ya|tidak|nggak|gak|tambah|hapus|outlet|jam|saus|sambal|minum|minuman|lanjut|paket|cash|tunai|qr|qris|transfer)$/i.test(n)) return null;
  return n.replace(/(^|\s)\p{L}/gu, (c) => c.toUpperCase());
}

// Kata yang menandakan angka di depannya soal pesanan ("1 lagi dong"), bukan nilai
const BUKAN_ULASAN = /\b(paket|pcs|porsi|ekor|original|western|sambal|saus|teh|minum|combo|trio|hampers|ricebox|pesan|order|mau|tambah|jam|lagi)\b/i;

// Penilaian: "5", "5 mantap", "bintang 4", "4/5, enak", "⭐⭐⭐⭐". Selain itu null.
function rating(teks) {
  const t = String(teks || '').replace(/\ufe0f/g, '').trim();
  if (/^(?:⭐|🌟){1,5}$/u.test(t)) return { nilai: [...t].length, ulasan: null };
  const m = /^(?:(?:bintang|nilai|rating)\s*)?([1-5])(?:\s*\/\s*5)?(?:\s*(?:bintang|⭐))?(?:[\s,.!:-]+([^]*))?$/iu.exec(t);
  if (!m) return null;
  const ulasan = (m[2] || '').trim() || null;
  if (ulasan && BUKAN_ULASAN.test(ulasan)) return null;
  return { nilai: Number(m[1]), ulasan };
}

module.exports = { rapikan, pilihanBanyak, angka, jam, sapaanAtauMulai, ya, nama, rating };
