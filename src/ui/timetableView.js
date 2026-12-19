// Grafikon (time–distance diagram) of a line with live vehicle positions, and the
// departure board of a stop in the classic hour/minute layout.
import { h, badge } from './dom.js';
import { fmtTime } from '../sim/network.js';

export function openGrafikon(root, { network, sim, lineId }) {
  let line = network.lines.find((l) => l.id === lineId) || network.lines[0];
  if (!line) return null;
  let t0 = 4 * 3600, t1 = 24 * 3600;
  const cv = h('canvas', { width: 1060, height: 560 });
  const sel = h('select.inp', { onchange: (e) => { line = network.lines.find((l) => l.id === e.target.value); draw(); } },
    network.lines.map((l) => h('option', { value: l.id, selected: l === line }, `Linka ${l.number}`)));
  const info = h('div.small.muted', 'Koliesko myši = priblíženie času, ťahanie = posun. Vodorovná os: čas, zvislá: zastávky smeru A (smer B ide zdola hore).');
  const hover = h('div.small', { style: { minHeight: '18px' } });
  const modal = h('div.modal', { onclick: (e) => { if (e.target === modal) close(); } },
    h('div.card.graf', h('div.row', h('h2.grow', 'Grafikon linky'), sel,
      h('button.btn', { onclick: () => { t0 = Math.max(0, sim.clock.t - 1.5 * 3600); t1 = t0 + 3 * 3600; draw(); } }, 'Teraz ±1,5 h'),
      h('button.btn', { onclick: () => { t0 = 4 * 3600; t1 = 24 * 3600; draw(); } }, 'Celý deň'),
      h('button.btn', { onclick: close }, '✕')), cv, hover, info));
  root.appendChild(modal);
  const x = cv.getContext('2d');
  const L = 190, R = 16, T = 24, B = 30;
  let geom = null;

  function stopAxis() {
    // y positions by cumulative route distance of direction A; direction B mapped by stop name
    const A = line.dirs[0];
    const total = A.route.length || 1;
    const ys = A.route.stopS.map((s) => s / total);
    return { A, ys, names: A.stops.map((s) => s.name) };
  }

  function yOfDirB(dirB, i, axis) {
    const name = dirB.stops[i].name;
    let k = axis.names.lastIndexOf(name);
    if (k < 0) k = axis.names.indexOf(name);
    if (k >= 0) return axis.ys[k];
    return 1 - dirB.route.stopS[i] / (dirB.route.length || 1);
  }

  function draw() {
    const W = cv.width, H = cv.height;
    x.fillStyle = '#0f1318'; x.fillRect(0, 0, W, H);
    const axis = stopAxis();
    const px = (t) => L + ((t - t0) / (t1 - t0)) * (W - L - R);
    const py = (f) => T + f * (H - T - B);
    geom = { px, py, axis };
    // stop lines
    x.font = '11px Segoe UI, Arial'; x.textAlign = 'right'; x.textBaseline = 'middle';
    let lastY = -99;
    axis.ys.forEach((f, i) => {
      const y = py(f);
      x.strokeStyle = 'rgba(255,255,255,0.06)'; x.beginPath(); x.moveTo(L, y); x.lineTo(W - R, y); x.stroke();
      if (y - lastY > 11) { x.fillStyle = '#aab4bf'; x.fillText(axis.names[i].slice(0, 28), L - 6, y); lastY = y; }
    });
    // hour grid
    x.textAlign = 'center'; x.textBaseline = 'top';
    const span = t1 - t0;
    const step = span > 10 * 3600 ? 3600 : span > 4 * 3600 ? 1800 : span > 2 * 3600 ? 900 : 300;
    for (let t = Math.ceil(t0 / step) * step; t <= t1; t += step) {
      const X = px(t);
      x.strokeStyle = t % 3600 === 0 ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.05)';
      x.beginPath(); x.moveTo(X, T); x.lineTo(X, H - B); x.stroke();
      x.fillStyle = '#8b96a2'; x.fillText(fmtTime(t), X, H - B + 6);
    }
    // trips
    x.lineWidth = 1.4;
    line.dirs.forEach((d, di) => {
      x.strokeStyle = di === 0 ? line.color : shade(line.color);
      for (const trip of d.trips) {
        if (trip.times[trip.times.length - 1] < t0 || trip.times[0] > t1) continue;
        x.beginPath();
        trip.times.forEach((t, i) => {
          const f = di === 0 ? axis.ys[i] ?? 0 : yOfDirB(d, i, axis);
          const X = px(t), Y = py(f);
          if (i === 0) x.moveTo(X, Y); else x.lineTo(X, Y);
        });
        x.stroke();
      }
    });
    // now line + live buses
    const now = sim.clock.t;
    if (now >= t0 && now <= t1) {
      x.strokeStyle = '#ffd166'; x.setLineDash([4, 4]); x.beginPath(); x.moveTo(px(now), T); x.lineTo(px(now), H - B); x.stroke(); x.setLineDash([]);
      for (const b of sim.buses.values()) {
        if (b.line !== line || !b.lane) continue;
        const d = line.dirs[b.dirIx];
        const frac = Math.min(1, Math.max(0, (b.s + b.spec.overhangFront) / b.lane.len));
        const f = b.dirIx === 0 ? frac * (axis.ys[axis.ys.length - 1] || 1) : yAlongB(d, frac, axis);
        x.fillStyle = b.delay > 59 ? '#ff6b5a' : '#fff';
        x.beginPath(); x.arc(px(now), py(f), 4.5, 0, Math.PI * 2); x.fill();
      }
    }
    x.fillStyle = '#d8e0e8'; x.textAlign = 'left'; x.textBaseline = 'top'; x.font = 'bold 13px Segoe UI, Arial';
    x.fillText(`Linka ${line.number}: ${line.dirs.map((d) => `${d.from} → ${d.dest}`).join('  |  ')}`, L, 4);
  }

  function yAlongB(d, frac, axis) {
    const s = frac * d.route.length;
    let i = 0;
    while (i < d.route.stopS.length - 1 && d.route.stopS[i + 1] < s) i++;
    const a = yOfDirB(d, i, axis), b2 = yOfDirB(d, Math.min(i + 1, d.stops.length - 1), axis);
    const s0 = d.route.stopS[i], s1 = d.route.stopS[Math.min(i + 1, d.stops.length - 1)];
    return a + (b2 - a) * (s1 > s0 ? (s - s0) / (s1 - s0) : 0);
  }

  function shade(hex) {
    const n = parseInt(hex.slice(1), 16);
    const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    return `rgba(${(r + 255) >> 1},${(g + 255) >> 1},${(b + 255) >> 1},0.85)`;
  }

  // interaction
  let drag = null;
  cv.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = cv.getBoundingClientRect();
    const tx = t0 + ((e.clientX - r.left) / r.width * cv.width - L) / (cv.width - L - R) * (t1 - t0);
    const k = Math.exp(e.deltaY * 0.0015);
    const ns = Math.min(20 * 3600, Math.max(1800, (t1 - t0) * k));
    const f = (tx - t0) / (t1 - t0);
    t0 = Math.max(0, tx - f * ns); t1 = Math.min(26 * 3600, t0 + ns);
    draw();
  }, { passive: false });
  cv.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, t0, t1 }; });
  window.addEventListener('pointerup', () => { drag = null; });
  cv.addEventListener('pointermove', (e) => {
    const r = cv.getBoundingClientRect();
    if (drag) {
      const dt = -(e.clientX - drag.x) / r.width * cv.width / (cv.width - L - R) * (drag.t1 - drag.t0);
      const span = drag.t1 - drag.t0;
      t0 = Math.max(0, Math.min(26 * 3600 - span, drag.t0 + dt)); t1 = t0 + span;
      draw();
    }
    if (!geom) return;
    const mx = (e.clientX - r.left) / r.width * cv.width, my = (e.clientY - r.top) / r.height * cv.height;
    const t = t0 + (mx - L) / (cv.width - L - R) * (t1 - t0);
    const f = (my - T) / (cv.height - T - B);
    let best = -1, bd = 1;
    geom.axis.ys.forEach((y, i) => { if (Math.abs(y - f) < bd) { bd = Math.abs(y - f); best = i; } });
    hover.textContent = mx > L && best >= 0 ? `${fmtTime(t)} • ${geom.axis.names[best]}` : '';
  });

  const timer = setInterval(draw, 1000);
  function close() { clearInterval(timer); modal.remove(); }
  draw();
  return { close };
}

