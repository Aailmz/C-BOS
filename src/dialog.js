// Aturan dialog ke customer: paling banyak satu pertanyaan, dan tidak ada apa pun sesudahnya.
// Kalimat lain dan daftar pilihan dipindah ke atas pertanyaan; pertanyaan kedua dan seterusnya dibuang.
const EMOJI = String.raw`\p{Extended_Pictographic}️‍\u{1F3FB}-\u{1F3FF}`;
const TANYA = new RegExp(String.raw`\?+[\s*_~"')${EMOJI}]*$`, 'u');
// Batas kalimat. Emoji sesudah tanda baca ikut kalimat sebelumnya, dan singkatan alamat tidak dipotong.
const BATAS = new RegExp(String.raw`(?<=[.!?][*_~"')]*(?:\s?[${EMOJI}]+)?)(?<!\b(?:Jl|Jln|No|Gg|Blok|Kec|Kel|Km)\.)\s+(?![${EMOJI}])`, 'u');
const BUTIR = /^\s*\d+\.\s/;
// Kalau ada pertanyaan lain, basa-basi yang dikalahkan
const BASA_BASI = /\b(apa kabar|gimana kabar|ada yang bisa)\b/i;

function satuPertanyaan(teks) {
  const baris = String(teks || '').split('\n').map((b) => (BUTIR.test(b) ? [b] : b.split(BATAS)));
  const kalimat = baris.flat().filter((k) => k.trim());
  const tanya = kalimat.filter((k) => TANYA.test(k));
  if (!tanya.length || (tanya.length === 1 && kalimat[kalimat.length - 1] === tanya[0])) return teks;

  const pilih = tanya.find((k) => !BASA_BASI.test(k)) || tanya[0];
  const sisa = baris.flatMap((k) => {
    if (!k.join('').trim()) return [''];
    const tinggal = k.filter((x) => !TANYA.test(x)).join(' ').trimEnd();
    return tinggal ? [tinggal] : [];
  }).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return sisa ? `${sisa}\n\n${pilih.trim()}` : pilih.trim();
}

module.exports = { satuPertanyaan };
