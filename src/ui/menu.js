// Start menu, trip picker and settings dialog.
import { h, badge, fmtDelay } from './dom.js';
import { fmtTime, parseTime } from '../sim/network.js';

export function createMenu(uiRoot, { sim, network, settings, onDirector, onDriveBus, onFree, onSettings, onHelp, attribution }) {
  const el = h('div.menu.hidden', h('div.inner',
    h('h1', 'Ružomberok ', h('span', 'MHD')),
    h('p', 'Reálna mapa mesta 1 : 1, všetky zastávky a linky podľa cestovného poriadku. Ako riaditeľ dopravy navrhuj zastávky, buspruhy, linky a grafikon – a potom si sadni za volant Citara alebo Streetwaya.'),
    h('button.btn.primary', { onclick: () => onDirector() }, '🗺  Riaditeľ dopravy', h('small', 'Mapa siete, zastávky, linky, grafikon')),
    h('button.btn', { onclick: () => openTripPicker() }, '🚌  Jazda na linke', h('small', 'Vyber spoj a jazdi podľa cestovného poriadku')),
    h('div.row',
      h('button.btn.grow', { onclick: () => onFree('citaro') }, 'Voľná jazda', h('small', 'Mercedes-Benz Citaro')),
      h('button.btn.grow', { onclick: () => onFree('streetway') }, 'Voľná jazda', h('small', 'Iveco Streetway 12M'))),
    h('div.row',
      h('button.btn.grow', { onclick: () => openSettings() }, '⚙  Nastavenia'),
      h('button.btn.grow', { onclick: () => onHelp() }, '?  Ovládanie')),
    h('button.btn.hidden', { onclick: () => hide() }, 'Pokračovať')),
  h('div.credits', attribution));
  const resumeBtn = el.querySelector('.inner > .btn.hidden');
  uiRoot.appendChild(el);

  function show(canResume) { el.classList.remove('hidden'); resumeBtn.classList.toggle('hidden', !canResume); }
  function hide() { el.classList.add('hidden'); }

  function openTripPicker() {
    const now = sim.clock.t;
    const running = [...sim.buses.values()].filter((b) => b.line && b.state !== 'finished').sort((a, b) => String(a.line.number).localeCompare(String(b.line.number), 'sk', { numeric: true }) || a.trip.dep - b.trip.dep);
    const upcoming = [];
    for (const line of network.lines) {
      line.dirs.forEach((d, di) => {
        const t = d.trips.find((tr) => tr.times[0] - 90 > now);
        if (t) upcoming.push({ line, d, di, t });
      });
    }
    upcoming.sort((a, b) => a.t.dep - b.t.dep);
    const close = () => m.remove();
    const m = h('div.modal', { onclick: (e) => { if (e.target === m) close(); } }, h('div.card', { style: { width: '620px' } },
      h('div.row', h('h2.grow', 'Vyber spoj'), h('button.btn', { onclick: close }, '✕')),
      h('h4', `Na trase teraz (${fmtTime(now)})`),
      running.length ? h('div.list', running.map((b) => h('div.item', { onclick: () => { close(); onDriveBus(b); } },
        badge(b.line.number, b.line.color), h('div.grow', h('div', `→ ${b.dir().dest}`), h('div.small.muted', `${b.spec.shortName} • spoj ${fmtTime(b.trip.dep)} • ďalšia: ${b.info(now).next || '—'}`)),
        h('span', fmtDelay(b.delay))))) : h('div.muted', 'Momentálne nejazdí žiadny spoj.'),
      h('h4', 'Najbližšie odchody z konečnej'),
      h('div.list', upcoming.slice(0, 12).map((u) => h('div.item', { onclick: () => { close(); startUpcoming(u); } },
        badge(u.line.number, u.line.color), h('div.grow', h('div', `${u.d.from} → ${u.d.dest}`), h('div.small.muted', `odchod ${fmtTime(u.t.dep)} • čas sa posunie na ${fmtTime(u.t.dep - 60)}`))))),
    ));
    uiRoot.appendChild(m);
  }

  function startUpcoming(u) {
    sim.setTime(u.t.times[0] - 60);
    const key = `${u.line.id}:${u.di}:${u.t.id}`;
    const b = sim.buses.get(key);
    if (b) onDriveBus(b);
  }

  function openSettings() {
    const close = () => m.remove();
    const sel = (key, opts) => h('select.inp', { onchange: (e) => { settings[key] = e.target.value; onSettings(); } },
      opts.map(([v, l]) => h('option', { value: v, selected: String(settings[key]) === String(v) }, l)));
    const timeInp = h('input.inp', { value: fmtTime(sim.clock.t), style: { width: '80px' } });
    const m = h('div.modal', { onclick: (e) => { if (e.target === m) close(); } }, h('div.card', { style: { width: '460px' } },
      h('div.row', h('h2.grow', 'Nastavenia'), h('button.btn', { onclick: close }, '✕')),
      h('div', { style: { display: 'grid', gridTemplateColumns: '1fr auto', gap: '10px', alignItems: 'center' } },
        h('span', 'Kvalita grafiky'), sel('quality', [['low', 'Nízka'], ['medium', 'Stredná'], ['high', 'Vysoká']]),
        h('span', 'Dohľadnosť'), sel('viewDist', [[1800, '1,8 km'], [3200, '3,2 km'], [5000, '5 km'], [8000, '8 km']]),
        h('span', 'Automobilová doprava'), sel('traffic', [[0, 'vypnutá'], [0.5, 'slabá'], [1, 'bežná'], [1.4, 'hustá']]),
        h('span', 'Zvuk'), sel('sound', [['on', 'zapnutý'], ['off', 'vypnutý']]),
        h('span', 'Ročné obdobie (slnko)'), sel('day', [[20, 'zima (január)'], [110, 'jar (apríl)'], [172, 'leto (jún)'], [280, 'jeseň (október)']]),
        h('span', 'Čas v hre'), h('div.row', timeInp, h('button.btn', { onclick: () => {
          const mm = parseTime(timeInp.value);
          if (mm === null) { timeInp.style.borderColor = '#ef4b4b'; return; }
          sim.setTime(mm * 60); onSettings(); close();
        } }, 'Nastaviť'))),
      h('div.small.muted', { style: { marginTop: '12px' } }, 'Nastavenia sa ukladajú v prehliadači.')));
    uiRoot.appendChild(m);
  }

  return { show, hide, openSettings, openTripPicker, get visible() { return !el.classList.contains('hidden'); } };
}
