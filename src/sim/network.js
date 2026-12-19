// MHD network model: stops (platforms), lines, routes on the road graph and timetables.
import { cumulative, pointAlong } from '../core/geo.js';

export const VEHICLE_TYPES = ['citaro', 'streetway'];
const DEFAULT_COLORS = ['#e2231a', '#0072bc', '#00a651', '#f7941d', '#92278f', '#00aeef', '#c4161c', '#0b8a43', '#6d6e71', '#d4145a'];
const EXCLUDE_SERVICE = new Set(['service', 'unknown', 'living_street']);

export function fmtTime(sec) {
  sec = ((Math.round(sec) % 86400) + 86400) % 86400;
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
  return `${h}:${String(m).padStart(2, '0')}`;
}

export function fmtTimeS(sec) {
  sec = ((Math.round(sec) % 86400) + 86400) % 86400;
  const s = sec % 60;
  return `${fmtTime(sec)}:${String(s).padStart(2, '0')}`;
}

export function parseTime(str) {
  const m = /^\s*(\d{1,2})[:.](\d{2})\s*$/.exec(str || '');
  if (!m) return null;
  const h = +m[1], mi = +m[2];
  if (h > 24 || mi > 59) return null;
  return h * 60 + mi;
}

/** Departures (minutes of day) for an interval schedule. Empty if invalid. */
export function intervalDepartures(firstMin, lastMin, interval) {
  if (!(interval > 0) || firstMin == null || lastMin == null || lastMin < firstMin) return [];
  const out = [];
  for (let t = firstMin; t <= lastMin + 1e-6; t += interval) out.push(Math.round(t * 10) / 10);
  return out;
}

/** Delay in seconds (positive = late) of a vehicle at stop index stopIx at time nowSec. */
export function scheduleDelay(trip, stopIx, nowSec) {
  return Math.round(nowSec - trip.times[stopIx]);
}

