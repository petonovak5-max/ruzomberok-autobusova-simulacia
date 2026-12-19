// Procedural 3D models of the Mercedes-Benz Citaro C2 and Iveco Streetway 12M.
// Local frame: origin = rear axle centre on the ground, forward = -z, right = +x, up = +y.
// "u" below = distance forward from the rear axle (z = -u).
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createDestinationSign } from './destinationSign.js';

const SHARED = {};
function sharedMats() {
  if (SHARED.glass) return SHARED;
  SHARED.glass = new THREE.MeshPhysicalMaterial({ color: 0x0e1418, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.55, envMapIntensity: 1.4, side: THREE.DoubleSide, depthWrite: false });
  SHARED.windscreen = new THREE.MeshPhysicalMaterial({ color: 0x1b2328, roughness: 0.03, metalness: 0.05, transparent: true, opacity: 0.28, envMapIntensity: 1.6, side: THREE.DoubleSide, depthWrite: false });
  SHARED.black = new THREE.MeshStandardMaterial({ color: 0x141517, roughness: 0.6, metalness: 0.1 });
  SHARED.rubber = new THREE.MeshStandardMaterial({ color: 0x1b1b1c, roughness: 0.92 });
  SHARED.rim = new THREE.MeshStandardMaterial({ color: 0xc9ccd0, roughness: 0.3, metalness: 0.85 });
  SHARED.chrome = new THREE.MeshStandardMaterial({ color: 0xe8e8e8, roughness: 0.15, metalness: 1 });
  SHARED.floor = new THREE.MeshStandardMaterial({ color: 0x4b4f52, roughness: 0.95 });
  SHARED.trim = new THREE.MeshStandardMaterial({ color: 0xc9c8c3, roughness: 0.8 });
  SHARED.ceiling = new THREE.MeshStandardMaterial({ color: 0xe4e3de, roughness: 0.85 });
  SHARED.pole = new THREE.MeshStandardMaterial({ color: 0xf0b400, roughness: 0.35, metalness: 0.3 });
  SHARED.seatFrame = new THREE.MeshStandardMaterial({ color: 0x8e9196, roughness: 0.5, metalness: 0.6 });
  SHARED.archLiner = new THREE.MeshStandardMaterial({ color: 0x0b0b0b, roughness: 1, side: THREE.DoubleSide });
  SHARED.plate = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 });
  for (const m of Object.values(SHARED)) m.userData.shared = true;
  return SHARED;
}

function lampMat(color, base = 0.05) {
  return new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: base, roughness: 0.2, metalness: 0.1 });
}

function plateTexture(text) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 56;
  const x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, 256, 56);
  x.fillStyle = '#003399'; x.fillRect(0, 0, 30, 56);
  x.fillStyle = '#ffcc00'; x.font = 'bold 12px Arial'; x.textAlign = 'center'; x.fillText('SK', 15, 48);
  x.strokeStyle = '#222'; x.lineWidth = 3; x.strokeRect(1.5, 1.5, 253, 53);
  x.fillStyle = '#111'; x.font = 'bold 36px Arial'; x.fillText(text, 143, 41);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

