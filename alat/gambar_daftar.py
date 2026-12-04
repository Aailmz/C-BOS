"""Menyusun satu gambar per daftar menu (foto + nama + harga) dari data/menu.json.

Jalankan ulang setiap kali harga, nama, atau foto berubah:  python alat/gambar_daftar.py
Butuh Pillow (pip install pillow). Foto per menu ada di data/gambar/item/.
Gambar tidak diberi nomor: nomor pilihan ada di teks chat, karena bergeser kalau ada menu yang habis.
"""
import io
import json
import os
import textwrap

from PIL import Image, ImageDraw, ImageFont

DATA = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data')
SEL, FOTO, TINGGI_TEKS, KOLOM = 320, 300, 92, 3


def huruf(ukuran, tebal=False):
    for nama in (['arialbd.ttf', 'DejaVuSans-Bold.ttf'] if tebal else ['arial.ttf', 'DejaVuSans.ttf']):
        try:
            return ImageFont.truetype(nama, ukuran)
        except OSError:
            continue
    return ImageFont.load_default()


def main():
    menu = json.load(io.open(os.path.join(DATA, 'menu.json'), encoding='utf-8'))
    for kunci, tujuan in menu.get('gambar_daftar', {}).items():
        item = [m for m in menu['item'] if kunci in (m.get('grup'), m['kategori']) and m.get('gambar')]
        # Ringkasan Paket / Ala Carte: satu foto per kelompok, dengan harga termurahnya
        if kunci in ('paket', 'alacarte'):
            wakil = []
            for grup in dict.fromkeys(m['grup'] for m in menu['item'] if m['kategori'] == kunci and m.get('grup')):
                anggota = [m for m in menu['item'] if m.get('grup') == grup]
                berfoto = [m for m in anggota if m.get('gambar')]
                if berfoto:
                    wakil.append(dict(berfoto[0], nama=grup, harga=min(m['harga'] for m in anggota), mulai=True))
            item = wakil
        if not item:
            print('lewati', kunci, '(tidak ada foto)')
            continue
        kolom = min(KOLOM, len(item))
        baris = (len(item) + kolom - 1) // kolom
        kanvas = Image.new('RGB', (kolom * SEL, baris * (SEL + TINGGI_TEKS)), 'white')
        gambar = ImageDraw.Draw(kanvas)
        for i, m in enumerate(item):
            x, y = (i % kolom) * SEL, (i // kolom) * (SEL + TINGGI_TEKS)
            foto = Image.open(os.path.join(DATA, 'gambar', m['gambar'])).convert('RGB').resize((FOTO, FOTO))
            kanvas.paste(foto, (x + (SEL - FOTO) // 2, y + 10))
            teks_y = y + FOTO + 18
            for potong in textwrap.wrap(m['nama'], 26)[:2]:
                gambar.text((x + 10, teks_y), potong, fill='black', font=huruf(22, True))
                teks_y += 27
            harga = ('mulai ' if m.get('mulai') else '') + 'Rp{:,}'.format(m['harga']).replace(',', '.')
            gambar.text((x + 10, teks_y + 2), harga, fill=(90, 90, 90), font=huruf(22))
        berkas = os.path.join(DATA, 'gambar', tujuan)
        os.makedirs(os.path.dirname(berkas), exist_ok=True)
        kanvas.save(berkas, quality=88)
        print(tujuan, len(item), 'menu')


if __name__ == '__main__':
    main()
