// Trees (instanced, streamed per chunk around the camera) and a far-distance forest canopy.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CHUNK } from './terrain.js';
import { mulberry32 } from '../core/geo.js';

function colorize(geom, hex) {
  const c = new THREE.Color(hex);
  const n = geom.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  geom.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geom;
}

function coniferGeometry() {
  const parts = [];
  const trunk = new THREE.CylinderGeometry(0.18, 0.28, 3, 6); trunk.translate(0, 1.5, 0); parts.push(colorize(trunk, 0x4a3524));
  const tiers = [[3.2, 6.5, 2.2], [2.5, 5.2, 5.6], [1.7, 4.2, 8.6], [0.9, 3.0, 11.2]];
  for (const [r, h, y] of tiers) { const c = new THREE.ConeGeometry(r, h, 7); c.translate(0, y + h / 2 - 1, 0); parts.push(colorize(c, 0x2c4a2a)); }
  const g = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)));
  g.computeVertexNormals();
  return g;
}

function deciduousGeometry() {
  const parts = [];
  const trunk = new THREE.CylinderGeometry(0.16, 0.26, 3.4, 6); trunk.translate(0, 1.7, 0); parts.push(colorize(trunk, 0x55402d));
  const crowns = [[2.6, 0, 5.4, 0], [1.9, 1.2, 4.6, 0.6], [2.0, -1.1, 5.0, -0.5], [1.7, 0.2, 6.8, -0.3]];
  for (const [r, x, y, z] of crowns) { const s = new THREE.IcosahedronGeometry(r, 1); s.translate(x, y, z); parts.push(colorize(s, 0x4d7a2f)); }
  const g = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)));
  g.computeVertexNormals();
  return g;
}

