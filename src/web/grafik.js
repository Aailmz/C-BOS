// Grafik dirender di server sebagai SVG/HTML tanpa JavaScript. Angka tiap batang muncul saat disentuh kursor
// (elemen <title>). Satu ukuran memakai satu warna; label selalu berupa teks, tidak bergantung warna.
const { rp } = require('../toko');

const esc = (x) => String(x ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Tulisan merek di bingkai. Roscik punya pewarnaan sendiri.
const logo = (merek = 'Roscik') => (merek === 'Roscik' ? 'Ros<b>cik</b>' : `<b>${esc(merek)}</b>`);

const ringkasRp = (n) => {
  if (n >= 1e6) return `${(n / 1e6).toLocaleString('id-ID', { maximumFractionDigits: 1 })} jt`;
  if (n >= 1e3) return `${Math.round(n / 1e3)} rb`;
  return String(Math.round(n));
};

// Batas atas sumbu yang enak dibaca
function atas(maks) {
  if (maks <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(maks));
  return [1, 1.2, 1.6, 2, 2.4, 3, 4, 6, 8, 10].map((x) => x * p).find((x) => x >= maks);
}

// data: [{ label, nilai, judul }]
function batang(data, { format = (n) => String(n), tinggi = 220, namaGrafik = 'Grafik' } = {}) {
  if (!data.some((d) => d.nilai > 0)) return '<p class="redup">Belum ada data.</p>';
  const L = 720;
  const kiri = 52;
  const bawah = 24;
  const atasRuang = 10;
  const maks = atas(Math.max(...data.map((d) => d.nilai)));
  const lebar = (L - kiri) / data.length;
  const isiTinggi = tinggi - bawah - atasRuang;
  const y = (n) => atasRuang + isiTinggi * (1 - n / maks);
  const tiapLabel = Math.ceil(data.length / 12);

  const garis = [0, 0.25, 0.5, 0.75, 1].map((f) => `<line x1="${kiri}" x2="${L}" y1="${y(maks * f)}" y2="${y(maks * f)}" class="kisi"/>`
    + `<text x="${kiri - 6}" y="${y(maks * f) + 4}" text-anchor="end">${esc(format(maks * f))}</text>`).join('');
  const isi = data.map((d, i) => {
    const x = kiri + i * lebar + 1;
    const l = Math.max(2, Math.min(lebar - 2, 44));
    const mulai = x + (lebar - 2 - l) / 2;
    const h = (d.nilai / maks) * isiTinggi;
    const r = Math.min(4, h, l / 2);
    const dasar = atasRuang + isiTinggi;
    const bentuk = h <= 0 ? '' : `<path class="data" d="M${mulai} ${dasar}V${dasar - h + r}q0 ${-r} ${r} ${-r}h${l - 2 * r}q${r} 0 ${r} ${r}V${dasar}z"/>`;
    const label = i % tiapLabel === 0 ? `<text x="${mulai + l / 2}" y="${tinggi - 7}" text-anchor="middle">${esc(d.label)}</text>` : '';
    // Area sentuh selebar kolom, bukan hanya batangnya
    return `<g><title>${esc(d.judul || `${d.label}: ${format(d.nilai)}`)}</title><rect x="${x - 1}" y="${atasRuang}" width="${lebar}" height="${isiTinggi}" fill="transparent"/>${bentuk}</g>${label}`;
  }).join('');
  return `<div class="gulung-grafik"><svg class="grafik" viewBox="0 0 ${L} ${tinggi}" role="img" aria-label="${esc(namaGrafik)}">${garis}${isi}</svg></div>`;
}

// data: [{ label, nilai, teks, href }] sebagai baris peringkat
function peringkat(data) {
  if (!data.length) return '<p class="redup">Belum ada data.</p>';
  const maks = Math.max(1, ...data.map((d) => d.nilai));
  return `<div class="peringkat">${data.map((d) => `<div class="p-baris">
<span class="p-label">${d.href ? `<a href="${esc(d.href)}">${esc(d.label)}</a>` : esc(d.label)}</span>
<span class="p-jalur"><span class="p-isi" style="width:${((d.nilai / maks) * 100).toFixed(1)}%"></span></span>
<span class="p-nilai">${esc(d.teks)}</span></div>`).join('')}</div>`;
}

// Dua bagian dari satu keseluruhan (QR dan cash)
function bagi(data) {
  const total = data.reduce((s, d) => s + d.nilai, 0);
  if (!total) return '<p class="redup">Belum ada data.</p>';
  return `<div class="bagi">${data.map((d, i) => `<span class="seri-${i + 1}" style="flex:${d.nilai}" title="${esc(`${d.label}: ${d.teks}`)}"></span>`).join('')}</div>
<ul class="legenda">${data.map((d, i) => `<li><i class="seri-${i + 1}"></i>${esc(d.label)}<b>${((d.nilai / total) * 100).toFixed(0)}%</b><span class="redup">${esc(d.teks)}</span></li>`).join('')}</ul>`;
}

module.exports = { esc, logo, batang, peringkat, bagi, ringkasRp, rp };
