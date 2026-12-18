// Real places: one optional module per circuit (./<circuitId>.js) that adds the landmarks and surroundings that make
// the place itself. This file loads the module, builds the ctx it works with and runs it. See docs/PLACES.md.
// Owner: f1_graphics_engineer (framework); the modules belong to the place artists.
import { retryImport } from '../../retry-import.js';
import * as THREE from 'three';
import { mulberry } from '../batch.js';
import { hashStr } from '../../trackpath.js';
import { createKit } from '../placekit.js';

// Circuit files are the real outline scaled to the official lap length: world metres = real metres * scale.
// From tools/out/stats-<id>.json (1 / (1 + lenErrPctFixed / 100)).
const GEO_SCALE = {
  'albert-park': 1.0003, baku: 1.0039, barcelona: 0.9981, cota: 1.0055, hungaroring: 1.0033, interlagos: 1.0037, jeddah: 1.0005,
  'las-vegas': 1.0016, lusail: 0.9979, madring: 0.9976, 'marina-bay': 1.0117, 'mexico-city': 1.0084, miami: 1.0003, monaco: 1.007,
  montreal: 1.0034, monza: 1.002, 'red-bull-ring': 1.0139, sakhir: 1.0064, sepang: 1.0016, shanghai: 1.0062, silverstone: 1.0052,
  spa: 1.0024, suzuka: 1.0011, 'yas-marina': 1.0008, zandvoort: 1.0016,
};

// Budget per place: draw calls and triangles the module may add (CONTRACT-V2 section 2).
export const PLACE_BUDGET = { high: { calls: 40, tris: 150000 }, med: { calls: 20, tris: 75000 }, low: { calls: 10, tris: 37500 } };

// Circuits that have a place module (./<id>.js). Only these are imported, so a circuit without a module costs no
// request and logs nothing. Add a circuit id here only once its module exists in this folder.
export const PLACE_IDS = new Set([
  'baku', 'jeddah', 'las-vegas', 'marina-bay', 'monaco',
  'madring', 'miami', 'mexico-city', 'shanghai', 'yas-marina', 'zandvoort',
  'albert-park', 'montreal', 'interlagos', 'monza', 'sakhir', 'lusail',
  'suzuka', 'barcelona', 'red-bull-ring', 'silverstone', 'spa', 'hungaroring', 'sepang', 'cota',
]);

const cache = new Map();
// Load ./<id>.js when the id is listed (names starting with "_" are dev modules and always tried). A broken module is
// not fatal: the circuit then gets the generic scenery only.
export function loadPlace(id) {
  if (cache.has(id)) return cache.get(id);
  if (!PLACE_IDS.has(id) && !String(id).startsWith('_')) { const none = Promise.resolve(null); cache.set(id, none); return none; }
  const p = retryImport(`./${id}.js`, import.meta.url).then(m => {
    const place = m && m.default;
    if (!place || typeof place !== 'object') return null;
    if (place.id && place.id !== id) console.warn('[places] module id', place.id, 'does not match circuit', id);
    return place;
  }).catch(e => {
    console.warn('[places] ' + id + ' failed to load, using generic scenery:', e);
    return null;
  });
  cache.set(id, p);
  return p;
}

// Real coordinates <-> world. The circuit files keep north up (x = east, z = south) with no rotation; circuit.geo is
// the mean latitude and longitude of the centreline points, which maps to the mean of the world points.
export function makeGeo(circuit, path) {
  const g = circuit.geo || { lat: 0, lon: 0 }, f = GEO_SCALE[circuit.id] || 1;
  let mx = 0, mz = 0; for (let i = 0; i < path.n; i++) { mx += path.px[i]; mz += path.pz[i]; } mx /= path.n; mz /= path.n;
  const A = 6378137, E2 = 0.00669437999014, sn = Math.sin(g.lat * Math.PI / 180), w = Math.sqrt(1 - E2 * sn * sn);
  const M = A * (1 - E2) / (w * w * w), N = A / w, kx = Math.PI / 180 * N * Math.cos(g.lat * Math.PI / 180) * f, kz = Math.PI / 180 * M * f;
  return {
    scale: f, hasGeo: !!circuit.geo,
    geoToWorld: (lat, lon, out = {}) => { out.x = mx + (lon - g.lon) * kx; out.z = mz - (lat - g.lat) * kz; return out; },
    worldToGeo: (x, z) => ({ lat: g.lat - (z - mz) / kz, lon: g.lon + (x - mx) / kx }),
  };
}

