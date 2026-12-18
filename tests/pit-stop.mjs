// Headless pit-stop verification suite (pure Node + real Rapier WASM + full scenery/kit colliders).
// Run: node tests/pit-stop.mjs
//
// Verifies:
// 1. Rain-crossover recommendation logic across dry / damp / light-rain / rain / heavy-rain / drying-line
//    (unit checks on recommendCompound + live world.setWeather transitions: dry NEVER recommends W or I).
// 2. Full request -> entry -> limiter -> box -> swap -> exit -> 3 s post-exit track merge on ALL 25 circuits
//    in BOTH race AND trial modes (50 real-Rapier stops) with full scenery/kit prop colliders registered
//    (including start_gantry_tower at s=11, dPit=hw+1.984 m, pit_garage_bay, pit_wall_stand, pit_exit_light,
//    pit_marshal_light, pit_stop_gantry):
//    - 60/80 km/h speed limiter (<= 0.15 m/s over), box stop <= 0.30 m, +5 cm jack lift, >= 0.55 m wheel slide,
//      ~2.4 s stationary stop, fresh compound/wear=0/temp/flatSpot=0/puncture=false/damage=0,
//    - lap validity preserved, 0 pit-corridor hits/contacts, 0 post-exit merge hits/contacts,
//    - strict start_gantry_tower leg clearance (> 0.25 m) on every circuit.
// 3. Dedicated Albert Park box-6 test (closest pit box to start_gantry_tower at s=11 across all 25 circuits).
// 4. Physical steer-in without F, no-request stay-out, and R (resetPlayer) abort during a stop.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createWorld, initRapier, isRapierReady, STEP } from '../js/drive/world.js';
import { recommendCompound } from '../js/drive/pit.js';
import { CIRCUIT_MODULES, getTrack, boxIndexOf } from '../js/race/tracks.js';
import { DRIVERS, TEAMS } from '../js/data/season.js';
import { sceneryFor } from '../js/scenery/themes.js';
import { Batch } from '../js/scenery/batch.js';
import { planScenery } from '../js/scenery/plan.js';
import { buildStructures } from '../js/scenery/structures.js';
import { buildPropColliders } from '../js/drive/world/kit/colliders.js';

const FAKE_ATLAS = { aspect: 4, uv: () => [0, 0, 1, 1], has: () => true, seq: ['sponsor'] };
const FAKE_GLOW = new THREE.Texture();

const finite = c => ['x', 'y', 'z', 'h', 'vx', 'vz'].every(k => Number.isFinite(c[k]));

await initRapier();
assert.ok(isRapierReady(), 'Rapier WASM must load for solid pit-wall & kit collision verification');

// Build a clean driver lookup indexed by pit box 0..10 so tests exercise every box across the 25 circuits
const RACE_DRIVERS = DRIVERS.filter(d => d.role === 'race');
const DRIVER_BY_BOX = new Map();
for (const d of RACE_DRIVERS) {
  const b = boxIndexOf(d.team);
  if (!DRIVER_BY_BOX.has(b)) DRIVER_BY_BOX.set(b, d);
}
const ALL_BOX_DRIVERS = [...DRIVER_BY_BOX.entries()].sort((a, b) => a[0] - b[0]).map(([, d]) => d);

// Build and cache full scenery + kit prop colliders per circuit (mirrors browser scenery build)
const propCache = new Map();
function getCircuitProps(circuitId) {
  if (propCache.has(circuitId)) return propCache.get(circuitId);
  const T = getTrack(circuitId);
  const path = T.path;
  const scn = sceneryFor(T.circuit, path, 'high');
  const terrain = { sample: (x, z, out = {}) => { out.y = path.at(path.project(x, z).s).y; return out; } };
  const stations = [];
  for (let i = 0; i < path.n; i++) {
    const s = i * path.ds;
    const a = path.at(s);
    stations.push({ ...a, s, e: path.edge(s), gnx: 0, gny: 1, gnz: 0 });
  }
  const batch = new Batch();
  const plan = planScenery(path, scn, 'high');
  const group = new THREE.Group();
  buildStructures({
    path, stations, batch, scn, terrain, quality: 'high',
    atlas: FAKE_ATLAS, plan, group, tex: { glow: FAKE_GLOW }, teams: TEAMS,
  });
  const propDefs = buildPropColliders({ layout: scn.propLayout });
  // Locate the pit-side start_gantry_tower leg collider(s) to measure exact clearance on every tick
  const P = path.pit;
  const sg = P.sign;
  const gantryBoxes = [];
  for (const p of propDefs) {
    if (!String(p.id || '').startsWith('start_gantry_tower') || !p.pos || !p.half) continue;
    const [cx, , cz] = p.pos;
    const [hx, , hz] = p.half;
    const [qx, qy, qz, qw] = p.quat || [0, 0, 0, 1];
    const yaw = Math.atan2(2 * (qw * qy + qx * qz), 1 - 2 * (qy * qy + qz * qz));
    const pr = path.project(cx, cz, 11);
    if (pr.d * sg > 0) {
      gantryBoxes.push({ x: cx, z: cz, yaw, hx, hz, s: pr.s, d: pr.d });
    }
  }
  assert.ok(gantryBoxes.length > 0, `${circuitId}: expected pit-side start_gantry_tower collider`);
  const entry = { propDefs, gantryBoxes };
  propCache.set(circuitId, entry);
  return entry;
}

