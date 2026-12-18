// F1 26: 3D circuit. buildTrack(circuit, { quality, renderer, teams }) -> Track (see CONTRACT.md). Owner: track_builder.
// teams: { [teamId]: TeamVisual } of the session, optional. Garages, team boards and pit box paint follow it
// (js/scenery/teamlook.js); without it the season data applies.
import * as THREE from 'three';
import { TrackPath } from './trackpath.js';
import { Batch } from './scenery/batch.js';
import { groundTextures, groundMaterial, kerbTexture, railTexture, concreteTexture, armcoTexture, fenceTexture, tecproTexture, tyreTexture, crowdTextures, crowdMaterial, pitFacadeTexture, glowTexture } from './scenery/textures.js';
import { buildSignAtlas } from './scenery/signs.js';
import { planScenery } from './scenery/plan.js';
import { buildStructures } from './scenery/structures.js';
import { buildVegetation } from './scenery/vegetation.js';
import { buildBackdrop, rippleNormal } from './scenery/backdrop.js';
import { buildWaterlines } from './scenery/waterline.js';
import { facadeTextures, STYLE, FACADE_KEYS } from './scenery/facades.js';
import { buildStations, buildGround, buildKerbs, buildPaint } from './scenery/ribbon.js';
import { buildTerrain } from './scenery/terrain.js';
import { buildBarriers } from './scenery/barriers.js';
import { createEnvironment } from './scenery/environment.js';
import { sceneryFor } from './scenery/themes.js';
import { loadPlace, placeEnv, placeConfig, buildPlace, makeGeo } from './scenery/places/index.js';
import { createReserve } from './scenery/placekit.js';
import { teamPaints } from './scenery/teamlook.js';

const PALETTE = {
  track: [1, 1, 1], trackEdge: [1.08, 1.08, 1.07], groove: [0.6, 0.6, 0.615],
  runAsphalt: [1.28, 1.27, 1.24], street: [0.92, 0.92, 0.92], asphaltApron: [1.1, 1.1, 1.08], pit: [1.42, 1.41, 1.37],
  grass: [1, 1, 1], gravel: [1, 1, 1], astro: [0.44, 0.78, 0.44], turf: [0.46, 0.80, 0.46],
};

