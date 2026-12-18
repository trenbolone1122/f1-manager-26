// Team livery, per-car race numbers & driver codes, wheel covers, helmet, suit, and glove
// application for the F1 CAD car models (car_body.glb across LOD0, LOD1, LOD2, LOD3).
//
// Drives the CAD car directly from the manager's TeamVisual, slot resolver (js/livery-slots.js),
// atlas painter (js/livery.js), and helmet painter (js/helmet.js).
//
// ---------------------------------------------------------------------------
// UV, MATERIAL & VRAM CONTRACT (shared with materials.js, paint.js, driver.js):
//   - Car body livery UVs live in 'uv2' (channel 2); modeller UV0/UV1 are untouched.
//   - Both cars of a team share ONE team atlas texture (11–12 atlases for 22–24 cars).
//   - Per-tier atlas sizing keeps 22-car races cleanly inside VRAM ceilings:
//       hero (showroom/sheets): 4096x4096 high, 2048x2048 med, 1024x1024 low
//       race high / ultra:      player 2048x2048 (21.3 MB) + AI 1024x1024 (5.33 MB ea) = 74.7 MB
//       race med:               player 1024x1024 (5.33 MB) + AI 512x512  (1.33 MB ea) = 18.7 MB
//       race low:               all teams 512x512 (1.33 MB ea)                         = 14.7 MB
//   - Per-car race numbers & 3-letter FIA driver codes (nose + left/right shark fin) render via
//     conformal isotropic 'Decal_Number' patches (1024x512 hero, 512x256 player, 256x128 AI).
//   - Wheel covers (WheelCover_FL/FR/RL/RR) paint real partner artwork on native planar UV0 (flipY=false).
//   - Driver suit/gloves/boots/helmet follow driverLiveryFor / driverColorsFor (UV0, flipY=false).
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import {
  getLivery,
  liveryKey,
  ensureLiveryAssets,
  preloadLiveryAssets,
  getWheelMaterials,
  acquireWheels,
  resolveSlots,
  WHEEL_TOP,
  placeBrand,
  withMissing,
  loadMissing,
  COMPOUND_COLOR,
  teamById,
} from '../../livery.js';
import { lookOf, paintOf, personalMark } from '../../livery-slots.js';
import {
  preloadHelmetAssets,
  paintHelmetSkin,
  helmetFinishInfo,
  helmetSkinKey,
  crownReady,
} from '../../helmet.js';
import { DRIVERS, driverById } from '../../data/season.js';
import { createPaintMaterial } from './paint.js';
import { sharedSuitFor, suitAtlasStats, resolveSuitPalette } from './livery-suit.js';
import {
  LIVERY_UV_ATTR,
  LIVERY_UV_CHANNEL,
  ATLAS_REF,
  NUMBER_PATCH_SPEC,
  prepareLiveryGeometry,
  projectSteeringWheelUv,
  liveryPrepStats,
  isPaintMesh,
  isWheelCoverMesh,
  isHelmetMesh,
  isSuitMesh,
  isGloveMesh,
} from './livery-uv.js';

export {
  LIVERY_UV_ATTR,
  LIVERY_UV_CHANNEL,
  ATLAS_REF,
  NUMBER_PATCH_SPEC,
  prepareLiveryGeometry,
  liveryPrepStats,
};

// ---------------------------------------------------------------------------
// Caches (ref-counted, shared across team pairs and LODs)
// ---------------------------------------------------------------------------

const atlasCache = new Map();      // `${lKey}|${tier}|${hero ? 'h' : 'r'}` -> AtlasEntry
const numberDecalCache = new Map();// `${teamId}|${num}|${code}|${W}x${H}|${fin}|${colors}` -> NumberDecalEntry
const wheelCoverCache = new Map(); // `${coverCol}|${brand}|${ring}|${size}` -> WheelCoverEntry
const paintMatCache = new Map();   // fallback paint mats when look.apply is not used
const wheelCache = new Map();      // optional standalone wheel sets
const helmetCache = new Map();     // `${skinKey}|${size}|ch${uvChannel}|f${flipY?1:0}` -> HelmetEntry
const suitCache = new Map();       // standalone suit sets
const tcamMatCache = new Map();    // '1' | '2'

let wheelsAcquired = false;

// Authentic team paint finish mapping matching js/drive/look/paint.js FINISH_PRESETS
const TEAM_PAINT_FINISH = {
  ferrari:     'gloss',
  mclaren:     'satin',
  mercedes:    'metallic',
  redbull:     'matte',
  astonmartin: 'metallic',
  williams:    'gloss',
  audi:        'metallic',
  alpine:      'metallic',
  haas:        'gloss',
  racingbulls: 'matte',
  cadillac:    'gloss',
};

// Per-team nose and shark-fin race number styling matching js/livery.js
const TEAM_NUMBER_SPEC = {
  ferrari:     { noseColor: '#ffffff', noseStroke: '#240406', finColor: '#ffffff', finStroke: '#240406' },
  mclaren:     { noseColor: '#16171c', noseStroke: '#ff8000', finColor: '#16171c', finStroke: '#ff8000' },
  mercedes:    { noseColor: '#111216', noseStroke: '#d6dce2', finColor: '#ffffff', finStroke: '#101216' },
  redbull:     { noseColor: '#ffffff', noseStroke: '#0b1536', finColor: '#ffffff', finStroke: '#0b1536' },
  astonmartin: { noseColor: '#cedc00', noseStroke: '#00352f', finColor: '#cedc00', finStroke: '#00352f' },
  williams:    { noseColor: '#ffffff', noseStroke: '#071c52', finColor: '#ffffff', finStroke: '#071c52' },
  audi:        { noseColor: '#eb1b22', noseStroke: '#c8cacd', finColor: '#eb1b22', finStroke: '#141518' },
  alpine:      { noseColor: '#0b1830', noseStroke: '#f58ac6', finColor: '#ffffff', finStroke: '#082c5c' },
  haas:        { noseColor: '#111111', noseStroke: '#f4f4f4', finColor: '#111111', finStroke: '#f4f4f4' },
  racingbulls: { noseColor: '#d81020', noseStroke: '#f6f6f8', finColor: '#ffffff', finStroke: '#0c2368' },
  cadillac:    { noseColor: '#111111', noseStroke: '#f2f4f5', finColor: '#ffffff', finStroke: '#101218' },
};

const FONT_NUM = "'Saira Condensed','Titillium Web',Impact,'Arial Narrow',Arial,sans-serif";