export function createNetwork(data, graph, geo) {
  let nextStopId = 1;
  let nextLineId = 1;
  const stops = new Map();
  const lines = [];
  const listeners = new Set();
  const emit = (what) => listeners.forEach((f) => f(what));

  // Building volume grid for passenger demand estimation (100 m cells).
  const DC = 100;
  const demandGrid = new Map();
  for (const b of data.buildings) {
    const p = b.p;
    let cx = 0, cz = 0, n = p.length / 2, area = 0;
    for (let i = 0; i < p.length; i += 2) {
      cx += p[i]; cz += p[i + 1];
      const j = (i + 2) % p.length;
      area += (p[i] * p[j + 1] - p[j] * p[i + 1]) / 200;
    }
    cx /= n * 10; cz /= n * 10;
    const vol = Math.abs(area) * b.h;
    const residential = !b.c || b.c === 'apartments' || b.c === 'house' || b.c === 'residential';
    const k = `${Math.floor(cx / DC)},${Math.floor(cz / DC)}`;
    demandGrid.set(k, (demandGrid.get(k) || 0) + vol * (residential ? 1 : 0.6));
  }

  function catchment(x, z, r = 350) {
    let v = 0;
    const cr = Math.ceil(r / DC);
    const cx = Math.floor(x / DC), cz = Math.floor(z / DC);
    for (let i = -cr; i <= cr; i++) for (let j = -cr; j <= cr; j++) {
      const d = Math.hypot(i * DC, j * DC);
      if (d > r + DC) continue;
      v += (demandGrid.get(`${cx + i},${cz + j}`) || 0) * Math.max(0.2, 1 - d / (r + DC));
    }
    return v;
  }

  function snapStop(x, z) {
    return graph.nearestEdge(x, z, 30, { exclude: EXCLUDE_SERVICE }) || graph.nearestEdge(x, z, 60);
  }

  function makeStop(o) {
    const snap = snapStop(o.x, o.z);
    if (!snap) return { error: 'Zastávka musí byť do 60 m od zjazdnej cesty.' };
    const id = o.id || `S${nextStopId++}`;
    const st = {
      id, name: o.name, x: o.x, z: o.z, snap, shelter: !!o.shelter, bay: !!o.bay, osm: !!o.osm,
      custom: !!o.custom, lat: o.lat, lon: o.lon, demand: catchment(o.x, o.z), waiting: 0,
    };
    stops.set(id, st);
    return st;
  }

  // ---- default stops from OSM
  for (const s of data.stops) {
    makeStop({ name: s.n, x: s.x, z: s.z, shelter: s.sh === 1, osm: s.osm === 1, lat: s.lat, lon: s.lon });
  }

  function stopsByName(name) {
    const out = [];
    for (const s of stops.values()) if (s.name === name) out.push(s);
    return out;
  }

  function isRightSide(stop, span) {
    if (!span || span.edge !== stop.snap.edge) return true;
    return stop.snap.side * span.dir > 0;
  }

  // Choose platforms for a sequence of stop names (right-hand side of travel).
  function resolvePlatforms(names) {
    const chosen = [];
    for (let i = 0; i < names.length; i++) {
      const cands = stopsByName(names[i]);
      if (!cands.length) { chosen.push(null); continue; }
      if (cands.length === 1) { chosen.push(cands[0]); continue; }
      if (i === 0) {
        const nextC = stopsByName(names[1] || '')[0];
        let best = cands[0], bc = Infinity;
        for (const c of cands) {
          const r = nextC ? graph.route(c.snap, nextC.snap) : null;
          const cost = (r ? r.time : 1e6) + (r && !(c.snap.side * r.spans[0].dir > 0) && r.spans[0].edge === c.snap.edge ? 90 : 0);
          if (cost < bc) { bc = cost; best = c; }
        }
        chosen.push(best);
        continue;
      }
      const prev = chosen[i - 1];
      let best = cands[0], bc = Infinity;
      for (const c of cands) {
        const r = prev ? graph.route(prev.snap, c.snap) : null;
        const cost = (r ? r.time : 1e6) + (r && !isRightSide(c, r.spans[r.spans.length - 1]) ? 90 : 0);
        if (cost < bc) { bc = cost; best = c; }
      }
      chosen.push(best);
    }
    return chosen;
  }

  /** Build the geometric route for a list of stop objects. */
  function buildRoute(stopList) {
    const points = [];
    const stopS = [0];
    const errors = [];
    const spans = [];
    let length = 0;
    for (let i = 0; i + 1 < stopList.length; i++) {
      const a = stopList[i], b = stopList[i + 1];
      const r = a && b ? graph.route(a.snap, b.snap) : null;
      if (!r) {
        errors.push(`Medzi zastávkami „${a ? a.name : '?'}“ a „${b ? b.name : '?'}“ neexistuje cesta.`);
        const pa = a || b, pb = b || a;
        if (pa && pb) {
          if (!points.length) points.push({ x: pa.snap.x, z: pa.snap.z });
          points.push({ x: pb.snap.x, z: pb.snap.z });
          length += Math.hypot(pb.snap.x - pa.snap.x, pb.snap.z - pa.snap.z);
        }
        stopS.push(length);
        continue;
      }
      for (const p of r.points) {
        const l = points[points.length - 1];
        if (!l || Math.hypot(l.x - p.x, l.z - p.z) > 0.05) points.push(p);
      }
      spans.push(...r.spans);
      length += r.length;
      stopS.push(length);
    }
    if (points.length === 1) points.push({ x: points[0].x + 0.1, z: points[0].z });
    const cum = cumulative(points);
    // Re-measure stop positions on the merged polyline (merging drops duplicate points).
    const scale = length > 0 ? cum[cum.length - 1] / length : 1;
    return { points, cum, length: cum[cum.length - 1] || 0, stopS: stopS.map((s) => s * scale), errors, spans };
  }

  /** Estimated running minutes between consecutive stops for a custom route. */
  function estimateRunMinutes(route, nStops) {
    const out = [0];
    for (let i = 1; i < nStops; i++) {
      const d = route.stopS[i] - route.stopS[i - 1];
      // Effective city speed incl. acceleration/braking ≈ 24 km/h, plus 20 s dwell.
      const sec = d / (24 / 3.6) + 20;
      out.push(Math.round((out[i - 1] + sec / 60) * 2) / 2);
    }
    return out;
  }

  function buildDirection(dirDef) {
    const stopList = dirDef.stopIds.map((id) => stops.get(id)).filter(Boolean);
    const route = buildRoute(stopList);
    let runMin = dirDef.runMin && dirDef.runMin.length === stopList.length ? dirDef.runMin.slice() : null;
    const estimated = estimateRunMinutes(route, stopList.length);
    if (!runMin) runMin = estimated;
    const sched = dirDef.schedule || { mode: 'interval', first: 300, last: 1320, interval: 30 };
    const deps = sched.mode === 'list' ? sched.deps.slice() : intervalDepartures(sched.first, sched.last, sched.interval);
    const trips = deps.map((dep, k) => ({
      id: `${k}`, dep: dep * 60, times: runMin.map((m) => dep * 60 + m * 60), note: (sched.notes && sched.notes[k]) || '',
    }));
    return {
      name: dirDef.name || (stopList.length ? stopList[stopList.length - 1].name : ''),
      dest: stopList.length ? stopList[stopList.length - 1].name : '',
      from: stopList.length ? stopList[0].name : '',
      stopIds: stopList.map((s) => s.id), stops: stopList, route, runMin, estimatedMin: estimated,
      schedule: sched, trips,
    };
  }

  function buildLine(def) {
    const line = {
      id: def.id || `L${nextLineId++}`, number: def.number, color: def.color || DEFAULT_COLORS[lines.length % DEFAULT_COLORS.length],
      vehicle: VEHICLE_TYPES.includes(def.vehicle) ? def.vehicle : 'citaro', real: !!def.real, dirs: [],
      vehicleByTrip: def.vehicleByTrip || {},
    };
    line.dirs = def.dirs.map(buildDirection);
    line.errors = line.dirs.flatMap((d) => d.route.errors);
    return line;
  }

  function lineDefOf(line) {
    return {
      id: line.id, number: line.number, color: line.color, vehicle: line.vehicle, real: line.real,
      vehicleByTrip: line.vehicleByTrip,
      dirs: line.dirs.map((d) => ({ name: d.name, stopIds: d.stopIds, runMin: d.runMin, schedule: d.schedule })),
    };
  }

  function addLine(def) {
    const line = buildLine(def);
    lines.push(line);
    emit('lines');
    return line;
  }

  function updateLine(id, def) {
    const i = lines.findIndex((l) => l.id === id);
    if (i < 0) return null;
    const line = buildLine({ ...def, id });
    lines[i] = line;
    emit('lines');
    return line;
  }

  function removeLine(id) {
    const i = lines.findIndex((l) => l.id === id);
    if (i >= 0) { lines.splice(i, 1); emit('lines'); }
  }

  function rebuildLinesUsing(stopId) {
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].dirs.some((d) => d.stopIds.includes(stopId))) {
        const def = lineDefOf(lines[i]);
        // running times of real lines stay; custom lines are re-estimated
        if (!def.real) def.dirs.forEach((d) => { d.runMin = null; });
        lines[i] = buildLine(def);
      }
    }
  }

  // ---- default (real) lines from imhd.sk
  for (const L of data.lines) {
    const dirs = L.dirs.map((d) => {
      const plats = resolvePlatforms(d.stops);
      return {
        name: d.name, stopIds: plats.filter(Boolean).map((s) => s.id),
        runMin: plats.every(Boolean) ? d.min : null,
        schedule: { mode: 'list', deps: d.deps, notes: d.notes, daytype: d.daytype },
      };
    });
    addLine({ number: L.id, color: L.color, vehicle: ['3', '4', '7'].includes(L.id) ? 'streetway' : 'citaro', real: true, dirs });
  }

  // ---- editing API
  function addStop(x, z, name) {
    const st = makeStop({ x, z, name: name || `Nová zastávka ${nextStopId}`, custom: true, shelter: false });
    if (!st.error) emit('stops');
    return st;
  }

  function moveStop(id, x, z) {
    const st = stops.get(id);
    if (!st) return { error: 'Zastávka neexistuje.' };
    const snap = snapStop(x, z);
    if (!snap) return { error: 'Zastávka musí byť do 60 m od zjazdnej cesty.' };
    Object.assign(st, { x, z, snap, demand: catchment(x, z), moved: true });
    rebuildLinesUsing(id);
    emit('stops'); emit('lines');
    return st;
  }

  function renameStop(id, name) {
    const st = stops.get(id);
    if (st && name) { st.name = name; emit('stops'); }
  }

  function setStopInfra(id, patch) {
    const st = stops.get(id);
    if (!st) return;
    if ('shelter' in patch) st.shelter = !!patch.shelter;
    if ('bay' in patch) st.bay = !!patch.bay;
    st.infraChanged = true;
    emit('stops');
  }

  function removeStop(id) {
    if (!stops.has(id)) return { error: 'Zastávka neexistuje.' };
    const used = lines.filter((l) => l.dirs.some((d) => d.stopIds.includes(id)));
    if (used.length) return { error: `Zastávku používajú linky ${used.map((l) => l.number).join(', ')}.` };
    stops.delete(id);
    emit('stops');
    return { ok: true };
  }

  function setBusLane(edgeId, on) {
    const e = graph.edges[edgeId];
    if (!e || !e.drivable) return;
    e.busLane = !!on;
    emit('buslanes');
  }

  function busLaneEdges() {
    return graph.edges.filter((e) => e.busLane).map((e) => e.id);
  }

  /** Lines serving a stop. */
  function linesAtStop(id) {
    return lines.filter((l) => l.dirs.some((d) => d.stopIds.includes(id)));
  }

  /** Statistics for the director panel. */
  function lineStats(line) {
    const out = { lengthKm: 0, trips: 0, vehiclesNeeded: 0, dailyKm: 0, demand: 0 };
    for (const d of line.dirs) {
      out.lengthKm += d.route.length / 1000;
      out.trips += d.trips.length;
      out.dailyKm += (d.route.length / 1000) * d.trips.length;
      out.demand += d.stops.reduce((a, s) => a + s.demand, 0);
    }
    // vehicles: max simultaneous trips in service + 10 % layover
    const ev = [];
    for (const d of line.dirs) for (const t of d.trips) { ev.push([t.times[0], 1]); ev.push([t.times[t.times.length - 1] + 300, -1]); }
    ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    let cur = 0;
    for (const [, v] of ev) { cur += v; out.vehiclesNeeded = Math.max(out.vehiclesNeeded, cur); }
    out.costEur = Math.round(out.dailyKm * 2.85);
    out.passengers = Math.round(Math.min(out.trips * 70, out.demand / 900 * Math.sqrt(out.trips)));
    return out;
  }

  function serialize() {
    return JSON.stringify({
      v: 1,
      stops: [...stops.values()].filter((s) => s.custom || s.moved || s.infraChanged).map((s) => ({
        id: s.id, name: s.name, x: s.x, z: s.z, shelter: s.shelter, bay: s.bay, custom: s.custom,
      })),
      busLanes: busLaneEdges(),
      lines: lines.map(lineDefOf),
      nextStopId, nextLineId,
    });
  }

  function load(json) {
    const st = typeof json === 'string' ? JSON.parse(json) : json;
    if (!st || st.v !== 1) return false;
    for (const s of st.stops || []) {
      const ex = stops.get(s.id);
      if (ex) {
        const snap = snapStop(s.x, s.z);
        if (snap) Object.assign(ex, { x: s.x, z: s.z, snap, name: s.name, shelter: s.shelter, bay: s.bay, moved: true, demand: catchment(s.x, s.z) });
      } else {
        makeStop({ ...s, custom: true });
      }
    }
    graph.edges.forEach((e) => { e.busLane = false; });
    for (const id of st.busLanes || []) if (graph.edges[id]) graph.edges[id].busLane = true;
    lines.length = 0;
    for (const def of st.lines || []) lines.push(buildLine(def));
    nextStopId = Math.max(nextStopId, st.nextStopId || 1);
    nextLineId = Math.max(nextLineId, st.nextLineId || 1);
    emit('stops'); emit('lines'); emit('buslanes');
    return true;
  }

  function positionOnRoute(dir, s) {
    return pointAlong(dir.route.points, s, dir.route.cum);
  }

  return {
    stops, lines, on: (f) => { listeners.add(f); return () => listeners.delete(f); }, emit,
    addStop, moveStop, removeStop, renameStop, setStopInfra, stopsByName,
    addLine, updateLine, removeLine, buildLine, lineDefOf, linesAtStop, lineStats,
    setBusLane, busLaneEdges, serialize, load, positionOnRoute, catchment, estimateRunMinutes,
  };
}
