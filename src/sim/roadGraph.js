// Directed road graph built from the OSM/Overture segments, with nearest-edge
// queries and A* routing between arbitrary points on edges.
import { decodePts, cumulative, distToSegment, pointAlong } from '../core/geo.js';

export const DRIVABLE = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential',
  'living_street', 'unclassified', 'service', 'unknown']);

// Lane widths (m) per class for a two-way road (full carriageway width).
export const ROAD_WIDTH = {
  motorway: 11.5, trunk: 8.5, primary: 7.5, secondary: 7.0, tertiary: 6.5, residential: 5.6,
  living_street: 4.8, unclassified: 5.2, service: 4.0, unknown: 4.6,
};

// Routing preference: multiplier on travel time; buses avoid service roads and alleys.
const CLASS_PENALTY = {
  motorway: 1.0, trunk: 1.0, primary: 1.0, secondary: 1.0, tertiary: 1.05, residential: 1.35,
  living_street: 2.5, unclassified: 1.4, service: 3.0, unknown: 2.0,
};

class MinHeap {
  constructor() { this.k = []; this.v = []; }
  get size() { return this.k.length; }
  push(key, val) {
    const k = this.k, v = this.v;
    let i = k.length; k.push(key); v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= key) break;
      k[i] = k[p]; v[i] = v[p]; i = p;
    }
    k[i] = key; v[i] = val;
  }
  pop() {
    const k = this.k, v = this.v;
    const top = v[0];
    const lk = k.pop(), lv = v.pop();
    if (k.length) {
      let i = 0; const n = k.length;
      for (;;) {
        let l = 2 * i + 1, r = l + 1, m = i;
        let mk = lk;
        if (l < n && k[l] < mk) { m = l; mk = k[l]; }
        if (r < n && k[r] < mk) { m = r; mk = k[r]; }
        if (m === i) break;
        k[i] = k[m]; v[i] = v[m]; i = m;
      }
      k[i] = lk; v[i] = lv;
    }
    return top;
  }
}