function hexLuma(hex) {
  if (!hex || typeof hex !== 'string') return 0.35;
  const h = hex.replace('#', '');
  if (h.length !== 6) return 0.35;
  const r = parseInt(h.slice(0, 2), 16) / 255;
  const g = parseInt(h.slice(2, 4), 16) / 255;
  const b = parseInt(h.slice(4, 6), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function normalizeQuality(q) {
  if (q === 'low') return 'low';
  if (q === 'med' || q === 'medium') return 'med';
  return 'high';
}

function maxAniso(renderer, quality, hero) {
  const cap = renderer && renderer.capabilities ? renderer.capabilities.getMaxAnisotropy() : 16;
  const want = hero || quality === 'high' ? 16 : quality === 'med' ? 8 : 4;
  return Math.max(1, Math.min(cap, want));
}

function vramBytesForCanvas(w, h, mipmaps = true) {
  return w * h * 4 * (mipmaps ? 4 / 3 : 1);
}

function targetAtlasSize(tier, isPlayer, isHero) {
  if (isHero) {
    if (tier === 'low') return 1024;
    if (tier === 'med') return 2048;
    return 4096;
  }
  if (tier === 'low') return 512;
  if (tier === 'med') return isPlayer ? 1024 : 512;
  // high / ultra: player 2048 + 10 AI 1024 keeps 11 teams at 74.7 MB (< 105 MB headroom)
  return isPlayer ? 2048 : 1024;
}

function targetHelmetSize(tier, isPlayer) {
  if (tier === 'low') return isPlayer ? 256 : 128;
  return isPlayer ? 512 : 256;
}

function resolveTeam(teamOrId) {
  if (!teamOrId) return teamById.ferrari || Object.values(teamById)[0];
  if (typeof teamOrId === 'string') {
    return teamById[teamOrId] || teamById[teamOrId.toLowerCase()] || Object.values(teamById)[0];
  }
  if (teamOrId.id && teamById[teamOrId.id]) {
    if (teamOrId === teamById[teamOrId.id]) return teamOrId;
    return Object.assign({}, teamById[teamOrId.id], teamOrId);
  }
  return teamOrId;
}

export function primaryDriversForTeam(teamOrId) {
  const teamObj = resolveTeam(teamOrId);
  if (Array.isArray(teamObj.drivers) && teamObj.drivers.length > 0) {
    const resolved = teamObj.drivers.map((id) => (typeof id === 'string' ? driverById[id] : id)).filter(Boolean);
    if (resolved.length > 0) return resolved;
  }
  const race = DRIVERS.filter((d) => d.team === teamObj.id && d.role !== 'reserve');
  return race.length > 0 ? race : DRIVERS.filter((d) => d.team === teamObj.id);
}

function resolveDriver(driverOrId, teamObj, numberOverride) {
  if (typeof driverOrId === 'string') {
    const found = driverById[driverOrId] || DRIVERS.find((d) => d.id === driverOrId);
    if (found) return found;
  } else if (driverOrId && typeof driverOrId === 'object') {
    if (driverOrId.id && driverById[driverOrId.id]) {
      return Object.assign({}, driverById[driverOrId.id], driverOrId);
    }
    if (driverOrId.id || driverOrId.name || driverOrId.code || driverOrId.num != null) {
      return driverOrId;
    }
  }
  const teamId = teamObj && teamObj.id;
  if (numberOverride != null && numberOverride !== '') {
    const byNum = DRIVERS.find((d) => (!teamId || d.team === teamId) && String(d.num) === String(numberOverride));
    if (byNum) return byNum;
  }
  const primary = primaryDriversForTeam(teamObj);
  return primary[0] || DRIVERS[0];
}

function driverCodeFor(driverObj, codeOverride) {
  if (codeOverride != null && String(codeOverride).trim()) {
    return String(codeOverride).trim().toUpperCase().slice(0, 3);
  }
  if (!driverObj) return '';
  if (driverObj.code) return String(driverObj.code).trim().toUpperCase().slice(0, 3);
  if (driverObj.short) return String(driverObj.short).trim().toUpperCase().slice(0, 3);
  const nm = String(driverObj.lastName || driverObj.name || driverObj.id || '').trim();
  const parts = nm.split(/\s+/);
  const last = (parts[parts.length - 1] || '').replace(/[^A-Za-z]/g, '');
  return last.toUpperCase().slice(0, 3);
}

function isSecondCar(teamObj, driverObj, secondOverride) {
  if (secondOverride != null) return !!secondOverride;
  if (!teamObj || !driverObj) return false;
  if (Array.isArray(teamObj.drivers) && teamObj.drivers.length >= 2) {
    const ids = teamObj.drivers.map((d) => (typeof d === 'string' ? d : d && d.id));
    return ids.indexOf(driverObj.id) === 1;
  }
  const primary = primaryDriversForTeam(teamObj);
  return primary.length >= 2 && primary[1].id === driverObj.id;
}

export function paintFinishForTeam(teamObj, baseFinish) {
  const lv = teamObj && teamObj.livery;
  if (lv && lv.finish) {
    if (lv.finish === 'matte' || lv.finish === 'satin' || lv.finish === 'metallic' || lv.finish === 'gloss' || lv.finish === 'pearl' || lv.finish === 'chrome') {
      return lv.finish;
    }
  }
  const pt = paintOf(teamObj);
  if (pt === 'look') {
    const lk = lookOf(teamObj);
    if (lk && lk.livery && lk.livery.finish) return lk.livery.finish;
  }
  if (teamObj && TEAM_PAINT_FINISH[teamObj.id]) return TEAM_PAINT_FINISH[teamObj.id];
  if (baseFinish === 'matte') return 'matte';
  return 'gloss';
}

function makeResizedCanvas(srcCanvas, targetW, targetH) {
  const cv = document.createElement('canvas');
  cv.width = targetW;
  cv.height = targetH;
  const ctx = cv.getContext('2d');
  if (ctx && srcCanvas) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, targetW, targetH);
    ctx.drawImage(srcCanvas, 0, 0, targetW, targetH);
  }
  return cv;
}

function blitResizedCanvas(srcCanvas, dstCanvas) {
  if (!srcCanvas || !dstCanvas) return;
  const ctx = dstCanvas.getContext('2d');
  if (!ctx) return;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.clearRect(0, 0, dstCanvas.width, dstCanvas.height);
  ctx.drawImage(srcCanvas, 0, 0, dstCanvas.width, dstCanvas.height);
}

// ---------------------------------------------------------------------------
// Preloading & Stats
// ---------------------------------------------------------------------------

let preloadPromise = null;
let helmetPreloaded = false;
let helmetPreloadPromise = null;

function ensureHelmetPreloaded() {
  if (helmetPreloaded) return Promise.resolve();
  if (!helmetPreloadPromise) {
    helmetPreloadPromise = Promise.resolve()
      .then(() => preloadHelmetAssets())
      .then(() => { helmetPreloaded = true; })
      .catch(() => null);
  }
  return helmetPreloadPromise;
}

export function preloadAllLiveryAssets() {
  if (preloadPromise) return preloadPromise;
  preloadPromise = Promise.all([
    Promise.resolve().then(() => preloadLiveryAssets()).catch(() => null),
    ensureHelmetPreloaded(),
  ]);
  return preloadPromise;
}

