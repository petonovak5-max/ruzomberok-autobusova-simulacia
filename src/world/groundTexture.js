// Paints the land-use / land-cover / water map of the whole area into one large
// canvas used as the terrain colour map (≈2.5 m per pixel).
import * as THREE from 'three';
import { mulberry32 } from '../core/geo.js';

const LC_COLORS = {
  forest: '#2e4622', shrub: '#566b33', farm: '#8b9a55', urban: '#8a877c', rock: '#8a8376',
};
const LU_COLORS = {
  grass: '#6f9443', park: '#5c8d3a', pitch: '#4d8a3a', farm: '#94a159', industrial: '#7c7a74',
  residential: '#7d8763', cemetery: '#5a7848', civic: '#878478', quarry: '#a09888', paved: '#75736e',
  forest: '#2e4622',
};

export function paintGround(data, geo, size = 4096) {
  const { x0, z0, x1, z1 } = geo.bounds;
  const W = x1 - x0, H = z1 - z0;
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const g = c.getContext('2d', { willReadFrequently: true });
  const sx = size / W, sz = size / H;
  const X = (x) => (x - x0) * sx, Z = (z) => (z - z0) * sz;
  const rnd = mulberry32(5);

  // Base: meadow with variation
  g.fillStyle = '#6a8a3e';
  g.fillRect(0, 0, size, size);
  for (let i = 0; i < 9000; i++) {
    const v = rnd();
    g.fillStyle = v < 0.5 ? 'rgba(90,120,50,0.25)' : 'rgba(130,140,70,0.2)';
    const r = 6 + rnd() * 40;
    g.beginPath(); g.arc(rnd() * size, rnd() * size, r, 0, Math.PI * 2); g.fill();
  }

  // Forest on steep / high terrain (land cover data is coarse): use elevation + slope.
  const { w, h, cell, H: HH } = geo.grid;
  const tmp = document.createElement('canvas');
  tmp.width = w; tmp.height = h;
  const tg = tmp.getContext('2d');
  const img = tg.createImageData(w, h);
  for (let j = 1; j < h - 1; j++) {
    for (let i = 1; i < w - 1; i++) {
      const k = j * w + i;
      const sl = Math.hypot(HH[k + 1] - HH[k - 1], HH[k + w] - HH[k - w]) / (2 * cell);
      const el = HH[k];
      const forest = sl > 0.16 || el > 160 ? 1 : sl > 0.11 ? 0.5 : 0;
      img.data[k * 4] = 46; img.data[k * 4 + 1] = 70; img.data[k * 4 + 2] = 34;
      img.data[k * 4 + 3] = Math.round(forest * 235);
    }
  }
  tg.putImageData(img, 0, 0);
  g.imageSmoothingEnabled = true;
  g.drawImage(tmp, X(geo.grid.x0), Z(geo.grid.z0), (w - 1) * cell * sx, (h - 1) * cell * sz);

  const poly = (p, color) => {
    g.fillStyle = color;
    g.beginPath();
    for (let i = 0; i < p.length; i += 2) {
      const px = X(p[i] / 10), pz = Z(p[i + 1] / 10);
      if (i === 0) g.moveTo(px, pz); else g.lineTo(px, pz);
    }
    g.closePath();
    g.fill();
  };

  for (const a of data.areas) if (a.lc) poly(a.p, LC_COLORS[a.c] || '#777');
  for (const a of data.areas) if (!a.lc) poly(a.p, LU_COLORS[a.c] || '#777');

  // Building surroundings: yards / pavements around buildings in town
  g.fillStyle = 'rgba(128,124,112,0.55)';
  for (const b of data.buildings) {
    if (b.h < 9) continue;
    const p = b.p;
    let cx = 0, cz = 0;
    for (let i = 0; i < p.length; i += 2) { cx += p[i]; cz += p[i + 1]; }
    cx /= p.length / 2 * 10; cz /= p.length / 2 * 10;
    g.beginPath(); g.arc(X(cx), Z(cz), 22 * sx, 0, Math.PI * 2); g.fill();
  }

  // Building footprints (no grass under houses; also used as a mask for tree placement)
  for (const b of data.buildings) poly(b.p, '#6e6b65');

  // Roads: shoulders (helps the transition from asphalt ribbon to terrain)
  g.lineCap = 'round'; g.lineJoin = 'round';
  for (const e of data.edges) {
    g.strokeStyle = e.c === 'track' ? '#8a7a5e' : '#76736b';
    g.lineWidth = Math.max(2, ((e.w || 6) + 3) * sx);
    g.beginPath();
    const p = e.p;
    for (let i = 0; i < p.length; i += 2) {
      if (i === 0) g.moveTo(X(p[i] / 10), Z(p[i + 1] / 10)); else g.lineTo(X(p[i] / 10), Z(p[i + 1] / 10));
    }
    g.stroke();
  }
  for (const r of data.rails) {
    g.strokeStyle = '#6e665a'; g.lineWidth = 6 * sx;
    g.beginPath();
    const p = r.p;
    for (let i = 0; i < p.length; i += 2) {
      if (i === 0) g.moveTo(X(p[i] / 10), Z(p[i + 1] / 10)); else g.lineTo(X(p[i] / 10), Z(p[i + 1] / 10));
    }
    g.stroke();
  }

  // Water
  const WATER = '#3b5f68';
  for (const p of data.water.polys) poly(p.p, WATER);
  for (const l of data.water.lines) {
    const width = l.c === 'river' ? 22 : l.c === 'stream' ? 3 : 2;
    g.strokeStyle = WATER; g.lineWidth = Math.max(1, width * sx);
    g.beginPath();
    const p = l.p;
    for (let i = 0; i < p.length; i += 2) {
      if (i === 0) g.moveTo(X(p[i] / 10), Z(p[i + 1] / 10)); else g.lineTo(X(p[i] / 10), Z(p[i + 1] / 10));
    }
    g.stroke();
  }

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return { texture: t, canvas: c, toUV: (x, z) => [(x - x0) / W, 1 - (z - z0) / H] };
}
