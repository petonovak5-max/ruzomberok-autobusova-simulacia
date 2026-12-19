// Geo utilities: local metric frame (x = east, z = south, metres) and terrain sampling.

function decodeBase64(b64) {
  if (typeof atob === 'function') {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

export function createGeo(data) {
  const { lat0, lon0, mLat, mLon } = data.meta;
  const T = data.terrain;
  const bytes = decodeBase64(T.data);
  const raw = new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2);
  // Heights are stored relative to T.base in decimetres. Convert once to metres (Float32).
  const H = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i++) H[i] = raw[i] / 10;
  const { w, h, x0, z0, cell } = T;
  const x1 = x0 + (w - 1) * cell;
  const z1 = z0 + (h - 1) * cell;

  // Optional flattening overrides (road corridors) – filled by the world builder.
  const overrides = [];

  function rawHeight(x, z) {
    let fx = (x - x0) / cell;
    let fz = (z - z0) / cell;
    if (fx < 0) fx = 0; else if (fx > w - 1.0001) fx = w - 1.0001;
    if (fz < 0) fz = 0; else if (fz > h - 1.0001) fz = h - 1.0001;
    const ix = fx | 0, iz = fz | 0;
    const tx = fx - ix, tz = fz - iz;
    const i = iz * w + ix;
    const a = H[i], b = H[i + 1], c = H[i + w], d = H[i + w + 1];
    // Triangulated like the terrain mesh (diagonal from (0,0) to (1,1)) so that
    // objects placed with heightAt sit exactly on the rendered surface.
    if (tx >= tz) return a + (b - a) * tx + (d - b) * tz;
    return a + (d - c) * tx + (c - a) * tz;
  }

  function heightAt(x, z) {
    return rawHeight(x, z);
  }

  function slopeAt(x, z, d = 2) {
    const hx = rawHeight(x + d, z) - rawHeight(x - d, z);
    const hz = rawHeight(x, z + d) - rawHeight(x, z - d);
    return { dx: hx / (2 * d), dz: hz / (2 * d) };
  }

  function toLocal(lat, lon) {
    return { x: (lon - lon0) * mLon, z: -(lat - lat0) * mLat };
  }

  function toLatLon(x, z) {
    return { lat: lat0 - z / mLat, lon: lon0 + x / mLon };
  }

  function clampToBounds(x, z, margin = 0) {
    return {
      x: Math.min(x1 - margin, Math.max(x0 + margin, x)),
      z: Math.min(z1 - margin, Math.max(z0 + margin, z)),
    };
  }

  return {
    heightAt, rawHeight, slopeAt, toLocal, toLatLon, clampToBounds, overrides,
    base: T.base,
    grid: { w, h, x0, z0, cell, H },
    bounds: { x0, z0, x1, z1 },
  };
}

// Decode a flat integer decimetre array [x0,z0,x1,z1,...] into [{x,z}].
export function decodePts(arr) {
  const out = new Array(arr.length / 2);
  for (let i = 0, j = 0; i < arr.length; i += 2, j++) out[j] = { x: arr[i] / 10, z: arr[i + 1] / 10 };
  return out;
}

export function polylineLength(pts) {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
  return L;
}

// Point at distance s along polyline, with tangent direction.
export function pointAlong(pts, s, cum) {
  const c = cum || cumulative(pts);
  const L = c[c.length - 1];
  if (s <= 0) {
    const dx = pts[1].x - pts[0].x, dz = pts[1].z - pts[0].z, l = Math.hypot(dx, dz) || 1;
    return { x: pts[0].x, z: pts[0].z, dx: dx / l, dz: dz / l, i: 0 };
  }
  if (s >= L) {
    const n = pts.length - 1;
    const dx = pts[n].x - pts[n - 1].x, dz = pts[n].z - pts[n - 1].z, l = Math.hypot(dx, dz) || 1;
    return { x: pts[n].x, z: pts[n].z, dx: dx / l, dz: dz / l, i: n - 1 };
  }
  let lo = 0, hi = c.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (c[m] <= s) lo = m; else hi = m;
  }
  const seg = c[hi] - c[lo] || 1;
  const t = (s - c[lo]) / seg;
  const a = pts[lo], b = pts[hi];
  const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1;
  return { x: a.x + dx * t, z: a.z + dz * t, dx: dx / l, dz: dz / l, i: lo };
}

export function cumulative(pts) {
  const c = new Float64Array(pts.length);
  for (let i = 1; i < pts.length; i++) c[i] = c[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
  return c;
}

// Offset a polyline to the right (positive) relative to its travel direction.
// In our frame (x east, z south) the right-hand normal of direction (dx,dz) is (-dz, dx).
export function offsetPolyline(pts, off) {
  const n = pts.length;
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    let nx = 0, nz = 0;
    if (i > 0) {
      const dx = p.x - pts[i - 1].x, dz = p.z - pts[i - 1].z, l = Math.hypot(dx, dz) || 1;
      nx += -dz / l; nz += dx / l;
    }
    if (i < n - 1) {
      const dx = pts[i + 1].x - p.x, dz = pts[i + 1].z - p.z, l = Math.hypot(dx, dz) || 1;
      nx += -dz / l; nz += dx / l;
    }
    const nl = Math.hypot(nx, nz) || 1;
    nx /= nl; nz /= nl;
    // miter correction, limited
    let k = 1;
    if (i > 0 && i < n - 1) {
      const dx = pts[i + 1].x - p.x, dz = pts[i + 1].z - p.z, l = Math.hypot(dx, dz) || 1;
      const dot = (-dz / l) * nx + (dx / l) * nz;
      k = Math.min(2.5, 1 / Math.max(0.4, dot));
    }
    out[i] = { x: p.x + nx * off * k, z: p.z + nz * off * k };
  }
  return out;
}

export function distToSegment(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const L2 = dx * dx + dz * dz;
  let t = L2 > 0 ? ((px - ax) * dx + (pz - az) * dz) / L2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const x = ax + dx * t, z = az + dz * t;
  return { d: Math.hypot(px - x, pz - z), t, x, z };
}

export function pointInPolygon(x, z, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a.z > z) !== (b.z > z) && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}

export function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
