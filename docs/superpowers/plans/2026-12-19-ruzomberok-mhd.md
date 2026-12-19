# Ružomberok MHD – 3D simulátor a režim riaditeľa dopravy – implementačný plán

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Prehliadačová 3D hra (otvorí sa `index.html`, aj cez `file://`) s reálnou mapou Ružomberka 1:1, jazdou v autobusoch Mercedes-Benz Citaro C2 a Iveco Streetway 12M z kokpitu a s režimom riaditeľa dopravy (zastávky, linky, grafikon).

**Architecture:** Pythonový dátový pipeline (`tools/build_data.py`) zmení OSM/Overture extrakty, výškový model Terrarium a cestovné poriadky z imhd.sk na `data/ruzomberok-data.js` (`window.RK_DATA`). Herný kód sú ES moduly v `src/`. esbuild ich zbalí do jedného IIFE `build/game.js`, takže netreba server. Simulácia (graf ciest, linky, grafikony, AI) sa nestará o vykresľovanie. Svet sa delí na 500 m chunky so zlúčenými geometriami (frustum culling a vzdialenostný LOD).

**Tech Stack:** three.js r187, esbuild 0.28, node:test na testy čistej logiky, Python 3 (pyarrow, shapely, numpy, Pillow) na dáta.

**Spec:** Zadanie používateľa (KROK 1–4) v konverzácii a výskumné poznámky v `research_notes/Ružomberok MHD a autobusy/`.

## Global Constraints
- Spúšťa sa dvojklikom na `index.html`: žiadne ES moduly v HTML, žiadny fetch lokálnych súborov, žiadne CDN.
- Mierka 1:1 v metroch. Os x = východ, z = juh, y = výška n. m. mínus `terrain.base`.
- Citaro C2 12 m: L 12 135, W 2 550, H 3 120 (s klímou), rázvor 5 900, predný previs 2 805, zadný 3 430, pneu 275/70 R22.5 (Ø 956 mm), dvere 1 250 mm, otáčací kruh 22 970 mm, OM 936 220 kW.
- Iveco Streetway 12M: L 12 000, W 2 540, H 3 245, rázvor 5 900, predný previs 2 700, zadný 3 400, 3 dvere × 1 200 mm, podlaha 330 mm, FPT Cursor 9 228 kW, Voith, polomer otáčania 9,2 m (obrubník).
- Linky a zastávky v predvolenom stave = reálne dáta imhd.sk (linky 1, 2, 3, 4, 6, 7, platnosť od 13.12.2026).
- Všetok text v UI je po slovensky.
- Žiadne „TODO“, žiadne zástupné funkcie.

## Review Focus
1. Linka, ktorej dve po sebe idúce zastávky nemajú cestu v grafe → editor zobrazí chybu a nespadne (test `route unreachable` v roadGraph).
2. Klik do mapy mimo cesty → nová zastávka sa prichytí k najbližšej zjazdnej ceste do 60 m, inak hláška (test `snap far away` v network).
3. Jazda mimo cesty a mimo dát (okraj mapy) → autobus sa zastaví na hranici, nespadne pod terén (test `heightAt clamps` v geo).
4. Spoj bez odchodov (interval 0 alebo prvý odchod > posledný) → grafikon je prázdny a nič nehádže (test `empty timetable`).
5. Prepnutie do kokpitu počas otvorených dverí alebo zatiahnutej ručnej brzdy → stav sa zachová a fyzika nepohne autobusom (test `parking brake holds` v busPhysics).

---

### Task 1: Jadro – geo, terén, graf ciest
**Files:** `src/core/geo.js`, `src/sim/roadGraph.js`, `tests/geo.test.mjs`, `tests/roadGraph.test.mjs`
**Interfaces – Produces:** `createGeo(data) -> {heightAt(x,z):number, toLocal(lat,lon):{x,z}, toLatLon(x,z), bounds}`; `createRoadGraph(data, geo) -> {edges, nodes, nearestEdge(x,z,maxDist,{drivable}) -> {edge, t, dist, x, z, side}, route(fromSnap, toSnap) -> {points:[{x,z}], edges, length} | null, lanePath(route, offset) }`.
- [ ] Testy: `heightAt` vráti 494±8 m (base-relatívne + base) pri Mestskom úrade; mimo bbox upne na okraj. `route` Železničná stanica → Klačno existuje, dĺžka 2–6 km; jednosmerky sa rešpektujú; nedosiahnuteľný cieľ vráti `null`.
- [ ] Implementácia: A* nad orientovaným grafom (obojsmerné hrany okrem `o`), mriežkový index 50 m na `nearestEdge`.

