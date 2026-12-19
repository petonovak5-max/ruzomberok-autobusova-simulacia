// Extruded buildings with facade textures, gabled/hipped/flat roofs and night windows.
import * as THREE from 'three';
import { MeshBuilder } from './meshBuilder.js';
import { chunkKey } from './terrain.js';
import { facadeTexture, roofTexture, flatRoofTexture } from './textures.js';
import { mulberry32 } from '../core/geo.js';

const PALETTE = {
  panel: ['#f2efe6', '#efe4c4', '#e6eef2', '#f1d9c4', '#dfe9d2', '#f4e7a8', '#d9dde3', '#f0cfc0', '#e9e0d0'],
  house: ['#f3efe4', '#e8d9b8', '#dcd3c3', '#f1e3b1', '#e9e2d6', '#cfc8bb', '#efd7c2', '#f6f3ea'],
  industrial: ['#b8b7b2', '#a9aaa8', '#c5c1b8', '#9ea3a6', '#cfcbc0'],
  commercial: ['#e7e8ea', '#d6dadd', '#f0ede6', '#c9d4dc'],
  historic: ['#f0d68a', '#ecc6a8', '#f3ecd8', '#e7d2a6', '#d9b98c', '#f2e1b8', '#e4c3c3'],
};
const ROOFS = ['#8f3b26', '#7a3424', '#5b5552', '#3e3d3f', '#9b4a2c', '#6e2f23'];

const NAMESTIE = { lat: 49.0812, lon: 19.3030 };

function hexToRgb(h) {
  const n = parseInt(h.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255].map((c) => Math.pow(c, 2.2));
}

function minAreaRect(ring) {
  let best = null;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const ang = Math.atan2(b.z - a.z, b.x - a.x);
    const c = Math.cos(ang), s = Math.sin(ang);
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const p of ring) {
      const u = p.x * c + p.z * s, v = -p.x * s + p.z * c;
      if (u < minU) minU = u; if (u > maxU) maxU = u;
      if (v < minV) minV = v; if (v > maxV) maxV = v;
    }
    const area = (maxU - minU) * (maxV - minV);
    if (!best || area < best.area) best = { area, c, s, minU, maxU, minV, maxV };
  }
  return best;
}

function polyArea(ring) {
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length];
    a += p.x * q.z - q.x * p.z;
  }
  return Math.abs(a) / 2;
}

