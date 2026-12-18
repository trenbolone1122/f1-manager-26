// Drive & Manager shared modelled CAD car factory.
// Loads the CAD car parts (assets/models/parts/*.glb), builds one prototype and hands out per-car
// instances with the unified interface used by Drive, Watched Race, Showroom, and Livery Editor:
// { group, chassis, anchors, setState, update, setLOD, setSunShadow, setLivery, setCockpitActive,
//   setCompound, setTyreWear, setDamage, helmet, steering, dispose }.
//
// Car frame: +Z forward, +X left, +Y up, origin on the ground under the middle of the wheelbase.
// Rig in the files: Wheel_FL/FR/RL/RR (hub, steers about Y at the front) with a child Spin_xx (turns about X),
// FlapFront_L/R and FlapRear (active aero, turn about their local X), Light_Rain, BrakeDisc_xx, MirrorGlass_L/R.
import { retryImport } from '../retry-import.js';
import * as THREE from 'three';
import { teamById, driverById } from '../data/season.js';
import { ackermannOffset } from './steering-geometry.js';
// [perf-lod] multi-LOD car loader, rig sync, silhouette shadow tagging & AI helmet
import { loadCarLodPrototypes, tagSilhouetteShadows, extractCarRig, createCarLodController } from './perf/lod.js';
import { createGLTFLoader, loadGLB, initKTX2Support } from './perf/loaders.js';
// [driver] shared multi-LOD static exterior driver (LOD0/LOD1/LOD2) for rival & showroom cars
import { loadExteriorDriverAssets, createRivalDriverSlots } from './cockpit/driver.js';

const BASE = new URL('../../assets/models/', import.meta.url).href;
// car_body.glb is the whole car in one surface (body, wings, floor, halo, suspension arms, lights, mirror glass, cockpit
// shell); car_wheels.glb carries the four wheel assemblies with their rig
const PARTS = ['parts/car_body.glb', 'parts/car_wheels.glb'];
const CORNERS = ['FL', 'FR', 'RL', 'RR'];
export const VEHICLE_DIMS = { length: 5.45, width: 1.90, wheelbase: 3.4, track: 1.527, trackRear: 1.45542, height: 1.05, wheelRadiusFront: 0.3595, wheelRadiusRear: 0.3595 };
const STEER_POS = [0, 0.602, 0.632], HELMET_POS = [0, 0.700, 0.12];
// active aero: how far the flaps open on the straights (rad about their pivot)
const FLAP_FRONT = -0.30, FLAP_REAR = -0.52;

let proto = null, protoPromise = null, fullLodPromise = null, lookModule = null, liveryModule = null;
let loadedMode = null;

/** Synchronous check: true once the CAD car prototype is loaded and ready to instantiate. */
export function isVehicleReady() { return !!proto; }

/**
 * Loads the CAD car files once.
 * mode: 'showroom' loads only LOD0 + LOD1 car & exterior driver (no race-world assets);
 * mode: 'full' loads all LOD0–LOD3 prototypes (upgrading cleanly if 'showroom' ran first).
 */
