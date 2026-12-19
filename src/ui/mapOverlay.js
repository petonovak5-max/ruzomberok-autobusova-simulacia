// Map overlays drawn over the 3D city in director mode: line routes, stop discs,
// bus lanes and the route preview of the line being edited. Widths scale with zoom.
import * as THREE from 'three';
import { offsetPolyline } from '../core/geo.js';

function ribbonGeometry(pts, width, geo, lift = 1.5) {
  const n = pts.length;
  if (n < 2) return null;
  const pos = new Float32Array(n * 2 * 3);
  const idx = [];
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1;
    const nx = -dz / l * width / 2, nz = dx / l * width / 2;
    const y = geo.heightAt(pts[i].x, pts[i].z) + lift;
    pos.set([pts[i].x - nx, y, pts[i].z - nz, pts[i].x + nx, y, pts[i].z + nz], i * 6);
    if (i > 0) { const k = i * 2; idx.push(k - 2, k - 1, k, k - 1, k + 1, k); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

/** Thin a polyline to points at least `step` metres apart (keeps ends). */
function thin(pts, step) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const l = out[out.length - 1];
    if (Math.hypot(pts[i].x - l.x, pts[i].z - l.z) >= step) out.push(pts[i]);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

export function createMapOverlay(scene, { geo, graph, network }) {
  const group = new THREE.Group();
  group.name = 'directorOverlay';
  group.visible = false;
  scene.add(group);
  const routeGroup = new THREE.Group();
  const laneGroup = new THREE.Group();
  const draftGroup = new THREE.Group();
  group.add(laneGroup, routeGroup, draftGroup);

  const discGeo = new THREE.CircleGeometry(1, 20); discGeo.rotateX(-Math.PI / 2);
  const ringGeo = new THREE.RingGeometry(1, 1.35, 24); ringGeo.rotateX(-Math.PI / 2);
  const discMat = new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true });
  const ringMat = new THREE.MeshBasicMaterial({ color: 0x15191f, depthTest: false, transparent: true });
  let discs = null, rings = null;
  const C_USED = new THREE.Color(0xffffff), C_UNUSED = new THREE.Color(0x8b939c), C_SEL = new THREE.Color(0xffd166), C_DRAFT = new THREE.Color(0x5ab0ff);

  let width = 0;
  let selectedLine = null, selectedStop = null, draft = null, draftStops = new Set();
  let stopList = [];

  function routeMaterial(color, opacity) {
    return new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthTest: false, depthWrite: false });
  }

  function disposeGroup(g) {
    for (const c of [...g.children]) { g.remove(c); c.geometry.dispose(); c.material.dispose(); }
  }

  function buildRoutes() {
    disposeGroup(routeGroup);
    const w = width;
    network.lines.forEach((line, li) => {
      const sel = selectedLine && selectedLine === line.id;
      const dim = selectedLine && !sel;
      line.dirs.forEach((d, di) => {
        if (d.route.points.length < 2) return;
        // each direction slightly to its right so both stay visible; lines fan out a little
        const pts = offsetPolyline(thin(d.route.points, Math.max(2, w * 0.6)), w * (0.6 + (li % 3) * 0.35));
        const g = ribbonGeometry(pts, sel ? w * 1.5 : w, geo, 2 + li * 0.05);
        if (!g) return;
        const m = new THREE.Mesh(g, routeMaterial(line.color, dim ? 0.22 : sel ? 0.98 : 0.78));
        m.renderOrder = sel ? 8 : 5 + di * 0.1;
        m.frustumCulled = false;
        routeGroup.add(m);
      });
    });
  }

  function buildLanes() {
    disposeGroup(laneGroup);
    const w = Math.max(3, width * 0.9);
    for (const id of network.busLaneEdges()) {
      const e = graph.edges[id];
      const g = ribbonGeometry(thin(e.pts, 2), w, geo, 1.2);
      if (!g) continue;
      const m = new THREE.Mesh(g, routeMaterial(0xc0392b, 0.65));
      m.renderOrder = 4; m.frustumCulled = false;
      laneGroup.add(m);
    }
  }

  function buildDraft() {
    disposeGroup(draftGroup);
    if (!draft) return;
    draft.dirs.forEach((d, di) => {
      if (d.route.points.length < 2) return;
      const pts = offsetPolyline(thin(d.route.points, Math.max(2, width * 0.6)), width * 0.9);
      const g = ribbonGeometry(pts, width * 1.6, geo, 3);
      const m = new THREE.Mesh(g, routeMaterial(draft.color, di === 0 ? 0.95 : 0.6));
      m.renderOrder = 9; m.frustumCulled = false;
      draftGroup.add(m);
    });
  }

  function buildStops() {
    stopList = [...network.stops.values()];
    if (discs) { group.remove(discs, rings); discs.dispose(); rings.dispose(); }
    discs = new THREE.InstancedMesh(discGeo, discMat, Math.max(1, stopList.length));
    rings = new THREE.InstancedMesh(ringGeo, ringMat, Math.max(1, stopList.length));
    discs.renderOrder = 11; rings.renderOrder = 10;
    discs.frustumCulled = false; rings.frustumCulled = false;
    group.add(rings, discs);
    placeStops();
  }

  const tmp = new THREE.Object3D();
  function placeStops() {
    if (!discs) return;
    const r = Math.max(2.2, width * 0.95);
    stopList.forEach((s, i) => {
      const used = network.linesAtStop(s.id).length > 0;
      const sel = selectedStop === s.id;
      tmp.position.set(s.snap.x, geo.heightAt(s.snap.x, s.snap.z) + 4, s.snap.z);
      const k = sel ? r * 1.5 : used ? r : r * 0.75;
      tmp.scale.set(k, 1, k);
      tmp.updateMatrix();
      discs.setMatrixAt(i, tmp.matrix);
      rings.setMatrixAt(i, tmp.matrix);
      discs.setColorAt(i, sel ? C_SEL : draftStops.has(s.id) ? C_DRAFT : used ? C_USED : C_UNUSED);
    });
    discs.count = rings.count = stopList.length;
    discs.instanceMatrix.needsUpdate = true; rings.instanceMatrix.needsUpdate = true;
    if (discs.instanceColor) discs.instanceColor.needsUpdate = true;
  }

  network.on((what) => {
    if (!group.visible) { width = 0; return; } // rebuilt on the next zoom update
    if (what === 'lines') { buildRoutes(); placeStops(); }
    if (what === 'stops') buildStops();
    if (what === 'buslanes') buildLanes();
  });

  return {
    group,
    get stops() { return stopList; },
    setVisible(v) { group.visible = v; if (v) width = 0; },
    /** Update widths for the camera distance D (rebuilds when zoom changed noticeably). */
    update(D) {
      const w = Math.min(40, Math.max(2.5, D * 0.0045));
      if (width && Math.abs(w - width) / width < 0.3) return;
      width = w;
      buildRoutes(); buildLanes(); buildDraft(); buildStops();
    },
    select({ line, stop }) {
      if (line !== undefined && line !== selectedLine) { selectedLine = line; buildRoutes(); }
      if (stop !== undefined && stop !== selectedStop) { selectedStop = stop; placeStops(); }
    },
    setDraft(d) {
      draft = d;
      draftStops = new Set(d ? d.dirs.flatMap((x) => x.stopIds) : []);
      buildDraft(); placeStops();
    },
    get selectedLine() { return selectedLine; },
    get selectedStop() { return selectedStop; },
  };
}
