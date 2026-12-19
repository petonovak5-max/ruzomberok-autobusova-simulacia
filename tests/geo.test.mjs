import test from 'node:test';
import assert from 'node:assert/strict';
import { loadData } from './_data.mjs';
import { createGeo } from '../src/core/geo.js';

const D = loadData();
const geo = createGeo(D);

test('height at Mestský úrad is about 494 m a.s.l.', () => {
  const p = geo.toLocal(49.08156, 19.30341);
  const h = geo.heightAt(p.x, p.z) + geo.base;
  assert.ok(Math.abs(h - 494) < 10, `got ${h}`);
});

test('heightAt clamps outside the data bounds', () => {
  const far = geo.heightAt(1e6, -1e6);
  assert.ok(Number.isFinite(far));
  const edge = geo.heightAt(geo.bounds.x1, geo.bounds.z0);
  assert.ok(Math.abs(far - edge) < 1e-6);
});

test('toLocal/toLatLon roundtrip', () => {
  const p = geo.toLocal(49.0832, 19.3089);
  const q = geo.toLatLon(p.x, p.z);
  assert.ok(Math.abs(q.lat - 49.0832) < 1e-9 && Math.abs(q.lon - 19.3089) < 1e-9);
});