export function liveryStats() {
  let atlasBytes = 0;
  const atlasSizes = [];
  for (const e of atlasCache.values()) {
    const w = e.canvas ? e.canvas.width : e.size;
    const h = e.canvas ? e.canvas.height : e.size;
    const b = vramBytesForCanvas(w, h, true);
    atlasBytes += b;
    atlasSizes.push({ team: e.teamId, size: `${w}x${h}`, vramMB: +(b / (1024 * 1024)).toFixed(2), refs: e.refs });
  }
  let numberBytes = 0;
  for (const e of numberDecalCache.values()) {
    numberBytes += vramBytesForCanvas(e.canvas.width, e.canvas.height, true);
  }
  let wheelCoverBytes = 0;
  for (const e of wheelCoverCache.values()) {
    wheelCoverBytes += vramBytesForCanvas(e.canvas.width, e.canvas.height, true);
  }
  let helmetBytes = 0;
  for (const e of helmetCache.values()) {
    helmetBytes += vramBytesForCanvas(e.canvas.width, e.canvas.height, true);
  }
  const suits = suitAtlasStats();
  const suitBytes = suits.vramMB * 1024 * 1024;
  const totalBytes = atlasBytes + numberBytes + wheelCoverBytes + helmetBytes + suitBytes;
  const teamCount = atlasCache.size || 1;
  return {
    atlases: atlasCache.size,
    numberDecals: numberDecalCache.size,
    wheelCovers: wheelCoverCache.size,
    helmets: helmetCache.size,
    suits: suits.count,
    wheelSets: wheelCache.size,
    atlasVramMB: +(atlasBytes / (1024 * 1024)).toFixed(2),
    numberVramMB: +(numberBytes / (1024 * 1024)).toFixed(2),
    wheelCoverVramMB: +(wheelCoverBytes / (1024 * 1024)).toFixed(2),
    helmetVramMB: +(helmetBytes / (1024 * 1024)).toFixed(2),
    suitVramMB: suits.vramMB,
    totalVramMB: +(totalBytes / (1024 * 1024)).toFixed(2),
    avgAtlasPerTeamMB: +(atlasBytes / teamCount / (1024 * 1024)).toFixed(2),
    prep: liveryPrepStats(),
    atlasDetails: atlasSizes,
  };
}

// ---------------------------------------------------------------------------
// Shared Team Atlas Acquisition (1 atlas per team pair; in-place hero upgrade)
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Session-persistent bounded LRU cache (disposes hero >2048 immediately)
// ---------------------------------------------------------------------------
const MAX_IDLE_ATLAS = 14;
const MAX_IDLE_HELMET = 28;

function evictIdleAtlasIfNeeded() {
  const idle = [];
  for (const e of atlasCache.values()) {
    if (e.refs <= 0) idle.push(e);
  }
  if (idle.length <= MAX_IDLE_ATLAS) return;
  idle.sort((a, b) => (a.idleAt || 0) - (b.idleAt || 0));
  const drop = idle.length - MAX_IDLE_ATLAS;
  for (let i = 0; i < drop; i++) {
    const e = idle[i];
    e.dead = true;
    e.map.dispose();
    if (e.base && typeof e.base.release === 'function') e.base.release();
    atlasCache.delete(e.key);
  }
}

function evictIdleHelmetIfNeeded() {
  const idle = [];
  for (const e of helmetCache.values()) {
    if (e.refs <= 0) idle.push(e);
  }
  if (idle.length <= MAX_IDLE_HELMET) return;
  idle.sort((a, b) => (a.idleAt || 0) - (b.idleAt || 0));
  const drop = idle.length - MAX_IDLE_HELMET;
  for (let i = 0; i < drop; i++) {
    const e = idle[i];
    e.dead = true;
    e.material.dispose();
    e.map.dispose();
    helmetCache.delete(e.key);
  }
}

export function clearSessionLiveryCache() {
  for (const e of [...atlasCache.values()]) {
    if (e.refs <= 0) {
      e.dead = true;
      e.map.dispose();
      if (e.base && typeof e.base.release === 'function') e.base.release();
      atlasCache.delete(e.key);
    }
  }
  for (const e of [...helmetCache.values()]) {
    if (e.refs <= 0) {
      e.dead = true;
      e.material.dispose();
      e.map.dispose();
      helmetCache.delete(e.key);
    }
  }
}

function acquireSourceLivery(teamObj, targetSize, numStr) {
  // js/livery.js SIZE = { hero: 4096, high: 2048, med: 1024, low: 768 }
  // Skip only the throwaway pre-preload paint pass (deferInitialPaint: true); each team paints once before ready resolves.
  const common = { number: numStr, deferInitialPaint: true };
  if (targetSize >= 4096) {
    return getLivery(teamObj, { ...common, quality: 'high', hero: true, player: true });
  }
  if (targetSize >= 2048) {
    return getLivery(teamObj, { ...common, quality: 'high', hero: false, player: true });
  }
  if (targetSize >= 1024) {
    return getLivery(teamObj, { ...common, quality: 'med', hero: false, player: false });
  }
  return getLivery(teamObj, { ...common, quality: 'low', hero: false, player: false });
}

/**
 * Acquire a shared team livery atlas bound to UV channel 2 ('uv2').
 *
 * By default (shareTeamAtlas: true), both cars of a team pair share ONE single GPU atlas
 * texture (number: '' on the base atlas; individual car numbers & driver codes render via
 * Decal_Number). Hero views (showroom / livery editor / studio sheets) pass hero: true for
 * 4096x4096 sharpness without affecting race VRAM budgets.
 */
