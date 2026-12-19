// A bus in the world: 3D model + either AI path following (timetable driven) or player
// physics. Handles stops, doors, schedule adherence and terrain/bridge contact.
import * as THREE from 'three';
import { BusPhysics } from './busPhysics.js';
import { createBusModel } from './busModel.js';
import { projectOnPath } from '../sim/lanes.js';
import { pointInPolygon } from '../core/geo.js';
import { fmtTime } from '../sim/network.js';

let NEXT_ID = 1;
const PLATES = ['RK-505LL', 'RK-514LL', 'RK-544LL', 'RK-596CM', 'RK-311HL', 'RK-317HL', 'RK-520HL', 'RK-523HL', 'RK-529HL', 'RK-602CM', 'RK-611CM'];

export class Bus {
  constructor(ctx, spec, opts = {}) {
    this.ctx = ctx;
    this.id = NEXT_ID++;
    this.spec = spec;
    this.plate = opts.plate || PLATES[(this.id - 1) % PLATES.length];
    this.model = createBusModel(spec, { plate: this.plate });
    this.model.root.userData.busId = this.id;
    this.model.root.rotation.order = 'YXZ';
    this.phys = new BusPhysics(spec);
    this.mode = 'ai';
    this.passengers = Math.floor(Math.random() * 8);
    this.controls = { throttle: 0, brake: 0, steer: 0, selector: 'D', parkingBrake: false, doorsOpen: false, kneel: false, retarder: 0 };
    // timetable assignment
    this.line = null; this.dirIx = 0; this.trip = null; this.lane = null;
    this.s = 0; this.v = 0; this.stopIx = 0; this.state = 'idle'; this.timer = 0;
    this.served = new Set();
    this.delay = 0;
    this.pathIdx = 0;
    this.offRoute = false;
    this.stopRequested = false;
    this.alightPending = 0;
    this.lastCollision = 0;
    this.events = [];
    this.requestRolled = -1;
    ctx.scene.add(this.model.root);
  }

  get frontBumperOffset() { return this.spec.wheelbase + this.spec.overhangFront; }

  assign(line, dirIx, trip, lane) {
    this.line = line; this.dirIx = dirIx; this.trip = trip; this.lane = lane;
    this.stopIx = 0; this.served.clear();
    const dir = line.dirs[dirIx];
    const dest = dir.stops[dir.stops.length - 1].name;
    const mid = dir.stops[Math.floor(dir.stops.length / 2)];
    this.model.sign.set(line.number, dest, mid && mid.name !== dest ? `cez ${mid.name}` : '');
  }

  /** Place the bus on its lane so that the front axle is at distance s. */
  placeOnLane(s) {
    const wb = this.spec.wheelbase;
    this.s = Math.max(wb, s);
    const f = this.lane.at(this.s), r = this.lane.at(this.s - wb);
    this.phys.x = r.x; this.phys.z = r.z;
    this.phys.yaw = Math.atan2(-(f.x - r.x), -(f.z - r.z));
  }

  dir() { return this.line ? this.line.dirs[this.dirIx] : null; }

  /** Scheduled time (s of day) at lane position s (interpolated between stops). */
  scheduledAt(s) {
    if (!this.trip || !this.lane) return null;
    const st = this.lane.stopS, t = this.trip.times;
    if (s <= st[0]) return t[0];
    for (let i = 1; i < st.length; i++) {
      if (s <= st[i]) return t[i - 1] + ((t[i] - t[i - 1]) * (s - st[i - 1])) / Math.max(1, st[i] - st[i - 1]);
    }
    return t[t.length - 1];
  }

