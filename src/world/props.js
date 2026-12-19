// Street furniture: street lamps along urban roads and traffic signals with a working cycle.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { subdivide } from './roads.js';
import { offsetPolyline, cumulative, pointAlong } from '../core/geo.js';

const LAMP_CLASSES = new Set(['primary', 'secondary', 'tertiary', 'residential', 'trunk']);

function lampGeometry() {
  const pole = new THREE.CylinderGeometry(0.07, 0.11, 8, 6); pole.translate(0, 4, 0);
  const arm = new THREE.BoxGeometry(0.08, 0.08, 1.6); arm.translate(0, 7.9, -0.8);
  const head = new THREE.BoxGeometry(0.34, 0.14, 0.7); head.translate(0, 7.85, -1.55);
  return mergeGeometries([pole, arm, head]);
}

export function createProps(scene, graph, geo, data, buildingsIndex) {
  // ---------------------------------------------------------------- lamps
  const lampMat = new THREE.MeshStandardMaterial({ color: 0x5b6066, roughness: 0.5, metalness: 0.6 });
  const glowMat = new THREE.MeshBasicMaterial({ color: 0xffe0a0 });
  const lamps = [];
  for (const e of graph.edges) {
    if (!e.drivable || !LAMP_CLASSES.has(e.cls) || e.len < 20) continue;
    const near = buildingsIndex.nearby(e.pts[0].x, e.pts[0].z, 30).size + buildingsIndex.nearby(e.pts[e.pts.length - 1].x, e.pts[e.pts.length - 1].z, 30).size;
    if (near < 2) continue;
    const off = e.width / 2 + 0.8;
    const side = e.cls === 'residential' ? [1] : [1, -1];
    for (const sd of side) {
      const P = offsetPolyline(e.pts, sd * off);
      const cum = cumulative(P);
      for (let s = 12; s < cum[cum.length - 1] - 6; s += 32) {
        const p = pointAlong(P, s, cum);
        // The arm is modelled along local -z; rotate it so that it points to the road centre,
        // i.e. along -sd × right-normal = (sd·dz, -sd·dx).
        lamps.push({ x: p.x, z: p.z, yaw: Math.atan2(-sd * p.dz, sd * p.dx) });
      }
    }
  }
  const lg = lampGeometry();
  const lampMesh = new THREE.InstancedMesh(lg, lampMat, lamps.length);
  const glowGeo = new THREE.BoxGeometry(0.3, 0.04, 0.62); glowGeo.translate(0, 7.77, -1.55);
  const glowMesh = new THREE.InstancedMesh(glowGeo, glowMat, lamps.length);
  const m = new THREE.Matrix4();
  lamps.forEach((l, i) => {
    m.makeRotationY(l.yaw);
    m.setPosition(l.x, geo.heightAt(l.x, l.z) + 0.1, l.z);
    lampMesh.setMatrixAt(i, m);
    glowMesh.setMatrixAt(i, m);
  });
  lampMesh.castShadow = true;
  lampMesh.computeBoundingSphere(); glowMesh.computeBoundingSphere();
  glowMesh.visible = false;
  scene.add(lampMesh, glowMesh);

  // light pools under the lamps at night (additive radial decals instead of real lights)
  const poolCanvas = document.createElement('canvas'); poolCanvas.width = poolCanvas.height = 64;
  const pc = poolCanvas.getContext('2d');
  const grad = pc.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,214,150,1)'); grad.addColorStop(0.45, 'rgba(255,190,120,0.45)'); grad.addColorStop(1, 'rgba(255,170,100,0)');
  pc.fillStyle = grad; pc.fillRect(0, 0, 64, 64);
  const poolTex = new THREE.CanvasTexture(poolCanvas); poolTex.colorSpace = THREE.SRGBColorSpace;
  const poolGeo = new THREE.CircleGeometry(11, 20); poolGeo.rotateX(-Math.PI / 2);
  const poolMat = new THREE.MeshBasicMaterial({ map: poolTex, transparent: true, opacity: 0.0, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -12 });
  const poolMesh = new THREE.InstancedMesh(poolGeo, poolMat, Math.max(1, lamps.length));
  lamps.forEach((l, i) => {
    const x = l.x - Math.sin(l.yaw) * 1.55, z = l.z - Math.cos(l.yaw) * 1.55;
    m.makeTranslation(x, geo.heightAt(x, z) + 0.32, z);
    poolMesh.setMatrixAt(i, m);
  });
  poolMesh.count = lamps.length;
  poolMesh.computeBoundingSphere();
  poolMesh.visible = false;
  poolMesh.renderOrder = 2;
  scene.add(poolMesh);

  // ---------------------------------------------------------------- traffic signals
  // Each OSM signal node is matched to the nearest graph node; approaches are split into two
  // phase groups by their bearing (roughly N–S vs E–W), with a 60 s cycle.
  const signalNodes = new Map(); // node id -> {phaseOf(edgeId,dir) -> 0|1, offset}
  const heads = [];
  for (const [sx, sz] of data.signals) {
    const x = sx / 10, z = sz / 10;
    let best = -1, bd = 30;
    for (let n = 0; n < graph.nodes.length; n++) {
      const nd = graph.nodes[n];
      const d = Math.abs(nd.x - x) + Math.abs(nd.z - z);
      if (d < bd && nd.out.length >= 2) { bd = d; best = n; }
    }
    if (best < 0 || signalNodes.has(best)) continue;
    const node = graph.nodes[best];
    // incoming approaches: edges ending at this node
    const approaches = [];
    for (const e of graph.edges) {
      if (!e.drivable) continue;
      if (e.z === best && e.oneway >= 0) approaches.push({ edge: e.id, dir: 1, p: e.pts[Math.max(0, e.pts.length - 2)] });
      if (e.a === best && e.oneway <= 0) approaches.push({ edge: e.id, dir: -1, p: e.pts[Math.min(1, e.pts.length - 1)] });
    }
    if (approaches.length < 2) continue;
    const base = Math.atan2(approaches[0].p.z - node.z, approaches[0].p.x - node.x);
    const phase = new Map();
    for (const a of approaches) {
      const ang = Math.atan2(a.p.z - node.z, a.p.x - node.x) - base;
      const c = Math.abs(Math.cos(ang));
      const ph = c > 0.7071 ? 0 : 1;
      phase.set(`${a.edge}:${a.dir}`, ph);
      // signal head on the right of the approach, ~ (width/2 + 1) m before the node
      const e = graph.edges[a.edge];
      const dx = node.x - a.p.x, dz = node.z - a.p.z, L = Math.hypot(dx, dz) || 1;
      const ux = dx / L, uz = dz / L;
      const back = Math.min(L - 0.5, 9);
      const hx = node.x - ux * back + -uz * (e.width / 2 + 1.0);
      const hz = node.z - uz * back + ux * (e.width / 2 + 1.0);
      heads.push({ x: hx, z: hz, yaw: Math.atan2(ux, uz), node: best, phase: ph });
    }
    signalNodes.set(best, { phase, offset: (best * 7) % 60 });
  }

  const poleGeo = new THREE.CylinderGeometry(0.07, 0.07, 3.6, 6); poleGeo.translate(0, 1.8, 0);
  const boxGeo = new THREE.BoxGeometry(0.34, 1.0, 0.25); boxGeo.translate(0, 3.2, 0);
  const headGeo = mergeGeometries([poleGeo, boxGeo]);
  const headMesh = new THREE.InstancedMesh(headGeo, new THREE.MeshStandardMaterial({ color: 0x2a2d30, roughness: 0.6 }), Math.max(1, heads.length));
  const bulbGeo = new THREE.CircleGeometry(0.1, 10);
  const bulbMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const bulbs = new THREE.InstancedMesh(bulbGeo, bulbMat, Math.max(1, heads.length * 3));
  const tmp = new THREE.Object3D();
  heads.forEach((h, i) => {
    const y = geo.heightAt(h.x, h.z) + 0.15;
    tmp.position.set(h.x, y, h.z); tmp.rotation.set(0, h.yaw, 0); tmp.scale.set(1, 1, 1); tmp.updateMatrix();
    headMesh.setMatrixAt(i, tmp.matrix);
    for (let k = 0; k < 3; k++) {
      // bulbs face the approaching traffic (towards -forward of head = +z local rotated)
      const local = new THREE.Vector3(0, 3.5 - k * 0.3, -0.13);
      local.applyAxisAngle(new THREE.Vector3(0, 1, 0), h.yaw);
      tmp.position.set(h.x + local.x, y + local.y, h.z + local.z);
      tmp.rotation.set(0, h.yaw + Math.PI, 0);
      tmp.updateMatrix();
      bulbs.setMatrixAt(i * 3 + k, tmp.matrix);
    }
  });
  headMesh.count = heads.length; bulbs.count = heads.length * 3;
  headMesh.computeBoundingSphere(); bulbs.computeBoundingSphere();
  scene.add(headMesh, bulbs);

  const RED = new THREE.Color(0xff2a1a), AMBER = new THREE.Color(0xffb300), GREEN = new THREE.Color(0x22ff66), OFF = new THREE.Color(0x1c1c1c);
  const CYCLE = 60;
  /** Signal state for an approach: 'G' | 'A' | 'R' | null (no signal). */
  function stateFor(nodeId, edgeId, dir, t) {
    const sn = signalNodes.get(nodeId);
    if (!sn) return null;
    const ph = sn.phase.get(`${edgeId}:${dir}`);
    if (ph === undefined) return null;
    const tt = (t + sn.offset) % CYCLE;
    // phase 0: green 0–25, amber 25–28, red 28–60; phase 1: red 0–30, green 30–55, amber 55–58
    if (ph === 0) return tt < 25 ? 'G' : tt < 28 ? 'A' : 'R';
    return tt < 30 ? 'R' : tt < 55 ? 'G' : tt < 58 ? 'A' : 'R';
  }
  let lastT = -1;
  function update(t, night) {
    glowMesh.visible = night > 0.3;
    poolMesh.visible = night > 0.3;
    poolMat.opacity = Math.min(0.55, (night - 0.3) * 1.2);
    const q = Math.floor(t * 2);
    if (q === lastT) return;
    lastT = q;
    heads.forEach((h, i) => {
      const sn = signalNodes.get(h.node);
      const tt = (t + sn.offset) % CYCLE;
      let st;
      if (h.phase === 0) st = tt < 25 ? 'G' : tt < 28 ? 'A' : 'R'; else st = tt < 30 ? 'R' : tt < 55 ? 'G' : tt < 58 ? 'A' : 'R';
      bulbs.setColorAt(i * 3, st === 'R' ? RED : OFF);
      bulbs.setColorAt(i * 3 + 1, st === 'A' ? AMBER : OFF);
      bulbs.setColorAt(i * 3 + 2, st === 'G' ? GREEN : OFF);
    });
    if (bulbs.instanceColor) bulbs.instanceColor.needsUpdate = true;
  }

  return { update, stateFor, signalNodes, lamps };
}