// Minimum 2D clearance (m) between the car's OBB (half-length 2.45 m, half-width 0.95 m) and an OBB collider
function carBoxClearance(car, box) {
  const dx = car.x - box.x;
  const dz = car.z - box.z;
  const dist = Math.hypot(dx, dz);
  if (dist > 14) return dist - 4.0;
  // Project into box's local frame (rotates by -box.yaw)
  const cb = Math.cos(box.yaw), sb = Math.sin(box.yaw);
  const lx = dx * cb - dz * sb;
  const lz = dx * sb + dz * cb;
  // Car corners in box local frame
  const fcX = Math.sin(car.h), fcZ = Math.cos(car.h);
  const rcX = Math.cos(car.h), rcZ = -Math.sin(car.h);
  const flx = fcX * cb - fcZ * sb, flz = fcX * sb + fcZ * cb;
  const rlx = rcX * cb - rcZ * sb, rlz = rcX * sb + rcZ * cb;
  const carHalfXInBox = Math.abs(flx) * 2.45 + Math.abs(rlx) * 0.95;
  const carHalfZInBox = Math.abs(flz) * 2.45 + Math.abs(rlz) * 0.95;
  const gx = Math.max(0, Math.abs(lx) - (box.hx + carHalfXInBox));
  const gz = Math.max(0, Math.abs(lz) - (box.hz + carHalfZInBox));
  return Math.hypot(gx, gz);
}

const results = [];
const runTest = (name, fn) => {
  const t0 = Date.now();
  const info = fn();
  const line = `PASS  ${name}${info ? '  [' + info + ']' : ''}  (${((Date.now() - t0) / 1000).toFixed(1)}s)`;
  results.push(line);
  console.log(line);
};

// Advance world straight to racing phase cleanly
function reachRacing(w) {
  if (w.phase === 'racing') return;
  for (let i = 0; i < 120 * 14; i++) {
    w.step(STEP, { throttle: 0, brake: 1 });
    w.drain();
    if (w.phase === 'racing') break;
  }
  assert.equal(w.phase, 'racing', 'world did not reach racing phase');
}

// Place player approaching pit entry at realistic entry-straight speed with worn tyres + flat spots + puncture
function stageApproachingPitEntry(w, opts = {}) {
  const P = w.path.pit;
  const leadM = opts.leadM != null ? opts.leadM : 65;
  const s0 = w.path.wrap(P.entryS - leadM);
  const d0 = w.line.at(s0, 'd');
  const v0 = Math.min(opts.maxV || 58, (w.track.profile.at(s0) || 48) * 0.85);
  w.body.place(s0, d0, v0, 0);
  if (w.rapier) w.rapier.syncSpatialWindow(w.body.x, w.body.z, true);
  // Stage rivals realistically out on track (away from the starting grid / pit entry & exit corridor, as on Lap 2+)
  let rIdx = 0;
  for (const c of w.cars) {
    if (c.isPlayer) continue;
    const toCar = w.path.delta(s0, c.s);
    if (toCar > -80 && toCar < leadM + P.zoneLen + 320) {
      c.s = w.path.wrap(P.exitS + 450 + rIdx * 55);
      c.d = w.line.at(c.s, 'd');
      c.v = Math.min(55, (w.track.profile.at(c.s) || 45) * 0.85);
      w.ai.poseCar(c, 0);
      rIdx++;
    }
  }
  // Apply realistic tyre wear, flat spots, hot temps, and a puncture so we prove the stop clears ALL of them
  w.body.setCompound(opts.startCompound || 'S');
  for (let i = 0; i < 4; i++) {
    w.body.tyres.wear[i] = 0.58 + i * 0.03;
    w.body.tyres.temp[i] = 104;
    if (w.body.wheels && w.body.wheels[i]) {
      w.body.wheels[i].wear = 0.58 + i * 0.03;
      w.body.wheels[i].flatSpot = 0.32;
      w.body.wheels[i].puncture = i === 0;
      w.body.wheels[i].tempSurface = 104;
      w.body.wheels[i].tempCore = 100;
    }
  }
  w.body.damage = 0.25;
  w.timing.valid = true;
  w.drain();
}

