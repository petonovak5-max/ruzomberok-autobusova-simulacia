// Heads-up display: top bar (clock, time speed, mode switch), toasts, driving panel,
// keyboard help and the loading screen.
import { h, clear, badge, fmtDelay, delayClass } from './dom.js';
import { KEY_HELP } from '../core/input.js';
import { fmtTimeS } from '../sim/network.js';

const SPEEDS = [0, 1, 5, 20, 60];

export function createLoading() {
  const bar = h('div');
  const text = h('div.muted.small', 'Načítavam…');
  const el = h('div.loading', h('div.box',
    h('h1', 'Ružomberok MHD'),
    h('div.muted', 'Simulátor mestskej hromadnej dopravy a riaditeľ dopravy'),
    h('div.bar', bar), text));
  document.body.appendChild(el);
  return {
    set(t, frac) { text.textContent = t; if (frac !== undefined) bar.style.width = `${Math.round(frac * 100)}%`; },
    error(msg) { text.textContent = msg; text.style.color = '#ff8a80'; bar.style.background = '#ef4b4b'; },
    done() { el.remove(); },
  };
}

export function createHud(root, { sim, onMode, onSettings, onHelp }) {
  const clock = h('div.clock', '--:--');
  const dayType = h('div.small.muted', 'pracovný deň');
  const speedBtns = SPEEDS.map((s) => h('button.btn', { title: s ? `Rýchlosť času ${s}×` : 'Pozastaviť', onclick: () => setSpeed(s) }, s ? `${s}×` : '⏸'));
  const btnDirector = h('button.btn', { onclick: () => onMode('director'), title: 'Mapa riaditeľa (M)' }, '🗺 Riaditeľ');
  const btnDrive = h('button.btn', { onclick: () => onMode('drive'), title: 'Späť za volant' }, '🚌 Jazda');
  const topbar = h('div.topbar',
    h('div.brand', h('div.logo', 'MHD'), h('div', 'Ružomberok')),
    h('div', clock, dayType),
    h('div.speedbtns', speedBtns),
    btnDirector, btnDrive,
    h('button.btn.icon', { onclick: onSettings, title: 'Menu a nastavenia (Esc)' }, '☰'),
    h('button.btn.icon', { onclick: onHelp, title: 'Pomoc (F1)' }, '?'));
  const toasts = h('div.toasts');
  const fps = h('div.fps');

  // driving panel
  const dLine = h('span');
  const dNext = h('div', '—');
  const dDelay = h('div.delay', '');
  const dSpeed = h('div.big', '0');
  const dInfo = h('div.small.muted');
  const drivehud = h('div.drivehud.hidden',
    h('div.row', dLine, h('div.grow'), h('div.row', dSpeed, h('div.muted', 'km/h'))),
    h('div.small.muted', 'Ďalšia zastávka'), dNext, dDelay, dInfo);
  const btnView = h('button.btn', { onclick: () => onMode('toggleView') }, '🎥 Pohľad (C)');
  const btnLeave = h('button.btn', { onclick: () => onMode('leave') }, '⏏ Opustiť vozidlo');
  const drivebtns = h('div.drivebtns.hidden', btnView, btnLeave);
  root.append(topbar, toasts, drivehud, drivebtns, fps);

  function setSpeed(s) {
    if (s === 0) sim.clock.paused = !sim.clock.paused;
    else { sim.clock.paused = false; sim.clock.scale = s; }
    refreshSpeed();
  }
  function refreshSpeed() {
    speedBtns.forEach((b, i) => b.classList.toggle('active', SPEEDS[i] === 0 ? sim.clock.paused : !sim.clock.paused && sim.clock.scale === SPEEDS[i]));
  }
  refreshSpeed();

  function toast(msg, kind = 'info', ms = 3800) {
    const t = h(`div.toast.${kind}`, msg);
    toasts.appendChild(t);
    while (toasts.children.length > 4) toasts.firstChild.remove();
    setTimeout(() => t.remove(), ms);
  }

  let fpsAcc = 0, fpsN = 0;
  function frame(dt) {
    fpsAcc += dt; fpsN++;
    if (fpsAcc > 0.5) { fps.textContent = `${Math.round(fpsN / fpsAcc)} FPS`; fpsAcc = 0; fpsN = 0; }
  }

  function update(mode, bus, view) {
    clock.textContent = fmtTimeS(sim.clock.t);
    refreshSpeed();
    btnDirector.classList.toggle('active', mode === 'director');
    btnDrive.classList.toggle('active', mode === 'drive');
    btnDrive.disabled = !bus;
    const driving = mode === 'drive' && bus;
    drivehud.classList.toggle('hidden', !driving);
    drivebtns.classList.toggle('hidden', !driving);
    if (!driving) return;
    btnView.textContent = view === 'cockpit' ? '🎥 Pohľad zvonku (C)' : '🎥 Kabína (C)';
    const i = bus.info(sim.clock.t);
    clear(dLine);
    if (bus.line) dLine.append(badge(bus.line.number, bus.line.color), ' ', h('span', `→ ${i.dest}`));
    else dLine.append(h('span.muted', 'Voľná jazda'));
    dSpeed.textContent = Math.round(i.speed);
    dNext.textContent = i.next ? `${i.next} (${i.nextTime})` : (bus.line ? 'Koniec spoja' : '—');
    dDelay.className = `delay ${delayClass(i.delay)}`;
    dDelay.textContent = bus.line ? `${fmtDelay(i.delay)} ${i.delay > 59 ? 'meškanie' : i.delay < -30 ? 'náskok – čakajte' : 'včas'}` : '';
    dInfo.textContent = `${bus.spec.name} • ${bus.plate} • ${i.passengers} cestujúcich${bus.offRoute ? ' • MIMO TRASY' : ''}`;
  }

  function showHelp() {
    const keys = h('div.keys', KEY_HELP.map(([k, v]) => [h('kbd', k), h('span', v)]));
    const m = h('div.modal', { onclick: (e) => { if (e.target === m) m.remove(); } }, h('div.card', { style: { maxWidth: '760px' } },
      h('h2', 'Ovládanie'),
      keys,
      h('div.sep'),
      h('div.small.muted', 'Jazda: na zastávke zastav pri označníku, otvor dvere (0 alebo 1/2/3), počkaj na výmenu cestujúcich a zatvor dvere. ',
        'Cestovný poriadok, meškanie a nasledujúce zastávky ukazuje palubný počítač IBIS vpravo od volantu. Tlačidlá v kabíne sa dajú stláčať myšou. ',
        'Riaditeľ: nástroje vľavo – výber, nová zastávka, presun, prístrešok, zastávkový záliv, buspruh. Linky a grafikon upravíš v paneli vpravo.'),
      h('div.row', { style: { marginTop: '14px', justifyContent: 'flex-end' } }, h('button.btn.primary', { onclick: () => m.remove() }, 'Rozumiem'))));
    root.appendChild(m);
    return m;
  }

  return { toast, update, frame, showHelp, setSpeed, el: topbar };
}