export function liveryFor(team, opts = {}) {
  const {
    quality = 'high',
    number = '',
    hero = false,
    player = false,
    shareTeamAtlas = true,
    renderer = null,
    anisotropy = null,
  } = opts;

  const teamObj = resolveTeam(team);
  const tier = normalizeQuality(quality);
  const isHero = !!hero;
  const isPlayer = !!player;
  const wantSize = targetAtlasSize(tier, isPlayer, isHero);
  const atlasNumber = shareTeamAtlas ? '' : (number != null ? String(number) : '');
  const baseKey = liveryKey(teamObj, atlasNumber);
  const cacheKey = `${baseKey}|${tier}|${isHero ? 'h' : 'r'}`;

  let entry = atlasCache.get(cacheKey);
  const aniso = anisotropy != null ? anisotropy : maxAniso(renderer, tier, isHero || isPlayer);

  const syncAfterReady = (ent, srcBase) => {
    if (ent.dead || ent.base !== srcBase) return false;
    if (ent.ownsCanvas) blitResizedCanvas(srcBase.canvas, ent.canvas);
    ent.map.needsUpdate = true;
    return true;
  };

  if (!entry) {
    const base = acquireSourceLivery(teamObj, wantSize, atlasNumber);
    const needsClone = !!(base.canvas && base.canvas.width !== wantSize);
    const canvas = needsClone ? makeResizedCanvas(base.canvas, wantSize, wantSize) : base.canvas;

    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.flipY = true;
    map.channel = LIVERY_UV_CHANNEL;
    map.anisotropy = aniso;
    map.generateMipmaps = true;
    map.minFilter = THREE.LinearMipmapLinearFilter;
    map.magFilter = THREE.LinearFilter;
    map.wrapS = THREE.ClampToEdgeWrapping;
    map.wrapT = THREE.ClampToEdgeWrapping;
    map.name = `livery-uv2-${teamObj.id}-${wantSize}`;
    map.needsUpdate = true;

    const finish = paintFinishForTeam(teamObj, base.finish);

    entry = {
      key: cacheKey,
      teamId: teamObj.id,
      team: teamObj,
      tier,
      size: wantSize,
      base,
      canvas,
      ownsCanvas: needsClone,
      map,
      finish,
      refs: 0,
      dead: false,
      idleAt: 0,
      ready: null,
    };
    atlasCache.set(cacheKey, entry);

    entry.ready = Promise.all([
      Promise.resolve().then(() => ensureLiveryAssets(teamObj)).catch(() => null),
      Promise.resolve(base.ready).catch(() => null),
    ]).then(() => syncAfterReady(entry, base)).catch(() => false);
  } else if (wantSize > entry.size) {
    // Player car arrived after its AI teammate: upgrade the shared team atlas in-place
    // so the team still uses ONE single GPU texture instead of allocating two.
    const oldBase = entry.base;
    const newBase = acquireSourceLivery(teamObj, wantSize, atlasNumber);
    const needsClone = !!(newBase.canvas && newBase.canvas.width !== wantSize);
    const newCanvas = needsClone ? makeResizedCanvas(newBase.canvas, wantSize, wantSize) : newBase.canvas;

    entry.base = newBase;
    entry.size = wantSize;
    entry.canvas = newCanvas;
    entry.ownsCanvas = needsClone;
    entry.map.image = newCanvas;
    entry.map.anisotropy = Math.max(entry.map.anisotropy || 1, aniso);
    entry.map.name = `livery-uv2-${teamObj.id}-${wantSize}`;
    entry.map.needsUpdate = true;

    if (oldBase && typeof oldBase.release === 'function') oldBase.release();

    entry.ready = Promise.all([
      Promise.resolve().then(() => ensureLiveryAssets(teamObj)).catch(() => null),
      Promise.resolve(newBase.ready).catch(() => null),
    ]).then(() => syncAfterReady(entry, newBase)).catch(() => false);
  } else if (entry.refs === 0) {
    entry.map.needsUpdate = true;
  }

  entry.idleAt = 0;
  entry.refs++;
  let released = false;

  return {
    key: entry.key,
    teamId: entry.teamId,
    team: entry.team,
    size: entry.size,
    map: entry.map,
    canvas: entry.canvas,
    finish: entry.finish,
    paintFinish: entry.finish,
    ready: entry.ready,
    paintMaterial(extra = {}) {
      return fallbackPaintMaterialFor(entry, extra);
    },
    release() {
      if (released) return;
      released = true;
      if (--entry.refs <= 0) {
        entry.refs = 0;
        // Dispose hero (>2048) atlases immediately; keep race atlases warm in session LRU cache
        if (entry.size > 2048) {
          entry.dead = true;
          entry.map.dispose();
          if (entry.base && typeof entry.base.release === 'function') entry.base.release();
          atlasCache.delete(entry.key);
        } else {
          entry.idleAt = Date.now();
          evictIdleAtlasIfNeeded();
        }
      }
    },
  };
}

function fallbackPaintMaterialFor(entry, extra = {}) {
  const mk = `${entry.key}|${extra.finish || entry.finish}`;
  let mat = paintMatCache.get(mk);
  if (!mat) {
    const lvCols = (entry.team && entry.team.livery && entry.team.livery.colors) || {};
    mat = createPaintMaterial({
      team: {
        color: lvCols.base || entry.team.color || '#d01820',
        color2: lvCols.secondary || entry.team.color2 || '#14161c',
        accent: lvCols.accent || entry.team.accent || '#ffffff',
        finish: extra.finish || entry.finish,
      },
      finish: extra.finish || entry.finish,
      liveryMap: entry.map,
      useUv2: false,
      name: `livery-paint-${entry.teamId}`,
    });
    paintMatCache.set(mk, mat);
  }
  return mat;
}

export function paintMaterialOptionsForLivery(livery, extra = {}) {
  if (!livery) return Object.assign({}, extra);
  return Object.assign(
    {
      liveryMap: livery.map,
      useUv2: false,
      finish: livery.paintFinish || livery.finish || 'gloss',
    },
    extra
  );
}

export function attachLiveryToPaintMaterial(material, livery) {
  if (!material || !livery || !livery.map) return material;
  material.map = livery.map;
  if (material.color) material.color.setHex(0xffffff);
  if (material.userData && material.userData.paintUniforms && material.userData.paintUniforms.uOpticsParams) {
    material.userData.paintUniforms.uOpticsParams.value.z = 1.0;
  }
  material.needsUpdate = true;
  return material;
}

// ---------------------------------------------------------------------------
// Per-Car Race Number & Driver Code Decal (isotropic 1:1 nose & shark-fin UV)
// ---------------------------------------------------------------------------

function resolveNumberSpec(teamObj) {
  const mode = paintOf(teamObj);
  if (mode === 'team' && teamObj && TEAM_NUMBER_SPEC[teamObj.id]) {
    return TEAM_NUMBER_SPEC[teamObj.id];
  }
  const lk = mode === 'look' ? lookOf(teamObj) : null;
  const lvCols = (lk && lk.livery && lk.livery.colors) || (teamObj && teamObj.livery && teamObj.livery.colors) || {};
  const noseBg = lvCols.base || (lk && lk.color) || (teamObj && teamObj.color) || '#1c1e26';
  const finBg = lvCols.secondary || lvCols.base || (lk && lk.color) || (teamObj && (teamObj.color2 || teamObj.color)) || '#1c1e26';
  const noseLight = hexLuma(noseBg) > 0.56;
  const finLight = hexLuma(finBg) > 0.56;
  const numOverride = teamObj && teamObj.livery && teamObj.livery.areas && teamObj.livery.areas.number;
  return {
    noseColor: numOverride || (noseLight ? '#12141a' : '#ffffff'),
    noseStroke: noseLight ? '#f4f6f8' : '#101218',
    finColor: numOverride || (finLight ? '#12141a' : '#ffffff'),
    finStroke: finLight ? '#f4f6f8' : '#101218',
  };
}

