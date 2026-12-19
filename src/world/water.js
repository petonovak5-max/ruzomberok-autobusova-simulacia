// Rivers (Váh, Revúca, streams) as draped reflective surfaces.
import * as THREE from 'three';
import { MeshBuilder } from './meshBuilder.js';
import { decodePts, offsetPolyline } from '../core/geo.js';
import { subdivide } from './roads.js';

export function buildWater(data, geo) {
  const mb = new MeshBuilder({});
  for (const p of data.water.polys) {
    const ring = decodePts(p.p);
    if (ring.length > 1 && Math.hypot(ring[0].x - ring[ring.length - 1].x, ring[0].z - ring[ring.length - 1].z) < 0.01) ring.pop();
    if (ring.length < 3) continue;
    const tris = THREE.ShapeUtils.triangulateShape(ring.map((q) => new THREE.Vector2(q.x, q.z)), []);
    const ids = ring.map((q) => mb.vertex(q.x, geo.heightAt(q.x, q.z) + 0.18, q.z, 0, 1, 0, q.x / 20, q.z / 20));
    for (const [a, b, c] of tris) {
      const A = ring[a], B = ring[b], C = ring[c];
      const cross = (B.x - A.x) * (C.z - A.z) - (B.z - A.z) * (C.x - A.x);
      if (cross < 0) mb.tri(ids[a], ids[b], ids[c]); else mb.tri(ids[a], ids[c], ids[b]);
    }
  }
  for (const l of data.water.lines) {
    const w = l.c === 'river' ? 24 : l.c === 'stream' ? 3.2 : 2.2;
    const pts = subdivide(decodePts(l.p), 8);
    if (pts.length < 2) continue;
    const ys = pts.map((q) => geo.heightAt(q.x, q.z) + (l.c === 'river' ? 0.16 : 0.12));
    const L = offsetPolyline(pts, -w / 2).map((q, i) => ({ x: q.x, y: ys[i], z: q.z }));
    const R = offsetPolyline(pts, w / 2).map((q, i) => ({ x: q.x, y: ys[i], z: q.z }));
    mb.ribbon(L, R, { worldUV: 20 });
  }
  const mat = new THREE.MeshStandardMaterial({
    color: 0x30535c, roughness: 0.08, metalness: 0.35, transparent: true, opacity: 0.92,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  const mesh = new THREE.Mesh(mb.build(), mat);
  mesh.receiveShadow = true;
  mesh.name = 'water';
  mesh.renderOrder = 1;
  return mesh;
}