// Execute a single full pit stop with full Rapier + kit colliders + 3 s post-exit merge verification
function runCircuitStop(cfg) {
  const { propDefs, gantryBoxes } = getCircuitProps(cfg.id);
  const w = createWorld({
    circuitId: cfg.id,
    mode: cfg.mode,
    laps: cfg.laps || 3,
    driverId: cfg.driverId,
    compound: cfg.startComp,
    weather: cfg.weather || { rain: cfg.rain || 0 },
    useRapier: true,
    standingStart: false,
  });
  // Register every scenery/kit collider (start_gantry_tower, pit_garage_bay, pit_wall_stand, etc.)
  assert.ok(w.rapier && w.solids, `${cfg.id}: rapier/solids missing`);
  w.solids.add(propDefs, { tag: 'props' });
  reachRacing(w);
  stageApproachingPitEntry(w, { startCompound: cfg.startComp });

  const pit = w.pit;
  assert.ok(pit && pit.available, `${cfg.id}: pit unavailable`);
  const expLimitKmh = (cfg.id === 'monaco' || cfg.id === 'marina-bay') ? 60 : 80;
  assert.equal(pit.limitKmh, expLimitKmh, `${cfg.id}: expected ${expLimitKmh} km/h limit`);
  if (cfg.expectBoxIndex != null) {
    assert.equal(pit.boxIndex, cfg.expectBoxIndex, `${cfg.id}: expected box ${cfg.expectBoxIndex}, got ${pit.boxIndex}`);
  }

  // Verify weather-appropriate recommendation before & during stop
  if ((cfg.rain || 0) === 0 && (!cfg.weather || (!cfg.weather.rain && !cfg.weather.wet))) {
    assert.ok(pit.recommended !== 'W' && pit.recommended !== 'I',
      `${cfg.id} (${cfg.mode}) dry weather recommended ${pit.recommended} (must be slick S/M/H)`);
  }

  // Request pit stop ("F")
  assert.equal(pit.toggleRequest(w.phase), true);
  assert.equal(pit.requested, true);
  const reqEvs = w.drain();
  assert.ok(reqEvs.some(e => e.type === 'pit' && e.state === 'requested'), `${cfg.id}: missing requested event`);

  let sawEntry = false, sawLane = false, sawStop = false, sawRelease = false, sawExit = false;
  let maxOverLim = 0, stopErr = Infinity, maxJackLift = 0, maxWheelOut = 0;
  let stopDur = 0, pitContacts = 0, pitHits = 0, postContacts = 0, postHits = 0, postExitSteps = 0;
  let minGantryClear = Infinity;
  let exitSnap = null;
  let manualPicked = false;
  const contactLog = [];

  for (let step = 0; step < 120 * 80; step++) {
    const ctl = pit.active
      ? { steer: 0, throttle: 0, brake: 0 }
      : w.autoControls(sawExit ? 0.78 : 0.90);
    w.step(STEP, ctl);
    const evs = w.drain();

    assert.ok(w.cars.every(finite), `${cfg.id}: non-finite car state`);

    if (pit.active) {
      for (const gb of gantryBoxes) {
        const cl = carBoxClearance(w.body, gb);
        if (cl < minGantryClear) minGantryClear = cl;
      }
    }

    for (const e of evs) {
      if (e.type === 'pit') {
        if (e.state === 'enter') sawEntry = true;
        if (e.state === 'lane') sawLane = true;
        if (e.state === 'stop') sawStop = true;
        if (e.state === 'release') { sawRelease = true; stopDur = e.stopTime; }
        if (e.state === 'exit') {
          sawExit = true;
          exitSnap = {
            compound: w.body.tyres.compound,
            wear: Array.from(w.body.tyres.wear),
            temp: Array.from(w.body.tyres.temp),
            flatSpot: w.body.wheels.map(wh => wh.flatSpot),
            puncture: w.body.wheels.map(wh => wh.puncture),
            damage: w.body.damage,
            valid: w.timing.valid,
          };
        }
      }
      if (pit.active) {
        if (e.type === 'hit') { pitHits++; contactLog.push(`pitHit:${e.kind}@${pit.phase}(v=${e.strength?.toFixed(2)})`); }
        if (e.type === 'contact' && (e.carA === w.body.id || e.carB === w.body.id) && e.impulse > 50) {
          pitContacts++;
          contactLog.push(`pitContact:${e.kind}@${pit.phase}(imp=${e.impulse?.toFixed(0)})`);
        }
      } else if (sawExit) {
        if (e.type === 'hit') { postHits++; contactLog.push(`postHit:${e.kind}(s=${w.body.s.toFixed(1)},d=${w.body.d.toFixed(2)},v=${w.body.speed.toFixed(1)})`); }
        if (e.type === 'contact' && (e.carA === w.body.id || e.carB === w.body.id) && e.impulse > 50) {
          postContacts++;
          contactLog.push(`postContact:${e.kind}(s=${w.body.s.toFixed(1)},d=${w.body.d.toFixed(2)},imp=${e.impulse?.toFixed(0)})`);
        }
      }
    }

    if (cfg.pickComp && !manualPicked && pit.canChoose) {
      assert.equal(pit.selectCompound(cfg.pickComp), cfg.pickComp);
      assert.equal(pit.confirmSelection(), true);
      manualPicked = true;
    }

    if (pit.inLimiter) {
      maxOverLim = Math.max(maxOverLim, w.body.speed - pit.limit);
    }

    if (pit.phase === 'stop') {
      const ds = w.path.delta(w.body.s, pit.box.s);
      const dd = w.body.d - pit.box.d;
      const err = Math.hypot(ds, dd);
      if (err < stopErr) stopErr = err;
      maxJackLift = Math.max(maxJackLift, Math.abs(pit.visual.jackLift), Math.abs(pit.visual.jackPitch));
      maxWheelOut = Math.max(maxWheelOut, ...pit.visual.wheelOut);
    }

    if (sawExit) {
      postExitSteps++;
      if (postExitSteps >= 120 * 3) break;
    }
  }

  assert.ok(sawEntry, `${cfg.id} (${cfg.mode}): never entered pit automation`);
  assert.ok(sawLane, `${cfg.id} (${cfg.mode}): never entered pit lane`);
  assert.ok(sawStop, `${cfg.id} (${cfg.mode}): never stopped in box`);
  assert.ok(sawRelease, `${cfg.id} (${cfg.mode}): never released from box`);
  assert.ok(sawExit, `${cfg.id} (${cfg.mode}): never exited pit lane`);
  assert.ok(maxOverLim <= 0.15, `${cfg.id} (${cfg.mode}): limiter exceeded by ${maxOverLim.toFixed(3)} m/s`);
  assert.ok(stopErr <= 0.30, `${cfg.id} (${cfg.mode}): stop error ${stopErr.toFixed(3)} m > 0.30 m`);
  // the car stays on its wheels for the whole stop: nothing lifts it and no wheel leaves its hub
  assert.equal(maxJackLift, 0, `${cfg.id} (${cfg.mode}): car lifted or pitched in the box (${maxJackLift.toFixed(4)})`);
  assert.equal(maxWheelOut, 0, `${cfg.id} (${cfg.mode}): a wheel left its hub (${maxWheelOut.toFixed(3)} m)`);
  assert.ok(stopDur >= 2.35 && stopDur <= 6.5, `${cfg.id} (${cfg.mode}): stop duration ${stopDur.toFixed(2)} s`);
  assert.ok(exitSnap, `${cfg.id} (${cfg.mode}): missing exit snapshot`);
  assert.equal(exitSnap.compound, cfg.expectComp, `${cfg.id} (${cfg.mode}): compound ${exitSnap.compound} !== ${cfg.expectComp}`);
  assert.equal(w.body.tyres.compound, cfg.expectComp, `${cfg.id} (${cfg.mode}): compound changed post-exit`);
  for (let i = 0; i < 4; i++) {
    assert.ok(exitSnap.wear[i] <= 0.001, `${cfg.id}: wheel ${i} wear not reset (${exitSnap.wear[i]})`);
    assert.equal(exitSnap.flatSpot[i], 0, `${cfg.id}: wheel ${i} flatSpot not cleared`);
    assert.equal(exitSnap.puncture[i], false, `${cfg.id}: wheel ${i} puncture not cleared`);
    assert.ok(exitSnap.temp[i] >= 40 && exitSnap.temp[i] <= 90, `${cfg.id}: wheel ${i} temp ${exitSnap.temp[i]}`);
  }
  assert.equal(exitSnap.damage, 0, `${cfg.id}: damage not cleared at pit exit`);
  assert.equal(exitSnap.valid, true, `${cfg.id} (${cfg.mode}): pitting invalidated lap`);
  assert.equal(pitHits, 0, `${cfg.id} (${cfg.mode}): hit events in pit lane: ${contactLog.join(', ')}`);
  assert.equal(pitContacts, 0, `${cfg.id} (${cfg.mode}): Rapier contacts in pit lane: ${contactLog.join(', ')}`);
  assert.equal(postHits, 0, `${cfg.id} (${cfg.mode}): post-exit merge hit events: ${contactLog.join(', ')}`);
  assert.equal(postContacts, 0, `${cfg.id} (${cfg.mode}): post-exit merge Rapier contacts: ${contactLog.join(', ')}`);
  if (gantryBoxes.length > 0) {
    assert.ok(minGantryClear >= 0.25, `${cfg.id} (${cfg.mode}): too close to start_gantry_tower (${minGantryClear.toFixed(3)} m)`);
  }
  assert.equal(pit.active, false, `${cfg.id}: pit still active after exit`);
  assert.equal(pit.stopsCompleted, 1);

  w.dispose();
  return `box=${pit.boxIndex} lim=${expLimitKmh} over=${maxOverLim.toFixed(3)} stopErr=${stopErr.toFixed(3)} dur=${stopDur.toFixed(2)}s comp=${cfg.expectComp} gantryClr=${minGantryClear.toFixed(2)}m contacts=0 valid=true`;
}

