# Ružomberok MHD – simulátor a riaditeľ dopravy

3D hra v prehliadači: reálna mapa Ružomberka 1 : 1, všetky zastávky a linky MHD podľa cestovného
poriadku (imhd.sk, platný od 13. 12. 2026), jazdenie autobusmi Mercedes-Benz Citaro C2 a
Iveco Streetway 12M s kabínou a režim riaditeľa dopravy (zastávky, prístrešky, zálivy, buspruhy,
linky, intervaly, grafikon).

## Spustenie

Hra sa najprv raz zostaví (zostavený `build/game.js` nie je v repozitári, treba Node.js 18+):

```bash
npm install
npm run build
```

Potom otvor `index.html` v aktuálnom Chrome, Edge alebo Firefoxe (dvojklik – server netreba).
Hra potrebuje WebGL; na integrovanej grafike zvoľ v Nastaveniach kvalitu „Nízka“.

## Ovládanie (jazda)

| Kláves | Funkcia | Kláves | Funkcia |
|---|---|---|---|
| W / ↑ | plyn | S / ↓ / medzera | brzda (Shift = naplno) |
| A D / ← → | riadenie | X | retardér |
| 1 2 3 / 0 | dvere / všetky dvere | Q / E | smerovky |
| H | výstražné svetlá | L | svetlá |
| P | parkovacia brzda | G / B / V | D / N / R |
| K | kneeling | C | kabína / pohľad zvonku |
| M | mapa riaditeľa | F1 | pomoc |

Myšou sa dá rozhliadať (ťahanie) a stláčať tlačidlá v kabíne. Funguje aj gamepad (ľavá páčka, RT, LT).

## Vývoj

```bash
npm install
npm run build        # build/game.js (minifikovaný)
node tools/build.mjs --dev --watch
npm test             # unit testy (geo, cestná sieť, linky, fyzika, jazdné pruhy)
```

Dáta (`data/ruzomberok-data.js`) generuje `tools/build_data.py` z `raw/`
(Overture Maps / OpenStreetMap, výšky Terrarium, cestovné poriadky imhd.sk).
Zdrojové extrakty `raw/geo/` a `raw/tiles/` nie sú v repozitári; stiahne ich `tools/fetch_overture.py`
a `tools/build_data.py`. Hotové dáta v `data/` stačia na hru aj vývoj.

## Zdroje dát

© OpenStreetMap contributors (ODbL) cez Overture Maps Foundation; výškový model Mapzen Terrarium
(AWS Open Data: EU-DEM, SRTM); linky a cestovné poriadky imhd.sk.
