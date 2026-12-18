// Drive mode: the 3D view of a driving session.
//
// createDriveView(container, world, { quality, camera, teams, drivers }) -> Promise<view>
// view = { update(dt, { paused, ctl }), render(), resize(), setCamera(name), nextCamera(), camera (name), cameras,
//          setQuality(q), stats(), dispose(), renderer, scene, track, cars, player, post, weather, cockpit, toggles }
//
// Shares the 3D stage (js/race/stage.js) with watch mode: same circuit, sky, road, props, nature, lighting,
// shadows, reflections, post-processing and adaptive performance tiers. Drive mode adds world-posed physics cars,
// driver cameras (chase, cockpit, T-cam), and a close near-plane pass so the cockpit never clips centimetres from the eye.
import { retryImport } from '../retry-import.js';
import * as THREE from 'three';
import { createCar, preloadCarAssets } from '../car.js';
import { teamById, driverById } from '../data/season.js';
import { boxIndexOf } from '../scenery/teamlook.js';
import { STEP } from './world.js';
import { buildSceneryFallbackSolids } from './physics/track-solids.js'; // [physics_engineer]
import { loadVehicleAssets, createVehicle, vehicleInfo } from './vehicle.js';
import { createCarLodManager, budgetCockpitShadows } from './perf/lod.js';
import { createStage, wrapCockpitDownClamp, L_WORLD, L_NEAR, CK, FALLBACK_TIER } from '../race/stage.js';

const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const smooth = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const wrapPi = a => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
const safe = (fn, ...a) => { try { return fn && fn(...a); } catch (e) { console.warn('[drive view]', e); return undefined; } };
const nextFrame = () => new Promise(r => setTimeout(r, 0));

// Exact analytical dt-independent critically damped springs (zeta = 1, zero allocations).
// When targetVel != 0, tracks a moving target g(t) = target - targetVel * (dt - tau) with zero steady-state lag.
const makeSpring = (x = 0) => ({ x, v: 0 });
function resetSpring(s, x = 0, v = 0) { s.x = x; s.v = v; }
function stepCrit(s, target, omega, dt, targetVel = 0) {
  if (!(dt > 0)) return s.x;
  const d0 = s.x - (target - targetVel * dt);
  const v0 = s.v - targetVel;
  const ex = Math.exp(-omega * dt);
  const t1 = v0 + omega * d0;
  s.x = target + (d0 + t1 * dt) * ex;
  s.v = targetVel + (v0 - omega * t1 * dt) * ex;
  return s.x;
}
function stepCritAngle(s, target, omega, dt, targetVel = 0) {
  if (!(dt > 0)) return s.x;
  const d0 = wrapPi(s.x - (target - targetVel * dt));
  const v0 = s.v - targetVel;
  const ex = Math.exp(-omega * dt);
  const t1 = v0 + omega * d0;
  s.x = wrapPi(target + (d0 + t1 * dt) * ex);
  s.v = targetVel + (v0 - omega * t1 * dt) * ex;
  return s.x;
}

export const CAMERAS = ['chase', 'cockpit', 'tcam', 'nose'];
export const EYE = [0, 0.722, 0.205];

