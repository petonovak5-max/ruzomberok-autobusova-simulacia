// AI car traffic around the camera: cars wander the road graph in the right-hand lane,
// keep distance (IDM), stop at red lights and give way at busy junctions.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { pointAlong } from '../core/geo.js';

const CAR_CLASSES = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'living_street']);
const SPAWN_R = 650, DESPAWN_R = 900;
const CAR_LEN = 4.4;
const PALETTE = [0xf2f2f2, 0x1b1b1d, 0x8f959c, 0x5d636a, 0x9b1b1f, 0x1e3f73, 0x2a5f3a, 0xc9c3b4, 0x3a2f2a, 0x6f7f95, 0xd8d8d0, 0x23262c];

function carGeometry() {
  const parts = [];
  const body = new THREE.BoxGeometry(1.78, 0.62, 4.4); body.translate(0, 0.55, 0); parts.push(body);
  const cabin = new THREE.BoxGeometry(1.56, 0.52, 2.3); cabin.translate(0, 1.11, 0.25); parts.push(cabin);
  for (const [x, z] of [[-0.8, -1.35], [0.8, -1.35], [-0.8, 1.4], [0.8, 1.4]]) {
    const w = new THREE.CylinderGeometry(0.32, 0.32, 0.22, 10); w.rotateZ(Math.PI / 2); w.translate(x, 0.32, z); parts.push(w);
  }
  const g = mergeGeometries(parts.map((p) => p.toNonIndexed()));
  // vertex colours: paint body; dark glass band on cabin; black tyres
  const pos = g.attributes.position;
  const col = new Float32Array(pos.count * 3);
  let vi = 0;
  parts.forEach((p, k) => {
    const n = p.index ? p.index.count : p.attributes.position.count;
    for (let i = 0; i < n; i++, vi++) {
      let c = [1, 1, 1];
      if (k === 1) c = [0.18, 0.22, 0.27];
      if (k >= 2) c = [0.09, 0.09, 0.09];
      col[vi * 3] = c[0]; col[vi * 3 + 1] = c[1]; col[vi * 3 + 2] = c[2];
    }
  });
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

function lightsGeometry() {
  const head = new THREE.PlaneGeometry(1.5, 0.14); head.rotateY(Math.PI); head.translate(0, 0.68, -2.205);
  return head;
}

export function createTraffic(scene, graph, geo, roads, opts = {}) {
  const maxCars = opts.maxCars || 90;
  const mesh = new THREE.InstancedMesh(carGeometry(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.35 }), maxCars);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.castShadow = true;
  mesh.frustumCulled = false;
  mesh.count = 0;
  const tail = new THREE.InstancedMesh(lightsGeometry().rotateY(Math.PI), new THREE.MeshBasicMaterial({ color: 0xff2a1a }), maxCars);
  tail.instanceMatrix.setUsage(THREE.DynamicDrawUsage); tail.frustumCulled = false; tail.count = 0;
  const headL = new THREE.InstancedMesh(lightsGeometry(), new THREE.MeshBasicMaterial({ color: 0xfff6dd }), maxCars);
  headL.instanceMatrix.setUsage(THREE.DynamicDrawUsage); headL.frustumCulled = false; headL.count = 0;
  scene.add(mesh, tail, headL);
  const colors = PALETTE.map((c) => new THREE.Color(c));

  const cars = [];
  const tmp = new THREE.Object3D();
  let density = opts.density ?? 1;
  let rng = 12345;
  const rnd = () => { rng = (rng * 1664525 + 1013904223) >>> 0; return rng / 4294967296; };

  const candidates = graph.edges.filter((e) => e.drivable && CAR_CLASSES.has(e.cls) && e.len > 25);
  const edgeLift = (e, x, z, s) => {
    const prof = roads.profiles.get(e.id);
    return prof ? prof(x, z, s).y : geo.heightAt(x, z) + 0.15;
  };

  function laneOffset(e) { return e.oneway ? 0 : Math.min(1.8, e.width / 4 + 0.15); }

  function pose(c) {
    const e = graph.edges[c.edge];
    const sAlong = c.dir === 1 ? c.s : e.len - c.s;
    const p = pointAlong(e.pts, sAlong, e.cum);
    const dx = p.dx * c.dir, dz = p.dz * c.dir;
    const off = laneOffset(e);
    c.x = p.x - dz * off; c.z = p.z + dx * off;
    c.fx = dx; c.fz = dz;
    c.y = edgeLift(e, c.x, c.z, sAlong);
  }

  function spawn(cam) {
    for (let tries = 0; tries < 12; tries++) {
      const e = candidates[Math.floor(rnd() * candidates.length)];
      const mid = e.pts[Math.floor(e.pts.length / 2)];
      const d = Math.hypot(mid.x - cam.x, mid.z - cam.z);
      if (d > SPAWN_R || d < 120) continue;
      const dir = e.oneway === 1 ? 1 : e.oneway === -1 ? -1 : rnd() < 0.5 ? 1 : -1;
      const c = { edge: e.id, dir, s: rnd() * e.len * 0.8, v: Math.min(e.speed, 50) / 3.6 * 0.7, color: Math.floor(rnd() * colors.length), wait: 0, aggr: 0.85 + rnd() * 0.3 };
      pose(c);
      // avoid spawning on top of another vehicle
      if (cars.some((o) => Math.abs(o.x - c.x) + Math.abs(o.z - c.z) < 12)) continue;
      cars.push(c);
      return;
    }
  }

  function chooseNext(c) {
    const e = graph.edges[c.edge];
    const node = c.dir === 1 ? e.z : e.a;
    const outs = graph.nodes[node].out.filter((o) => o.edge !== c.edge && CAR_CLASSES.has(graph.edges[o.edge].cls));
    if (!outs.length) return null;
    // prefer going roughly straight, weighted by road importance
    let best = null, bw = -1;
    for (const o of outs) {
      const ne = graph.edges[o.edge];
      const p = ne.pts.length > 1 ? (o.dir === 1 ? [ne.pts[0], ne.pts[1]] : [ne.pts[ne.pts.length - 1], ne.pts[ne.pts.length - 2]]) : null;
      let straight = 0.5;
      if (p) {
        const dx = p[1].x - p[0].x, dz = p[1].z - p[0].z, l = Math.hypot(dx, dz) || 1;
        straight = (dx * c.fx + dz * c.fz) / l;
      }
      if (straight < -0.6) continue; // no U-turns
      const imp = { primary: 3, secondary: 2.5, tertiary: 2, residential: 1, unclassified: 1, living_street: 0.4 }[ne.cls] || 1;
      const w = (1 + straight) * imp * (0.4 + rnd());
      if (w > bw) { bw = w; best = o; }
    }
    return best ? { node, ...best } : null;
  }

  /** Distance to the nearest obstacle ahead of the car (other car, bus) and its speed. */
  function leader(c, others) {
    let gap = 80, lv = 0;
    for (const o of others) {
      if (o === c) continue;
      const rx = o.x - c.x, rz = o.z - c.z;
      const ahead = rx * c.fx + rz * c.fz;
      if (ahead <= 0 || ahead > 80) continue;
      const lat = Math.abs(-rx * c.fz + rz * c.fx);
      if (lat > 2.0) continue;
      const hd = (o.fx * c.fx + o.fz * c.fz);
      if (hd < 0.2) continue;
      const g = ahead - (o.halfLen || CAR_LEN / 2) - CAR_LEN / 2;
      if (g < gap) { gap = g; lv = o.v || 0; }
    }
    return { gap, lv };
  }

  /** junction occupancy for give-way */
  const nodeBusy = new Map();

  function update(dt, cam, clockSec, signalState, buses, night) {
    // population control
    const target = Math.round(maxCars * density * 0.85);
    for (let i = cars.length - 1; i >= 0; i--) {
      const c = cars[i];
      if (Math.hypot(c.x - cam.x, c.z - cam.z) > DESPAWN_R) cars.splice(i, 1);
    }
    let spawns = 0;
    while (cars.length < target && spawns++ < 3) spawn(cam);
    while (cars.length > target) cars.pop();

    const obstacles = cars.concat(buses);
    nodeBusy.clear();
    for (const c of cars) {
      const e = graph.edges[c.edge];
      const toEnd = e.len - c.s;
      if (toEnd < 12) {
        const node = c.dir === 1 ? e.z : e.a;
        if (!nodeBusy.has(node)) nodeBusy.set(node, c);
      }
    }

    for (const c of cars) {
      const e = graph.edges[c.edge];
      const vmax = (Math.min(e.speed, 50) / 3.6) * c.aggr * (e.cls === 'residential' ? 0.75 : 1);
      // IDM
      const { gap, lv } = leader(c, obstacles);
      const s0 = 2.5, T = 1.3, a = 1.6, b = 2.4;
      const sStar = s0 + Math.max(0, c.v * T + (c.v * (c.v - lv)) / (2 * Math.sqrt(a * b)));
      let acc = a * (1 - Math.pow(c.v / Math.max(1, vmax), 4) - Math.pow(sStar / Math.max(0.5, gap), 2));
      // signals / junctions at the end of the edge
      const toEnd = e.len - c.s;
      const node = c.dir === 1 ? e.z : e.a;
      if (toEnd < 60) {
        const st = signalState(node, c.edge, c.dir);
        let stopDist = null;
        if (st === 'R' || (st === 'A' && toEnd > (c.v * c.v) / 5 + 2)) stopDist = toEnd - 6;
        else if (st === null && graph.nodes[node].out.length > 2) {
          const holder = nodeBusy.get(node);
          if (holder && holder !== c) stopDist = toEnd - 6;
          else acc = Math.min(acc, (Math.min(vmax, 7) - c.v) * 1.2);
        }
        if (stopDist !== null) {
          const need = stopDist > 0.3 ? -(c.v * c.v) / (2 * stopDist) : -6;
          acc = Math.min(acc, need * 1.15);
        }
      }
      c.v = Math.max(0, c.v + Math.max(-7, acc) * dt);
      c.braking = acc < -0.8 || c.v < 0.3;
      c.s += c.v * dt;
      // move to the next edge
      let guard = 0;
      while (c.s > graph.edges[c.edge].len && guard++ < 4) {
        const nx = chooseNext(c);
        const prevLen = graph.edges[c.edge].len;
        if (!nx) { c.s = prevLen; c.v = 0; c.dead = true; break; }
        c.s -= prevLen;
        c.edge = nx.edge; c.dir = nx.dir;
      }
      pose(c);
    }
    for (let i = cars.length - 1; i >= 0; i--) if (cars[i].dead) cars.splice(i, 1);

    // instances
    let n = 0;
    for (const c of cars) {
      tmp.position.set(c.x, c.y, c.z);
      tmp.rotation.set(0, Math.atan2(-c.fx, -c.fz), 0);
      tmp.scale.set(1, 1, 1);
      tmp.updateMatrix();
      mesh.setMatrixAt(n, tmp.matrix);
      mesh.setColorAt(n, colors[c.color]);
      tail.setMatrixAt(n, tmp.matrix);
      headL.setMatrixAt(n, tmp.matrix);
      n++;
    }
    mesh.count = n; tail.count = n; headL.count = night > 0.4 ? n : 0;
    mesh.instanceMatrix.needsUpdate = true; tail.instanceMatrix.needsUpdate = true; headL.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    tail.material.color.setRGB(1, 0.16, 0.1).multiplyScalar(night > 0.4 ? 1.4 : 0.7);
  }

  return {
    update, cars,
    setDensity: (d) => { density = Math.max(0, Math.min(1.5, d)); },
    get density() { return density; },
  };
}