function logoTexture(kind) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 128;
  const x = c.getContext('2d');
  x.clearRect(0, 0, 256, 128);
  if (kind === 'citaro') {
    // three-pointed star in a ring
    x.strokeStyle = '#e9e9e9'; x.lineWidth = 9; x.beginPath(); x.arc(128, 64, 52, 0, Math.PI * 2); x.stroke();
    x.fillStyle = '#e9e9e9';
    for (let k = 0; k < 3; k++) {
      const a = -Math.PI / 2 + (k * 2 * Math.PI) / 3;
      x.beginPath();
      x.moveTo(128 + Math.cos(a) * 50, 64 + Math.sin(a) * 50);
      x.lineTo(128 + Math.cos(a + 2.1) * 10, 64 + Math.sin(a + 2.1) * 10);
      x.lineTo(128 + Math.cos(a - 2.1) * 10, 64 + Math.sin(a - 2.1) * 10);
      x.fill();
    }
  } else {
    x.fillStyle = '#e8e8e8'; x.font = 'bold 64px Arial'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText('IVECO', 128, 68);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

/** Side outline piece (u from u0 to u1, v from vb to vt) with wheel-arch notches. */
function sidePieceShape(u0, u1, vb, vt, arches, R, cy) {
  const s = new THREE.Shape();
  s.moveTo(u0, vb);
  const dy = cy - vb;
  for (const c of arches) {
    if (c - R < u0 || c + R > u1) continue;
    const dx = Math.sqrt(R * R - dy * dy);
    const th = Math.atan2(dy, dx);
    s.lineTo(c - dx, vb);
    s.absarc(c, cy, R, Math.PI + th, -th, true);
  }
  s.lineTo(u1, vb);
  s.lineTo(u1, vt);
  s.lineTo(u0, vt);
  s.lineTo(u0, vb);
  return s;
}

/** Shape in the (u,v) plane → geometry with u → -z, v → y, thickness along x starting at x0. */
function extrudeSide(shape, x0, depth) {
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 14 });
  g.rotateY(Math.PI / 2); // shape x → -z, extrusion z → +x
  g.translate(x0, 0, 0);
  return g;
}

function box(w, h, d, x, y, z) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return g;
}

function cyl(rt, rb, h, seg, x, y, z, axis = 'y') {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg);
  if (axis === 'x') g.rotateZ(Math.PI / 2);
  if (axis === 'z') g.rotateX(Math.PI / 2);
  g.translate(x, y, z);
  return g;
}

function tyreGeometry(r, w) {
  const pts = [];
  const rim = r * 0.6;
  pts.push(new THREE.Vector2(rim, -w / 2));
  pts.push(new THREE.Vector2(r - 0.05, -w / 2));
  pts.push(new THREE.Vector2(r, -w / 2 + 0.05));
  pts.push(new THREE.Vector2(r, w / 2 - 0.05));
  pts.push(new THREE.Vector2(r - 0.05, w / 2));
  pts.push(new THREE.Vector2(rim, w / 2));
  const g = new THREE.LatheGeometry(pts, 28);
  g.rotateZ(Math.PI / 2); // lathe axis y → x
  return g;
}

function rimGeometry(r, w, outer) {
  const parts = [];
  const disc = cyl(r * 0.6, r * 0.6, w * 0.9, 24, 0, 0, 0, 'x');
  parts.push(disc);
  const hub = cyl(0.12, 0.16, 0.08, 16, outer * (w * 0.45 + 0.03), 0, 0, 'x');
  parts.push(hub);
  for (let k = 0; k < 10; k++) {
    const a = (k / 10) * Math.PI * 2;
    parts.push(cyl(0.018, 0.018, 0.05, 6, outer * (w * 0.45 + 0.02), Math.cos(a) * 0.2, Math.sin(a) * 0.2, 'x'));
  }
  return mergeGeometries(parts.map((g) => g.index ? g.toNonIndexed() : g));
}