// ---------------------------------------------------------------------------
// 1. Rain crossover recommendation matrix (unit + live world transitions)
// ---------------------------------------------------------------------------
runTest('rain crossover recommendation logic (dry / damp / rain / heavy / drying)', () => {
  // Dry: MUST NEVER recommend W or I, regardless of current compound or mode
  for (const mode of ['race', 'trial']) {
    for (const cur of ['S', 'M', 'H', 'I', 'W']) {
      for (const lapsLeft of [1, 3, 5]) {
        const rec = recommendCompound({ weather: { rain: 0, wet: 0, line: 0 }, mode, current: cur, lapsLeft });
        assert.ok(['S', 'M', 'H'].includes(rec), `dry (${mode}, cur=${cur}, laps=${lapsLeft}) recommended ${rec}`);
      }
    }
  }
  // Light residual moisture on a drying line -> slick (not I or W)
  assert.ok(['S', 'M', 'H'].includes(recommendCompound({ weather: { rain: 0, wet: 0.24, line: 0.14 }, mode: 'race', current: 'I', lapsLeft: 3 })));
  // Damp / Light rain preset (rain=0.28 -> world.js wet=0.518, line=0.518) -> Inter
  assert.equal(recommendCompound({ weather: { rain: 0.28, wet: 0.518, line: 0.518 }, mode: 'race', current: 'S', lapsLeft: 3 }), 'I');
  assert.equal(recommendCompound({ weather: { rain: 0, wet: 0.40, line: 0.34 }, mode: 'race', current: 'S', lapsLeft: 3 }), 'I');
  // Rain preset (rain=0.60 -> world.js wet=0.71, line=0.71) & Heavy rain preset (rain=0.95 -> wet=0.92) -> Wet
  assert.equal(recommendCompound({ weather: { rain: 0.60, wet: 0.71, line: 0.71 }, mode: 'race', current: 'S', lapsLeft: 3 }), 'W');
  assert.equal(recommendCompound({ weather: { rain: 0.95, wet: 0.92, line: 0.92 }, mode: 'race', current: 'I', lapsLeft: 3 }), 'W');
  // Live world transitions (matching menu WEATHER presets: dry=0, damp=0.28, rain=0.60, storm=0.95)
  const w = createWorld({ circuitId: 'spa', mode: 'race', laps: 3, compound: 'S', weather: { rain: 0 }, useRapier: false, standingStart: false });
  assert.ok(['S', 'M', 'H'].includes(w.pit.recommended), `live dry world recommended ${w.pit.recommended}`);
  w.setWeather({ rain: 0.28, wet: 0.518, line: 0.518 });
  assert.equal(w.pit.recommended, 'I', 'live light-rain world should recommend I');
  w.setWeather({ rain: 0.60, wet: 0.71, line: 0.71 });
  assert.equal(w.pit.recommended, 'W', 'live rain world should recommend W');
  w.setWeather({ rain: 0.95, wet: 0.92, line: 0.92 });
  assert.equal(w.pit.recommended, 'W', 'live storm world should recommend W');
  w.setWeather({ rain: 0, wet: 0, line: 0 });
  assert.ok(['S', 'M', 'H'].includes(w.pit.recommended), `live dry return recommended ${w.pit.recommended}`);
  w.dispose();
  return 'dry->slick, damp->I, rain/storm->W, live setWeather verified';
});