export function createVegetation(scene, geo, ground) {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true });
  const geoms = { conifer: coniferGeometry(), deciduous: deciduousGeometry() };
  // Classification raster from the painted ground canvas (one sample per 4 m).
  const gc = ground.canvas;
  const ctx = gc.getContext('2d', { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, gc.width, gc.height).data;
  const { x0, z0, x1, z1 } = geo.bounds;
  const sx = gc.width / (x1 - x0), sz = gc.height / (z1 - z0);
  const classify = (x, z) => {
    const px = Math.floor((x - x0) * sx), pz = Math.floor((z - z0) * sz);
    if (px < 0 || pz < 0 || px >= gc.width || pz >= gc.height) return 0;
    const i = (pz * gc.width + px) * 4;
    const r = img[i], g = img[i + 1], b = img[i + 2];
    if (r < 60 && g < 85 && g > 55 && b < 45) return 3; // forest
    if (g > r + 18 && g > b + 25) return r < 100 ? 2 : 1; // park/green / meadow
    if (Math.abs(r - 125) < 12 && Math.abs(g - 135) < 12 && Math.abs(b - 99) < 12) return 1.5; // residential gardens
    return 0;
  };

  const loaded = new Map();
  function buildChunk(ci, cj) {
    const rnd = mulberry32((ci * 73856093) ^ (cj * 19349663));
    const pos = { conifer: [], deciduous: [] };
    const xs = ci * CHUNK, zs = cj * CHUNK;
    const step = 9;
    for (let z = zs; z < zs + CHUNK; z += step) {
      for (let x = xs; x < xs + CHUNK; x += step) {
        const jx = x + rnd() * step, jz = z + rnd() * step;
        const k = classify(jx, jz);
        let p = 0;
        if (k === 3) p = 0.8; else if (k === 2) p = 0.22; else if (k === 1.5) p = 0.1; else if (k === 1) p = 0.02;
        if (rnd() > p) continue;
        const type = k === 3 ? (rnd() < 0.78 ? 'conifer' : 'deciduous') : (rnd() < 0.25 ? 'conifer' : 'deciduous');
        pos[type].push(jx, jz, 0.7 + rnd() * 0.7, rnd() * Math.PI * 2, rnd());
      }
    }
    const group = new THREE.Group();
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), t = new THREE.Vector3();
    const col = new THREE.Color();
    for (const type of ['conifer', 'deciduous']) {
      const arr = pos[type];
      const n = arr.length / 5;
      if (!n) continue;
      const im = new THREE.InstancedMesh(geoms[type], material, n);
      for (let i = 0; i < n; i++) {
        const x = arr[i * 5], z = arr[i * 5 + 1], sc = arr[i * 5 + 2], rot = arr[i * 5 + 3], v = arr[i * 5 + 4];
        t.set(x, geo.heightAt(x, z) - 0.2, z);
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rot);
        s.set(sc, sc * (0.85 + v * 0.4), sc);
        m.compose(t, q, s);
        im.setMatrixAt(i, m);
        col.setHSL(0.27 + (v - 0.5) * 0.06, 0.35 + v * 0.2, 0.75 + v * 0.35);
        im.setColorAt(i, col);
      }
      im.castShadow = true;
      im.receiveShadow = false;
      im.computeBoundingSphere();
      group.add(im);
    }
    group.name = `trees_${ci}_${cj}`;
    return group;
  }

  // Far canopy: terrain-following shell over forest cells, visible beyond the tree radius.
  const canopyMat = new THREE.MeshStandardMaterial({ color: 0x29401f, roughness: 1, flatShading: true });
  const canopy = new Map();
  {
    const cell = 40;
    const nxc = Math.floor((x1 - x0) / cell), nzc = Math.floor((z1 - z0) / cell);
    const forest = new Uint8Array((nxc + 1) * (nzc + 1));
    for (let j = 0; j <= nzc; j++) for (let i = 0; i <= nxc; i++) forest[j * (nxc + 1) + i] = classify(x0 + i * cell, z0 + j * cell) === 3 ? 1 : 0;
    const byChunk = new Map();
    const rnd = mulberry32(99);
    for (let j = 0; j < nzc; j++) for (let i = 0; i < nxc; i++) {
      const f = (a, b) => forest[(j + b) * (nxc + 1) + i + a];
      if (!(f(0, 0) && f(1, 0) && f(0, 1) && f(1, 1))) continue;
      const xa = x0 + i * cell, za = z0 + j * cell;
      const key = `${Math.floor((xa + cell / 2) / CHUNK)},${Math.floor((za + cell / 2) / CHUNK)}`;
      let arr = byChunk.get(key);
      if (!arr) byChunk.set(key, (arr = []));
      const y = (x, z) => geo.heightAt(x, z) + 11 + rnd() * 5;
      const A = [xa, y(xa, za), za], B = [xa + cell, y(xa + cell, za), za], C = [xa, y(xa, za + cell), za + cell], D = [xa + cell, y(xa + cell, za + cell), za + cell];
      arr.push(...A, ...C, ...D, ...A, ...D, ...B);
    }
    for (const [key, arr] of byChunk) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
      g.computeVertexNormals();
      const mesh = new THREE.Mesh(g, canopyMat);
      mesh.name = 'canopy';
      canopy.set(key, mesh);
      scene.add(mesh);
    }
  }

  const RADIUS = 1300;
  let budget = 2;
  function update(cam) {
    const ci = Math.floor(cam.x / CHUNK), cj = Math.floor(cam.z / CHUNK);
    const r = Math.ceil(RADIUS / CHUNK);
    budget = 2; // limit chunk builds per frame to avoid hitches
    const want = new Set();
    for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) {
      const cx = (ci + i + 0.5) * CHUNK, cz = (cj + j + 0.5) * CHUNK;
      if (Math.hypot(cx - cam.x, cz - cam.z) > RADIUS + CHUNK * 0.7) continue;
      const key = `${ci + i},${cj + j}`;
      want.add(key);
      if (!loaded.has(key) && budget > 0) {
        budget--;
        const g = buildChunk(ci + i, cj + j);
        scene.add(g);
        loaded.set(key, g);
      }
    }
    for (const [key, g] of loaded) {
      if (!want.has(key)) {
        const [a, b] = key.split(',').map(Number);
        if (Math.hypot((a + 0.5) * CHUNK - cam.x, (b + 0.5) * CHUNK - cam.z) > RADIUS + CHUNK * 2) {
          scene.remove(g);
          g.traverse((o) => { if (o.isInstancedMesh) o.dispose(); });
          loaded.delete(key);
        }
      }
    }
    for (const [key, mesh] of canopy) {
      const [a, b] = key.split(',').map(Number);
      const d = Math.hypot((a + 0.5) * CHUNK - cam.x, (b + 0.5) * CHUNK - cam.z);
      mesh.visible = !(loaded.has(key) && d < RADIUS);
    }
  }

  return { update, classify, loaded };
}
