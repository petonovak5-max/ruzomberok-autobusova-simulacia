// Canvas-drawn instrument cluster (speedometer, tachometer, air pressure, central display)
// and the IBIS on-board computer (line, next stop, time, delay in seconds).
import * as THREE from 'three';

function gauge(x, cx, cy, r, value, max, majors, label, unit, opts = {}) {
  const a0 = Math.PI * 0.75, a1 = Math.PI * 2.25;
  x.save();
  // bezel
  const g = x.createRadialGradient(cx, cy, r * 0.2, cx, cy, r * 1.08);
  g.addColorStop(0, '#15181b'); g.addColorStop(0.92, '#0b0c0e'); g.addColorStop(1, '#5d6268');
  x.fillStyle = g; x.beginPath(); x.arc(cx, cy, r * 1.08, 0, Math.PI * 2); x.fill();
  x.strokeStyle = '#9aa1a8'; x.lineWidth = 3; x.beginPath(); x.arc(cx, cy, r * 1.05, 0, Math.PI * 2); x.stroke();
  // red zone
  if (opts.red) {
    x.strokeStyle = '#d6271f'; x.lineWidth = r * 0.07;
    x.beginPath(); x.arc(cx, cy, r * 0.9, a0 + (a1 - a0) * (opts.red / max), a1); x.stroke();
  }
  // ticks
  x.fillStyle = '#f2f2f2'; x.strokeStyle = '#f2f2f2';
  x.font = `bold ${Math.round(r * 0.16)}px Arial`; x.textAlign = 'center'; x.textBaseline = 'middle';
  const minorStep = majors / (opts.minor || 5);
  for (let v = 0; v <= max + 1e-6; v += minorStep) {
    const a = a0 + (a1 - a0) * (v / max);
    const major = Math.abs(v / majors - Math.round(v / majors)) < 1e-6;
    x.lineWidth = major ? 3 : 1.5;
    x.beginPath();
    x.moveTo(cx + Math.cos(a) * r * (major ? 0.78 : 0.84), cy + Math.sin(a) * r * (major ? 0.78 : 0.84));
    x.lineTo(cx + Math.cos(a) * r * 0.94, cy + Math.sin(a) * r * 0.94);
    x.stroke();
    if (major) x.fillText(String(opts.div ? v / opts.div : v), cx + Math.cos(a) * r * 0.62, cy + Math.sin(a) * r * 0.62);
  }
  x.font = `${Math.round(r * 0.11)}px Arial`; x.fillStyle = '#b9c0c7';
  x.fillText(label, cx, cy + r * 0.42);
  x.fillText(unit, cx, cy + r * 0.56);
  // needle
  const a = a0 + (a1 - a0) * Math.min(1.02, Math.max(0, value / max));
  x.strokeStyle = '#ff5a1f'; x.lineWidth = r * 0.045; x.lineCap = 'round';
  x.beginPath(); x.moveTo(cx - Math.cos(a) * r * 0.12, cy - Math.sin(a) * r * 0.12); x.lineTo(cx + Math.cos(a) * r * 0.86, cy + Math.sin(a) * r * 0.86); x.stroke();
  x.fillStyle = '#2b2f33'; x.beginPath(); x.arc(cx, cy, r * 0.09, 0, Math.PI * 2); x.fill();
  x.restore();
}

function airGauge(x, cx, cy, r, p1, p2) {
  // twin-needle brake-air gauge 0–12 bar
  const a0 = Math.PI * 0.8, a1 = Math.PI * 2.2, max = 12;
  x.save();
  x.fillStyle = '#0c0d0f'; x.beginPath(); x.arc(cx, cy, r * 1.06, 0, Math.PI * 2); x.fill();
  x.strokeStyle = '#9aa1a8'; x.lineWidth = 2; x.beginPath(); x.arc(cx, cy, r * 1.04, 0, Math.PI * 2); x.stroke();
  x.strokeStyle = '#d6271f'; x.lineWidth = r * 0.08; x.beginPath(); x.arc(cx, cy, r * 0.88, a0, a0 + (a1 - a0) * (5.5 / max)); x.stroke();
  x.fillStyle = '#eee'; x.font = `bold ${Math.round(r * 0.22)}px Arial`; x.textAlign = 'center'; x.textBaseline = 'middle';
  for (let v = 0; v <= max; v += 2) {
    const a = a0 + (a1 - a0) * (v / max);
    x.strokeStyle = '#eee'; x.lineWidth = 2;
    x.beginPath(); x.moveTo(cx + Math.cos(a) * r * 0.75, cy + Math.sin(a) * r * 0.75); x.lineTo(cx + Math.cos(a) * r * 0.95, cy + Math.sin(a) * r * 0.95); x.stroke();
    if (v % 4 === 0) x.fillText(String(v), cx + Math.cos(a) * r * 0.52, cy + Math.sin(a) * r * 0.52);
  }
  x.font = `${Math.round(r * 0.17)}px Arial`; x.fillStyle = '#aab'; x.fillText('bar', cx, cy + r * 0.5);
  const needle = (p, col) => {
    const a = a0 + (a1 - a0) * Math.min(1, p / max);
    x.strokeStyle = col; x.lineWidth = r * 0.07; x.lineCap = 'round';
    x.beginPath(); x.moveTo(cx, cy); x.lineTo(cx + Math.cos(a) * r * 0.85, cy + Math.sin(a) * r * 0.85); x.stroke();
  };
  needle(p1, '#ff5a1f'); needle(p2, '#ffd21f');
  x.fillStyle = '#333'; x.beginPath(); x.arc(cx, cy, r * 0.12, 0, Math.PI * 2); x.fill();
  x.restore();
}