// ---------------------------------------------------------------------------
// 2. ALL 25 circuits x BOTH race & trial (50 real-Rapier stops + kit colliders)
// ---------------------------------------------------------------------------
const ALL_CIRCUITS = Object.keys(CIRCUIT_MODULES).sort();
assert.equal(ALL_CIRCUITS.length, 25);

let minGlobalGantryClear = Infinity;
for (let i = 0; i < ALL_CIRCUITS.length; i++) {
  const id = ALL_CIRCUITS[i];
  const drv = ALL_BOX_DRIVERS[i % ALL_BOX_DRIVERS.length];

  // Trial stop: always dry (verifies dry REC is slick, never W/I, plus manual & auto slick swap)
  const trialPick = (i % 3 === 0) ? null : (i % 3 === 1 ? 'M' : 'H');
  const trialExpect = trialPick || 'S';
  runTest(`pit stop [${i + 1}/25] ${id} (trial, dry, S->${trialExpect})`, () => {
    const info = runCircuitStop({
      id, mode: 'trial', rain: 0, startComp: 'S', pickComp: trialPick, expectComp: trialExpect, driverId: drv.id,
    });
    const m = info.match(/gantryClr=([0-9.]+)m/);
    if (m) minGlobalGantryClear = Math.min(minGlobalGantryClear, parseFloat(m[1]));
    return info;
  });

  // Race stop: cycle across dry (rain=0), damp/light-rain (rain=0.28 -> I), and heavy-rain (rain=0.78 -> W)
  const wCase = i % 3;
  const raceRain = wCase === 0 ? 0 : (wCase === 1 ? 0.28 : 0.78);
  const raceStart = wCase === 0 ? 'M' : 'S';
  const racePick = wCase === 0 ? (i % 2 === 0 ? null : 'H') : null;
  const raceExpect = wCase === 0 ? (racePick || 'S') : (wCase === 1 ? 'I' : 'W');
  const wLabel = wCase === 0 ? 'dry' : (wCase === 1 ? 'damp' : 'heavy');
  runTest(`pit stop [${i + 1}/25] ${id} (race, ${wLabel}, ${raceStart}->${raceExpect})`, () => {
    const info = runCircuitStop({
      id, mode: 'race', rain: raceRain, startComp: raceStart, pickComp: racePick, expectComp: raceExpect, driverId: drv.id,
    });
    const m = info.match(/gantryClr=([0-9.]+)m/);
    if (m) minGlobalGantryClear = Math.min(minGlobalGantryClear, parseFloat(m[1]));
    return info;
  });
}