export async function createDriveView(container, world, opts = {}) {
  if (!container) throw new Error('createDriveView needs a container');
  const undo = [];
  let disposed = false;

  await preloadCarAssets().catch(() => {});
  const stage = await createStage(container, {
    circuit: world.track.circuit,
    teams: opts.teams || null,
    quality: opts.quality,
    rain0: world.weather.rain,
    sky: opts.sky,
    night: opts.night,
    capture: opts.capture,
    perf: opts.perf,
    perfOverlay: opts.perfOverlay,
    governor: opts.governor,
    renderScale: opts.renderScale,
    samples: opts.samples,
    shadows: opts.shadows,
    post: opts.post,
    shadowType: opts.shadowType,
    casters: opts.casters,
    look: opts.look,
    nolook: opts.nolook,
    ariaLabel: 'Driving view',
    fov: 58,
  });
  const { renderer, canvas, scene, camera, track, env, sun, scn, tunnelAt, sky, post, perf, size, buildQuality } = stage;
  const path = world.path;
  const part = async (file, make) => {
    try { const m = await retryImport(file, import.meta.url); if (!disposed) return await make(m); }
    catch (e) { console.warn('[drive view] ' + file, e); }
    return null;
  };

  // ---------------------------------------------------------------- cars
  const teamsMap = opts.teams || null;
  const driversMap = opts.drivers || null;
  const list = [];
  const modelled = opts.car !== 'old' && await loadVehicleAssets();
  for (let i = 0; i < world.cars.length; i++) {
    const w = world.cars[i], isPlayer = !!w.isPlayer;
    const team = (teamsMap && teamsMap[w.teamId]) || teamById[w.teamId];
    const driver = (driversMap && driversMap[w.id]) || driverById[w.id];
    const car = modelled
      ? createVehicle({ team, driver, quality: buildQuality, player: isPlayer, includeDriver: true, renderer })
      : createCar({ teamId: w.teamId, driverId: w.id, team, driver, quality: buildQuality === 'low' ? 'med' : buildQuality, sunShadow: !stage.initNight && buildQuality !== 'low', player: isPlayer, hero: isPlayer, drive: isPlayer });
    car.group.rotation.order = 'YXZ';
    if (opts.casters === 'track' || opts.casters === 'none') car.setSunShadow(false);
    scene.add(car.group);
    list.push({ id: w.id, teamId: w.teamId, car, isPlayer, idx: i, w, s: w.s, d: w.d, v: 0, x: w.x, y: w.y, z: w.z, h: w.h, pitch: w.pitch || 0, roll: w.roll || 0, hidden: !!w.hidden, out: !!w.out, inPit: !!w.inPit, lod: -1, sunOn: true, nearOn: false });
    if (i % 4 === 3) { await nextFrame(); if (disposed) break; }
  }
  const player = list.find(c => c.isPlayer) || list[0];
  const body = world.body;

  // Translucent personal-best ghost car for Time Trial mode
  let ghostCar = null;
  let ghostMat = null;
  if (world.mode === 'trial' && player) {
    const pTeam = (teamsMap && teamsMap[player.teamId]) || teamById[player.teamId];
    const pDrv = (driversMap && driversMap[player.id]) || driverById[player.id];
    ghostCar = createCar({ teamId: player.teamId, driverId: player.id, team: pTeam, driver: pDrv, quality: 'low', sunShadow: false, player: false, hero: false, drive: false });
    ghostMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color((pTeam && pTeam.color) || '#62e0ff').lerp(new THREE.Color('#c8f4ff'), 0.55),
      emissive: new THREE.Color('#28a8d8'),
      emissiveIntensity: 0.35,
      roughness: 0.35,
      metalness: 0.1,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });
    ghostCar.group.traverse(o => {
      if (o.isMesh) {
        o.material = ghostMat;
        o.castShadow = false;
        o.receiveShadow = false;
        o.renderOrder = 4;
      }
    });
    ghostCar.group.rotation.order = 'YXZ';
    ghostCar.group.visible = false;
    scene.add(ghostCar.group);
  }

  // ---------------------------------------------------------------- optional parts: weather, sparks, safety car, contact shadows, cockpit, fx
  const ctx = { scene, camera, renderer, path, track, scn, env, sky, world, quality: buildQuality, teams: teamsMap || {}, drivers: driversMap || {}, teamIdx: boxIndexOf, cars: list, isNight: !!stage.initNight, post, carLook: player && player.car ? player.car.look : null };
  const [weather, sparks, safetyCar] = await Promise.all([
    part('../scenery/rain.js', m => { const w = m.createWeather(ctx); ctx.weatherState = w.state; return w; }),
    part('../scenery/sparks.js', m => m.createSparks(ctx)),
    part('../scenery/safetycar.js', m => m.createSafetyCar(ctx)),
  ]);
  const makeCockpit = () => part('./cockpit/index.js', m => m.createCockpit({
    car: player.car,
    world,
    renderer,
    scene,
    quality: buildQuality,
    env,
    mirrorSize: perf ? (perf.settings.cockpitMirror && perf.settings.cockpitMirror.enabled ? perf.settings.cockpitMirror.size : 0) : FALLBACK_TIER[buildQuality].mirror,
  }));
  // createCockpit rejects when the driver or the tub could not be built; one more try, then the cockpit camera is not offered
  let cockpit = opts.cockpit === false ? null : await makeCockpit();
  if (!cockpit && opts.cockpit !== false && !disposed) cockpit = await makeCockpit();
  if (cockpit && cockpit.group) budgetCockpitShadows(cockpit.group);
  // When cockpit builds, its hero/ext driver takes over; if cockpit could not be built, keep the exterior driver visible on player car
  if (player && player.car && typeof player.car.setCockpitActive === 'function') {
    player.car.setCockpitActive(!!cockpit);
  }
  const fx = await part('./fx.js', m => m.createDriveFX({ scene, camera, renderer, world, quality: buildQuality, isNight: !!stage.initNight, list, player, track }));

  // ---------------------------------------------------------------- look layer (road, props, nature, probe, sunShadow)
  const { road, props, nature, carProbe, sunShadow } = await stage.buildLook({ world });
  ctx.hasPitKit = !!props;
  ctx.isDriveMode = true;
  const crew = await part('../race/pitcrew.js', m => m.createPitCrew(ctx));
  if (sunShadow && typeof sunShadow.addContactShadow === 'function') {
    for (let i = 0; i < list.length; i++) {
      sunShadow.addContactShadow(list[i].car.group, { yOffset: 0.016 });
    }
    if (safetyCar && safetyCar.group) {
      sunShadow.addContactShadow(safetyCar.group, { yOffset: 0.016, scaleX: 1.02, scaleZ: 0.85 });
    }
  }
  const contact = sunShadow ? null : await part('../scenery/contact.js', m => m.createContactShadows(ctx));
  // [physics_engineer] Guarantee tunnels and any scenery categories not yet emitted by props/nature are solid in Rapier
  if (world && world.solids && typeof world.solids.add === 'function') {
    const existingTags = new Set(world.solids.list().map(s => s.tag));
    const fallbackSolids = buildSceneryFallbackSolids(scn, path, existingTags);
    if (fallbackSolids.length) {
      const h = world.solids.add(fallbackSolids, { tag: 'scenery_fallback' });
      undo.push(() => h.remove());
    }
  }
  const playerCockpitDownClamp = { value: 0.0 };
  const playerCockpitDownFloor = { value: 0.05 };
  const downClampHandle = wrapCockpitDownClamp(player.car.group, playerCockpitDownClamp, playerCockpitDownFloor, {
    clone: true,
    excludeRoot: cockpit && cockpit.group ? cockpit.group : null,
  });
  undo.push(() => downClampHandle.dispose());

  // ---------------------------------------------------------------- cameras
  // a camera inside the cockpit exists only together with the driver: without the cockpit rig it is not in the list at all
  const cameraList = cockpit ? CAMERAS : CAMERAS.filter(c => c !== 'cockpit');
  let camName = cameraList.includes(opts.camera) ? opts.camera : (opts.camera === 'cockpit' ? 'tcam' : 'chase'), camCut = true;
  let free = null;
  const nearOn = () => free ? free.near !== false : camName !== 'chase';
  const toggles = { nearPass: true, mirrors: true, shake: true };
  const eye = new THREE.Object3D(); eye.name = 'anchor-eye'; eye.rotation.order = 'YXZ';
  const chassis = player.car.group.getObjectByName('chassis') || player.car.group;
  chassis.add(eye);
  const FOV_CHASE = 56, FOV_TCAM = 53, FOV_NOSE = 62, FOV_COCKPIT = CK.fov;
  const CHASE_DIST = 5.45, CHASE_UP = 1.40, CHASE_AHEAD = 3.2, CHASE_LOOK_H = 0.78;
  const JOLT_OMEGA = 28; // critically damped: peaks at 36 ms, <5% by 170 ms (< 0.25 s)
  const chase = {
    yaw: makeSpring(0), pitch: makeSpring(0), y: makeSpring(0), look: makeSpring(0),
    brakePitch: makeSpring(0), cornerRoll: makeSpring(0),
    prevH: 0, prevPitch: 0, prevY: 0, init: false,
  };
  const head = {
    x: makeSpring(0), z: makeSpring(0), pitch: makeSpring(0), roll: makeSpring(0),
    look: makeSpring(0), heave: makeSpring(0),
  };
  const jolt = {
    x: makeSpring(0), y: makeSpring(0), z: makeSpring(0),
    pitch: makeSpring(0), roll: makeSpring(0), cool: 0,
  };
  const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), m1 = new THREE.Matrix4();
  const qPrev = new THREE.Quaternion(), qCurr = new THREE.Quaternion();
  const pose = { x: 0, y: 0, z: 0, h: 0, pitch: 0, roll: 0, hDot: 0, yDot: 0, pitchDot: 0 };

  function resetCameraMotion() {
    resetSpring(head.x, 0, 0); resetSpring(head.z, 0, 0);
    resetSpring(head.pitch, 0, 0); resetSpring(head.roll, 0, 0);
    resetSpring(head.look, 0, 0); resetSpring(head.heave, 0, 0);
    resetSpring(jolt.x, 0, 0); resetSpring(jolt.y, 0, 0); resetSpring(jolt.z, 0, 0);
    resetSpring(jolt.pitch, 0, 0); resetSpring(jolt.roll, 0, 0); jolt.cool = 0;
  }

  function triggerImpactJolt(e) {
    if (!toggles.shake || !e || e.type !== 'hit' || jolt.cool > 0) return;
    const strength = e.strength || 0;
    if (strength <= 2.5) return;
    jolt.cool = 0.18;
    const k = clamp((strength - 2.5) / 22, 0.15, 1.0);
    let lx = 0, lz = -1;
    if (Number.isFinite(e.x) && Number.isFinite(e.z)) {
      const dx = e.x - body.x, dz = e.z - body.z;
      const len = Math.hypot(dx, dz);
      if (len > 1e-3) {
        const sh = Math.sin(body.h), ch = Math.cos(body.h);
        // Push camera opposite to contact vector in car-local frame (+X left, +Z forward)
        lx = -(dx * ch - dz * sh) / len;
        lz = -(dx * sh + dz * ch) / len;
      }
    }
    // Peak displacement of critically damped impulse = v0 / (e * JOLT_OMEGA) <= ~34 mm, pitch/roll <= ~1.2 deg
    jolt.x.v = clamp(jolt.x.v + lx * 2.2 * k, -2.6, 2.6);
    jolt.y.v = clamp(jolt.y.v + 0.9 * k, -1.4, 1.4);
    jolt.z.v = clamp(jolt.z.v + lz * 2.4 * k, -2.6, 2.6);
    jolt.pitch.v = clamp(jolt.pitch.v + lz * 1.1 * k, -1.6, 1.6);
    jolt.roll.v = clamp(jolt.roll.v - lx * 1.1 * k, -1.6, 1.6);
  }

  const RIVAL_BROAD_SQ = 36, RIVAL_NEAR_IN_SQ = 1.44, RIVAL_NEAR_OUT_SQ = 2.25;
  const RIVAL_BOX_HX = 1.05, RIVAL_BOX_HZ = 2.9, RIVAL_BOX_HY_MAX = 1.25;
  const NEAR_SKIP_NAME = /^(Rim_|WheelCover_|WheelNut_|BrakeDisc_|BrakeBell_|Caliper_|Upright_)/;
  function isPlayerNearSkip(o) {
    if (NEAR_SKIP_NAME.test(o.name)) return true;
    for (let p = o; p && p !== player.car.group; p = p.parent) {
      if (p.name === 'Wheel_RL' || p.name === 'Wheel_RR') return true;
    }
    return false;
  }
  function isInsideMirrorNode(o) {
    for (let p = o; p && p !== player.car.group; p = p.parent) {
      if (p.name === 'model-mirror') return true;
    }
    return false;
  }
  function isInsideCockpitGroup(o) {
    const ck = cockpit && cockpit.group;
    if (!ck) return false;
    for (let p = o; p && p !== player.car.group; p = p.parent) {
      if (p === ck) return true;
    }
    return false;
  }
  function setCarNear(c, on) {
    c.car.group.userData._nearCar = !!on;
    c.car.group.traverse(o => {
      if (o.name === 'contact-shadow' || o.userData.worldOnly) { o.layers.set(L_WORLD); return; }
      if (on) o.layers.enable(L_NEAR); else o.layers.disable(L_NEAR);
    });
  }
  let cockpitNearOnly = false, nearRivalCount = 0, playerNearMode = -1, playerNearCockpitFwd = false, cockpitLookBack = false;
  function syncCockpitLayer(nearOnly) {
    if (!cockpit || !cockpit.group || nearOnly === cockpitNearOnly) return;
    cockpitNearOnly = nearOnly;
    cockpit.group.traverse(o => {
      if (o.name === 'contact-shadow' || o.userData.worldOnly) return;
      o.layers.set(nearOnly ? L_NEAR : L_WORLD);
    });
  }
  function syncPlayerNearState(force) {
    const pitFull = !!(world.pit && world.pit.active);
    const runNear = toggles.nearPass && (nearOn() || nearRivalCount > 0);
    const wantMode = !runNear ? 0 : (nearRivalCount > 0 || pitFull ? 2 : 1);
    const wantCockpitFwd = wantMode === 1 && !free && camName === 'cockpit' && !cockpitLookBack;
    if (!force && wantMode === playerNearMode && wantCockpitFwd === playerNearCockpitFwd) { syncCockpitLayer(runNear); return; }
    playerNearMode = wantMode;
    playerNearCockpitFwd = wantCockpitFwd;
    player.car.group.traverse(o => {
      if (isInsideCockpitGroup(o)) return;
      if (o.name === 'contact-shadow' || o.userData.worldOnly || isInsideMirrorNode(o)) { o.layers.set(L_WORLD); return; }
      if (wantMode === 0) { o.layers.set(L_WORLD); return; }
      const enable = wantMode === 2 || !isPlayerNearSkip(o);
      if (o.userData.noSunShadow) {
        if (enable) o.layers.set(L_NEAR);
        else if (wantCockpitFwd) o.layers.disableAll();
        else o.layers.set(L_WORLD);
      } else {
        o.layers.enable(L_WORLD);
        if (enable) o.layers.enable(L_NEAR); else o.layers.disable(L_NEAR);
      }
    });
    cockpitNearOnly = !runNear;
    syncCockpitLayer(runNear);
  }
  function updateNearRivals(cx, cy, cz) {
    let count = 0;
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (c.isPlayer) continue;
      const g = c.car.group;
      if (!g.visible) {
        if (c.nearOn) { setCarNear(c, false); c.nearOn = false; }
        continue;
      }
      const dx = cx - g.position.x, dy = cy - g.position.y, dz = cz - g.position.z;
      if (dx * dx + dy * dy + dz * dz > RIVAL_BROAD_SQ) {
        if (c.nearOn) { setCarNear(c, false); c.nearOn = false; }
        continue;
      }
      const sh = Math.sin(c.h), ch = Math.cos(c.h);
      const lx = dx * ch - dz * sh, lz = dx * sh + dz * ch;
      const ax = lx < 0 ? -lx : lx, az = lz < 0 ? -lz : lz;
      const ox = ax > RIVAL_BOX_HX ? ax - RIVAL_BOX_HX : 0;
      const oz = az > RIVAL_BOX_HZ ? az - RIVAL_BOX_HZ : 0;
      const oy = dy < 0 ? -dy : (dy > RIVAL_BOX_HY_MAX ? dy - RIVAL_BOX_HY_MAX : 0);
      const boxDistSq = ox * ox + oy * oy + oz * oz;
      const want = c.nearOn ? boxDistSq <= RIVAL_NEAR_OUT_SQ : boxDistSq < RIVAL_NEAR_IN_SQ;
      if (want !== c.nearOn) {
        setCarNear(c, want);
        c.nearOn = want;
      }
      if (c.nearOn) count++;
    }
    nearRivalCount = count;
    syncPlayerNearState(false);
  }
  function effectiveCockpitView() {
    if (free) return free.view || 'tcam';
    return (camName === 'cockpit' && cockpitLookBack) ? 'tcam' : camName;
  }
  function applyCamera() {
    const cv = effectiveCockpitView();
    const h = player.car.helmet && player.car.helmet();
    if (h) h.visible = free ? free.helmet !== false : cv !== 'cockpit';
    playerCockpitDownClamp.value = (!free && cv === 'cockpit') ? 1.0 : 0.0;
    if (cockpit) safe(() => cockpit.setView(cv));
    syncPlayerNearState(true);
    camCut = true;
    if (perf) perf.governor.notifyTransition('camera');
  }
  function setCamera(name) { if (!cameraList.includes(name)) return camName; camName = name; applyCamera(); return camName; }
  function nextCamera() { return setCamera(cameraList[(cameraList.indexOf(camName) + 1) % cameraList.length]); }
  function setFreeCam(o) { free = o && o.pos ? Object.assign({ look: [0, 0.5, 0], fov: 50, frame: 'car' }, o) : null; applyCamera(); }

  function updateCamera(dt, ctl) {
    const g = player.car.group, sp = body.speed;
    if (free) {
      v1.fromArray(free.pos); v2.fromArray(free.look);
      if (free.frame !== 'world') { g.updateWorldMatrix(true, false); v1.applyMatrix4(g.matrixWorld); v2.applyMatrix4(g.matrixWorld); }
      camera.position.copy(v1); camera.up.set(0, 1, 0); camera.lookAt(v2); camera.fov = free.fov;
      camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
      return;
    }
    const lookX = ctl ? clamp(ctl.lookX || 0, -1, 1) : 0, back = !!(ctl && ctl.lookBack);
    if (back !== cockpitLookBack) {
      cockpitLookBack = back;
      if (camName === 'cockpit') {
        const cv = effectiveCockpitView();
        const h = player.car.helmet && player.car.helmet();
        if (h) h.visible = cv !== 'cockpit';
        playerCockpitDownClamp.value = cv === 'cockpit' ? 1.0 : 0.0;
        if (cockpit) safe(() => cockpit.setView(cv));
      }
      syncPlayerNearState(false);
    }

    // Step short critically damped impact jolt (< 0.25 s, zero noise) and physical suspension/kerb heave (mm)
    if (jolt.cool > 0) jolt.cool = Math.max(0, jolt.cool - dt);
    if (toggles.shake) {
      stepCrit(jolt.x, 0, JOLT_OMEGA, dt);
      stepCrit(jolt.y, 0, JOLT_OMEGA, dt);
      stepCrit(jolt.z, 0, JOLT_OMEGA, dt);
      stepCrit(jolt.pitch, 0, JOLT_OMEGA, dt);
      stepCrit(jolt.roll, 0, JOLT_OMEGA, dt);
    } else {
      resetSpring(jolt.x, 0, 0); resetSpring(jolt.y, 0, 0); resetSpring(jolt.z, 0, 0);
      resetSpring(jolt.pitch, 0, 0); resetSpring(jolt.roll, 0, 0);
    }

    // Physical kerb / off-track suspension heave driven strictly by track distance s (zero time noise; 0 mm on smooth track)
    let heaveTarget = 0;
    if (toggles.shake && sp > 3) {
      const surf = body.surface || 'track';
      if (body.onKerb || surf === 'kerb') {
        const kInt = clamp(body.kerbIntensity || body.rumble || 0.7, 0, 1);
        heaveTarget = Math.sin((body.s || 0) * (2 * Math.PI / 0.85)) * 0.0035 * kInt * smooth(sp / 18);
      } else if (surf !== 'track') {
        heaveTarget = Math.sin((body.s || 0) * 3.1) * 0.003 * smooth(sp / 25);
      }
    }
    const heaveY = stepCrit(head.heave, heaveTarget, 16, dt);

    const ax = clamp(body.ax || 0, -55, 25);
    const ay = clamp(body.ay || 0, -50, 50);

    if (camName === 'chase') {
      const jumped = chase.init && (Math.abs(wrapPi(pose.h - chase.prevH)) > 0.5 || Math.abs(pose.y - chase.prevY) > 2.5);
      const live = chase.init && !camCut && !jumped;
      const lookT = (back ? Math.PI : 0) + lookX * 1.1;
      const brakePitchT = toggles.shake ? clamp(-ax * 0.00012, -0.001, 0.0055) : 0; // <= 0.31 deg (< 0.5 deg)
      const cornerRollT = toggles.shake ? clamp(-ay * 0.00013, -0.0055, 0.0055) : 0; // <= 0.31 deg (< 0.5 deg)
      if (!live) {
        resetSpring(chase.yaw, pose.h, pose.hDot);
        resetSpring(chase.pitch, pose.pitch, pose.pitchDot);
        resetSpring(chase.y, pose.y, pose.yDot);
        resetSpring(chase.look, lookT, 0);
        resetSpring(chase.brakePitch, brakePitchT, 0);
        resetSpring(chase.cornerRoll, cornerRollT, 0);
      } else if (dt > 1e-6) {
        // Exact per-frame linear ramp velocity (prev -> curr over dt) keeps spring dt-invariant across uneven frame times
        const hVel = wrapPi(pose.h - chase.prevH) / dt;
        const pVel = (pose.pitch - chase.prevPitch) / dt;
        const yVel = (pose.y - chase.prevY) / dt;
        stepCritAngle(chase.yaw, pose.h, 38, dt, hVel);
        stepCrit(chase.pitch, pose.pitch, 36, dt, pVel);
        stepCrit(chase.y, pose.y, 36, dt, yVel);
        stepCrit(chase.look, lookT, 14, dt);
        stepCrit(chase.brakePitch, brakePitchT, 7, dt);
        stepCrit(chase.cornerRoll, cornerRollT, 7, dt);
      }
      chase.prevH = pose.h; chase.prevPitch = pose.pitch; chase.prevY = pose.y;
      const yawCam = chase.yaw.x + chase.look.x;
      const cp = Math.cos(chase.pitch.x), spP = Math.sin(chase.pitch.x);
      const sinY = Math.sin(yawCam), cosY = Math.cos(yawCam);
      const sinH = Math.sin(chase.yaw.x), cosH = Math.cos(chase.yaw.x);

      const jwx = cosH * jolt.x.x + sinH * jolt.z.x;
      const jwy = jolt.y.x + heaveY;
      const jwz = -sinH * jolt.x.x + cosH * jolt.z.x;

      // Position behind car along road pitch slope so uphill/downhill holds steady height above asphalt
      camera.position.set(
        pose.x - sinY * cp * CHASE_DIST + sinY * spP * CHASE_UP + jwx,
        chase.y.x + spP * CHASE_DIST + cp * CHASE_UP + jwy,
        pose.z - cosY * cp * CHASE_DIST + cosY * spP * CHASE_UP + jwz
      );
      const ahead = Math.cos(chase.look.x) * CHASE_AHEAD;
      v1.set(
        pose.x + sinH * cp * ahead + sinH * spP * CHASE_LOOK_H,
        chase.y.x - spP * ahead + cp * CHASE_LOOK_H,
        pose.z + cosH * cp * ahead + cosH * spP * CHASE_LOOK_H
      );
      camera.up.set(0, 1, 0);
      camera.lookAt(v1);
      camera.rotateX(-chase.brakePitch.x + jolt.pitch.x * 0.45);
      camera.rotateZ(chase.cornerRoll.x + jolt.roll.x * 0.45);
      camera.fov = FOV_CHASE;
      chase.init = true;
    } else {
      let anchor = eye, fov = FOV_COCKPIT;
      const pitchT = toggles.shake ? clamp(-ax * 0.00014, -0.0015, 0.0065) : 0; // <= 0.37 deg (< 0.5 deg)
      const rollT = toggles.shake ? clamp(ay * 0.00016, -0.0065, 0.0065) : 0;    // <= 0.37 deg (< 0.5 deg)
      if (camCut) {
        resetSpring(head.x, 0, 0);
        resetSpring(head.z, 0, 0);
        resetSpring(head.pitch, pitchT, 0);
        resetSpring(head.roll, rollT, 0);
        resetSpring(head.look, back ? Math.PI : lookX * 0.95, 0);
      }
      if (camName === 'cockpit') {
        const hxT = toggles.shake ? clamp(-ay * 0.00018, -0.006, 0.006) : 0;
        const hzT = toggles.shake ? clamp(-ax * 0.00015, -0.003, 0.007) : 0;
        stepCrit(head.x, hxT, 3.2, dt);
        stepCrit(head.z, hzT, 3.2, dt);
        stepCrit(head.pitch, pitchT, 3.5, dt);
        stepCrit(head.roll, rollT, 3.5, dt);
        stepCrit(head.look, lookX * 0.95, 10, dt);
        if (back) {
          // Rear-facing roll-hoop mount looking cleanly backward over the rear wing (never inside the hidden helmet)
          eye.position.set(0, 1.08 + heaveY + jolt.y.x * 0.35, -0.42);
          eye.rotation.set(-0.06 + jolt.pitch.x * 0.4, 0, jolt.roll.x * 0.4);
        } else {
          eye.position.set(
            CK.eye[0] + head.x.x + jolt.x.x * 0.35,
            CK.eye[1] + heaveY + jolt.y.x * 0.35,
            CK.eye[2] + head.z.x + jolt.z.x * 0.35
          );
          eye.rotation.set(
            CK.pitch + head.pitch.x + jolt.pitch.x * 0.5,
            Math.PI + head.look.x,
            head.roll.x + jolt.roll.x * 0.5
          );
        }
        fov = FOV_COCKPIT;
      } else if (camName === 'nose') {
        const noseAnchor = player.car.anchors.nose;
        stepCrit(head.pitch, pitchT * 0.55, 7, dt);
        stepCrit(head.roll, rollT * 0.55, 7, dt);
        stepCrit(head.look, back ? Math.PI : lookX * 0.9, 12, dt);
        const nx = noseAnchor ? noseAnchor.position.x : 0;
        const ny = noseAnchor ? noseAnchor.position.y : 0.50;
        const nz = noseAnchor ? noseAnchor.position.z : 1.95;
        const np = noseAnchor ? noseAnchor.rotation.x : -0.03;
        eye.position.set(nx + jolt.x.x * 0.25, ny + heaveY + jolt.y.x * 0.35, nz + jolt.z.x * 0.25);
        eye.rotation.set(np + head.pitch.x + jolt.pitch.x * 0.45, Math.PI + head.look.x, head.roll.x + jolt.roll.x * 0.45);
        fov = (noseAnchor && noseAnchor.userData.fov) || FOV_NOSE;
      } else {
        anchor = player.car.anchors[camName] || player.car.anchors.tcam;
        stepCrit(head.pitch, pitchT * 0.6, 7, dt);
        stepCrit(head.roll, rollT * 0.6, 7, dt);
        stepCrit(head.look, back ? Math.PI : lookX * 0.9, 12, dt);
        fov = (anchor && anchor.userData.fov) || FOV_TCAM;
      }
      anchor.updateWorldMatrix(true, false);
      m1.copy(anchor.matrixWorld);
      camera.position.setFromMatrixPosition(m1);
      camera.quaternion.setFromRotationMatrix(m1);
      if (camName !== 'cockpit' && camName !== 'nose') {
        if (Math.abs(head.look.x) > 1e-4) camera.rotateY(head.look.x);
        // Apply physical kerb heave & impact jolt in car-local vertical/axes
        camera.translateX(jolt.x.x * 0.3);
        camera.translateY(heaveY + jolt.y.x * 0.35);
        camera.rotateX(head.pitch.x + jolt.pitch.x * 0.45);
        camera.rotateZ(head.roll.x + jolt.roll.x * 0.45);
      }
      camera.fov = fov;
    }
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
  }

  // World pass + close near-plane pass (0.03 m) for player onboard and/or rivals within 1.2 m
  const nearState = { on: false };
  const nearHidden = [];
  post.draw = (sc, cam) => {
    const near = toggles.nearPass && (nearOn() || nearRivalCount > 0);
    // After clearDepth the depth texture describes the car, not the track.
    // Corner pixels cannot infer this when both sleeves fill the bottom.
    if (post.setCarMask) post.setCarMask({ nearPassMode: near });
    if (near !== (playerNearMode > 0)) syncPlayerNearState(false);
    else syncCockpitLayer(near);
    cam.layers.set(L_WORLD); cam.near = 0.5; cam.far = 9000; cam.updateProjectionMatrix();
    renderer.render(sc, cam);
    nearState.on = near;
    if (!near) return;
    const ac = renderer.autoClear, su = renderer.shadowMap.autoUpdate, fog = sc.fog;
    renderer.autoClear = false; renderer.shadowMap.autoUpdate = false; sc.fog = null;
    renderer.clearDepth();
    cam.layers.set(L_NEAR); cam.near = 0.03; cam.far = 60; cam.updateProjectionMatrix();
    nearHidden.length = 0;
    for (let i = 0; i < sc.children.length; i++) {
      const ch = sc.children[i];
      if (!ch || !ch.visible || ch.isLight) continue;
      if (ch === player.car.group || (cockpit && ch === cockpit.group)) continue;
      if (ch.userData && ch.userData._nearCar) continue;
      ch.visible = false;
      nearHidden.push(ch);
    }
    try {
      renderer.render(sc, cam);
    } finally {
      for (let i = nearHidden.length - 1; i >= 0; i--) nearHidden[i].visible = true;
      nearHidden.length = 0;
      renderer.autoClear = ac; renderer.shadowMap.autoUpdate = su; sc.fog = fog;
      cam.layers.set(L_WORLD); cam.near = 0.5; cam.far = 9000; cam.updateProjectionMatrix();
    }
  };

  // ---------------------------------------------------------------- frame & LOD
  let wetNow = 0, rainNow = 0, emaDt = 1 / 60, lastNow = 0, frameN = 0;
  const snap = { weather: { rain: 0, wetness: 0, line: 0 }, sc: null, flag: 'green' }, shot = { onboard: false, type: 'chase', t: 1 };
  function placeCars() {
    const alpha = clamp(world.alpha || 0, 0, 1);
    const invStep = 1 / STEP;
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      const w = c.w;
      c.hidden = !!w.hidden;
      c.out = !!w.out;
      c.inPit = !!w.inPit;
      const p = w._prevPose;
      let usePrev = !!p;
      if (usePrev) {
        const ddx = w.x - p.x, ddy = w.y - p.y, ddz = w.z - p.z;
        if (ddx * ddx + ddy * ddy + ddz * ddz > 225) usePrev = false; // > 15 m teleport guard
      }
      if (usePrev) {
        const dh = wrapPi(w.h - p.h);
        const dy = w.y - p.y;
        const dp = (w.pitch || 0) - p.pitch;
        c.x = p.x + (w.x - p.x) * alpha;
        c.y = p.y + dy * alpha;
        c.z = p.z + (w.z - p.z) * alpha;
        c.h = wrapPi(p.h + dh * alpha);
        c.pitch = p.pitch + dp * alpha;
        c.roll = p.roll + ((w.roll || 0) - p.roll) * alpha;
        if (c === player) {
          pose.hDot = Math.abs(dh) < 0.35 ? dh * invStep : 0;
          pose.yDot = Math.abs(dy) < 2.0 ? dy * invStep : 0;
          pose.pitchDot = Math.abs(dp) < 0.35 ? dp * invStep : 0;
        }
      } else {
        c.x = w.x; c.y = w.y; c.z = w.z; c.h = w.h;
        c.pitch = w.pitch || 0; c.roll = w.roll || 0;
        if (c === player) { pose.hDot = 0; pose.yDot = 0; pose.pitchDot = 0; }
      }
      c.s = w.s; c.d = w.d; c.v = w.isPlayer ? w.speed : w.v;
      const g = c.car.group;
      g.position.set(c.x, c.y, c.z);
      if (w.quat && (w.airborne || Math.abs(c.pitch) > 0.35 || Math.abs(c.roll) > 0.35)) {
        if (usePrev && p.hasQuat) {
          qPrev.set(p.qx, p.qy, p.qz, p.qw);
          qCurr.set(w.quat[0], w.quat[1], w.quat[2], w.quat[3]);
          g.quaternion.copy(qPrev).slerp(qCurr, alpha);
        } else {
          g.quaternion.set(w.quat[0], w.quat[1], w.quat[2], w.quat[3]);
        }
      } else {
        g.rotation.set(c.pitch, c.h, c.roll);
      }
    }
    pose.x = player.x; pose.y = player.y; pose.z = player.z;
    pose.h = player.h; pose.pitch = player.pitch; pose.roll = player.roll;
    if (ghostCar) {
      const gh = world.ghost;
      const show = !!(gh && gh.active);
      ghostCar.group.visible = show;
      if (show) {
        ghostCar.group.position.set(gh.x, gh.y, gh.z);
        ghostCar.group.rotation.set(gh.pitch || 0, gh.h || 0, gh.roll || 0);
      }
    }
  }

  const computeMaxVisible = () => {
    const pc = perf && perf.settings.carLod;
    const base = pc && pc.maxVisible != null ? pc.maxVisible : (stage.quality === 'low' ? 14 : 22);
    return stage.quality === 'low' ? base : Math.max(base, list.length);
  };
  const lodMgr = createCarLodManager({
    thresholds: perf && perf.settings.carLod ? perf.settings.carLod : { lod0: FALLBACK_TIER[stage.quality].lod0, lod1: FALLBACK_TIER[stage.quality].lod1, lod2: FALLBACK_TIER[stage.quality].lod1 * 2 },
    hysteresis: 0.12,
    maxShadowCars: perf && perf.settings.carLod && perf.settings.carLod.maxShadowCars != null ? perf.settings.carLod.maxShadowCars : (stage.quality === 'low' ? 0 : stage.quality === 'med' ? 2 : 4),
    shadowMaxLod: perf && perf.settings.carLod && perf.settings.carLod.shadowMaxLod != null ? perf.settings.carLod.shadowMaxLod : 1,
    maxVisible: computeMaxVisible(),
  });
  const lodUpdateOpts = { fovScale: 1, tunnelAt, shadowsEnabled: true, lodMul: 1, maxFar: 4500 };
  function syncLodMgr() {
    const pc = perf && perf.settings.carLod;
    lodMgr.configure({
      thresholds: pc || { lod0: FALLBACK_TIER[stage.quality].lod0, lod1: FALLBACK_TIER[stage.quality].lod1, lod2: FALLBACK_TIER[stage.quality].lod1 * 2 },
      maxShadowCars: pc && pc.maxShadowCars != null ? pc.maxShadowCars : (stage.quality === 'low' ? 0 : stage.quality === 'med' ? 2 : 4),
      shadowMaxLod: pc && pc.shadowMaxLod != null ? pc.shadowMaxLod : 1,
      maxVisible: computeMaxVisible(),
    });
  }

  stage.bindActors({
    cars: list,
    weather,
    cockpit,
    fx,
    sparks,
    contact,
    safetyCar,
    getFocusCar: () => player,
    isCockpitView: () => camName === 'cockpit',
    getCamName: () => camName,
    onTierChange: (q, _t, after) => {
      syncLodMgr();
      if (safetyCar && typeof safetyCar.setQuality === 'function') safe(() => safetyCar.setQuality(q));
      if (after) for (const c of list) c.lod = -1;
    },
  });

  const flatSpotBuf = [0, 0, 0, 0];
  const carState = { steer: 0, speed: 0, throttle: 0, brake: 0, aero: 'corner', compound: 'M', tyreWear: 0, tyreFlatSpot: null, pitVisual: null, gear: 1, flash: false, rainLight: false, wet: 0, rain: 0, damage: null, externalSuspension: false };
  function syncCarState(c, paused) {
    const w = c.w;
    const pit = world.pit || null;
    carState.steer = clamp(w.steerAngle || 0, -0.42, 0.42);
    carState.speed = c.v;
    carState.throttle = w.throttle || 0;
    carState.brake = w.brake || 0;
    carState.aero = w.aero || 'corner';
    if (w.isPlayer) {
      const pv = pit && pit.visual;
      if (pv && pv.overrideTyres) {
        carState.compound = pv.displayCompound; carState.tyreWear = pv.displayWear; carState.tyreFlatSpot = pv.displayFlatSpot;
      } else {
        carState.compound = w.tyres.compound; carState.tyreWear = w.tyres.wear;
        const ws = w.wheels;
        if (ws && ws.length >= 4) { for (let k = 0; k < 4; k++) flatSpotBuf[k] = ws[k].flatSpot || 0; carState.tyreFlatSpot = flatSpotBuf; }
        else carState.tyreFlatSpot = null;
      }
      carState.pitVisual = pv || null;
    } else {
      carState.compound = w.compound || 'M'; carState.tyreWear = w.wear != null ? w.wear : 0; carState.tyreFlatSpot = null; carState.pitVisual = null;
    }
    // Visual only. Keep both the player and rivals on the same clock as the mechanics.
    const service = crew && c.inPit ? crew.carState(c) : null;
    if (service) {
      c.car.group.position.y = c.y + service.lift;
      c.car.group.rotation.x += service.pitch;
      carState.pitVisual = service.pitVisual;
      carState.compound = service.compound;
      if (service.pitVisual.displayWear === 0) { carState.tyreWear = 0; carState.tyreFlatSpot = null; }
    }
    carState.gear = w.gear || 1;
    carState.rainLight = wetNow > 0.25;
    carState.wet = wetNow;
    carState.rain = rainNow;
    carState.signedSpeed = w.isPlayer && Number.isFinite(w.u) ? w.u : c.v;
    carState.paused = paused;
    carState.damage = w.damageState || null;
    carState.externalSuspension = !!w.isPlayer;
    c.car.setState(carState);
  }
  function dressCars(dt, paused = false) {
    const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
    const pc = perf ? perf.settings.carLod : null, lm = perf && perf.governor.effective && perf.governor.effective.lodMul || 1;
    const farDist = perf ? (perf.settings.drawDistance || (pc && pc.far) || 1500) : FALLBACK_TIER[stage.quality].far;
    const lens = Math.tan(camera.fov * Math.PI / 360) / 0.4;
    const playerPrevLod = player.lod;
    lodUpdateOpts.fovScale = lens;
    lodUpdateOpts.shadowFocus = player.car.group.position;
    lodUpdateOpts.tunnelAt = tunnelAt;
    lodUpdateOpts.shadowsEnabled = renderer.shadowMap.enabled && (!sun || sun.castShadow) && opts.casters !== 'track' && opts.casters !== 'none';
    lodUpdateOpts.lodMul = lm;
    lodUpdateOpts.maxFar = farDist * 4;
    lodMgr.update(list, cx, cy, cz, lodUpdateOpts);
    if (player.lod !== playerPrevLod) applyCamera();
    updateNearRivals(cx, cy, cz);
    for (const c of list) {
      if (c === player || !c.car.group.visible) continue;
      const dx = c.x - cx, dy = c.y - cy, dz = c.z - cz, eff = Math.sqrt(dx * dx + dy * dy + dz * dz) * lens;
      syncCarState(c, paused);
      if (eff < 420) c.car.update(dt);
    }
  }

  let lastDt = 1 / 60, lastPaused = false;
  const frameMeta = { calls: 0, triangles: 0, quality: '', renderScale: 1, pixelRatio: 1, size: [0, 0], camera: '', worldTime: 0, paused: false, lods: [0, 0, 0, 0] };

  function update(dtReal, o = {}) {
    if (disposed) return;
    const dt = clamp(dtReal == null ? 1 / 60 : dtReal, 0, 0.1), paused = !!o.paused;
    frameN++;
    placeCars();
    const ww = world.weather;
    snap.weather.rain = ww.rain; snap.weather.wetness = ww.wet; snap.weather.line = ww.line;
    snap.sc = world.sc || null;
    snap.flag = world.flag || (world.sc && world.sc.out ? world.sc.type : 'green');
    const ldt = paused ? 0 : dt;
    if (crew) safe(() => crew.update(dt, null, { driveWorld: world, driveCars: list, paused, speed: 1, camera }));
    // Update player car rig & chassis BEFORE updateCamera so onboard anchors are in exact current-frame pose
    if (player.car.group.visible) {
      syncCarState(player, paused);
      player.car.update(ldt);
    }
    updateCamera(ldt, o.ctl);
    shot.onboard = !free && camName !== 'chase'; shot.type = free ? 'free' : camName === 'chase' ? 'chase' : 'onboard'; shot.t = camCut ? 0 : 1;
    if (sky) safe(() => sky.update(ldt, camera));
    if (safetyCar) safe(() => safetyCar.update(dt, snap, { speed: 1, paused }));
    if (weather) safe(() => weather.update(dt, snap, { speed: 1, paused, camera, shot, focus: player }));
    const visRain = weather ? weather.state.rain : ww.rain;
    const visWet = weather ? weather.state.wet : ww.wet;
    const visLine = weather ? weather.state.line : (ww.line || 0);
    rainNow = visRain;
    wetNow = Math.max(visWet, visLine, visRain * 0.5);
    dressCars(ldt, paused);
    if (cockpit) safe(() => cockpit.update(ldt, { body, world, ctl: o.ctl, camera: effectiveCockpitView(), wet: wetNow, rain: visRain }));
    const nightNow = stage.nightFactor();
    if (contact) safe(() => contact.update(Math.max(renderer.shadowMap.enabled && sun && sun.castShadow ? 0 : 1, nightNow, weather ? weather.state.overcast : 0)));
    safe(() => track.setStartLights(world.phase === 'lights' || world.phase === 'grid' ? world.lights | 0 : 0));
    safe(() => track.update(dt, camera));
    // Run sun shadow frustum update AFTER track.update() and sky.update() so env.update()'s 220m legacy sun push
    // never changes the projection after selecting shadow casters.
    stage.updateSunTarget(player.car.group.position);
    if (sparks) safe(() => sparks.update(dt, { speed: 1, paused, camera }));
    if (fx) safe(() => fx.update(ldt, { camera, camName, wet: wetNow }));
    if (road) safe(() => road.update(ldt, { camera, wet: visWet, rain: visRain, line: visLine, time: world.time, night: nightNow }));
    if (props) safe(() => props.update(ldt, camera));
    if (nature) safe(() => nature.update(ldt, camera));
    if (post.setSpeed) safe(() => post.setSpeed(body.speed));
    if (post.setWet) safe(() => post.setWet(wetNow));
    if (post.setNight) safe(() => post.setNight(nightNow));
    camCut = false;
    const now = performance.now();
    if (lastNow) emaDt += (Math.min(0.25, (now - lastNow) / 1000) - emaDt) * 0.05;
    lastNow = now; lastDt = dt; lastPaused = paused;
    if (perf) perf.meter.markUpdateEnd();
  }

  const probeUpdateOpts = { dt: 1 / 60, syncMatrix: false };
  const roadMirrorLog = { active: null, offCount: 0, onCount: 0, wetFrames: 0, activeWetFrames: 0, transitions: [] };
  const cockpitMirrorLog = { active: null, offCount: 0, onCount: 0, cockpitFrames: 0, activeCockpitFrames: 0, transitions: [] };

  function logMirrorTransition(log, isOn, reason, isWetOrCockpit) {
    if (log.active === isOn) return;
    log.active = isOn;
    if (isOn) log.onCount++;
    else if (isWetOrCockpit) log.offCount++;
    if (log.transitions.length < 128) {
      log.transitions.push({
        frame: frameN,
        to: isOn,
        reason,
        wet: Math.round(snap.weather.wetness * 1000) / 1000,
        rain: Math.round(snap.weather.rain * 1000) / 1000,
        cam: camName,
        tier: stage.tier,
        shed: perf && stage.perfLive ? perf.governor.shedLevel : 0,
        budget: stage.mirrorBudget,
        paused: lastPaused,
      });
    }
  }

  function render() {
    if (disposed) return;
    if (perf) perf.meter.beginGpu();
    stage.mirrorPassOptsCockpit.frameIndex = frameN;
    stage.mirrorPassOptsRoad.frameIndex = frameN;
    stage.syncStaticMatrices();
    const prevMatrixAuto = scene.matrixWorldAutoUpdate;
    scene.updateMatrixWorld();
    camera.updateMatrixWorld(true);
    scene.matrixWorldAutoUpdate = false;
    try {
      if (carProbe && (!perf || perf.governor.shouldUpdateProbe())) {
        probeUpdateOpts.dt = lastPaused ? 0 : lastDt;
        safe(() => carProbe.update(camera, player.car.group, probeUpdateOpts));
      }
      const inCockpit = camName === 'cockpit';
      const wantCockpitMirrors = !!(cockpit && toggles.mirrors && inCockpit);
      if (wantCockpitMirrors) {
        safe(() => cockpit.renderMirrors(renderer, scene, camera, stage.mirrorPassOptsCockpit));
      } else if (cockpit && inCockpit && !toggles.mirrors && cockpit.disableMirrors) {
        safe(() => cockpit.disableMirrors('toggle-off'));
      }
      if (inCockpit && toggles.mirrors && (stage.perfLive || !perf)) {
        cockpitMirrorLog.cockpitFrames++;
        const dbg = cockpit && cockpit.mirrorDebug ? cockpit.mirrorDebug() : null;
        const cActive = !!(dbg && dbg.bound && !dbg.failed && dbg.sides && dbg.sides.length > 0 && dbg.sides.every(s => s.usingLive));
        if (cActive) cockpitMirrorLog.activeCockpitFrames++;
        logMirrorTransition(cockpitMirrorLog, cActive, cActive ? 'live' : (dbg && dbg.fallbackReason) || 'inactive', true);
      }

      if (weather && weather.renderCover && wetNow > 0.01) safe(() => weather.renderCover(renderer, scene, camera));

      const isRoadWet = wetNow > 0.015;
      const wantRoadMirror = !!(road && road.renderMirror && isRoadWet);
      if (wantRoadMirror) {
        safe(() => road.renderMirror(renderer, scene, camera, stage.mirrorPassOptsRoad));
      } else if (road && road.disableMirror) {
        safe(() => road.disableMirror());
      }
      if (stage.perfLive || !perf) {
        const rInfo = road && road.mirrorFrames ? road.mirrorFrames() : null;
        const rActive = !!(rInfo && rInfo.active);
        if (isRoadWet) {
          roadMirrorLog.wetFrames++;
          if (rActive) roadMirrorLog.activeWetFrames++;
        }
        const reason = rActive ? 'wet-live' : (!isRoadWet ? 'dry' : (!road ? 'no-road' : 'not-ready'));
        logMirrorTransition(roadMirrorLog, rActive, reason, isRoadWet);
      }

      if (!perf) { post.render(scene, camera); return; }
      post.render(scene, camera);
    } finally {
      scene.matrixWorldAutoUpdate = prevMatrixAuto;
    }
    perf.meter.endGpu();
    const ls = lodMgr.getStats();
    frameMeta.calls = post.lastCalls; frameMeta.triangles = post.lastTris; frameMeta.quality = perf.tier; frameMeta.renderScale = stage.renderScale; frameMeta.pixelRatio = size.pr; frameMeta.camera = camName; frameMeta.worldTime = world.time; frameMeta.size[0] = size.w; frameMeta.size[1] = size.h; frameMeta.paused = lastPaused; frameMeta.lods[0] = ls.lod0; frameMeta.lods[1] = ls.lod1; frameMeta.lods[2] = ls.lod2; frameMeta.lods[3] = ls.lod3;
    perf.meter.endFrame(frameMeta);
    if (stage.perfLive) perf.tickGovernor(lastDt, lastPaused, typeof document !== 'undefined' && document.hidden);
  }

  const view = {
    path, track, renderer, scene, camera3d: camera, cars: list, player, post, weather, sparks, cockpit, fx, crew, env, toggles, canvas,
    look: { sky, road, props, nature, probe: carProbe, sunShadow },
    cameras: cameraList, cockpitAvailable: !!cockpit,
    get camera() { return camName; },
    get quality() { return stage.quality; },
    update, render, resize: () => stage.resize(), setCamera, nextCamera, setFreeCam, cockpitCam: CK,
    getCamera() { return camera; }, playerGroup() { return player.car.group; },
    mirrorFrames() {
      return {
        frameN,
        mirrorBudget: stage.mirrorBudget,
        road: road && road.mirrorFrames ? road.mirrorFrames() : null,
        cockpit: cockpit && cockpit.mirrorDebug ? cockpit.mirrorDebug() : null,
        roadLog: {
          active: roadMirrorLog.active,
          offCount: roadMirrorLog.offCount,
          onCount: roadMirrorLog.onCount,
          wetFrames: roadMirrorLog.wetFrames,
          activeWetFrames: roadMirrorLog.activeWetFrames,
          transitions: roadMirrorLog.transitions.slice(),
        },
        cockpitLog: {
          active: cockpitMirrorLog.active,
          offCount: cockpitMirrorLog.offCount,
          onCount: cockpitMirrorLog.onCount,
          cockpitFrames: cockpitMirrorLog.cockpitFrames,
          activeCockpitFrames: cockpitMirrorLog.activeCockpitFrames,
          transitions: cockpitMirrorLog.transitions.slice(),
        },
      };
    },
    setQuality(q) { return stage.setQuality(q); },
    perf,
    get tier() { return stage.tier; },
    get renderScale() { return stage.renderScale; },
    event(e) {
      if (e && e.type === 'reset') { camCut = true; chase.init = false; resetCameraMotion(); }
      if (e && e.type === 'hit') { triggerImpactJolt(e); }
      if (fx) safe(() => fx.event(e));
      if (cockpit) safe(() => cockpit.event && cockpit.event(e));
    },
    stats() {
      const m = renderer.info.memory;
      return {
        fps: Math.round(1 / emaDt), frameMs: Math.round(emaDt * 10000) / 10, calls: post.lastCalls, triangles: post.lastTris, geometries: m.geometries, textures: m.textures, programs: renderer.info.programs ? renderer.info.programs.length : 0,
        tier: stage.tier, gpu: perf ? { name: perf.gpu.capabilities && perf.gpu.capabilities.renderer, source: perf.gpu.source, detected: perf.gpu.detectedTier } : null, renderScale: Math.round(stage.renderScale * 1000) / 1000, shed: perf ? perf.governor.shedLevel : 0,
        quality: stage.quality, built: buildQuality, pixelRatio: Math.round(stage.pixelRatio() * 100) / 100, size: [size.w, size.h], cars: list.length, lods: [0, 1, 2, 3].map(l => list.filter(c => c.car.group.visible && c.lod === l).length),
        camera: camName, nearPass: nearState.on, post: post.info(), weather: weather && { ...weather.stats, rain: weather.state.rain, wet: weather.state.wet, overcast: weather.state.overcast }, fx: fx && fx.stats ? fx.stats() : null,
        vehicle: vehicleInfo(), look: { sky: sky ? sky.preset || true : null, road: !!road, props: props && props.stats ? props.stats() : !!props, nature: nature && nature.stats ? nature.stats() : !!nature, probe: !!carProbe, shadow: !!sunShadow, post: post.name || null },
        track: { tris: track.stats && track.stats.triangles, buildMs: track.stats && track.stats.buildMs, place: track.place && track.place.id, night: !!stage.initNight, time: env.time },
        crew: crew ? crew.stats : null,
        cockpit: cockpit && cockpit.stats ? cockpit.stats() : null,
      };
    },
    dispose() {
      if (disposed) return; disposed = true;
      safe(() => stage.clearSharedBindings(list.map(c => c.car.group).concat(cockpit && cockpit.group ? [cockpit.group] : [])));
      for (const fn of undo.splice(0).reverse()) safe(fn);
      for (const p of [fx, crew, cockpit, sparks, weather, contact, safetyCar]) if (p) safe(() => p.dispose());
      if (ghostCar) safe(() => ghostCar.dispose());
      if (ghostMat) safe(() => ghostMat.dispose());
      for (const c of list) safe(() => c.car.dispose());
      stage.dispose();
    },
  };

  function warmCockpit() {
    if (!cockpit) return;   // nothing to warm, and the camera never goes inside without the driver
    const prevCam = camName;
    if (prevCam !== 'cockpit') { camName = 'cockpit'; applyCamera(); }
    update(0, { paused: true });
    if (cockpit && toggles.mirrors && typeof cockpit.renderMirrors === 'function') {
      safe(() => cockpit.renderMirrors(renderer, scene, camera, stage.mirrorPassOptsCockpit));
    }
    const savedFc = [], savedLods = [];
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (!c.isPlayer) {
        if (typeof c.car.setLOD === 'function') { savedLods.push(c, c.lod); c.car.setLOD(0); }
        setCarNear(c, true);
      }
      c.car.group.traverse(o => {
        if (o.isMesh) { savedFc.push(o, o.frustumCulled); o.frustumCulled = false; }
      });
    }
    player.car.group.traverse(o => {
      if (o.name === 'contact-shadow' || o.userData.worldOnly) return;
      o.layers.enable(L_NEAR);
    });
    cockpitNearOnly = false;
    syncCockpitLayer(true);
    const scGrp = safetyCar && safetyCar.group;
    const scPrevVis = scGrp ? scGrp.visible : false;
    if (scGrp) {
      scGrp.visible = true;
      scGrp.traverse(o => { if (o.isMesh) { savedFc.push(o, o.frustumCulled); o.frustumCulled = false; } });
    }
    safe(() => post.render(scene, camera));
    // Also warm T-cam once so the hero helmet & visor shader compile during warmup instead of on first camera switch
    camName = 'tcam';
    applyCamera();
    update(0, { paused: true });
    safe(() => post.render(scene, camera));
    if (scGrp) scGrp.visible = scPrevVis;
    for (let i = 0; i < savedFc.length; i += 2) savedFc[i].frustumCulled = savedFc[i + 1];
    for (let i = 0; i < savedLods.length; i += 2) if (savedLods[i + 1] >= 0) savedLods[i].car.setLOD(savedLods[i + 1]);
    for (let i = 0; i < list.length; i++) if (!list[i].isPlayer && !list[i].nearOn) setCarNear(list[i], false);
    syncPlayerNearState(true);
    if (camName !== prevCam) {   // always hand the camera back, including when the session started in the cockpit
      camName = prevCam;
      applyCamera();
      update(0, { paused: true });
      safe(() => post.render(scene, camera));
    }
  }

  applyCamera();
  update(0, {});
  if (perf) {
    perf.setScene(scene);
    if (opts.warmup !== false) {
      try { await perf.warmup({ scene, camera, post, cars: list, player, weather, road, cockpit, carProbe, warmCockpit, onProgress: opts.onProgress, isCancelled: () => disposed }); }
      catch (e) { console.warn('[drive view] warm-up', e); }
      applyCamera(); update(0, {});
    }
    stage.perfLive = true;
  }
  return view;
}

export default { createDriveView };
