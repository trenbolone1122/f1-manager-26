/**
 * 25-Circuit Seeded Crash Fuzz & Post-Crash R-Reset Audit (Real Rapier + Full World Colliders).
 *
 * For every one of the 25 circuits:
 *   - Loads the full live world (`buildTrack` + `createProps` + `createNature` + `buildSceneryFallbackSolids`)
 *     into a real Rapier `createWorld({ mode: 'race', useRapier: true })`.
 *   - Runs 21 seeded high-energy crash scenarios per circuit (525 total):
 *       A1 (12): Random track positions, headings, and speeds up to 330 km/h into barriers/runoff/chicanes
 *       A2  (2): High-speed sausage-kerb / kerb strikes (180..260 km/h)
 *       A3  (2): High-speed oblique barrier / sign / near-wall prop strikes (220..310 km/h)
 *       B   (3): Car-to-car multi-car pile-ups (320 km/h rear-ender into 5-car pack, 240 km/h oblique
 *                T-bone into 2-wide pack, 200 km/h wall-pin squeeze)
 *       C   (2): High-speed pit-lane entry (250..290 km/h) & open pit-garage bay crash (180..240 km/h)
 *   - Asserts on EVERY tick for player and active AI cars:
 *       0 pass-through, 0 below-ground, 0 NaN, and strict grounded bounds:
 *       peak vertical speed above slope, peak height above ground, peak pitch/roll, peak yaw rate,
 *       and strictly dissipative post-impact speed ratio.
 *   - After EVERY fuzz crash (525/525), runs `world.resetPlayer()` (R reset) and asserts:
 *       upright pose aligned with road, on road & clear of walls, clear of all rival cars and solid
 *       props/trees/kit, 0 settle/pull-away contacts, 0 below-ground, and clean throttle recovery.
 *
 * Usage:
 *   node tests/crash-fuzz-25.mjs                  # all 25 circuits
 *   node tests/crash-fuzz-25.mjs --only monaco,spa --verbose
 */
import * as THREE from 'three';