/** Departure board of a stop (all lines), grouped by hour like printed timetables. */
export function openStopTimetable(root, { network, stop }) {
  const rows = new Map();
  const lines = network.linesAtStop(stop.id);
  for (const line of lines) {
    line.dirs.forEach((d) => {
      const idxs = [];
      d.stopIds.forEach((id, i) => { if (id === stop.id && i < d.stopIds.length - 1) idxs.push(i); });
      for (const i of idxs) {
        for (const t of d.trips) {
          const tt = t.times[i];
          const hh = Math.floor(tt / 3600) % 24;
          if (!rows.has(hh)) rows.set(hh, []);
          rows.get(hh).push({ m: Math.floor((tt % 3600) / 60), line, dest: d.dest });
        }
      }
    });
  }
  const tbl = h('table.cp');
  [...rows.keys()].sort((a, b) => a - b).forEach((hh) => {
    const items = rows.get(hh).sort((a, b) => a.m - b.m);
    tbl.appendChild(h('tr', h('th', hh), h('td', items.map((it) => h('span', { title: `${it.line.number} → ${it.dest}`, style: { marginRight: '8px', color: it.line.color, fontWeight: 600 } }, String(it.m).padStart(2, '0'), h('sup', { style: { color: '#9aa', fontWeight: 400 } }, it.line.number))))));
  });
  const modal = h('div.modal', { onclick: (e) => { if (e.target === modal) modal.remove(); } },
    h('div.card', { style: { minWidth: '420px' } },
      h('div.row', h('h2.grow', stop.name), h('button.btn', { onclick: () => modal.remove() }, '✕')),
      h('div.row.wrap', { style: { marginBottom: '8px' } }, lines.map((l) => badge(l.number, l.color)), lines.length ? null : h('span.muted', 'Zastávku nepoužíva žiadna linka.')),
      h('div.small.muted', { style: { marginBottom: '6px' } }, 'Odchody v pracovné dni (hodina | minúty, horný index = linka).'),
      rows.size ? tbl : null));
  root.appendChild(modal);
  return modal;
}

