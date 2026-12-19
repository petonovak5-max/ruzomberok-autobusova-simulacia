// Driving paths for vehicles: the route centre line shifted into the right-hand lane,
// with stop positions, speed limits and traffic-signal marks along it.
import { cumulative, pointAlong, distToSegment } from '../core/geo.js';
import { subdivide } from '../world/roads.js';

function smooth(pts, iterations = 2) {
  let p = pts;
  for (let k = 0; k < iterations; k++) {
    const q = [p[0]];
    for (let i = 1; i < p.length - 1; i++) {
      q.push({ x: (p[i - 1].x + 2 * p[i].x + p[i + 1].x) / 4, z: (p[i - 1].z + 2 * p[i].z + p[i + 1].z) / 4, off: p[i].off, v: p[i].v });
    }
    q.push(p[p.length - 1]);
    p = q;
  }
  return p;
}

/** Project (x,z) onto polyline pts starting the search at index i0; returns {s, i, d}. */
export function projectOnPath(pts, cum, x, z, i0 = 0, maxAhead = Infinity) {
  let best = { s: cum[i0] || 0, i: i0, d: Infinity };
  for (let i = Math.max(1, i0); i < pts.length; i++) {
    if (cum[i - 1] - (cum[i0] || 0) > maxAhead) break;
    const a = pts[i - 1], b = pts[i];
    const q = distToSegment(x, z, a.x, a.z, b.x, b.z);
    if (q.d < best.d) best = { s: cum[i - 1] + q.t * (cum[i] - cum[i - 1]), i: i - 1, d: q.d };
  }
  return best;
}

export function buildLanePath(dir, graph) {
  const route = dir.route;
  const base = subdivide(route.points, 4);
  // per-point lane offset and speed limit from the nearest edge
  for (const p of base) {
    const sn = graph.nearestEdge(p.x, p.z, 8);
    if (sn) {
      const e = graph.edges[sn.edge];
      p.off = e.oneway ? 0.6 : Math.min(1.85, e.width / 4 + 0.2);
      p.v = Math.min(e.speed, 50) / 3.6;
      if (e.busLane) p.v = Math.min(p.v + 1, 50 / 3.6);
    } else { p.off = 1.6; p.v = 30 / 3.6; }
  }
  // offset to the right of the travel direction
  const n = base.length;
  const lane = new Array(n);
  for (let i = 0; i < n; i++) {
    const a = base[Math.max(0, i - 1)], b = base[Math.min(n - 1, i + 1)];
    const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1;
    lane[i] = { x: base[i].x + (-dz / l) * base[i].off, z: base[i].z + (dx / l) * base[i].off, off: base[i].off, v: base[i].v };
  }
  const pts = smooth(lane, 3);
  const cum = cumulative(pts);
  const len = cum[cum.length - 1];

  // curvature-limited speed profile (a_lat ≤ 1.3 m/s²)
  const vmax = new Float32Array(pts.length);
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 3)], b = pts[i], c = pts[Math.min(pts.length - 1, i + 3)];
    const abx = b.x - a.x, abz = b.z - a.z, bcx = c.x - b.x, bcz = c.z - b.z;
    const la = Math.hypot(abx, abz), lb = Math.hypot(bcx, bcz);
    let curv = 0;
    if (la > 0.1 && lb > 0.1) {
      const cross = abx * bcz - abz * bcx;
      const dot = abx * bcx + abz * bcz;
      curv = Math.abs(Math.atan2(cross, dot)) / ((la + lb) / 2);
    }
    const vc = curv > 1e-4 ? Math.sqrt(1.3 / curv) : 99;
    vmax[i] = Math.max(2.2, Math.min(pts[i].v || 13.9, vc));
  }

  // stop positions: front bumper ≈ 2.6 m beyond the stop's snap point (at the sign pole)
  // The route already knows each stop's distance along the centre line; map it onto the lane
  // and refine by projecting the platform within a short window (robust on loops and when a
  // route passes the same place twice).
  const stopS = [];
  const scale = route.length > 0 ? len / route.length : 1;
  const indexAt = (sv) => { let lo = 0, hi = cum.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= sv) lo = m; else hi = m; } return lo; };
  let prev = 0;
  dir.stops.forEach((st, k) => {
    const guess = (route.stopS[k] || 0) * scale;
    const i0 = indexAt(Math.max(0, guess - 80));
    const pr = projectOnPath(pts, cum, st.snap.x, st.snap.z, i0, 160);
    const sv = Math.abs(pr.s - guess) < 80 ? pr.s : guess;
    prev = Math.min(len, Math.max(prev, sv + 2.6));
    stopS.push(prev);
  });

  // traffic signal marks: the end node of every span
  const signals = [];
  let sc = 0;
  const centreLen = route.length || 1;
  for (const sp of route.spans) {
    sc += Math.abs(sp.s1 - sp.s0);
    const e = graph.edges[sp.edge];
    const atEnd = sp.dir === 1 ? Math.abs(sp.s1 - e.len) < 0.5 : Math.abs(sp.s1) < 0.5;
    if (!atEnd) continue;
    signals.push({ s: (sc / centreLen) * len, node: sp.dir === 1 ? e.z : e.a, edge: sp.edge, dir: sp.dir });
  }

  return {
    pts, cum, len, vmax, stopS, signals,
    at: (s) => pointAlong(pts, s, cum),
    speedAt: (s) => {
      let lo = 0, hi = cum.length - 1;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= s) lo = m; else hi = m; }
      return vmax[lo];
    },
  };
}
