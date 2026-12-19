// Road, sidewalk, marking, footpath, rail and bridge geometry (merged per chunk).
import * as THREE from 'three';
import { MeshBuilder } from './meshBuilder.js';
import { decodePts, offsetPolyline, cumulative, pointAlong } from '../core/geo.js';
import { chunkKey } from './terrain.js';
import { asphaltTexture, sidewalkTexture, gravelTexture, markingTexture, busLaneTexture } from './textures.js';

const LIFT = {
  motorway: 0.2, trunk: 0.2, primary: 0.19, secondary: 0.18, tertiary: 0.17, residential: 0.15,
  living_street: 0.14, unclassified: 0.14, service: 0.12, unknown: 0.12,
};
const SIDEWALK_CLASSES = new Set(['primary', 'secondary', 'tertiary', 'residential', 'living_street']);
const MARKED = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary']);

export function subdivide(pts, step) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const L = Math.hypot(b.x - a.x, b.z - a.z);
    const n = Math.max(1, Math.ceil(L / step));
    for (let k = 1; k <= n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, z: a.z + ((b.z - a.z) * k) / n });
  }
  return out;
}

/** Height profile along an edge: terrain-following, linear deck on bridges. */
export function makeProfile(edge, geo) {
  const lift = LIFT[edge.cls] || 0.12;
  const bridges = (edge.bridges || []).map(([a, b]) => {
    const s0 = a * edge.len, s1 = b * edge.len;
    const p0 = pointAlong(edge.pts, s0, edge.cum), p1 = pointAlong(edge.pts, s1, edge.cum);
    return { s0, s1, h0: geo.heightAt(p0.x, p0.z), h1: geo.heightAt(p1.x, p1.z) };
  });
  return (x, z, s) => {
    for (const b of bridges) {
      if (s >= b.s0 - 0.01 && s <= b.s1 + 0.01) {
        const t = b.s1 > b.s0 ? (s - b.s0) / (b.s1 - b.s0) : 0;
        const deck = b.h0 + (b.h1 - b.h0) * t;
        return { y: Math.max(deck, geo.heightAt(x, z) + 0.05) + lift + 0.05, bridge: true, ground: geo.heightAt(x, z) };
      }
    }
    return { y: geo.heightAt(x, z) + lift, bridge: false };
  };
}

