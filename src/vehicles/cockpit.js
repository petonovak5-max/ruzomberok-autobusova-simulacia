// Driver workplace: dashboard with live instruments, steering wheel, pedals, door/gear/brake
// controls (clickable), IBIS terminal and rendered rear-view mirrors.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createInstruments } from './instruments.js';

function btnTexture(label, color) {
  const c = document.createElement('canvas'); c.width = 128; c.height = 128;
  const x = c.getContext('2d');
  x.fillStyle = '#1b1d20'; x.fillRect(0, 0, 128, 128);
  x.fillStyle = color; x.beginPath(); x.roundRect(8, 8, 112, 112, 18); x.fill();
  x.fillStyle = '#fff'; x.font = `bold ${label.length > 2 ? 34 : 56}px Arial`; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(label, 64, 68);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export function createCockpit(model, spec) {
  const { front } = model.dims;
  const fl = spec.floorHeight;
  const g = new THREE.Group();
  g.name = 'cockpit';
  const dashMat = new THREE.MeshStandardMaterial({ color: 0x2a2c2f, roughness: 0.75 });
  const dashTop = new THREE.MeshStandardMaterial({ color: 0x1c1d1f, roughness: 0.9 });
  const plastic = new THREE.MeshStandardMaterial({ color: 0x3a3d41, roughness: 0.6 });
  const metal = new THREE.MeshStandardMaterial({ color: 0x8a8f95, roughness: 0.35, metalness: 0.8 });
  const seatMat = new THREE.MeshStandardMaterial({ color: 0x222a33, roughness: 0.95 });

  const zf = -front;
  const DX = -0.68; // driver centre line (left-hand drive)
  const eye = new THREE.Vector3(DX, fl + 1.5, zf + 1.42);

  // ------------------------------------------------------------ dashboard body
  const parts = [];
  const b = (w, h, d, x, y, z, rx = 0) => { const q = new THREE.BoxGeometry(w, h, d); if (rx) q.rotateX(rx); q.translate(x, y, z); parts.push(q); };
  b(1.55, 0.62, 0.55, -0.48, fl + 0.62, zf + 0.42); // lower console
  b(1.55, 0.06, 0.62, -0.48, fl + 0.96, zf + 0.42, -0.32); // sloped top
  b(0.5, 0.5, 0.5, 0.75, fl + 0.55, zf + 0.42); // right console (ticket printer base)
  b(0.42, 0.85, 0.9, -1.05, fl + 0.55, zf + 1.25); // left side panel
  b(0.12, 0.12, 0.6, DX, fl + 0.95, zf + 0.85, -0.9); // steering column
  const dash = new THREE.Mesh(mergeGeometries(parts), dashMat);
  dash.castShadow = true;
  g.add(dash);

  // ------------------------------------------------------------ instruments
  const inst = createInstruments(spec);
  const cluster = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.213), new THREE.MeshBasicMaterial({ map: inst.texture, toneMapped: false }));
  cluster.position.set(DX, fl + 1.07, zf + 0.76);
  cluster.lookAt(eye.x, eye.y - 0.1, eye.z);
  g.add(cluster);
  const hood = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.018, 0.13), dashTop);
  hood.position.set(DX, fl + 1.18, zf + 0.73); hood.rotation.x = -0.35;
  g.add(hood);
  const ibis = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.15), new THREE.MeshBasicMaterial({ map: inst.ibisTexture, toneMapped: false }));
  ibis.position.set(0.02, fl + 1.12, zf + 0.62);
  ibis.lookAt(eye.x, eye.y, eye.z);
  g.add(ibis);
  const ibisFrame = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.19, 0.04), plastic);
  ibisFrame.position.copy(ibis.position); ibisFrame.quaternion.copy(ibis.quaternion); ibisFrame.translateZ(-0.025);
  g.add(ibisFrame);

  // ------------------------------------------------------------ steering wheel
  const wheel = new THREE.Group();
  const rimG = new THREE.TorusGeometry(0.245, 0.02, 10, 40);
  const spokes = [0, (2 * Math.PI) / 3, (4 * Math.PI) / 3].map((a) => {
    const s = new THREE.BoxGeometry(0.22, 0.03, 0.015);
    s.translate(0.11, 0, 0); s.rotateZ(a - Math.PI / 2);
    return s;
  });
  const hub = new THREE.CylinderGeometry(0.07, 0.08, 0.05, 20); hub.rotateX(Math.PI / 2);
  wheel.add(new THREE.Mesh(rimG, new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.7 })));
  wheel.add(new THREE.Mesh(mergeGeometries([...spokes, hub].map((q) => (q.index ? q.toNonIndexed() : q))), plastic));
  const wheelMount = new THREE.Group();
  wheelMount.position.set(DX, fl + 0.98, zf + 1.02);
  wheelMount.rotation.x = -1.05; // bus wheels are almost horizontal
  wheelMount.add(wheel);
  g.add(wheelMount);

  // ------------------------------------------------------------ pedals
  const pedal = (x) => {
    const p = new THREE.Group();
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.22, 0.02), metal);
    m.position.y = 0.11;
    p.add(m);
    p.position.set(x, fl + 0.06, zf + 0.82);
    p.rotation.x = -0.6;
    g.add(p);
    return p;
  };
  const gasPedal = pedal(DX + 0.16);
  const brakePedal = pedal(DX - 0.05);

  // ------------------------------------------------------------ driver seat
  const seat = new THREE.Group();
  const sc = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.12, 0.5), seatMat); sc.position.set(0, 0.52, 0);
  const sb = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.75, 0.1), seatMat); sb.position.set(0, 0.95, 0.27); sb.rotation.x = 0.12;
  const sp = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.1, 0.46, 10), metal); sp.position.set(0, 0.23, 0);
  seat.add(sc, sb, sp);
  seat.position.set(DX, fl + 0.18, zf + 1.65);
  g.add(seat);
  const platform = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.18, 1.4), plastic);
  platform.position.set(DX, fl + 0.09, zf + 1.4);
  g.add(platform);

  // ------------------------------------------------------------ buttons
  const buttons = [];
  const button = (label, color, action, x, y, z, size = 0.045) => {
    const mat = new THREE.MeshStandardMaterial({ map: btnTexture(label, color), emissive: new THREE.Color(color), emissiveIntensity: 0.05, roughness: 0.4 });
    const m = new THREE.Mesh(new THREE.BoxGeometry(size, size, 0.015), mat);
    m.position.set(x, y, z);
    m.lookAt(eye);
    m.userData.action = action;
    m.userData.label = label;
    g.add(m);
    buttons.push(m);
    return m;
  };
  // door buttons on the right wing (one row), kneel, hazard
  const doorBtns = spec.doors.map((d, i) => button(String(i + 1), '#1f7a3a', `door${i}`, -0.18 + i * 0.065, fl + 1.0, zf + 0.62));
  button('ALL', '#1f5a7a', 'doorsAll', -0.18 + spec.doors.length * 0.065, fl + 1.0, zf + 0.62);
  const kneelBtn = button('K', '#7a6a1f', 'kneel', -0.18, fl + 0.94, zf + 0.66);
  const hazardBtn = button('▲', '#8a1f1f', 'hazard', -0.115, fl + 0.94, zf + 0.66);
  const lightBtn = button('D', '#1f3f8a', 'lights', -0.05, fl + 0.94, zf + 0.66);
  // gear selector push-buttons on the left panel
  const gearBtns = { D: button('D', '#2b6d3a', 'gearD', -1.02, fl + 1.0, zf + 1.05, 0.05), N: button('N', '#6d6a2b', 'gearN', -1.02, fl + 1.0, zf + 1.12, 0.05), R: button('R', '#6d2b2b', 'gearR', -1.02, fl + 1.0, zf + 1.19, 0.05) };
  // parking brake lever
  const lever = new THREE.Group();
  const lh = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.12, 0.03), metal); lh.position.y = 0.06;
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.025, 10, 8), new THREE.MeshStandardMaterial({ color: 0xc81e1e, roughness: 0.4 })); knob.position.y = 0.13;
  lever.add(lh, knob);
  lever.position.set(-0.98, fl + 0.98, zf + 1.32);
  knob.userData.action = 'parkingBrake'; lh.userData.action = 'parkingBrake';
  buttons.push(knob, lh);
  g.add(lever);

  // ------------------------------------------------------------ mirrors (render targets)
  const mirrors = [];
  for (const mh of model.mirrorHeads) {
    const rt = new THREE.WebGLRenderTarget(220, 380, { samples: 0 });
    rt.texture.colorSpace = THREE.SRGBColorSpace;
    rt.texture.wrapS = THREE.RepeatWrapping;
    rt.texture.repeat.x = -1; // mirror image
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(0.22, 0.4), new THREE.MeshBasicMaterial({ map: rt.texture, toneMapped: false }));
    glass.position.z = 0.052;
    mh.head.add(glass);
    const cam = new THREE.PerspectiveCamera(34, 220 / 380, 0.3, 350);
    mirrors.push({ side: mh.side, head: mh.head, rt, cam, glass });
  }

  model.body.add(g);

  const _v = new THREE.Vector3(), _t = new THREE.Vector3();
  let mirrorFrame = 0;
  function renderMirrors(renderer, scene, hide) {
    mirrorFrame++;
    const m = mirrors[mirrorFrame % 2];
    m.head.getWorldPosition(_v);
    m.cam.position.copy(_v);
    // look back along the side of the bus
    _t.set(m.side * 0.9, -0.55, 25).applyMatrix4(model.root.matrixWorld);
    const base = new THREE.Vector3(0, 0, 0).applyMatrix4(model.root.matrixWorld);
    _t.sub(base).add(_v);
    m.cam.lookAt(_t);
    m.glass.visible = false;
    if (hide) hide(true);
    renderer.setRenderTarget(m.rt);
    renderer.render(scene, m.cam);
    renderer.setRenderTarget(null);
    if (hide) hide(false);
    m.glass.visible = true;
  }

  let instT = 0;
  function update(dt, phys, controls, info) {
    wheel.rotation.z = -phys.steer / spec.maxSteer * Math.PI * 3.5; // 3.5 turns lock to lock
    gasPedal.rotation.x = -0.6 + (controls.throttle || 0) * 0.35;
    brakePedal.rotation.x = -0.6 + (controls.brake || 0) * 0.35;
    lever.rotation.x = controls.parkingBrake ? -0.5 : 0.4;
    for (const [k, m] of Object.entries(gearBtns)) m.material.emissiveIntensity = controls.selector === k ? 1.6 : 0.05;
    doorBtns.forEach((m, i) => { m.material.emissiveIntensity = model.doors[i] && model.doors[i].target > 0 ? 1.6 : 0.05; });
    kneelBtn.material.emissiveIntensity = controls.kneel ? 1.6 : 0.05;
    hazardBtn.material.emissiveIntensity = model.state.hazard && info.blink ? 2 : 0.05;
    lightBtn.material.emissiveIntensity = model.state.headlights ? 1.4 : 0.05;
    instT += dt;
    if (instT > 1 / 15) {
      instT = 0;
      inst.drawCluster(info.cluster);
      inst.drawIbis(info.ibis);
    }
  }

  return { group: g, eye, buttons, update, renderMirrors, mirrors, instruments: inst, wheel };
}
