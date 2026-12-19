// Assembles the static world and the environment (sky, sun, fog, day/night).
import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { paintGround } from './groundTexture.js';
import { buildTerrain, CHUNK } from './terrain.js';
import { buildRoads, buildBusLanes } from './roads.js';
import { buildBuildings } from './buildings.js';
import { buildWater } from './water.js';
import { createVegetation } from './vegetation.js';
import { createProps } from './props.js';
import { createStopsLayer } from './stopsLayer.js';

const LAT = 49.08 * Math.PI / 180;

export function sunPosition(dayOfYear, hours, dst) {
  const decl = -23.44 * Math.PI / 180 * Math.cos((2 * Math.PI / 365) * (dayOfYear + 10));
  const solar = hours - (dst ? 2 : 1) + 19.3 / 15;
  const H = (solar - 12) * 15 * Math.PI / 180;
  const sinAlt = Math.sin(LAT) * Math.sin(decl) + Math.cos(LAT) * Math.cos(decl) * Math.cos(H);
  const alt = Math.asin(sinAlt);
  const cosAz = (Math.sin(decl) - Math.sin(alt) * Math.sin(LAT)) / (Math.cos(alt) * Math.cos(LAT));
  let az = Math.acos(Math.max(-1, Math.min(1, cosAz))); // from north
  if (H > 0) az = 2 * Math.PI - az;
  return { alt, az };
}

const yieldFrame = () => new Promise((r) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(() => setTimeout(r, 0)) : setTimeout(r, 0)));