### Task 2: Sieť MHD – zastávky, linky, grafikony
**Files:** `src/sim/network.js`, `tests/network.test.mjs`
**Interfaces – Produces:** `createNetwork(data, graph) -> {stops, lines, addStop(x,z,name), moveStop(id,x,z), removeStop(id), buildLine(def) -> line, timetable(line, dirIx) -> trips[{dep, times[]}], serialize(), load(json)}`; `scheduleDelay(trip, stopIx, nowSec) -> seconds`.
- [ ] Testy: predvolené linky majú 6 čísiel; linka 1 má 32 zastávok a prvý odchod 5:01; interval 15 min od 6:00 do 8:00 → 9 spojov; prázdny grafikon pri zlom rozsahu; prichytenie zastávky ďaleko od cesty vráti chybu.

### Task 3: Fyzika autobusu
**Files:** `src/vehicles/busSpecs.js`, `src/vehicles/busPhysics.js`, `tests/busPhysics.test.mjs`
**Interfaces – Produces:** `BUS_SPECS.citaro|streetway`; `class BusPhysics {constructor(spec); step(dt, controls{throttle,brake,steer,retarder,gear:'D'|'N'|'R',parkingBrake,doorsOpen,kneel}); speed, rpm, gear, airPressure[2], steerAngle, pitch, roll, pos, heading}`.
- [ ] Testy: 0→50 km/h za 12–20 s; brzdná dráha z 50 km/h je 12–25 m; minimálny polomer otáčania 9–12 m; ručná brzda drží na 8 % svahu; pri otvorených dverách nejde rozbehnúť (dverová brzda).

### Task 4: 3D svet
**Files:** `src/world/{chunks,terrain,groundTexture,roads,buildings,vegetation,props,water,sky}.js`
- [ ] Chunky 500 m, zlúčené geometrie, zdieľané materiály, `frustumCulled`, viditeľnosť podľa vzdialenosti. Overenie: screenshot z Playwrightu ukazuje cesty, budovy a terén, konzola je bez chýb.

### Task 5: Modely autobusov, kokpit, prístroje, transparenty
**Files:** `src/vehicles/{busModel,cockpit,instruments,destinationSign,mirrors}.js`
- [ ] Procedurálne modely podľa rozmerov, natáčanie kolies, smerovky, svetlá, dvere, LED transparent, volant, pedále, tlačidlá, zrkadlá cez render target, canvasové prístroje (tachometer, otáčkomer, tlak vzduchu, IBIS so zastávkou a meškaním v sekundách). Overenie screenshotmi exteriéru a kokpitu.

### Task 6: Simulácia – AI autobusy, cestujúci, premávka
**Files:** `src/sim/{simulation,traffic,passengers}.js`, `src/vehicles/bus.js`
- [ ] AI autobusy jazdia spoje podľa grafikonu. Cestujúci čakajú na zastávkach a nastupujú pri otvorených dverách. Autá jazdia po grafe a zastavujú za vozidlom vpredu. Overenie testom v Playwrighte: po 60 s simulácie je aspoň 1 autobus v pohybe.

### Task 7: Režim riaditeľa a UI
**Files:** `src/ui/{hud,director,timetableView,menu}.js`, `src/ui/styles.css`, `src/main.js`, `index.html`
- [ ] Pohľad zhora, pridanie/presun/odstránenie zastávky, prístrešky, bus pruhy, editor linky (klikanie zastávok), interval, prvý a posledný odchod, typ vozidla, tabuľka grafikonu, výber autobusu a „Sadnúť za volant“. Ukladanie do localStorage. Overenie scenárom v Playwrighte.

### Task 8: Výkon a overenie
- [ ] Meranie FPS v Playwrighte (headless SwiftShader slúži len ako dolná hranica), počet draw callov pod 600, nula chýb v konzole, code review.