export function loadVehicleAssets(opts = {}) {
  const mode = (opts && opts.mode === 'showroom') ? 'showroom' : 'full';
  if (opts && opts.renderer) {
    try { initKTX2Support(opts.renderer); } catch (_) {}
  }
  if (proto) {
    if (mode === 'full' && loadedMode !== 'full') {
      return ensureFullLods();
    }
    return Promise.resolve(true);
  }
  if (protoPromise) {
    return protoPromise.then(ok => {
      if (!ok) return false;
      if (mode === 'full' && loadedMode !== 'full') return ensureFullLods();
      return true;
    });
  }
  protoPromise = (async () => {
    const loader = createGLTFLoader();
    // [livery] load livery module and begin preloading sponsor/helmet assets in parallel with GLBs
    try { liveryModule = await retryImport('./look/livery.js', import.meta.url); liveryModule.preloadAllLiveryAssets && liveryModule.preloadAllLiveryAssets(); } catch (e) { liveryModule = null; }
    const root = new THREE.Group(); root.name = 'f1car-proto';
    const loaded = [];
    // [perf-lod] track per-stem LOD0 scenes so per-file _lod1/_lod2 fall back cleanly per stem
    const lod0Parts = {};
    {
      const files = await Promise.all(PARTS.map(p => loadGLB(BASE + p).catch(e => { console.warn('[drive vehicle] ' + p, e); return null; })));
      if (!files[0]) return false;
      files.forEach((g, k) => { if (g) { root.add(g.scene); loaded.push(PARTS[k]); lod0Parts[PARTS[k].replace(/^parts\/|\.glb$/g, '')] = g.scene; } });
    }
    let tris = 0;
    root.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; const g = o.geometry; tris += (g.index ? g.index.count : g.attributes.position.count) / 3; } });
    // [livery] prepare uv2 livery coordinates and conformal race-number patches once on LOD0 prototype
    if (liveryModule && liveryModule.prepareLiveryGeometry) liveryModule.prepareLiveryGeometry(root);
    tagSilhouetteShadows(root);
    try { lookModule = await retryImport('./look/materials.js', import.meta.url); } catch (e) { lookModule = null; }

    // Load LODs & static exterior driver pack in parallel
    const prepareLivery = liveryModule && liveryModule.prepareLiveryGeometry ? liveryModule.prepareLiveryGeometry : null;
    const [lods, extDriverPack] = await Promise.all([
      loadCarLodPrototypes({
        baseUrl: BASE, loader, preferOptLod0: true, lod0Parts,
        maxLod: mode === 'showroom' ? 1 : 3,
        prepareLivery,
      }).catch(() => null),
      loadExteriorDriverAssets().catch(() => null),
    ]);
    proto = {
      root, loaded, lod0Parts, tris: Math.round(tris),
      wheels: CORNERS.every(c => root.getObjectByName('Wheel_' + c)),
      lods, hasRivalDriver: !!extDriverPack,
    };
    loadedMode = mode;
    return true;
  })().catch(e => { console.warn('[drive vehicle] not available:', e); protoPromise = null; return false; });
  return protoPromise;
}

function ensureFullLods() {
  if (!proto) return loadVehicleAssets({ mode: 'full' });
  if (loadedMode === 'full') return Promise.resolve(true);
  if (fullLodPromise) return fullLodPromise;
  fullLodPromise = (async () => {
    const loader = createGLTFLoader();
    const prepareLivery = liveryModule && liveryModule.prepareLiveryGeometry ? liveryModule.prepareLiveryGeometry : null;
    const lods = await loadCarLodPrototypes({
      baseUrl: BASE, loader, preferOptLod0: true, lod0Parts: proto.lod0Parts,
      prepareLivery,
    }).catch(() => null);
    if (lods) proto.lods = lods;
    loadedMode = 'full';
    return true;
  })().catch(() => true);
  return fullLodPromise;
}

export function vehicleInfo() {
  return proto ? {
    loaded: proto.loaded,
    mode: loadedMode,
    tris: proto.tris,
    wheels: proto.wheels,
    look: !!lookModule,
    livery: liveryModule && liveryModule.liveryStats ? liveryModule.liveryStats() : null,
    lods: proto.lods ? proto.lods.stats : null,
  } : null;
}

// Renderer-scoped shared look cache (prevents sharing WebGL programs/textures across showroom & race renderers)
const looksByRenderer = new WeakMap();
const fallbackLooks = new Map();

function lookBucket(renderer) {
  if (!renderer || typeof renderer !== 'object') return fallbackLooks;
  let m = looksByRenderer.get(renderer);
  if (!m) { m = new Map(); looksByRenderer.set(renderer, m); }
  return m;
}

function teamLook(team, renderer, quality, isolated = false) {
  if (!lookModule || !lookModule.createCarLook) return null;
  const aniso = renderer && renderer.capabilities ? Math.min(16, renderer.capabilities.getMaxAnisotropy()) : 8;
  if (isolated) {
    const l = lookModule.createCarLook({ renderer, quality, anisotropy: aniso });
    l.refs = 1;
    l._isolated = true;
    return l;
  }
  const bucket = lookBucket(renderer);
  const key = `${team.id || 'custom'}|${quality || 'high'}`;
  let l = bucket.get(key);
  if (!l) {
    l = lookModule.createCarLook({ renderer, quality, anisotropy: aniso });
    l.refs = 0;
    l._key = key;
    l._bucket = bucket;
    bucket.set(key, l);
  }
  l.refs++;
  return l;
}