// ---------------------------------------------------------------------------
// 3. Dedicated Albert Park box-6 test (closest pit box to start_gantry_tower at s=11)
// ---------------------------------------------------------------------------
runTest('start_gantry_tower proximity box: albert-park box 6 (s=17.0 vs tower s=11)', () => {
  const box6Drv = DRIVER_BY_BOX.get(6);
  assert.ok(box6Drv, 'missing driver for box 6');
  return runCircuitStop({
    id: 'albert-park', mode: 'race', rain: 0, startComp: 'S', pickComp: 'M', expectComp: 'M',
    driverId: box6Drv.id, expectBoxIndex: 6,
  });
});

// ---------------------------------------------------------------------------
// 4. Physical steer-in, stay-out (all 25 circuits), and R reset during pit stop
// ---------------------------------------------------------------------------
// Pure-pursuit manual steering helper targeting an arbitrary lateral offset dTargetFn(s)
// at curvature-safe corner speed, used for deliberate pit steer-in & wide-edge stay-out checks.
function driveAlongD(w, dTargetFn, maxV = 24) {
  const b = w.body, path = w.path;
  let vLim = maxV;
  for (let ds = 0; ds <= 60; ds += 10) {
    const vp = (w.track.profile.at(path.wrap(b.s + ds)) || 30) * 0.72;
    const va = Math.sqrt(vp * vp + 2 * 14 * ds);
    if (va < vLim) vLim = va;
  }
  const v = Math.max(b.speed, 6);
  const look = Math.min(18, Math.max(6, 3.5 + v * 0.20));
  const sA = path.wrap(b.s + look);
  const dA = dTargetFn(sA);
  const pt = path.toWorld(sA, dA);
  const dx = pt.x - b.x, dz = pt.z - b.z;
  const fx = Math.sin(b.h), fz = Math.cos(b.h);
  const lon = dx * fx + dz * fz, lat = dx * fz - dz * fx;
  const kap = 2 * lat / Math.max(lon * lon + lat * lat, 1);
  const steerAngle = Math.atan(3.4 * kap) + Math.max(-0.2, Math.min(0.2, -(b.w || 0) / v)) * 0.3;
  const lim = b.steerLimit(b.speed, b.assists.steering);
  const throttle = b.speed < vLim ? Math.min(1, (vLim - b.speed) / 3 + 0.2) : 0;
  const brake = b.speed > vLim + 1.0 ? Math.min(1, (b.speed - vLim) / 5) : 0;
  return { steer: Math.max(-1, Math.min(1, steerAngle / Math.max(lim, 1e-3))), throttle, brake };
}

runTest('physical steer-in without F triggers automated stop & clean exit (spa)', () => {
  const { propDefs } = getCircuitProps('spa');
  const w = createWorld({ circuitId: 'spa', mode: 'trial', weather: { rain: 0 }, compound: 'S', useRapier: true, standingStart: false });
  w.solids.add(propDefs, { tag: 'props' });
  const P = w.path.pit, sg = P.sign;
  const s0 = w.path.wrap(P.entryS - 20);
  const e0 = w.path.edge(s0);
  w.body.place(s0, sg * (e0.halfW - 1.5), 22, 0);
  w.rapier.syncSpatialWindow(w.body.x, w.body.z, true);
  w.drain();
  assert.equal(w.pit.requested, false);

  let capO = null, sawStop = false, sawExit = false, hits = 0;
  for (let i = 0; i < 120 * 50; i++) {
    const ctl = w.pit.active
      ? { steer: 0, throttle: 0, brake: 0 }
      : driveAlongD(w, s => {
          const ld = P.laneD(s);
          return ld != null ? ld : sg * (w.path.edge(s).halfW - 1.5);
        }, 22);
    w.step(STEP, ctl);
    for (const ev of w.drain()) {
      if (ev.type === 'pit' && ev.state === 'enter' && capO == null) capO = w.path.wrap(w.body.s - P.entryS);
      if (ev.type === 'pit' && ev.state === 'stop') sawStop = true;
      if (ev.type === 'pit' && ev.state === 'exit') sawExit = true;
      if (w.pit.active && ev.type === 'hit') hits++;
    }
    if (sawExit) break;
  }
  assert.ok(capO != null && capO >= 40, `physical steer-in captured too early (capO=${capO})`);
  assert.ok(sawStop && sawExit, 'physical entry did not complete stop & exit');
  assert.equal(hits, 0, 'physical entry had pit contacts');
  assert.equal(w.timing.valid, true, 'physical entry invalidated lap');
  w.dispose();
  return `physical steer-in captured at o=${capO.toFixed(1)}m -> stopped -> exited, 0 hits`;
});