  // ------------------------------------------------------------------ AI
  aiUpdate(dt, now, sim) {
    const lane = this.lane;
    if (!lane) return;
    const ofs = this.spec.overhangFront;
    const nStops = lane.stopS.length;
    const b = 1.1; // comfortable deceleration
    let vTarget = 50 / 3.6;
    // speed profile ahead
    for (let d = 0; d < 70; d += 5) {
      const vm = lane.speedAt(this.s + d);
      vTarget = Math.min(vTarget, Math.sqrt(vm * vm + 2 * b * d));
    }
    // next stop
    let stopTarget = null;
    if (this.stopIx < nStops) {
      stopTarget = lane.stopS[this.stopIx] - ofs;
      const d = stopTarget - this.s;
      vTarget = Math.min(vTarget, Math.sqrt(2 * b * Math.max(0, d)));
    }
    // traffic signals
    for (const sg of lane.signals) {
      const d = sg.s - 7 - (this.s + ofs);
      if (d < -2 || d > 80) continue;
      const st = sim.signalState(sg.node, sg.edge, sg.dir);
      if (st === 'R' || (st === 'A' && d > (this.v * this.v) / (2 * 2.5))) vTarget = Math.min(vTarget, Math.sqrt(2 * b * Math.max(0, d)));
      break;
    }
    // vehicle ahead
    const gap = sim.gapAhead(this, 60);
    if (gap < 60) vTarget = Math.min(vTarget, Math.sqrt(2 * 1.6 * Math.max(0, gap - 3.5)));

    switch (this.state) {
      case 'driving': {
        const a = vTarget > this.v ? Math.min(1.0, (vTarget - this.v) * 2) : -Math.min(3.0, (this.v - vTarget) * 2.5);
        this.v = Math.max(0, this.v + a * dt);
        this.accel = a;
        this.s += this.v * dt;
        if (stopTarget !== null && this.s >= stopTarget - 0.4 && this.v < 0.25) {
          this.v = 0;
          this.s = Math.max(this.s, stopTarget - 0.4);
          this.state = 'arriving';
          this.timer = 0.6;
        }
        if (this.s >= lane.len - 1) { this.state = 'finished'; this.timer = 15; }
        break;
      }
      case 'arriving':
        this.timer -= dt;
        if (this.timer <= 0) {
          this.model.setAllDoors(true);
          this.state = 'dwell';
          const last = this.stopIx === nStops - 1;
          this.alightPending = last ? this.passengers : Math.min(this.passengers, Math.round(this.passengers * (0.1 + Math.random() * 0.25)));
          sim.onBusAtStop(this, this.dir().stops[this.stopIx], this.alightPending);
          this.timer = 0;
        }
        break;
      case 'dwell': {
        this.timer += dt;
        const stop = this.dir().stops[this.stopIx];
        const exch = sim.exchangePassengers(this, stop, dt);
        const sched = this.trip.times[this.stopIx];
        const early = now < sched - 20 && this.stopIx < nStops - 1;
        if (this.timer > 6 && !exch && !early && this.model.doorsFullyOpen()) {
          this.model.setAllDoors(false);
          this.state = 'closing';
          this.timer = 2.4;
          this.delay = Math.round(now - sched);
          this.served.add(this.stopIx);
          if (this.stopIx === nStops - 1) { this.state = 'finished'; this.timer = 25; }
        }
        break;
      }
      case 'closing':
        this.timer -= dt;
        this.model.state.indicator = -1;
        if (this.timer <= 0 && !this.model.doorsOpen()) {
          this.model.state.indicator = 0;
          this.stopIx++;
          this.state = 'driving';
        }
        break;
      case 'finished':
        this.timer -= dt;
        this.model.state.indicator = 0;
        if (this.timer < 22) this.model.setAllDoors(false);
        break;
      default:
        break;
    }
    // pose from path (front axle on the lane, rear axle trailing)
    this.placeOnLane(this.s);
    this.phys.v = this.v;
    const f = lane.at(this.s), r = lane.at(this.s - this.spec.wheelbase), f2 = lane.at(this.s + 3);
    const yawBody = Math.atan2(f.x - r.x, f.z - r.z), yawFront = Math.atan2(f2.x - f.x, f2.z - f.z);
    let st = yawFront - yawBody;
    while (st > Math.PI) st -= 2 * Math.PI;
    while (st < -Math.PI) st += 2 * Math.PI;
    this.phys.steer = THREE.MathUtils.clamp(-st * 1.6, -this.spec.maxSteer, this.spec.maxSteer);
    this.phys.wheelRot += (this.v / this.spec.tyreRadius) * dt;
    // body dynamics for visuals
    const acc = this.accel || 0;
    this.phys.pitch += ((-acc * 0.006) - this.phys.pitch) * Math.min(1, dt * 3);
    this.model.state.brake = acc < -0.3 || this.v < 0.1;
    if (this.state === 'driving' && stopTarget !== null && stopTarget - this.s < 60 && stopTarget - this.s > 2) this.model.state.indicator = 1;
    else if (this.state === 'driving') this.model.state.indicator = 0;
    this.delay = this.state === 'dwell' || this.state === 'arriving' ? Math.round(now - this.trip.times[this.stopIx]) : Math.round(now - (this.scheduledAt(this.s + ofs) || now));
  }

  // ------------------------------------------------------------------ player
  takeControl() {
    this.mode = 'player';
    this.phys.v = this.v;
    this.phys.selector = 'D';
    this.phys.gear = 2;
    this.phys.parkingBrake = false;
    this.controls.parkingBrake = false;
    this.controls.selector = 'D';
    if (this.lane) this.pathIdx = this.laneIndexAt(this.s + this.spec.overhangFront);
    this.model.state.indicator = 0;
  }

