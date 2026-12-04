// libsignal (dipakai Baileys) mencetak isi sesi enkripsi, termasuk kunci privat, lewat console.
// Baris-baris itu dibuang supaya kunci tidak tersimpan di log PM2.
const BERISI_KUNCI = /^(Closing session|Opening session|Removing old closed session|Session already closed)/;

function redamLog(konsol = console) {
  for (const nama of ['info', 'warn']) {
    const asli = konsol[nama].bind(konsol);
    konsol[nama] = (...isi) => {
      if (typeof isi[0] !== 'string' || !BERISI_KUNCI.test(isi[0])) asli(...isi);
    };
  }
}

module.exports = { redamLog };
