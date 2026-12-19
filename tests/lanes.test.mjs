import test from 'node:test';
import assert from 'node:assert/strict';
import { loadData } from './_data.mjs';
import { createGeo } from '../src/core/geo.js';
import { createRoadGraph } from '../src/sim/roadGraph.js';
import { createNetwork } from '../src/sim/network.js';
import { buildLanePath, projectOnPath } from '../src/sim/lanes.js';
import { demandFactor } from '../src/sim/passengers.js';

const D = loadData();
const geo = createGeo(D);
const G = createRoadGraph(D);
const N = createNetwork(D, G, geo);

test('lane paths: stops in order, inside the path, speeds within limits', () => {
  for (const line of N.lines) {
    for (const dir of line.dirs) {
      const lane = buildLanePath(dir, G);
      assert.equal(lane.stopS.length, dir.stops.length, `line ${line.number}`);
      for (let i = 1; i < lane.stopS.length; i++) assert.ok(lane.stopS[i] >= lane.stopS[i - 1], `line ${line.number} stop ${i} out of order`);
      assert.ok(lane.stopS[lane.stopS.length - 1] <= lane.len + 1e-6);
      // the lane length stays close to the centre-line route length
      assert.ok(Math.abs(lane.len - dir.route.length) / dir.route.length < 0.05, `line ${line.number} lane ${lane.len} vs route ${dir.route.length}`);
      for (let i = 0; i < lane.vmax.length; i++) assert.ok(lane.vmax[i] >= 2.2 - 1e-6 && lane.vmax[i] <= 50 / 3.6 + 1.01);
    }
  }
});

test('lane path is offset to the right of the route centre line', () => {
  const dir = N.lines.find((l) => l.number === '1').dirs[0];
  const lane = buildLanePath(dir, G);
  let right = 0, n = 0;
  for (let s = 200; s < lane.len - 200; s += 150) {
    const p = lane.at(s);
    const c = projectOnPath(dir.route.points, dir.route.cum, p.x, p.z, 0);
    const q = dir.route.points[c.i], q2 = dir.route.points[c.i + 1];
    const dx = q2.x - q.x, dz = q2.z - q.z;
    // right of travel direction (dx,dz) is (-dz,dx)
    if ((p.x - q.x) * -dz + (p.z - q.z) * dx > 0) right++;
    n++;
  }
  assert.ok(right / n > 0.85, `only ${right}/${n} samples right of centre`);
});

test('passenger demand peaks in the morning rush and is low at night', () => {
  assert.ok(demandFactor(7 * 3600) > 1.2);
  assert.ok(demandFactor(3 * 3600) < 0.1);
  assert.ok(demandFactor(14.5 * 3600) > demandFactor(10 * 3600));
});
