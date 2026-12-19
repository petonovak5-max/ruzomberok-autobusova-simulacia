// 3D bus stop furniture (sign pole, name board, glass shelter, bench, bus bay marking),
// rebuilt whenever the director edits stops.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { busStopSignTexture, labelTexture } from './textures.js';

/** Where a stop's furniture stands and where a bus should stop (door 1 position). */
export function stopPlacement(stop, graph) {
  const e = graph.edges[stop.snap.edge];
  const side = stop.snap.side || 1;
  const nx = -stop.snap.dz * side, nz = stop.snap.dx * side; // normal pointing to the stop side
  const off = e.width / 2 + 1.3;
  return {
    x: stop.snap.x + nx * off, z: stop.snap.z + nz * off,
    roadX: stop.snap.x, roadZ: stop.snap.z, nx, nz,
    // shelter faces the road: local -z → (-nx,-nz)
    yaw: Math.atan2(nx, nz),
  };
}

export function createStopsLayer(scene, network, graph, geo) {
  const group = new THREE.Group();
  group.name = 'stops';
  scene.add(group);

  const poleGeo = new THREE.CylinderGeometry(0.04, 0.04, 2.9, 8); poleGeo.translate(0, 1.45, 0);
  const signGeo = new THREE.PlaneGeometry(0.62, 0.62); signGeo.translate(0, 2.55, 0.05);
  const signGeoBack = signGeo.clone(); signGeoBack.rotateY(Math.PI);
  const metal = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, metalness: 0.7, roughness: 0.4 });
  const signMat = new THREE.MeshStandardMaterial({ map: busStopSignTexture(), roughness: 0.6 });
  const glass = new THREE.MeshStandardMaterial({ color: 0xa9c7d6, transparent: true, opacity: 0.32, roughness: 0.05, metalness: 0.2, side: THREE.DoubleSide, depthWrite: false });
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x3a3f44, metalness: 0.5, roughness: 0.5 });
  const benchMat = new THREE.MeshStandardMaterial({ color: 0x7a5434, roughness: 0.8 });

  // shelter pieces (local frame: open side towards -z, back at +z)
  const back = new THREE.BoxGeometry(3.6, 2.0, 0.02); back.translate(0, 1.2, 0.75);
  const sideL = new THREE.BoxGeometry(0.02, 2.0, 1.3); sideL.translate(-1.8, 1.2, 0.12);
  const sideR = sideL.clone(); sideR.translate(3.6, 0, 0);
  const glassGeo = mergeGeometries([back, sideL, sideR]);
  const roof = new THREE.BoxGeometry(3.9, 0.08, 1.75); roof.translate(0, 2.3, 0.05);
  const posts = [[-1.8, 0.75], [1.8, 0.75], [-1.8, -0.55], [1.8, -0.55]].map(([x, z]) => { const p = new THREE.BoxGeometry(0.07, 2.3, 0.07); p.translate(x, 1.15, z); return p; });
  const frameGeo = mergeGeometries([roof, ...posts]);
  const seat = new THREE.BoxGeometry(2.2, 0.06, 0.42); seat.translate(0, 0.46, 0.45);
  const legs = [-0.9, 0.9].map((x) => { const l = new THREE.BoxGeometry(0.06, 0.46, 0.38); l.translate(x, 0.23, 0.45); return l; });
  const benchGeo = mergeGeometries([seat, ...legs]);
  const boardGeo = new THREE.PlaneGeometry(1.5, 0.28); boardGeo.translate(0, 2.05, 0.05);

  const labelCache = new Map();
  function labelMat(name) {
    if (!labelCache.has(name)) {
      labelCache.set(name, new THREE.MeshBasicMaterial({ map: labelTexture(name, { bg: '#0a7a3b', fg: '#ffffff', font: 'bold 54px Arial' }) }));
    }
    return labelCache.get(name);
  }

  let instanced = [];
  const boards = [];
  function rebuild() {
    for (const o of instanced) { group.remove(o); o.dispose && o.dispose(); }
    for (const b of boards) group.remove(b);
    instanced = []; boards.length = 0;
    const list = [...network.stops.values()];
    const sheltered = list.filter((s) => s.shelter);
    const mk = (geom, mat, n) => { const im = new THREE.InstancedMesh(geom, mat, Math.max(1, n)); im.count = n; im.castShadow = true; im.receiveShadow = true; group.add(im); instanced.push(im); return im; };
    const poles = mk(poleGeo, metal, list.length);
    const signs = mk(signGeo, signMat, list.length);
    const signsB = mk(signGeoBack, signMat, list.length);
    const glasses = mk(glassGeo, glass, sheltered.length);
    glasses.castShadow = false;
    const frames = mk(frameGeo, frameMat, sheltered.length);
    const benches = mk(benchGeo, benchMat, sheltered.length);
    const o = new THREE.Object3D();
    let k = 0;
    list.forEach((s, i) => {
      const pl = stopPlacement(s, graph);
      s.place = pl;
      const y = geo.heightAt(pl.x, pl.z) + 0.3;
      // sign pole stands at the front end of the platform (where door 1 stops)
      o.position.set(pl.x + pl.nz * 2.6, y, pl.z - pl.nx * 2.6);
      o.rotation.set(0, pl.yaw, 0);
      o.updateMatrix();
      poles.setMatrixAt(i, o.matrix); signs.setMatrixAt(i, o.matrix); signsB.setMatrixAt(i, o.matrix);
      if (s.shelter) {
        o.position.set(pl.x, y, pl.z);
        o.updateMatrix();
        glasses.setMatrixAt(k, o.matrix); frames.setMatrixAt(k, o.matrix); benches.setMatrixAt(k, o.matrix);
        k++;
      }
      const board = new THREE.Mesh(boardGeo, labelMat(s.name));
      board.position.set(pl.x + pl.nz * 2.6, y, pl.z - pl.nx * 2.6);
      board.rotation.set(0, pl.yaw + Math.PI, 0);
      board.userData.stopId = s.id;
      board.visible = false;
      group.add(board);
      boards.push(board);
    });
    for (const im of instanced) { im.instanceMatrix.needsUpdate = true; im.computeBoundingSphere(); }
  }

  rebuild();
  network.on((what) => { if (what === 'stops' || what === 'lines') rebuild(); });

  function update(cam) {
    for (const b of boards) b.visible = Math.abs(b.position.x - cam.x) + Math.abs(b.position.z - cam.z) < 260;
  }

  return { group, rebuild, update };
}
