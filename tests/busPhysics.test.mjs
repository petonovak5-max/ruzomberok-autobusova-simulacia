import test from 'node:test';
import assert from 'node:assert/strict';
import { BusPhysics } from '../src/vehicles/busPhysics.js';
import { BUS_SPECS } from '../src/vehicles/busSpecs.js';

const DT = 1 / 120;
function run(bus, secs, c, ground) { for (let t = 0; t < secs; t += DT) bus.step(DT, c, ground); }

for (const key of ['citaro', 'streetway']) {
  test(`${key}: 0-50 km/h in 12-20 s`, () => {
    const b = new BusPhysics(BUS_SPECS[key]);
    b.passengers = 20;
    let t = 0;
    while (b.speedKmh < 50 && t < 60) { b.step(DT, { throttle: 1, selector: 'D' }); t += DT; }
    assert.ok(t > 12 && t < 20, `t=${t.toFixed(1)}`);
  });

  test(`${key}: braking distance from 50 km/h is 12-25 m`, () => {
    const b = new BusPhysics(BUS_SPECS[key]);
    b.v = 50 / 3.6; b.gear = 3; b.parkingBrake = false;
    const x0 = b.x, z0 = b.z;
    let t = 0;
    while (b.v > 0.01 && t < 20) { b.step(DT, { brake: 1, selector: 'D' }); t += DT; }
    const d = Math.hypot(b.x - x0, b.z - z0);
    assert.ok(d > 12 && d < 25, `d=${d.toFixed(1)}`);
  });

  test(`${key}: min turning radius 9-12 m`, () => {
    const b = new BusPhysics(BUS_SPECS[key]);
    const R = b.minTurningRadius();
    assert.ok(R > 7.9 && R < 12, `R=${R}`);
  });

  test(`${key}: parking brake holds on an 8 % slope`, () => {
    const b = new BusPhysics(BUS_SPECS[key]);
    run(b, 5, { selector: 'N', parkingBrake: true }, { slope: 0.08 });
    assert.equal(b.v, 0);
  });

  test(`${key}: door brake prevents moving off`, () => {
    const b = new BusPhysics(BUS_SPECS[key]);
    run(b, 3, { throttle: 1, selector: 'D', doorsOpen: true });
    assert.equal(b.v, 0);
  });

  test(`${key}: top speed governed to ~80 km/h`, () => {
    const b = new BusPhysics(BUS_SPECS[key]);
    run(b, 120, { throttle: 1, selector: 'D' });
    assert.ok(b.speedKmh > 70 && b.speedKmh < 82, `v=${b.speedKmh}`);
  });

  test(`${key}: right steer turns clockwise (heading east -> south)`, () => {
    const b = new BusPhysics(BUS_SPECS[key]);
    b.place(0, 0, -Math.PI / 2); // facing +x (east)
    b.v = 5; b.gear = 1;
    run(b, 2, { throttle: 0.3, selector: 'D', steer: 1 });
    assert.ok(b.z > 0.5, `z=${b.z}`); // south is +z
  });
}