function drawNumberCanvas(canvas, numStr, teamObj, driverCode = '') {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  if (!numStr && !driverCode) return;

  const spec = resolveNumberSpec(teamObj);
  const twoDigits = numStr.length >= 2;
  const codeStr = driverCode ? String(driverCode).trim().toUpperCase().slice(0, 3) : '';

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';

  // Left half (u in [0.02..0.46], v in [0.06..0.94]): Nose top race number.
  // Isotropic 1:1 square on the nose (0.24 m x 0.24 m mapped to 0.44*W x 0.88*H with W=2*H).
  // Scale (1, 1) preserves true typographic proportions with zero squash or stretch!
  if (numStr) {
    const noseCx = W * 0.24;
    const noseCy = H * 0.50;
    const noseFontPx = Math.round(H * (twoDigits ? 0.52 : 0.60));

    ctx.save();
    ctx.translate(noseCx, noseCy);
    ctx.font = `italic 900 ${noseFontPx}px ${FONT_NUM}`;
    ctx.lineWidth = Math.max(2.5, noseFontPx * 0.085);
    ctx.strokeStyle = spec.noseStroke;
    ctx.strokeText(numStr, 0, 0, W * 0.38);
    ctx.fillStyle = spec.noseColor;
    ctx.fillText(numStr, 0, 0, W * 0.38);
    ctx.restore();
  }

  // Right half (u in [0.51..0.99], v in [0.275..0.725]): Shark fin driver code + race number.
  // Isotropic 1:1 box (0.46 m x 0.215 m mapped to 0.48*W x 0.45*H with W=2*H).
  // Both left and right sides read upright and left-to-right!
  const finCx = W * 0.75;
  if (codeStr && numStr) {
    // FIA 2026 style: crisp 3-letter driver code above bold race number
    const codeFontPx = Math.round(H * 0.125);
    const finFontPx = Math.round(H * (twoDigits ? 0.255 : 0.275));

    ctx.save();
    ctx.translate(finCx, H * 0.365);
    ctx.font = `900 ${codeFontPx}px ${FONT_NUM}`;
    ctx.lineWidth = Math.max(2.0, codeFontPx * 0.14);
    ctx.strokeStyle = spec.finStroke;
    ctx.strokeText(codeStr, 0, 0, W * 0.38);
    ctx.fillStyle = spec.finColor;
    ctx.fillText(codeStr, 0, 0, W * 0.38);
    ctx.restore();

    ctx.save();
    ctx.translate(finCx, H * 0.575);
    ctx.font = `italic 900 ${finFontPx}px ${FONT_NUM}`;
    ctx.lineWidth = Math.max(2.5, finFontPx * 0.09);
    ctx.strokeStyle = spec.finStroke;
    ctx.strokeText(numStr, 0, 0, W * 0.40);
    ctx.fillStyle = spec.finColor;
    ctx.fillText(numStr, 0, 0, W * 0.40);
    ctx.restore();
  } else if (numStr) {
    const finFontPx = Math.round(H * (twoDigits ? 0.34 : 0.38));
    ctx.save();
    ctx.translate(finCx, H * 0.50);
    ctx.font = `italic 900 ${finFontPx}px ${FONT_NUM}`;
    ctx.lineWidth = Math.max(2.5, finFontPx * 0.09);
    ctx.strokeStyle = spec.finStroke;
    ctx.strokeText(numStr, 0, 0, W * 0.40);
    ctx.fillStyle = spec.finColor;
    ctx.fillText(numStr, 0, 0, W * 0.40);
    ctx.restore();
  } else if (codeStr) {
    const codeFontPx = Math.round(H * 0.22);
    ctx.save();
    ctx.translate(finCx, H * 0.50);
    ctx.font = `900 ${codeFontPx}px ${FONT_NUM}`;
    ctx.lineWidth = Math.max(2.5, codeFontPx * 0.12);
    ctx.strokeStyle = spec.finStroke;
    ctx.strokeText(codeStr, 0, 0, W * 0.40);
    ctx.fillStyle = spec.finColor;
    ctx.fillText(codeStr, 0, 0, W * 0.40);
    ctx.restore();
  }

  ctx.restore();
}

