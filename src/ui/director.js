// Director mode: top-down map camera over the live 3D city, tools for stops and
// infrastructure, line editor, stop/bus details and network statistics.
import * as THREE from 'three';
import { h, clear, badge, fmtDelay, delayClass } from './dom.js';
import { createMapOverlay } from './mapOverlay.js';
import { createLineEditor } from './lineEditor.js';
import { openGrafikon, openStopTimetable } from './timetableView.js';
import { fmtTime } from '../sim/network.js';
import { demandFactor } from '../sim/passengers.js';

export const COSTS = { stop: 2500, move: 1200, shelter: 14000, bay: 38000, busLanePerM: 95 };

const TOOLS = [
  ['select', '👆', 'Výber a jazda', '1'],
  ['stop', '📍', 'Nová zastávka', '2'],
  ['move', '✥', 'Presunúť zastávku', '3'],
  ['shelter', '🏠', 'Prístrešok', '4'],
  ['bay', '⤵', 'Zastávkový záliv', '5'],
  ['buslane', '🟥', 'Buspruh', '6'],
];

const TOOL_HINT = {
  select: 'Klikni na zastávku alebo autobus. Ťahaním posúvaš mapu, pravým tlačidlom otáčaš, kolieskom približuješ.',
  stop: 'Klikni vedľa cesty – vznikne nová zastávka (do 60 m od cesty). Cena označníka 2 500 €.',
  move: 'Chyť zastávku a potiahni ju na nové miesto. Linky sa automaticky preplánujú.',
  shelter: 'Klikni na zastávku – postaví/odstráni prístrešok (14 000 €). Prístrešok zvyšuje atraktivitu.',
  bay: 'Klikni na zastávku – zastávkový záliv (38 000 €), autobus nebrzdí premávku.',
  buslane: 'Klikni na úsek cesty – vyhradený jazdný pruh pre autobusy (95 €/m). Autobusy na ňom jazdia plynulejšie.',
};