// Helpers a place module can use while it is still being configured (before any geometry exists).
export function placeEnv(circuit, path, quality) {
  const geo = makeGeo(circuit, path);
  return {
    THREE, circuit, path, quality, geoToWorld: geo.geoToWorld, worldToGeo: geo.worldToGeo, geoScale: geo.scale, isNight: !!(circuit.theme && circuit.theme.time === 'night'),
    // [[lat, lon], ...] -> [[x, z], ...]
    geoPoly: list => list.map(([lat, lon]) => { const p = geo.geoToWorld(lat, lon); return [p.x, p.z]; }),
    // one real point -> [x, z]
    geoXZ: (lat, lon) => { const p = geo.geoToWorld(lat, lon); return [p.x, p.z]; },
  };
}

// config may be an object or a function of placeEnv (so it can use geoToWorld)
export function placeConfig(place, env) {
  if (!place || !place.config) return null;
  try { return typeof place.config === 'function' ? place.config(env) || null : place.config; }
  catch (e) { console.warn('[places] config of ' + (place.id || env.circuit.id) + ' threw:', e); return null; }
}

// Run the module. `host` is what track.js provides: { circuit, path, scn, terrain, quality, batch, atlas, group, reserve }
// Returns { stats, update(dt, camera), dispose() }.
export function buildPlace(place, host) {
  const { circuit, path, scn, terrain, quality } = host;
  const none = { stats: null, update() {}, dispose() {}, finish() { return null; } };
  if (!place || typeof place.build !== 'function') return none;
  const env = placeEnv(circuit, path, quality), t = {}, pr = {};
  const kit = createKit({ ...host, env });
  const ctx = {
    ...env, isNight: !!scn.night, isDusk: !!scn.dusk, group: kit.group, rng: mulberry((hashStr(circuit.id) % 65521) * 31 + 7), kit, scn,
    // ground height at a point (the terrain mesh, which meets the track corridor)
    groundY: (x, z) => terrain.sample(x, z, t).y,
    // true when a disc of `radius` at (x, z) is outside every wall of the circuit (track, run-off and pit lane all lie inside the walls)
    clearOfTrack: (x, z, radius = 0, margin = 2) => kit.clearOfTrack(x, z, radius, margin),
    // a point beside the track: s metres from the line, d metres left (+) or right (-) of the centreline
    trackSide: (s, d = 0) => { const p = path.toWorld(path.wrap(s), d, pr); return { x: p.x, y: p.y, z: p.z, h: p.h }; },
    // like trackSide, but measured from the wall: off metres behind the barrier on side 'L' or 'R'
    behindWall: (s, side, off = 0) => { const sg = side === 'L' || side > 0 ? 1 : -1, e = path.edge(path.wrap(s)), p = path.toWorld(path.wrap(s), sg * ((sg > 0 ? e.wallL : e.wallR) + off), pr); return { x: p.x, y: p.y, z: p.z, h: p.h }; },
    corner: n => (circuit.corners || []).find(c => c.n === n) || null,
  };
  let ok = true;
  try { place.build(ctx); } catch (e) { ok = false; console.warn('[places] build of ' + circuit.id + ' threw:', e); }
  return {
    ok, kit,
    // called by track.js after the materials exist
    finish(mats, flags) {
      const st = kit.finish(mats, flags), b = PLACE_BUDGET[quality] || PLACE_BUDGET.high;
      st.budget = b; st.ok = ok; st.over = st.calls > b.calls || st.tris > b.tris;
      if (st.over) console.warn(`[places] ${circuit.id} is over budget on ${quality}: ${st.calls} draw calls (max ${b.calls}), ${st.tris} triangles (max ${b.tris})`);
      if (st.warnings.length) console.warn(`[places] ${circuit.id}: ${st.warnings.length} placement warnings, first: ${st.warnings.slice(0, 3).join(' | ')}`);
      return st;
    },
    update(dt, camera) { kit.update(dt, camera); },
    dispose() { kit.dispose(); },
  };
}