export function numberDecalFor(team, number, opts = {}) {
  const { quality = 'high', renderer = null, finish = null, driverCode = '', hero = false, player = false } = opts;
  const teamObj = resolveTeam(team);
  const tier = normalizeQuality(quality);
  const numStr = number != null && number !== '' ? String(number).trim() : '';
  const codeStr = driverCode ? String(driverCode).trim().toUpperCase().slice(0, 3) : '';
  const W = hero
    ? (tier === 'low' ? 256 : 1024)
    : (player ? (tier === 'low' ? 256 : 512) : (tier === 'low' ? 128 : 256));
  const H = W >> 1;
  const fin = finish || paintFinishForTeam(teamObj);
  const spec = resolveNumberSpec(teamObj);
  const key = `${teamObj.id}|${numStr}|${codeStr}|${W}x${H}|${fin}|${spec.noseColor}|${spec.finColor}`;

  let entry = numberDecalCache.get(key);
  if (!entry) {
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    drawNumberCanvas(canvas, numStr, teamObj, codeStr);

    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.flipY = true;
    map.anisotropy = maxAniso(renderer, tier, hero || player);
    map.generateMipmaps = true;
    map.minFilter = THREE.LinearMipmapLinearFilter;
    map.magFilter = THREE.LinearFilter;
    map.wrapS = THREE.ClampToEdgeWrapping;
    map.wrapT = THREE.ClampToEdgeWrapping;
    map.name = `livery-number-${teamObj.id}-${numStr || 'none'}-${codeStr || 'x'}`;
    map.needsUpdate = true;

    const isMatte = fin === 'matte';
    const material = new THREE.MeshPhysicalMaterial({
      name: 'livery_number',
      map,
      transparent: true,
      alphaTest: 0.04,
      depthWrite: false,
      roughness: isMatte ? 0.56 : 0.24,
      metalness: 0.0,
      clearcoat: isMatte ? 0.08 : 0.85,
      clearcoatRoughness: isMatte ? 0.35 : 0.08,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      side: THREE.FrontSide,
    });
    material.userData.role = 'decal';
    material.userData.liveryNumber = true;

    entry = { key, canvas, map, material, refs: 0, dead: false };
    numberDecalCache.set(key, entry);

    // Repaint once web fonts settle so Saira Condensed / Titillium Web are crisp
    if (typeof document !== 'undefined' && document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        if (entry.dead) return;
        drawNumberCanvas(entry.canvas, numStr, teamObj, codeStr);
        entry.map.needsUpdate = true;
      }).catch(() => {});
    }
  }

  entry.refs++;
  let released = false;
  return {
    key: entry.key,
    map: entry.map,
    material: entry.material,
    release() {
      if (released) return;
      released = true;
      if (--entry.refs <= 0) {
        entry.dead = true;
        entry.material.dispose();
        entry.map.dispose();
        numberDecalCache.delete(entry.key);
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Wheel Cover Livery (WheelCover_FL/FR/RL/RR native planar UV0, flipY=false)
// ---------------------------------------------------------------------------

function resolveWheelCoverSpec(teamObj) {
  const lk = paintOf(teamObj) === 'look' ? lookOf(teamObj) : null;
  const cover = lk
    ? ((lk.wheels && lk.wheels.cover) || null)
    : ((teamObj && teamObj.livery && teamObj.livery.areas && teamObj.livery.areas.wheelCovers) || null);
  const ring = (lk && lk.wheels && lk.wheels.ring) || null;
  let brand = null;
  try { brand = resolveSlots(teamObj || {}).wheelCover || null; } catch { brand = null; }
  return { cover, ring, brand };
}

function paintWheelCoverCanvas(canvas, spec) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return new Set();
  const S = canvas.width;
  const cx = S * 0.5;
  const cy = S * 0.5;
  const R = S * 0.485;
  const baseHex = spec.cover || '#17191f';

  ctx.clearRect(0, 0, S, S);
  // Subtle radial shading over the aero wheel disc
  const grad = ctx.createRadialGradient(cx, cy, R * 0.14, cx, cy, R);
  grad.addColorStop(0, baseHex);
  grad.addColorStop(0.86, baseHex);
  grad.addColorStop(1, '#0d0f14');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, S, S);

  // Subtle concentric aero dish groove
  ctx.strokeStyle = hexLuma(baseHex) > 0.5 ? 'rgba(0,0,0,0.14)' : 'rgba(255,255,255,0.08)';
  ctx.lineWidth = Math.max(1.5, S * 0.008);
  ctx.beginPath();
  ctx.arc(cx, cy, R * 0.78, 0, Math.PI * 2);
  ctx.stroke();

  // Outer accent ring (e.g. gold rim on Gucci Racing Alpine)
  if (spec.ring) {
    ctx.strokeStyle = spec.ring;
    ctx.lineWidth = Math.max(3, S * 0.026);
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.91, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Central wheel nut recess
  ctx.fillStyle = '#0e1015';
  ctx.beginPath();
  ctx.arc(cx, cy, R * 0.18, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.lineWidth = Math.max(1, S * 0.006);
  ctx.beginPath();
  ctx.arc(cx, cy, R * 0.18, 0, Math.PI * 2);
  ctx.stroke();

  // Partner logo on the wheel cover (slot wheelCover): two upright marks opposite each other,
  // drawn directly from real artwork under assets/logos via placeBrand.
  if (!spec.brand) return new Set();
  return withMissing(() => {
    const bw = R * 0.68;
    const bh = R * 0.21;
    const hc = R * 0.29;
    const offset = R * 0.50;
    for (let k = 0; k < 2; k++) {
      ctx.save();
      ctx.translate(cx, cy);
      if (k === 1) ctx.rotate(Math.PI);
      ctx.translate(0, -offset);
      placeBrand(ctx, spec.brand, bw, bh, { hc, surface: baseHex, mark: false });
      ctx.restore();
    }
  });
}

export function wheelCoverFor(team, opts = {}) {
  const { quality = 'high', renderer = null, hero = false } = opts;
  const teamObj = resolveTeam(team);
  const spec = resolveWheelCoverSpec(teamObj);
  if (!spec.cover && !spec.brand && !spec.ring) return null;

  const tier = normalizeQuality(quality);
  const size = hero ? (tier === 'low' ? 256 : 512) : (tier === 'low' ? 128 : 256);
  const key = `${spec.cover || 'carbon'}|${spec.brand || ''}|${spec.ring || ''}|${size}`;

  let entry = wheelCoverCache.get(key);
  if (!entry) {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    let miss = paintWheelCoverCanvas(canvas, spec);

    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.flipY = false; // WheelCover_FL/FR/RL/RR UV0 has v=0.03 at top, u left->right on both sides
    map.channel = 0;
    map.anisotropy = maxAniso(renderer, tier, hero);
    map.generateMipmaps = true;
    map.minFilter = THREE.LinearMipmapLinearFilter;
    map.magFilter = THREE.LinearFilter;
    map.wrapS = THREE.ClampToEdgeWrapping;
    map.wrapT = THREE.ClampToEdgeWrapping;
    map.name = `livery-wheelcover-${teamObj.id}-${size}`;
    map.needsUpdate = true;

    const isPainted = !!spec.cover;
    const material = new THREE.MeshPhysicalMaterial({
      name: `livery-wheelcover-mat-${teamObj.id}`,
      map,
      color: 0xffffff,
      roughness: isPainted ? 0.30 : 0.40,
      metalness: isPainted ? 0.14 : 0.22,
      clearcoat: isPainted ? 0.72 : 0.38,
      clearcoatRoughness: isPainted ? 0.12 : 0.22,
      envMapIntensity: 0.95,
    });
    material.userData.role = 'wheel_cover';
    material.userData.liveryWheelCover = true;

    entry = { key, canvas, map, material, refs: 0, dead: false, ready: Promise.resolve(true) };
    wheelCoverCache.set(key, entry);

    if (miss.size > 0) {
      entry.ready = (async () => {
        for (let pass = 0; pass < 3 && miss.size > 0; pass++) {
          await loadMissing(miss);
          if (entry.dead) return false;
          miss = paintWheelCoverCanvas(entry.canvas, spec);
          entry.map.needsUpdate = true;
        }
        return true;
      })().catch(() => false);
    }
  }

  entry.refs++;
  let released = false;
  return {
    key: entry.key,
    map: entry.map,
    material: entry.material,
    ready: entry.ready,
    release() {
      if (released) return;
      released = true;
      if (--entry.refs <= 0) {
        entry.dead = true;
        entry.material.dispose();
        entry.map.dispose();
        wheelCoverCache.delete(entry.key);
      }
    },
  };
}

// The detailed wheel has its own controls texture. Put just the SW patch on
// its flat top, in the spinning group. The car owns the shared atlas.
export function setSteeringPartner(wheel, car) {
  const map = car && car.liveryMap;
  const old = wheel.partner;
  if (!map || !resolveSlots(car.team).steeringWheel) {
    if (old) {
      old.removeFromParent();
      old.material.dispose();
      old.geometry.dispose();
      wheel.partner = null;
    }
    return;
  }
  if (old) { old.material.map = map; return; }
  const geo = new THREE.PlaneGeometry(0.107, 0.019);
  geo.rotateX(-Math.PI / 2).translate(0, 0, WHEEL_TOP.z);
  const decal = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
    map, roughness: 0.52, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  }));
  projectSteeringWheelUv(decal);
  decal.position.set(0, 0.09115, -WHEEL_TOP.z);
  decal.name = 'SteeringPartner';
  decal.receiveShadow = true;
  wheel.group.add(decal);
  wheel.partner = decal;
}

// ---------------------------------------------------------------------------
// T-Cam, Wheels, Helmets, and Driver Racewear Contract
// ---------------------------------------------------------------------------

export function tcamMaterialFor(second = false) {
  const key = second ? '2' : '1';
  let mat = tcamMatCache.get(key);
  if (!mat) {
    mat = new THREE.MeshPhysicalMaterial({
      name: second ? 'tcam-yellow' : 'tcam-black',
      color: second ? 0xffe600 : 0x121317,
      roughness: second ? 0.22 : 0.32,
      metalness: 0.05,
      clearcoat: 0.85,
      clearcoatRoughness: 0.08,
    });
    tcamMatCache.set(key, mat);
  }
  return mat;
}

export function wheelSetFor(team, opts = {}) {
  const { compound = 'S' } = opts;
  const teamObj = resolveTeam(team);
  const spec = resolveWheelCoverSpec(teamObj);
  const key = `${teamObj.id}|${compound}|${spec.cover || ''}|${spec.brand || ''}|${spec.ring || ''}`;
  let entry = wheelCache.get(key);
  if (!entry) {
    if (!wheelsAcquired) {
      acquireWheels();
      wheelsAcquired = true;
    }
    const raw = getWheelMaterials(compound, spec.cover, spec.brand, spec.ring);
    entry = { key, raw, refs: 0 };
    wheelCache.set(key, entry);
  }
  entry.refs++;
  let released = false;
  return {
    key: entry.key,
    cover: entry.raw && entry.raw.cover ? entry.raw.cover : null,
    sharp: entry.raw && entry.raw.sharp ? entry.raw.sharp : null,
    blur: entry.raw && entry.raw.blur ? entry.raw.blur : null,
    compoundColor: COMPOUND_COLOR[compound] || '#e10600',
    release() {
      if (released) return;
      released = true;
      if (--entry.refs <= 0) wheelCache.delete(entry.key);
    },
  };
}

