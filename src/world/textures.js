// Procedural canvas textures (no image files needed – works from file://).
import * as THREE from 'three';
import { mulberry32 } from '../core/geo.js';

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

function tex(c, { repeat = true, srgb = true, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

function noise(ctx, w, h, n, alpha, rnd, light = true) {
  for (let i = 0; i < n; i++) {
    const v = Math.floor(rnd() * 255);
    ctx.fillStyle = light ? `rgba(${v},${v},${v},${alpha})` : `rgba(0,0,0,${alpha * rnd()})`;
    const s = 1 + rnd() * 2;
    ctx.fillRect(rnd() * w, rnd() * h, s, s);
  }
}

const cache = new Map();
function cached(key, fn) {
  if (!cache.has(key)) cache.set(key, fn());
  return cache.get(key);
}

export function asphaltTexture() {
  return cached('asphalt', () => {
    const c = canvas(512, 512), x = c.getContext('2d'), r = mulberry32(7);
    x.fillStyle = '#58595b'; x.fillRect(0, 0, 512, 512);
    noise(x, 512, 512, 26000, 0.18, r);
    noise(x, 512, 512, 5000, 0.25, r, false);
    // patches / repairs
    for (let i = 0; i < 6; i++) {
      x.fillStyle = `rgba(30,30,32,${0.08 + r() * 0.1})`;
      x.fillRect(r() * 512, r() * 512, 40 + r() * 120, 30 + r() * 90);
    }
    // cracks
    x.strokeStyle = 'rgba(25,25,25,0.35)'; x.lineWidth = 1;
    for (let i = 0; i < 14; i++) {
      x.beginPath(); let px = r() * 512, py = r() * 512; x.moveTo(px, py);
      for (let k = 0; k < 8; k++) { px += (r() - 0.5) * 40; py += (r() - 0.5) * 40; x.lineTo(px, py); }
      x.stroke();
    }
    return tex(c);
  });
}

export function sidewalkTexture() {
  return cached('sidewalk', () => {
    const c = canvas(256, 256), x = c.getContext('2d'), r = mulberry32(11);
    x.fillStyle = '#9d9a94'; x.fillRect(0, 0, 256, 256);
    noise(x, 256, 256, 6000, 0.12, r);
    x.strokeStyle = 'rgba(60,58,55,0.45)'; x.lineWidth = 2;
    for (let i = 0; i <= 256; i += 64) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i, 256); x.stroke(); x.beginPath(); x.moveTo(0, i); x.lineTo(256, i); x.stroke(); }
    return tex(c);
  });
}

export function gravelTexture() {
  return cached('gravel', () => {
    const c = canvas(256, 256), x = c.getContext('2d'), r = mulberry32(13);
    x.fillStyle = '#7b746a'; x.fillRect(0, 0, 256, 256);
    noise(x, 256, 256, 9000, 0.3, r);
    // sleepers across (u = across, v = along)
    for (let i = 0; i < 256; i += 43) { x.fillStyle = '#4a3b2d'; x.fillRect(24, i, 208, 16); }
    return tex(c);
  });
}

export function grassDetailTexture() {
  return cached('grassDetail', () => {
    const c = canvas(512, 512), x = c.getContext('2d'), r = mulberry32(17);
    x.fillStyle = '#808080'; x.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 40000; i++) {
      const v = 90 + Math.floor(r() * 80);
      x.fillStyle = `rgba(${v},${v},${v},0.5)`;
      x.fillRect(r() * 512, r() * 512, 1 + r() * 2, 1 + r() * 3);
    }
    return tex(c, { srgb: false });
  });
}

/** Facade texture: one tile = one window bay (3 m) × one storey (3 m). */
export function facadeTexture(style) {
  return cached('facade_' + style, () => {
    const W = 128, H = 128;
    const c = canvas(W, H), x = c.getContext('2d'), r = mulberry32(style.length * 31);
    const rects = [];
    x.fillStyle = '#ffffff'; x.fillRect(0, 0, W, H);
    noise(x, W, H, 1500, 0.06, r, false);
    const win = (wx, wy, ww, wh, frame = '#e8e8e8') => {
      x.fillStyle = frame; x.fillRect(wx - 3, wy - 3, ww + 6, wh + 6);
      const g = x.createLinearGradient(wx, wy, wx + ww, wy + wh);
      g.addColorStop(0, '#2d3a44'); g.addColorStop(0.5, '#51626e'); g.addColorStop(1, '#25313a');
      x.fillStyle = g; x.fillRect(wx, wy, ww, wh);
      x.fillStyle = frame; x.fillRect(wx + ww / 2 - 1.5, wy, 3, wh);
      rects.push([wx, wy, ww, wh]);
    };
    if (style === 'panel') {
      // prefab panel block: horizontal panel joints, wide windows, loggia band
      x.fillStyle = 'rgba(0,0,0,0.12)'; x.fillRect(0, H - 4, W, 4); x.fillRect(W - 2, 0, 2, H);
      win(20, 34, 88, 52);
      x.fillStyle = 'rgba(255,255,255,0.4)'; x.fillRect(0, 100, W, 14);
    } else if (style === 'house') {
      win(36, 36, 56, 56, '#f4f4f0');
      x.fillStyle = 'rgba(0,0,0,0.08)'; x.fillRect(30, 94, 68, 6);
    } else if (style === 'industrial') {
      for (let i = 0; i < W; i += 8) { x.fillStyle = i % 16 ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.2)'; x.fillRect(i, 0, 4, H); }
      win(10, 18, 108, 22, '#d0d0d0');
    } else if (style === 'commercial') {
      win(6, 12, 116, 96, '#c9cdd1');
    } else if (style === 'historic') {
      // town square burgher houses: tall windows with cornice
      win(40, 22, 48, 70, '#f6f2e6');
      x.fillStyle = 'rgba(0,0,0,0.15)'; x.fillRect(0, 110, W, 6);
      x.fillStyle = 'rgba(255,255,255,0.35)'; x.fillRect(34, 14, 60, 6);
    }
    // night windows: a 4×4 atlas of wall tiles, each window lit or dark at random, so
    // neighbouring bays and storeys differ (sampled with repeat 1/4 on the same UVs)
    const N = 4;
    const e = canvas(W * N, H * N), ex = e.getContext('2d');
    ex.fillStyle = '#000'; ex.fillRect(0, 0, W * N, H * N);
    const lit = ['#ffd38a', '#ffe2b0', '#ffc46e', '#f6e6cc', '#a9c2ff'];
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      for (const [wx, wy, ww, wh] of rects) {
        if (r() > (style === 'industrial' || style === 'commercial' ? 0.3 : 0.42)) continue;
        const col = lit[Math.floor(r() * lit.length)];
        ex.globalAlpha = 0.55 + r() * 0.45;
        ex.fillStyle = col; ex.fillRect(i * W + wx, j * H + wy, ww, wh);
      }
    }
    ex.globalAlpha = 1;
    const t = tex(c);
    const te = tex(e);
    te.repeat.set(1 / N, 1 / N);
    return { map: t, emissive: te };
  });
}