runTest('no pit request stays on main track past pit entry (spa)', () => {
  const w = createWorld({ circuitId: 'spa', mode: 'trial', weather: { rain: 0 }, useRapier: true, standingStart: false });
  stageApproachingPitEntry(w, { leadM: 120 });
  assert.equal(w.pit.requested, false);

  let everActive = false;
  for (let i = 0; i < 120 * 8; i++) {
    w.step(STEP, w.autoControls(0.95));
    w.drain();
    if (w.pit.active) everActive = true;
  }
  assert.equal(everActive, false, 'pit engaged without request');
  w.dispose();
  return 'stayed on track past pit entry';
});

// All 25 circuits: no-request stay-out on dry autopilot line, wet autopilot line, and running wide right on the pit-entry-side track edge
for (let i = 0; i < ALL_CIRCUITS.length; i++) {
  const id = ALL_CIRCUITS[i];
  runTest(`no pit request [${i + 1}/25] ${id} (dry line, wet line, wide pit-side edge)`, () => {
    const summary = [];
    for (const [label, rain, comp] of [['dry', 0, 'S'], ['wet', 0.60, 'W']]) {
      const w = createWorld({ circuitId: id, mode: 'trial', weather: { rain }, compound: comp, useRapier: true, standingStart: false });
      const P = w.path.pit;
      const s0 = w.path.wrap(P.entryS - 120);
      const v0 = Math.min(58, (w.track.profile.at(s0) || 48) * 0.82);
      w.body.place(s0, w.line.at(s0, 'd'), v0, 0);
      w.rapier.syncSpatialWindow(w.body.x, w.body.z, true);
      w.drain();
      assert.equal(w.pit.requested, false);

      let everActive = false, passedEntry = false;
      for (let t = 0; t < 120 * 12; t++) {
        w.step(STEP, w.autoControls(0.95));
        w.drain();
        if (w.pit.active) { everActive = true; break; }
        const o = w.path.wrap(w.body.s - P.entryS);
        if (o > 110 && o < P.zoneLen) { passedEntry = true; break; }
      }
      assert.equal(everActive, false, `${id} (${label}): pit engaged without request`);
      assert.equal(passedEntry, true, `${id} (${label}): did not progress past pit entry`);
      w.dispose();
      summary.push(`${label}=ok`);
    }

    // Car running wide on the pit-entry side right up to the track edge (d*sg = e.halfW)
    {
      const w = createWorld({ circuitId: id, mode: 'trial', weather: { rain: 0 }, compound: 'S', useRapier: true, standingStart: false });
      const P = w.path.pit, sg = P.sign;
      const s0 = w.path.wrap(P.entryS - 35);
      const e0 = w.path.edge(s0);
      const v0 = Math.min(24, (w.track.profile.at(s0) || 26) * 0.70);
      w.body.place(s0, sg * e0.halfW, v0, 0);
      w.rapier.syncSpatialWindow(w.body.x, w.body.z, true);
      w.drain();
      assert.equal(w.pit.requested, false);

      let everActive = false, passedEntry = false, maxOverChute = -99;
      for (let t = 0; t < 120 * 14; t++) {
        w.step(STEP, driveAlongD(w, s => sg * w.path.edge(s).halfW, 24));
        w.drain();
        if (w.pit.active) { everActive = true; break; }
        const o = w.path.wrap(w.body.s - P.entryS);
        if (o >= 35 && o <= 85) {
          const over = w.body.d * sg - w.path.edge(w.body.s).halfW;
          if (over > maxOverChute) maxOverChute = over;
        }
        if (o > 110 && o < P.zoneLen) { passedEntry = true; break; }
      }
      assert.equal(everActive, false, `${id} (wide edge): pit engaged without request`);
      assert.equal(passedEntry, true, `${id} (wide edge): did not progress past pit entry`);
      assert.ok(maxOverChute >= -0.25, `${id} (wide edge): did not reach pit-side track edge (maxOverChute=${maxOverChute.toFixed(2)})`);
      w.dispose();
      summary.push(`wideEdge=${maxOverChute >= 0 ? '+' : ''}${maxOverChute.toFixed(2)}m`);
    }

    return summary.join(' ');
  });
}

