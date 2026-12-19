// Entry point: loads the data, builds the world and simulation, and runs the game loop
// with three modes – start menu, director (map) and driving.
import * as THREE from 'three';
import css from './ui/styles.css';
import { createGeo } from './core/geo.js';
import { createInput } from './core/input.js';
import { createAudio } from './core/audio.js';
import { createRoadGraph } from './sim/roadGraph.js';
import { createNetwork } from './sim/network.js';
import { createSimulation } from './sim/simulation.js';
import { createWorld } from './world/world.js';
import { createDriving } from './game/driving.js';
import { createLoading, createHud } from './ui/hud.js';
import { createDirector } from './ui/director.js';
import { createMenu } from './ui/menu.js';
import { h } from './ui/dom.js';

const SAVE_KEY = 'rk-mhd-save-v1';
const SETTINGS_KEY = 'rk-mhd-settings';
const DEFAULT_SETTINGS = { quality: 'medium', viewDist: 3200, traffic: 1, sound: 'on', day: 110 };
const CENTER = { lat: 49.0786, lon: 19.3046 }; // Námestie A. Hlinku / Mariánske námestie
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

function storage(key, value) {
  try {
    if (value === undefined) return localStorage.getItem(key);
    localStorage.setItem(key, value);
  } catch (err) {
    // storage can be disabled (private mode, file:// policy) – the game still runs without saving
  }
  return null;
}

function webglAvailable() {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch (err) { return false; }
}

