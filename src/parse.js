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

// Kata yang menandakan chatnya soal pesanan ("tidak, mau pesan lagi"), bukan ulasan
const BUKAN_ULASAN = /\b(paket|pcs|porsi|ekor|original|western|sambal|saus|teh|minum|combo|trio|hampers|ricebox|pesan|order|mau|tambah|jam|lagi)\b/i;

// "rekomen", "recommended", "recomended". "rekomendasi" sengaja tidak: itu biasanya minta saran menu.
const REKOMEN = 're[ck]om+(?:ended|end|en|ed)(?![a-z])';
const SANGKAL = '(?:tidak|tdk|gak|ga|nggak|ngga|enggak|engga|kurang|bukan|not|no)';
const bersihEmoji = (teks) => String(teks || '').replace(/[\ufe0f\u{1f3fb}-\u{1f3ff}]/gu, '').trim();

// Jawaban penilaian: "recommended", "ga rekomen, dingin", "👍", "ya", "tidak". Selain itu null.
function rekomendasi(teks) {
  const t = bersihEmoji(teks);
  if (/\?$/.test(t)) return null;
  if (/^(?:👍)+$|^(?:ya|iya|yes)(?:\s+kak)?[.!]*$/iu.test(t)) return { suka: true, ulasan: null };
  if (/^(?:👎)+$|^(?:tidak|tdk|gak|ga|nggak|ngga|enggak|engga|no)(?:\s+kak)?[.!]*$/iu.test(t)) return { suka: false, ulasan: null };
  const m = new RegExp(`^(${SANGKAL}\\s*)?(?:${REKOMEN}|👍|(👎))(?:\\s+(?:banget|bgt|sekali|kok|kak|deh|sih|dong))*(?![a-z])(?:[\\s,.!:-]+([^]*))?$`, 'iu').exec(t);
  if (!m) return null;
  const ulasan = (m[3] || '').trim() || null;
  if (ulasan && (BUKAN_ULASAN.test(ulasan) || /^(apa|yang|yg|menu|mana)\b/i.test(ulasan))) return null;
  return { suka: !m[1] && !m[2], ulasan };
}

// Untuk memeriksa catatan AI: penilaian apa yang benar-benar disebut di kalimat bebas? null kalau tidak ada.
function sebutRekomendasi(teks) {
  const t = bersihEmoji(teks).toLowerCase();
  if (t.includes('👎') || new RegExp(`\\b${SANGKAL}\\s*(?:begitu\\s+|terlalu\\s+|di\\s*)?${REKOMEN}`).test(t)) return false;
  if (t.includes('👍') || new RegExp(`\\b(?:di)?${REKOMEN}`).test(t)) return true;
  if (/^(ya|iya|yes)\b/.test(t)) return true;
  if (/^(tidak|tdk|gak|ga|nggak|ngga|enggak|engga|no)\b/.test(t)) return false;
  return null;
}

module.exports = { rapikan, pilihanBanyak, angka, jam, sapaanAtauMulai, ya, nama, rekomendasi, sebutRekomendasi };