export function createRoadGraph(data) {
  const nodes = data.nodes.map(([x, z]) => ({ x: x / 10, z: z / 10, out: [] }));
  const edges = [];
  data.edges.forEach((e, i) => {
    const pts = decodePts(e.p);
    const cum = cumulative(pts);
    const len = cum[cum.length - 1];
    const drivable = DRIVABLE.has(e.c);
    const width = e.w && e.w > 3 && e.w < 25 ? e.w : (ROAD_WIDTH[e.c] || 5);
    const edge = {
      id: i, a: e.a, z: e.z, cls: e.c, name: e.n || '', speed: e.s || 50, oneway: e.o || 0,
      pts, cum, len, drivable, width, bridges: e.b || [], tunnels: e.t || [], busOnly: !!e.bus,
      busLane: false,
    };
    edges.push(edge);
    if (!drivable) return;
    if (edge.oneway >= 0) nodes[e.a].out.push({ edge: i, dir: 1, to: e.z });
    if (edge.oneway <= 0) nodes[e.z].out.push({ edge: i, dir: -1, to: e.a });
  });

  // Spatial grid of edge segments.
  const CELL = 50;
  const grid = new Map();
  const key = (cx, cz) => cx * 100003 + cz;
  edges.forEach((e) => {
    for (let k = 1; k < e.pts.length; k++) {
      const a = e.pts[k - 1], b = e.pts[k];
      const cx0 = Math.floor(Math.min(a.x, b.x) / CELL), cx1 = Math.floor(Math.max(a.x, b.x) / CELL);
      const cz0 = Math.floor(Math.min(a.z, b.z) / CELL), cz1 = Math.floor(Math.max(a.z, b.z) / CELL);
      for (let cx = cx0; cx <= cx1; cx++) for (let cz = cz0; cz <= cz1; cz++) {
        const kk = key(cx, cz);
        let arr = grid.get(kk);
        if (!arr) grid.set(kk, (arr = []));
        arr.push(e.id, k);
      }
    }
  });

  function edgeCost(e, metres) {
    const v = Math.max(15, Math.min(e.speed, 90)) / 3.6;
    const pen = e.busLane ? 0.85 : (CLASS_PENALTY[e.cls] || 2);
    return (metres / v) * pen;
  }

  /** Nearest edge to (x,z). Returns {edge, s, dist, x, z, dx, dz, side} or null. */
  function nearestEdge(x, z, maxDist = 60, opts = {}) {
    const drivableOnly = opts.drivable !== false;
    const r = Math.ceil(maxDist / CELL);
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    let best = null;
    const seen = new Set();
    for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) {
      const arr = grid.get(key(cx + i, cz + j));
      if (!arr) continue;
      for (let n = 0; n < arr.length; n += 2) {
        const eid = arr[n], k = arr[n + 1];
        const sk = eid * 4096 + k;
        if (seen.has(sk)) continue;
        seen.add(sk);
        const e = edges[eid];
        if (drivableOnly && !e.drivable) continue;
        if (opts.exclude && opts.exclude.has(e.cls)) continue;
        const a = e.pts[k - 1], b = e.pts[k];
        const q = distToSegment(x, z, a.x, a.z, b.x, b.z);
        if (q.d <= maxDist && (!best || q.d < best.dist)) {
          const sl = Math.hypot(b.x - a.x, b.z - a.z) || 1;
          const dx = (b.x - a.x) / sl, dz = (b.z - a.z) / sl;
          // right-hand normal of (dx,dz) is (-dz,dx)
          const side = Math.sign((x - q.x) * -dz + (z - q.z) * dx) || 1;
          best = { edge: eid, s: e.cum[k - 1] + q.t * sl, dist: q.d, x: q.x, z: q.z, dx, dz, side };
        }
      }
    }
    return best;
  }

  function slicePts(e, s0, s1) {
    // Points of edge e from distance s0 to s1 (s0 may be > s1 for reverse travel).
    const rev = s1 < s0;
    const lo = Math.min(s0, s1), hi = Math.max(s0, s1);
    const out = [];
    const p0 = pointAlong(e.pts, lo, e.cum);
    out.push({ x: p0.x, z: p0.z });
    for (let i = 0; i < e.pts.length; i++) if (e.cum[i] > lo + 0.01 && e.cum[i] < hi - 0.01) out.push(e.pts[i]);
    const p1 = pointAlong(e.pts, hi, e.cum);
    out.push({ x: p1.x, z: p1.z });
    return rev ? out.reverse() : out;
  }

  /**
   * Route from snap A to snap B (both from nearestEdge). Returns
   * {points, spans:[{edge,dir,s0,s1}], length, time} or null when unreachable.
   */
  function route(A, B) {
    if (!A || !B) return null;
    const eA = edges[A.edge], eB = edges[B.edge];
    // Direct along the same edge.
    let direct = null;
    if (A.edge === B.edge) {
      const fw = B.s >= A.s;
      if ((fw && eA.oneway >= 0) || (!fw && eA.oneway <= 0)) {
        const m = Math.abs(B.s - A.s);
        direct = { cost: edgeCost(eA, m), spans: [{ edge: A.edge, dir: fw ? 1 : -1, s0: A.s, s1: B.s }] };
      }
    }
    // Multi-source A*: start at the end nodes reachable from A.
    const N = nodes.length;
    const g = new Float64Array(N).fill(Infinity);
    const prev = new Int32Array(N).fill(-1);
    const prevArc = new Array(N);
    const heap = new MinHeap();
    const tx = B.x, tz = B.z;
    const h = (n) => Math.hypot(nodes[n].x - tx, nodes[n].z - tz) / 25; // admissible: 90 km/h
    const starts = [];
    if (eA.oneway >= 0) starts.push({ node: eA.z, cost: edgeCost(eA, eA.len - A.s), span: { edge: A.edge, dir: 1, s0: A.s, s1: eA.len } });
    if (eA.oneway <= 0) starts.push({ node: eA.a, cost: edgeCost(eA, A.s), span: { edge: A.edge, dir: -1, s0: A.s, s1: 0 } });
    const startSpan = new Map();
    for (const st of starts) {
      if (st.cost < g[st.node]) { g[st.node] = st.cost; prev[st.node] = -2; startSpan.set(st.node, st.span); heap.push(st.cost + h(st.node), st.node); }
    }
    // Goals: end nodes from which B can be reached along eB.
    const goals = new Map();
    if (eB.oneway >= 0) goals.set(eB.a, { cost: edgeCost(eB, B.s), span: { edge: B.edge, dir: 1, s0: 0, s1: B.s } });
    if (eB.oneway <= 0) {
      const c = edgeCost(eB, eB.len - B.s);
      const ex = goals.get(eB.z);
      if (!ex || ex.cost > c) goals.set(eB.z, { cost: c, span: { edge: B.edge, dir: -1, s0: eB.len, s1: B.s } });
    }
    let best = direct ? direct.cost : Infinity, bestNode = -1;
    const closed = new Uint8Array(N);
    while (heap.size) {
      const n = heap.pop();
      if (closed[n]) continue;
      closed[n] = 1;
      if (g[n] + h(n) >= best) break;
      const goal = goals.get(n);
      if (goal && g[n] + goal.cost < best) { best = g[n] + goal.cost; bestNode = n; }
      for (const arc of nodes[n].out) {
        const e = edges[arc.edge];
        const c = g[n] + edgeCost(e, e.len) + 0.8; // small per-intersection cost
        if (c < g[arc.to]) {
          g[arc.to] = c; prev[arc.to] = n; prevArc[arc.to] = arc;
          heap.push(c + h(arc.to), arc.to);
        }
      }
    }
    let spans;
    if (bestNode < 0) {
      if (!direct) return null;
      spans = direct.spans;
    } else {
      spans = [goals.get(bestNode).span];
      let n = bestNode;
      while (prev[n] !== -2) {
        const arc = prevArc[n];
        const e = edges[arc.edge];
        spans.push(arc.dir === 1 ? { edge: arc.edge, dir: 1, s0: 0, s1: e.len } : { edge: arc.edge, dir: -1, s0: e.len, s1: 0 });
        n = prev[n];
      }
      spans.push(startSpan.get(n));
      spans.reverse();
    }
    const points = [];
    let length = 0;
    for (const sp of spans) {
      const e = edges[sp.edge];
      const pts = slicePts(e, sp.s0, sp.s1);
      length += Math.abs(sp.s1 - sp.s0);
      for (const p of pts) {
        const l = points[points.length - 1];
        if (!l || Math.hypot(l.x - p.x, l.z - p.z) > 0.05) points.push({ x: p.x, z: p.z });
      }
    }
    if (points.length < 2) points.push({ x: B.x + 0.01, z: B.z });
    return { points, spans, length, time: best };
  }

  return { nodes, edges, nearestEdge, route, edgeCost, slicePts };
}