/**
 * Acquire a per-driver helmet texture and material.
 * Defaults to uvChannel = 0, flipY = false to match f1car_ai_helmet.glb and cockpit/driver.js.
 * Enforces Lewis Hamilton's personal Perplexity crown mark at >= 1024 on all tiers (CONTRACT.md C).
 */
export function helmetFor(driver, team, opts = {}) {
  const {
    quality = 'high',
    player = false,
    hero = false,
    uvChannel = 0,
    flipY = false,
    renderer = null,
    anisotropy = null,
  } = opts;

  const teamObj = resolveTeam(team);
  const driverObj = resolveDriver(driver, teamObj, opts.number);
  const tier = normalizeQuality(quality);
  const hasPersonalCrown = !!(driverObj && personalMark(driverObj.id, 'helmetTop'));
  let targetSize = opts.size || (hero ? 1024 : targetHelmetSize(tier, !!player));
  if (hasPersonalCrown) targetSize = Math.max(1024, targetSize);

  const skinKey = helmetSkinKey(driverObj, teamObj, targetSize);
  const cacheKey = `${skinKey}|${targetSize}|ch${uvChannel}|f${flipY ? 1 : 0}`;

  // Paints the skin into the entry. -> the logo files the paint wanted and did not have (null once the entry is gone).
  const paintIntoEntry = (ent) => {
    if (ent.dead) return null;
    let repainted = null;
    const miss = withMissing(() => { repainted = paintHelmetSkin(ent.driver, ent.team, ent.size, { trackMissing: true, model: true }); });
    const nextSrc = repainted && repainted.canvas ? repainted.canvas : repainted;
    if (nextSrc && nextSrc !== ent.canvas) {
      blitResizedCanvas(nextSrc, ent.canvas);
      nextSrc.width = nextSrc.height = 1;
    }
    ent.map.needsUpdate = true;
    return miss;
  };
  // A partner that sits on the helmet only is not among the logos the car needs (ensureLiveryAssets loads those), so a
  // paint can come back without it: its file is loaded and the skin is painted again, until nothing is missing.
  const paintUntilComplete = async (ent) => {
    for (let pass = 0; pass < 4; pass++) {
      const miss = paintIntoEntry(ent);
      if (!miss) return false;
      if (!miss.size || !(await loadMissing(miss))) break;
    }
    return true;
  };

  let entry = helmetCache.get(cacheKey);
  if (!entry) {
    let canvas;
    let matte;
    let initialComplete = false;

    if (!helmetPreloaded) {
      // Skip the redundant pre-preload pixel pass; paint once with full assets before entry.ready resolves.
      const info = helmetFinishInfo(driverObj, teamObj);
      matte = !!info.matte;
      canvas = document.createElement('canvas');
      canvas.width = canvas.height = targetSize;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = info.base || '#1d2028';
        ctx.fillRect(0, 0, targetSize, targetSize);
      }
    } else {
      const painted = paintHelmetSkin(driverObj, teamObj, targetSize, { trackMissing: true, model: true });
      const srcCanvas = painted && painted.canvas ? painted.canvas : painted;
      canvas = srcCanvas && srcCanvas.width !== targetSize
        ? makeResizedCanvas(srcCanvas, targetSize, targetSize)
        : (srcCanvas || document.createElement('canvas'));
      matte = !!(painted && painted.matte);
      initialComplete = !!(painted && painted.missing === 0 && (!hasPersonalCrown || painted.crown === 'file'));
    }

    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.flipY = !!flipY;
    map.channel = uvChannel;
    map.anisotropy = anisotropy != null ? anisotropy : maxAniso(renderer, tier, !!(player || hero || hasPersonalCrown));
    map.generateMipmaps = true;
    map.minFilter = THREE.LinearMipmapLinearFilter;
    map.magFilter = THREE.LinearFilter;
    map.wrapS = THREE.ClampToEdgeWrapping;
    map.wrapT = THREE.ClampToEdgeWrapping;
    map.name = `livery-helmet-${driverObj.id || 'drv'}-${targetSize}`;
    map.needsUpdate = true;

    const material = new THREE.MeshPhysicalMaterial({
      name: `livery-helmet-mat-${driverObj.id || 'drv'}`,
      map,
      color: 0xffffff,
      roughness: matte ? 0.42 : 0.16,
      metalness: 0.06,
      clearcoat: matte ? 0.15 : 1.0,
      clearcoatRoughness: matte ? 0.28 : 0.04,
      envMapIntensity: 1.05,
    });
    material.userData.role = 'helmet';

    entry = {
      key: cacheKey,
      driver: driverObj,
      team: teamObj,
      size: targetSize,
      canvas,
      map,
      material,
      matte,
      refs: 0,
      dead: false,
      idleAt: 0,
      ready: null,
    };
    helmetCache.set(cacheKey, entry);

    if (initialComplete) {
      entry.ready = Promise.resolve(true);
    } else {
      entry.ready = Promise.all([
        ensureHelmetPreloaded(),
        Promise.resolve().then(() => ensureLiveryAssets(teamObj)).catch(() => null),
        Promise.resolve().then(() => crownReady(driverObj)).catch(() => null),
      ]).then(() => paintUntilComplete(entry)).catch(() => false);
    }
  } else if (entry.refs === 0) {
    entry.map.needsUpdate = true;
  }

  entry.idleAt = 0;
  entry.refs++;
  let released = false;
  return {
    key: entry.key,
    driver: entry.driver,
    team: entry.team,
    map: entry.map,
    canvas: entry.canvas,
    material: entry.material,
    matte: entry.matte,
    ready: entry.ready,
    release() {
      if (released) return;
      released = true;
      if (--entry.refs <= 0) {
        entry.refs = 0;
        entry.idleAt = Date.now();
        evictIdleHelmetIfNeeded();
      }
    },
  };
}

/**
 * Resolve suit, glove, and boot colors for a team/driver (shared by cockpit/driver.js).
 */
export function driverColorsFor(team, driver = null, livery = null) {
  const teamObj = resolveTeam(team);
  const pal = resolveSuitPalette(teamObj);
  void driver;
  void livery;
  return {
    suit: pal.primary,
    suitColor: pal.primary,
    suitSecondary: pal.secondary,
    suitAccent: pal.accent,
    glove: pal.glove,
    gloveColor: pal.glove,
    boot: pal.boot,
    bootColor: pal.boot,
  };
}

/**
 * Full driver racewear & helmet contract consumed by js/drive/cockpit/driver.js and people_engineer.
 */