async function boot() {
  document.head.appendChild(h('style', css));
  const loading = createLoading();
  const data = window.RK_DATA;
  if (!data) { loading.error('Chýba súbor data/ruzomberok-data.js – hra musí byť otvorená z priečinka projektu.'); return; }
  if (!webglAvailable()) { loading.error('Prehliadač nepodporuje WebGL. Skús aktuálny Chrome, Edge alebo Firefox.'); return; }

  const settings = { ...DEFAULT_SETTINGS, ...JSON.parse(storage(SETTINGS_KEY) || '{}') };

  // ------------------------------------------------------------ renderer
  const app = document.getElementById('app');
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.domElement.className = 'gl';
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  app.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.3, 30000);
  const ui = h('div.ui');
  document.body.appendChild(ui);

  loading.set('Výškový model terénu…', 0.05); await nextFrame();
  const geo = createGeo(data);
  loading.set('Cestná sieť…', 0.12); await nextFrame();
  const graph = createRoadGraph(data);
  loading.set('Zastávky, linky a cestovné poriadky…', 0.2); await nextFrame();
  const network = createNetwork(data, graph, geo);
  let saved = null;
  try { saved = JSON.parse(storage(SAVE_KEY) || 'null'); } catch (err) { saved = null; }
  if (saved && saved.network) network.load(saved.network);

  const world = await createWorld({ renderer, scene, data, geo, graph, network, onProgress: (t, f) => loading.set(t, f) });
  loading.set('Spúšťam premávku…', 0.92); await nextFrame();

  let hud = null;
  const sim = createSimulation({ scene, geo, graph, network, world, onToast: (m, k) => hud && hud.toast(m, k) });
  if (saved && typeof saved.clock === 'number') sim.setTime(saved.clock); else sim.setTime(6.75 * 3600);
  const input = createInput(renderer.domElement);
  const audio = createAudio();
  const driving = createDriving({ renderer, scene, camera, sim, input, audio, geo });

  let mode = 'menu';
  hud = createHud(ui, {
    sim,
    onMode: (m) => {
      if (m === 'director') goDirector();
      else if (m === 'drive') goDrive();
      else if (m === 'toggleView') driving.doAction('camera');
      else if (m === 'leave') leaveBus();
    },
    onSettings: () => menu.openSettings(),
    onHelp: () => hud.showHelp(),
  });
  const director = createDirector({ renderer, camera, geo, graph, network, sim, world, uiRoot: ui, scene, toast: hud.toast, onDrive: (b) => driveBus(b) });
  if (saved && saved.invest) director.invest = saved.invest;
  const menu = createMenu(ui, {
    sim, network, settings,
    onDirector: () => goDirector(),
    onDriveBus: (b) => driveBus(b),
    onFree: (k) => freeRide(k),
    onSettings: () => applySettings(),
    onHelp: () => hud.showHelp(),
    attribution: data.meta.attribution + ` • Cestovný poriadok platný od ${data.meta.timetableValidFrom}.`,
  });

  // ------------------------------------------------------------ settings & saving
  function applySettings() {
    const q = settings.quality;
    const dpr = window.devicePixelRatio || 1;
    renderer.setPixelRatio(q === 'low' ? Math.min(1, dpr * 0.75) : q === 'medium' ? Math.min(1.25, dpr) : Math.min(2, dpr));
    renderer.shadowMap.enabled = q !== 'low';
    world.sun.castShadow = q !== 'low';
    world.sun.shadow.mapSize.set(q === 'high' ? 4096 : 2048, q === 'high' ? 4096 : 2048);
    if (world.sun.shadow.map) { world.sun.shadow.map.dispose(); world.sun.shadow.map = null; }
    world.setViewDistance(+settings.viewDist);
    camera.far = Math.max(12000, +settings.viewDist * 3);
    sim.traffic.setDensity(+settings.traffic);
    audio.setEnabled(settings.sound === 'on');
    sim.clock.day = +settings.day;
    resize();
    storage(SETTINGS_KEY, JSON.stringify(settings));
  }

  let saveTimer = null;
  function save() {
    storage(SAVE_KEY, JSON.stringify({ network: network.serialize(), clock: sim.clock.t, invest: director.invest }));
  }
  network.on(() => { clearTimeout(saveTimer); saveTimer = setTimeout(save, 800); });
  setInterval(save, 30000);
  window.addEventListener('beforeunload', save);

  function resize() {
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize);

  // ------------------------------------------------------------ modes
  function goDirector() {
    menu.hide();
    if (mode === 'drive' && driving.bus) parkControls(driving.bus);
    const b = driving.bus;
    mode = 'director';
    input.setEnabled(false);
    director.enter(b ? { x: b.phys.x, z: b.phys.z } : null);
  }

  function goDrive() {
    if (!driving.bus) return;
    menu.hide();
    director.exit();
    mode = 'drive';
    input.setEnabled(true);
    sim.clock.scale = 1;
  }

  function driveBus(b) {
    menu.hide();
    director.exit();
    driving.attach(b);
    mode = 'drive';
    input.setEnabled(true);
    sim.clock.scale = 1; sim.clock.paused = false;
    hud.toast(b.line ? `Linka ${b.line.number} → ${b.dir().dest}. Ďalšia zastávka: ${b.info(sim.clock.t).next || '—'}` : 'Voľná jazda', 'ok', 5000);
  }

  function freeRide(specKey) {
    const bus = sim.spawnFree(specKey, 0, 0, 0);
    // start at the first stop of line 1 in its lane, a few metres before the stop pole
    const line = network.lines.find((l) => l.dirs.length && l.dirs[0].stops.length > 1);
    const lane = line ? sim.laneFor(line, 0) : null;
    if (lane) {
      const s = Math.max(bus.spec.wheelbase + 1, lane.stopS[0] - bus.spec.overhangFront - 30);
      const f = lane.at(s), r = lane.at(s - bus.spec.wheelbase);
      bus.phys.place(r.x, r.z, Math.atan2(-(f.x - r.x), -(f.z - r.z)));
    } else {
      const sn = [...network.stops.values()][0].snap;
      bus.phys.place(sn.x, sn.z, Math.atan2(-sn.dx, -sn.dz));
    }
    bus.syncModel(0);
    driveBus(bus);
  }

  function parkControls(b) {
    b.controls.throttle = 0; b.controls.brake = 0.7; b.controls.steer = 0;
  }

  function leaveBus() {
    const b = driving.bus;
    if (!b) return;
    driving.detach();
    if (b.key && b.key.startsWith('free:')) parkControls(b);
    goDirector();
    hud.toast('Vozidlo prevzal automatický vodič.', 'info');
  }

  function globalAction(a) {
    if (a === 'map') { if (mode === 'director') goDrive(); else goDirector(); }
    else if (a === 'help') hud.showHelp();
    else if (a === 'escape') {
      const modal = ui.querySelector('.modal');
      if (modal) modal.remove();
      else if (menu.visible) { if (mode !== 'menu') menu.hide(); }
      else menu.show(mode !== 'menu');
    }
  }
  driving.onChange((bus, action) => { if (action) globalAction(action); });
  sim.onPlayerLost(() => {
    driving.detach();
    if (mode === 'drive') goDirector();
    hud.toast('Po zmene času tvoj spoj už nepremáva – vyber si iný.', 'warn', 5000);
  });

  renderer.domElement.addEventListener('click', (e) => {
    if (mode === 'drive' && input.dragMoved < 5) driving.click(e.clientX, e.clientY);
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) audio.suspend(); else if (mode === 'drive') audio.resume(); });

  applySettings();
  const centre = geo.toLocal(CENTER.lat, CENTER.lon);
  director.cam.tx = centre.x; director.cam.tz = centre.z;

  // ------------------------------------------------------------ loop
  let last = performance.now();
  let envTimer = 0;
  let orbit = 0;
  const focus = new THREE.Vector3();
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    hud.frame(dt);
    if (mode !== 'drive' || !driving.bus) for (const a of input.takeActions()) globalAction(a);
    if (mode === 'drive') driving.control(dt);
    else if (driving.bus) parkControls(driving.bus);

    sim.update(dt, camera.position);

    if (mode === 'drive' && driving.bus) {
      driving.present(dt, sim.clock.t, world.night);
      focus.set(driving.bus.phys.x, driving.bus.model.root.position.y, driving.bus.phys.z);
    } else if (mode === 'director') {
      director.update(dt);
      focus.set(director.cam.tx, geo.heightAt(director.cam.tx, director.cam.tz), director.cam.tz);
    } else {
      orbit += dt * 0.04;
      const D = 850;
      const ty = geo.heightAt(centre.x, centre.z);
      camera.position.set(centre.x + Math.sin(orbit) * D, ty + 330, centre.z + Math.cos(orbit) * D);
      camera.lookAt(centre.x, ty + 20, centre.z);
      camera.fov = 50; camera.near = 1; camera.updateProjectionMatrix();
      focus.set(centre.x, ty, centre.z);
    }
    envTimer -= dt;
    if (envTimer <= 0) { envTimer = 0.5; world.setMapBoost(mode === 'director' ? 1 : 0); world.setEnvironment(sim.clock.day, sim.clock.t / 3600, sim.clock.day > 86 && sim.clock.day < 300); }
    world.update(camera.position, focus, sim.clock.t);
    renderer.render(scene, camera);
    hudTimer -= dt;
    if (hudTimer <= 0) { hudTimer = 0.2; hud.update(mode, driving.bus, driving.view); }
  }
  let hudTimer = 0;

  loading.set('Hotovo', 1);
  await nextFrame();
  loading.done();
  menu.show(false);
  requestAnimationFrame(frame);
  /** Deterministic fixed-step advance without rendering (used by automated browser tests). */
  function advance(seconds, step = 1 / 30) {
    for (let t = 0; t < seconds; t += step) {
      if (mode === 'drive') driving.control(step);
      sim.update(step, camera.position);
    }
    if (mode === 'drive' && driving.bus) driving.present(step, sim.clock.t, world.night);
  }
  window.__game = { advance, sim, network, graph, geo, world, driving, director, menu, camera, renderer, scene, goDirector, driveBus, freeRide, get mode() { return mode; } };
  window.__ready = true;
}

boot().catch((err) => {
  const el = document.querySelector('.loading .muted.small') || document.body;
  el.textContent = 'Chyba pri spúšťaní: ' + (err && err.message ? err.message : err);
  window.__bootError = String(err && err.stack ? err.stack : err);
  throw err;
});
