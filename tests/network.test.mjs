import test from 'node:test';
import assert from 'node:assert/strict';
import { loadData } from './_data.mjs';
import { createGeo } from '../src/core/geo.js';
import { createRoadGraph } from '../src/sim/roadGraph.js';
import { createNetwork, intervalDepartures, scheduleDelay, parseTime } from '../src/sim/network.js';

const D = loadData();
const geo = createGeo(D);
const G = createRoadGraph(D);
const t0 = Date.now();
const N = createNetwork(D, G, geo);
console.log('network build ms', Date.now() - t0);

test('default network has the 6 real lines', () => {
  assert.deepEqual(N.lines.map((l) => l.number).sort(), ['1', '2', '3', '4', '6', '7']);
});

test('line 1 first direction has 32 stops, first departure 5:01, no routing errors', () => {
  const l1 = N.lines.find((l) => l.number === '1');
  assert.equal(l1.dirs[0].stops.length, 32);
  assert.equal(l1.dirs[0].trips[0].dep, 5 * 3600 + 60);
  assert.deepEqual(l1.errors, []);
  const km = l1.dirs[0].route.length / 1000;
  assert.ok(km > 8 && km < 25, `km ${km}`);
});

test('all real lines route without errors', () => {
  for (const l of N.lines) assert.deepEqual(l.errors, [], `line ${l.number}`);
});

test('interval 15 min from 6:00 to 8:00 gives 9 departures', () => {
  assert.equal(intervalDepartures(360, 480, 15).length, 9);
});

test('empty timetable for invalid ranges', () => {
  assert.deepEqual(intervalDepartures(480, 360, 15), []);
  assert.deepEqual(intervalDepartures(360, 480, 0), []);
});

test('scheduleDelay and parseTime', () => {
  assert.equal(scheduleDelay({ times: [100, 200] }, 1, 230), 30);
  assert.equal(parseTime('7:05'), 425);
  assert.equal(parseTime('25:00'), null);
});

test('snap far away returns an error', () => {
  const r = N.addStop(geo.bounds.x0 - 4000, geo.bounds.z0 - 4000, 'X');
  assert.ok(r.error);
});

test('custom line can be created, serialized and loaded', () => {
  const a = N.stopsByName('Galéria')[0], b = N.stopsByName('Klačno')[0];
  const ln = N.addLine({ number: '10', vehicle: 'streetway', dirs: [{ stopIds: [a.id, b.id], schedule: { mode: 'interval', first: 360, last: 420, interval: 20 } }] });
  assert.equal(ln.dirs[0].trips.length, 4);
  assert.ok(ln.dirs[0].runMin[1] > 2);
  const json = N.serialize();
  assert.ok(N.load(json));
  assert.ok(N.lines.find((l) => l.number === '10'));
});