export function roofTexture() {
  return cached('roof', () => {
    const c = canvas(128, 128), x = c.getContext('2d'), r = mulberry32(23);
    x.fillStyle = '#ffffff'; x.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 128; i += 8) { x.fillStyle = 'rgba(0,0,0,0.18)'; x.fillRect(0, i, 128, 2); }
    for (let i = 0; i < 128; i += 6) for (let j = 0; j < 128; j += 8) { x.fillStyle = `rgba(0,0,0,${r() * 0.08})`; x.fillRect(i + ((j / 8) % 2) * 3, j, 5, 7); }
    return tex(c);
  });
}

export function flatRoofTexture() {
  return cached('flatroof', () => {
    const c = canvas(256, 256), x = c.getContext('2d'), r = mulberry32(29);
    x.fillStyle = '#ffffff'; x.fillRect(0, 0, 256, 256);
    noise(x, 256, 256, 8000, 0.12, r, false);
    return tex(c);
  });
}

export function markingTexture() {
  return cached('marking', () => {
    const c = canvas(64, 64), x = c.getContext('2d'), r = mulberry32(31);
    x.fillStyle = '#ecebe6'; x.fillRect(0, 0, 64, 64);
    noise(x, 64, 64, 500, 0.25, r, false);
    return tex(c);
  });
}

export function busLaneTexture() {
  return cached('buslane', () => {
    const c = canvas(256, 256), x = c.getContext('2d'), r = mulberry32(37);
    x.fillStyle = '#8f2d26'; x.fillRect(0, 0, 256, 256);
    noise(x, 256, 256, 9000, 0.15, r);
    return tex(c);
  });
}

/** Text label texture (stop names, signs). */
export function labelTexture(text, { w = 512, h = 96, bg = '#ffffff', fg = '#0b2c5a', font = 'bold 52px Arial', border = null } = {}) {
  const c = canvas(w, h), x = c.getContext('2d');
  x.fillStyle = bg; x.fillRect(0, 0, w, h);
  if (border) { x.strokeStyle = border; x.lineWidth = 8; x.strokeRect(4, 4, w - 8, h - 8); }
  x.fillStyle = fg; x.font = font; x.textAlign = 'center'; x.textBaseline = 'middle';
  let size = parseInt(/(\d+)px/.exec(font)[1], 10);
  while (x.measureText(text).width > w - 24 && size > 12) { size -= 2; x.font = font.replace(/\d+px/, size + 'px'); }
  x.fillText(text, w / 2, h / 2 + 2);
  return tex(c, { repeat: false });
}

export function busStopSignTexture() {
  return cached('stopsign', () => {
    // Slovak MHD stop sign: white plate, green border, bus pictogram, "MHD".
    const c = canvas(256, 256), x = c.getContext('2d');
    x.fillStyle = '#ffffff'; x.fillRect(0, 0, 256, 256);
    x.strokeStyle = '#0a7a3b'; x.lineWidth = 20; x.strokeRect(10, 10, 236, 236);
    x.fillStyle = '#0a7a3b';
    x.beginPath(); x.roundRect(52, 52, 152, 98, 14); x.fill();
    x.fillStyle = '#ffffff'; x.fillRect(64, 64, 34, 34); x.fillRect(106, 64, 34, 34); x.fillRect(148, 64, 44, 34);
    x.fillStyle = '#0a7a3b'; x.beginPath(); x.arc(84, 158, 16, 0, Math.PI * 2); x.arc(172, 158, 16, 0, Math.PI * 2); x.fill();
    x.font = 'bold 50px Arial'; x.textAlign = 'center'; x.fillText('MHD', 128, 222);
    return tex(c, { repeat: false });
  });
}
