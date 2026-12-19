// LED destination displays (front 160×19, side 112×19, rear 32×19 dots) rendered to canvases.
import * as THREE from 'three';

const LED = '#ffb21a';
const DOTS = { front: [160, 19], side: [112, 19], rear: [32, 19] };

function renderMatrix(ctx, W, H, draw) {
  // draw text into a low-res buffer, then expand each pixel into a round LED dot
  const lo = document.createElement('canvas');
  lo.width = W; lo.height = H;
  const l = lo.getContext('2d');
  l.fillStyle = '#000'; l.fillRect(0, 0, W, H);
  l.fillStyle = '#fff';
  l.textBaseline = 'middle';
  draw(l, W, H);
  const px = l.getImageData(0, 0, W, H).data;
  const cw = ctx.canvas.width / W, ch = ctx.canvas.height / H;
  ctx.fillStyle = '#050505';
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const on = px[(y * W + x) * 4] > 110;
      ctx.fillStyle = on ? LED : '#1a1306';
      ctx.beginPath();
      ctx.arc((x + 0.5) * cw, (y + 0.5) * ch, Math.min(cw, ch) * (on ? 0.42 : 0.3), 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function fitText(l, text, maxW, size, weight = 'bold') {
  let s = size;
  l.font = `${weight} ${s}px Arial`;
  while (l.measureText(text).width > maxW && s > 7) { s -= 1; l.font = `${weight} ${s}px Arial`; }
  return s;
}

export function createDestinationSign(spec) {
  const canv = {};
  const tex = {};
  for (const k of Object.keys(DOTS)) {
    const [w, h] = DOTS[k];
    const c = document.createElement('canvas');
    c.width = w * 6; c.height = h * 6;
    canv[k] = c;
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    tex[k] = t;
  }
  let current = { line: '', dest: '', via: '' };

  function set(line, dest, via = '') {
    if (current.line === line && current.dest === dest && current.via === via) return;
    current = { line, dest, via };
    for (const k of Object.keys(DOTS)) {
      const [W, H] = DOTS[k];
      renderMatrix(canv[k].getContext('2d'), W, H, (l) => {
        if (k === 'rear') {
          fitText(l, line, W - 2, 18);
          l.textAlign = 'center';
          l.fillText(line, W / 2, H / 2 + 1);
          return;
        }
        const numW = line ? 26 : 0;
        if (line) {
          fitText(l, line, numW - 2, 18);
          l.textAlign = 'center';
          l.fillText(line, numW / 2, H / 2 + 1);
        }
        l.textAlign = 'left';
        if (via && k === 'front') {
          fitText(l, dest, W - numW - 4, 10);
          l.fillText(dest, numW + 3, 5.5);
          fitText(l, via, W - numW - 4, 8, 'normal');
          l.fillText(via, numW + 3, 14.5);
        } else {
          const s = fitText(l, dest || 'MHD Ružomberok', W - numW - 4, 13);
          const tw = l.measureText(dest || 'MHD Ružomberok').width;
          l.fillText(dest || 'MHD Ružomberok', numW + 3 + Math.max(0, (W - numW - 4 - tw) / 2), H / 2 + 1);
          void s;
        }
      });
      tex[k].needsUpdate = true;
    }
  }

  function mesh(kind) {
    const [w, h] = spec.display[kind];
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex[kind], toneMapped: false }));
    m.name = 'sign_' + kind;
    return m;
  }

  set('', 'MHD Ružomberok');
  return { set, mesh, get current() { return current; }, canvases: canv };
}