function tell(x, cx, cy, on, color, text) {
  x.fillStyle = on ? color : '#1d2024';
  x.beginPath(); x.roundRect(cx - 22, cy - 14, 44, 28, 5); x.fill();
  x.fillStyle = on ? '#000' : '#3b4046';
  x.font = 'bold 15px Arial'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(text, cx, cy + 1);
}

export function createInstruments(spec) {
  const c = document.createElement('canvas');
  c.width = 1280; c.height = 440;
  const x = c.getContext('2d');
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;

  const ibis = document.createElement('canvas');
  ibis.width = 640; ibis.height = 400;
  const ix = ibis.getContext('2d');
  const ibisTex = new THREE.CanvasTexture(ibis);
  ibisTex.colorSpace = THREE.SRGBColorSpace;

  function drawCluster(s) {
    x.fillStyle = '#0a0b0d'; x.fillRect(0, 0, c.width, c.height);
    // housing gradient
    const hg = x.createLinearGradient(0, 0, 0, c.height);
    hg.addColorStop(0, '#202326'); hg.addColorStop(1, '#0c0d0f');
    x.fillStyle = hg; x.beginPath(); x.roundRect(4, 4, c.width - 8, c.height - 8, 40); x.fill();
    gauge(x, 250, 225, 190, s.speed, 100, 10, 'km/h', spec.shortName, { minor: 5 });
    gauge(x, 1030, 225, 190, s.rpm, 3000, 500, '× 1000 min⁻¹', s.engineName, { red: spec.engine.maxRpm + 100, div: 1000, minor: 5 });
    airGauge(x, 520, 360, 62, s.air[0], s.air[1]);
    // fuel / AdBlue bars
    x.fillStyle = '#9aa'; x.font = '15px Arial'; x.textAlign = 'left';
    x.fillText('NAFTA', 680, 318); x.fillText('AdBlue', 680, 368);
    x.fillStyle = '#222'; x.fillRect(745, 306, 100, 14); x.fillRect(745, 356, 100, 14);
    x.fillStyle = '#7fd36b'; x.fillRect(745, 306, 100 * s.fuel, 14); x.fillStyle = '#5ab0ff'; x.fillRect(745, 356, 80, 14);
    // central colour display
    const dx = 455, dy = 30, dw = 370, dh = 245;
    x.fillStyle = '#071019'; x.beginPath(); x.roundRect(dx, dy, dw, dh, 12); x.fill();
    x.strokeStyle = '#2c3a48'; x.lineWidth = 2; x.stroke();
    x.fillStyle = '#d8e6f3'; x.font = 'bold 26px Arial'; x.textAlign = 'left';
    x.fillText(s.clock, dx + 16, dy + 36);
    x.textAlign = 'right'; x.font = '20px Arial'; x.fillText(`${(s.odo / 1000).toFixed(1)} km`, dx + dw - 16, dy + 34);
    // gear
    x.textAlign = 'center'; x.font = 'bold 76px Arial';
    x.fillStyle = s.selector === 'R' ? '#ff6b5a' : s.selector === 'N' ? '#ffd166' : '#6ce08a';
    x.fillText(s.selector === 'D' ? `D${s.gear}` : s.selector, dx + 95, dy + 140);
    x.font = '16px Arial'; x.fillStyle = '#88a'; x.fillText('prevodovka', dx + 95, dy + 165);
    // door / brake status
    x.textAlign = 'left'; x.font = 'bold 20px Arial';
    const lines = [];
    lines.push([s.doors.map((d, i) => `${i + 1}${d > 0.02 ? '▮' : '▯'}`).join(' '), s.doors.some((d) => d > 0.02) ? '#ffb347' : '#7f8c99']);
    lines.push([s.parkingBrake ? 'RUČNÁ BRZDA (P)' : 'Ručná brzda uvoľnená', s.parkingBrake ? '#ff6b5a' : '#7f8c99']);
    lines.push([s.kneel ? 'KLEKANIE' : `Retardér ${Math.round(s.retarder * 100)} %`, s.kneel ? '#ffd166' : '#7f8c99']);
    lines.forEach(([t, col], i) => { x.fillStyle = col; x.fillText(t, dx + 190, dy + 92 + i * 32); });
    // warnings
    if (s.warnings.length) {
      x.fillStyle = '#d6271f'; x.beginPath(); x.roundRect(dx + 12, dy + dh - 56, dw - 24, 42, 8); x.fill();
      x.fillStyle = '#fff'; x.font = 'bold 20px Arial'; x.textAlign = 'center';
      x.fillText('⚠ ' + s.warnings[0], dx + dw / 2, dy + dh - 28);
    } else {
      x.fillStyle = '#9fb3c6'; x.font = '18px Arial'; x.textAlign = 'center';
      x.fillText(`Vonku ${s.temp} °C  •  ${s.passengers} cestujúcich`, dx + dw / 2, dy + dh - 30);
    }
    // tell-tales
    const blink = s.blink;
    tell(x, 110, 410, s.indicator === -1 && blink, '#30d158', '◀');
    tell(x, 1170, 410, s.indicator === 1 && blink, '#30d158', '▶');
    tell(x, 640, 300, s.hazard && blink, '#ff453a', '▲');
    tell(x, 300, 410, s.headlights, '#4c8dff', 'D');
    tell(x, 360, 410, s.parkingBrake, '#ff453a', 'P');
    tell(x, 920, 410, s.doors.some((d) => d > 0.02), '#ffb347', 'DV');
    tell(x, 980, 410, s.lowAir, '#ff453a', 'AIR');
    tell(x, 860, 410, s.stopRequest, '#ffd60a', 'STOP');
    tell(x, 420, 410, s.kneel, '#ffd60a', 'K');
    tex.needsUpdate = true;
  }

  function drawIbis(s) {
    ix.fillStyle = '#0b1a12'; ix.fillRect(0, 0, 640, 400);
    ix.fillStyle = '#123824'; ix.fillRect(0, 0, 640, 56);
    ix.fillStyle = '#b9ffcf'; ix.font = 'bold 30px monospace'; ix.textAlign = 'left';
    ix.fillText(s.line ? `L ${s.line}` : 'L --', 16, 39);
    ix.textAlign = 'right'; ix.fillText(s.clockS, 624, 39);
    ix.textAlign = 'left'; ix.font = '22px monospace'; ix.fillStyle = '#7fe3a5';
    ix.fillText(s.trip ? `Spoj ${s.trip}  → ${s.dest}` : 'Bez spoja – voľná jazda', 16, 88);
    ix.font = 'bold 28px monospace'; ix.fillStyle = '#e8fff0';
    ix.fillText('Ďalšia: ' + (s.nextStop || '—'), 16, 136);
    ix.font = '22px monospace'; ix.fillStyle = '#7fe3a5';
    if (s.nextStop) ix.fillText(`Odchod podľa CP: ${s.schedTime}   ${s.distNext} m`, 16, 172);
    // delay box
    const d = s.delay;
    const late = d > 59, early = d < -30;
    ix.fillStyle = late ? '#5a1010' : early ? '#5a4a10' : '#103f22';
    ix.fillRect(16, 196, 608, 74);
    ix.fillStyle = late ? '#ff7a7a' : early ? '#ffe07a' : '#8dffb5';
    ix.font = 'bold 40px monospace'; ix.textAlign = 'center';
    const sign = d > 0 ? '+' : d < 0 ? '−' : '±';
    const ad = Math.abs(d);
    ix.fillText(s.line ? `${sign}${Math.floor(ad / 60)}:${String(ad % 60).padStart(2, '0')}  (${d > 0 ? '+' : ''}${d} s)` : '--', 320, 247);
    ix.font = '18px monospace'; ix.fillStyle = '#7fe3a5';
    ix.fillText(late ? 'MEŠKANIE' : early ? 'NÁSKOK – POČKAJTE' : 'VČAS', 320, 290);
    // upcoming stops
    ix.textAlign = 'left'; ix.font = '20px monospace';
    (s.upcoming || []).slice(0, 3).forEach((u, i) => {
      ix.fillStyle = i === 0 ? '#d0ffe0' : '#6bbf8b';
      ix.fillText(`${u.time}  ${u.name}`, 16, 326 + i * 26);
    });
    ibisTex.needsUpdate = true;
  }

  return { canvas: c, texture: tex, ibisCanvas: ibis, ibisTexture: ibisTex, drawCluster, drawIbis };
}