export function buildBuildings(data, geo) {
  const center = geo.toLocal(NAMESTIE.lat, NAMESTIE.lon);
  const styles = ['panel', 'house', 'industrial', 'commercial', 'historic'];
  const wallMats = {};
  for (const st of styles) {
    const t = facadeTexture(st);
    wallMats[st] = new THREE.MeshStandardMaterial({
      map: t.map, vertexColors: true, roughness: 0.88, metalness: 0,
      emissiveMap: t.emissive, emissive: new THREE.Color(0xffc879), emissiveIntensity: 0,
    });
  }
  const roofMat = new THREE.MeshStandardMaterial({ map: roofTexture(), vertexColors: true, roughness: 0.8, side: THREE.DoubleSide });
  const flatMat = new THREE.MeshStandardMaterial({ map: flatRoofTexture(), vertexColors: true, roughness: 0.95 });

  const B = new Map();
  const get = (key, kind) => {
    let c = B.get(key);
    if (!c) B.set(key, (c = {}));
    if (!c[kind]) c[kind] = new MeshBuilder({ color: true });
    return c[kind];
  };

  // Collision index (10 m cells → building ids)
  const footprints = [];
  const CI = 20;
  const cgrid = new Map();

  for (let bi = 0; bi < data.buildings.length; bi++) {
    const b = data.buildings[bi];
    const ring = [];
    for (let i = 0; i < b.p.length; i += 2) ring.push({ x: b.p[i] / 10, z: b.p[i + 1] / 10 });
    if (ring.length < 3) continue;
    let cx = 0, cz = 0;
    for (const p of ring) { cx += p.x; cz += p.z; }
    cx /= ring.length; cz /= ring.length;
    const area = polyArea(ring);
    const rnd = mulberry32((bi * 2654435761) >>> 0);
    let gmin = Infinity, gmax = -Infinity;
    for (const p of ring) { const g = geo.heightAt(p.x, p.z); if (g < gmin) gmin = g; if (g > gmax) gmax = g; }
    const base = gmin - 0.4;
    const h = b.h;
    const top = gmin + h + (gmax - gmin) * 0.6;
    const cls = b.c || '';
    const dCenter = Math.hypot(cx - center.x, cz - center.z);
    let style;
    if (['industrial', 'warehouse', 'manufacture', 'garage', 'garages', 'shed', 'barn', 'farm_auxiliary', 'service'].includes(cls) || (area > 1600 && h < 17)) style = 'industrial';
    else if (['retail', 'commercial', 'supermarket', 'office'].includes(cls)) style = 'commercial';
    else if (dCenter < 260 && h >= 7) style = 'historic';
    else if (h >= 12 || cls === 'apartments') style = 'panel';
    else style = 'house';
    if (h < 3.5 && style !== 'industrial') style = 'industrial';
    const pal = PALETTE[style];
    const wc = hexToRgb(pal[Math.floor(rnd() * pal.length)]);
    const key = chunkKey(cx, cz);
    const wb = get(key, 'w_' + style);

    // walls: one quad per footprint edge, flat normals
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], c = ring[(i + 1) % ring.length];
      const dx = c.x - a.x, dz = c.z - a.z, L = Math.hypot(dx, dz);
      if (L < 0.05) continue;
      // outward normal for a ring that is CCW seen from above (= CW in x/z maths): right-hand side
      const nx = -dz / L, nz = dx / L;
      const u0 = 0, u1 = L < 1.6 ? 0.22 : Math.max(1, Math.round(L / 3));
      const v0 = 0, v1 = (top - base) / 3;
      const i0 = wb.vertex(a.x, base, a.z, nx, 0, nz, u0, v0, ...wc);
      const i1 = wb.vertex(c.x, base, c.z, nx, 0, nz, u1, v0, ...wc);
      const i2 = wb.vertex(c.x, top, c.z, nx, 0, nz, u1, v1, ...wc);
      const i3 = wb.vertex(a.x, top, a.z, nx, 0, nz, u0, v1, ...wc);
      wb.quad(i0, i1, i2, i3);
    }

    // roof
    const rect = minAreaRect(ring);
    const rc = hexToRgb(ROOFS[Math.floor(rnd() * ROOFS.length)]);
    const pitched = b.r > 0 && rect && area / rect.area > 0.82 && style !== 'panel' && style !== 'commercial';
    if (pitched) {
      const { c, s } = rect;
      let { minU, maxU, minV, maxV } = rect;
      const ov = 0.45;
      minU -= ov; maxU += ov; minV -= ov; maxV += ov;
      const lenU = maxU - minU, lenV = maxV - minV;
      const alongU = lenU >= lenV;
      const half = (alongU ? lenV : lenU) / 2;
      const rh = Math.min(6.5, half * Math.tan((style === 'historic' ? 42 : 36) * Math.PI / 180));
      const toW = (u, v) => ({ x: u * c - v * s, z: u * s + v * c });
      const midV = (minV + maxV) / 2, midU = (minU + maxU) / 2;
      const hip = b.r === 2 || style === 'historic' ? half : 0;
      let P; // eave corners + ridge points in (u,v)
      if (alongU) P = { e: [[minU, minV], [maxU, minV], [maxU, maxV], [minU, maxV]], r: [[minU + hip, midV], [maxU - hip, midV]] };
      else P = { e: [[minU, minV], [maxU, minV], [maxU, maxV], [minU, maxV]], r: [[midU, minV + hip], [midU, maxV - hip]] };
      const eaveY = top - 0.15;
      const E = P.e.map(([u, v]) => ({ ...toW(u, v), y: eaveY }));
      const R = P.r.map(([u, v]) => ({ ...toW(u, v), y: eaveY + rh }));
      const rb = get(key, 'roof');
      const face = (pts, mb, col) => {
        // flat-shaded polygon (3 or 4 points), normal computed from first triangle
        const [p0, p1, p2] = pts;
        const ux = p1.x - p0.x, uy = p1.y - p0.y, uz = p1.z - p0.z;
        const vx = p2.x - p0.x, vy = p2.y - p0.y, vz = p2.z - p0.z;
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const nl = Math.hypot(nx, ny, nz) || 1;
        nx /= nl; ny /= nl; nz /= nl;
        const fcx = pts.reduce((a2, p) => a2 + p.x, 0) / pts.length, fcz = pts.reduce((a2, p) => a2 + p.z, 0) / pts.length;
        const flip = Math.abs(ny) < 0.15 ? (fcx - cx) * nx + (fcz - cz) * nz < 0 : ny < 0;
        if (flip) { pts = pts.slice().reverse(); nx = -nx; ny = -ny; nz = -nz; }
        const ids = pts.map((p) => mb.vertex(p.x, p.y, p.z, nx, ny, nz, (p.x * (1 - Math.abs(nx)) + p.z * Math.abs(nx)) / 4, p.y / 4 + (p.x * nx + p.z * nz) / 4, ...col));
        if (ids.length === 3) mb.tri(ids[0], ids[1], ids[2]);
        else mb.quad(ids[0], ids[1], ids[2], ids[3]);
      };
      // E0-E1 is along u at v=min; with alongU the slopes are E0,E1,R1,R0 and E2,E3,R0,R1
      if (alongU) {
        face([E[0], E[1], R[1], R[0]], rb, rc);
        face([E[2], E[3], R[0], R[1]], rb, rc);
        if (hip > 0) { face([E[1], E[2], R[1]], rb, rc); face([E[3], E[0], R[0]], rb, rc); }
        else { face([E[1], E[2], R[1]], wb, wc); face([E[3], E[0], R[0]], wb, wc); }
      } else {
        face([E[1], E[2], R[1], R[0]], rb, rc);
        face([E[3], E[0], R[0], R[1]], rb, rc);
        if (hip > 0) { face([E[0], E[1], R[0]], rb, rc); face([E[2], E[3], R[1]], rb, rc); }
        else { face([E[0], E[1], R[0]], wb, wc); face([E[2], E[3], R[1]], wb, wc); }
      }
    } else {
      const fb = get(key, 'flat');
      const contour = ring.map((p) => new THREE.Vector2(p.x, p.z));
      const tris = THREE.ShapeUtils.triangulateShape(contour, []);
      const fc = style === 'industrial' ? [0.25, 0.25, 0.25] : [0.33, 0.33, 0.34];
      const ids = ring.map((p) => fb.vertex(p.x, top, p.z, 0, 1, 0, p.x / 8, p.z / 8, ...fc));
      for (const t of tris) {
        // ensure CCW from above
        const [a, c2, d] = t;
        const A = ring[a], C = ring[c2], D = ring[d];
        const cross = (C.x - A.x) * (D.z - A.z) - (C.z - A.z) * (D.x - A.x);
        if (cross < 0) fb.tri(ids[a], ids[c2], ids[d]); else fb.tri(ids[a], ids[d], ids[c2]);
      }
      // parapet edge strip for panel blocks
      if (style === 'panel' || style === 'commercial') {
        for (let i = 0; i < ring.length; i++) {
          const a = ring[i], c = ring[(i + 1) % ring.length];
          const dx = c.x - a.x, dz = c.z - a.z, L = Math.hypot(dx, dz);
          if (L < 0.05) continue;
          const nx = -dz / L, nz = dx / L;
          const i0 = wb.vertex(a.x, top, a.z, nx, 0, nz, 0, 0.98, ...wc.map((v) => v * 0.8));
          const i1 = wb.vertex(c.x, top, c.z, nx, 0, nz, 0.01, 0.98, ...wc.map((v) => v * 0.8));
          const i2 = wb.vertex(c.x, top + 0.6, c.z, nx, 0, nz, 0.01, 0.99, ...wc.map((v) => v * 0.8));
          const i3 = wb.vertex(a.x, top + 0.6, a.z, nx, 0, nz, 0, 0.99, ...wc.map((v) => v * 0.8));
          wb.quad(i0, i1, i2, i3);
        }
      }
    }

    // Church towers (e.g. Kostol sv. Ondreja on Námestie A. Hlinku)
    if (['church', 'cathedral'].includes(cls) && rect) {
      const { c, s, minU, maxU, minV, maxV } = rect;
      const alongU = maxU - minU >= maxV - minV;
      const tw = Math.min(7, (alongU ? maxV - minV : maxU - minU) * 0.6);
      const tu = alongU ? minU + tw / 2 : (minU + maxU) / 2;
      const tv = alongU ? (minV + maxV) / 2 : minV + tw / 2;
      const tc = { x: tu * c - tv * s, z: tu * s + tv * c };
      const th = top + 22;
      const sq = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a2, b2]) => ({ x: tc.x + (a2 * c - b2 * s) * tw / 2, z: tc.z + (a2 * s + b2 * c) * tw / 2 }));
      // ensure CCW-from-above order (=CW in x/z maths)
      const cr = (sq[1].x - sq[0].x) * (sq[2].z - sq[0].z) - (sq[1].z - sq[0].z) * (sq[2].x - sq[0].x);
      if (cr > 0) sq.reverse();
      const hb = get(key, 'w_historic');
      const tcol = hexToRgb('#f3ecd8');
      for (let i = 0; i < 4; i++) {
        const a = sq[i], d = sq[(i + 1) % 4];
        const dx = d.x - a.x, dz = d.z - a.z, L = Math.hypot(dx, dz);
        const nx = -dz / L, nz = dx / L;
        const i0 = hb.vertex(a.x, base, a.z, nx, 0, nz, 0, 0, ...tcol);
        const i1 = hb.vertex(d.x, base, d.z, nx, 0, nz, 1, 0, ...tcol);
        const i2 = hb.vertex(d.x, th, d.z, nx, 0, nz, 1, (th - base) / 3, ...tcol);
        const i3 = hb.vertex(a.x, th, a.z, nx, 0, nz, 0, (th - base) / 3, ...tcol);
        hb.quad(i0, i1, i2, i3);
      }
      const rb = get(key, 'roof');
      const apex = { x: tc.x, y: th + 12, z: tc.z };
      const sc = hexToRgb('#2f4f45'); // copper-green spire
      for (let i = 0; i < 4; i++) {
        const a = sq[i], d = sq[(i + 1) % 4];
        const pts = [{ x: a.x, y: th, z: a.z }, { x: d.x, y: th, z: d.z }, apex];
        const ux = pts[1].x - pts[0].x, uy = 0, uz = pts[1].z - pts[0].z;
        const vx = apex.x - pts[0].x, vy = apex.y - th, vz = apex.z - pts[0].z;
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const nl = Math.hypot(nx, ny, nz); nx /= nl; ny /= nl; nz /= nl;
        const ids = pts.map((p) => rb.vertex(p.x, p.y, p.z, nx, ny, nz, p.x / 4, p.y / 4, ...sc));
        if (ny >= 0) rb.tri(ids[0], ids[1], ids[2]); else rb.tri(ids[0], ids[2], ids[1]);
      }
    }

    // collision footprint
    const fid = footprints.length;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of ring) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z); }
    footprints.push({ ring, minX, maxX, minZ, maxZ, h: top - base, base });
    for (let gx = Math.floor(minX / CI); gx <= Math.floor(maxX / CI); gx++) {
      for (let gz = Math.floor(minZ / CI); gz <= Math.floor(maxZ / CI); gz++) {
        const k = gx * 100003 + gz;
        let arr = cgrid.get(k);
        if (!arr) cgrid.set(k, (arr = []));
        arr.push(fid);
      }
    }
  }

  const out = new Map();
  for (const [key, kinds] of B) {
    const group = new THREE.Group();
    for (const [kind, mb] of Object.entries(kinds)) {
      if (mb.empty) continue;
      const mat = kind === 'roof' ? roofMat : kind === 'flat' ? flatMat : wallMats[kind.slice(2)];
      const mesh = new THREE.Mesh(mb.build(), mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.name = 'bld_' + kind;
      group.add(mesh);
    }
    out.set(key, group);
  }

  function nearby(x, z, r) {
    const res = new Set();
    for (let gx = Math.floor((x - r) / CI); gx <= Math.floor((x + r) / CI); gx++) {
      for (let gz = Math.floor((z - r) / CI); gz <= Math.floor((z + r) / CI); gz++) {
        const arr = cgrid.get(gx * 100003 + gz);
        if (arr) for (const f of arr) res.add(footprints[f]);
      }
    }
    return res;
  }

  function setNight(level) {
    for (const m of Object.values(wallMats)) m.emissiveIntensity = level * 0.85;
  }

  return { chunks: out, footprints, nearby, setNight, materials: { wallMats, roofMat, flatMat } };
}
