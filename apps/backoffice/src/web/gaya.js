// Gaya halaman. Warna merek hanya untuk bingkai; warna data (biru, oranye) dan warna status dipisah.
module.exports = `
:root{--latar:#f6f4ef;--kartu:#fff;--garis:#e7e3da;--tinta:#1d1b17;--redup:#6d675c;--sisi:#1c1916;--kuning:#f5c400;--merah:#c8201a;
--seri-1:#257de0;--seri-2:#f47230;--baik:#1a7f3c;--awas:#b3261e;--tunggu:#8a5a00;--info:#1d5fae}
*{box-sizing:border-box}
body{margin:0;font:14.5px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:var(--latar);color:var(--tinta);color-scheme:light}
a{color:var(--info);text-decoration:none}a:hover{text-decoration:underline}
.bingkai{display:grid;grid-template-columns:232px minmax(0,1fr);min-height:100vh}
.sisi{background:var(--sisi);color:#fff;padding:18px 14px;display:flex;flex-direction:column;gap:4px;position:sticky;top:0;height:100vh;overflow-y:auto}
.sisi>*{flex:none}
.merek{font-size:19px;font-weight:800;margin:0 8px 16px;letter-spacing:-.01em}
.merek b{color:var(--kuning)}.merek small{display:block;font-size:11.5px;font-weight:500;color:#b9b2a4;letter-spacing:.06em;text-transform:uppercase}
.sisi a{color:#e9e4d8;padding:9px 12px;border-radius:9px;display:flex;justify-content:space-between;gap:8px}
.sisi a:hover{background:#2b2722;text-decoration:none}
.sisi a[aria-current]{background:var(--kuning);color:#1d1b17;font-weight:700}
.sisi .lencana{background:var(--merah);color:#fff;border-radius:99px;font-size:11px;padding:0 7px;line-height:18px;font-weight:700}
.staf .lencana{background:var(--merah);color:#fff;border-radius:99px;font-size:11px;padding:0 7px;line-height:18px;font-weight:700;margin-left:5px}
.sisi form{margin-top:auto}.sisi button{width:100%;background:transparent;border:1px solid #4a443b;color:#e9e4d8;font-weight:500}
.isi{padding:22px 26px 84px;max-width:1280px;width:100%}
.contoh{background:#fff4c2;border:1px solid #e8cf55;border-radius:10px;padding:9px 14px;margin:0 0 16px;font-size:13.5px}.contoh ul{margin:4px 0 0;padding-left:18px}
.judul{display:flex;justify-content:space-between;align-items:flex-end;gap:12px;flex-wrap:wrap;margin-bottom:16px}
h1{font-size:24px;margin:0;letter-spacing:-.02em}h2{font-size:15.5px;margin:0 0 12px}
.judul p{margin:2px 0 0}
.redup{color:var(--redup);font-size:13px}
.tab{display:inline-flex;background:#ece8df;border-radius:10px;padding:3px;gap:2px}
.tab a{padding:5px 13px;border-radius:8px;color:var(--redup);font-weight:600;font-size:13px}
.tab a[aria-current]{background:#fff;color:var(--tinta);box-shadow:0 1px 3px #0002}
.tab a:hover{text-decoration:none}
.angka{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:11px;margin-bottom:14px}
.angka>div{background:var(--kartu);border:1px solid var(--garis);border-radius:14px;padding:13px 12px}
.angka span{color:var(--redup);font-size:12.5px;font-weight:600}
.angka b{display:block;font-size:clamp(17px,1.35vw,23px);letter-spacing:-.02em;line-height:1.35;white-space:nowrap}
.angka em{font-style:normal;font-size:12.5px;color:var(--redup)}
.naik{color:var(--baik)!important;font-weight:700}.turun{color:var(--awas)!important;font-weight:700}
.kisi-kartu{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:14px;margin-bottom:14px}
.kartu{background:var(--kartu);border:1px solid var(--garis);border-radius:14px;padding:16px 18px;grid-column:span 12;min-width:0;margin-bottom:14px}
.kisi-kartu>.kartu{margin:0}
.k8{grid-column:span 8}.k6{grid-column:span 6}.k4{grid-column:span 4}
.gulung{overflow-x:auto;margin:0 -4px}
table{width:100%;border-collapse:collapse;font-size:13.8px}
th,td{padding:9px 8px;border-bottom:1px solid var(--garis);text-align:left;vertical-align:top}
th{font-size:12px;color:var(--redup);text-transform:uppercase;letter-spacing:.04em;white-space:nowrap}
tr:last-child td{border-bottom:0}tbody tr:hover{background:#fbf9f4}
td.kanan,th.kanan{text-align:right;white-space:nowrap}
.cip{display:inline-block;border-radius:99px;padding:1px 10px;font-size:12px;font-weight:700;white-space:nowrap;border:1px solid currentColor}
.cip.baik{color:var(--baik);background:#e9f6ed}.cip.awas{color:var(--awas);background:#fdecea}
.cip.tunggu{color:var(--tunggu);background:#fff3d6}.cip.info{color:var(--info);background:#e8f1fc}.cip.netral{color:var(--redup);background:#f1eee7}
.buka{color:var(--baik);font-weight:700}.tutup{color:var(--redup)}
p.buka{background:#e9f6ed;border:1px solid #b8e0c5;border-radius:10px;padding:9px 13px;margin:0 0 14px}
span.awas,p.awas,div.awas-teks{color:var(--awas);font-weight:600}
p.awas{background:#fdecea;border:1px solid #f4c2be;border-radius:10px;padding:9px 13px;margin:0 0 14px}
.tombol-tautan{display:inline-flex;align-items:center;gap:6px;background:var(--kartu);border:1px solid var(--garis);color:var(--tinta);padding:8px 13px;border-radius:9px;font-weight:600;font-size:13.5px}
.tombol-tautan:hover{background:#faf8f3;text-decoration:none;border-color:#d5cfc2}
.sorotan{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.sorotan li{border-left:4px solid var(--info);background:#faf8f3;border-radius:8px;padding:9px 12px}
.sorotan li.awas{border-color:var(--awas)}.sorotan li.baik{border-color:var(--baik)}
.grafik{width:100%;height:auto;display:block}.grafik text{font-size:11px;fill:var(--redup)}
.grafik .kisi{stroke:#eeeae1;stroke-width:1}.grafik .data{fill:var(--seri-1)}.grafik g:hover .data{fill:#1a5fae}
.gulung-grafik{overflow-x:auto}.gulung-grafik svg{min-width:480px}
.peringkat{display:grid;gap:7px}
.p-baris{display:grid;grid-template-columns:minmax(110px,38%) 1fr auto;gap:10px;align-items:center;font-size:13.5px}
.p-jalur{background:#f1eee7;border-radius:4px;height:10px;overflow:hidden}
.p-isi{display:block;height:100%;background:var(--seri-1);border-radius:0 4px 4px 0}
.p-nilai{font-variant-numeric:tabular-nums;white-space:nowrap;font-weight:600}
.bagi{display:flex;gap:2px;height:18px;border-radius:5px;overflow:hidden}
.seri-1{background:var(--seri-1)}.seri-2{background:var(--seri-2)}
.legenda{list-style:none;margin:10px 0 0;padding:0;display:grid;gap:5px}
.legenda li{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.legenda i{width:11px;height:11px;border-radius:3px;display:inline-block}
.cabang{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px}
.cabang .kartu{grid-column:auto;margin:0;display:grid;gap:10px;align-content:start}
.manajer{display:flex;gap:10px;align-items:center;background:#faf8f3;border-radius:10px;padding:9px 11px}
.avatar{width:36px;height:36px;border-radius:50%;background:var(--kuning);display:grid;place-items:center;font-weight:800;flex:none}
.dua{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.dua div span{display:block;color:var(--redup);font-size:12px}.dua div b{font-size:16px}
.saring{display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;margin-bottom:14px}
.saring label{margin:0}
label{display:block;font-size:12.5px;color:var(--redup);margin-top:10px;font-weight:600}
label input,label textarea,label select{display:block;color:var(--tinta);font-size:14.5px;margin-top:3px}
form.isian label input,form.isian label textarea{width:100%;max-width:560px}
label.centang{color:var(--tinta);font-size:14.5px}label.centang input{display:inline;width:auto;margin-right:6px}
input,textarea,button,select{font:inherit;padding:8px 11px;border:1px solid var(--garis);border-radius:9px;background:#fff}
input:focus-visible,textarea:focus-visible,select:focus-visible,button:focus-visible{outline:2px solid var(--info);outline-offset:1px}
input.pin-input{width:170px;letter-spacing:.12em;font-variant-numeric:tabular-nums}
code{background:#f1eee7;border-radius:5px;padding:1px 5px;font-size:13px}
textarea{width:100%;min-height:64px}
button{background:var(--kuning);border-color:var(--kuning);cursor:pointer;font-weight:700}
button:hover:not(:disabled){filter:brightness(.96)}
button.polos{background:#fff;border-color:var(--garis);font-weight:500}
button.polos:hover:not(:disabled){background:#faf8f3;filter:none}
.baris{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:8px 0}
pre{white-space:pre-wrap;font:inherit;margin:4px 0}
img.qr,img.bukti{max-width:240px;border:1px solid var(--garis);border-radius:8px;display:block;margin:8px 0}
.chat{background:#efeae2;border-radius:12px;padding:14px;display:flex;flex-direction:column;gap:6px;max-height:70vh;overflow-y:auto}
.bubble{max-width:78%;padding:8px 11px;border-radius:10px;background:#fff;white-space:pre-wrap;overflow-wrap:anywhere;box-shadow:0 1px 1px #0001}
.bubble.bot{align-self:flex-end;background:#dcf5d0}
.bubble small{display:block;color:var(--redup);font-size:11px;margin-top:2px;text-align:right}
.bubble .siapa{display:block;font-size:11px;font-weight:700;color:var(--info)}
.waktu-baris{list-style:none;margin:0;padding:0}
.waktu-baris li{display:grid;grid-template-columns:120px 1fr;gap:10px;padding:6px 0;border-bottom:1px solid var(--garis)}
.waktu-baris li:last-child{border:0}
.halaman{display:flex;gap:12px;justify-content:flex-end;margin-top:10px;font-weight:600}
.masuk{max-width:360px;margin:14vh auto;padding:26px;background:#fff;border:1px solid var(--garis);border-radius:16px}
.masuk input{width:100%;margin-bottom:10px}.masuk button{width:100%}.masuk .merek{margin:0 0 16px}.masuk .merek b{color:var(--merah)}.masuk .merek small{color:var(--redup)}
details summary{cursor:pointer;color:var(--redup);font-size:13px;margin-top:8px}
.konsul{position:fixed;right:18px;bottom:18px;z-index:10;display:flex;flex-direction:column;align-items:flex-end;gap:10px}
.konsul-buka{background:var(--sisi);border-color:var(--sisi);color:var(--kuning);border-radius:99px;padding:12px 20px;box-shadow:0 6px 18px #0004}
.konsul-panel{width:min(390px,calc(100vw - 36px));height:min(560px,calc(100vh - 100px));background:var(--kartu);border:1px solid var(--garis);border-radius:16px;box-shadow:0 12px 40px #0003;display:flex;flex-direction:column;overflow:hidden}
.konsul-panel[hidden],.konsul-saran[hidden]{display:none}
.konsul-panel header{display:flex;align-items:center;gap:6px;padding:10px 12px;background:var(--sisi);color:#fff}
.konsul-panel header div{margin-right:auto;line-height:1.25}.konsul-panel header small{display:block;color:#b9b2a4;font-size:11.5px}
.konsul-panel header button{background:transparent;border:1px solid #4a443b;color:#e9e4d8;font-weight:500;font-size:12.5px;padding:4px 9px}
.konsul-isi{flex:1;overflow-y:auto;padding:12px;display:flex;flex-direction:column;gap:8px;background:#faf8f3}
.konsul-saran{display:grid;gap:7px}.konsul-saran p{margin:0 0 3px}
.konsul-saran button{background:#fff;border-color:var(--garis);font-weight:500;font-size:13.5px;text-align:left}
.konsul-pesan{max-width:88%;padding:8px 11px;border-radius:11px;white-space:pre-wrap;overflow-wrap:anywhere;font-size:14px}
.konsul-pesan.saya{align-self:flex-end;background:#fff0b8}
.konsul-pesan.ai{align-self:flex-start;background:#fff;border:1px solid var(--garis)}
.konsul-pesan.tunggu{color:var(--redup);font-style:italic}
.konsul-pesan.galat{align-self:stretch;max-width:none;background:#fdecea;color:var(--awas)}
.konsul-panel form{display:flex;gap:8px;padding:10px;border-top:1px solid var(--garis);align-items:flex-end}
.konsul-panel textarea{min-height:0;resize:none;flex:1}
.konsul-panel button:disabled{opacity:.5;cursor:default}
.staf{position:sticky;top:0;z-index:5;display:flex;gap:10px;align-items:center;flex-wrap:wrap;background:var(--sisi);color:#fff;padding:10px 14px}
.staf nav{display:flex;gap:4px;margin-right:auto}.staf nav a{color:#e9e4d8;padding:9px 14px;border-radius:9px;font-weight:700}
.staf nav a[aria-current]{background:var(--kuning);color:#1d1b17}.staf button{background:transparent;border:1px solid #4a443b;color:#e9e4d8}
.kabar{background:#e8f1fc;border:1px solid #bcd3f0;border-radius:10px;padding:9px 14px;white-space:pre-wrap}
.tiket-baris{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:12px;margin-bottom:18px}
.tiket{background:var(--kartu);border:1px solid var(--garis);border-radius:14px;padding:12px 14px}
.tiket header{display:flex;justify-content:space-between;font-size:22px;font-weight:800}
.tiket p{margin:4px 0}.tiket ul{margin:6px 0 10px;padding-left:0;list-style:none;font-size:17px}
button.besar{width:100%;padding:13px;font-size:16px}
.total{font-size:20px;font-weight:800;margin:6px 0}
.yakin{margin:6px 0}.yakin summary{font-size:14px;padding:8px 0}
.yakin.utama summary{background:var(--kuning);color:#1d1b17;font-weight:700;border-radius:9px;text-align:center;padding:11px;list-style:none;font-size:16px}
.yakin form{margin-top:6px}
.jual{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:16px;align-items:start}
.menu-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:8px;margin-bottom:16px}
.menu-item{background:#fff;border-color:var(--garis);text-align:left;display:flex;flex-direction:column;gap:3px;min-height:72px}
.menu-item small{color:var(--redup);font-weight:500}.menu-item:disabled{opacity:.45}
.kartu.nota{position:sticky;top:76px;margin:0;grid-column:auto;max-height:calc(100vh - 92px);overflow-y:auto}.nota ul{list-style:none;margin:0;padding:0}
.nota li{display:flex;justify-content:space-between;gap:8px;align-items:center;padding:6px 0;border-bottom:1px solid var(--garis)}
.atur{display:flex;gap:8px;align-items:center;flex:none}.atur button{width:38px;height:38px;padding:0;font-size:18px}
.nota input[name=nama]{width:100%}.nota button:disabled{opacity:.45;cursor:default}
.pilih{position:fixed;inset:0;background:#0007;display:grid;place-items:center;padding:16px;z-index:20}.pilih[hidden]{display:none}
.pilih .kartu{width:min(420px,100%);margin:0}.pilih .baris button{padding:14px 20px;font-size:16px}
.tengah{max-width:420px;margin:0 auto;text-align:center}.qr-besar{width:100%;max-width:340px}
.saklar{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:7px 0;border-bottom:1px solid var(--garis)}
.saklar button{min-width:92px}.saklar button.ada{background:#e9f6ed;border-color:var(--baik);color:var(--baik)}
.saklar button.habis{background:var(--awas);border-color:var(--awas);color:#fff}
.hitung{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:6px 0;margin:0;border-bottom:1px solid var(--garis);color:var(--tinta);font-size:14.5px}
.hitung small{color:var(--redup)}label.hitung input{width:110px;flex:none;margin:0;text-align:right}
.resep-baris{display:flex;gap:8px;margin-bottom:6px;max-width:460px}.resep-baris select{flex:1;min-width:0}.resep-baris input{width:100px;flex:none}
@media (max-width:820px){.jual{grid-template-columns:1fr}.kartu.nota{top:auto;bottom:0;max-height:55vh;box-shadow:0 -6px 18px #0002}}
@media (max-width:980px){.k8,.k6,.k4{grid-column:span 12}}
@media (max-width:760px){
.bingkai{display:block}
.sisi{position:static;height:auto;flex-direction:row;overflow-x:auto;padding:10px;align-items:center}
.merek{margin:0 8px 0 0;white-space:nowrap}.merek small{display:none}
.sisi a{white-space:nowrap}.sisi form{margin:0 0 0 auto}
.isi{padding:14px 12px 84px}.konsul{right:12px;bottom:12px}.bubble{max-width:90%}.waktu-baris li{grid-template-columns:1fr}
}
`;
