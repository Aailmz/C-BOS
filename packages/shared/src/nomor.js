// Nomor WhatsApp dalam satu bentuk baku. Bot pemesanan dan back office harus menilai "nomor yang sama"
// dengan cara yang sama: pemilahan peran lewat bridge bergantung pada kecocokan ini.

// "0812-3456-789", "+62 812 3456 789", atau JID "62812…:7@s.whatsapp.net" jadi deretan angka berawalan 62.
// String kosong kalau tidak ada angka.
function normalisasiNomor(nomor) {
  return String(nomor || '').split('@')[0].split(':')[0].replace(/\D/g, '').replace(/^0/, '62');
}

// Sama dengan normalisasiNomor, tetapi null kalau hasilnya terlalu pendek untuk nomor telepon
// (misalnya teks acak yang kebetulan berisi beberapa angka).
function nomorDigit(x) {
  const d = normalisasiNomor(x);
  return d.length >= 8 ? d : null;
}

module.exports = { normalisasiNomor, nomorDigit };