export async function createWorld({ renderer, scene, data, geo, graph, network, onProgress }) {
  const progress = async (t, f) => { if (onProgress) onProgress(t, f); await yieldFrame(); };

  // ----------------------------------------------------------- environment
  const sky = new Sky();
  sky.scale.setScalar(45000);
  const U = sky.material.uniforms;
  U.turbidity.value = 4.5; U.rayleigh.value = 1.4; U.mieCoefficient.value = 0.004; U.mieDirectionalG.value = 0.8;
  scene.add(sky);
  const sun = new THREE.DirectionalLight(0xfff1dc, 3.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera;
  sc.left = -110; sc.right = 110; sc.top = 110; sc.bottom = -110; sc.near = 10; sc.far = 900;
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.6;
  scene.add(sun, sun.target);
  const hemi = new THREE.HemisphereLight(0xcfe3ff, 0x5b5a3e, 0.9);
  scene.add(hemi);
  scene.fog = new THREE.Fog(0xbfd2e0, 1500, 9000);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const envSky = new Sky();
  envSky.scale.setScalar(1000);
  envScene.add(envSky);
  let envRT = null;

  // ----------------------------------------------------------- static world
  await progress('Maľujem mapu terénu…', 0.3);
  const ground = paintGround(data, geo);
  await progress('Staviam terén…', 0.4);
  const terrain = buildTerrain(geo, ground);
  await progress('Staviam cesty a chodníky…', 0.5);
  const roads = buildRoads(graph, geo, data);
  await progress('Staviam budovy…', 0.62);
  const buildings = buildBuildings(data, geo);
  await progress('Rieky…', 0.75);
  const water = buildWater(data, geo);
  scene.add(water);

  const chunkGroups = new Map();
  const addChunk = (key, obj) => {
    let g = chunkGroups.get(key);
    if (!g) { g = new THREE.Group(); g.name = 'chunk_' + key; chunkGroups.set(key, g); scene.add(g); }
    g.add(obj);
  };
  for (const [k, m] of terrain.chunks) addChunk(k, m);
  for (const [k, m] of roads.chunks) addChunk(k, m);
  for (const [k, m] of buildings.chunks) addChunk(k, m);
  for (const g of chunkGroups.values()) {
    g.traverse((o) => { if (o.isMesh) o.matrixAutoUpdate = false; });
  }

  await progress('Stromy, lampy, semafory a zastávky…', 0.8);
  const vegetation = createVegetation(scene, geo, ground);
  const props = createProps(scene, graph, geo, data, buildings);
  const stopsLayer = createStopsLayer(scene, network, graph, geo);

  let busLaneMesh = null;
  function refreshBusLanes() {
    if (busLaneMesh) { scene.remove(busLaneMesh); busLaneMesh.geometry.dispose(); }
    busLaneMesh = buildBusLanes(graph, geo, roads.profiles);
    if (busLaneMesh) scene.add(busLaneMesh);
  }
  network.on((w) => { if (w === 'buslanes') refreshBusLanes(); });
  refreshBusLanes();

  // ----------------------------------------------------------- per-frame updates
  let viewDist = 3200;
  let lastEnv = { alt: 99, az: 99 };
  let nightLevel = 0;
  let mapBoost = 0;
  const sunDir = new THREE.Vector3();

  function setEnvironment(dayOfYear, hours, dst) {
    const { alt, az } = sunPosition(dayOfYear, hours, dst);
    // direction to the sun in our frame: north = -z, east = +x
    sunDir.set(Math.sin(az) * Math.cos(alt), Math.sin(alt), -Math.cos(az) * Math.cos(alt));
    U.sunPosition.value.copy(sunDir);
    envSky.material.uniforms.sunPosition.value.copy(sunDir);
    const day = THREE.MathUtils.smoothstep(alt, -0.1, 0.12);
    nightLevel = 1 - THREE.MathUtils.smoothstep(alt, -0.12, 0.02);
    sun.intensity = 3.0 * THREE.MathUtils.smoothstep(alt, -0.02, 0.25);
    const warm = 1 - THREE.MathUtils.smoothstep(alt, 0.02, 0.45);
    sun.color.setRGB(1, 0.95 - warm * 0.25, 0.86 - warm * 0.45);
    // moonlit night sky keeps shapes readable; the map view gets extra light for legibility
    hemi.intensity = 0.3 + day * 0.42 + mapBoost * (1 - day) * 0.9;
    hemi.color.setRGB(0.55 + day * 0.25, 0.62 + day * 0.27, 0.8 + day * 0.2);
    const fogC = new THREE.Color().setRGB(0.05 + day * 0.7, 0.07 + day * 0.75, 0.12 + day * 0.76);
    scene.fog.color.copy(fogC);
    renderer.toneMappingExposure = 0.42 + nightLevel * 0.3;
    buildings.setNight(nightLevel);
    if (Math.abs(alt - lastEnv.alt) > 0.02 || Math.abs(az - lastEnv.az) > 0.05) {
      lastEnv = { alt, az };
      if (envRT) envRT.dispose();
      envRT = pmrem.fromScene(envScene, 0, 1, 50000);
      scene.environment = envRT.texture;
      scene.environmentIntensity = 0.2 + day * 0.4;
    }
    return { alt, az, night: nightLevel };
  }

  function update(cameraPos, focus, clockSec) {
    // shadow camera follows the focus point
    sun.position.set(focus.x + sunDir.x * 400, focus.y + Math.max(0.05, sunDir.y) * 400, focus.z + sunDir.z * 400);
    sun.target.position.set(focus.x, focus.y, focus.z);
    sun.target.updateMatrixWorld();
    // chunk visibility by distance
    const vd2 = (viewDist + CHUNK) * (viewDist + CHUNK);
    for (const [key, g] of chunkGroups) {
      const [i, j] = key.split(',').map(Number);
      const dx = (i + 0.5) * CHUNK - cameraPos.x, dz = (j + 0.5) * CHUNK - cameraPos.z;
      g.visible = dx * dx + dz * dz < vd2;
    }
    vegetation.update(cameraPos);
    stopsLayer.update(cameraPos);
    props.update(clockSec, nightLevel);
  }

  return {
    update, setEnvironment, sky, sun, hemi, ground, terrain, roads, buildings, vegetation, props, stopsLayer, water,
    setMapBoost: (b) => { mapBoost = b; },
    setViewDistance: (d) => { viewDist = d; scene.fog.near = d * 0.45; scene.fog.far = d * 2.4; },
    get night() { return nightLevel; },
  };
}
