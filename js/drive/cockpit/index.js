// Drive cockpit: assembles the interior of the driven car (steering wheel, driver, tub, mirrors) on the car's chassis
// group and animates it from the simulation.
//
// createCockpit({ car, world, renderer, scene, quality, env, mirrorSize }) -> Promise<{ group, update(dt, s), setView(camera),
//   renderMirrors(renderer, scene, camera), event(e), stats(), dispose() }>
// Car frame: +Z forward, +X left, +Y up (metres). The wheel sits where the car model puts it (car.steering.pos).
import { retryImport } from '../../retry-import.js';
import * as THREE from 'three';
import { createMaterials } from './materials.js';
import { createLabels, createDisplay, fontsReady } from './labels.js';
import { buildWheel } from './wheel.js';
import { brakePercent, createWheelInputs } from './instruments.js';
import { setSteeringPartner } from '../look/livery.js';
import { loadGLB, DRIVER_BODY_URL } from '../perf/loaders.js';

const DRIVER_GEAR_URL = new URL('../../../assets/models/parts/driver.glb', import.meta.url).href;

const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
// Rake of the wheel: the face leans back so it looks up at the driver's eyes (and reads from the T-cam).
export const WHEEL_TILT = 0.22;
// Steering wheel turn per unit of front wheel angle, and the most the wheel turns either way (rad).
// Ease toward 59 degrees at full lock so a crossing forearm stays below the road.
const STEER_RATIO = 7.2, WHEEL_MAX = 2.45, WHEEL_VIS = 1.05;

