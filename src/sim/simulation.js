// Simulation core: clock, dispatch of timetabled trips, buses, passengers and car traffic.
import { buildLanePath } from './lanes.js';
import { createPassengers } from './passengers.js';
import { createTraffic } from './traffic.js';
import { Bus } from '../vehicles/bus.js';
import { BUS_SPECS } from '../vehicles/busSpecs.js';

const PRE_DEPARTURE = 90; // s before departure the bus appears at the first stop
const FAR_UPDATE = 700; // m: beyond this AI buses are updated at a reduced rate

export function createSimulation({ scene, geo, graph, network, world, onToast }) {
  const ctx = {
    scene, geo, buildings: world.buildings,
    surfaceHeight(x, z) {
      const ne = graph.nearestEdge(x, z, 7);
      if (ne) {
        const prof = world.roads.profiles.get(ne.edge);
        if (prof) return prof(x, z, ne.s).y;
      }
      return geo.heightAt(x, z) + 0.1;
    },
  };

  const clock = { t: 6.5 * 3600, scale: 1, paused: false, day: 135 };
  const buses = new Map(); // key -> Bus
  const lanes = new Map(); // `${lineId}:${dirIx}` -> lane
  const passengers = createPassengers(scene, network, geo);
  const traffic = createTraffic(scene, graph, geo, world.roads, { maxCars: 90 });
  let player = null;
  let toastFn = onToast || (() => {});
  let farTick = 0;
  let playerLost = () => {};

  function laneFor(line, dirIx) {
    const k = `${line.id}:${dirIx}`;
    let l = lanes.get(k);
    if (!l || l.line !== line) {
      const dir = line.dirs[dirIx];
      if (!dir || dir.stops.length < 2 || dir.route.points.length < 2) return null;
      l = buildLanePath(dir, graph);
      l.line = line;
      lanes.set(k, l);
    }
    return l;
  }

  function vehicleFor(line, dirIx, trip) {
    const v = line.vehicleByTrip[`${dirIx}:${trip.id}`] || line.vehicle;
    return BUS_SPECS[v] ? v : 'citaro';
  }

  function tripKey(line, dirIx, trip) { return `${line.id}:${dirIx}:${trip.id}`; }

  /** Lane position (front axle) where a trip is supposed to be at time t. */
  function scheduledS(lane, trip, t) {
    const ts = trip.times, ss = lane.stopS;
    if (t <= ts[0]) return ss[0];
    for (let i = 1; i < ts.length; i++) {
      if (t <= ts[i]) {
        // 25 s dwell at each stop, then run to the next stop
        const runStart = ts[i - 1] + 25;
        if (t <= runStart) return ss[i - 1];
        const f = (t - runStart) / Math.max(1, ts[i] - runStart);
        return ss[i - 1] + (ss[i] - ss[i - 1]) * f;
      }
    }
    return ss[ss.length - 1];
  }

  function spawnTrip(line, dirIx, trip, t) {
    const lane = laneFor(line, dirIx);
    if (!lane) return null;
    const spec = BUS_SPECS[vehicleFor(line, dirIx, trip)];
    const bus = new Bus(ctx, spec);
    bus.assign(line, dirIx, trip, lane);
    const sAxle = scheduledS(lane, trip, t) - spec.overhangFront;
    // find the first stop not yet passed
    let ix = 0;
    while (ix < lane.stopS.length && lane.stopS[ix] - spec.overhangFront < sAxle - 1) ix++;
    bus.stopIx = Math.min(ix, lane.stopS.length - 1);
    bus.placeOnLane(sAxle);
    bus.state = 'driving';
    bus.v = ix > 0 && sAxle < lane.stopS[bus.stopIx] - spec.overhangFront - 30 ? 8 : 0;
    bus.passengers = ix > 0 ? Math.floor(5 + Math.random() * 20) : Math.floor(Math.random() * 4);
    bus.model.state.headlights = true;
    bus.key = tripKey(line, dirIx, trip);
    bus.syncModel(0);
    buses.set(bus.key, bus);
    return bus;
  }

  function dispatch() {
    const t = clock.t;
    const active = new Set();
    for (const line of network.lines) {
      line.dirs.forEach((dir, dirIx) => {
        for (const trip of dir.trips) {
          const t0 = trip.times[0] - PRE_DEPARTURE, t1 = trip.times[trip.times.length - 1];
          const key = tripKey(line, dirIx, trip);
          if (t >= t0 && t <= t1) {
            active.add(key);
            if (!buses.has(key)) spawnTrip(line, dirIx, trip, Math.max(t, trip.times[0]));
          }
        }
      });
    }
    for (const [key, bus] of buses) {
      if (bus === player || !bus.trip) continue; // free-ride buses stay until removed
      const stale = !network.lines.includes(bus.line);
      const done = bus.state === 'finished' && bus.timer <= 0;
      const outOfWindow = !active.has(key) && bus.state !== 'finished' && clock.t > bus.trip.times[bus.trip.times.length - 1] + 600;
      if (stale || done || outOfWindow) { bus.dispose(); buses.delete(key); }
    }
  }

  network.on((what) => {
    if (what !== 'lines') return;
    lanes.clear();
    for (const [key, bus] of buses) {
      if (bus === player) continue;
      bus.dispose(); buses.delete(key);
    }
  });

  function busObstacle(b) {
    const f = b.phys.forward;
    const mid = b.frontBumperOffset - b.spec.length / 2;
    return { x: b.phys.x + f.x * mid, z: b.phys.z + f.z * mid, fx: f.x, fz: f.z, v: Math.abs(b.v), halfLen: b.spec.length / 2, bus: b };
  }
  let obstacles = [];

  const sim = {
    ctx, clock, buses, passengers, traffic, lanes, laneFor,
    get player() { return player; },
    signalState: (node, edge, dir) => world.props.stateFor(node, edge, dir, clock.t),
    toast: (msg, kind) => toastFn(msg, kind),
    setToast: (f) => { toastFn = f; },
    onBusAtStop: (bus, stop, alight) => passengers.onBusAtStop(bus, stop, alight),
    exchangePassengers: (bus, stop, dt) => passengers.exchangePassengers(bus, stop, dt),
    /** Free distance ahead of a bus's front bumper along its heading. */
    gapAhead(bus, max) {
      const f = bus.phys.forward;
      const fb = bus.frontPos();
      let gap = max;
      for (const o of obstacles) {
        if (o.bus === bus) continue;
        const rx = o.x - fb.x, rz = o.z - fb.z;
        const ahead = rx * f.x + rz * f.z;
        const half = o.halfLen || 2.2;
        if (ahead + half <= 0 || ahead - half > max) continue;
        if (Math.abs(-rx * f.z + rz * f.x) > 2.1) continue;
        if (o.fx * f.x + o.fz * f.z < 0.3) continue;
        gap = Math.min(gap, ahead - half);
      }
      return gap;
    },
    setTime(sec) {
      clock.t = ((sec % 86400) + 86400) % 86400;
      if (player && player.trip) {
        const t = player.trip.times;
        if (clock.t < t[0] - PRE_DEPARTURE || clock.t > t[t.length - 1] + 600) {
          const b = player;
          player = null;
          b.mode = 'ai';
          playerLost(b);
        }
      }
      for (const [key, bus] of buses) { if (bus !== player) { bus.dispose(); buses.delete(key); } }
      dispatch();
    },
    onPlayerLost: (f) => { playerLost = f; },
    /** Hand a bus to the player. */
    takeBus(bus) {
      if (player && player !== bus) player.releaseControl();
      player = bus;
      bus.takeControl();
    },
    releasePlayer() {
      if (!player) return;
      player.releaseControl();
      player = null;
    },
    /** A fresh bus for free driving (no timetable) at a stop. */
    spawnFree(specKey, x, z, yaw) {
      const bus = new Bus(ctx, BUS_SPECS[specKey] || BUS_SPECS.citaro);
      bus.phys.place(x, z, yaw);
      bus.model.state.headlights = true;
      bus.model.sign.set('', 'Mimo prevádzky', '');
      bus.key = 'free:' + bus.id;
      bus.mode = 'player';
      buses.set(bus.key, bus);
      bus.syncModel(0);
      return bus;
    },
    removeBus(bus) {
      if (bus === player) player = null;
      bus.dispose();
      buses.delete(bus.key);
    },
    busById(id) { for (const b of buses.values()) if (b.id === id) return b; return null; },

    update(dtReal, cam) {
      const dt = clock.paused ? 0 : Math.min(0.1, dtReal) * clock.scale;
      if (dt > 0) {
        clock.t += dt;
        if (clock.t >= 86400) { clock.t -= 86400; sim.setTime(clock.t); }
        passengers.tick(dt, clock.t);
      }
      dispatch();
      obstacles = [...buses.values()].map(busObstacle).concat(traffic.cars);
      // sub-step large time scales so AI buses stay stable
      const steps = Math.max(1, Math.ceil(dt / 0.1));
      const h = dt / steps;
      farTick = (farTick + 1) % 6;
      for (const bus of buses.values()) {
        if (bus === player) continue;
        if (bus.mode !== 'ai') continue; // a free-ride bus parked by the player
        const far = Math.hypot(bus.phys.x - cam.x, bus.phys.z - cam.z) > FAR_UPDATE;
        for (let k = 0; k < steps; k++) bus.aiUpdate(h, clock.t, sim);
        if (!far || farTick === bus.id % 6) bus.syncModel(dtReal);
        bus.model.root.visible = !far || Math.hypot(bus.phys.x - cam.x, bus.phys.z - cam.z) < 2600;
      }
      if (player) {
        // the player drives in real time; clock scale only affects the world
        player.playerUpdate(Math.min(0.05, dtReal) * (clock.paused ? 0 : 1), clock.t, sim);
        player.syncModel(dtReal);
      }
      for (const bus of buses.values()) if (bus.mode !== 'ai' && bus !== player) bus.syncModel(dtReal);
      passengers.update(dtReal, cam);
      // cars are sub-stepped like the buses so high time scales stay stable; with density 0 the
      // update still runs once so that the existing cars are removed
      const busObs = obstacles.filter((o) => o.bus);
      const tSteps = Math.max(1, Math.ceil(dt / 0.1));
      for (let k = 0; k < tSteps; k++) traffic.update(dt / tSteps, cam, clock.t, sim.signalState, busObs, world.night);
    },
  };
  dispatch();
  return sim;
}
