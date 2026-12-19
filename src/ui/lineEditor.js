// Line list and line editor: route by clicking stops, run times, interval or list timetable,
// vehicle type per trip. Changes are previewed on the map and applied on save.
import { h, clear, badge } from './dom.js';
import { fmtTime, parseTime, intervalDepartures } from '../sim/network.js';
import { BUS_SPECS } from '../vehicles/busSpecs.js';

const VEH_LABEL = { citaro: 'Citaro', streetway: 'Streetway' };

function cloneDef(def) { return JSON.parse(JSON.stringify(def)); }

function parseDepList(text) {
  const out = [];
  for (const tok of text.split(/[\s,;]+/)) {
    if (!tok) continue;
    const m = parseTime(tok);
    if (m === null) return { error: `Neplatný čas „${tok}“ (formát h:mm).` };
    out.push(m);
  }
  out.sort((a, b) => a - b);
  return { deps: out };
}

export function createLineEditor({ network, overlay, toast, openGraf, onFocusLine }) {
  const el = h('div');
  let mode = 'list'; // 'list' | 'edit'
  let draft = null; // { def, dirIx, isNew }
  let selected = null;

  function render() {
    clear(el);
    if (mode === 'list') renderList(); else renderEdit();
  }

  function renderList() {
    el.append(h('div.row', h('h3.grow', 'Linky'), h('button.btn.primary', { onclick: newLine }, '+ Nová linka')));
    const list = h('div.list');
    for (const line of network.lines) {
      const st = network.lineStats(line);
      const sel = selected === line.id;
      const names = line.dirs.length === 2 && line.dirs[0].from === line.dirs[1].dest ? `${line.dirs[0].from} ⇄ ${line.dirs[0].dest}` : line.dirs.map((d) => `${d.from} → ${d.dest}`).join(' • ');
      const item = h('div.item' + (sel ? '.sel' : ''), { onclick: () => select(line.id) },
        badge(line.number, line.color),
        h('div.grow', h('div', names), h('div.small.muted', `${st.lengthKm.toFixed(1)} km • ${st.trips} spojov • ${st.vehiclesNeeded} voz. • ${VEH_LABEL[line.vehicle]}${line.errors.length ? ' • ⚠ chyba trasy' : ''}`)));
      list.appendChild(item);
      if (sel) {
        list.appendChild(h('div', { style: { padding: '2px 6px 8px' } },
          h('div.kv',
            h('span.k', 'Denný výkon'), h('span', `${Math.round(st.dailyKm)} km`),
            h('span.k', 'Náklady'), h('span', `${st.costEur.toLocaleString('sk-SK')} € / deň`),
            h('span.k', 'Odhad cestujúcich'), h('span', `${st.passengers.toLocaleString('sk-SK')} / deň`),
            h('span.k', 'Prvý / posledný'), h('span', firstLast(line))),
          line.errors.length ? h('div.err', { style: { marginTop: '6px' } }, line.errors.join(' ')) : null,
          h('div.row.wrap', { style: { marginTop: '8px' } },
            h('button.btn.blue', { onclick: () => editLine(line) }, '✎ Upraviť'),
            h('button.btn', { onclick: () => openGraf(line.id) }, '📈 Grafikon'),
            h('button.btn', { onclick: () => onFocusLine(line) }, '⌖ Na mape'),
            h('button.btn.danger', { onclick: () => removeLine(line) }, '🗑 Zrušiť'))));
      }
    }
    el.appendChild(list);
    el.appendChild(h('div.hint', { style: { marginTop: '10px' } }, 'Reálne linky 1–7 sú načítané z cestovného poriadku imhd.sk (platný od 13. 12. 2026, pracovné dni). Môžeš ich upraviť alebo vytvoriť vlastné.'));
  }

  function firstLast(line) {
    const all = line.dirs.flatMap((d) => d.trips.map((t) => t.dep));
    if (!all.length) return '—';
    return `${fmtTime(Math.min(...all))} – ${fmtTime(Math.max(...all))}`;
  }

  function select(id) {
    selected = selected === id ? null : id;
    overlay.select({ line: selected });
    render();
  }

  function removeLine(line) {
    if (!confirm(`Naozaj zrušiť linku ${line.number}?`)) return;
    network.removeLine(line.id);
    selected = null; overlay.select({ line: null });
    toast(`Linka ${line.number} zrušená.`, 'warn');
    render();
  }

  function newLine() {
    const used = new Set(network.lines.map((l) => String(l.number)));
    let n = 8; while (used.has(String(n))) n++;
    draft = {
      isNew: true, dirIx: 0,
      def: { number: String(n), color: ['#c4161c', '#0b8a43', '#6d6e71', '#d4145a', '#8a5a00'][n % 5], vehicle: 'citaro', real: false, vehicleByTrip: {},
        dirs: [{ name: '', stopIds: [], runMin: null, schedule: { mode: 'interval', first: 330, last: 1290, interval: 30 } },
          { name: '', stopIds: [], runMin: null, schedule: { mode: 'interval', first: 345, last: 1305, interval: 30 } }] },
    };
    mode = 'edit';
    preview();
    render();
  }

  function editLine(line) {
    draft = { isNew: false, id: line.id, dirIx: 0, def: cloneDef(network.lineDefOf(line)) };
    while (draft.def.dirs.length < 2) draft.def.dirs.push({ name: '', stopIds: [], runMin: null, schedule: { mode: 'interval', first: 330, last: 1290, interval: 30 } });
    mode = 'edit';
    preview();
    render();
  }

  let built = null;
  function preview() {
    const def = cloneDef(draft.def);
    def.id = 'draft';
    def.dirs = def.dirs.filter((d) => d.stopIds.length >= 1);
    built = def.dirs.length ? network.buildLine(def) : null;
    overlay.setDraft(built);
  }

  function cancel() {
    draft = null; built = null; mode = 'list';
    overlay.setDraft(null);
    render();
  }

  function save() {
    const def = cloneDef(draft.def);
    def.dirs = def.dirs.filter((d) => d.stopIds.length >= 2);
    const problems = [];
    if (!String(def.number).trim()) problems.push('Zadaj číslo linky.');
    if (!def.dirs.length) problems.push('Linka potrebuje aspoň jeden smer s 2 zastávkami.');
    if (network.lines.some((l) => String(l.number) === String(def.number).trim() && l.id !== draft.id)) problems.push(`Linka ${def.number} už existuje.`);
    for (const d of def.dirs) {
      if (d.schedule.mode === 'interval' && !intervalDepartures(d.schedule.first, d.schedule.last, d.schedule.interval).length) problems.push('Neplatný interval alebo časy prvého/posledného spoja.');
      if (d.schedule.mode === 'list' && !d.schedule.deps.length) problems.push('Zoznam odchodov je prázdny.');
    }
    if (built && built.errors.length) problems.push(...built.errors);
    if (problems.length) { toast(problems[0], 'error', 5000); return; }
    def.number = String(def.number).trim();
    def.dirs.forEach((d) => { const last = network.stops.get(d.stopIds[d.stopIds.length - 1]); d.name = last ? last.name : d.name; });
    if (draft.isNew) {
      const line = network.addLine(def);
      selected = line.id;
      toast(`Linka ${line.number} vytvorená – autobusy vyrazia podľa grafikonu.`, 'ok');
    } else {
      network.updateLine(draft.id, def);
      selected = draft.id;
      toast(`Linka ${def.number} uložená.`, 'ok');
    }
    overlay.select({ line: selected });
    cancel();
  }

  /** Map click on a stop while editing: append it to the current direction. */
  function onStopClick(stop) {
    if (mode !== 'edit') return false;
    const d = draft.def.dirs[draft.dirIx];
    if (d.stopIds[d.stopIds.length - 1] === stop.id) return true;
    d.stopIds.push(stop.id);
    d.runMin = null; // re-estimate run times for the changed route
    preview(); render();
    return true;
  }

  function reverseOf(ids) {
    // same stop names on the opposite side of the road where such a platform exists
    return ids.slice().reverse().map((id) => {
      const s = network.stops.get(id);
      const twins = network.stopsByName(s.name).filter((t) => t.id !== id);
      let best = null, bd = 160;
      for (const t of twins) { const d = Math.hypot(t.x - s.x, t.z - s.z); if (d < bd) { bd = d; best = t; } }
      return best ? best.id : id;
    });
  }

  function renderEdit() {
    const def = draft.def;
    const d = def.dirs[draft.dirIx];
    const bd = built && built.dirs.find((x) => x.stopIds.join() === d.stopIds.join());
    el.append(h('h3', draft.isNew ? 'Nová linka' : `Úprava linky ${def.number}`));
    el.append(h('div.row',
      h('label.f', { style: { width: '80px' } }, 'Číslo', h('input.inp', { value: def.number, oninput: (e) => { def.number = e.target.value; } })),
      h('label.f', 'Farba', h('input.inp', { type: 'color', value: def.color, style: { width: '54px', padding: '2px' }, oninput: (e) => { def.color = e.target.value; preview(); } })),
      h('label.f.grow', 'Vozidlo (predvolené)', h('select.inp', { onchange: (e) => { def.vehicle = e.target.value; } },
        Object.keys(BUS_SPECS).map((k) => h('option', { value: k, selected: def.vehicle === k }, BUS_SPECS[k].name))))));
    el.append(h('div.tabs', { style: { marginTop: '10px' } }, def.dirs.map((dd, i) => {
      const last = network.stops.get(dd.stopIds[dd.stopIds.length - 1]);
      return h('button' + (i === draft.dirIx ? '.on' : ''), { onclick: () => { draft.dirIx = i; render(); } }, `Smer ${'AB'[i]}${last ? ': ' + last.name : ''}`);
    })));

    // stops
    el.append(h('h4', `Zastávky (${d.stopIds.length})`));
    el.append(h('div.hint', 'Klikaj na zastávky v mape – pridávajú sa na koniec smeru. Novú zastávku vytvoríš nástrojom „Nová zastávka“.'));
    const runMin = (bd && bd.runMin) || [];
    const sl = h('div.stoplist', { style: { marginTop: '6px' } });
    d.stopIds.forEach((id, i) => {
      const s = network.stops.get(id);
      const t = h('input.inp', { type: 'number', step: '0.5', min: '0', value: runMin[i] ?? 0, style: { width: '58px', padding: '2px 4px' }, title: 'Jazdná doba od začiatku (min)',
        onchange: (e) => {
          const arr = (bd && bd.runMin ? bd.runMin.slice() : d.stopIds.map(() => 0));
          arr[i] = Math.max(0, +e.target.value || 0);
          for (let k = 1; k < arr.length; k++) arr[k] = Math.max(arr[k], arr[k - 1]);
          d.runMin = arr; preview(); render();
        } });
      sl.appendChild(h('div.st', h('span.n', i + 1), t, h('span.grow', s ? s.name : '?'),
        h('button.btn', { title: 'Hore', disabled: i === 0, onclick: () => { [d.stopIds[i - 1], d.stopIds[i]] = [d.stopIds[i], d.stopIds[i - 1]]; d.runMin = null; preview(); render(); } }, '↑'),
        h('button.btn', { title: 'Dole', disabled: i === d.stopIds.length - 1, onclick: () => { [d.stopIds[i + 1], d.stopIds[i]] = [d.stopIds[i], d.stopIds[i + 1]]; d.runMin = null; preview(); render(); } }, '↓'),
        h('button.btn.danger', { title: 'Odstrániť', onclick: () => { d.stopIds.splice(i, 1); d.runMin = null; preview(); render(); } }, '✕')));
    });
    el.append(sl);
    el.append(h('div.row.wrap', { style: { marginTop: '6px' } },
      draft.dirIx === 1 ? h('button.btn', { onclick: () => { d.stopIds = reverseOf(def.dirs[0].stopIds); d.runMin = null; preview(); render(); } }, '⇄ Spätný smer zo smeru A') : null,
      h('button.btn', { onclick: () => { d.runMin = null; preview(); render(); } }, '⟲ Odhad jazdných dôb'),
      h('button.btn.danger', { onclick: () => { d.stopIds = []; d.runMin = null; preview(); render(); } }, 'Vymazať')));
    if (bd) el.append(h('div.small.muted', { style: { marginTop: '4px' } }, `Dĺžka ${(bd.route.length / 1000).toFixed(2)} km • jazdná doba ${runMin[runMin.length - 1] || 0} min • priem. ${bd.route.length && runMin.length ? ((bd.route.length / 1000) / ((runMin[runMin.length - 1] || 1) / 60)).toFixed(1) : '–'} km/h`));
    if (built && built.errors.length) el.append(h('div.err', { style: { marginTop: '6px' } }, built.errors.join(' ')));

    // timetable
    el.append(h('h4', 'Cestovný poriadok'));
    const sc = d.schedule;
    el.append(h('div.row', h('select.inp', { onchange: (e) => {
      if (e.target.value === sc.mode) return;
      if (e.target.value === 'list') { d.schedule = { mode: 'list', deps: (bd ? bd.trips.map((t) => t.dep / 60) : []), notes: [] }; }
      else { d.schedule = { mode: 'interval', first: 330, last: 1290, interval: 30 }; }
      preview(); render();
    } }, h('option', { value: 'interval', selected: sc.mode === 'interval' }, 'Pravidelný interval'), h('option', { value: 'list', selected: sc.mode === 'list' }, 'Zoznam odchodov'))));
    if (sc.mode === 'interval') {
      const tIn = (key) => h('input.inp', { value: fmtTime(sc[key] * 60), style: { width: '70px' }, onchange: (e) => {
        const m = parseTime(e.target.value);
        if (m === null) { toast('Čas zadaj ako h:mm, napr. 5:30', 'error'); e.target.value = fmtTime(sc[key] * 60); return; }
        sc[key] = m; preview(); render();
      } });
      el.append(h('div.row', { style: { marginTop: '6px' } },
        h('label.f', 'Prvý spoj', tIn('first')), h('label.f', 'Posledný spoj', tIn('last')),
        h('label.f', 'Interval (min)', h('input.inp', { type: 'number', min: '3', max: '240', value: sc.interval, style: { width: '70px' }, onchange: (e) => { sc.interval = Math.max(3, Math.min(240, +e.target.value || 30)); preview(); render(); } }))));
    } else {
      el.append(h('textarea.inp', { rows: 4, style: { marginTop: '6px' }, value: sc.deps.map((m) => fmtTime(m * 60)).join(' '), onchange: (e) => {
        const r = parseDepList(e.target.value);
        if (r.error) { toast(r.error, 'error'); return; }
        sc.deps = r.deps; sc.notes = []; preview(); render();
      } }));
    }
    // per-trip vehicles
    if (bd && bd.trips.length) {
      el.append(h('h4', `Spoje a vozidlá (${bd.trips.length})`));
      const tr = h('div.trips');
      bd.trips.forEach((t) => {
        const key = `${draft.dirIx}:${t.id}`;
        const cur = def.vehicleByTrip[key] || def.vehicle;
        tr.appendChild(h('div.tr', h('span', fmtTime(t.dep)), h('select.inp', { onchange: (e) => {
          if (e.target.value === def.vehicle) delete def.vehicleByTrip[key]; else def.vehicleByTrip[key] = e.target.value;
        } }, Object.keys(BUS_SPECS).map((k) => h('option', { value: k, selected: cur === k }, VEH_LABEL[k])))));
      });
      el.append(tr);
    }
    el.append(h('div.sep'));
    el.append(h('div.row', h('button.btn.primary.grow', { onclick: save }, '✓ Uložiť linku'), h('button.btn', { onclick: cancel }, 'Zrušiť')));
  }

  network.on((w) => { if (w === 'lines' && mode === 'list') render(); });
  render();

  return {
    el, render, onStopClick, cancel,
    get editing() { return mode === 'edit'; },
    select(id) { selected = id; overlay.select({ line: id }); if (mode === 'list') render(); },
  };
}