export function driverLiveryFor(team, driver, opts = {}) {
  const teamObj = resolveTeam(team);
  const driverObj = resolveDriver(driver, teamObj, opts.number);
  const colors = driverColorsFor(teamObj, driverObj);
  const helmet = helmetFor(driverObj, teamObj, {
    quality: opts.quality || 'high',
    player: opts.player !== undefined ? opts.player : true,
    hero: !!opts.hero,
    uvChannel: 0,
    flipY: false,
    renderer: opts.renderer || null,
    anisotropy: opts.anisotropy || null,
  });
  const suit = sharedSuitFor(teamObj, {
    quality: opts.quality || 'high',
    renderer: opts.renderer || null,
  });

  return {
    suit: colors.suitColor,
    suitColor: colors.suitColor,
    suitSecondary: colors.suitSecondary,
    suitAccent: colors.suitAccent,
    palette: suit.palette,
    suitKey: suit.suitKey,
    suitTexture: suit.suitTexture,
    applyExtSuit: suit.applyExtSuit,
    applyRigSuit: suit.applyRigSuit,
    glove: colors.gloveColor,
    gloveColor: colors.gloveColor,
    gloveBrand: resolveSlots(teamObj).gloves || null,
    boot: colors.bootColor,
    bootColor: colors.bootColor,
    helmet,
    helmetMap: helmet.map,
    helmetMat: helmet.material,
    helmetMatte: helmet.matte,
    team: teamObj,
    driver: driverObj,
    // the helmet skin and the suit partners: both paint again when their logo files are in
    ready: Promise.all([helmet.ready, suit.ready]).then(() => true),
    release() {
      helmet.release();
      suit.release();
    },
  };
}

export function suitSetFor(team, driver, livery = null) {
  const colors = driverColorsFor(team, driver, livery);
  const key = `${colors.suitColor}|${colors.gloveColor}|${colors.bootColor}`;
  let s = suitCache.get(key);
  if (!s) {
    s = {
      suit: new THREE.MeshPhysicalMaterial({ color: colors.suitColor, roughness: 0.86, metalness: 0.0, sheen: 0.35 }),
      glove: new THREE.MeshPhysicalMaterial({ color: colors.gloveColor, roughness: 0.82, metalness: 0.0 }),
      boot: new THREE.MeshStandardMaterial({ color: colors.bootColor, roughness: 0.72, metalness: 0.05 }),
      colors,
    };
    suitCache.set(key, s);
  }
  return s;
}

// ---------------------------------------------------------------------------
// Unified Car Application (works across LOD0, LOD1, LOD2, LOD3 & driver hooks)
// ---------------------------------------------------------------------------

function isNumberDecalMesh(obj) {
  if (!obj || !obj.isMesh) return false;
  if (obj.userData && obj.userData.liveryNumber) return true;
  if (/^Decal_Number|livery_number/i.test(obj.name || '')) return true;
  const mat = obj.material;
  if (mat && !Array.isArray(mat) && mat.name === 'livery_number') return true;
  return false;
}

/**
 * Apply team livery, per-car race numbers & driver codes, wheel covers, helmet, and driver
 * racewear hook across a car group (all LOD slots).
 *
 * When lookApplied === true (Drive & Showroom path where look.apply already bound livery.map
 * onto f1-car-paint-v3), paint materials are preserved so clearcoat, flake, and rain
 * beading/streaks continue running via look.update(dt, state).
 */
export function applyLivery(carGroup, opts = {}) {
  const {
    team,
    driver,
    number,
    driverCode: codeOverride = null,
    quality = 'high',
    player = false,
    hero = false,
    shareTeamAtlas = true,
    lookApplied = false,
    livery: existingLivery = null,
    renderer = null,
    anisotropy = null,
  } = opts;

  const teamObj = resolveTeam(team);
  const driverObj = resolveDriver(driver, teamObj, number);
  const numStr = number != null && number !== '' ? String(number) : (driverObj && driverObj.num != null ? String(driverObj.num) : '');
  const codeStr = driverCodeFor(driverObj, codeOverride);
  const second = isSecondCar(teamObj, driverObj, opts.second);

  const ownsLivery = !existingLivery;
  const livery = existingLivery || liveryFor(teamObj, {
    quality,
    number: numStr,
    player,
    hero,
    shareTeamAtlas,
    renderer,
    anisotropy,
  });

  const numberDecal = (numStr || codeStr)
    ? numberDecalFor(teamObj, numStr, { quality, renderer, finish: livery.paintFinish, driverCode: codeStr, hero, player })
    : null;

  const wheelCover = wheelCoverFor(teamObj, { quality, renderer, hero });

  const aiHelmet = !player
    ? helmetFor(driverObj, teamObj, { quality, player: false, hero, uvChannel: 0, flipY: false, renderer, anisotropy })
    : null;

  let driverHandle = null;
  const applied = { paint: 0, numbers: 0, wheelCovers: 0, helmets: 0, drivers: 0 };

  if (carGroup) {
    // Iterative stack traversal so we can cleanly skip driverBody subtrees
    const stack = [carGroup];
    while (stack.length) {
      const obj = stack.pop();
      if (!obj) continue;

      if (obj.userData && obj.userData.driverBody) {
        if (typeof obj.userData.setLivery === 'function') {
          if (!driverHandle) {
            driverHandle = driverLiveryFor(teamObj, driverObj, { quality, player, hero, renderer, anisotropy });
          }
          obj.userData.setLivery(driverHandle);
          applied.drivers++;
        }
        continue;
      }

      if (obj.isMesh) {
        if (isNumberDecalMesh(obj)) {
          if (numberDecal) {
            obj.material = numberDecal.material;
            obj.visible = true;
            obj.castShadow = false;
            obj.renderOrder = 2;
            applied.numbers++;
          } else {
            obj.visible = false;
          }
        } else if (isWheelCoverMesh(obj)) {
          if (obj.userData._defaultWheelCoverMat === undefined && !(obj.material && obj.material.userData && obj.material.userData.liveryWheelCover)) {
            obj.userData._defaultWheelCoverMat = obj.material;
          }
          if (wheelCover) {
            obj.material = wheelCover.material;
            applied.wheelCovers++;
          } else if (obj.userData._defaultWheelCoverMat) {
            obj.material = obj.userData._defaultWheelCoverMat;
          }
        } else if (aiHelmet && isHelmetMesh(obj)) {
          obj.material = aiHelmet.material;
          applied.helmets++;
        } else if (!lookApplied && isPaintMesh(obj)) {
          obj.material = livery.paintMaterial();
          applied.paint++;
        }
      }

      const ch = obj.children;
      for (let i = 0; i < ch.length; i++) stack.push(ch[i]);
    }
  }

  const readyPromises = [livery.ready];
  if (wheelCover && wheelCover.ready) readyPromises.push(wheelCover.ready);
  if (aiHelmet && aiHelmet.ready) readyPromises.push(aiHelmet.ready);
  if (driverHandle && driverHandle.ready) readyPromises.push(driverHandle.ready);
  const ready = Promise.all(readyPromises).then(() => true).catch(() => false);

  return {
    livery,
    numberDecal,
    wheelCover,
    helmet: aiHelmet,
    driverLivery: driverHandle,
    second,
    applied,
    ready,
    release() {
      if (ownsLivery && livery && livery.release) livery.release();
      if (numberDecal && numberDecal.release) numberDecal.release();
      if (wheelCover && wheelCover.release) wheelCover.release();
      if (aiHelmet && aiHelmet.release) aiHelmet.release();
      if (driverHandle && driverHandle.release) driverHandle.release();
    },
  };
}
