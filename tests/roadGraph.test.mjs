import test from 'node:test';
import assert from 'node:assert/strict';
import { loadData } from './_data.mjs';
import { createGeo } from '../src/core/geo.js';
import { createRoadGraph } from '../src/sim/roadGraph.js';

const D = loadData();
const geo = createGeo(D);
const G = createRoadGraph(D);
const stop = (n) => D.stops.find((s) => s.n === n);

test('route Železničná stanica -> Klačno exists and is 2-6 km', () => {
  const a = G.nearestEdge(stop('Železničná stanica').x, stop('Železničná stanica').z);
  const b = G.nearestEdge(stop('Klačno').x, stop('Klačno').z);
  const r = G.route(a, b);
  assert.ok(r, 'route found');
  assert.ok(r.length > 2000 && r.length < 6000, `length ${r.length}`);
  assert.ok(r.points.length > 10);
});

test('one-way edges are never traversed backwards', () => {
  const a = G.nearestEdge(stop('Baničné').x, stop('Baničné').z);
  const b = G.nearestEdge(stop('Galéria').x, stop('Galéria').z);
  const r = G.route(a, b);
  assert.ok(r);
  for (const sp of r.spans) {
    const e = G.edges[sp.edge];
    if (e.oneway === 1) assert.equal(sp.dir, 1);
    if (e.oneway === -1) assert.equal(sp.dir, -1);
  }
});

test('route unreachable returns null', () => {
  const a = G.nearestEdge(stop('Klačno').x, stop('Klačno').z);
  const fake = { edge: a.edge, s: 0, x: a.x, z: a.z };
  // An isolated edge: find one whose nodes have no other connections.
  const iso = G.edges.find((e) => e.drivable && e.oneway === 0 && G.nodes[e.a].out.length === 1 && G.nodes[e.z].out.length === 1);
  if (!iso) return; // data has no isolated edge
  const r = G.route(fake, { edge: iso.id, s: iso.len / 2, x: iso.pts[0].x, z: iso.pts[0].z });
  assert.equal(r, null);
});

test('nearestEdge returns null when nothing within maxDist', () => {
  assert.equal(G.nearestEdge(geo.bounds.x0 - 5000, geo.bounds.z0 - 5000, 60), null);
});