// ---- Headless Canvas/DOM shim so Three.js scenery/facades/places run verbatim in Node
function makeCtx2d() {
  const noop = () => {};
  const grad = { addColorStop: noop };
  const imgData = (w, h) => ({
    width: Math.max(1, w | 0),
    height: Math.max(1, h | 0),
    data: new Uint8ClampedArray(Math.max(1, w | 0) * Math.max(1, h | 0) * 4),
  });
  return new Proxy({
    fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, font: '12px sans-serif',
    textAlign: 'left', textBaseline: 'alphabetic', globalAlpha: 1, globalCompositeOperation: 'source-over',
    shadowColor: 'transparent', shadowBlur: 0, shadowOffsetX: 0, shadowOffsetY: 0, lineCap: 'butt', lineJoin: 'miter',
    createLinearGradient: () => grad, createRadialGradient: () => grad, createPattern: () => ({}),
    measureText: (t) => ({ width: String(t || '').length * 7 }),
    getImageData: (_x, _y, w, h) => imgData(w, h),
    createImageData: (w, h) => imgData(w, h),
    putImageData: noop,
  }, { get(t, k) { return k in t ? t[k] : noop; } });
}
if (typeof globalThis.document === 'undefined') {
  globalThis.document = {
    createElement(tag) {
      if (tag === 'canvas') return { width: 256, height: 256, getContext: () => makeCtx2d(), style: {}, setAttribute: () => {} };
      return { style: {}, setAttribute: () => {}, appendChild: () => {} };
    },
    fonts: { ready: Promise.resolve() },
  };
}
if (typeof globalThis.window === 'undefined') {
  globalThis.window = {
    devicePixelRatio: 1,
    performance: globalThis.performance,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
}
if (typeof globalThis.ImageData === 'undefined') {
  globalThis.ImageData = class ImageData {
    constructor(a, b, c) {
      this.width = typeof a === 'number' ? a : b;
      this.height = typeof a === 'number' ? b : c;
      this.data = typeof a === 'number' ? new Uint8ClampedArray(a * b * 4) : a;
    }
  };
}

import { CIRCUITS } from '../js/circuits/index.js';
import { CAR, clamp } from '../js/physics.js';
import { createWorld, initRapier } from '../js/drive/world.js';
import { buildTrack } from '../js/track.js';
import { createProps } from '../js/drive/world/props.js';
import { createNature } from '../js/drive/world/nature.js';
import { buildSceneryFallbackSolids, computePitBuildingBounds } from '../js/drive/physics/track-solids.js';
import { PIT_GEO } from '../js/drive/world/kit/pitcomplex.js';

const args = process.argv.slice(2);
const VERBOSE = args.includes('--verbose');
const onlyIdx = args.indexOf('--only');
const ONLY_SET = onlyIdx >= 0 && args[onlyIdx + 1]
  ? new Set(args[onlyIdx + 1].split(',').map(s => s.trim()).filter(Boolean))
  : null;

// ---- Grounded behaviour ceilings (physically plausible F1 chassis bounds — no air launches, no spinning tops)
const BOUNDS = {
  maxVyRel: 2.6,       // m/s peak upward velocity relative to road slope (ballistic hop <= 0.34 m)
  maxYRel: 0.45,       // m peak chassis CoM lift above ground
  minYRel: -0.045,     // m below-ground tolerance
  maxTiltRel: 0.38,    // rad (~21.8 deg) peak pitch or roll relative to road
  maxYawRate: 4.5,     // rad/s (~0.72 rev/s) peak yaw angular speed (no spinning top)
  maxPitchRollRate: 3.5, // rad/s peak combined pitch/roll angular speed (no tumble)
  maxEnergyRatio: 1.06,// post-impact speed / max pre-impact speed (dissipative; tiny tolerance for 1-tick throttle/slope)
  wallEscapeTol: 0.85, // m car center tolerance beyond outer barrier / open garage back wall (car half-width 0.95)
};

function makePrng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

// 2D SAT car-box overlap check (exact car footprint half-extents: 0.95 x 2.765 m)
function carsOverlap2D(a, b, pad = 0.0) {
  const HL = 2.765 + pad, HW = 0.95 + pad;
  const dx = b.x - a.x, dz = b.z - a.z;
  if (dx * dx + dz * dz > (HL * 2 + 1) ** 2) return false;
  const sa = Math.sin(a.h || 0), ca = Math.cos(a.h || 0);
  const sb = Math.sin(b.h || 0), cb = Math.cos(b.h || 0);
  for (let i = 0; i < 4; i++) {
    let ux, uz;
    if (i === 0) { ux = sa; uz = ca; }
    else if (i === 1) { ux = ca; uz = -sa; }
    else if (i === 2) { ux = sb; uz = cb; }
    else { ux = cb; uz = -sb; }
    const ra = HL * Math.abs(ux * sa + uz * ca) + HW * Math.abs(ux * ca - uz * sa);
    const rb = HL * Math.abs(ux * sb + uz * cb) + HW * Math.abs(ux * cb - uz * sb);
    if (Math.abs(dx * ux + dz * uz) >= ra + rb) return false;
  }
  return true;
}

// Exact continuous-segment envelope (matches solidity-audit.mjs with Euclidean signed distance)
function buildTrackEnvelope(path, scn) {
  const stepM = 2.0;
  const n = Math.max(100, Math.round(path.length / stepM));
  const ds = path.length / n;
  const CELL = 24;
  const grid = new Map();
  const stations = new Array(n);
  const pitBounds = computePitBuildingBounds(path, scn && scn.pitBuilding, 11);

  for (let i = 0; i < n; i++) {
    const s = i * ds;
    const a = path.at(s, {});
    const e = path.edge(s, {});
    let openPitL = false, openPitR = false;
    if (pitBounds && e.pitLaneD !== null) {
      const o = path.wrap(s - pitBounds.entryS);
      if (o >= pitBounds.openStart - 1.5 && o <= pitBounds.openEnd + 1.5) {
        if (pitBounds.sign > 0) openPitL = true;
        else openPitR = true;
      }
    }
    stations[i] = {
      i, s, x: a.x, y: a.y, z: a.z, nx: a.nx, nz: a.nz, tx: a.tx, tz: a.tz,
      halfW: e.halfW, wallL: e.wallL, wallR: e.wallR,
      openPitL, openPitR,
      reachL: openPitL ? e.wallL + PIT_GEO.garageDepth : e.wallL,
      reachR: openPitR ? e.wallR + PIT_GEO.garageDepth : e.wallR,
    };
  }
  for (let i = 0; i < n; i++) {
    const A = stations[i], B = stations[(i + 1) % n];
    const dx = B.x - A.x, dz = B.z - A.z;
    const len2 = dx * dx + dz * dz || 1e-6;
    const mx = 0.5 * (A.x + B.x), mz = 0.5 * (A.z + B.z);
    const key = `${Math.floor(mx / CELL)},${Math.floor(mz / CELL)}`;
    let arr = grid.get(key);
    if (!arr) { arr = []; grid.set(key, arr); }
    arr.push({ A, B, dx, dz, len2 });
  }

  function queryPoint(x, y, z) {
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    let best = null;
    let bestDist2 = 1e18;
    for (let gx = -4; gx <= 4; gx++) {
      for (let gz = -4; gz <= 4; gz++) {
        const arr = grid.get(`${cx + gx},${cz + gz}`);
        if (!arr) continue;
        for (let i = 0; i < arr.length; i++) {
          const seg = arr[i];
          const A = seg.A, B = seg.B;
          let t = ((x - A.x) * seg.dx + (z - A.z) * seg.dz) / seg.len2;
          if (t < 0) t = 0; else if (t > 1) t = 1;
          const px = A.x + seg.dx * t;
          const py = A.y + (B.y - A.y) * t;
          const pz = A.z + seg.dz * t;
          const dy = y - py;
          if (Math.abs(dy) > 7.5) continue;
          const ex = x - px, ez = z - pz;
          const d2 = ex * ex + ez * ez;
          if (d2 < bestDist2) {
            bestDist2 = d2;
            const nx = A.nx + (B.nx - A.nx) * t;
            const nz = A.nz + (B.nz - A.nz) * t;
            const dotN = ex * nx + ez * nz;
            const d = (dotN >= 0 ? 1 : -1) * Math.sqrt(d2);
            const wallL = A.wallL + (B.wallL - A.wallL) * t;
            const wallR = A.wallR + (B.wallR - A.wallR) * t;
            const reachL = A.reachL + (B.reachL - A.reachL) * t;
            const reachR = A.reachR + (B.reachR - A.reachR) * t;
            const halfW = A.halfW + (B.halfW - A.halfW) * t;
            const wallLim = d >= 0 ? wallL : wallR;
            const reachLim = d >= 0 ? reachL : reachR;
            const openPit = d >= 0 ? (A.openPitL || B.openPitL) : (A.openPitR || B.openPitR);
            best = { s: A.s + ds * t, yRoad: py, yRel: dy, d, halfW, wallLim, reachLim, openPit };
          }
        }
      }
    }
    return best;
  }

  return { queryPoint, pitBounds };
}

function advanceToRacing(world) {
  // Fast-forward grid + lights sequence cleanly so physics & AI are live
  for (let i = 0; i < 60 * 11 && world.phase !== 'racing'; i++) {
    world.step(1 / 60, { steer: 0, throttle: 0, brake: 1 });
  }
}

function placeAiCar(world, car, s, d, v) {
  const sw = world.path.wrap(s);
  const e = world.path.edge(sw);
  const barL = (e.pitWallD != null && e.pitWallD > 0) ? e.pitWallD : e.wallL;
  const barR = (e.pitWallD != null && e.pitWallD < 0) ? -e.pitWallD : e.wallR;
  const dc = clamp(d, -(barR - 1.3), barL - 1.3);
  car.s = sw;
  car.d = dc;
  car.v = v;
  car.dRate = 0;
  car.status = 'RUN';
  car.pit = null;
  car._teleported = true;
  world.ai.poseCar(car, 0);
}

// Park unused AI cars safely 500 m away so they don't interfere with single-car wall/pit scenarios
function parkAiCarsFar(world, refS) {
  const L = world.path.length;
  let k = 0;
  for (const c of world.cars) {
    if (c.isPlayer) continue;
    const sPark = world.path.wrap(refS + L * 0.45 + k * 14);
    const dPark = (k % 2 === 0 ? -1 : 1) * 2.4;
    placeAiCar(world, c, sPark, dPark, 25);
    k++;
  }
}

function clearPlayerDamageAndPlace(world, s, d, v, dh = 0) {
  const sw = world.path.wrap(s);
  world.body.damage = 0;
  world.body.place(sw, d, v, dh);
  world.body.vy = 0;
  if (world.rapier) {
    world.rapier.clearDebris();
    world.rapier.syncSpatialWindow(world.body.x, world.body.z, true);
    // Disable post-reset ghost immediately so fuzz car-to-car pileups collide solidly
    world.rapier.startPlayerResetGhost(0);
    world.body.resetGhost = false;
  }
}

function measureRoadRef(path, x, z, h, sHint) {
  const pr = path.project(x, z, sHint);
  const pt = path.at(pr.s);
  const relH = wrapAngle(h - pt.h);
  const roadPitch = -Math.atan(pt.slope || 0) * Math.cos(relH);
  const roadRoll = Math.atan(pt.slope || 0) * Math.sin(relH);
  return { pr, pt, roadPitch, roadRoll };
}

function checkNanBody(b) {
  return !(
    Number.isFinite(b.x) && Number.isFinite(b.y) && Number.isFinite(b.z) &&
    Number.isFinite(b.vx) && Number.isFinite(b.vz) &&
    Number.isFinite(b.h) && Number.isFinite(b.pitch) && Number.isFinite(b.roll) &&
    Number.isFinite(b.speed != null ? b.speed : b.v)
  );
}

await initRapier();
const circuits = ONLY_SET ? CIRCUITS.filter(c => ONLY_SET.has(c.id)) : CIRCUITS;

const summary = [];
const totals = {
  scenarios: 0,
  resets: 0,
  passThrough: 0,
  belowGround: 0,
  nanCount: 0,
  vyViol: 0,
  yViol: 0,
  tiltViol: 0,
  yawViol: 0,
  pitchRollRateViol: 0,
  energyViol: 0,
  garageBlocked: 0,
  resetFail: 0,
  peakVyRel: 0,
  peakYRel: 0,
  peakTiltRel: 0,
  peakYawRate: 0,
  peakPitchRollRate: 0,
  peakEnergyRatio: 0,
  minYRel: 0,
};

for (let ci = 0; ci < circuits.length; ci++) {
  const circ = circuits[ci];
  const t0 = performance.now();
  const rng = makePrng(20261130 + ci * 997);

  const world = createWorld({ circuitId: circ.id, mode: 'race', laps: 3, gridPos: 12, seed: 7 + ci, useRapier: true });
  const scene = new THREE.Scene();
  const track = await buildTrack(world.track.circuit, { quality: 'high', renderer: null, place: true });
  scene.add(track.group);
  const scn = track.scenery || {};
  const sky = {
    preset: scn.night ? 'night' : scn.dusk ? 'dusk' : 'partly_cloudy',
    nightFactor: scn.night ? 1 : 0,
    dusk: !!scn.dusk,
  };
  const props = await createProps({ renderer: null, scene, track, quality: 'high', sky, world });
  const nature = await createNature({ renderer: null, scene, track, quality: 'high', sky, world });
  const existingTags = new Set(world.solids.list().map(s => s.tag));
  const fb = buildSceneryFallbackSolids(scn, world.path, existingTags);
  if (fb.length) world.solids.add(fb, { tag: 'scenery_fallback' });

  advanceToRacing(world);
  const env = buildTrackEnvelope(world.path, scn);
  const L = world.path.length;
  const allSolids = world.solids.list();
  const sausageSolids = allSolids.filter(s => s.kind === 'sausage_kerb');
  const kerbSolids = allSolids.filter(s => s.kind === 'kerb');

  // Track contact events during each scenario
  let scenarioContacts = 0;
  let scenarioHardContacts = 0;
  let stepHadImpact = false;
  let scenarioHitGarage = false;
  let scenarioHitWallRibbon = false;
  let resetContacts = 0;
  let inResetCheck = false;
  const unsub = world.onContact((ev) => {
    const involvesPlayer = ev.carA === world.body.id || ev.carB === world.body.id;
    if (!involvesPlayer) return;
    if (inResetCheck) {
      if (!ev.scraping && ev.impulse > 50) resetContacts++;
      return;
    }
    scenarioContacts++;
    const pb = String(ev.partB || '');
    if (pb.startsWith('pit_garage_bay_') || pb.startsWith('pit_end_bay_')) scenarioHitGarage = true;
    if (pb.startsWith('wall_') || pb.startsWith('pit_front')) scenarioHitWallRibbon = true;
    if (!ev.scraping && ev.impulse > 300 && ev.speed > 1.0) {
      scenarioHardContacts++;
      stepHadImpact = true;
    }
  });

  const cStat = {
    id: circ.id,
    scenarios: 0,
    resets: 0,
    hits: 0,
    passThrough: 0,
    belowGround: 0,
    nanCount: 0,
    vyViol: 0,
    yViol: 0,
    tiltViol: 0,
    yawViol: 0,
    pitchRollRateViol: 0,
    energyViol: 0,
    garageBlocked: 0,
    resetFail: 0,
    peakVyRel: 0,
    peakYRel: 0,
    peakTiltRel: 0,
    peakYawRate: 0,
    peakPitchRollRate: 0,
    peakEnergyRatio: 0,
    minYRel: 0,
    violations: [],
  };

  function logViol(scenName, msg) {
    if (cStat.violations.length < 12) cStat.violations.push(`${scenName}: ${msg}`);
  }

  function runScenarioAndReset(scenName, durationSec, ctlFn, { checkAi = false, expectOpenGarage = false } = {}) {
    cStat.scenarios++;
    scenarioContacts = 0;
    scenarioHardContacts = 0;
    scenarioHitGarage = false;
    scenarioHitWallRibbon = false;
    let enteredOpenGarage = false;

    const steps = Math.round(durationSec * 60);
    let prevMaxSpd = Math.hypot(world.body.vx || 0, world.body.vz || 0);
    let maxPreImpactSpd = prevMaxSpd;
    let hadFirstImpact = false;

    let scPass = false, scBelow = false, scNan = false;
    let scVy = false, scY = false, scTilt = false, scYaw = false, scPrRate = false, scEn = false;

    for (let f = 0; f < steps; f++) {
      stepHadImpact = false;
      const preSpd = Math.hypot(world.body.vx || 0, world.body.vz || 0);
      if (checkAi) {
        for (const c of world.cars) {
          if (!c.isPlayer && c._isDynamic) {
            const sp = Math.hypot(c.vx || 0, c.vz || 0);
            if (sp > prevMaxSpd) prevMaxSpd = sp;
          }
        }
      }
      if (!hadFirstImpact && preSpd > maxPreImpactSpd) maxPreImpactSpd = preSpd;

      const ctl = typeof ctlFn === 'function' ? ctlFn(f) : ctlFn;
      try {
        world.step(1 / 60, ctl);
      } catch (err) {
        const bErr = world.body;
        const nearSolids = world.solids.list().filter(s => s.pos && Math.hypot(s.pos[0] - bErr.x, s.pos[2] - bErr.z) < 25)
          .map(s => ({ id: s.id, tag: s.tag, shape: s.shape, pos: s.pos, half: s.half, r: s.r, h: s.h, quat: s.quat }));
        console.error(`WASM/STEP PANIC on ${circ.id} ${scenName} frame=${f} body=(x:${bErr.x},y:${bErr.y},z:${bErr.z},v:${bErr.speed},h:${bErr.h},s:${bErr.s},d:${bErr.d})`);
        console.error('  nearSolids:', JSON.stringify(nearSolids.slice(0, 12)));
        throw err;
      }

      const b = world.body;
      if (checkNanBody(b)) {
        if (!scNan) { scNan = true; cStat.nanCount++; logViol(scenName, 'player NaN'); }
        break;
      }

      // Road & envelope check
      const ref = measureRoadRef(world.path, b.x, b.z, b.h, b.s);
      const q = env.queryPoint(b.x, b.y, b.z);
      const yRoad = q ? q.yRoad : ref.pt.y;
      const yRel = b.y - yRoad;
      const vyRoad = ((b.vx || 0) * ref.pt.tx + (b.vz || 0) * ref.pt.tz) * (ref.pt.slope || 0);
      const vyRel = (b.vy || 0) - vyRoad;
      const tiltRel = Math.max(Math.abs(b.pitch - ref.roadPitch), Math.abs(b.roll - ref.roadRoll));
      const yawRate = Math.abs(b.r || 0);
      const pRec = world.rapier && world.player ? world.rapier.getCarBody(world.player.id) : null;
      const pAv = pRec && pRec.rb ? pRec.rb.angvel() : null;
      const pitchRollRate = pAv ? Math.hypot(pAv.x || 0, pAv.z || 0) : 0;
      const spdXZ = Math.hypot(b.vx || 0, b.vz || 0);

      if (vyRel > cStat.peakVyRel) cStat.peakVyRel = vyRel;
      if (yRel > cStat.peakYRel) cStat.peakYRel = yRel;
      if (yRel < cStat.minYRel) cStat.minYRel = yRel;
      if (tiltRel > cStat.peakTiltRel) cStat.peakTiltRel = tiltRel;
      if (yawRate > cStat.peakYawRate) cStat.peakYawRate = yawRate;
      if (pitchRollRate > cStat.peakPitchRollRate) cStat.peakPitchRollRate = pitchRollRate;

      if (expectOpenGarage && q && q.openPit && Math.abs(q.d) > q.wallLim + 0.4) {
        enteredOpenGarage = true;
      }

      if (yRel < BOUNDS.minYRel && !scBelow) {
        scBelow = true; cStat.belowGround++;
        logViol(scenName, `belowGround yRel=${yRel.toFixed(3)}m at s=${Math.round(b.s)} d=${b.d.toFixed(1)}`);
      }
      if (q && Math.abs(q.d) > q.reachLim + BOUNDS.wallEscapeTol && !scPass) {
        scPass = true; cStat.passThrough++;
        logViol(scenName, `passThrough |d|=${Math.abs(q.d).toFixed(2)} > reachLim=${q.reachLim.toFixed(2)} (openPit=${q.openPit}) s=${Math.round(q.s)}`);
      }
      if (!q && !scPass) {
        scPass = true; cStat.passThrough++;
        logViol(scenName, `passThrough outside envelope at (${b.x.toFixed(1)},${b.y.toFixed(1)},${b.z.toFixed(1)})`);
      }
      if (vyRel > BOUNDS.maxVyRel && !scVy) {
        scVy = true; cStat.vyViol++;
        logViol(scenName, `vyRel=${vyRel.toFixed(2)} > ${BOUNDS.maxVyRel} at s=${Math.round(b.s)}`);
      }
      if (yRel > BOUNDS.maxYRel && !scY) {
        scY = true; cStat.yViol++;
        logViol(scenName, `yRel=${yRel.toFixed(3)} > ${BOUNDS.maxYRel} at s=${Math.round(b.s)}`);
      }
      if (tiltRel > BOUNDS.maxTiltRel && !scTilt) {
        scTilt = true; cStat.tiltViol++;
        logViol(scenName, `tiltRel=${tiltRel.toFixed(3)}rad > ${BOUNDS.maxTiltRel} at s=${Math.round(b.s)}`);
      }
      if (yawRate > BOUNDS.maxYawRate && !scYaw) {
        scYaw = true; cStat.yawViol++;
        logViol(scenName, `yawRate=${yawRate.toFixed(2)} > ${BOUNDS.maxYawRate} at s=${Math.round(b.s)}`);
      }
      if (pitchRollRate > BOUNDS.maxPitchRollRate && !scPrRate) {
        scPrRate = true; cStat.pitchRollRateViol++;
        logViol(scenName, `pitchRollRate=${pitchRollRate.toFixed(2)} > ${BOUNDS.maxPitchRollRate} at s=${Math.round(b.s)}`);
      }
      if (stepHadImpact) {
        hadFirstImpact = true;
        // Post-impact energy check: wall/static hit cannot launch car faster than pre-impact speed
        const refSpd = Math.max(preSpd, maxPreImpactSpd, checkAi ? prevMaxSpd : 0, 8.0);
        const ratio = spdXZ / refSpd;
        if (ratio > cStat.peakEnergyRatio) cStat.peakEnergyRatio = ratio;
        if (ratio > BOUNDS.maxEnergyRatio && !scEn) {
          scEn = true; cStat.energyViol++;
          logViol(scenName, `energyRatio=${ratio.toFixed(2)} (post=${spdXZ.toFixed(1)} pre=${refSpd.toFixed(1)})`);
        }
      }

      // Audit active dynamic AI cars during pile-ups too
      if (checkAi) {
        for (const c of world.cars) {
          if (c.isPlayer || !c._isDynamic || c.status !== 'RUN') continue;
          if (checkNanBody(c)) {
            if (!scNan) { scNan = true; cStat.nanCount++; logViol(scenName, `AI ${c.id} NaN`); }
            continue;
          }
          const qa = env.queryPoint(c.x, c.y, c.z);
          const aiYRel = qa ? qa.yRel : 0;
          if (aiYRel < cStat.minYRel) cStat.minYRel = aiYRel;
          if (aiYRel > cStat.peakYRel) cStat.peakYRel = aiYRel;
          if (aiYRel < BOUNDS.minYRel && !scBelow) {
            scBelow = true; cStat.belowGround++;
            logViol(scenName, `AI ${c.id} belowGround yRel=${aiYRel.toFixed(3)}m`);
          }
          if (qa && Math.abs(qa.d) > qa.reachLim + BOUNDS.wallEscapeTol && !scPass) {
            scPass = true; cStat.passThrough++;
            logViol(scenName, `AI ${c.id} passThrough |d|=${Math.abs(qa.d).toFixed(2)} > ${qa.reachLim.toFixed(2)}`);
          }
          if (aiYRel > BOUNDS.maxYRel && !scY) {
            scY = true; cStat.yViol++;
            logViol(scenName, `AI ${c.id} yRel=${aiYRel.toFixed(3)} > ${BOUNDS.maxYRel}`);
          }
        }
      }
    }

    if (scenarioHardContacts > 0) cStat.hits++;
    if (expectOpenGarage && (scenarioHitWallRibbon || (!enteredOpenGarage && !scenarioHitGarage))) {
      cStat.garageBlocked++;
      logViol(
        scenName,
        scenarioHitWallRibbon
          ? 'open pit garage blocked by wall ribbon / pit_front'
          : 'open pit garage never reached bay or apron equipment'
      );
    }

    // ---- Part 3: R Reset verification immediately after EVERY fuzz crash
    cStat.resets++;
    inResetCheck = true;
    resetContacts = 0;
    world.resetPlayer();

    let resetErr = null;
    const b0 = world.body;
    if (checkNanBody(b0)) {
      resetErr = 'NaN immediately after resetPlayer()';
    } else {
      const ref0 = measureRoadRef(world.path, b0.x, b0.z, b0.h, b0.s);
      const e0 = world.path.edge(ref0.pr.s);
      const barL0 = (e0.pitWallD != null && e0.pitWallD > 0) ? e0.pitWallD : e0.wallL;
      const barR0 = (e0.pitWallD != null && e0.pitWallD < 0) ? -e0.pitWallD : e0.wallR;
      const wallLim0 = ref0.pr.d >= 0 ? barL0 : barR0;
      const yErr0 = Math.abs(b0.y - ref0.pt.y);
      const tiltErr0 = Math.max(Math.abs(b0.pitch - ref0.roadPitch), Math.abs(b0.roll - ref0.roadRoll));
      const hdgErr0 = Math.abs(wrapAngle(b0.h - ref0.pt.h));
      if (Math.abs(ref0.pr.d) > Math.max(e0.halfW + 0.25, 4.0)) {
        resetErr = `off-road |d|=${Math.abs(ref0.pr.d).toFixed(2)} > halfW=${e0.halfW.toFixed(2)}`;
      } else if (Math.abs(ref0.pr.d) > wallLim0 - 0.85) {
        resetErr = `too close to wall/pitwall |d|=${Math.abs(ref0.pr.d).toFixed(2)} wallLim=${wallLim0.toFixed(2)}`;
      } else if (yErr0 > 0.05) {
        resetErr = `elevation mismatch yErr=${yErr0.toFixed(3)}m`;
      } else if (tiltErr0 > 0.09) {
        resetErr = `not upright tiltErr=${tiltErr0.toFixed(3)}rad`;
      } else if (hdgErr0 > 0.14) {
        resetErr = `misaligned heading=${hdgErr0.toFixed(3)}rad`;
      } else {
        // Must not overlap any active rival car at reset spot
        for (const o of world.cars) {
          if (o === b0 || (o.status !== 'RUN' && o.status !== 'FIN')) continue;
          if (o.pit && !o.pit.onTrack) continue;
          if (carsOverlap2D(b0, o, 0.20)) {
            resetErr = `overlaps rival ${o.id} at reset spot`;
            break;
          }
        }
      }
    }

    // Settle for 0.35 s at neutral, then pull away with gentle straight throttle for 0.45 s
    if (!resetErr) {
      for (let f = 0; f < 21; f++) {
        world.step(1 / 60, { steer: 0, throttle: 0, brake: 0.2 });
        const b = world.body;
        const pa = world.path.at(b.s);
        if (b.y - pa.y < BOUNDS.minYRel) { resetErr = `belowGround during reset settle (${(b.y - pa.y).toFixed(3)}m)`; break; }
      }
      if (!resetErr && resetContacts > 0) {
        resetErr = `${resetContacts} solid contacts during reset settle (clipped wall/prop/car)`;
      }
    }
    if (!resetErr) {
      // Pull away cleanly using autopilot steering with full throttle for 0.90 s
      for (let f = 0; f < 54; f++) {
        const ctl = world.autoControls(0.6);
        world.step(1 / 60, { steer: ctl.steer, throttle: 1.0, brake: 0 });
        const b = world.body;
        const pa = world.path.at(b.s);
        if (b.y - pa.y < BOUNDS.minYRel) { resetErr = `belowGround during reset pull-away (${(b.y - pa.y).toFixed(3)}m)`; break; }
      }
      if (!resetErr && resetContacts > 0) {
        resetErr = `${resetContacts} solid contacts during reset pull-away`;
      }
      if (!resetErr && world.body.speed < 4.5) {
        resetErr = `stuck/blocked after reset pull-away (speed=${world.body.speed.toFixed(1)}m/s)`;
      }
    }
    inResetCheck = false;

    if (resetErr) {
      cStat.resetFail++;
      logViol(`${scenName}/RESET`, resetErr);
    }
  }

  // ---- A1: 12 seeded random wall/barrier/runoff crashes up to 330 km/h (91.7 m/s)
  for (let k = 0; k < 12; k++) {
    const s = rng() * L;
    const e = world.path.edge(s);
    const barL = (e.pitWallD != null && e.pitWallD > 0) ? e.pitWallD : e.wallL;
    const barR = (e.pitWallD != null && e.pitWallD < 0) ? -e.pitWallD : e.wallR;
    const safeL = Math.max(0.5, Math.min(e.halfW - 1.1, barL - 1.4));
    const safeR = Math.max(0.5, Math.min(e.halfW - 1.1, barR - 1.4));
    const d = -safeR + rng() * (safeL + safeR);
    const side = rng() < 0.5 ? 1 : -1;
    // Guarantee full-envelope speed distribution including 330 km/h head-on & oblique strikes
    let kmh;
    if (k === 0) kmh = 330;
    else if (k < 4) kmh = 295 + rng() * 35;
    else kmh = 135 + rng() * 195;
    const v = kmh / 3.6;
    const angleDeg = k === 0 ? (58 + rng() * 24) : (16 + rng() * 68);
    const dh = side * (angleDeg * Math.PI / 180);

    parkAiCarsFar(world, s);
    clearPlayerDamageAndPlace(world, s, d, v, dh);
    runScenarioAndReset(`wall_${k}_${Math.round(kmh)}kph`, 1.4, { steer: 0, throttle: 0.4, brake: 0 });
  }

  // ---- A2: 2 high-speed sausage-kerb / kerb strikes (180..260 km/h)
  const kerbTargets = sausageSolids.length ? sausageSolids : kerbSolids;
  for (let k = 0; k < 2; k++) {
    if (kerbTargets.length) {
      const pick = kerbTargets[Math.floor(rng() * kerbTargets.length)];
      const pr = world.path.project(pick.pos[0], pick.pos[2]);
      const sStart = world.path.wrap(pr.s - 20);
      const eStart = world.path.edge(sStart);
      const dStart = clamp(pr.d * 0.65, -(eStart.halfW - 1.2), eStart.halfW - 1.2);
      const pStart = world.path.toWorld(sStart, dStart);
      const pTgt = { x: pick.pos[0], z: pick.pos[2] };
      const aimYaw = Math.atan2(pTgt.x - pStart.x, pTgt.z - pStart.z);
      const dh = clamp(wrapAngle(aimYaw - world.path.at(sStart).h), -0.5, 0.5);
      const kmh = 185 + rng() * 75;
      parkAiCarsFar(world, sStart);
      clearPlayerDamageAndPlace(world, sStart, dStart, kmh / 3.6, dh);
      runScenarioAndReset(`kerb_${k}_${Math.round(kmh)}kph`, 1.2, { steer: 0, throttle: 0.5, brake: 0 });
    }
  }

  // ---- A3: 2 high-speed oblique wall/break-away-board/barrier grazing strikes (220..310 km/h)
  for (let k = 0; k < 2; k++) {
    const s = rng() * L;
    const e = world.path.edge(s);
    const side = k === 0 ? 1 : -1;
    const barLim = side > 0
      ? ((e.pitWallD != null && e.pitWallD > 0) ? e.pitWallD : e.wallL)
      : ((e.pitWallD != null && e.pitWallD < 0) ? -e.pitWallD : e.wallR);
    const d = side * Math.max(0.5, Math.min(e.halfW - 1.0, barLim - 2.2));
    const kmh = 225 + rng() * 85;
    const dh = side * ((12 + rng() * 14) * Math.PI / 180);
    parkAiCarsFar(world, s);
    clearPlayerDamageAndPlace(world, s, d, kmh / 3.6, dh);
    runScenarioAndReset(`scrape_${k}_${Math.round(kmh)}kph`, 1.3, { steer: side * 0.25, throttle: 0.6, brake: 0 });
  }

  // ---- B: 3 Car-to-Car Multi-Car Pile-Ups (rear-ender 320 km/h, 2-wide T-bone 240 km/h, wall-pin squeeze 200 km/h)
  const aiCars = world.cars.filter(c => !c.isPlayer);
  for (let bIdx = 0; bIdx < 3; bIdx++) {
    const sBase = world.path.wrap(L * (0.18 + bIdx * 0.27) + rng() * 120);
    const eBase = world.path.edge(sBase);
    parkAiCarsFar(world, sBase);

    if (bIdx === 0) {
      // B1: 320 km/h rear-ender into a 5-car braking pack
      const packOffsets = [
        [24, -1.8, 22], [27, 1.8, 21], [34, -0.4, 20], [42, -2.0, 22], [44, 1.9, 23],
      ];
      for (let i = 0; i < packOffsets.length && i < aiCars.length; i++) {
        const [dsO, ddO, vO] = packOffsets[i];
        placeAiCar(world, aiCars[i], sBase + dsO, ddO, vO);
      }
      clearPlayerDamageAndPlace(world, sBase, -0.5, 320 / 3.6, 0);
      runScenarioAndReset('pileup_rear_320kph', 1.8, { steer: 0, throttle: 0.5, brake: 0 }, { checkAi: true });
    } else if (bIdx === 1) {
      // B2: 240 km/h oblique side-swipe into 2-wide 4-car pack
      const packOffsets = [
        [16, 1.4, 32], [20, -1.6, 31], [27, 1.8, 33], [30, -1.4, 30],
      ];
      for (let i = 0; i < packOffsets.length && i < aiCars.length; i++) {
        const [dsO, ddO, vO] = packOffsets[i];
        placeAiCar(world, aiCars[i], sBase + dsO, ddO, vO);
      }
      clearPlayerDamageAndPlace(world, sBase, -2.4, 240 / 3.6, 0.20);
      runScenarioAndReset('pileup_oblique_240kph', 1.8, { steer: 0.12, throttle: 0.4, brake: 0 }, { checkAi: true });
    } else {
      // B3: 200 km/h wall-pin squeeze against an AI car alongside near the wall
      const barL = (eBase.pitWallD != null && eBase.pitWallD > 0) ? eBase.pitWallD : eBase.wallL;
      const dWall = Math.min(eBase.halfW - 0.8, barL - 1.35);
      if (aiCars.length >= 2) {
        placeAiCar(world, aiCars[0], sBase + 6.5, dWall, 38);
        placeAiCar(world, aiCars[1], sBase + 16, dWall - 2.6, 34);
      }
      clearPlayerDamageAndPlace(world, sBase, dWall - 2.6, 200 / 3.6, 0.16);
      runScenarioAndReset('pileup_wallpin_200kph', 1.6, { steer: 0.22, throttle: 0.4, brake: 0 }, { checkAi: true });
    }
  }

  // ---- C1: High-speed pit-lane entry (250..290 km/h)
  const pit = world.path.pit;
  if (pit && pit.zoneLen > 0) {
    const sPitIn = world.path.wrap(pit.entryS + 14);
    const ePitIn = world.path.edge(sPitIn);
    const sgPit = pit.side === 'right' ? -1 : 1;
    let dPitIn = ePitIn.pitLaneD != null ? ePitIn.pitLaneD : (sgPit * (ePitIn.halfW + 3.0));
    if (ePitIn.pitWallD != null && ePitIn.pitOutD != null) {
      dPitIn = 0.5 * (ePitIn.pitWallD + ePitIn.pitOutD);
    }
    const kmhPit = 250 + rng() * 40;
    parkAiCarsFar(world, sPitIn);
    clearPlayerDamageAndPlace(world, sPitIn, dPitIn, kmhPit / 3.6, -sgPit * 0.14);
    runScenarioAndReset(`pit_entry_${Math.round(kmhPit)}kph`, 1.5, { steer: 0, throttle: 0.4, brake: 0 });
  }

  // ---- C2: High-speed crash into an OPEN pit garage bay (180..240 km/h)
  if (env.pitBounds) {
    const pb = env.pitBounds;
    const oMid = pb.openStart + (pb.openEnd - pb.openStart) * 0.42;
    const sGar = world.path.wrap(pb.entryS + oMid);
    const eGar = world.path.edge(sGar);
    const sg = pb.sign;
    const dLane = eGar.pitLaneD != null
      ? eGar.pitLaneD
      : sg * ((sg > 0 ? eGar.wallL : eGar.wallR) - 4.0);
    const kmhGar = 185 + rng() * 55;
    // Aim ~52 deg straight into the open garage bay from the pit lane
    parkAiCarsFar(world, sGar);
    clearPlayerDamageAndPlace(world, sGar, dLane, kmhGar / 3.6, sg * 0.90);
    runScenarioAndReset(`pit_garage_${Math.round(kmhGar)}kph`, 1.4, { steer: 0, throttle: 0.35, brake: 0 }, { expectOpenGarage: true });
  }

  unsub();
  cStat.ms = Math.round(performance.now() - t0);
  summary.push(cStat);

  totals.scenarios += cStat.scenarios;
  totals.resets += cStat.resets;
  totals.passThrough += cStat.passThrough;
  totals.belowGround += cStat.belowGround;
  totals.nanCount += cStat.nanCount;
  totals.vyViol += cStat.vyViol;
  totals.yViol += cStat.yViol;
  totals.tiltViol += cStat.tiltViol;
  totals.yawViol += cStat.yawViol;
  totals.pitchRollRateViol += cStat.pitchRollRateViol;
  totals.energyViol += cStat.energyViol;
  totals.garageBlocked += cStat.garageBlocked;
  totals.resetFail += cStat.resetFail;
  totals.peakVyRel = Math.max(totals.peakVyRel, cStat.peakVyRel);
  totals.peakYRel = Math.max(totals.peakYRel, cStat.peakYRel);
  totals.peakTiltRel = Math.max(totals.peakTiltRel, cStat.peakTiltRel);
  totals.peakYawRate = Math.max(totals.peakYawRate, cStat.peakYawRate);
  totals.peakPitchRollRate = Math.max(totals.peakPitchRollRate, cStat.peakPitchRollRate);
  totals.peakEnergyRatio = Math.max(totals.peakEnergyRatio, cStat.peakEnergyRatio);
  totals.minYRel = Math.min(totals.minYRel, cStat.minYRel);

  const okFlag = (
    cStat.passThrough === 0 && cStat.belowGround === 0 && cStat.nanCount === 0 &&
    cStat.vyViol === 0 && cStat.yViol === 0 && cStat.tiltViol === 0 &&
    cStat.yawViol === 0 && cStat.pitchRollRateViol === 0 && cStat.energyViol === 0 && cStat.garageBlocked === 0 &&
    cStat.resetFail === 0
  ) ? 'PASS' : 'FAIL';

  console.log(
    `${cStat.id.padEnd(14)} ${okFlag} sc=${cStat.scenarios} hit=${String(cStat.hits).padStart(2)} ` +
    `pass=${cStat.passThrough} belG=${cStat.belowGround} nan=${cStat.nanCount} ` +
    `vy=${cStat.peakVyRel.toFixed(2)} y=${cStat.peakYRel.toFixed(3)} minY=${cStat.minYRel.toFixed(3)} ` +
    `tilt=${cStat.peakTiltRel.toFixed(2)} yaw=${cStat.peakYawRate.toFixed(2)} pr=${cStat.peakPitchRollRate.toFixed(2)} en=${cStat.peakEnergyRatio.toFixed(2)} ` +
    `garBlk=${cStat.garageBlocked} rstF=${cStat.resetFail} (${cStat.ms}ms)`
  );
  if ((VERBOSE || okFlag === 'FAIL') && cStat.violations.length) {
    for (const v of cStat.violations) console.log('   !', v);
  }

  if (nature && nature.dispose) nature.dispose();
  if (props && props.dispose) props.dispose();
  track.dispose();
  world.dispose();
}

console.log('\n=== CRASH FUZZ + R-RESET TOTALS ACROSS ' + summary.length + ' CIRCUITS ===');
console.log({
  ...totals,
  peakVyRel: +totals.peakVyRel.toFixed(3),
  peakYRel: +totals.peakYRel.toFixed(3),
  minYRel: +totals.minYRel.toFixed(4),
  peakTiltRel: +totals.peakTiltRel.toFixed(3),
  peakYawRate: +totals.peakYawRate.toFixed(3),
  peakPitchRollRate: +totals.peakPitchRollRate.toFixed(3),
  peakEnergyRatio: +totals.peakEnergyRatio.toFixed(3),
});

if (
  totals.passThrough > 0 || totals.belowGround > 0 || totals.nanCount > 0 ||
  totals.vyViol > 0 || totals.yViol > 0 || totals.tiltViol > 0 ||
  totals.yawViol > 0 || totals.pitchRollRateViol > 0 || totals.energyViol > 0 || totals.garageBlocked > 0 ||
  totals.resetFail > 0
) {
  process.exitCode = 1;
}