function teamColorsForLook(team) {
  const lvCols = (team && team.livery && team.livery.colors) || {};
  return {
    color: lvCols.base || (team && team.color) || '#888888',
    color2: lvCols.secondary || (team && team.color2) || '#111111',
    accent: lvCols.accent || (team && team.accent) || lvCols.secondary || (team && team.color2) || '#ffffff',
  };
}

// Interim materials by role until the look module takes over: team colours on the paint, sane values elsewhere.
const fallback = new Map();
function fallbackMaterial(src, team) {
  const tc = teamColorsForLook(team);
  const role = src.name || 'plastic', key = role + '|' + (/^paint/.test(role) ? (team.id + '|' + tc.color + '|' + tc.color2) : '');
  let m = fallback.get(key);
  if (m) return m;
  m = src.clone();
  if (role === 'paint' || role === 'paint_b') {
    m = new THREE.MeshPhysicalMaterial({ name: role, color: new THREE.Color(role === 'paint' ? tc.color : tc.color2), roughness: 0.38, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.04, envMapIntensity: 1.1 });
  } else if (role === 'light_rain') { m.emissive = new THREE.Color(1, 0.03, 0.05); m.emissiveIntensity = 0.4; }
  fallback.set(key, m);
  return m;
}

/** One CAD car. o: { team, driver, quality, player, hero, renderer, includeDriver } */
export function createVehicle(o = {}) {
  if (!proto) throw new Error('loadVehicleAssets() first');
  let team = o.team || (o.teamId && teamById[o.teamId]) || { id: o.teamId || 'custom', color: '#888888', color2: '#111111' };
  let driver = o.driver || (o.driverId && driverById[o.driverId]) || { id: o.driverId || 'drv', code: 'DRV' };
  if (driver && !driver.team && team && team.id) driver = Object.assign({}, driver, { team: team.id });
  const hero = !!o.hero;
  const quality = o.quality || 'high';
  const group = new THREE.Group(); group.name = 'car-' + (driver.code || driver.id || '0');
  const chassis = new THREE.Group(); chassis.name = 'chassis'; group.add(chassis);
  const model = proto.root.clone(true); model.name = 'model';
  // wheels stay with the ground (they hang on the car group); everything else rides on the chassis, which dives and rolls
  chassis.add(model);

  // [perf-lod] extract LOD0 rig + build multi-LOD controller (player/hero stays LOD0 unless phone tier explicitly sets LOD1)
  const useRivalDriver = (o.includeDriver != null ? !!o.includeDriver : !o.player) && !!proto.hasRivalDriver;
  const lod0Rig = extractCarRig(model, { attachWheelsTo: group, dims: VEHICLE_DIMS });
  const lodCtl = createCarLodController({ group, chassis, lod0Rig, lodProtos: proto.lods, dims: VEHICLE_DIMS, isPlayer: !!o.player && !hero, skipAiHelmet: useRivalDriver });

  // [livery] acquire shared team livery atlas (1 per team pair; 4K when hero:true)
  let livery = liveryModule && liveryModule.liveryFor
    ? liveryModule.liveryFor(team, { quality, number: driver.num, player: !!o.player, hero, shareTeamAtlas: true, renderer: o.renderer })
    : null;
  // Isolate look instance for hero/showroom cars so live setLivery() never mutates shared race looks
  const look = teamLook(team, o.renderer, quality, hero);
  const applied = look ? look.apply(group, {
    team: teamColorsForLook(team),
    number: driver.num,
    liveryMap: livery ? livery.map : null,
    finish: livery ? livery.paintFinish : null,
    player: !!o.player || hero,
  }) : null;
  if (!look) group.traverse(n => { if (n.isMesh && n.material) n.material = Array.isArray(n.material) ? n.material.map(m => fallbackMaterial(m, team)) : fallbackMaterial(n.material, team); });

  // [driver] attach shared static exterior driver (LOD0 <= 9k/3 draws, LOD1 <= 2.1k/2 draws, LOD2/LOD3 <= 320/1 draw)
  // AFTER look.apply so car materials don't overwrite driver materials, BEFORE applyLivery so driverLiveryFor themes it
  const rivalDriverNodes = [];
  if (useRivalDriver) {
    const rivalSlots = createRivalDriverSlots({ team, driver, quality });
    if (rivalSlots && typeof lodCtl.attachToSlot === 'function') {
      if (rivalSlots.lod0) { lodCtl.attachToSlot(0, rivalSlots.lod0, { castShadow: false, setHelmet: true }); rivalDriverNodes.push(rivalSlots.lod0); }
      if (rivalSlots.lod1) { lodCtl.attachToSlot(1, rivalSlots.lod1, { castShadow: false, setHelmet: true }); rivalDriverNodes.push(rivalSlots.lod1); }
      if (rivalSlots.lod2) { lodCtl.attachToSlot(2, rivalSlots.lod2, { castShadow: false, setHelmet: true }); rivalDriverNodes.push(rivalSlots.lod2); }
      if (rivalSlots.lod3) { lodCtl.attachToSlot(3, rivalSlots.lod3, { castShadow: false, setHelmet: true }); rivalDriverNodes.push(rivalSlots.lod3); }
    }
  }
  let liveryApplied = liveryModule && liveryModule.applyLivery
    ? liveryModule.applyLivery(group, { team, driver, number: driver.num, driverCode: driver.code, quality, player: !!o.player, hero, shareTeamAtlas: true, lookApplied: !!look, livery, renderer: o.renderer })
    : null;
  // [perf-lod] restore silhouette-only shadow flags & keep inactive LOD slots out of the shadow pass
  lodCtl.refreshShadows();
  if (o.sunShadow === false) lodCtl.setSunShadow(false);

  // camera mounts: a camera that copies the anchor's world matrix looks along the anchor's local -Z, already aimed
  const anchors = {};
  const anchor = (name, pos, pitchDown, fov) => { const a = new THREE.Object3D(); a.name = 'anchor-' + name; a.position.fromArray(pos); a.rotation.order = 'YXZ'; a.rotation.y = Math.PI; a.rotation.x = -pitchDown; a.userData.fov = fov; group.add(a); anchors[name] = a; };
  anchor('chase', [0, 1.28, -4.7], 0.10, 56); anchor('tcam', [0, 1.16, -0.18], 0.34, 53); anchor('cockpit', [0, 0.750, 0.215], 0.15, 74); anchor('nose', [0, 0.60, 2.38], 0.04, 62);

  // [pit] cache removable wheel meshes per corner (rim, tyre, band, cover, nut) so brake disc & caliper remain on the hub during swaps
  const SWAP_PART_RE = /^(Rim_|Tyre_|TyreBand_|WheelCover_|WheelNut_)/;
  const swapWheels = lod0Rig.wheels.map((w, i) => {
    const parts = [];
    if (w && w.spin) {
      for (const ch of w.spin.children) {
        if (SWAP_PART_RE.test(ch.name || '')) parts.push({ obj: ch, baseX: ch.position.x });
      }
    }
    return { spin: w ? w.spin : null, sign: (i === 0 || i === 2) ? 1 : -1, parts, prevOut: 0, prevSpin: 0, carried: false };
  });

  // Cache endplate lights for rear-wing detachment
  const endplateLights = [];
  group.traverse(n => {
    if (n.isMesh && /^Light_Endplate_/i.test(n.name || '')) endplateLights.push(n);
  });

  const state = {
    steer: 0, speed: 0, signedSpeed: null, simSpeed: 1, paused: false,
    throttle: 0, brake: 0, aero: 'corner', compound: o.compound || 'S',
    tyreWear: 0, tyreFlatSpot: null, pitVisual: null,
    gear: 1, flash: false, rainLight: false, wet: 0, rain: 0,
    damage: null, externalSuspension: false,
  };
  let steerVis = 0, aeroT = 0, pitch = 0, roll = 0, lastSpeed = 0, heat = 0, t = 0;
  let lastDamageVersion = -1;
  let lastFrontDroop = 0, lastFrontTilt = 0, lastRearDroop = 0, lastRearTilt = 0;
  let lastFrontDetached = false, lastRearDetached = false;
  const lastWheelDetached = [false, false, false, false];

  function applyCompoundNow(c) {
    if (!c) return;
    if (applied && applied.setCompound) applied.setCompound(c);
    else if (look && look.setCompound) look.setCompound(c);
  }
  applyCompoundNow(state.compound);

  function setState(s) {
    if (!s) return;
    const prevComp = state.compound;
    Object.assign(state, s);
    if (s.compound && s.compound !== prevComp) applyCompoundNow(s.compound);
  }

  // Reusable zero-alloc object forwarded to look.update(dt, lookSt)
  const lookSt = { speed: 0, signedSpeed: 0, simSpeed: 1, paused: false, wet: 0, rain: 0, rainLight: false, flash: false };
  function lookState(v) {
    lookSt.speed = v;
    lookSt.signedSpeed = state.signedSpeed != null ? state.signedSpeed : v;
    lookSt.simSpeed = state.simSpeed != null ? state.simSpeed : 1;
    lookSt.paused = !!state.paused;
    lookSt.wet = state.wet || 0;
    lookSt.rain = state.rain || 0;
    lookSt.rainLight = !!state.rainLight;
    lookSt.flash = !!state.flash;
    return lookSt;
  }

  function applyDamageVisuals(ds) {
    const isObj = !!(ds && typeof ds === 'object');
    const ver = isObj && ds.version != null ? ds.version : (isObj ? -2 : 0);
    if (ver === lastDamageVersion && ver !== -2) return;
    lastDamageVersion = ver;

    const ws = isObj && ds.wingState ? ds.wingState : null;
    lastFrontDroop = ws ? (ws.frontDroop || 0) : 0;
    lastFrontTilt = ws ? (ws.frontTilt || 0) : 0;
    lastRearDroop = ws ? (ws.rearDroop || 0) : 0;
    lastRearTilt = ws ? (ws.rearTilt || 0) : 0;

    const det = isObj && ds.detached ? ds.detached : null;
    const fDet = !!(det && det.frontWing);
    const rDet = !!(det && det.rearWing);
    const wDet = det && Array.isArray(det.wheels) ? det.wheels : null;

    const rig = lodCtl.activeRig || lod0Rig;
    if (fDet !== lastFrontDetached) {
      lastFrontDetached = fDet;
      for (let i = 0; i < rig.flapF.length; i++) rig.flapF[i].visible = !fDet;
    }
    if (rDet !== lastRearDetached) {
      lastRearDetached = rDet;
      if (rig.flapR) rig.flapR.visible = !rDet;
      for (let i = 0; i < endplateLights.length; i++) endplateLights[i].visible = !rDet;
    }
    for (let i = 0; i < 4; i++) {
      const gone = !!(wDet && wDet[i]);
      if (gone !== lastWheelDetached[i]) {
        lastWheelDetached[i] = gone;
        for (let j = 0; j < rig.wheels.length; j++) {
          if (rig.wheels[j].cornerIdx === i && rig.wheels[j].hub) rig.wheels[j].hub.visible = !gone;
        }
      }
    }
    if (applied && typeof applied.setDamage === 'function') applied.setDamage(isObj ? ds : null);
    else if (look && typeof look.setDamage === 'function') look.setDamage(isObj ? ds : null);
  }

  function applyWingTiltToRig(rig) {
    if (!rig) return;
    if (lastFrontDroop || lastFrontTilt) {
      for (let i = 0; i < rig.flapF.length; i++) {
        rig.flapF[i].rotation.x += lastFrontDroop;
        rig.flapF[i].rotation.z = lastFrontTilt;
      }
    }
    if (rig.flapR && (lastRearDroop || lastRearTilt)) {
      rig.flapR.rotation.x += lastRearDroop;
      rig.flapR.rotation.z = lastRearTilt;
    }
  }

  function update(dt) {
    // [pit] sync tyre compound, wear & hub-swap offsets even on dt === 0 (paused/frozen frames)
    if (applied && applied.setCompound) applied.setCompound(state.compound);
    else if (look && look.setCompound) look.setCompound(state.compound);
    if (applied && applied.setTyreWear) applied.setTyreWear(state.tyreWear, state.tyreFlatSpot);
    else if (look && look.setTyreWear) look.setTyreWear(state.tyreWear, state.tyreFlatSpot);

    const ds = state.damage;
    if (ds !== null || lastDamageVersion > 0) applyDamageVisuals(ds);

    const pv = state.pitVisual;
    const pvOn = !!(pv && (pv.active || (pv.swapStage && pv.swapStage !== 'none')));
    for (let i = 0; i < swapWheels.length; i++) {
      const sw = swapWheels[i];
      const out = pvOn ? (pv.wheelOut[i] || 0) : 0;
      const spOff = pvOn ? (pv.wheelSpinOff[i] || 0) : 0;
      // Only the removable assembly changes hands. Brakes, suspension and hub stay on the car.
      const carried = !!(pvOn && pv.wheelInHands && pv.wheelInHands[i]);
      if (carried !== sw.carried) {
        sw.carried = carried;
        for (const part of sw.parts) part.obj.visible = !carried;
      }
      if (out !== sw.prevOut) {
        sw.prevOut = out;
        for (let j = 0; j < sw.parts.length; j++) sw.parts[j].obj.position.x = sw.parts[j].baseX + sw.sign * out;
      }
      if (spOff !== sw.prevSpin) {
        if (sw.spin) sw.spin.rotation.x += (spOff - sw.prevSpin);
        sw.prevSpin = spOff;
      }
    }

    const v = state.speed;
    if (dt > 0 || (state.externalSuspension && steerVis !== state.steer)) {
      // The driver's rack is already rate limited by physics. A second
      // render-time filter leaves the tyres turned after a release or reset.
      if (state.externalSuspension) steerVis = state.steer;
      else steerVis += (state.steer - steerVis) * (1 - Math.exp(-dt * 18));
      aeroT += ((state.aero === 'straight' ? 1 : 0) - aeroT) * (1 - Math.exp(-dt * 9));
      const wheelBend = (ds && typeof ds === 'object' && ds.wheelBend) ? ds.wheelBend : null;
      lodCtl.updateMotion(dt, v, steerVis, aeroT, wheelBend);
      // updateMotion writes absolute hub angles, including any damage. Only
      // the driven car has individual contact patches and a fixed active rig.
      if (state.externalSuspension && steerVis !== 0) {
        const hubs = lodCtl.activeRig.wheels;
        for (let i = 0; i < hubs.length; i++) {
          const w = hubs[i];
          if (w.front) w.hub.rotation.y += ackermannOffset(steerVis, w.cornerIdx === 0);
        }
      }
      applyWingTiltToRig(lodCtl.activeRig);
    }
    if (!(dt > 0)) {
      // Keep rain-light flash & paused rain-bead state synced when frozen
      if (look) {
        if (look.setRainLight) look.setRainLight(!!state.rainLight || !!state.flash, { flash: !!state.flash });
        if (look.update) look.update(0, lookState(v));
      }
      return;
    }
    t += dt;

    // Sprung mass tilt: driven cars already carry 3-DOF physics suspension on group; avoid double-tilting or
    // differentiating speed by uneven render dt. Non-physics (AI / watched / showroom) cars use dt-independent filtering.
    if (state.externalSuspension) {
      lastSpeed = v;
      pitch = 0; roll = 0;
      chassis.rotation.x = 0; chassis.rotation.z = 0;
    } else {
      const acc = Math.max(-50, Math.min(25, (v - lastSpeed) / Math.max(dt, 1 / 240))); lastSpeed = v;
      const tp = Math.max(-0.0075, Math.min(0.0075, -acc * 0.00022)), tr = Math.max(-0.0075, Math.min(0.0075, steerVis * v * v * 0.000025));
      const kSpr = 1 - Math.exp(-dt * 7);
      pitch += (tp - pitch) * kSpr; roll += (tr - roll) * kSpr;
      chassis.rotation.x = pitch; chassis.rotation.z = -roll;
    }
    const kHeat = 1 - Math.exp(-dt * (state.brake > 0.2 ? 1.6 : 0.5));
    heat += ((state.brake > 0.2 && v > 30 ? state.brake : 0) - heat) * kHeat;
    if (look) {
      if (look.setBrake) look.setBrake(heat);
      if (look.setRainLight) look.setRainLight(!!state.rainLight || !!state.flash, { flash: !!state.flash });
      if (look.update) look.update(dt, lookState(v));
    } else {
      const rig = lodCtl.activeRig;
      for (const n of rig.rainLights) if (n.material && n.material.emissive) n.material.emissiveIntensity = state.rainLight ? (t * 4 % 1 < 0.5 ? 3 : 0.3) : 0.4;
      for (const w of rig.wheels) if (w.disc && w.disc.material && w.disc.material.emissive) { w.disc.material.emissive.setRGB(1.0, 0.22, 0.03); w.disc.material.emissiveIntensity = heat * 6; }
    }
  }

  /**
   * Hitch-free live team/driver livery swap (used by Showroom & Livery Editor).
   * Swaps textures and material uniforms in-place with zero geometry rebuild or shader recompile.
   */
  function setLivery(nextTeam, nextDriver = null, nextOpts = {}) {
    if (nextTeam) team = nextTeam;
    if (nextDriver) driver = nextDriver;
    handle.team = team;
    handle.driver = driver;
    const num = nextOpts.number != null ? nextOpts.number : (driver && driver.num);
    const code = nextOpts.driverCode != null ? nextOpts.driverCode : (driver && driver.code);
    const prevLivery = livery;
    const prevApplied = liveryApplied;
    livery = liveryModule && liveryModule.liveryFor
      ? liveryModule.liveryFor(team, { quality, number: num, player: !!o.player, hero, shareTeamAtlas: true, renderer: o.renderer })
      : null;
    if (applied) {
      if (applied.setTeam) applied.setTeam(teamColorsForLook(team));
      if (applied.setFinish && livery && livery.paintFinish) applied.setFinish(livery.paintFinish);
      if (applied.setLivery && livery && livery.map) applied.setLivery(livery.map, { finish: livery.paintFinish });
    } else if (!look) {
      group.traverse(n => { if (n.isMesh && n.material && !n.userData.driverBody) n.material = Array.isArray(n.material) ? n.material.map(m => fallbackMaterial(m, team)) : fallbackMaterial(n.material, team); });
    }
    liveryApplied = liveryModule && liveryModule.applyLivery
      ? liveryModule.applyLivery(group, { team, driver, number: num, driverCode: code, quality, player: !!o.player, hero, shareTeamAtlas: true, lookApplied: !!look, livery, renderer: o.renderer })
      : null;
    if (prevApplied && prevApplied.release) prevApplied.release();
    if (prevLivery && prevLivery.release) prevLivery.release();
    handle.liveryReady = liveryApplied && liveryApplied.ready ? liveryApplied.ready : (livery && livery.ready ? livery.ready : Promise.resolve(true));
    return handle.liveryReady;
  }

  /** Hide exterior static driver when player cockpit/onboard driver rig takes over. */
  function setCockpitActive(on) {
    const showExt = !on;
    for (let i = 0; i < rivalDriverNodes.length; i++) rivalDriverNodes[i].visible = showExt;
  }

  // [perf-lod] return active LOD helmet (AI/showroom cars; player cockpit uses cockpit/driver.js)
  const helmet = () => lodCtl.getHelmet();
  const handle = {
    group, chassis, anchors, setState, update, modelled: true, look,
    setLivery,
    setCockpitActive,
    setDamage(ds) { state.damage = ds || null; applyDamageVisuals(state.damage); },
    setCompound(c) { state.compound = c; applyCompoundNow(c); },
    setTyreWear(w, f) { state.tyreWear = w; state.tyreFlatSpot = f != null ? f : null; if (applied && applied.setTyreWear) applied.setTyreWear(w, f); else if (look && look.setTyreWear) look.setTyreWear(w, f); },
    setLOD(lvl) { lodCtl.setLOD(lvl); }, get lod() { return lodCtl.lod; },
    setMirrorProxy(on) { if (lodCtl.setMirrorProxy) lodCtl.setMirrorProxy(on); },
    setSunShadow(on) { lodCtl.setSunShadow(on); },
    hasMultiLod: lodCtl.hasMultiLod, getWarmupSlots: () => lodCtl.getWarmupSlots(),
    dims: Object.assign({}, VEHICLE_DIMS), team, driver, helmet, drive: !!o.player,
    get liveryMap() { return (livery && livery.map) || null; },
    steering: { pos: STEER_POS.slice(), tilt: 0.22 }, helmetPos: HELMET_POS.slice(), get steerVis() { return steerVis; },
    liveryReady: liveryApplied && liveryApplied.ready ? liveryApplied.ready : (livery && livery.ready ? livery.ready : Promise.resolve(true)),
    get ready() {
      const ps = [handle.liveryReady];
      if (look && look.ready) ps.push(look.ready);
      return Promise.all(ps).then(() => true);
    },
    dispose() {
      if (liveryApplied && liveryApplied.release) liveryApplied.release();
      if (livery && livery.release) livery.release();
      if (look) {
        if (look._isolated) {
          look.dispose && look.dispose();
        } else if (--look.refs <= 0) {
          look.dispose && look.dispose();
          if (look._bucket && look._key) look._bucket.delete(look._key);
        }
      }
    },
  };
  return handle;
}
