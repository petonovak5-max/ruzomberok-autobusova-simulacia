// Passenger demand at stops and the people you see waiting, boarding and alighting.
// Demand per stop follows the built volume in its catchment and a weekday daily profile.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mulberry32 } from '../core/geo.js';

// Relative demand by hour of day (weekday, small Slovak town: morning peak 6–8, afternoon 13–16).
const HOURLY = [0.05, 0.02, 0.02, 0.03, 0.15, 0.55, 1.4, 1.6, 0.9, 0.6, 0.6, 0.65, 0.8, 1.1, 1.35, 1.3, 1.0, 0.8, 0.6, 0.45, 0.3, 0.2, 0.12, 0.07];
const BOARD_SEC = 2.4; // per passenger at door 1 (ticket check by driver)
const ALIGHT_SEC = 1.1; // per passenger per rear door
const MAX_FIGURES = 420;
const SHOW_DIST = 240;

export function demandFactor(clockSec) {
  const h = ((clockSec / 3600) % 24 + 24) % 24;
  const i = Math.floor(h), f = h - i;
  return HOURLY[i] * (1 - f) + HOURLY[(i + 1) % 24] * f;
}

function personGeometry() {
  const legs = new THREE.CylinderGeometry(0.13, 0.11, 0.85, 6); legs.translate(0, 0.43, 0);
  const torso = new THREE.CylinderGeometry(0.2, 0.16, 0.65, 7); torso.translate(0, 1.18, 0);
  const head = new THREE.SphereGeometry(0.11, 8, 6); head.translate(0, 1.64, 0);
  const g = mergeGeometries([legs.toNonIndexed(), torso.toNonIndexed(), head.toNonIndexed()]);
  // head skin colour via vertex colours, body tinted by instance colour
  const col = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < g.attributes.position.count; i++) {
    const y = g.attributes.position.getY(i);
    const skin = y > 1.52;
    col[i * 3] = skin ? 1.8 : 1; col[i * 3 + 1] = skin ? 1.45 : 1; col[i * 3 + 2] = skin ? 1.2 : 1;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

const CLOTHES = [0x2b3a55, 0x4a4a4a, 0x7a1f1f, 0x1f4d2b, 0x6b5a3a, 0x8a8f96, 0x24242a, 0x3d2f5a, 0x9a6b2f, 0x2d5d7a, 0xb03a48, 0x555b3a];

export function createPassengers(scene, network, geoRef) {
  const geo = geoRef;
  const mesh = new THREE.InstancedMesh(personGeometry(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), MAX_FIGURES);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.castShadow = true;
  mesh.frustumCulled = false;
  mesh.count = 0;
  const colors = CLOTHES.map((c) => new THREE.Color(c));
  for (let i = 0; i < MAX_FIGURES; i++) mesh.setColorAt(i, colors[i % colors.length]);
  scene.add(mesh);

  const walkers = []; // {x,z,tx,tz,speed,ttl,seed,done}
  const tmp = new THREE.Object3D();
  let stats = { boarded: 0, alighted: 0, missed: 0 };

  /** Accumulate waiting passengers per stop and line. */
  function tick(dtSim, clockSec) {
    const f = demandFactor(clockSec);
    for (const st of network.stops.values()) {
      const lines = network.linesAtStop(st.id);
      if (!lines.length) { st.waiting = 0; st.waitingBy = {}; continue; }
      if (!st.waitingBy) st.waitingBy = {};
      // passengers / hour generated at the stop (bounded so that small stops still see people)
      const perHour = Math.max(1.5, Math.min(70, st.demand / 9000)) * f * (st.shelter ? 1.08 : 1);
      const add = (perHour / 3600) * dtSim;
      for (const l of lines) {
        const w = (st.waitingBy[l.id] || 0) + add / lines.length;
        st.waitingBy[l.id] = Math.min(60, w);
      }
      st.waiting = Object.values(st.waitingBy).reduce((a, b) => a + b, 0);
    }
  }

  function doorWorld(bus, i) {
    const d = bus.spec.doors[i];
    const f = bus.phys.forward;
    const u = d.center; // distance from front bumper (spec) → convert to rear-axle frame
    const fromRear = bus.frontBumperOffset - u;
    const side = bus.spec.width / 2 + 0.6;
    return { x: bus.phys.x + f.x * fromRear - f.z * side, z: bus.phys.z + f.z * fromRear + f.x * side };
  }

  /** Called when a bus has its doors open at a stop: plan the exchange. */
  function onBusAtStop(bus, stop, alight) {
    const want = Math.floor((stop.waitingBy && stop.waitingBy[bus.line.id]) || 0);
    const room = bus.spec.capacity - (bus.passengers - alight);
    const board = Math.max(0, Math.min(want, room));
    if (want > board) stats.missed += want - board;
    bus.exchange = { stopId: stop.id, alight, board, tA: 0, tB: 0, doneA: 0, doneB: 0 };
  }

  /** Progress passenger exchange; returns true while people are still getting on/off. */
  function exchangePassengers(bus, stop, dt) {
    const ex = bus.exchange;
    if (!ex || ex.stopId !== stop.id) return false;
    const doors = bus.model.doors;
    const rearDoors = Math.max(1, doors.length - 1);
    // alighting through the rear doors
    if (ex.doneA < ex.alight) {
      const open = doors.slice(1).some((d) => d.open > 0.9) || (doors.length === 1 && doors[0].open > 0.9);
      if (open) ex.tA += dt * rearDoors;
      while (ex.tA >= ALIGHT_SEC && ex.doneA < ex.alight) {
        ex.tA -= ALIGHT_SEC; ex.doneA++;
        bus.passengers = Math.max(0, bus.passengers - 1);
        stats.alighted++;
        const dIx = 1 + (ex.doneA % rearDoors);
        const p = doorWorld(bus, Math.min(dIx, doors.length - 1));
        const pl = stop.place || { nx: 0, nz: 0 };
        const ang = Math.random() * Math.PI - Math.PI / 2;
        walkers.push({ x: p.x, z: p.z, tx: p.x + pl.nx * 6 + Math.cos(ang) * 14, tz: p.z + pl.nz * 6 + Math.sin(ang) * 14, speed: 1.3, ttl: 16, seed: (Math.random() * 1e6) | 0 });
      }
    }
    // boarding through door 1
    if (ex.doneB < ex.board) {
      if (doors[0].open > 0.9) ex.tB += dt;
      while (ex.tB >= BOARD_SEC && ex.doneB < ex.board) {
        ex.tB -= BOARD_SEC; ex.doneB++;
        bus.passengers++;
        stats.boarded++;
        stop.waitingBy[bus.line.id] = Math.max(0, (stop.waitingBy[bus.line.id] || 0) - 1);
        stop.waiting = Math.max(0, stop.waiting - 1);
        // the figure that boarded walks from the platform to the door
        const pl = stop.place;
        const p = doorWorld(bus, 0);
        if (pl) walkers.push({ x: pl.x, z: pl.z, tx: p.x, tz: p.z, speed: 1.6, ttl: 6, seed: (Math.random() * 1e6) | 0, vanishAtTarget: true });
      }
    }
    return ex.doneA < ex.alight || ex.doneB < ex.board;
  }

  /** Render waiting figures near the camera and the walkers. */
  function update(dt, cam) {
    let n = 0;
    for (const st of network.stops.values()) {
      if (!st.place || !st.waiting) continue;
      const dx = st.place.x - cam.x, dz = st.place.z - cam.z;
      if (dx * dx + dz * dz > SHOW_DIST * SHOW_DIST) continue;
      const count = Math.min(14, Math.floor(st.waiting));
      const rnd = mulberry32(st.id.length * 7919 + st.id.charCodeAt(st.id.length - 1) * 131 + parseInt(st.id.slice(1), 10));
      const pl = st.place;
      const tx = -pl.nz, tz = pl.nx; // along the kerb
      for (let i = 0; i < count && n < MAX_FIGURES; i++) {
        const along = (rnd() - 0.5) * 9, back = 0.2 + rnd() * 1.6;
        const x = pl.x + tx * along + pl.nx * back, z = pl.z + tz * along + pl.nz * back;
        tmp.position.set(x, geo.heightAt(x, z) + 0.16, z);
        tmp.rotation.set(0, Math.atan2(-pl.nx, -pl.nz) + (rnd() - 0.5) * 1.6, 0);
        const sc = 0.92 + rnd() * 0.16;
        tmp.scale.set(sc, sc, sc);
        tmp.updateMatrix();
        mesh.setMatrixAt(n++, tmp.matrix);
      }
    }
    for (let i = walkers.length - 1; i >= 0; i--) {
      const w = walkers[i];
      w.ttl -= dt;
      const dx = w.tx - w.x, dz = w.tz - w.z, d = Math.hypot(dx, dz);
      if (w.ttl <= 0 || (w.vanishAtTarget && d < 0.3)) { walkers.splice(i, 1); continue; }
      if (d > 0.05) { const st = Math.min(d, w.speed * dt); w.x += (dx / d) * st; w.z += (dz / d) * st; w.yaw = Math.atan2(dx, dz); }
      if (n >= MAX_FIGURES) continue;
      const ddx = w.x - cam.x, ddz = w.z - cam.z;
      if (ddx * ddx + ddz * ddz > SHOW_DIST * SHOW_DIST) continue;
      tmp.position.set(w.x, geo.heightAt(w.x, w.z) + 0.16 + Math.abs(Math.sin(w.ttl * 9)) * 0.03, w.z);
      tmp.rotation.set(0, w.yaw || 0, 0);
      tmp.scale.set(1, 1, 1);
      tmp.updateMatrix();
      mesh.setMatrixAt(n++, tmp.matrix);
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
  }

  return { tick, onBusAtStop, exchangePassengers, update, get stats() { return stats; }, resetStats: () => { stats = { boarded: 0, alighted: 0, missed: 0 }; } };
}