  /** Index of the lane segment containing lane distance sv (lane.cum is ascending). */
  laneIndexAt(sv) {
    const cum = this.lane.cum;
    let lo = 0, hi = cum.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= sv) lo = m; else hi = m; }
    return lo;
  }

  releaseControl() {
    if (!this.lane) {
      // free ride without a timetable: stay parked where the driver left the bus
      this.phys.v = 0; this.v = 0;
      this.controls.throttle = 0; this.controls.brake = 1; this.controls.parkingBrake = true;
      this.mode = 'parked';
      return;
    }
    this.mode = 'ai';
    if (this.stopIx >= this.lane.stopS.length) {
      this.state = 'finished'; this.timer = 20; this.v = 0;
      return;
    }
    if (this.lane) {
      const front = this.frontPos();
      const pr = projectOnPath(this.lane.pts, this.lane.cum, front.x, front.z, Math.max(0, this.pathIdx - 20));
      this.s = Math.max(this.spec.wheelbase, pr.s - this.spec.overhangFront);
      this.v = Math.max(0, this.phys.v);
      if (this.state !== 'finished') this.state = this.model.doorsOpen() ? 'dwell' : 'driving';
    }
  }

  frontPos() {
    const f = this.phys.forward;
    const d = this.frontBumperOffset;
    return { x: this.phys.x + f.x * d, z: this.phys.z + f.z * d };
  }

  playerUpdate(dt, now, sim) {
    const c = this.controls;
    c.doorsOpen = this.model.doorsOpen();
    const ground = this.groundSlope();
    this.phys.step(dt, c, ground);
    this.v = this.phys.v;
    this.collide(now, sim);
    // progress along the trip
    if (this.lane) {
      const front = this.frontPos();
      const pr = projectOnPath(this.lane.pts, this.lane.cum, front.x, front.z, Math.max(0, this.pathIdx - 5), 400);
      this.offRoute = pr.d > 25;
      if (!this.offRoute) { this.pathIdx = pr.i; this.s = pr.s - this.spec.overhangFront; }
      const nStops = this.lane.stopS.length;
      if (this.stopIx < nStops && !this.offRoute) {
        const target = this.lane.stopS[this.stopIx];
        const d = target - pr.s;
        const stop = this.dir().stops[this.stopIx];
        if (Math.abs(d) < 14 && Math.abs(this.v) < 0.3 && this.model.doorsOpen() && !this.offRoute) {
          if (!this.served.has(this.stopIx)) {
            this.served.add(this.stopIx);
            const last = this.stopIx === nStops - 1;
            this.alightPending = last ? this.passengers : Math.min(this.passengers, Math.round(this.passengers * (0.1 + Math.random() * 0.25)));
            sim.onBusAtStop(this, stop, this.alightPending);
            this.stopRequested = false;
            this.delay = Math.round(now - this.trip.times[this.stopIx]);
            sim.toast(`${stop.name}: ${this.delay > 0 ? 'meškanie' : 'náskok'} ${Math.abs(this.delay)} s`);
          }
          sim.exchangePassengers(this, stop, dt);
        }
        if (this.served.has(this.stopIx) && !this.model.doorsOpen() && Math.abs(d) < 30) {
          if (this.stopIx === nStops - 1) sim.toast('Koniec spoja. Výborne!', 'ok');
          this.stopIx++;
        }
        // passengers press the stop button on approach
        if (d < 320 && d > 30 && this.requestRolled !== this.stopIx) {
          this.requestRolled = this.stopIx;
          const p = this.stopIx === nStops - 1 ? 1 : 1 - Math.pow(0.86, this.passengers);
          if (Math.random() < p) { this.stopRequested = true; this.events.push('bell'); }
        }
        if (d < -12 && !this.model.doorsOpen()) {
          const waiting = (stop.waitingBy && stop.waitingBy[this.line.id]) || 0;
          if (!this.served.has(this.stopIx) && (this.stopRequested || waiting >= 1)) sim.toast(`Vynechaná zastávka: ${stop.name}`, 'warn');
          this.stopIx++;
          this.stopRequested = false;
        }
      }
      const sched = this.scheduledAt(pr.s);
      if (sched !== null && !(this.model.doorsOpen() && this.served.has(this.stopIx))) this.delay = Math.round(now - sched);
    }
    this.model.state.brake = c.brake > 0.05 || (Math.abs(this.v) < 0.1 && !c.parkingBrake && c.selector !== 'N');
    this.model.state.reverse = c.selector === 'R';
  }

  groundSlope() {
    const f = this.phys.forward;
    const wb = this.spec.wheelbase;
    const hr = this.ctx.surfaceHeight(this.phys.x, this.phys.z);
    const hf = this.ctx.surfaceHeight(this.phys.x + f.x * wb, this.phys.z + f.z * wb);
    return { slope: (hf - hr) / wb, lateral: 0 };
  }

  outline() {
    const f = this.phys.forward, r = { x: -f.z, z: f.x };
    const hw = this.spec.width / 2;
    const fr = this.frontBumperOffset, bk = -this.spec.overhangRear;
    const pts = [];
    for (const u of [bk, (bk + fr) / 2, fr]) for (const w of [-hw, hw]) pts.push({ x: this.phys.x + f.x * u + r.x * w, z: this.phys.z + f.z * u + r.z * w });
    pts.push({ x: this.phys.x + f.x * fr, z: this.phys.z + f.z * fr });
    return pts;
  }

  collide(now, sim) {
    const pts = this.outline();
    const near = this.ctx.buildings.nearby(this.phys.x, this.phys.z, 16);
    for (const fp of near) {
      for (const p of pts) {
        if (p.x < fp.minX || p.x > fp.maxX || p.z < fp.minZ || p.z > fp.maxZ) continue;
        if (pointInPolygon(p.x, p.z, fp.ring)) {
          // push back opposite to the direction of travel and stop
          const f = this.phys.forward;
          const sgn = Math.sign(this.phys.v) || 1;
          this.phys.x -= f.x * sgn * 0.3; this.phys.z -= f.z * sgn * 0.3;
          if (Math.abs(this.phys.v) > 1.5 && now - this.lastCollision > 2) { sim.toast('Kolízia s budovou!', 'error'); this.lastCollision = now; }
          this.phys.v = 0;
          return;
        }
      }
    }
    // keep inside the map
    const b = this.ctx.geo.bounds;
    if (this.phys.x < b.x0 + 20 || this.phys.x > b.x1 - 20 || this.phys.z < b.z0 + 20 || this.phys.z > b.z1 - 20) {
      const c = this.ctx.geo.clampToBounds(this.phys.x, this.phys.z, 20);
      this.phys.x = c.x; this.phys.z = c.z; this.phys.v = 0;
    }
  }

  // ------------------------------------------------------------------ common
  update(dt, now, sim) {
    if (this.mode === 'player') this.playerUpdate(dt, now, sim);
    else this.aiUpdate(dt, now, sim);
    this.syncModel(dt);
  }

  syncModel(dt) {
    const p = this.phys;
    const f = p.forward;
    const wb = this.spec.wheelbase, tr = this.spec.trackRear / 2 + 0.15;
    const S = this.ctx.surfaceHeight;
    const hR = S(p.x, p.z), hF = S(p.x + f.x * wb, p.z + f.z * wb);
    const rx = -f.z, rz = f.x;
    const hRight = S(p.x + rx * tr, p.z + rz * tr), hLeft = S(p.x - rx * tr, p.z - rz * tr);
    const root = this.model.root;
    root.position.set(p.x, hR, p.z);
    root.rotation.set(Math.atan2(hF - hR, wb), p.yaw, Math.atan2(hRight - hLeft, 2 * tr) * 0.8, 'YXZ');
    this.model.update(dt, p, this.controls);
  }

  info(now) {
    const dir = this.dir();
    const next = dir && this.stopIx < dir.stops.length ? dir.stops[this.stopIx] : null;
    return {
      id: this.id, plate: this.plate, type: this.spec.shortName,
      line: this.line ? this.line.number : null, dest: dir ? dir.stops[dir.stops.length - 1].name : '',
      next: next ? next.name : null, nextTime: next && this.trip ? fmtTime(this.trip.times[this.stopIx]) : '',
      delay: this.delay, passengers: this.passengers, speed: Math.abs(this.v) * 3.6, state: this.state,
      tripDep: this.trip ? fmtTime(this.trip.dep) : '',
    };
  }

  dispose() {
    this.ctx.scene.remove(this.model.root);
    const mats = new Set();
    this.model.root.traverse((o) => {
      if (o.geometry && !o.geometry.userData.shared) o.geometry.dispose();
      for (const m of [].concat(o.material || [])) if (!m.userData.shared) mats.add(m);
    });
    for (const m of mats) {
      for (const k of ['map', 'emissiveMap', 'alphaMap']) if (m[k] && !m[k].userData.shared) m[k].dispose();
      m.dispose();
    }
    if (this.cockpit) for (const mr of this.cockpit.mirrors) mr.rt.dispose();
  }
}