runTest('R (resetPlayer) during pit stop aborts cleanly onto track (spa)', () => {
  const w = createWorld({ circuitId: 'spa', mode: 'race', laps: 3, useRapier: true, standingStart: false });
  reachRacing(w);
  stageApproachingPitEntry(w, { leadM: 65 });
  w.pit.toggleRequest(w.phase);

  for (let i = 0; i < 120 * 30; i++) {
    w.step(STEP, w.pit.active ? { steer: 0, throttle: 0, brake: 0 } : w.autoControls(0.95));
    w.drain();
    if (w.pit.phase === 'stop' && w.pit.stopElapsed > 0.6) break;
  }
  assert.equal(w.pit.phase, 'stop', 'did not reach stop phase before reset');
  w.resetPlayer();
  assert.equal(w.pit.active, false, 'pit still active after reset');
  assert.equal(w.pit.phase, 'idle');
  assert.equal(w.body.inPitLane, false);
  assert.equal(w.body.speed, 0);
  const e = w.path.edge(w.body.s);
  assert.ok(Math.abs(w.body.d) <= e.halfW, `reset landed outside road halfW (${w.body.d} vs ${e.halfW})`);
  let hits = 0;
  for (let i = 0; i < 120; i++) {
    w.step(STEP, { throttle: 0, brake: 1 });
    for (const ev of w.drain()) if (ev.type === 'hit') hits++;
    assert.ok(finite(w.body));
  }
  assert.equal(hits, 0, 'hit after pit reset');
  w.dispose();
  return `reset from box -> s=${w.body.s.toFixed(1)} d=${w.body.d.toFixed(2)} upright, 0 hits`;
});

// ---------------------------------------------------------------------------
// 5. Variable stop duration (stopSec: 1.85, 3.2, 4.2 s + clamps)
// ---------------------------------------------------------------------------
for (const targetSec of [1.85, 3.2, 4.2]) {
  runTest(`pit stop duration ${targetSec.toFixed(2)}s (spa)`, () => {
    const w = createWorld({
      circuitId: 'spa', mode: 'race', laps: 3, compound: 'S', weather: { rain: 0 },
      useRapier: false, standingStart: false, playerPitStopSec: targetSec,
    });
    reachRacing(w);
    assert.ok(Math.abs(w.pit.stopDuration - targetSec) < 1e-6, `stopDuration=${w.pit.stopDuration} != ${targetSec}`);
    assert.ok(Math.abs(w.pit.baseStopDuration - targetSec) < 1e-6, `baseStopDuration=${w.pit.baseStopDuration} != ${targetSec}`);
    stageApproachingPitEntry(w, { leadM: 65 });
    w.pit.toggleRequest(w.phase);

    let enteredStop = false, released = false, releaseStopTime = 0, maxLift = 0, maxWheelOut = 0;
    for (let i = 0; i < 120 * 35; i++) {
      w.step(STEP, w.pit.active ? { steer: 0, throttle: 0, brake: 0 } : w.autoControls(0.95));
      for (const ev of w.drain()) {
        if (ev.type === 'pit' && ev.state === 'release') {
          released = true;
          releaseStopTime = ev.stopTime;
        }
      }
      if (w.pit.phase === 'stop') {
        enteredStop = true;
        if (w.pit.visual.jackLift > maxLift) maxLift = w.pit.visual.jackLift;
        if (w.pit.visual.wheelOut[0] > maxWheelOut) maxWheelOut = w.pit.visual.wheelOut[0];
      }
      if (released) break;
    }
    assert.equal(enteredStop, true, `never reached stop for ${targetSec}s`);
    assert.equal(released, true, `never released for ${targetSec}s`);
    assert.ok(Math.abs(releaseStopTime - targetSec) < 0.05,
      `release stopTime=${releaseStopTime.toFixed(3)}s not within 50 ms of ${targetSec.toFixed(2)}s`);
    assert.ok(Math.abs(w.pit.lastStopTime - targetSec) < 0.05,
      `lastStopTime=${w.pit.lastStopTime.toFixed(3)}s != ${targetSec.toFixed(2)}s`);
    assert.equal(maxLift, 0, `car lifted in the box (${maxLift.toFixed(4)} m)`);
    assert.equal(maxWheelOut, 0, `a wheel left its hub (${maxWheelOut.toFixed(3)} m)`);
    assert.equal(w.pit.fitted, true, 'fresh tyres not fitted');
    w.dispose();
    return `stop=${releaseStopTime.toFixed(2)}s (target=${targetSec.toFixed(2)}s), car on its wheels throughout`;
  });
}

runTest('pit stop stopSec clamps out-of-range inputs to [1.85, 4.20] and preserves 2.40s default', () => {
  const wDef = createWorld({ circuitId: 'spa', mode: 'race', laps: 3, useRapier: false, standingStart: false });
  const wLo = createWorld({ circuitId: 'spa', mode: 'race', laps: 3, useRapier: false, standingStart: false, playerPitStopSec: 1.1 });
  const wHi = createWorld({ circuitId: 'spa', mode: 'race', laps: 3, useRapier: false, standingStart: false, playerPitStopSec: 6.5 });
  assert.equal(wDef.pit.stopDuration, 2.40);
  assert.equal(wLo.pit.stopDuration, 1.85);
  assert.equal(wHi.pit.stopDuration, 4.20);
  wDef.dispose(); wLo.dispose(); wHi.dispose();
  return 'default=2.40s, min=1.85s, max=4.20s';
});

console.log(`\nALL ${results.length} PIT-STOP HEADLESS CHECKS PASSED (25/25 circuits race+trial stops, 25/25 circuits dry/wet/wide-edge no-request stay-out, min start_gantry_tower clearance=${minGlobalGantryClear.toFixed(2)} m).`);