export async function createCockpit(o) {
  const { car, world, renderer, quality = 'high' } = o;
  // Pre-kick dynamic module loads and driver GLB fetches while fonts/materials initialize.
  const modTubP = retryImport('./tub.js', import.meta.url).catch(e => { console.warn('[drive cockpit] ./tub.js', e); return null; });
  const modCtlP = retryImport('./controls.js', import.meta.url).catch(e => { console.warn('[drive cockpit] ./controls.js', e); return null; });
  const modDrvP = retryImport('./driver.js', import.meta.url).catch(e => { console.warn('[drive cockpit] ./driver.js', e); return null; });
  loadGLB(DRIVER_BODY_URL).catch(() => {});
  loadGLB(DRIVER_GEAR_URL).catch(() => {});

  await fontsReady();
  const aniso = renderer ? Math.min(16, renderer.capabilities.getMaxAnisotropy()) : 8;
  const team = car.team || {};
  const mats = createMaterials({ quality, team, anisotropy: aniso });
  const labels = createLabels({ team, anisotropy: aniso }), display = createDisplay({ anisotropy: aniso });
  const root = new THREE.Group(); root.name = 'drive-cockpit';
  let activeCar = car;
  (activeCar.chassis || activeCar.group).add(root);

  // ---------------------------------------------------------------- wheel, tub, controls in parallel
  const [wheel, tub, controls] = await Promise.all([
    buildWheel({ mats, labels, display, quality }),
    modTubP.then(m => m ? m.buildTub({ mats, labels, quality, team, car: activeCar, renderer, mirrorSize: o.mirrorSize }) : null)
      .catch(e => { console.warn('[drive cockpit] ./tub.js', e); return null; }),
    modCtlP.then(m => m ? m.buildControls({ mats, quality }) : null)
      .catch(e => { console.warn('[drive cockpit] ./controls.js', e); return null; }),
  ]);
  const steer = new THREE.Group(); steer.name = 'drive-steer';
  steer.position.fromArray(activeCar.steering.pos); steer.rotation.order = 'XZY'; steer.rotation.x = WHEEL_TILT;
  steer.add(wheel.group); root.add(steer);
  if (tub) root.add(tub.group);
  // column, pedals, switch panels, brake-bias lever, marshalling display (car frame); the tub's stand-in block steps aside
  if (controls) { root.add(controls.group); const standIn = root.getObjectByName('Cockpit_Controls'); if (standIn) standIn.visible = false; }

  // ---------------------------------------------------------------- driver (needs steer + wheel)
  // The driver is not optional: a cockpit is never shown without him. A failed build is tried once more (the loaders
  // retry the downloads themselves); if he still cannot be built the whole cockpit is taken down and the call rejects,
  // so the views never offer a camera that looks into an empty tub.
  let modDrv = await modDrvP;
  let driver = null, driverError = null;
  for (let attempt = 0; attempt < 2 && !driver; attempt++) {
    if (!modDrv) modDrv = await retryImport('./driver.js', import.meta.url).catch(e => { driverError = e; return null; });
    if (!modDrv) continue;
    try {
      driver = await modDrv.buildDriver({ mats, labels, quality, team, car: activeCar, steer, wheel });
    } catch (e) { driverError = e; console.warn('[drive cockpit] ./driver.js', e); }
  }
  if (!driver || !tub) {
    if (root.parent) root.parent.remove(root);
    for (const part of [wheel, driver, tub, controls, mats, labels, display]) { try { if (part && part.dispose) part.dispose(); } catch (e) { /* already gone */ } }
    const what = !driver ? 'driver model' : 'cockpit model';
    throw new Error(`Download failed: ${what}${driverError && driverError.message ? ` (${driverError.message})` : ''}`);
  }
  root.add(driver.group);
  setSteeringPartner(wheel, activeCar);

  root.traverse(m => {
    if (m.isMesh && m.userData.shadow !== false) {
      const isTrans = Array.isArray(m.material)
        ? m.material.some(mt => mt && mt.transparent)
        : !!(m.material && m.material.transparent);
      m.castShadow = m.castShadow !== false && !isTrans;
      m.receiveShadow = true;
    }
  });

  // ---------------------------------------------------------------- frame
  const st = { angle: 0, t: 0, dispT: 0, view: 'chase' };
  const inputs = createWheelInputs(wheel, driver);
  const page = { speed: 0, gear: 1, gearText: 'N', rpm: 0, delta: null, cur: 0, last: null, best: null, lap: 1, laps: 0, pos: 1, ers: 0, ot: false, aero: 'corner', compound: 'S', temps: [0, 0, 0, 0], wear: [0, 0, 0, 0], fuel: 0, bias: 57, valid: true, limiter: false, mode: 'RACE', flag: null };
  const FLAG = { yellow: new THREE.Color(3.2, 2.4, 0.1), green: new THREE.Color(0.1, 3, 0.4), blue: new THREE.Color(0.2, 0.6, 4), red: new THREE.Color(3.6, 0.1, 0.08) };
  const ctlState = { angle: 0, body: null, time: 0, flag: 'green' };
  function update(dt, s) {
    const b = s.body, w = s.world; st.t += dt;
    // Hands, controls and wheel share the current physical rack. Only
    // broadcast telemetry needs an extra filter between samples.
    const target = WHEEL_VIS * Math.tanh(clamp((b.steerAngle || 0) * STEER_RATIO, -WHEEL_MAX, WHEEL_MAX) / WHEEL_VIS);
    if (b.isPlayer || !(dt > 0)) st.angle = target;
    else st.angle += (target - st.angle) * (1 - Math.exp(-dt * 26));
    steer.rotation.z = -st.angle;
    const t = w.timing;
    const grid = w.phase === 'lights' || w.phase === 'grid';
    const flag = grid || w.flag === 'red' ? 'red'
      : b.offTrack || w.flag === 'yellow' || w.flag === 'sc' || w.flag === 'vsc' ? 'yellow' : 'green';
    const neutral = !b.reverse && (b.gear === 0 || (b.speed < 0.5 && w.phase !== 'racing'));
    const gearText = b.reverse ? 'R' : neutral ? 'N' : String(b.gear);
    const bias = brakePercent(b.brakeBias);
    // The pit autopilot owns normalized RPM, not the engine's last raw sample.
    const rpm = b.inPit || b.inPitLane ? b.rpm : b.rpmRaw ?? b.rpm;
    const detail = st.view === 'cockpit' || st.view === 'tcam';
    if (detail) inputs.update(dt, s, bias, neutral);
    wheel.setLeds(rpm, { time: st.t, flag: flag === 'green' ? null : FLAG[flag], status: b.limiter || b.overtakeActive ? FLAG.yellow : b.aero === 'straight' ? FLAG.blue : null });
    st.dispT -= dt;
    if ((detail && (st.dispT <= 0 || page.gearText !== gearText || page.flag !== flag || page.limiter !== !!b.limiter)) || dt === 0) {
      st.dispT = 1 / 14;
      page.speed = b.speed; page.gear = b.gear; page.gearText = gearText; page.rpm = rpm;
      page.delta = t.best != null ? t.delta : null; page.cur = w.phase === 'racing' || w.phase === 'finished' ? t.cur : 0; page.last = t.last; page.best = t.best; page.valid = t.valid;
      page.lap = Math.max(1, t.lap + 1); page.laps = t.totalLaps; page.pos = t.pos; page.ers = b.ers; page.ot = !!b.overtakeActive; page.aero = b.aero;
      page.compound = b.tyres.compound; page.temps = b.tyres.temp; page.wear = b.tyres.wear; page.fuel = b.fuelKg; page.limiter = !!b.limiter;
      page.bias = bias; page.energy = b.energy;
      page.mode = w.mode === 'trial' || w.mode === 'quali' ? 'QUALI' : w.mode === 'practice' ? 'PRACTICE' : 'RACE';
      page.flag = flag;
      page.status = grid ? 'START' : w.flag === 'sc' ? 'SAFETY CAR' : w.flag === 'vsc' ? 'VSC' : w.flag === 'chequered' ? 'FINISH' : null;
      display.draw(page);
    }
    if (controls) { ctlState.angle = st.angle; ctlState.body = b; ctlState.time = st.t; ctlState.flag = flag; ctlState.bias = bias; controls.update(dt, ctlState); }
    if (driver) driver.update(dt, { angle: st.angle, body: b, view: st.view, time: st.t });
    if (tub && tub.update) tub.update(dt, { body: b, view: st.view, time: st.t, wet: s.wet, rain: s.rain });
  }

  function attach(nextCar, opts = {}) {
    if (!nextCar) return;
    if (nextCar !== activeCar) { inputs.reset(); st.dispT = 0; }
    activeCar = nextCar;
    setSteeringPartner(wheel, activeCar);
    const host = nextCar.chassis || nextCar.group;
    if (host && root.parent !== host) {
      if (root.parent) root.parent.remove(root);
      host.add(root);
    }
    if (nextCar.steering && nextCar.steering.pos) {
      steer.position.fromArray(nextCar.steering.pos);
    }
    const nextTeam = opts.team || nextCar.team || team;
    const nextDriver = opts.driver || nextCar.driver || null;
    if (driver && typeof driver.setTeamDriver === 'function') {
      return driver.setTeamDriver(nextTeam, nextDriver);
    }
    return Promise.resolve();
  }

  return {
    group: root, wheel, driver, tub, controls, mats, labels, display, update,
    ready: driver && driver.ready ? driver.ready : Promise.resolve(),
    attach,
    setView(name) {
      if (name !== st.view) {
        st.dispT = 0;
        if (name !== 'cockpit' && name !== 'tcam') inputs.reset();
      }
      st.view = name;
      driver.setView(name);
      tub.setView(name);
    },
    setQuality(q) { if (tub && tub.setQuality) tub.setQuality(q); },
    setMirrorBudget(level) { if (tub && tub.setMirrorBudget) tub.setMirrorBudget(level); },
    renderMirrors(rend, scene, camera, opts) { if (tub && tub.renderMirrors) tub.renderMirrors(rend, scene, camera, activeCar, opts); },
    disableMirrors(reason) { if (tub && tub.disableMirrors) tub.disableMirrors(reason); },
    mirrorDebug() { return tub && tub.mirrorDebug ? tub.mirrorDebug() : null; },
    event(e) { if (st.view === 'cockpit' || st.view === 'tcam') inputs.event(e); },
    stats() { return { wheelTris: wheel.tris, driverTris: driver ? driver.tris : 0, tubTris: tub ? tub.tris : 0, controlsTris: controls ? controls.tris : 0, textures: mats.textures.length }; },
    dispose() {
      if (root.parent) root.parent.remove(root);
      setSteeringPartner(wheel, null);
      wheel.dispose(); if (driver) driver.dispose(); if (tub) tub.dispose(); if (controls) controls.dispose();
      mats.dispose(); labels.dispose(); display.dispose();
    },
  };
}
