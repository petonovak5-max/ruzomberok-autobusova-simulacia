// Player driving: binds input to the player's bus, runs the cockpit (instruments, mirrors,
// clickable buttons), driver/chase cameras, headlights at night and the bus sounds.
import * as THREE from 'three';
import { createCockpit } from '../vehicles/cockpit.js';
import { fmtTime, fmtTimeS } from '../sim/network.js';

export function createDriving({ renderer, scene, camera, sim, input, audio, geo }) {
  let bus = null;
  let view = 'cockpit'; // 'cockpit' | 'chase'
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const chase = { yaw: 0, dist: 19, height: 6.5, pos: new THREE.Vector3(), init: false };
  const tmpV = new THREE.Vector3(), tmpQ = new THREE.Quaternion(), tmpE = new THREE.Euler(0, 0, 0, 'YXZ');
  let lastInd = false;
  let fuel = 0.78;
  const listeners = new Set();

  // headlight beams (one pair, moved to the player's bus)
  const beam = new THREE.SpotLight(0xfff3dc, 0, 90, 0.5, 0.45, 1.4);
  const beamTarget = new THREE.Object3D();
  beam.target = beamTarget;
  const interiorLight = new THREE.PointLight(0xfff2e0, 0, 9, 1.6);
  // the lights always stay in the scene graph (only re-parented) so that the number of
  // lights never changes and no shader has to be recompiled when entering a bus
  scene.add(beam, beamTarget, interiorLight);

  function ensureCockpit(b) {
    if (!b.cockpit) b.cockpit = createCockpit(b.model, b.spec);
    return b.cockpit;
  }

  function attach(b) {
    if (bus === b) return;
    detach();
    bus = b;
    sim.takeBus(b);
    ensureCockpit(b);
    b.model.body.add(beam, beamTarget, interiorLight);
    beam.position.set(0, 1.0, -b.frontBumperOffset - 0.2);
    beamTarget.position.set(0, 0, -b.frontBumperOffset - 30);
    interiorLight.position.set(0, b.spec.floorHeight + 2.2, -b.frontBumperOffset / 2);
    chase.init = false;
    input.resetLook();
    audio.init(); audio.resume();
    emit();
  }

  function detach() {
    if (!bus) return;
    beam.intensity = 0; interiorLight.intensity = 0;
    scene.add(beam, beamTarget, interiorLight);
    sim.releasePlayer();
    bus = null;
    emit();
  }

  function emit() { listeners.forEach((f) => f(bus)); }

  function doAction(a) {
    if (!bus) return;
    const m = bus.model, c = bus.controls, st = m.state;
    if (a.startsWith('door') && a !== 'doorsAll') {
      const i = +a.slice(4);
      if (i < m.doors.length) {
        const open = m.doors[i].target < 0.5;
        if (!open) audio.doorWarning();
        else if (Math.abs(bus.phys.v) > 1.4) { sim.toast('Dvere sa dajú otvoriť len pod 5 km/h.', 'warn'); return; }
        m.setDoor(i, open); audio.doorAir();
      }
    } else if (a === 'doorsAll') {
      const anyOpen = m.doors.some((d) => d.target > 0.5);
      if (!anyOpen && Math.abs(bus.phys.v) > 1.4) { sim.toast('Dvere sa dajú otvoriť len pod 5 km/h.', 'warn'); return; }
      if (anyOpen) audio.doorWarning();
      m.setAllDoors(!anyOpen); audio.doorAir();
    } else if (a === 'indL') st.indicator = st.indicator === -1 ? 0 : -1;
    else if (a === 'indR') st.indicator = st.indicator === 1 ? 0 : 1;
    else if (a === 'hazard') st.hazard = !st.hazard;
    else if (a === 'lights') st.headlights = !st.headlights;
    else if (a === 'interior') st.interior = !st.interior;
    else if (a === 'parkingBrake') { c.parkingBrake = !c.parkingBrake; audio.brakeRelease(); }
    else if (a === 'gearD' || a === 'gearN' || a === 'gearR') {
      const sel = a.slice(4);
      if (sel !== 'N' && Math.abs(bus.phys.v) > 0.5 && ((sel === 'R') !== (bus.phys.v < 0))) { sim.toast('Najprv zastavte.', 'warn'); return; }
      c.selector = sel;
    } else if (a === 'kneel') {
      if (Math.abs(bus.phys.v) > 0.3) { sim.toast('Kneeling len v stoji.', 'warn'); return; }
      c.kneel = !c.kneel; audio.doorAir();
    } else if (a === 'camera') { view = view === 'cockpit' ? 'chase' : 'cockpit'; chase.init = false; input.resetLook(); emit(); }
  }

  /** Clicking a cockpit button (returns true if one was hit). */
  function click(clientX, clientY) {
    if (!bus || view !== 'cockpit' || !bus.cockpit) return false;
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const hit = raycaster.intersectObjects(bus.cockpit.buttons, false)[0];
    if (hit && hit.object.userData.action && hit.distance < 3) { doAction(hit.object.userData.action); return true; }
    return false;
  }

  function placeCamera(dt) {
    const p = bus.phys;
    if (view === 'cockpit') {
      const eye = bus.cockpit.eye;
      bus.model.body.updateWorldMatrix(true, false);
      tmpV.copy(eye).applyMatrix4(bus.model.body.matrixWorld);
      // head sways slightly with longitudinal acceleration
      camera.position.copy(tmpV);
      bus.model.body.getWorldQuaternion(tmpQ);
      tmpE.set(input.state.look.pitch - 0.2 - p.accel * 0.004, input.state.look.yaw, 0, 'YXZ');
      camera.quaternion.copy(tmpQ).multiply(new THREE.Quaternion().setFromEuler(tmpE));
      camera.fov = 68; camera.near = 0.05;
    } else {
      const f = p.forward;
      const yaw = Math.atan2(-f.x, -f.z) + input.state.look.yaw;
      const back = new THREE.Vector3(Math.sin(yaw) * chase.dist, 0, Math.cos(yaw) * chase.dist);
      const target = new THREE.Vector3(p.x + f.x * 4, bus.model.root.position.y + 1.8, p.z + f.z * 4);
      const want = target.clone().add(back);
      want.y = Math.max(geo.heightAt(want.x, want.z) + 1.5, target.y + chase.height + input.state.look.pitch * 8);
      if (!chase.init) { chase.pos.copy(want); chase.init = true; }
      chase.pos.lerp(want, 1 - Math.exp(-dt * 4));
      camera.position.copy(chase.pos);
      camera.lookAt(target);
      camera.fov = 55; camera.near = 0.3;
    }
    camera.updateProjectionMatrix();
  }

  function upcoming(now) {
    const d = bus.dir();
    if (!d || !bus.trip) return [];
    const out = [];
    for (let i = bus.stopIx; i < d.stops.length && out.length < 3; i++) out.push({ time: fmtTime(bus.trip.times[i]), name: d.stops[i].name });
    return out;
  }

  /** Before the simulation step: input → controls and discrete actions. */
  function control(dtReal) {
    if (!bus) return;
    for (const a of input.takeActions()) {
      if (a === 'camera' || a.startsWith('door') || a.startsWith('gear') || ['indL', 'indR', 'hazard', 'lights', 'parkingBrake', 'kneel', 'interior'].includes(a)) doAction(a);
      else listeners.forEach((f) => f(bus, a));
    }
    const ctl = input.update(dtReal, bus.phys.v);
    const c = bus.controls;
    c.throttle = ctl.throttle; c.brake = ctl.brake; c.steer = ctl.steer; c.retarder = ctl.retarder;
    const st = bus.model.state;
    // indicators cancel after a turn
    if (st.indicator !== 0 && Math.abs(bus.phys.steer) > 0.25) bus.indSeenTurn = true;
    if (bus.indSeenTurn && Math.abs(bus.phys.steer) < 0.05) { st.indicator = 0; bus.indSeenTurn = false; }
  }

  /** After the simulation step: camera, cockpit instruments, mirrors, lights and sound. */
  function present(dtReal, now, night) {
    if (!bus) return;
    const c = bus.controls, st = bus.model.state;
    if (night > 0.5 && !bus.autoLit) { st.interior = true; st.headlights = true; bus.autoLit = true; }
    if (night < 0.2) bus.autoLit = false;
    // stop request bell
    for (const ev of bus.events.splice(0)) if (ev === 'bell') audio.stopBell();

    placeCamera(dtReal);
    // light beams
    beam.intensity = st.headlights && night > 0.2 ? 60 * night : 0;
    interiorLight.intensity = st.interior ? 2.5 : 0;

    // cockpit
    const blink = bus.model.update(0, bus.phys, c); // query blink phase without advancing
    if (blink !== lastInd && (st.indicator || st.hazard)) audio.tick(blink);
    lastInd = blink;
    fuel = Math.max(0.05, fuel - Math.abs(bus.phys.v) * dtReal * 0.0000012);
    const dir = bus.dir();
    const next = dir && bus.stopIx < dir.stops.length ? dir.stops[bus.stopIx] : null;
    let distNext = 0;
    if (next && bus.lane) distNext = Math.max(0, Math.round(bus.lane.stopS[bus.stopIx] - (bus.s + bus.spec.overhangFront)));
    const info = {
      blink,
      cluster: {
        speed: bus.phys.speedKmh, rpm: bus.phys.rpm, engineName: bus.spec.engine.name, air: bus.phys.air, fuel,
        clock: fmtTime(now), odo: bus.phys.odometer, selector: c.selector, gear: bus.phys.gear,
        doors: bus.model.doors.map((d) => d.open), parkingBrake: c.parkingBrake, kneel: c.kneel, retarder: c.retarder,
        warnings: [...bus.phys.warnings], temp: Math.round(14 + 8 * Math.sin(((now / 3600 - 9) / 24) * Math.PI * 2)),
        passengers: bus.passengers, blink, indicator: st.indicator, hazard: st.hazard, headlights: st.headlights,
        lowAir: Math.min(bus.phys.air[0], bus.phys.air[1]) < 6, stopRequest: bus.stopRequested,
      },
      ibis: {
        line: bus.line ? bus.line.number : null, clockS: fmtTimeS(now), trip: bus.trip ? fmtTime(bus.trip.dep) : null,
        dest: dir ? dir.stops[dir.stops.length - 1].name : '', nextStop: next ? next.name : null,
        schedTime: next && bus.trip ? fmtTime(bus.trip.times[bus.stopIx]) : '', distNext, delay: bus.delay || 0, upcoming: upcoming(now),
      },
    };
    bus.cockpit.update(dtReal, bus.phys, c, info);
    if (view === 'cockpit') bus.cockpit.renderMirrors(renderer, scene, null);
    audio.update(bus.phys.rpm, c.throttle, Math.abs(bus.phys.v), view === 'cockpit');
  }

  return {
    attach, detach, control, present, click, doAction,
    get bus() { return bus; },
    get view() { return view; },
    setView(v) { view = v; chase.init = false; emit(); },
    onChange: (f) => { listeners.add(f); return () => listeners.delete(f); },
  };
}