export function createBusModel(spec, opts = {}) {
  const M = sharedMats();
  const L = spec.livery;
  const W = spec.width, HW = W / 2;
  const front = spec.wheelbase + spec.overhangFront; // u of the front face
  const rear = -spec.overhangRear;
  const H = spec.height;
  const isCitaro = spec.key === 'citaro';
  const winBottom = isCitaro ? 1.08 : 1.12;
  const winTop = isCitaro ? 2.68 : 2.72;
  const roofStart = winTop;
  const R = spec.tyreRadius;
  const archR = R + 0.09;

  const bodyMat = new THREE.MeshStandardMaterial({ color: L.body, roughness: 0.35, metalness: 0.25, envMapIntensity: 0.9 });
  const lowerMat = new THREE.MeshStandardMaterial({ color: L.lower, roughness: 0.35, metalness: 0.25 });
  const roofMat = new THREE.MeshStandardMaterial({ color: L.roof, roughness: 0.45, metalness: 0.15 });
  const stripeMat = new THREE.MeshStandardMaterial({ color: L.stripe, roughness: 0.4, metalness: 0.2 });
  const bumperMat = new THREE.MeshStandardMaterial({ color: L.bumper, roughness: 0.65 });
  const seatMat = new THREE.MeshStandardMaterial({ color: isCitaro ? 0xa3242a : 0x24427a, roughness: 0.9 });

  const lights = {
    head: lampMat(0xfff6e0, 0.0), drl: lampMat(0xf4f8ff, 1.2), tail: lampMat(0xff1a10, 0.05),
    brake: lampMat(0xff2010, 0.05), indL: lampMat(0xffa000, 0.02), indR: lampMat(0xffa000, 0.02),
    reverse: lampMat(0xffffff, 0.0), interior: lampMat(0xfdf8ea, 0.0), marker: lampMat(0xffa000, 0.15),
  };

  const parts = new Map();
  const add = (mat, g) => { if (!parts.has(mat)) parts.set(mat, []); parts.get(mat).push(g.index ? g.toNonIndexed() : g); };

  const doors = spec.doors.map((d) => ({ ...d, u0: front - d.center - d.width / 2, u1: front - d.center + d.width / 2 }));
  const arches = [0, spec.wheelbase];

  // ---------------------------------------------------------------- side skins
  const skinBottom = 0.3;
  for (const side of [-1, 1]) {
    // split the lower skin at the door openings (doors only on the right side)
    const cuts = side > 0 ? doors.map((d) => [d.u0, d.u1]).sort((a, b) => a[0] - b[0]) : [];
    let u = rear + 0.18;
    const pieces = [];
    for (const [a, b] of cuts) { pieces.push([u, a]); u = b; }
    pieces.push([u, front - 0.22]);
    const x0 = side > 0 ? HW - 0.045 : -HW;
    for (const [a, b] of pieces) {
      if (b - a < 0.05) continue;
      // lower skin up to the window line, with a contrast skirt (Streetway: blue lower)
      const skirtTop = 0.62;
      add(lowerMat, extrudeSide(sidePieceShape(a, b, skinBottom, skirtTop, arches, archR, R), x0, 0.045));
      const upper = new THREE.Shape();
      upper.moveTo(a, skirtTop); upper.lineTo(b, skirtTop); upper.lineTo(b, winBottom); upper.lineTo(a, winBottom); upper.lineTo(a, skirtTop);
      // arch tops that reach above the skirt line
      add(bodyMat, extrudeSide(sidePieceShape(a, b, skirtTop - 0.001, winBottom, arches.filter((c) => R + archR > skirtTop + 0.3 && c - archR >= a && c + archR <= b), archR, R), x0, 0.045));
      // window glass for this piece
      add(M.glass, box(0.02, winTop - winBottom - 0.04, b - a - 0.06, side * (HW - 0.03), (winTop + winBottom) / 2, -(a + b) / 2));
      // pillars between window panes (≈1.5 m)
      const n = Math.max(1, Math.round((b - a) / 1.5));
      for (let k = 0; k <= n; k++) {
        const pu = a + ((b - a) * k) / n;
        if (pu > front - 0.45) continue; // the A-pillar closes the front end
        add(M.black, box(0.05, winTop - winBottom, 0.09, side * (HW - 0.02), (winTop + winBottom) / 2, -pu));
      }
    }
    // stripe under the windows
    add(stripeMat, box(0.012, 0.07, front - rear - 0.5, side * (HW + 0.002), winBottom - 0.05, -(front + rear) / 2));
    // black window band above/below glass (flush glazing look)
    add(M.black, box(0.03, 0.06, front - rear - 0.4, side * (HW - 0.01), winTop + 0.02, -(front + rear) / 2));
    // wheel-arch liners
    for (const c of arches) {
      const g = new THREE.CylinderGeometry(archR, archR, 0.5, 18, 1, true, Math.PI / 2 + 0.25, Math.PI - 0.5);
      g.rotateZ(Math.PI / 2);
      g.translate(side * (HW - 0.3), R, -c);
      add(M.archLiner, g);
    }
  }
  // door frames (black surrounds) above openings
  for (const d of doors) add(M.black, box(0.04, 0.08, d.width + 0.08, HW - 0.01, 2.62, -(d.u0 + d.u1) / 2));

  // ---------------------------------------------------------------- roof (rounded cross-section)
  {
    const s = new THREE.Shape();
    const rr = 0.2;
    s.moveTo(-HW, roofStart);
    s.lineTo(-HW, H - rr - 0.05);
    s.absarc(-HW + rr, H - rr - 0.05, rr, Math.PI, Math.PI / 2, true);
    s.lineTo(HW - rr, H - 0.05);
    s.absarc(HW - rr, H - rr - 0.05, rr, Math.PI / 2, 0, true);
    s.lineTo(HW, roofStart);
    s.lineTo(-HW, roofStart);
    const g = new THREE.ExtrudeGeometry(s, { depth: front - rear - 0.25, bevelEnabled: false, curveSegments: 6 });
    g.translate(0, 0, -(front - 0.12));
    add(roofMat, g);
    // AC unit and roof boxes
    add(roofMat, box(1.75, 0.26, 2.9, 0, H + 0.08, -(spec.wheelbase * 0.55)));
    add(M.black, box(1.5, 0.02, 2.4, 0, H + 0.22, -(spec.wheelbase * 0.55)));
    if (isCitaro) add(roofMat, box(1.6, 0.22, 1.6, 0, H + 0.06, -(spec.wheelbase * 0.05))); // hybrid / heater box
    else add(roofMat, box(1.4, 0.18, 1.2, 0, H + 0.04, -(front - 2.4)));
    // roof hatches
    add(M.black, box(0.7, 0.04, 0.7, 0, H - 0.03, -(front - 3.6)));
    add(M.black, box(0.7, 0.04, 0.7, 0, H - 0.03, -(spec.wheelbase * 0.3)));
  }

  // ---------------------------------------------------------------- front
  const zf = -front;
  {
    // lower front mask with rounded corners
    const s = new THREE.Shape();
    const r = 0.18;
    s.moveTo(-HW + r, skinBottom);
    s.lineTo(HW - r, skinBottom);
    s.absarc(HW - r, skinBottom + r, r, -Math.PI / 2, 0, false);
    s.lineTo(HW, winBottom - 0.08);
    s.lineTo(-HW, winBottom - 0.08);
    s.lineTo(-HW, skinBottom + r);
    s.absarc(-HW + r, skinBottom + r, r, Math.PI, Math.PI * 1.5, false);
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.22, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.03, bevelSegments: 3 });
    g.translate(0, 0, zf);
    add(bodyMat, g);
    // corner wraps joining the front to the sides
    for (const side of [-1, 1]) add(bodyMat, box(0.05, winBottom - skinBottom - 0.08, 0.26, side * (HW - 0.02), (winBottom + skinBottom - 0.08) / 2, zf + 0.12));
    // bumper with "smile"
    const b = new THREE.Shape();
    b.moveTo(-HW + 0.05, skinBottom - 0.02);
    b.lineTo(HW - 0.05, skinBottom - 0.02);
    b.lineTo(HW - 0.02, 0.62);
    b.quadraticCurveTo(0, isCitaro ? 0.44 : 0.52, -HW + 0.02, 0.62);
    b.lineTo(-HW + 0.05, skinBottom - 0.02);
    const bg = new THREE.ExtrudeGeometry(b, { depth: 0.12, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.02, bevelSegments: 2 });
    bg.translate(0, 0, zf - 0.07);
    add(bumperMat, bg);
  }
  // windscreen: curved, slightly raked
  const wsBottom = winBottom - 0.06, wsTop = isCitaro ? 2.64 : 2.6;
  {
    const g = new THREE.PlaneGeometry(W - 0.08, wsTop - wsBottom, 16, 4);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i);
      const t = (y + (wsTop - wsBottom) / 2) / (wsTop - wsBottom);
      p.setZ(i, Math.pow(x / HW, 2) * 0.13 + t * (isCitaro ? 0.1 : 0.06));
    }
    g.computeVertexNormals();
    g.rotateY(Math.PI); // face forward (-z)
    g.translate(0, (wsTop + wsBottom) / 2, zf + 0.06);
    add(M.windscreen, g);
    // A-pillars and the black frame
    for (const side of [-1, 1]) add(M.black, box(0.07, wsTop - wsBottom + 0.08, 0.1, side * (HW - 0.035), (wsTop + wsBottom) / 2, zf + 0.12));
    add(M.black, box(W - 0.06, 0.06, 0.12, 0, wsBottom - 0.01, zf + 0.06));
    // wipers
    for (const x of [-0.55, 0.45]) {
      const wg = box(0.03, 0.95, 0.02, 0, 0.47, 0);
      wg.rotateZ(x < 0 ? -1.25 : -1.3);
      wg.translate(x, wsBottom + 0.07, zf + 0.02);
      add(M.black, wg);
    }
  }
  // destination display box (front) above windscreen
  add(M.black, box(W - 0.12, H - 0.12 - wsTop, 0.14, 0, (H - 0.12 + wsTop) / 2, zf + 0.1));
  // headlights
  if (isCitaro) {
    // angular clusters in the lower corners sweeping upward (C2 design)
    for (const side of [-1, 1]) {
      // outline in the plane of the front face; x measured from the bus corner inwards
      const pts = [[0, 0], [0.52, 0], [0.62, 0.2], [0.62, 0.34], [0.12, 0.2], [0, 0.12]];
      const s = new THREE.Shape();
      const X = (px) => side * (HW - 0.06 - px);
      const ordered = side > 0 ? pts : pts.slice().reverse();
      ordered.forEach(([px, py], i) => (i === 0 ? s.moveTo(X(px), py) : s.lineTo(X(px), py)));
      const g = new THREE.ExtrudeGeometry(s, { depth: 0.03, bevelEnabled: false });
      g.translate(0, 0.62, zf - 0.05);
      add(lights.head, g);
      add(side < 0 ? lights.indL : lights.indR, box(0.2, 0.06, 0.03, side * (HW - 0.2), 0.58, zf - 0.04));
      add(lights.drl, box(0.42, 0.025, 0.03, side * (HW - 0.4), 0.88, zf - 0.035));
    }
  } else {
    // Streetway: horizontal black band with slim LED headlights
    add(M.black, box(W - 0.16, 0.24, 0.04, 0, 0.78, zf - 0.04));
    for (const side of [-1, 1]) {
      add(lights.head, box(0.48, 0.12, 0.03, side * (HW - 0.38), 0.79, zf - 0.065));
      add(lights.drl, box(0.5, 0.03, 0.03, side * (HW - 0.38), 0.87, zf - 0.065));
      add(side < 0 ? lights.indL : lights.indR, box(0.16, 0.1, 0.03, side * (HW - 0.12), 0.79, zf - 0.066));
    }
  }
  // logo + licence plate
  const logo = new THREE.Mesh(new THREE.PlaneGeometry(isCitaro ? 0.34 : 0.5, isCitaro ? 0.17 : 0.25), new THREE.MeshStandardMaterial({ map: logoTexture(spec.key), transparent: true, metalness: 0.8, roughness: 0.2 }));
  logo.rotation.y = Math.PI; logo.position.set(0, isCitaro ? 0.98 : 0.95, zf - 0.07);
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.52, 0.11), new THREE.MeshStandardMaterial({ map: plateTexture(opts.plate || 'RK-000AA') }));
  plate.rotation.y = Math.PI; plate.position.set(0, 0.42, zf - 0.11);
  // front side marker lights
  for (const side of [-1, 1]) add(lights.marker, box(0.03, 0.05, 0.1, side * (HW + 0.005), 0.5, zf + 0.6));

  // ---------------------------------------------------------------- rear
  const zr = -rear;
  {
    add(bodyMat, box(W, 1.15, 0.1, 0, skinBottom + 0.575, zr - 0.05));
    // engine hatch grille
    for (let k = 0; k < 6; k++) add(M.black, box(W - 0.9, 0.035, 0.02, 0, 0.55 + k * 0.1, zr + 0.005));
    add(M.glass, box(W - 0.2, winTop - 1.5, 0.03, 0, (winTop + 1.5) / 2, zr - 0.06));
    add(M.black, box(W, winTop - 1.45, 0.06, 0, (winTop + 1.45) / 2, zr - 0.1));
    add(bodyMat, box(W, H - 0.08 - winTop, 0.1, 0, (H - 0.08 + winTop) / 2, zr - 0.05));
    add(bumperMat, box(W - 0.06, 0.28, 0.14, 0, skinBottom + 0.1, zr));
    for (const side of [-1, 1]) {
      add(lights.tail, box(0.16, 0.5, 0.03, side * (HW - 0.12), 1.15, zr + 0.005));
      add(lights.brake, box(0.16, 0.18, 0.03, side * (HW - 0.12), 0.8, zr + 0.005));
      add(side < 0 ? lights.indL : lights.indR, box(0.16, 0.14, 0.03, side * (HW - 0.12), 1.48, zr + 0.005));
      add(lights.reverse, box(0.16, 0.1, 0.03, side * (HW - 0.12), 0.62, zr + 0.005));
    }
    add(lights.brake, box(0.5, 0.05, 0.03, 0, H - 0.2, zr + 0.005)); // third brake light
  }
  const rplate = plate.clone(); rplate.rotation.y = 0; rplate.position.set(0, 0.52, zr + 0.02);

  // ---------------------------------------------------------------- interior
  const fl = spec.floorHeight;
  add(M.floor, box(W - 0.12, 0.04, front - rear - 0.4, 0, fl, -(front + rear) / 2));
  add(M.floor, box(W - 0.12, 0.3, 2.9, 0, fl + 0.32, -(rear + 1.6))); // rear podest over the engine
  add(M.ceiling, box(W - 0.12, 0.03, front - rear - 0.4, 0, 2.42, -(front + rear) / 2));
  add(lights.interior, box(0.12, 0.02, front - rear - 1.4, -0.75, 2.4, -(front + rear) / 2));
  add(lights.interior, box(0.12, 0.02, front - rear - 1.4, 0.75, 2.4, -(front + rear) / 2));
  for (const side of [-1, 1]) {
    add(M.trim, box(0.03, winBottom - fl, front - rear - 0.6, side * (HW - 0.08), (winBottom + fl) / 2, -(front + rear) / 2));
    for (const c of arches) add(M.trim, box(0.5, 0.42, 1.3, side * (HW - 0.32), fl + 0.21, -c));
  }
  // seats: list of [u, side, facing] – forward facing (-1) or backward (+1)
  const seatGeoParts = [];
  const frameParts = [];
  const seatAt = (u, x, facing) => {
    seatGeoParts.push(box(0.44, 0.1, 0.44, x, fl + 0.46, -u));
    const back = box(0.44, 0.52, 0.08, x, fl + 0.78, -u + facing * -0.22);
    seatGeoParts.push(back);
    frameParts.push(box(0.04, 0.4, 0.04, x, fl + 0.22, -u));
  };
  const seatRows = isCitaro
    ? [[6.9, -1], [6.1, -1], [3.6, -1], [2.8, -1], [1.0, 1], [-0.4, -1], [-1.2, -1], [-2.0, -1], [-2.8, -1]]
    : [[6.9, -1], [6.1, -1], [2.6, -1], [1.8, -1], [-0.2, -1], [-1.0, -1], [-1.8, -1], [-2.6, -1]];
  for (const [u, f] of seatRows) {
    const podest = u < -0.1 ? 0.3 : 0;
    for (const x of [-0.95, -0.5]) { seatAt(u, x, f); if (podest) seatGeoParts[seatGeoParts.length - 1].translate(0, podest, 0), seatGeoParts[seatGeoParts.length - 2].translate(0, podest, 0); }
    if (!doors.some((d) => u >= d.u0 - 0.4 && u <= d.u1 + 0.4)) for (const x of [0.5, 0.95]) { seatAt(u, x, f); if (podest) seatGeoParts[seatGeoParts.length - 1].translate(0, podest, 0), seatGeoParts[seatGeoParts.length - 2].translate(0, podest, 0); }
  }
  for (const g of seatGeoParts) add(seatMat, g);
  for (const g of frameParts) add(M.seatFrame, g);
  // stanchions and ceiling rails
  for (let u = rear + 0.8; u < front - 2.2; u += 1.35) {
    add(M.pole, cyl(0.018, 0.018, 2.42 - fl, 8, -0.28, (2.42 + fl) / 2, -u));
    add(M.pole, cyl(0.018, 0.018, 2.42 - fl, 8, 0.28, (2.42 + fl) / 2, -u));
  }
  for (const x of [-0.55, 0.55]) add(M.pole, cyl(0.016, 0.016, front - rear - 2.6, 8, x, 2.2, -(front + rear - 2.2) / 2, 'z'));
  // driver partition
  add(M.trim, box(0.05, 1.2, 0.9, -0.38, fl + 0.85, -(front - 1.95)));
  add(M.glass, box(0.02, 0.7, 0.9, -0.38, fl + 1.8, -(front - 1.95)));

  // ---------------------------------------------------------------- merge static parts
  const root = new THREE.Group();
  root.name = spec.key;
  const body = new THREE.Group();
  root.add(body);
  for (const [mat, list] of parts) {
    const mesh = new THREE.Mesh(mergeGeometries(list), mat);
    mesh.castShadow = mat !== M.glass && mat !== M.windscreen;
    mesh.receiveShadow = true;
    if (mat === M.glass || mat === M.windscreen) mesh.renderOrder = 5;
    body.add(mesh);
  }
  body.add(logo, plate, rplate);

  // ---------------------------------------------------------------- doors (animated leaves)
  const leafMatFrame = M.black;
  const doorObjs = [];
  for (const d of doors) {
    const leaves = [];
    const n = d.leaves;
    const lw = d.width / n;
    for (let k = 0; k < n; k++) {
      const leaf = new THREE.Group();
      const parts2 = [
        box(0.04, 2.25, lw - 0.02, 0, 0, 0),
      ];
      const frameM = new THREE.Mesh(mergeGeometries([
        box(0.045, 0.08, lw - 0.02, 0, 1.1, 0), box(0.045, 0.08, lw - 0.02, 0, -1.1, 0),
        box(0.045, 2.25, 0.05, 0, 0, (lw - 0.02) / 2), box(0.045, 2.25, 0.05, 0, 0, -(lw - 0.02) / 2),
        box(0.045, 0.06, lw - 0.02, 0, -0.1, 0),
      ].map((g) => g.toNonIndexed())), leafMatFrame);
      const glassM = new THREE.Mesh(parts2[0], M.glass);
      glassM.renderOrder = 5;
      frameM.castShadow = true;
      leaf.add(frameM, glassM);
      const uc = d.u0 + lw * (k + 0.5);
      leaf.userData.closed = new THREE.Vector3(HW - 0.02, 0.36 + 1.125, -uc);
      leaf.userData.dir = k === 0 ? 1 : -1; // slide direction along u
      leaf.userData.lw = lw;
      leaf.position.copy(leaf.userData.closed);
      root.add(leaf);
      leaves.push(leaf);
    }
    doorObjs.push({ ...d, leaves, open: 0, target: 0 });
  }

  // ---------------------------------------------------------------- wheels
  const tyreG = tyreGeometry(R, spec.tyreWidth);
  const rimOuter = rimGeometry(R, spec.tyreWidth, 1);
  const rimInner = rimGeometry(R, spec.tyreWidth, -1);
  const wheels = [];
  const mkWheel = (x, u, outer, steer) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, R, -u);
    const spin = new THREE.Group();
    const t = new THREE.Mesh(tyreG, M.rubber);
    const r = new THREE.Mesh(outer > 0 ? rimOuter : rimInner, M.rim);
    t.castShadow = true;
    spin.add(t, r);
    pivot.add(spin);
    root.add(pivot);
    wheels.push({ pivot, spin, steer });
  };
  mkWheel(spec.trackFront / 2, spec.wheelbase, 1, true);
  mkWheel(-spec.trackFront / 2, spec.wheelbase, -1, true);
  for (const s of [-1, 1]) {
    mkWheel(s * (spec.trackRear / 2 + 0.15), 0, s, false);
    mkWheel(s * (spec.trackRear / 2 - 0.15), 0, s, false);
  }

  // ---------------------------------------------------------------- mirrors (rabbit-ear arms)
  const mirrorHeads = [];
  for (const side of [-1, 1]) {
    const start = new THREE.Vector3(side * (HW - 0.1), H - 0.25, zf + 0.25);
    const curve = new THREE.CatmullRomCurve3([
      start,
      new THREE.Vector3(side * (HW + 0.08), H - 0.2, zf - 0.15),
      new THREE.Vector3(side * (HW + 0.22), H - 0.55, zf - 0.32),
      new THREE.Vector3(side * (HW + 0.25), 2.25, zf - 0.32),
    ]);
    const arm = new THREE.Mesh(new THREE.TubeGeometry(curve, 16, 0.025, 6), M.black);
    arm.castShadow = true;
    root.add(arm);
    const head = new THREE.Group();
    head.position.set(side * (HW + 0.25), 2.02, zf - 0.32);
    const housing = new THREE.Mesh(box(0.26, 0.44, 0.1, 0, 0, 0), M.black);
    housing.castShadow = true;
    head.add(housing);
    // angle the mirror so the driver sees down the side of the bus
    head.rotation.y = side * 0.18;
    root.add(head);
    mirrorHeads.push({ side, head });
  }

  // ---------------------------------------------------------------- destination signs
  const sign = createDestinationSign(spec);
  const fs = sign.mesh('front'); fs.position.set(0, (H - 0.12 + wsTop) / 2, zf + 0.025); fs.rotation.y = Math.PI; root.add(fs);
  const ss = sign.mesh('side'); ss.position.set(HW + 0.004, 2.25, -(front - 2.6)); ss.rotation.y = Math.PI / 2; root.add(ss);
  const rs = sign.mesh('rear'); rs.position.set(0, winTop - 0.25, zr - 0.135); root.add(rs);

  // ---------------------------------------------------------------- state & animation
  const state = { indicator: 0, hazard: false, headlights: false, brake: false, reverse: false, interior: false, blinkT: 0 };
  function update(dt, phys, controls = {}) {
    // wheels
    for (const w of wheels) {
      w.spin.rotation.x = -phys.wheelRot;
      if (w.steer) w.pivot.rotation.y = -phys.steer;
    }
    // body motion (applied to the body group and door leaves)
    body.rotation.set(phys.pitch, 0, -phys.roll);
    body.position.y = phys.heave;
    // doors: plug-sliding leaves (move out, then slide along the body)
    for (const d of doorObjs) {
      d.open += Math.sign(d.target - d.open) * Math.min(Math.abs(d.target - d.open), dt / 2.2);
      const o = d.open;
      const out = Math.min(1, o * 3) * 0.12;
      const slide = Math.max(0, (o - 0.2) / 0.8);
      for (const leaf of d.leaves) {
        const c = leaf.userData.closed;
        leaf.position.set(c.x + out, c.y + phys.heave, c.z + leaf.userData.dir * slide * leaf.userData.lw * 0.92);
      }
    }
    // lights
    state.blinkT += dt;
    const blinkOn = (state.blinkT % 0.75) < 0.4;
    const L2 = state.hazard ? 3 : state.indicator;
    lights.indL.emissiveIntensity = (L2 === -1 || L2 === 3) && blinkOn ? 3.5 : 0.02;
    lights.indR.emissiveIntensity = (L2 === 1 || L2 === 3) && blinkOn ? 3.5 : 0.02;
    lights.head.emissiveIntensity = state.headlights ? 3 : 0.0;
    lights.tail.emissiveIntensity = state.headlights ? 1.4 : 0.05;
    lights.brake.emissiveIntensity = state.brake ? 4 : 0.05;
    lights.reverse.emissiveIntensity = state.reverse ? 2.5 : 0;
    lights.interior.emissiveIntensity = state.interior ? 1.6 : 0.15;
    return blinkOn;
  }

  function setDoor(i, open) { if (doorObjs[i]) doorObjs[i].target = open ? 1 : 0; }
  function setAllDoors(open) { doorObjs.forEach((d) => { d.target = open ? 1 : 0; }); }
  const doorsOpen = () => doorObjs.some((d) => d.open > 0.02);
  const doorsFullyOpen = () => doorObjs.every((d) => d.open > 0.98);

  return {
    root, body, wheels, doors: doorObjs, lights, state, sign, mirrorHeads, update, setDoor, setAllDoors, doorsOpen, doorsFullyOpen,
    dims: { front, rear, HW, H, winBottom, winTop, wsTop },
  };
}