export function createDirector({ renderer, camera, geo, graph, network, sim, world, uiRoot, scene, toast, onDrive }) {
  const overlay = createMapOverlay(scene, { geo, graph, network });
  const cam = { tx: 300, tz: -150, D: 1400, yaw: 0, pitch: 0.95 };
  let active = false;
  let tool = 'select';
  let selection = null; // {type:'stop'|'bus', id}
  let follow = null;
  let invest = 0;
  let tab = 'lines';
  const keys = new Set();

  // ------------------------------------------------------------ DOM
  const toolBtns = TOOLS.map(([id, ico, label, key]) => h('button.btn', { onclick: () => setTool(id), title: TOOL_HINT[id] }, h('span', ico), h('span', label), h('span.k', key)));
  const hint = h('div.small.muted', { style: { maxWidth: '176px', padding: '4px 4px 2px' } });
  const tools = h('div.tools.hidden', toolBtns, h('div.sep'), hint);
  const tabBtns = { lines: h('button', { onclick: () => setTab('lines') }, 'Linky'), detail: h('button', { onclick: () => setTab('detail') }, 'Detail'), net: h('button', { onclick: () => setTab('net') }, 'Sieť') };
  const pbody = h('div.pbody');
  const panel = h('div.panel.hidden', h('div.tabs', Object.values(tabBtns)), pbody);
  const markers = h('div.markers.hidden');
  uiRoot.append(markers, tools, panel);

  const lineEditor = createLineEditor({
    network, overlay, toast,
    openGraf: (id) => openGrafikon(uiRoot, { network, sim, lineId: id }),
    onFocusLine: (line) => focusLine(line),
  });

  function setTool(id) {
    tool = id;
    toolBtns.forEach((b, i) => b.classList.toggle('active', TOOLS[i][0] === id));
    hint.textContent = TOOL_HINT[id];
    renderer.domElement.style.cursor = id === 'select' ? 'grab' : id === 'move' ? 'move' : 'crosshair';
  }

  function setTab(t) {
    tab = t;
    for (const [k, b] of Object.entries(tabBtns)) b.classList.toggle('on', k === t);
    renderPanel();
  }

  function renderPanel() {
    clear(pbody);
    if (tab === 'lines') pbody.appendChild(lineEditor.el);
    else if (tab === 'detail') renderDetail();
    else renderNet();
  }

  // ------------------------------------------------------------ detail views
  function renderDetail() {
    if (!selection) { pbody.append(h('div.muted', 'Vyber zastávku alebo autobus na mape.')); return; }
    if (selection.type === 'stop') renderStop(network.stops.get(selection.id));
    else renderBus(sim.busById(selection.id));
  }

  function nextDepartures(stop, n = 8) {
    const now = sim.clock.t;
    const out = [];
    for (const line of network.linesAtStop(stop.id)) {
      line.dirs.forEach((d) => {
        d.stopIds.forEach((id, i) => {
          if (id !== stop.id || i === d.stopIds.length - 1) return;
          for (const t of d.trips) if (t.times[i] >= now - 30) out.push({ t: t.times[i], line, dest: d.dest });
        });
      });
    }
    return out.sort((a, b) => a.t - b.t).slice(0, n);
  }

  function renderStop(st) {
    if (!st) { selection = null; renderDetail(); return; }
    const lines = network.linesAtStop(st.id);
    const perHour = Math.max(1.5, Math.min(70, st.demand / 9000)) * demandFactor(sim.clock.t);
    pbody.append(
      h('h3', '🚏 Zastávka'),
      h('input.inp', { value: st.name, style: { width: '100%', fontSize: '15px' }, onchange: (e) => { network.renameStop(st.id, e.target.value.trim() || st.name); toast('Zastávka premenovaná.', 'ok'); } }),
      h('div.row.wrap', { style: { margin: '8px 0' } }, lines.length ? lines.map((l) => badge(l.number, l.color)) : h('span.muted', 'Žiadna linka – pridaj ju v editore liniek.')),
      h('div.kv',
        h('span.k', 'Čaká'), h('span', `${Math.floor(st.waiting || 0)} cestujúcich`),
        h('span.k', 'Dopyt teraz'), h('span', `≈ ${perHour.toFixed(1)} os./h`),
        h('span.k', 'Spádová oblasť'), h('span', `${Math.round(st.demand / 1000)} tis. m³ zástavby`),
        h('span.k', 'Pôvod'), h('span', st.custom ? 'nová (tvoja)' : st.osm ? 'reálna (OSM)' : 'odhadnutá poloha'),
        h('span.k', 'Súradnice'), h('span', st.lat ? `${st.lat.toFixed(5)}, ${st.lon.toFixed(5)}` : `${Math.round(st.x)}, ${Math.round(st.z)} m`)),
      h('h4', 'Vybavenie'),
      h('div.row.wrap',
        h('button.btn' + (st.shelter ? '.active' : ''), { onclick: () => toggleInfra(st, 'shelter') }, st.shelter ? '🏠 Prístrešok ✓' : '🏠 Postaviť prístrešok'),
        h('button.btn' + (st.bay ? '.active' : ''), { onclick: () => toggleInfra(st, 'bay') }, st.bay ? '⤵ Záliv ✓' : '⤵ Zastávkový záliv')),
      h('h4', 'Najbližšie odchody'),
      h('div.list', nextDepartures(st).map((d) => h('div.row', badge(d.line.number, d.line.color), h('span.grow', d.dest), h('b', fmtTime(d.t))))),
      h('div.row.wrap', { style: { marginTop: '10px' } },
        h('button.btn', { onclick: () => openStopTimetable(uiRoot, { network, stop: st }) }, '🗒 Cestovný poriadok'),
        h('button.btn', { onclick: () => { cam.tx = st.x; cam.tz = st.z; cam.D = Math.min(cam.D, 320); } }, '⌖ Priblížiť'),
        h('button.btn.danger', { onclick: () => deleteStop(st) }, '🗑 Zrušiť')));
  }

  function renderBus(b) {
    if (!b) { selection = null; renderDetail(); return; }
    const i = b.info(sim.clock.t);
    pbody.append(
      h('h3', '🚌 Autobus ', h('span.muted', b.plate)),
      h('div.row', { style: { marginBottom: '8px' } }, b.line ? badge(b.line.number, b.line.color) : null, h('b', b.line ? `→ ${i.dest}` : 'Voľná jazda')),
      h('div.kv',
        h('span.k', 'Vozidlo'), h('span', b.spec.name),
        h('span.k', 'Spoj'), h('span', b.trip ? `odchod ${i.tripDep}` : '—'),
        h('span.k', 'Ďalšia zastávka'), h('span', i.next ? `${i.next} (${i.nextTime})` : '—'),
        h('span.k', 'Odchýlka'), h('span.delay.' + delayClass(i.delay), b.line ? fmtDelay(i.delay) : '—'),
        h('span.k', 'Rýchlosť'), h('span', `${Math.round(i.speed)} km/h`),
        h('span.k', 'Cestujúci'), h('span', `${i.passengers} / ${b.spec.capacity}`),
        h('span.k', 'Stav'), h('span', { driving: 'jazda', dwell: 'na zastávke', arriving: 'príchod', closing: 'zatvára dvere', finished: 'koniec spoja', idle: 'čaká' }[i.state] || i.state)),
      h('div.row.wrap', { style: { marginTop: '12px' } },
        h('button.btn.primary', { onclick: () => onDrive(b) }, '🎮 Sadnúť za volant'),
        h('button.btn' + (follow === b.id ? '.active' : ''), { onclick: () => { follow = follow === b.id ? null : b.id; renderPanel(); } }, '🎥 Sledovať'),
        b.line ? h('button.btn', { onclick: () => openGrafikon(uiRoot, { network, sim, lineId: b.line.id }) }, '📈 Grafikon') : null));
  }

  function renderNet() {
    let trips = 0, km = 0, cost = 0, veh = 0;
    for (const l of network.lines) { const s = network.lineStats(l); trips += s.trips; km += s.dailyKm; cost += s.costEur; veh += s.vehiclesNeeded; }
    const running = [...sim.buses.values()].filter((b) => b.line);
    const avgDelay = running.length ? running.reduce((a, b) => a + Math.max(0, b.delay), 0) / running.length : 0;
    const st = sim.passengers.stats;
    const lanesM = network.busLaneEdges().reduce((a, id) => a + graph.edges[id].len, 0);
    pbody.append(
      h('h3', 'Sieť MHD Ružomberok'),
      h('div.kv',
        h('span.k', 'Linky'), h('span', network.lines.length),
        h('span.k', 'Zastávky (nástupištia)'), h('span', network.stops.size),
        h('span.k', 'Spoje za deň'), h('span', trips),
        h('span.k', 'Potrebné vozidlá'), h('span', veh),
        h('span.k', 'Dopravný výkon'), h('span', `${Math.round(km).toLocaleString('sk-SK')} km / deň`),
        h('span.k', 'Prevádzkové náklady'), h('span', `${Math.round(cost).toLocaleString('sk-SK')} € / deň`),
        h('span.k', 'Buspruhy'), h('span', `${(lanesM / 1000).toFixed(2)} km`),
        h('span.k', 'Investície'), h('span', `${invest.toLocaleString('sk-SK')} €`)),
      h('h4', 'Prevádzka teraz'),
      h('div.kv',
        h('span.k', 'Autobusy na trase'), h('span', running.length),
        h('span.k', 'Priemerné meškanie'), h('span', `${Math.round(avgDelay)} s`),
        h('span.k', 'Nastúpili / vystúpili'), h('span', `${st.boarded} / ${st.alighted}`),
        h('span.k', 'Neodvezení (plný bus)'), h('span', st.missed)),
      h('h4', 'Uloženie'),
      h('div.row.wrap',
        h('button.btn', { onclick: exportJson }, '⭳ Export'),
        h('button.btn', { onclick: importJson }, '⭱ Import'),
        h('button.btn.danger', { onclick: resetNetwork }, '⟲ Reálna sieť')),
      h('div.small.muted', { style: { marginTop: '8px' } }, 'Zmeny sa automaticky ukladajú v prehliadači.'));
  }

  function exportJson() {
    const blob = new Blob([network.serialize()], { type: 'application/json' });
    const a = h('a', { href: URL.createObjectURL(blob), download: 'ruzomberok-mhd-siet.json' });
    document.body.appendChild(a); a.click(); a.remove();
  }
  function importJson() {
    const inp = h('input', { type: 'file', accept: '.json,application/json', onchange: async () => {
      const f = inp.files[0]; if (!f) return;
      try { if (network.load(await f.text())) toast('Sieť načítaná.', 'ok'); else toast('Súbor nie je uložená sieť.', 'error'); } catch (err) { toast('Súbor sa nedá načítať: ' + err.message, 'error'); }
    } });
    inp.click();
  }
  function resetNetwork() {
    if (!confirm('Obnoviť reálnu sieť MHD Ružomberok? Tvoje zmeny sa stratia.')) return;
    localStorage.removeItem('rk-mhd-save-v1');
    location.reload();
  }

  function toggleInfra(st, key) {
    const on = !st[key];
    network.setStopInfra(st.id, { [key]: on });
    if (on) invest += COSTS[key];
    toast(`${st.name}: ${key === 'shelter' ? 'prístrešok' : 'záliv'} ${on ? 'postavený' : 'odstránený'}${on ? ` (−${COSTS[key].toLocaleString('sk-SK')} €)` : ''}.`, on ? 'ok' : 'warn');
    if (tab === 'detail') renderPanel();
  }

  function deleteStop(st) {
    const r = network.removeStop(st.id);
    if (r.error) { toast(r.error, 'error'); return; }
    toast(`Zastávka ${st.name} zrušená.`, 'warn');
    selection = null; overlay.select({ stop: null });
    renderPanel();
  }

  function select(sel) {
    selection = sel;
    overlay.select({ stop: sel && sel.type === 'stop' ? sel.id : null });
    setTab('detail');
  }

  function focusLine(line) {
    const pts = line.dirs.flatMap((d) => d.route.points);
    if (!pts.length) return;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const p of pts) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); }
    cam.tx = (x0 + x1) / 2; cam.tz = (z0 + z1) / 2;
    cam.D = Math.max(400, Math.max(x1 - x0, z1 - z0) * 1.25);
  }

  // ------------------------------------------------------------ picking
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  function groundAt(cx, cy) {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const o = raycaster.ray.origin, d = raycaster.ray.direction;
    let prevT = 0, t = 0;
    for (let i = 0; i < 4000; i++) {
      t += Math.max(1.5, t * 0.004);
      const x = o.x + d.x * t, z = o.z + d.z * t, y = o.y + d.y * t;
      if (y <= geo.heightAt(x, z)) {
        let a = prevT, b = t;
        for (let k = 0; k < 20; k++) {
          const m = (a + b) / 2;
          if (o.y + d.y * m <= geo.heightAt(o.x + d.x * m, o.z + d.z * m)) b = m; else a = m;
        }
        return { x: o.x + d.x * b, z: o.z + d.z * b };
      }
      prevT = t;
      if (t > 40000) break;
    }
    return null;
  }

  const proj = new THREE.Vector3();
  function toScreen(x, y, z) {
    proj.set(x, y, z).project(camera);
    if (proj.z > 1 || proj.z < -1) return null;
    const r = renderer.domElement.getBoundingClientRect();
    return { x: (proj.x + 1) / 2 * r.width + r.left, y: (1 - proj.y) / 2 * r.height + r.top };
  }

  function stopAtScreen(cx, cy, radius = 14) {
    let best = null, bd = radius;
    for (const s of network.stops.values()) {
      const p = toScreen(s.snap.x, geo.heightAt(s.snap.x, s.snap.z) + 4, s.snap.z);
      if (!p) continue;
      const d = Math.hypot(p.x - cx, p.y - cy);
      if (d < bd) { bd = d; best = s; }
    }
    return best;
  }

  // ------------------------------------------------------------ pointer interaction
  const el = renderer.domElement;
  let drag = null;
  el.addEventListener('pointerdown', (e) => {
    if (!active) return;
    const stop = tool === 'move' && e.button === 0 ? stopAtScreen(e.clientX, e.clientY) : null;
    drag = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, button: e.button, moved: 0, stop };
    el.setPointerCapture(e.pointerId);
  });
  el.addEventListener('pointermove', (e) => {
    if (!active || !drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag.x = e.clientX; drag.y = e.clientY;
    drag.moved += Math.abs(dx) + Math.abs(dy);
    if (drag.stop) { moveGhost(e.clientX, e.clientY); return; }
    if (drag.button === 2 || e.shiftKey) {
      cam.yaw -= dx * 0.005;
      cam.pitch = Math.max(0.35, Math.min(1.45, cam.pitch + dy * 0.004));
    } else {
      follow = null;
      const k = (2 * cam.D * Math.tan((camera.fov * Math.PI) / 360)) / el.clientHeight;
      const rx = Math.cos(cam.yaw), rz = -Math.sin(cam.yaw);
      const fx = -Math.sin(cam.yaw), fz = -Math.cos(cam.yaw);
      const ky = k / Math.max(0.4, Math.sin(cam.pitch));
      cam.tx += -rx * dx * k + fx * dy * ky;
      cam.tz += -rz * dx * k + fz * dy * ky;
    }
  });
  el.addEventListener('pointerup', (e) => {
    if (!active || !drag) return;
    const d = drag;
    drag = null;
    if (d.stop) {
      ghost.classList.add('hidden');
      if (d.moved > 4) {
        const g = groundAt(e.clientX, e.clientY);
        if (g) {
          const r = network.moveStop(d.stop.id, g.x, g.z);
          if (r.error) toast(r.error, 'error');
          else { invest += COSTS.move; toast(`Zastávka ${d.stop.name} presunutá (−${COSTS.move.toLocaleString('sk-SK')} €).`, 'ok'); }
        }
      }
      return;
    }
    if (d.moved < 6 && d.button === 0) click(e.clientX, e.clientY);
  });
  el.addEventListener('wheel', (e) => {
    if (!active) return;
    e.preventDefault();
    const g = groundAt(e.clientX, e.clientY);
    const k = Math.exp(e.deltaY * 0.0012);
    const nD = Math.max(45, Math.min(9000, cam.D * k));
    if (g && !follow) { const f = 1 - nD / cam.D; cam.tx += (g.x - cam.tx) * f; cam.tz += (g.z - cam.tz) * f; }
    cam.D = nD;
  }, { passive: false });

  const ghost = h('div.mk-stop.hidden', { style: { transform: 'translate(-50%,-50%)', fontSize: '22px' } }, '📍');
  markers.appendChild(ghost);
  function moveGhost(x, y) { ghost.classList.remove('hidden'); ghost.style.left = `${x}px`; ghost.style.top = `${y}px`; }

  function click(cx, cy) {
    if (tool === 'select') {
      const st = stopAtScreen(cx, cy);
      if (st && lineEditor.editing) { lineEditor.onStopClick(st); setTab('lines'); return; }
      if (st) { select({ type: 'stop', id: st.id }); return; }
      return;
    }
    if (tool === 'shelter' || tool === 'bay') {
      const st = stopAtScreen(cx, cy, 18);
      if (st) { toggleInfra(st, tool); select({ type: 'stop', id: st.id }); }
      else toast('Klikni na zastávku.', 'warn');
      return;
    }
    const g = groundAt(cx, cy);
    if (!g) return;
    if (tool === 'stop') {
      const st = network.addStop(g.x, g.z);
      if (st.error) { toast(st.error, 'error'); return; }
      invest += COSTS.stop;
      toast(`Nová zastávka vytvorená (−${COSTS.stop.toLocaleString('sk-SK')} €). Premenuj ju v detaile.`, 'ok');
      select({ type: 'stop', id: st.id });
      if (lineEditor.editing) lineEditor.onStopClick(st);
    } else if (tool === 'buslane') {
      const ne = graph.nearestEdge(g.x, g.z, 15);
      if (!ne) { toast('Tu nie je cesta.', 'warn'); return; }
      const e = graph.edges[ne.edge];
      const on = !e.busLane;
      network.setBusLane(e.id, on);
      const cost = Math.round(e.len * COSTS.busLanePerM);
      if (on) invest += cost;
      toast(`${e.name || 'Úsek cesty'} (${Math.round(e.len)} m): buspruh ${on ? `zriadený (−${cost.toLocaleString('sk-SK')} €)` : 'zrušený'}.`, on ? 'ok' : 'warn');
    }
  }

  // bus markers (clickable)
  const busMarkers = new Map();
  function busMarker(b) {
    let m = busMarkers.get(b.id);
    if (!m) {
      const num = h('span.badge');
      const txt = h('span');
      m = { el: h('div.mk-bus', { onclick: () => select({ type: 'bus', id: b.id }) }, num, txt), num, txt };
      busMarkers.set(b.id, m);
      markers.appendChild(m.el);
    }
    return m;
  }
  const labelPool = [];
  function updateMarkers() {
    const seen = new Set();
    for (const b of sim.buses.values()) {
      const p = toScreen(b.phys.x, b.model.root.position.y + 5, b.phys.z);
      const m = busMarker(b);
      seen.add(b.id);
      if (!p) { m.el.style.display = 'none'; continue; }
      m.el.style.display = '';
      m.el.style.left = `${p.x}px`; m.el.style.top = `${p.y}px`;
      m.num.textContent = b.line ? b.line.number : '•';
      m.num.style.background = b.line ? b.line.color : '#666';
      m.txt.textContent = b.line ? fmtDelay(b.delay) : b.plate;
      m.el.className = 'mk-bus' + (b.delay > 59 ? ' late' : '') + (b === sim.player ? ' player' : '');
    }
    for (const [id, m] of busMarkers) if (!seen.has(id)) { m.el.remove(); busMarkers.delete(id); }
    // stop labels when zoomed in
    let n = 0;
    if (cam.D < 2600) {
      const boxes = [];
      for (const s of network.stops.values()) {
        const p = toScreen(s.snap.x, geo.heightAt(s.snap.x, s.snap.z) + 4, s.snap.z);
        if (!p || p.x < 0 || p.y < 0 || p.x > innerWidth || p.y > innerHeight) continue;
        const w = s.name.length * 6 + 6;
        if (boxes.some((b) => Math.abs(b.x - p.x) < (b.w + w) / 2 && Math.abs(b.y - p.y) < 14)) continue;
        boxes.push({ x: p.x, y: p.y, w });
        let lab = labelPool[n];
        if (!lab) { lab = h('div.mk-stop'); labelPool.push(lab); markers.appendChild(lab); }
        lab.style.display = '';
        lab.textContent = s.name;
        lab.style.left = `${p.x}px`; lab.style.top = `${p.y}px`;
        n++;
        if (n > 90) break;
      }
    }
    for (let i = n; i < labelPool.length; i++) labelPool[i].style.display = 'none';
  }

  // keyboard panning and tool hotkeys
  window.addEventListener('keydown', (e) => {
    if (!active) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
    keys.add(e.code);
    const ix = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6'].indexOf(e.code);
    if (ix >= 0) setTool(TOOLS[ix][0]);
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));

  let panelTimer = 0, labelTimer = 0;
  function update(dt) {
    if (!active) return;
    if (follow) {
      const b = sim.busById(follow);
      if (b) { cam.tx += (b.phys.x - cam.tx) * Math.min(1, dt * 3); cam.tz += (b.phys.z - cam.tz) * Math.min(1, dt * 3); } else follow = null;
    }
    const sp = cam.D * 0.8 * dt;
    const fx = -Math.sin(cam.yaw), fz = -Math.cos(cam.yaw), rx = Math.cos(cam.yaw), rz = -Math.sin(cam.yaw);
    if (keys.has('KeyW') || keys.has('ArrowUp')) { cam.tx += fx * sp; cam.tz += fz * sp; }
    if (keys.has('KeyS') || keys.has('ArrowDown')) { cam.tx -= fx * sp; cam.tz -= fz * sp; }
    if (keys.has('KeyA') || keys.has('ArrowLeft')) { cam.tx -= rx * sp; cam.tz -= rz * sp; }
    if (keys.has('KeyD') || keys.has('ArrowRight')) { cam.tx += rx * sp; cam.tz += rz * sp; }
    if (keys.has('KeyQ')) cam.yaw += dt * 0.9;
    if (keys.has('KeyE')) cam.yaw -= dt * 0.9;
    const c = geo.clampToBounds(cam.tx, cam.tz, 50); cam.tx = c.x; cam.tz = c.z;
    const ty = geo.heightAt(cam.tx, cam.tz);
    const cp = Math.cos(cam.pitch);
    camera.position.set(cam.tx + cam.D * cp * Math.sin(cam.yaw), ty + cam.D * Math.sin(cam.pitch), cam.tz + cam.D * cp * Math.cos(cam.yaw));
    const ground = geo.heightAt(camera.position.x, camera.position.z) + 8;
    if (camera.position.y < ground) camera.position.y = ground;
    camera.lookAt(cam.tx, ty, cam.tz);
    camera.fov = 50; camera.near = Math.max(0.5, cam.D / 400); camera.far = 30000;
    camera.updateProjectionMatrix();
    overlay.update(cam.D);
    labelTimer += dt;
    if (labelTimer > 0.05) { labelTimer = 0; updateMarkers(); }
    panelTimer += dt;
    if (panelTimer > 1 && (tab === 'detail' || tab === 'net')) {
      panelTimer = 0;
      const ae = document.activeElement;
      if (!(ae && pbody.contains(ae) && ae.tagName === 'INPUT')) renderPanel();
    }
  }

  function enter(focus) {
    active = true;
    if (focus) { cam.tx = focus.x; cam.tz = focus.z; cam.D = Math.min(cam.D, 900); }
    overlay.setVisible(true);
    [tools, panel, markers].forEach((x) => x.classList.remove('hidden'));
    setTool(tool);
    setTab(tab);
  }

  function exit() {
    active = false;
    keys.clear();
    overlay.setVisible(false);
    [tools, panel, markers].forEach((x) => x.classList.add('hidden'));
    renderer.domElement.style.cursor = '';
  }

  return {
    enter, exit, update, cam, overlay,
    get active() { return active; },
    get invest() { return invest; },
    set invest(v) { invest = v; },
    selectBus: (b) => { select({ type: 'bus', id: b.id }); follow = b.id; },
  };
}