export function buildRoads(graph, geo, data) {
  const asphalt = new THREE.MeshStandardMaterial({ map: asphaltTexture(), roughness: 0.92, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  const sidewalk = new THREE.MeshStandardMaterial({ map: sidewalkTexture(), roughness: 0.95, vertexColors: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  const marking = new THREE.MeshStandardMaterial({ map: markingTexture(), roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 });
  const ballast = new THREE.MeshStandardMaterial({ map: gravelTexture(), roughness: 1, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x8d8f93, roughness: 0.35, metalness: 0.8, side: THREE.DoubleSide });
  const concrete = new THREE.MeshStandardMaterial({ color: 0xa5a39c, roughness: 0.9, side: THREE.DoubleSide });
  const pathMat = new THREE.MeshStandardMaterial({ map: sidewalkTexture(), roughness: 0.98, vertexColors: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });

  const B = new Map(); // chunk -> builders
  const get = (key, kind, opts) => {
    let c = B.get(key);
    if (!c) B.set(key, (c = {}));
    if (!c[kind]) c[kind] = new MeshBuilder(opts);
    return c[kind];
  };

  // Node degree (drivable)
  const degree = new Map();
  for (const e of graph.edges) {
    if (!e.drivable) continue;
    degree.set(e.a, (degree.get(e.a) || 0) + 1);
    degree.set(e.z, (degree.get(e.z) || 0) + 1);
  }
  const nodeWidth = new Map();
  for (const e of graph.edges) {
    if (!e.drivable) continue;
    nodeWidth.set(e.a, Math.max(nodeWidth.get(e.a) || 0, e.width));
    nodeWidth.set(e.z, Math.max(nodeWidth.get(e.z) || 0, e.width));
  }

  // Building occupancy grid (for deciding where sidewalks exist: urban streets)
  const occ = new Set();
  for (const b of data.buildings) {
    const p = b.p;
    occ.add(`${Math.floor(p[0] / 10 / 40)},${Math.floor(p[1] / 10 / 40)}`);
  }
  const urban = (x, z) => {
    const cx = Math.floor(x / 40), cz = Math.floor(z / 40);
    let n = 0;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if (occ.has(`${cx + i},${cz + j}`)) n++;
    return n >= 3;
  };

  const profiles = new Map();
  const bridgeDecks = [];

  for (const e of graph.edges) {
    if (!e.drivable) continue;
    if (e.tunnels.length && e.tunnels.some(([a, b]) => b - a > 0.9)) continue;
    const mid = pointAlong(e.pts, e.len / 2, e.cum);
    const key = chunkKey(mid.x, mid.z);
    const prof = makeProfile(e, geo);
    profiles.set(e.id, prof);
    const sub = subdivide(e.pts, 5);
    const cum = cumulative(sub);
    const hw = e.width / 2;
    const L = offsetPolyline(sub, -hw), R = offsetPolyline(sub, hw);
    const ys = sub.map((p, i) => prof(p.x, p.z, cum[i]));
    // Follow the terrain cross-slope so the ground never pokes through the carriageway.
    const lift = LIFT[e.cls] || 0.12;
    const edgeY = (p, i) => (ys[i].bridge ? ys[i].y : Math.max(ys[i].y - 0.05, geo.heightAt(p.x, p.z) + lift));
    const left = L.map((p, i) => ({ x: p.x, y: edgeY(p, i), z: p.z }));
    const right = R.map((p, i) => ({ x: p.x, y: edgeY(p, i), z: p.z }));
    // asphalt uses world-ish UV along the road; u across scaled by width/4 m
    get(key, 'asphalt', {}).ribbon(left, right, { worldUV: 7 });

    // bridge parts
    const onBridge = ys.map((y) => y.bridge);
    if (onBridge.some(Boolean)) {
      let run = [];
      const flush = () => {
        if (run.length >= 2) bridgeDecks.push({ key, idx: run.slice(), sub, ys, L, R, hw });
        run = [];
      };
      onBridge.forEach((b, i) => { if (b) run.push(i); else flush(); });
      flush();
    }

    // markings
    const trimA = (degree.get(e.a) || 0) >= 3 ? (nodeWidth.get(e.a) || 6) * 0.9 + 2 : 0;
    const trimZ = (degree.get(e.z) || 0) >= 3 ? (nodeWidth.get(e.z) || 6) * 0.9 + 2 : 0;
    const total = cum[cum.length - 1];
    if (MARKED.has(e.cls) && total - trimA - trimZ > 6) {
      const mb = get(key, 'marking', {});
      const lineAt = (off, w, dash, gap) => {
        const P = offsetPolyline(sub, off);
        let s = trimA;
        while (s < total - trimZ) {
          const s1 = Math.min(s + dash, total - trimZ);
          const seg = [];
          for (let k = 0; k <= 2; k++) {
            const ss = s + ((s1 - s) * k) / 2;
            const q = pointAlong(P, ss);
            const pr = prof(q.x, q.z, ss);
            seg.push({ x: q.x, z: q.z, y: pr.y + 0.012, dx: q.dx, dz: q.dz });
          }
          const l = seg.map((q) => ({ x: q.x + q.dz * w / 2, y: q.y, z: q.z - q.dx * w / 2 }));
          const r = seg.map((q) => ({ x: q.x - q.dz * w / 2, y: q.y, z: q.z + q.dx * w / 2 }));
          mb.ribbon(l, r, { vScale: 3 });
          s = s1 + gap;
        }
      };
      if (e.oneway === 0) lineAt(0, 0.12, e.cls === 'primary' || e.cls === 'trunk' ? 3 : 3, e.cls === 'primary' || e.cls === 'trunk' ? 3 : 6);
      if (e.width >= 6.5) { lineAt(-hw + 0.35, 0.12, 1e5, 0); lineAt(hw - 0.35, 0.12, 1e5, 0); }
    }

    // sidewalks + kerbs
    if (SIDEWALK_CLASSES.has(e.cls) && urban(mid.x, mid.z) && !onBridge.every(Boolean) && total - trimA - trimZ > 4) {
      const sb = get(key, 'sidewalk', { color: true });
      const sw = e.cls === 'residential' || e.cls === 'living_street' ? 1.6 : 2.2;
      for (const side of [-1, 1]) {
        const i0 = cum.findIndex((c) => c >= trimA * 0.85);
        let i1 = cum.length - 1;
        while (i1 > 0 && cum[i1] > total - trimZ * 0.85) i1--;
        if (i1 - i0 < 1) continue;
        const inner = offsetPolyline(sub, side * hw).slice(i0, i1 + 1);
        const outer = offsetPolyline(sub, side * (hw + sw)).slice(i0, i1 + 1);
        const yy = ys.slice(i0, i1 + 1);
        const kerbH = 0.13;
        const top = (arr) => arr.map((p, i) => ({ x: p.x, y: yy[i].y + kerbH, z: p.z }));
        const bot = (arr) => arr.map((p, i) => ({ x: p.x, y: yy[i].y - 0.02, z: p.z }));
        const c = [0.92, 0.91, 0.88];
        if (side > 0) {
          sb.ribbon(top(inner), top(outer), { uAcross: sw / 2, vScale: 2, color: c });
          sb.wall(bot(inner).reverse(), top(inner).reverse(), { color: [0.8, 0.8, 0.78] });
        } else {
          sb.ribbon(top(outer), top(inner), { uAcross: sw / 2, vScale: 2, color: c });
          sb.wall(bot(inner), top(inner), { color: [0.8, 0.8, 0.78] });
        }
      }
    }
  }

  // Junction plates
  for (const [n, deg] of degree) {
    if (deg < 3) continue;
    const node = graph.nodes[n];
    const r = (nodeWidth.get(n) || 6) * 0.62 + 0.5;
    const key = chunkKey(node.x, node.z);
    const mb = get(key, 'asphalt', {});
    const y0 = geo.heightAt(node.x, node.z) + 0.19;
    const c = mb.vertex(node.x, y0, node.z, 0, 1, 0, node.x / 7, node.z / 7);
    const N = 14;
    const ring = [];
    for (let k = 0; k < N; k++) {
      const a = (k / N) * Math.PI * 2;
      const x = node.x + Math.cos(a) * r, z = node.z + Math.sin(a) * r;
      ring.push(mb.vertex(x, geo.heightAt(x, z) + 0.185, z, 0, 1, 0, x / 7, z / 7));
    }
    for (let k = 0; k < N; k++) mb.tri(c, ring[(k + 1) % N], ring[k]);
  }

  // Zebra crossings
  for (const [cx, cz] of data.crossings) {
    const x = cx / 10, z = cz / 10;
    const sn = graph.nearestEdge(x, z, 5);
    if (!sn) continue;
    const e = graph.edges[sn.edge];
    if (!['primary', 'secondary', 'tertiary', 'residential', 'trunk'].includes(e.cls)) continue;
    const prof = profiles.get(e.id);
    if (!prof) continue;
    const key = chunkKey(sn.x, sn.z);
    const mb = get(key, 'marking', {});
    const hw = e.width / 2 - 0.3;
    for (let o = -hw; o < hw - 0.3; o += 1.0) {
      const cxp = sn.x + -sn.dz * (o + 0.25), czp = sn.z + sn.dx * (o + 0.25);
      const y = prof(cxp, czp, sn.s).y + 0.014;
      const hx = sn.dx * 1.5, hz = sn.dz * 1.5, wx = -sn.dz * 0.25, wz = sn.dx * 0.25;
      const a = mb.vertex(cxp - hx - wx, y, czp - hz - wz, 0, 1, 0, 0, 0);
      const b = mb.vertex(cxp - hx + wx, y, czp - hz + wz, 0, 1, 0, 1, 0);
      const c = mb.vertex(cxp + hx + wx, y, czp + hz + wz, 0, 1, 0, 1, 1);
      const d = mb.vertex(cxp + hx - wx, y, czp + hz - wz, 0, 1, 0, 0, 1);
      mb.tri(a, b, c); mb.tri(a, c, d); mb.tri(a, c, b); mb.tri(a, d, c); // both windings: direction-independent
    }
  }

  // Bridge decks: parapets, slab sides and piers
  for (const bd of bridgeDecks) {
    const cb = get(bd.key, 'concrete', {});
    const { idx, L, R, ys } = bd;
    for (const side of [L, R]) {
      const bot = idx.map((i) => ({ x: side[i].x, y: ys[i].y - 1.1, z: side[i].z }));
      const top = idx.map((i) => ({ x: side[i].x, y: ys[i].y + 0.9, z: side[i].z }));
      if (side === R) cb.wall(bot, top); else cb.wall(bot.slice().reverse(), top.slice().reverse());
    }
    // underside
    cb.ribbon(idx.map((i) => ({ x: R[i].x, y: ys[i].y - 1.1, z: R[i].z })), idx.map((i) => ({ x: L[i].x, y: ys[i].y - 1.1, z: L[i].z })));
    // piers every ~25 m
    for (let k = 0; k < idx.length; k += 5) {
      const i = idx[k];
      const p = bd.sub[i];
      const g = geo.heightAt(p.x, p.z);
      const top = ys[i].y - 1.1;
      if (top - g < 1.5) continue;
      const s = 0.6;
      const corners = [[-s, -s], [s, -s], [s, s], [-s, s], [-s, -s]];
      const bot = corners.map(([dx, dz]) => ({ x: p.x + dx, y: g - 1, z: p.z + dz }));
      const tp = corners.map(([dx, dz]) => ({ x: p.x + dx, y: top, z: p.z + dz }));
      cb.wall(bot.reverse(), tp.reverse());
    }
  }

  // Footpaths, tracks
  const PATHW = { footway: 2, path: 1.3, cycleway: 2, steps: 2, pedestrian: 5, track: 2.6, bridleway: 1.5 };
  for (const p of data.paths) {
    const pts = subdivide(decodePts(p.p), 6);
    if (pts.length < 2) continue;
    const mid = pts[pts.length >> 1];
    const key = chunkKey(mid.x, mid.z);
    const w = PATHW[p.c] || 1.5;
    const col = p.c === 'path' || p.c === 'track' || p.c === 'bridleway' ? [0.62, 0.52, 0.38] : p.c === 'pedestrian' ? [0.95, 0.93, 0.88] : [0.82, 0.81, 0.78];
    const lift = p.c === 'pedestrian' ? 0.1 : 0.07;
    const yOf = (q) => geo.heightAt(q.x, q.z) + lift;
    const l = offsetPolyline(pts, -w / 2).map((q, i) => ({ x: q.x, y: yOf(pts[i]), z: q.z }));
    const r = offsetPolyline(pts, w / 2).map((q, i) => ({ x: q.x, y: yOf(pts[i]), z: q.z }));
    get(key, 'path', { color: true }).ribbon(l, r, { uAcross: w / 2, vScale: 2, color: col });
  }

  // Railways
  for (const rl of data.rails) {
    const pts0 = decodePts(rl.p);
    if (rl.t.length && rl.t.some(([a, b]) => b - a > 0.9)) continue;
    const pts = subdivide(pts0, 6);
    const cum = cumulative(pts);
    const total = cum[cum.length - 1];
    const bridges = rl.b.map(([a, b]) => {
      const p0 = pointAlong(pts, a * total, cum), p1 = pointAlong(pts, b * total, cum);
      return { s0: a * total, s1: b * total, h0: geo.heightAt(p0.x, p0.z), h1: geo.heightAt(p1.x, p1.z) };
    });
    const yOf = (q, s) => {
      for (const b of bridges) if (s >= b.s0 && s <= b.s1) return b.h0 + ((b.h1 - b.h0) * (s - b.s0)) / Math.max(1, b.s1 - b.s0) + 0.3;
      return geo.heightAt(q.x, q.z) + 0.25;
    };
    const mid = pts[pts.length >> 1];
    const key = chunkKey(mid.x, mid.z);
    const ys = pts.map((q, i) => yOf(q, cum[i]));
    const l = offsetPolyline(pts, -1.6).map((q, i) => ({ x: q.x, y: ys[i], z: q.z }));
    const r = offsetPolyline(pts, 1.6).map((q, i) => ({ x: q.x, y: ys[i], z: q.z }));
    get(key, 'ballast', {}).ribbon(l, r, { uAcross: 1, vScale: 3.2 });
    const sb = get(key, 'steel', {});
    for (const off of [-0.7175, 0.7175]) {
      const P = offsetPolyline(pts, off);
      const a = offsetPolyline(P, -0.04).map((q, i) => ({ x: q.x, y: ys[i] + 0.17, z: q.z }));
      const b = offsetPolyline(P, 0.04).map((q, i) => ({ x: q.x, y: ys[i] + 0.17, z: q.z }));
      sb.ribbon(a, b);
      sb.wall(b.map((q) => ({ ...q, y: q.y - 0.15 })), b);
      sb.wall(a.map((q) => ({ ...q, y: q.y - 0.15 })).reverse(), a.slice().reverse());
    }
  }

  const mats = { asphalt, sidewalk, marking, ballast, steel, concrete, path: pathMat };
  const out = new Map();
  for (const [key, kinds] of B) {
    const group = new THREE.Group();
    for (const [kind, mb] of Object.entries(kinds)) {
      if (mb.empty) continue;
      const geom = mb.build({ computeNormals: kind === 'concrete' || kind === 'steel' || kind === 'sidewalk' });
      const mesh = new THREE.Mesh(geom, mats[kind]);
      mesh.receiveShadow = true;
      mesh.castShadow = kind === 'concrete';
      mesh.name = 'road_' + kind;
      mesh.renderOrder = kind === 'marking' ? 2 : kind === 'asphalt' ? 1 : 0;
      group.add(mesh);
    }
    out.set(key, group);
  }
  return { chunks: out, profiles, materials: mats, makeProfile: (e) => profiles.get(e.id) || makeProfile(e, geo) };
}

/** Red bus-lane overlays (rebuilt when the director paints lanes). */
export function buildBusLanes(graph, geo, profiles) {
  const mb = new MeshBuilder({});
  for (const e of graph.edges) {
    if (!e.busLane) continue;
    const prof = profiles.get(e.id) || makeProfile(e, geo);
    const sub = subdivide(e.pts, 4);
    const cum = cumulative(sub);
    const hw = e.width / 2;
    const dirs = e.oneway === 0 ? [1, -1] : [e.oneway];
    for (const d of dirs) {
      const inner = offsetPolyline(sub, d * Math.max(0.2, hw - 3.2));
      const outer = offsetPolyline(sub, d * (hw - 0.15));
      const ys = sub.map((p, i) => prof(p.x, p.z, cum[i]).y + 0.02);
      const a = inner.map((p, i) => ({ x: p.x, y: ys[i], z: p.z }));
      const b = outer.map((p, i) => ({ x: p.x, y: ys[i], z: p.z }));
      if (d > 0) mb.ribbon(a, b, { vScale: 4 }); else mb.ribbon(b, a, { vScale: 4 });
    }
  }
  if (mb.empty) return null;
  const mat = new THREE.MeshStandardMaterial({ map: busLaneTexture(), roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 });
  const mesh = new THREE.Mesh(mb.build(), mat);
  mesh.receiveShadow = true;
  mesh.renderOrder = 2;
  return mesh;
}