export async function buildTrack(circuit, { quality = 'high', renderer = null, place: wantPlace = true, teams = null, elevationAudit = null } = {}) {
  if (quality === 'auto' || !['low', 'med', 'high'].includes(quality)) quality = 'high';
  const t0 = performance.now();
  const path = new TrackPath(circuit);
  // the real place: optional module with facts (config) and landmarks (build) for this circuit, see docs/PLACES.md
  const place = wantPlace && typeof wantPlace === 'object' ? wantPlace : wantPlace ? await loadPlace(circuit.id) : null;      // place: false = generic scenery only; an object = use this module (dev)
  const scn = sceneryFor(circuit, path, quality, placeConfig(place, placeEnv(circuit, path, quality)));
  if (elevationAudit) scn.elevationAudit = elevationAudit;
  if (place && typeof place.build === 'function' && scn.genericLandmarks === undefined) scn.genericLandmarks = false;
  const group = new THREE.Group(); group.name = 'track:' + circuit.id;
  const maxAniso = renderer ? renderer.capabilities.getMaxAnisotropy() : 4;
  const aniso = Math.min(maxAniso, quality === 'high' ? 8 : 4);
  const disposables = [];
  const own = x => { disposables.push(x); return x; };

  const gtex = groundTextures(quality, aniso); Object.values(gtex).forEach(own);
  const std = (o) => own(new THREE.MeshStandardMaterial(o));
  const dim = scn.night ? 0.8 : 1;
  const mats = {
    ground: own(groundMaterial(gtex, { night: scn.night, pool: scn.night ? 1 : scn.dusk ? 0.35 : 0, scn, path, quality })),
    kerb: std({ map: own(kerbTexture(scn.kerb, aniso)), roughness: 0.75 }),
    paint: std({ vertexColors: true, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
    concrete: std({ map: own(concreteTexture(aniso)), roughness: 0.92, color: new THREE.Color(dim, dim, dim) }),
    armco: std({ map: own(armcoTexture(aniso)), roughness: 0.45, metalness: 0.55, alphaTest: 0.5, side: THREE.DoubleSide }),
    tecpro: std({ map: own(tecproTexture('#c62a2a', '#d9dbde', aniso)), roughness: 0.6 }),
    tyre: std({ map: own(tyreTexture(aniso)), roughness: 0.85 }),
    fence: std({ map: own(fenceTexture(aniso)), roughness: 0.6, metalness: 0.4, transparent: true, depthWrite: false, side: THREE.DoubleSide }),
  };
  for (const k of ['ground', 'paint', 'kerb']) mats[k].userData.sightGround = true;      // what a clutter test of the camera survey leaves out
  mats.fence.userData.sightSolid = true;      // the camera survey treats the catch fence as a wall: no trackside camera shoots through it
  if (scn.rail && quality !== 'low') mats.rail = std({ map: own(railTexture(aniso)), roughness: 0.5, metalness: 0.25 });   // painted guardrail in front of the walls
  const paints = teamPaints(teams);
  // eleven pit boxes and 22 grid slots, or twelve and 24 when a team founded in the career races (teams has its id)
  scn.pitBoxes = paints.length;
  const atlas = await buildSignAtlas(quality, aniso, paints); own(atlas.tex);
  const crowd = crowdTextures(quality, aniso, scn.fans); own(crowd.cards); own(crowd.deck);
  const glow = own(glowTexture());
  const facade = own(pitFacadeTexture(aniso, scn.night));
  const ni = scn.night ? 1 : 0;
  Object.assign(mats, {
    prop: std({ vertexColors: true, roughness: 0.72, metalness: 0.1 }),
    sign: std({ map: atlas.tex, roughness: 0.5, emissive: 0xffffff, emissiveMap: atlas.tex, emissiveIntensity: ni * 0.55, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    pitfacade: std({ map: facade, roughness: 0.6, emissive: 0xffffff, emissiveMap: facade, emissiveIntensity: ni * 0.5 }),
    crowd: own(crowdMaterial(crowd.cards, scn.night ? 0.16 : 0.42)),
    deck: own(new THREE.MeshLambertMaterial({ map: crowd.deck })),
    emis: own(new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, fog: false })),
    // place kit: painted steel and curtain glass (vertex coloured, no texture)
    pk_metal: std({ vertexColors: true, roughness: 0.38, metalness: 0.7, envMapIntensity: 1 }),
    pk_glass: std({ vertexColors: true, roughness: 0.16, metalness: 0.85, envMapIntensity: scn.night ? 0.9 : 1.25 }),
  });
  // unlit interior of tunnels (lighting is baked into the vertex colours)
  mats.tunnel = own(new THREE.MeshBasicMaterial({ vertexColors: true }));
  const flags = { tunnel: { cast: false, receive: false }, bldtop: { cast: false }, prop: { cast: true }, sign: { cast: true, order: 1 }, pitfacade: { cast: true }, crowd: { cast: false, receive: false }, deck: { cast: true }, emis: { cast: false, receive: false }, ground: { receive: true }, kerb: { receive: true }, paint: { receive: true, order: 1 }, concrete: { cast: true }, armco: { cast: false }, tecpro: { cast: true }, tyre: { cast: true }, fence: { receive: false } };

  // at night the key light stands in for the floodlight rigs, so tall things must not shade the whole street
  for (const k of FACADE_KEYS) flags[k] = { cast: !scn.night };
  if (scn.night) for (const k of ['prop', 'pitfacade', 'deck', 'sign']) flags[k].cast = false;
  const batch = new Batch(quality === 'low' ? 480 : 320);
  // phone tier: the ground is drawn in big cells (fewer draw calls matter more there than a few thousand triangles)
  batch.define('ground', { color: true, uv: false, extra: { aW: 3, aM: 4 }, chunk: quality === 'low' ? 960 : 0 });
  batch.define('paint', { color: true, uv: false });
  for (const k of ['kerb', 'concrete', 'armco', 'tecpro', 'tyre', 'fence', 'sign', 'pitfacade', 'deck']) batch.define(k, { uv: true, color: false });
  if (mats.rail) batch.define('rail', { uv: true, color: false });
  batch.define('prop', { color: true, uv: false }); batch.define('emis', { color: true, uv: false }); batch.define('crowd', { color: true, uv: true });
  for (const k of [...FACADE_KEYS, 'bldtop']) batch.define(k, { color: true, uv: true });
  batch.define('tunnel', { color: true, uv: false });
  batch.define('pk_metal', { color: true, uv: false }); batch.define('pk_glass', { color: true, uv: false });
  batch.define('pk_label', { uv: true, color: false }); batch.define('pk_labelglow', { uv: true, color: false });
  // baked light level along the road: dim inside tunnels, with a short ramp at the portals
  const shade = s => { let k = 1; for (const t of scn.tunnels) k = Math.min(k, 1 - 0.56 * Math.min(1, Math.max(0, (s - t.from + 5) / 5)) * Math.min(1, Math.max(0, (t.to + 5 - s) / 5))); return k; };
  const desertTurf = scn.ground === 'sand' ? [1.26, 1.14, 0.94] : PALETTE.turf;
  const vergeGrass = scn.ground === 'grass' && Array.isArray(scn.groundTint)
    ? [scn.groundTint[0] * 0.85 + 0.144, scn.groundTint[1] * 0.85 + 0.153, scn.groundTint[2] * 0.85 + 0.132]
    : PALETTE.grass;
  const pal = {
    ...PALETTE,
    grass: vergeGrass,
    turf: (scn.runoff && scn.runoff.turf) || desertTurf,
    ...(scn.tunnels.length ? { shade } : {}),
    ...(scn.runoff ? { astro: scn.runoff.band || PALETTE.astro, runField: scn.runoff.field, runFar: scn.runoff.far, hasRunoff: true } : {}),
    low: quality === 'low',
  };

  const tm = {}; let tl = performance.now(); const lap = k => { const n = performance.now(); tm[k] = Math.round(n - tl); tl = n; };
  lap('setup');
  const stations = buildStations(path, quality, { gridSlots: paints.length * 2 });
  buildGround(path, stations, batch, pal);
  buildKerbs(path, stations, batch, { blocks: scn.kerb.length });
  const hex = h => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };
  buildPaint(path, stations, batch, { teamColors: paints.map(p => hex(p.box)), gridSlots: paints.length * 2, shade: pal.shade });
  lap('ribbon');
  const terrain = buildTerrain(path, batch, scn, quality);
  lap('terrain');
  // the place builds first so that everything generic (stands, city blocks, trees, boards) keeps out of what it claims
  const reserve = createReserve(path);
  scn.reserve = reserve; scn.placeTrees = []; scn.placeStands = []; scn.placeTrackStands = [];
  const placed = buildPlace(place, { circuit, path, scn, terrain, quality, specs: batch.specs, atlas, reserve, rippleNormal, glowTex: glow });
  lap('place');
  const plan = planScenery(path, scn, quality);
  buildBarriers(path, stations, batch, scn, terrain, { low: quality === 'low', kerbTile: 1.8 * scn.kerb.length, atlas });
  lap('barriers');
  const structures = buildStructures({ path, stations, batch, scn, terrain, quality, atlas, plan, group, tex: { glow }, teams: paints.map(p => ({ id: p.id, short: p.short, color: p.main, color2: p.second, web: p.web })) });
  lap('structures');
  const backdrop = buildBackdrop({ path, scn, terrain, batch, plan, quality, group, aniso, reserve });
  lap('backdrop');
  const veg = buildVegetation({ path, scn, terrain, quality, group, plan, blocked: backdrop.blocked });
  lap('trees');
  // facade materials only for the styles this circuit ended up using
  const styles = new Set([...(backdrop.stats.styles || []), ...(placed.kit ? placed.kit.styles : [])]);
  for (const st of styles) {
    const S = STYLE[st], fac = facadeTextures(st, { size: quality === 'low' || (st === 'glass' && quality === 'med') ? 512 : 1024, aniso, night: scn.night, seed: scn.seed + 7 });
    own(fac.map); if (fac.emissive) own(fac.emissive);
    mats['bld_' + st] = std({ map: fac.map, vertexColors: true, roughness: S.rough, metalness: S.metal, envMapIntensity: S.env, emissive: scn.night ? 0xffffff : 0x000000, emissiveMap: fac.emissive, emissiveIntensity: scn.night ? 1.25 : 0 });
  }
  mats.bldtop = mats.bld_hotel || mats['bld_' + [...styles][0]];
  lap('facades');
  const stats = batch.build(group, mats, flags);
  const placeStats = placed.finish(mats, flags);
  if (placed.kit) group.add(placed.kit.group);
  lap('merge'); stats.timing = tm; stats.place = placeStats;
  if (placeStats) { stats.tris += placeStats.tris; stats.meshes += placeStats.calls; }
  stats.trees = veg.count; stats.tris += veg.tris || 0; stats.meshes += veg.meshes || 0; stats.backdrop = backdrop.stats;
  const fleet = [...(placeStats?.watercraft || []), ...(backdrop.stats.watercraft || [])];
  const waterlineTris = fleet.length ? buildWaterlines(group, fleet, scn.waterY, own) : 0;
  if (waterlineTris) { stats.tris += waterlineTris; stats.meshes++; }

  const env = createEnvironment(scn);
  const track = {
    path, group, scenery: scn, terrain, quality, plan, signs: atlas,
    place: place ? { id: place.id || circuit.id, sources: place.sources || [], stats: placeStats } : null, geo: makeGeo(circuit, path),
    stats: { ...stats, buildMs: 0 },
    applyEnvironment(scene, rend) { return env.apply(scene, rend || renderer); },
    materials: mats, env,
    // weather: { overcast 0..1, rain 0..1, wet 0..1 (track off the racing line), line 0..1 (on it), lineTex?, length? }
    setWeather(o = {}) {
      env.setWeather(o);
      const u = mats.ground.userData.uniforms, wet = Math.min(1, Math.max(0, o.wet || 0)), ln = Math.min(1, Math.max(0, o.line == null ? wet : o.line));
      if (o.lineTex) { u.tLine.value = o.lineTex; u.uLen.value = o.length || path.length; }
      u.uWet.value = wet; u.uLineWet.value = ln;
      mats.ground.envMapIntensity = (env.isNight ? 0.5 : 0.22) + 0.2 * Math.max(wet, ln);
      const k = Math.max(wet * 0.8, ln);
      mats.kerb.roughness = 0.75 - 0.5 * k; mats.paint.roughness = 0.6 - 0.42 * k; mats.concrete.roughness = 0.92 - 0.35 * k;
      const dk = 1 - 0.22 * k; mats.kerb.color.setScalar(dk); mats.paint.color.setScalar(1 - 0.12 * k);
    },
    setStartLights(n) { structures.setStartLights(n); },
    update(dt, camera) { env.update(camera); backdrop.update(dt || 0); placed.update(dt || 0, camera); structures.update && structures.update(dt || 0, camera); },
    dispose() {
      env.dispose(); structures.dispose(); backdrop.dispose(); veg.dispose(); placed.dispose();
      group.traverse(o => { if (o.geometry) o.geometry.dispose(); });
      for (const d of disposables) d.dispose && d.dispose();
      group.removeFromParent();
    },
  };
  track.stats.buildMs = Math.round(performance.now() - t0);
  return track;
}
