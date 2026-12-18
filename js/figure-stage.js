// F1 Manager 26: Shared 3D studio figure stage for js/kit2d.js and photo-less portraits.
// Uses ONE shared offscreen WebGLRenderer blitted into target 2D canvases (no extra WebGL context per canvas),
// cached per livery/view/size, DPR capped at 2 (1.5 on phone), zero race-world imports.
// Standing driver uses driver_body.glb + glove.js slim Nomex gloves + js/helmet.js hero helmet (preserving
// Hamilton's Perplexity crown). Team wear & pit wall use pitcrew.glb / pitcrew_lod1.glb. Garage & pit wall
// scenes use js/drive/world/kit/pitcomplex.js + shaders.js.
import * as THREE from 'three';
import { mountStandingHelmet } from './stage/helmet-mount.js';
import { loadGLB, DRIVER_BODY_URL } from './drive/perf/loaders.js';
import * as GloveApi from './drive/cockpit/glove.js';
import { PIT_SPECS, PIT_GEO } from './drive/world/kit/pitcomplex.js';
import { createKitMaterials } from './drive/world/kit/shaders.js';
import { buildStageGarageBay, mountBoardGarageWall, disposeStageGarageMaterials } from './stage/garage.js';
import { buildPitWallScene } from './stage/pitwall.js';
import { buildPaddockItem } from './stage/paddock.js';
import { POLO_PRINTS, JACKET_PRINTS, STANDING_SUIT } from './stage/apparel-layout.js';
import { DRIVER_FRONT_SLOTS, DRIVER_BACK_SLOTS, PHONE_DRIVER_FRONT_SLOTS, PHONE_DRIVER_BACK_SLOTS,
  paintDriverSuitTextures, resolveGlovePaletteSafe } from './stage/suit-print.js';
import {
  buildTeamCapObject,
  buildTeamHeadsetObject,
  buildTeamGarmentObject,
  buildCrewHelmetInputs,
  paintPitCrewSuitTextures,
  buildPitCrewAccessories,
} from './stage/teamwear.js';
import { createHelmet, preloadHelmetAssets, helmetSkinKey, HELMET_DIMS } from './helmet.js';
import {
  placeBrand, brandShape, withMissing, loadMissing, pendingLogos, findTeamLogo,
  inkBox, shade, mixHex, preloadLiveryAssets, placeLookMark, noteTeam,
} from './livery.js';
import {
  resolveSlots, SLOTS, lookOf, dressOf, BOARD_PLACES, identityOf, identityLogo,
} from './livery-slots.js';
import { driverById } from './data/season.js';

const FONT = "'Saira Condensed','Titillium Web','Arial Narrow',Arial,sans-serif";
const DRIVER0 = { id: 'custom', code: '', num: '', helmet: {} };
const LABEL = Object.fromEntries(SLOTS.map(s => [s.id, s.label]));
const LIGHT = '#F3F4F6';
const DARK_BG = '#0d0f14';
const PITCREW_GLB_URL = new URL('../assets/models/parts/pitcrew.glb', import.meta.url).href;
const PITCREW_LOD1_GLB_URL = new URL('../assets/models/parts/pitcrew_lod1.glb', import.meta.url).href;

function fitCameraDist(objW, objH, fovDeg, aspect, pad = 1.16) {
  const halfTan = Math.tan((fovDeg * Math.PI / 180) * 0.5);
  const dH = (objH * 0.5) / halfTan;
  const dW = (objW * 0.5) / (halfTan * Math.max(0.28, aspect));
  return Math.max(dH, dW) * pad;
}

// ---------------------------------------------------------------------------
// Colour & logo helpers (matching js/kit2d.js so 3D and 2D stay consistent)
// ---------------------------------------------------------------------------
function rgbArr(h) {
  const s = String(h || '#808080').replace('#', '');
  const f = s.length === 3 ? s.replace(/./g, m => m + m) : s;
  return [0, 2, 4].map(i => parseInt(f.slice(i, i + 2), 16) || 0);
}
function linC(v) { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
function lumHex(h) { const c = rgbArr(h); return 0.2126 * linC(c[0]) + 0.7152 * linC(c[1]) + 0.0722 * linC(c[2]); }
function contrastHex(a, b) { const x = lumHex(a) + 0.05, y = lumHex(b) + 0.05; return x > y ? x / y : y / x; }
function inkOnHex(bg) { return lumHex(bg) > 0.36 ? '#15161a' : '#ffffff'; }
function hexToRgb01(h) { const c = rgbArr(h); return [c[0] / 255, c[1] / 255, c[2] / 255]; }
function hexToRgba(h, a) { const c = rgbArr(h); return `rgba(${c[0]},${c[1]},${c[2]},${a})`; }

const WEAR = {
  ferrari: { body: '#D40000', side: '#A30000', trim: '#FFFFFF', line: '#FFE600' },
  mclaren: { body: '#FF8000', side: '#1D202B', trim: '#1D202B', line: '#007A99' },
  mercedes: { body: '#101216', side: '#1E2128', trim: '#00D2BE', line: '#C9CED1' },
  redbull: { body: '#11205E', side: '#0B1540', trim: '#E2231A', line: '#FFC20E' },
  astonmartin: { body: '#00665E', side: '#0A1F1F', trim: '#CEDC00', line: '#0A1F1F' },
  williams: { body: '#0F6FD0', side: '#0A1E4A', trim: '#FFFFFF', line: '#9FD3F2' },
  audi: { body: '#AEB0B2', side: '#141414', trim: '#FF2D00', line: '#141414' },
  alpine: { body: '#0A5EA8', side: '#F08CB7', trim: '#FFFFFF', line: '#F08CB7' },
  haas: { body: '#F2F2F0', side: '#15161A', trim: '#E00024', line: '#15161A' },
  racingbulls: { body: '#FFFFFF', side: '#122A8A', trim: '#122A8A', line: '#E2231A' },
  cadillac: { body: '#F2F4F5', side: '#111111', trim: '#111111', line: '#9EA2A8' },
};

function wearOf(tv) {
  const lk = dressOf(tv);
  if (lk && lk.kit) return Object.assign({}, lk.kit);
  const lv = (tv && tv.livery) || {}, c = lv.colors;
  const d = WEAR[tv && tv.id] || {
    body: lv.base || (tv && tv.color) || '#333640',
    side: lv.secondary || '#15161a',
    trim: lv.accent || '#ffffff',
    line: lv.accent || '#ffffff',
  };
  let w = d;
  if (c && c.base) {
    w = {
      body: c.base,
      side: c.secondary || shade(c.base, 0.6),
      trim: c.accent || inkOnHex(c.base),
      line: c.accent || c.secondary || inkOnHex(c.base),
    };
  }
  if (lv.design === 'stealth') {
    w = { body: '#15161A', side: '#0C0D10', trim: (c && c.base) || d.trim, line: (c && c.accent) || d.line };
  } else if (lv.design === 'heritage') {
    w = { body: w.body, side: shade(w.body, 0.62), trim: lumHex(w.body) > 0.5 ? '#15161a' : '#ffffff', line: w.trim };
  }
  if (contrastHex(w.trim, w.body) < 1.35) w = Object.assign({}, w, { trim: inkOnHex(w.body) });
  return w;
}

const INKCOL = new Map();
const MONO = new Map();
function inkColor(im) {
  let v = INKCOL.get(im.src);
  if (v) return v;
  try {
    const n = 24, cv = document.createElement('canvas');
    cv.width = cv.height = n;
    const x = cv.getContext('2d', { willReadFrequently: true });
    x.drawImage(im, 0, 0, n, n);
    const d = x.getImageData(0, 0, n, n).data;
    let r = 0, g = 0, b = 0, a = 0;
    for (let i = 0; i < d.length; i += 4) {
      const w = d[i + 3] / 255;
      r += d[i] * w; g += d[i + 1] * w; b += d[i + 2] * w; a += w;
    }
    v = a > 0 ? '#' + [r / a, g / a, b / a].map(q => Math.round(q).toString(16).padStart(2, '0')).join('') : '#808080';
  } catch (e) { v = '#808080'; }
  INKCOL.set(im.src, v);
  return v;
}
function monoImg(im, hex) {
  const key = im.src + '|' + hex;
  let cv = MONO.get(key);
  if (cv) return cv;
  cv = document.createElement('canvas');
  cv.width = im.naturalWidth || im.width;
  cv.height = im.naturalHeight || im.height;
  const x = cv.getContext('2d');
  x.drawImage(im, 0, 0);
  x.globalCompositeOperation = 'source-in';
  x.fillStyle = hex;
  x.fillRect(0, 0, cv.width, cv.height);
  MONO.set(key, cv);
  return cv;
}
function markIs(tv, brand) {
  if (identityOf(tv) !== brand) return false;
  const l = identityLogo(tv, { small: true });
  return !!l && !l.mark;
}
function drawTeamMark(c, tv, x, y, w, h, surface) {
  const look = lookOf(tv);
  if (look) {
    c.save(); c.translate(x, y);
    const ok = placeLookMark(c, look, w, h, { symbol: h <= 28, tint: lumHex(surface) < 0.3 ? null : '#15161a' });
    c.restore();
    return ok;
  }
  const col = findTeamLogo(tv.id, 'color'), white = findTeamLogo(tv.id, 'white');
  let im = lumHex(surface) < 0.3 ? (white || col) : col, src = im;
  if (!im) return false;
  if (!im.badge && im === col && contrastHex(inkColor(col), surface) < 1.4) {
    const dark = contrastHex('#15161a', surface) >= contrastHex('#ffffff', surface);
    if (!dark && white) { im = white; src = white; }
    else { im = white || col; src = monoImg(im, dark ? '#15161a' : '#ffffff'); }
  }
  const b = inkBox(im);
  const fw = im.naturalWidth || im.width, fh = im.naturalHeight || im.height;
  const iw = fw * b[2], ih = fh * b[3];
  if (!iw || !ih) return false;
  const k = Math.min(w / iw, h / ih);
  c.drawImage(src, b[0] * fw, b[1] * fh, iw, ih, x - iw * k / 2, y - ih * k / 2, iw * k, ih * k);
  return true;
}
function drawLogoAt(c, brand, x, y, w, h, o = {}) {
  if (!brand) return false;
  let rot = o.rot || 0, hc = o.hc || h;
  if (o.up && Math.abs(rot) > 45 && brandShape(brand, w, h, { hc, mark: o.mark }).aspect <= 1.7) {
    rot += rot < 0 ? 90 : -90;
    [w, h, hc] = o.up;
  }
  c.save();
  c.translate(x, y);
  if (rot) c.rotate(rot * Math.PI / 180);
  placeBrand(c, brand, w, h, { hc, surface: o.surface, plate: o.plate, mark: o.mark });
  c.restore();
  return true;
}
function drawBrandWithLook(c, tv, look, brand, x, y, w, h, o = {}) {
  if (!brand) return false;
  if (look && brand === look.brand) {
    let rot = o.rot || 0, W = w, H = h;
    if (o.up && Math.abs(rot) > 45) { rot += rot < 0 ? 90 : -90; [W, H] = o.up; }
    c.save(); c.translate(x, y); if (rot) c.rotate(rot * Math.PI / 180);
    const ok = placeLookMark(c, look, W, H, {
      symbol: o.mark || W < 36,
      tint: o.surface && lumHex(o.surface) > 0.35 ? '#15161a' : null,
    });
    c.restore();
    return ok;
  }
  return drawLogoAt(c, brand, x, y, w, h, o);
}
function rrPath(c, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}
function drawWebBand(c, look, x, y, w, h, edge) {
  if (!look || !look.web) return;
  const web = look.web;
  if (edge) {
    c.fillStyle = look.kit.trim;
    c.fillRect(x, y - edge, w, h + 2 * edge);
  }
  for (let i = 0; i < 3; i++) {
    c.fillStyle = web[i];
    c.fillRect(x, y + h * i / 3 - (i ? 0.3 : 0), w, h / 3 + (i ? 0.3 : 0));
  }
}
function drawWebBandV(c, look, x, y, w, h, edge) {
  if (!look || !look.web) return;
  const web = look.web;
  if (edge) {
    c.fillStyle = look.kit.trim;
    c.fillRect(x - edge, y, w + 2 * edge, h);
  }
  for (let i = 0; i < 3; i++) {
    c.fillStyle = web[i];
    c.fillRect(x + w * i / 3 - (i ? 0.3 : 0), y, w / 3 + (i ? 0.3 : 0), h);
  }
}

function boardRowsOf(tv, slots) {
  const lv = (tv && tv.livery) || {}, r = lv.boardRows;
  const nTop = BOARD_PLACES.boardTop || 8, nRow = BOARD_PLACES.boardRow || 52;
  const clean = (a, n) => (Array.isArray(a) ? a.filter(Boolean).slice(0, n) : []);
  if (r && (Array.isArray(r.top) || Array.isArray(r.row))) {
    return { top: clean(r.top, nTop), row: clean(r.row, nRow), nTop, nRow };
  }
  if (Array.isArray(lv.board)) return { top: [], row: clean(lv.board, nRow), nTop, nRow };
  const held = new Set(Object.values(slots).filter(Boolean));
  const seen = new Set(), out = [];
  for (const b of (Array.isArray(lv.partners) ? lv.partners : [])) {
    if (b && !held.has(b) && !seen.has(b)) { seen.add(b); out.push(b); }
  }
  return { top: [], row: out.slice(0, nRow), nTop, nRow };
}
function boardListOf(tv, slots) {
  const r = boardRowsOf(tv, slots);
  return [...r.top, ...r.row].slice(0, 36);
}

function isPhoneViewport() {
  if (typeof window === 'undefined') return false;
  return Math.min(window.innerWidth || 1024, window.innerHeight || 768) <= 600;
}

function isLowTierDriverMode(isPhone) {
  if (isPhone) return true;
  if (typeof window !== 'undefined' && window.location && window.location.search) {
    if (/[?&]quality=(low|phone)\b/i.test(window.location.search)) return true;
  }
  return false;
}

function teamVisualKey(tv, slots, driver) {
  const lv = (tv && tv.livery) || {};
  const wear = wearOf(tv);
  const sPart = Object.keys(slots).sort().map(k => (slots[k] ? `${k}:${slots[k]}` : '')).filter(Boolean).join(',');
  const br = boardRowsOf(tv, slots);
  const bPart = `${br.top.join('.')}|${br.row.join('.')}`;
  const dPart = driver ? `${driver.id || ''}|${driver.code || ''}|${driver.num || ''}|${helmetSkinKey(driver, tv, 512)}` : 'none';
  return [
    tv.id || '', tv.name || '', tv.code || '', tv.look || '', tv.identity || '',
    lv.design || '', lv.rev || 0, lv.finish || '',
    wear.body, wear.side, wear.trim, wear.line,
    sPart, bPart, dPart,
  ].join('#');
}

// ---------------------------------------------------------------------------
// 1. Shared Offscreen WebGL Studio Renderer + PMREM Studio Lighting + Cache
// ---------------------------------------------------------------------------
let _stage = null;
let _webglFailed = false;
const RENDER_CACHE = new Map();
const MAX_CACHE = 18;
const PORTRAIT_CACHE = new Map();
const MAX_PORTRAITS = 64;

function cachePut(map, limit, key, val) {
  if (map.has(key)) map.delete(key);
  map.set(key, val);
  while (map.size > limit) {
    const oldest = map.keys().next().value;
    map.delete(oldest);
  }
}

function buildStudioEnv(renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x11151d);

  // Soft studio cyclorama dome
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(28, 24, 16),
    new THREE.MeshBasicMaterial({ color: 0x181d28, side: THREE.BackSide })
  );
  envScene.add(dome);

  // Overhead softbox bank
  const addPanel = (color, intensity, w, h, pos, look) => {
    const c = new THREE.Color(color).multiplyScalar(intensity);
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide })
    );
    m.position.set(pos[0], pos[1], pos[2]);
    m.lookAt(look[0], look[1], look[2]);
    envScene.add(m);
  };
  addPanel(0xfffaf2, 3.0, 14, 8, [0, 11, 4], [0, 0, 0]);
  addPanel(0xdbe8ff, 2.2, 8, 10, [-11, 5, 7], [0, 1, 0]);
  addPanel(0xffe8d2, 1.8, 8, 10, [11, 4, 6], [0, 1, 0]);
  addPanel(0x9fc4ff, 2.6, 12, 4, [0, 6, -12], [0, 1, 0]);
  addPanel(0x3a465c, 1.0, 16, 16, [0, -8, 0], [0, 0, 0]);

  const rt = pmrem.fromScene(envScene, 0.035);
  pmrem.dispose();
  envScene.traverse(o => {
    if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); }
  });
  return rt;
}

function createStudioLights(scene) {
  const hemi = new THREE.HemisphereLight(0xeef4ff, 0x262a35, 0.95);
  scene.add(hemi);

  const key = new THREE.DirectionalLight(0xfff9f0, 2.05);
  key.position.set(2.8, 5.2, 4.6);
  scene.add(key);

  const fill = new THREE.DirectionalLight(0xcfe0ff, 0.95);
  fill.position.set(-4.2, 2.6, 3.0);
  scene.add(fill);

  const rim = new THREE.DirectionalLight(0xdcebff, 1.15);
  rim.position.set(-0.6, 3.4, -4.8);
  scene.add(rim);

  return { hemi, key, fill, rim };
}

export function isWebGLStageAvailable() {
  if (_webglFailed) return false;
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  try {
    if (new URLSearchParams(window.location.search).get('nogl') === '1') return false;
  } catch (e) { /* ignore */ }
  return true;
}

function getStage() {
  if (_webglFailed) return null;
  if (_stage) return _stage;
  if (!isWebGLStageAvailable()) return null;
  try {
    const canvas = document.createElement('canvas');
    // Disable KHR_parallel_shader_compile ONLY on this isolated offscreen snapshot context:
    // figure-stage renders single-frame snapshots into 2D canvases (no continuous rAF loop),
    // so synchronous shader linking guarantees zero skipped meshes on frame 1!
    const ctxOpts = {
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    };
    const gl = canvas.getContext('webgl2', ctxOpts) || canvas.getContext('webgl', ctxOpts);
    if (!gl) { _webglFailed = true; return null; }
    const rawGetExtension = gl.getExtension.bind(gl);
    gl.getExtension = (name) => (name === 'KHR_parallel_shader_compile' ? null : rawGetExtension(name));
    const renderer = new THREE.WebGLRenderer({
      canvas,
      context: gl,
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    renderer.debug.checkShaderErrors = false;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setPixelRatio(1); // We pass exact physical pixel sizes directly
    renderer.setClearColor(0x000000, 0);

    const envRT = buildStudioEnv(renderer);
    const scene = new THREE.Scene();
    scene.environment = envRT.texture;
    const lights = createStudioLights(scene);
    const contentRoot = new THREE.Group();
    scene.add(contentRoot);

    const camera = new THREE.PerspectiveCamera(28, 1, 0.05, 160);
    const pinGroup = new THREE.Group();
    const pinBone = new THREE.Bone();
    const pinSkeleton = new THREE.Skeleton([pinBone]);
    const pinTex = [0, 1, 2, 3].map(ch => {
      const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
      t.channel = ch;
      t.needsUpdate = true;
      return t;
    });

    _stage = {
      renderer,
      canvas,
      envRT,
      scene,
      lights,
      contentRoot,
      camera,
      width: 1,
      height: 1,
      driverRig: null,
      driverRigPromise: null,
      phoneDriverRig: null,
      phoneDriverRigPromise: null,
      pitcrewCache: new Map(),
      pitcrewPromises: new Map(),
      kitMats: null,
      kitProtos: new Map(),
      sharedGeos: new Map(),
      pinGroup,
      pinSkeleton,
      pinTex,
      pinnedSigs: new Set(),
      pinDisposables: [],
      warming: false,
      preloadPromise: null,
    };
    return _stage;
  } catch (e) {
    console.warn('[figure-stage] WebGL init failed, falling back to 2D:', e && e.message);
    _webglFailed = true;
    return null;
  }
}

function sizeRenderer(st, pw, ph) {
  const w = Math.max(2, Math.min(2400, Math.round(pw)));
  const h = Math.max(2, Math.min(2400, Math.round(ph)));
  if (st.width !== w || st.height !== h) {
    st.width = w;
    st.height = h;
    st.renderer.setSize(w, h, false);
  }
  return { w, h };
}

function clearContent(st) {
  while (st.contentRoot.children.length > 0) {
    st.contentRoot.remove(st.contentRoot.children[0]);
  }
}

const STAGE_PIN_TEX_SLOTS = [
  'map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'alphaMap',
  'emissiveMap', 'bumpMap', 'clearcoatMap', 'clearcoatRoughnessMap', 'clearcoatNormalMap',
  'sheenColorMap', 'sheenRoughnessMap', 'specularIntensityMap', 'specularColorMap',
];

function pinStageShaderVariants(st, rootObj) {
  if (!st || !rootObj || !st.pinGroup) return;
  rootObj.traverse(o => {
    if (!o || !o.isMesh || !o.geometry || !o.material) return;
    const g = o.geometry;
    const attrNames = Object.keys(g.attributes || {}).sort();
    if (!attrNames.includes('position')) return;
    const kindTag = o.isSkinnedMesh ? 'S' : (o.isInstancedMesh ? 'I' : 'M');
    const geoSig = `${kindTag}|${o.castShadow ? 1 : 0}|${o.receiveShadow ? 1 : 0}|${attrNames.join(',')}`;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (let mi = 0; mi < mats.length; mi++) {
      const m = mats[mi];
      if (!m || !m.isMaterial) continue;
      let texSig = '';
      for (let ti = 0; ti < STAGE_PIN_TEX_SLOTS.length; ti++) {
        const slot = STAGE_PIN_TEX_SLOTS[ti];
        const t = m[slot];
        if (t) texSig += `${ti}:${t.channel || 0},`;
      }
      const customKey = typeof m.customProgramCacheKey === 'function' ? String(m.customProgramCacheKey() || '') : '';
      const sig = [
        geoSig, m.type, m.name || '', m.transparent ? 1 : 0, (m.alphaTest || 0) > 0 ? 1 : 0,
        m.side, m.vertexColors ? 1 : 0, m.flatShading ? 1 : 0, m.depthWrite ? 1 : 0,
        m.blending, m.toneMapped ? 1 : 0, m.fog ? 1 : 0, m.wireframe ? 1 : 0,
        (m.clearcoat || 0) > 0 ? 1 : 0, (m.sheen || 0) > 0 ? 1 : 0,
        (m.anisotropy || 0) > 0 ? 1 : 0,
        (m.iridescence || 0) > 0 ? 1 : 0, (m.transmission || 0) > 0 ? 1 : 0,
        texSig, customKey,
      ].join('|');
      if (st.pinnedSigs.has(sig)) continue;
      st.pinnedSigs.add(sig);
      let pm = null;
      const savedUD = m.userData;
      try {
        m.userData = {};
        pm = m.clone();
        if (typeof m.onBeforeCompile === 'function') pm.onBeforeCompile = m.onBeforeCompile;
        if (typeof m.customProgramCacheKey === 'function') pm.customProgramCacheKey = m.customProgramCacheKey;
      } catch (_) {
        continue;
      } finally {
        m.userData = savedUD;
      }
      for (let ti = 0; ti < STAGE_PIN_TEX_SLOTS.length; ti++) {
        const slot = STAGE_PIN_TEX_SLOTS[ti];
        if (pm[slot]) pm[slot] = st.pinTex[pm[slot].channel || 0] || st.pinTex[0];
      }
      const pinGeo = new THREE.BufferGeometry();
      for (let ai = 0; ai < attrNames.length; ai++) {
        const name = attrNames[ai];
        const src = g.attributes[name];
        const sz = src && src.itemSize ? src.itemSize : 3;
        const arr = new Float32Array(3 * sz);
        if (name === 'normal') { for (let v = 0; v < 3; v++) arr[v * sz + 1] = 1; }
        else if (name === 'skinWeight') { for (let v = 0; v < 3; v++) arr[v * sz] = 1; }
        pinGeo.setAttribute(name, new THREE.BufferAttribute(arr, sz));
      }
      let pinMesh;
      if (o.isSkinnedMesh) {
        pinMesh = new THREE.SkinnedMesh(pinGeo, pm);
        pinMesh.bind(st.pinSkeleton, new THREE.Matrix4());
      } else if (o.isInstancedMesh) {
        pinMesh = new THREE.InstancedMesh(pinGeo, pm, 1);
        pinMesh.setMatrixAt(0, new THREE.Matrix4());
        pinMesh.instanceMatrix.needsUpdate = true;
      } else {
        pinMesh = new THREE.Mesh(pinGeo, pm);
      }
      pinMesh.frustumCulled = false;
      pinMesh.castShadow = !!o.castShadow;
      pinMesh.receiveShadow = !!o.receiveShadow;
      st.pinGroup.add(pinMesh);
      st.pinDisposables.push(pinGeo, pm);
    }
  });
}

/**
 * Renders st.scene from camera into a transparent WebGL buffer of (pw x ph) pixels,
 * then composites it into ctx2d at (dx, dy, dw, dh) in CSS pixels.
 */
function renderSubView(st, ctx2d, dx, dy, dw, dh, k, camera) {
  const pw = Math.max(2, Math.round(dw * k));
  const ph = Math.max(2, Math.round(dh * k));
  const sz = sizeRenderer(st, pw, ph);
  camera.aspect = sz.w / sz.h;
  camera.updateProjectionMatrix();
  if (st.warming) pinStageShaderVariants(st, st.contentRoot);
  const attachPin = st.warming && st.pinGroup && st.pinGroup.children.length > 0 && st.pinGroup.parent !== st.scene;
  if (attachPin) {
    // Keep pinGroup off-camera during the warming render so both surface and shadow-depth
    // programs are compiled and pinned (refcount >= 1) before contentRoot is cleared.
    st.pinGroup.position.set(0, -1000, 0);
    st.pinGroup.scale.setScalar(0.0001);
    st.scene.add(st.pinGroup);
  }
  st.scene.updateMatrixWorld(true);
  st.renderer.setViewport(0, 0, sz.w, sz.h);
  st.renderer.setScissorTest(false);
  // Ensure newly compiled shader programs finish linking before draw (prevents KHR_parallel_shader_compile 1-frame drops)
  st.renderer.compile(st.scene, camera);
  st.renderer.clear(true, true, true);
  st.renderer.render(st.scene, camera);
  if (attachPin && st.pinGroup.parent === st.scene) st.scene.remove(st.pinGroup);
  const gl = st.renderer.getContext();
  if (gl && typeof gl.finish === 'function') gl.finish();
  ctx2d.drawImage(st.canvas, 0, 0, sz.w, sz.h, dx, dy, dw, dh);
}

const _vProj = new THREE.Vector3();
function projectPointsRect(pointsWorld, camera, dx, dy, dw, dh, minW = 8, minH = 8) {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (let i = 0; i < pointsWorld.length; i++) {
    _vProj.copy(pointsWorld[i]).project(camera);
    const sx = dx + (_vProj.x * 0.5 + 0.5) * dw;
    const sy = dy + (0.5 - _vProj.y * 0.5) * dh;
    if (sx < x0) x0 = sx;
    if (sx > x1) x1 = sx;
    if (sy < y0) y0 = sy;
    if (sy > y1) y1 = sy;
  }
  let w = x1 - x0, h = y1 - y0;
  if (w < minW) { const pad = (minW - w) * 0.5; x0 -= pad; w = minW; }
  if (h < minH) { const pad = (minH - h) * 0.5; y0 -= pad; h = minH; }
  // Clamp gently to canvas bounds
  return { x: x0, y: y0, w, h };
}

function drawStudioBackdrop(c, W, H, accentHex) {
  c.fillStyle = DARK_BG;
  c.fillRect(0, 0, W, H);
  const r = Math.max(W, H) * 0.72;
  const g = c.createRadialGradient(W * 0.5, H * 0.36, 0, W * 0.5, H * 0.36, r);
  g.addColorStop(0, hexToRgba(accentHex || '#6c7a96', 0.20));
  g.addColorStop(0.55, hexToRgba(accentHex || '#3a4254', 0.07));
  g.addColorStop(1, 'rgba(10,12,17,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, W, H);
  // Subtle studio floor horizon wash
  const fg = c.createLinearGradient(0, H * 0.76, 0, H);
  fg.addColorStop(0, 'rgba(255,255,255,0)');
  fg.addColorStop(0.45, 'rgba(255,255,255,0.028)');
  fg.addColorStop(1, 'rgba(0,0,0,0.22)');
  c.fillStyle = fg;
  c.fillRect(0, H * 0.76, W, H * 0.24);
}

function drawCaption(c, text, x, y, sz) {
  c.save();
  c.font = `600 ${sz}px ${FONT}`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillStyle = 'rgba(235,238,245,0.72)';
  c.fillText(text, x, y);
  c.restore();
}

function drawHighlightReticle(c, spot, accentHex) {
  const pad = 3;
  const x = spot.x - pad, y = spot.y - pad, w = spot.w + pad * 2, h = spot.h + pad * 2;
  c.save();
  rrPath(c, x, y, w, h, 4);
  c.fillStyle = hexToRgba(accentHex || '#ffffff', 0.14);
  c.fill();
  c.strokeStyle = 'rgba(0,0,0,0.82)';
  c.lineWidth = 3.2;
  c.stroke();
  c.strokeStyle = '#ffffff';
  c.lineWidth = 1.6;
  c.setLineDash([5, 3]);
  c.stroke();
  c.restore();
}

function drawHighlights(c, spots, hiId, accentHex) {
  if (!hiId) return;
  for (let i = 0; i < spots.length; i++) {
    const s = spots[i];
    if (s.id === hiId) drawHighlightReticle(c, s, accentHex);
  }
}

// ---------------------------------------------------------------------------
// 2. Skeleton cloning & Standing Driver Rig (driver_body.glb + glove.js)
// ---------------------------------------------------------------------------
function cloneSkeletonRoot(source) {
  const sourceLookup = new Map();
  const cloneLookup = new Map();
  const clone = source.clone();

  const walkPair = (a, b) => {
    sourceLookup.set(b, a);
    cloneLookup.set(a, b);
    for (let i = 0; i < a.children.length; i++) {
      walkPair(a.children[i], b.children[i]);
    }
  };
  walkPair(source, clone);

  clone.traverse((node) => {
    if (!node.isSkinnedMesh) return;
    const srcMesh = sourceLookup.get(node);
    const srcSkel = srcMesh.skeleton;
    const bones = srcSkel.bones.map(b => cloneLookup.get(b));
    const inverses = srcSkel.boneInverses.map(m => m.clone());
    node.bind(new THREE.Skeleton(bones, inverses), srcMesh.bindMatrix.clone());
  });
  return clone;
}

function applyWorldDeltaRotation(bone, axis, angleRad) {
  if (!bone || !bone.parent) return;
  bone.parent.updateMatrixWorld(true);
  const qParent = new THREE.Quaternion();
  bone.parent.getWorldQuaternion(qParent);
  const qDelta = new THREE.Quaternion().setFromAxisAngle(axis, angleRad);
  const qLocal = qParent.clone().invert().multiply(qDelta).multiply(qParent).multiply(bone.quaternion);
  bone.quaternion.copy(qLocal);
}

function createSuitShaderMaterial(srcMat) {
  const mat = new THREE.MeshPhysicalMaterial({
    name: 'figure_driver_suit',
    color: 0xffffff,
    roughness: 0.91,
    metalness: 0.0,
    clearcoat: 0.0,
    sheen: 0.22,
    sheenRoughness: 0.86,
    sheenColor: new THREE.Color(0xc8ceda),
    envMapIntensity: 0.58,
    normalMap: srcMat && srcMat.normalMap ? srcMat.normalMap : null,
    normalScale: new THREE.Vector2(0.24, 0.24),
    roughnessMap: srcMat && srcMat.roughnessMap ? srcMat.roughnessMap : null,
    side: THREE.FrontSide,
  });

  const uniforms = {
    uFrontMap: { value: null },
    uBackMap: { value: null },
  };
  mat.userData.suitUniforms = uniforms;
  mat.customProgramCacheKey = () => 'figure-driver-suit-v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uFrontMap = uniforms.uFrontMap;
    shader.uniforms.uBackMap = uniforms.uBackMap;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `
        #include <common>
        varying vec3 vSuitBindPos;
        varying vec3 vSuitBindNorm;
      `)
      .replace('#include <begin_vertex>', `
        #include <begin_vertex>
        vSuitBindPos = position;
        vSuitBindNorm = normalize(normal);
      `);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `
        #include <common>
        uniform sampler2D uFrontMap;
        uniform sampler2D uBackMap;
        varying vec3 vSuitBindPos;
        varying vec3 vSuitBindNorm;
      `)
      .replace('#include <map_fragment>', `
        vec2 uvF = vec2(
          clamp((vSuitBindPos.x + 0.56) / 1.12, 0.001, 0.999),
          clamp(vSuitBindPos.y / 1.56, 0.001, 0.999)
        );
        vec2 uvB = vec2(
          clamp((-vSuitBindPos.x + 0.56) / 1.12, 0.001, 0.999),
          clamp(vSuitBindPos.y / 1.56, 0.001, 0.999)
        );
        vec4 colF = texture2D(uFrontMap, uvF);
        vec4 colB = texture2D(uBackMap, uvB);
        float frontMix = smoothstep(-0.14, 0.14, vSuitBindNorm.z);
        vec3 suitCol = mix(colB.rgb, colF.rgb, frontMix);
        diffuseColor.rgb *= suitCol;
      `)
      .replace('#include <roughnessmap_fragment>', `
        #include <roughnessmap_fragment>
        // Boots (y < 0.21) have satin leather finish; Nomex suit stays soft matte fabric
        float bootZone = 1.0 - smoothstep(0.18, 0.22, vSuitBindPos.y);
        roughnessFactor = mix(max(roughnessFactor, 0.82), 0.44, bootZone);
      `);
  };
  return mat;
}

/**
 * Spatial position-welded smooth vertex normals across suit triangles (group 0 only,
 * leaving driver_modeler's subdivided glove normals in group 1 untouched).
 * Eliminates faceted low-poly creases and hard UV-seam shading across chest and thighs.
 */
function weldSuitGroupSmoothNormals(geo) {
  const pos = geo.attributes.position;
  const norm = geo.attributes.normal;
  const idx = geo.index;
  if (!pos || !norm || !idx) return;
  const suitGrp = geo.groups && geo.groups.length > 0 ? geo.groups[0] : { start: 0, count: idx.count };
  const start = suitGrp.start || 0;
  const end = start + (suitGrp.count || idx.count);
  const indexArr = idx.array;

  // Track which vertices belong to suit group (excluding vertices owned exclusively by group 1 gloves)
  const touched = new Uint8Array(pos.count);
  const accum = new Map();
  const keyOf = (vi) => {
    const x = Math.round(pos.getX(vi) * 2000);
    const y = Math.round(pos.getY(vi) * 2000);
    const z = Math.round(pos.getZ(vi) * 2000);
    return `${x},${y},${z}`;
  };
  const vA = new THREE.Vector3(), vB = new THREE.Vector3(), vC = new THREE.Vector3();
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), fn = new THREE.Vector3();

  for (let i = start; i + 2 < end; i += 3) {
    const a = indexArr[i], b = indexArr[i + 1], c = indexArr[i + 2];
    touched[a] = 1; touched[b] = 1; touched[c] = 1;
    vA.fromBufferAttribute(pos, a);
    vB.fromBufferAttribute(pos, b);
    vC.fromBufferAttribute(pos, c);
    e1.subVectors(vB, vA);
    e2.subVectors(vC, vA);
    fn.crossVectors(e1, e2); // area-weighted face normal
    const len = fn.length();
    if (len < 1e-10) continue;
    for (const vi of [a, b, c]) {
      const k = keyOf(vi);
      let s = accum.get(k);
      if (!s) { s = [0, 0, 0]; accum.set(k, s); }
      s[0] += fn.x; s[1] += fn.y; s[2] += fn.z;
    }
  }
  for (let vi = 0; vi < pos.count; vi++) {
    if (!touched[vi]) continue;
    const s = accum.get(keyOf(vi));
    if (!s) continue;
    const l = Math.hypot(s[0], s[1], s[2]);
    if (l > 1e-8) norm.setXYZ(vi, s[0] / l, s[1] / l, s[2] / l);
  }
  norm.needsUpdate = true;
}


async function acquireDriverRig(st) {
  if (st.driverRig) return st.driverRig;
  if (st.driverRigPromise) return st.driverRigPromise;
  st.driverRigPromise = loadGLB(DRIVER_BODY_URL, {
    renderer: st.renderer,
    cache: true,
    label: 'Standing driver',
  }).then((gltf) => {
    const root = cloneSkeletonRoot(gltf.scene);
    let skinned = null;
    root.traverse(o => { if (o.isSkinnedMesh && !skinned) skinned = o; });
    if (!skinned) throw new Error('driver_body.glb missing SkinnedMesh');

    // Clone geometry & run driver_modeler's slim Nomex glove shaper in bind pose BEFORE posing
    skinned.geometry = skinned.geometry.clone();
    const gloveInfo = GloveApi.reshapeRigGloves(skinned);
    // Smooth welded vertex normals across suit UV seams (eliminates crumpled/faceted creases!)
    weldSuitGroupSmoothNormals(skinned.geometry);
    const srcMat = Array.isArray(skinned.material) ? skinned.material[0] : skinned.material;
    const suitMat = createSuitShaderMaterial(srcMat);

    // Map bones by name and save boneInverses for exact skin-space slot projection
    const bones = {};
    const boneIdx = {};
    skinned.skeleton.bones.forEach((b, i) => { bones[b.name] = b; boneIdx[b.name] = i; });

    // Natural relaxed motorsport standing stance (within driver_modeler safe bone limits, zero twisting)
    const ARM_IN = 0.38, ELBOW_FLEX = 0.15, FOREARM_IN = 0.02;   // radians
    root.updateMatrixWorld(true);
    const Z_AXIS = new THREE.Vector3(0, 0, 1);
    const X_AXIS = new THREE.Vector3(1, 0, 0);
    const Y_AXIS = new THREE.Vector3(0, 1, 0);

    // Subtle athletic contrapposto weight shift & torso poise (keeps silhouette natural, never rigid)
    applyWorldDeltaRotation(bones.Hips, Z_AXIS, 0.022);
    applyWorldDeltaRotation(bones.Spine02, Z_AXIS, -0.016);
    applyWorldDeltaRotation(bones.Spine01, Z_AXIS, -0.010);
    applyWorldDeltaRotation(bones.Spine01, X_AXIS, -0.022);
    applyWorldDeltaRotation(bones.Spine01, Y_AXIS, 0.036);
    // Subtle shoulder drop; the arms hang relaxed with clear air between sleeve and torso (the bind pose holds them
    // about 33 deg out, this brings them to about 11 deg: closer than that and the sleeves press into the ribs and hips)
    applyWorldDeltaRotation(bones.LeftShoulder, Z_AXIS, -0.04);
    applyWorldDeltaRotation(bones.RightShoulder, Z_AXIS, 0.04);
    applyWorldDeltaRotation(bones.LeftArm, Z_AXIS, -ARM_IN);
    applyWorldDeltaRotation(bones.RightArm, Z_AXIS, ARM_IN);
    applyWorldDeltaRotation(bones.LeftArm, X_AXIS, 0.03);
    applyWorldDeltaRotation(bones.RightArm, X_AXIS, 0.03);
    // Gentle elbow flex, forearms falling just ahead of the hips (well under the 45 deg limit)
    applyWorldDeltaRotation(bones.LeftForeArm, X_AXIS, -ELBOW_FLEX);
    applyWorldDeltaRotation(bones.RightForeArm, X_AXIS, -ELBOW_FLEX);
    applyWorldDeltaRotation(bones.LeftForeArm, Z_AXIS, FOREARM_IN);
    applyWorldDeltaRotation(bones.RightForeArm, Z_AXIS, -FOREARM_IN);
    // Subtle natural hand turn so dorsal Nomex panels & fingers read cleanly from front & 3/4
    applyWorldDeltaRotation(bones.LeftHand, Y_AXIS, -0.10);
    applyWorldDeltaRotation(bones.RightHand, Y_AXIS, 0.10);
    // Natural anatomical finger curl (computed from actual bone vectors -> always curls inward toward palm!)
    root.updateMatrixWorld(true);
    const vHand = new THREE.Vector3(), vMid = new THREE.Vector3(), vIdx = new THREE.Vector3(), vPnk = new THREE.Vector3();
    for (const side of ['Left', 'Right']) {
      const sgn = side === 'Left' ? 1 : -1;
      const bH = bones[`${side}Hand`];
      const bM = bones[`${side}HandMiddle1`];
      const bI = bones[`${side}HandIndex1`];
      const bP = bones[`${side}HandPinky1`];
      if (!bH || !bM || !bI || !bP) continue;
      bH.getWorldPosition(vHand);
      bM.getWorldPosition(vMid);
      bI.getWorldPosition(vIdx);
      bP.getWorldPosition(vPnk);
      const along = vMid.clone().sub(vHand).normalize();
      const radial = vIdx.clone().sub(vPnk);
      radial.addScaledVector(along, -radial.dot(along)).normalize();
      const dorsal = new THREE.Vector3().crossVectors(radial, along).multiplyScalar(sgn).normalize();
      const palm = dorsal.clone().negate();
      const curlAxis = new THREE.Vector3().crossVectors(along, palm).normalize();
      const fNames = ['Index', 'Middle', 'Ring', 'Pinky'];
      for (let fi = 0; fi < fNames.length; fi++) {
        const prog = 1.0 + fi * 0.16; // pinky curls slightly more than index (natural resting hand)
        applyWorldDeltaRotation(bones[`${side}Hand${fNames[fi]}1`], curlAxis, 0.19 * prog);
        applyWorldDeltaRotation(bones[`${side}Hand${fNames[fi]}2`], curlAxis, 0.28 * prog);
        applyWorldDeltaRotation(bones[`${side}Hand${fNames[fi]}3`], curlAxis, 0.18 * prog);
      }
      // Subtle relaxed thumb drape toward index
      applyWorldDeltaRotation(bones[`${side}HandThumb1`], curlAxis, 0.10);
      applyWorldDeltaRotation(bones[`${side}HandThumb2`], curlAxis, 0.16);
    }
    // Collapse mesh head cleanly inside our js/helmet.js hero helmet
    if (bones.Head) bones.Head.scale.setScalar(0.0001);

    root.updateMatrixWorld(true);
    skinned.frustumCulled = false;

    const holder = new THREE.Group();
    holder.name = 'standing-driver-holder';
    holder.add(root);

    const { helmetMount, neckHans } = mountStandingHelmet(holder, suitMat);

    // Soft studio contact shadow disc beneath boots
    const shCv = document.createElement('canvas');
    shCv.width = shCv.height = 128;
    const sx = shCv.getContext('2d');
    const sg = sx.createRadialGradient(64, 64, 4, 64, 64, 62);
    sg.addColorStop(0, 'rgba(0,0,0,0.62)');
    sg.addColorStop(0.55, 'rgba(0,0,0,0.26)');
    sg.addColorStop(1, 'rgba(0,0,0,0)');
    sx.fillStyle = sg;
    sx.fillRect(0, 0, 128, 128);
    const shTex = new THREE.CanvasTexture(shCv);
    const shPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(0.92, 0.62),
      new THREE.MeshBasicMaterial({ map: shTex, transparent: true, depthWrite: false })
    );
    shPlane.rotation.x = -Math.PI / 2;
    shPlane.position.set(0, 0.003, 0.01);
    holder.add(shPlane);

    const rig = {
      holder,
      root,
      skinned,
      suitMat,
      helmetMount,
      bones,
      boneIdx,
      gloveInfo,
      frontCanvas: document.createElement('canvas'),
      backCanvas: document.createElement('canvas'),
      frontTex: null,
      backTex: null,
      customGloveMats: new Map(),
      shadowTex: shTex,
      shadowMat: shPlane.material,
      shadowGeo: shPlane.geometry,
      neckHans,
    };
    rig.frontCanvas.width = 1024;
    rig.frontCanvas.height = 1440;
    rig.backCanvas.width = 1024;
    rig.backCanvas.height = 1440;

    rig.frontTex = new THREE.CanvasTexture(rig.frontCanvas);
    rig.frontTex.colorSpace = THREE.SRGBColorSpace;
    rig.frontTex.anisotropy = Math.min(8, st.renderer.capabilities.getMaxAnisotropy());
    rig.frontTex.minFilter = THREE.LinearMipmapLinearFilter;
    rig.frontTex.magFilter = THREE.LinearFilter;

    rig.backTex = new THREE.CanvasTexture(rig.backCanvas);
    rig.backTex.colorSpace = THREE.SRGBColorSpace;
    rig.backTex.anisotropy = Math.min(8, st.renderer.capabilities.getMaxAnisotropy());
    rig.backTex.minFilter = THREE.LinearMipmapLinearFilter;
    rig.backTex.magFilter = THREE.LinearFilter;

    suitMat.userData.suitUniforms.uFrontMap.value = rig.frontTex;
    suitMat.userData.suitUniforms.uBackMap.value = rig.backTex;

    // Warm up multi-material SkinnedMesh shaders (suit + slim Nomex gloves) once so first draw never drops group 1
    const warmGlove = GloveApi.getGloveMaterial({ primary: '#333842', secondary: '#ffffff', accent: '#ffffff', glove: '#1a1d24' }, { resolution: 256 });
    skinned.material = [suitMat, warmGlove];
    clearContent(st);
    st.contentRoot.add(holder);
    sizeRenderer(st, 32, 32);
    st.camera.aspect = 1;
    st.camera.position.set(0, 1.0, 4.0);
    st.camera.lookAt(0, 1.0, 0);
    st.camera.updateProjectionMatrix();
    st.scene.updateMatrixWorld(true);
    skinned.skeleton.update();
    st.renderer.compile(st.scene, st.camera);
    st.renderer.render(st.scene, st.camera);
    clearContent(st);

    st.driverRig = rig;
    return rig;
  }).catch((err) => {
    st.driverRigPromise = null;
    throw err;
  });
  return st.driverRigPromise;
}

/**
 * Strips pit-crew helmet, visor, boom mic, and floating pitcrew logo patches from
 * Crew_StandIdle (pitcrew_lod1.glb, 312 KB) to produce a clean headless standing
 * racing-suit body for the phone/low-tier Livery Driver view (0 bytes of driver_body*.glb).
 */
function buildPhoneStandingBodyGeometry(srcGeo) {
  const geo = srcGeo.clone();
  const pos = geo.attributes.position;
  const uv1 = geo.attributes.uv1;
  const srcIdx = geo.index;
  if (!pos || !srcIdx) return geo;

  const kept = [];
  const arr = srcIdx.array;
  const keepVert = (vi) => {
    const y = pos.getY(vi);
    if (y > 1.495) return false;
    if (uv1) {
      const matClass = uv1.getX(vi);
      const markKind = uv1.getY(vi);
      if (matClass >= 0.66 || markKind > 0.08) return false;
    }
    return true;
  };
  for (let i = 0; i + 2 < arr.length; i += 3) {
    const a = arr[i], b = arr[i + 1], c = arr[i + 2];
    if (keepVert(a) && keepVert(b) && keepVert(c)) {
      kept.push(a, b, c);
    }
  }
  geo.clearGroups();
  geo.setIndex(kept);
  geo.addGroup(0, kept.length, 0);
  if (!geo.attributes.normal) geo.computeVertexNormals();
  weldSuitGroupSmoothNormals(geo);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

async function acquirePhoneDriverRig(st) {
  if (st.phoneDriverRig) return st.phoneDriverRig;
  if (st.phoneDriverRigPromise) return st.phoneDriverRigPromise;
  st.phoneDriverRigPromise = acquirePitCrewPack(st, true).then((pack) => {
    const srcGeo = pack.meshes.Crew_StandIdle;
    if (!srcGeo) throw new Error('pitcrew_lod1.glb missing Crew_StandIdle');
    const bodyGeo = buildPhoneStandingBodyGeometry(srcGeo);
    const suitMat = createSuitShaderMaterial(null);
    const bodyMesh = new THREE.Mesh(bodyGeo, suitMat);
    bodyMesh.name = 'phone-standing-driver-body';
    bodyMesh.frustumCulled = false;

    const holder = new THREE.Group();
    holder.name = 'phone-standing-driver-holder';
    holder.add(bodyMesh);

    const { helmetMount, neckHans } = mountStandingHelmet(holder, suitMat, true);

    // Soft studio contact shadow disc beneath boots
    const shCv = document.createElement('canvas');
    shCv.width = shCv.height = 128;
    const sx = shCv.getContext('2d');
    const sg = sx.createRadialGradient(64, 64, 4, 64, 64, 62);
    sg.addColorStop(0, 'rgba(0,0,0,0.62)');
    sg.addColorStop(0.55, 'rgba(0,0,0,0.26)');
    sg.addColorStop(1, 'rgba(0,0,0,0)');
    sx.fillStyle = sg;
    sx.fillRect(0, 0, 128, 128);
    const shTex = new THREE.CanvasTexture(shCv);
    const shPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(0.86, 0.58),
      new THREE.MeshBasicMaterial({ map: shTex, transparent: true, depthWrite: false })
    );
    shPlane.rotation.x = -Math.PI / 2;
    shPlane.position.set(0, 0.003, 0.01);
    holder.add(shPlane);

    const rig = {
      isStatic: true,
      holder,
      bodyMesh,
      bodyGeo,
      suitMat,
      helmetMount,
      bones: null,
      boneIdx: null,
      frontCanvas: document.createElement('canvas'),
      backCanvas: document.createElement('canvas'),
      frontTex: null,
      backTex: null,
      shadowTex: shTex,
      shadowMat: shPlane.material,
      shadowGeo: shPlane.geometry,
      neckHans,
    };
    rig.frontCanvas.width = 768;
    rig.frontCanvas.height = 1080;
    rig.backCanvas.width = 768;
    rig.backCanvas.height = 1080;

    rig.frontTex = new THREE.CanvasTexture(rig.frontCanvas);
    rig.frontTex.colorSpace = THREE.SRGBColorSpace;
    rig.frontTex.anisotropy = Math.min(4, st.renderer.capabilities.getMaxAnisotropy());
    rig.frontTex.minFilter = THREE.LinearMipmapLinearFilter;
    rig.frontTex.magFilter = THREE.LinearFilter;

    rig.backTex = new THREE.CanvasTexture(rig.backCanvas);
    rig.backTex.colorSpace = THREE.SRGBColorSpace;
    rig.backTex.anisotropy = Math.min(4, st.renderer.capabilities.getMaxAnisotropy());
    rig.backTex.minFilter = THREE.LinearMipmapLinearFilter;
    rig.backTex.magFilter = THREE.LinearFilter;

    suitMat.userData.suitUniforms.uFrontMap.value = rig.frontTex;
    suitMat.userData.suitUniforms.uBackMap.value = rig.backTex;

    st.phoneDriverRig = rig;
    return rig;
  }).catch((err) => {
    st.phoneDriverRigPromise = null;
    throw err;
  });
  return st.phoneDriverRigPromise;
}

/**
 * Returns driver_modeler's slim Nomex glove material (Glove v3: resolveTeamGlovePalette +
 * paintGloveLogoTexture + getGloveMaterial), cleanly stamping the sold `gloves` partner
 * logo onto the unmirrored dorsal contrast panel via `aGloveSide`.
 */
async function getBrandedGloveMaterial(rig, tv, wear, look, slots, isPhone) {
  const pal = resolveGlovePaletteSafe(tv, wear);
  const res = isPhone ? 256 : 1024;
  const brand = slots.gloves || null;

  // Glove v3 path: omit/pass pal.panelHex so contrast matches stitched dorsal/gauntlet panels
  if (typeof GloveApi.paintGloveLogoTexture === 'function') {
    if (!brand) return GloveApi.getGloveMaterial(pal, { resolution: res, logoTex: null });
    const entry = GloveApi.paintGloveLogoTexture(tv, brand, pal.panelHex || null);
    if (entry && entry.ready) await entry.ready;
    return GloveApi.getGloveMaterial(pal, { resolution: res, logoTex: entry ? entry.texture : null });
  }

  // Fallback for older glove.js without paintGloveLogoTexture
  return GloveApi.getGloveMaterial(pal, { resolution: res });
}

const _mSkin = new THREE.Matrix4();
function skinBindPoint(rig, boneName, x, y, z) {
  const v = new THREE.Vector3(x, y, z);
  if (rig.isStatic) {
    v.applyMatrix4(rig.bodyMesh.matrixWorld);
    return v;
  }
  const idx = rig.boneIdx && rig.boneIdx[boneName];
  if (idx != null) {
    const bone = rig.skinned.skeleton.bones[idx];
    const inv = rig.skinned.skeleton.boneInverses[idx];
    _mSkin.multiplyMatrices(bone.matrixWorld, inv);
    v.applyMatrix4(_mSkin);
  } else {
    v.applyMatrix4(rig.holder.matrixWorld);
  }
  return v;
}

function projectDriverSlot(rig, slot, camera, dx, dy, dw, dh, isBack) {
  const hw = (slot.projW || slot.w) * 0.5, hh = (slot.projH || slot.h) * 0.5;
  const sgn = isBack ? -1 : 1;
  const pts = [
    skinBindPoint(rig, slot.bone, slot.x - hw * sgn, slot.y - hh, slot.z),
    skinBindPoint(rig, slot.bone, slot.x + hw * sgn, slot.y - hh, slot.z),
    skinBindPoint(rig, slot.bone, slot.x + hw * sgn, slot.y + hh, slot.z),
    skinBindPoint(rig, slot.bone, slot.x - hw * sgn, slot.y + hh, slot.z),
  ];
  return projectPointsRect(pts, camera, dx, dy, dw, dh, 8, 8);
}

// ---------------------------------------------------------------------------
// 3. Sculpted 3D Podium Cap, Team Polo Shirt, Softshell Jacket & Headset
// ---------------------------------------------------------------------------
function buildCapGeometry(st) {
  const key = 'cap_geo_v2';
  if (st.sharedGeos.has(key)) return st.sharedGeos.get(key);
  // 6-panel athletic baseball cap crown
  const crown = new THREE.SphereGeometry(0.114, 36, 20, 0, Math.PI * 2, 0, Math.PI * 0.53);
  crown.scale(0.95, 0.90, 1.08);
  // Sculpted forward-only curved baseball cap bill (no rear ring/halo!)
  const nu = 28, nv = 12;
  const pPos = [], pIdx = [];
  const thick = 0.0055;
  const ringPts = (yOff) => {
    const base = pPos.length / 3;
    for (let iv = 0; iv <= nv; iv++) {
      const v = iv / nv; // 0 = forehead brow seam, 1 = curved front tip
      for (let iu = 0; iu <= nu; iu++) {
        const u = (iu / nu) * 2 - 1; // -1..+1 left-to-right
        // Bill contour tapers smoothly toward rounded tip; curves slightly down at sides (camber) and forward
        const halfW = 0.104 * (1 - 0.14 * v * v);
        const x = u * halfW;
        const browZ = Math.sqrt(Math.max(0.001, 1 - Math.min(0.96, u * u * 0.90))) * 0.116;
        const tipExt = 0.092 * Math.pow(Math.max(0, 1 - u * u * 0.88), 0.58);
        const z = browZ + v * tipExt;
        const camber = -0.020 * u * u * (0.35 + 0.65 * v);
        const drop = -0.016 * v - 0.008 * v * v;
        const y = -0.006 + camber + drop + yOff * (1 - 0.35 * v);
        pPos.push(x, y, z);
      }
    }
    return base;
  };
  const topBase = ringPts(+thick * 0.5);
  const botBase = ringPts(-thick * 0.5);
  const stride = nu + 1;
  for (let iv = 0; iv < nv; iv++) {
    for (let iu = 0; iu < nu; iu++) {
      const a = topBase + iv * stride + iu, b = a + 1, c2 = a + stride, d = c2 + 1;
      pIdx.push(a, c2, b, b, c2, d);
      const a2 = botBase + iv * stride + iu, b2 = a2 + 1, c3 = a2 + stride, d2 = c3 + 1;
      pIdx.push(a2, b2, c3, b2, d2, c3);
    }
  }
  // Stitch outer curved rim (iv = nv) so bill edge has smooth physical thickness
  for (let iu = 0; iu < nu; iu++) {
    const t0 = topBase + nv * stride + iu, t1 = t0 + 1;
    const b0 = botBase + nv * stride + iu, b1 = b0 + 1;
    pIdx.push(t0, b0, t1, t1, b0, b1);
  }
  const peak = new THREE.BufferGeometry();
  peak.setAttribute('position', new THREE.Float32BufferAttribute(pPos, 3));
  peak.setIndex(pIdx);
  peak.computeVertexNormals();
  // Top button
  const btn = new THREE.SphereGeometry(0.010, 14, 10);
  btn.scale(1, 0.42, 1);
  btn.translate(0, 0.103, 0);
  const pack = { crown, peak, btn };
  st.sharedGeos.set(key, pack);
  return pack;
}

const TEAMWEAR_HELPERS = {
  drawBrandWithLook,
  drawTeamMark,
  drawWebBand,
  drawWebBandV,
  inkOnHex,
  lumHex,
  hexToRgba,
  shade,
  mixHex,
  FONT,
};

/** The 2D paint helpers the scene builders of js/stage are given. Exported for tests/sponsor-liveries.mjs, which runs those builders in Node. */
export const STAGE_PAINT_HELPERS = TEAMWEAR_HELPERS;

function createCapObject(st, tv, wear, look, brandFront, brandSide, opts = {}) {
  return buildTeamCapObject(st, tv, wear, look, brandFront, brandSide, TEAMWEAR_HELPERS, opts);
}

/**
 * Builds a clean sculpted 3D torso/garment mesh (for Team Polo Shirt & Team Softshell Jacket)
 * with distortion-free front/back planar UVs (front: u=[0..0.5], back: u=[0.5..1]).
 */
function buildGarmentGeometry(st, isJacket) {
  const key = isJacket ? 'garment_jacket' : 'garment_polo';
  if (st.sharedGeos.has(key)) return st.sharedGeos.get(key);

  const group = {};
  // Sculpted anatomical torso loft (32 rings around, 22 vertical slices, y in [-0.36, +0.36])
  const nU = 40, nV = 22;
  const pos = [], nor = [], uv = [], idx = [];
  for (let iv = 0; iv <= nV; iv++) {
    const t = iv / nV; // 0 = hem, 1 = shoulder/neck top
    const y = -0.35 + t * 0.70;
    // Realistic athletic F1 polo/jacket silhouette
    let rx = isJacket ? 0.205 : 0.192;
    let rz = isJacket ? 0.122 : 0.112;
    if (t < 0.25) { rx *= 0.96 + 0.04 * (t / 0.25); rz *= 0.94 + 0.06 * (t / 0.25); }
    else if (t < 0.78) {
      const k = (t - 0.25) / 0.53;
      rx *= 1.0 + 0.14 * Math.sin(k * Math.PI * 0.72);
      rz *= 1.0 + 0.12 * Math.sin(k * Math.PI * 0.65);
    } else {
      const k = (t - 0.78) / 0.22;
      rx *= 1.11 - 0.66 * k * k;
      rz *= 1.06 - 0.42 * k * k;
    }
    for (let iu = 0; iu <= nU; iu++) {
      const s = iu / nU;
      const a = s * Math.PI * 2; // 0=+X, PI/2=+Z (front), PI=-X, 3PI/2=-Z (back)
      const ca = Math.cos(a), sa = Math.sin(a);
      // Slight chest contour & back shoulder blade contour
      const chestBulge = sa > 0 ? 1 + 0.08 * sa * Math.sin(t * Math.PI) : 1 + 0.04 * (-sa);
      const x = ca * rx;
      const z = sa * rz * chestBulge;
      pos.push(x, y, z);
      const nx = ca / (rx || 0.1), nz = sa / (rz || 0.1);
      const nl = Math.hypot(nx, nz) || 1;
      nor.push(nx / nl, 0.08 * (t - 0.5), nz / nl);
      // Front half maps into u in [0..0.5], Back half maps into u in [0.5..1.0]
      if (sa >= 0) {
        const uFront = 0.25 + (x / 0.54) * 0.48;
        uv.push(Math.max(0.01, Math.min(0.49, uFront)), t);
      } else {
        const uBack = 0.75 + (-x / 0.54) * 0.48;
        uv.push(Math.max(0.51, Math.min(0.99, uBack)), t);
      }
    }
  }
  for (let iv = 0; iv < nV; iv++) {
    for (let iu = 0; iu < nU; iu++) {
      const a = iv * (nU + 1) + iu, b = a + 1, c2 = a + (nU + 1), d = c2 + 1;
      // Outward-facing CCW winding so both front and back catch studio key/rim light properly
      idx.push(a, c2, b, b, c2, d);
    }
  }
  const torso = new THREE.BufferGeometry();
  torso.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  torso.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  torso.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  torso.setIndex(idx);
  torso.computeVertexNormals();
  group.torso = torso;

  // Sculpted collar ring (stand collar for jacket, folded polo collar for shirt)
  const collar = new THREE.CylinderGeometry(isJacket ? 0.092 : 0.098, isJacket ? 0.105 : 0.114, isJacket ? 0.072 : 0.056, 28, 1, true);
  collar.translate(0, 0.365, -0.005);
  group.collar = collar;

  // Sculpted sleeves + smooth rounded raglan shoulder caps (zero protruding cylinder tops!)
  const slLen = isJacket ? 0.50 : 0.22;
  const slR0 = isJacket ? 0.074 : 0.068;
  const slR1 = isJacket ? 0.050 : 0.058;
  const makeSleeve = (sideSign) => {
    const g = new THREE.CylinderGeometry(slR0 * 0.92, slR1, slLen, 24, 4, true);
    g.rotateY(Math.PI); // put UV u=0.50 cleanly facing +Z front camera!
    g.translate(0, -slLen * 0.5, 0);
    g.rotateZ(sideSign * (isJacket ? 0.28 : 0.36));
    g.translate(sideSign * (isJacket ? 0.180 : 0.172), 0.212, -0.004);
    return g;
  };
  const makeShoulder = (sideSign) => {
    const g = new THREE.SphereGeometry(slR0 * 0.90, 20, 16);
    g.scale(0.96, 0.78, 0.96);
    g.translate(sideSign * (isJacket ? 0.178 : 0.170), 0.208, -0.004);
    return g;
  };
  group.sleeveL = makeSleeve(1);
  group.sleeveR = makeSleeve(-1);
  group.shoulderL = makeShoulder(1);
  group.shoulderR = makeShoulder(-1);

  st.sharedGeos.set(key, group);
  return group;
}

function createGarmentObject(st, tv, wear, look, slots, isJacket, opts = {}) {
  return buildTeamGarmentObject(st, tv, wear, look, slots, isJacket, TEAMWEAR_HELPERS, opts);
}

function createHeadsetObject(st, tv, wear, look, brand, opts = {}) {
  return buildTeamHeadsetObject(st, tv, wear, look, brand, TEAMWEAR_HELPERS, opts);
}

// ---------------------------------------------------------------------------
// 4. Pit Crew Model (pitcrew.glb / pitcrew_lod1.glb with COLOR_0 shader)
// ---------------------------------------------------------------------------
async function acquirePitCrewPack(st, isPhone) {
  const url = isPhone ? PITCREW_LOD1_GLB_URL : PITCREW_GLB_URL;
  if (st.pitcrewCache.has(url)) return st.pitcrewCache.get(url);
  if (st.pitcrewPromises.has(url)) return st.pitcrewPromises.get(url);

  const p = loadGLB(url, {
    renderer: st.renderer,
    cache: true,
    label: 'Pit crew',
  }).then((gltf) => {
    const meshes = {};
    gltf.scene.traverse((o) => {
      if (o.isMesh && o.name) meshes[o.name] = o.geometry;
    });
    const pack = { url, meshes };
    st.pitcrewCache.set(url, pack);
    return pack;
  }).catch((err) => {
    st.pitcrewPromises.delete(url);
    throw err;
  });
  st.pitcrewPromises.set(url, p);
  return p;
}

/**
 * Decodes controls_modeler's lossless pitcrew.glb vertex encoding:
 * - COLOR_0 (vec3): r=foldAO [0.42..1], g=wSec [0..1], b=wDark [0..1]
 * - TEXCOORD_0 (uv): [0..1] UVs for curved sponsor/team logo patches (top=0, bottom=1 -> flipY=false)
 * - TEXCOORD_1 (uv1): x=matClass (0.10 Nomex, 0.40 gloves/boots, 0.55 kevlar/rubber, 0.70 metal,
 *   0.84 clearcoat helmet shell, 0.90 helmet stripe, 0.97 mirror visor);
 *   y=markKind (0.00 standard, 0.25 back team mark, 0.50 crewSuit, 0.75 crewHelmet, 1.00 chest team mark).
 */
function createPitCrewMaterial(tv, wear, look, slots, includeLogos = true) {
  const lkCrew = look && look.crew;
  const suitBg = lkCrew ? lkCrew.suit : wear.body;
  const helmBg = lkCrew ? lkCrew.helmet : (lumHex(wear.side) < 0.45 ? wear.side : wear.body);
  const priCol = new THREE.Color(suitBg);
  const secCol = new THREE.Color(lkCrew ? lkCrew.band : wear.trim);
  const helmCol = new THREE.Color(helmBg);
  const darkCol = new THREE.Color(0x161920);

  // 4-band brand atlas (512x1024, flipY=false):
  // slot 0 [0..256]:   back team mark (markKind = 0.25)
  // slot 1 [256..512]: chest crewSuit (markKind = 0.50)
  // slot 2 [512..768]: helmet crewHelmet (markKind = 0.75)
  // slot 3 [768..1024]: chest team mark (markKind = 1.00)
  const cv = document.createElement('canvas');
  cv.width = 512; cv.height = 1024;
  const c = cv.getContext('2d');
  c.clearRect(0, 0, 512, 1024);

  if (includeLogos) {
    // Band 0: Back team mark
    drawTeamMark(c, tv, 256, 128, 360, 170, suitBg);
    // Band 1: Chest crewSuit partner logo
    if (slots.crewSuit) {
      drawBrandWithLook(c, tv, look, slots.crewSuit, 256, 384, 420, 175, { hc: 195, surface: suitBg });
    }
    // Band 2: Helmet brow crewHelmet partner logo
    if (slots.crewHelmet) {
      drawBrandWithLook(c, tv, look, slots.crewHelmet, 256, 640, 410, 165, { hc: 185, surface: helmBg });
    }
    // Band 3: Chest team mark
    drawTeamMark(c, tv, 256, 896, 340, 170, suitBg);
  }

  const atlasTex = new THREE.CanvasTexture(cv);
  atlasTex.flipY = false;
  atlasTex.colorSpace = THREE.SRGBColorSpace;
  atlasTex.anisotropy = 4;

  const mat = new THREE.MeshPhysicalMaterial({
    name: 'figure_pitcrew',
    color: 0xffffff,
    roughness: 0.72,
    metalness: 0.0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.10,
    envMapIntensity: 0.90,
  });
  const uniforms = {
    uPri: { value: priCol },
    uSec: { value: secCol },
    uHelm: { value: helmCol },
    uDark: { value: darkCol },
    uAtlas: { value: atlasTex },
  };
  mat.customProgramCacheKey = () => 'figure-pitcrew-uv1-v3';
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `
        #include <common>
        attribute vec3 color;
        varying vec3 vCrewCol;
        varying vec2 vCrewUv;
        varying vec2 vCrewMat;
      `)
      .replace('#include <begin_vertex>', `
        #include <begin_vertex>
        vCrewCol = color;
        vCrewUv = uv;
        vCrewMat = uv1;
      `);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `
        #include <common>
        uniform vec3 uPri;
        uniform vec3 uSec;
        uniform vec3 uHelm;
        uniform vec3 uDark;
        uniform sampler2D uAtlas;
        varying vec3 vCrewCol;
        varying vec2 vCrewUv;
        varying vec2 vCrewMat;
      `)
      .replace('#include <map_fragment>', `
        float ao = clamp(vCrewCol.r, 0.42, 1.0);
        float wSec = clamp(vCrewCol.g, 0.0, 1.0);
        float wDark = clamp(vCrewCol.b, 0.0, 1.0);
        float cls = clamp(vCrewMat.x, 0.0, 1.0);
        float mk = clamp(vCrewMat.y, 0.0, 1.0);

        vec3 baseC = mix(uPri, uSec, wSec);
        // Brushed titanium/aluminium metal (0.64..0.76)
        float isMetal = smoothstep(0.64, 0.68, cls) * (1.0 - smoothstep(0.75, 0.79, cls));
        baseC = mix(baseC, vec3(0.84, 0.87, 0.91), isMetal * (1.0 - wDark));
        // Glossy clearcoat FIA helmet shell (0.80..0.87) & racing stripe (0.88..0.93)
        float isHelm = smoothstep(0.79, 0.82, cls) * (1.0 - smoothstep(0.87, 0.89, cls));
        float isStripe = smoothstep(0.87, 0.89, cls) * (1.0 - smoothstep(0.93, 0.95, cls));
        baseC = mix(baseC, mix(uHelm, uSec, wSec), isHelm);
        baseC = mix(baseC, uSec, isStripe);
        // Dark carbon/rubber/gloves/balaclava blend
        baseC = mix(baseC, uDark, wDark);
        // Mirror smoked visor (0.94..1.00)
        float isVisor = smoothstep(0.94, 0.96, cls);
        baseC = mix(baseC, vec3(0.03, 0.04, 0.07), isVisor);

        // Curved sponsor/team logo patches from TEXCOORD_0 + TEXCOORD_1.y (markKind)
        if (mk > 0.12) {
          float slotIdx = floor(clamp(mk * 4.0 - 0.5, 0.0, 3.0) + 0.001);
          vec2 aUv = vec2(clamp(1.0 - vCrewUv.x, 0.01, 0.99), (slotIdx + clamp(vCrewUv.y, 0.01, 0.99)) * 0.25);
          vec4 dec = texture2D(uAtlas, aUv);
          baseC = mix(baseC, dec.rgb, dec.a);
        }
        diffuseColor.rgb = baseC * mix(0.68, 1.06, ao);
      `)
      .replace('#include <roughnessmap_fragment>', `
        #include <roughnessmap_fragment>
        float rCls = clamp(vCrewMat.x, 0.0, 1.0);
        float r = 0.88;
        r = mix(r, 0.72, smoothstep(0.32, 0.38, rCls));
        r = mix(r, 0.56, smoothstep(0.48, 0.53, rCls));
        r = mix(r, 0.26, smoothstep(0.64, 0.68, rCls));
        r = mix(r, 0.14, smoothstep(0.79, 0.82, rCls));
        r = mix(r, 0.05, smoothstep(0.94, 0.96, rCls));
        roughnessFactor = r;
      `)
      .replace('#include <metalnessmap_fragment>', `
        #include <metalnessmap_fragment>
        float mCls = clamp(vCrewMat.x, 0.0, 1.0);
        float isM = smoothstep(0.64, 0.68, mCls) * (1.0 - smoothstep(0.76, 0.80, mCls));
        float isV = smoothstep(0.94, 0.96, mCls);
        metalnessFactor = isM * 0.85 + isV * 0.45;
      `)
      .replace('#include <lights_physical_fragment>', `
        #include <lights_physical_fragment>
        #ifdef USE_CLEARCOAT
          material.clearcoat *= smoothstep(0.79, 0.82, clamp(vCrewMat.x, 0.0, 1.0));
        #endif
      `);
  };
  mat.userData.dispose = () => { atlasTex.dispose(); mat.dispose(); };
  return mat;
}

// ---------------------------------------------------------------------------
// 5. Pit Lane Kit Builder (js/drive/world/kit/pitcomplex.js + shaders.js)
// ---------------------------------------------------------------------------
function acquireKitMaterials(st, isPhone) {
  if (!st.kitMats) {
    st.kitMats = createKitMaterials({
      instanced: false,
      night: false,
      dusk: false,
      wet: 0,
      aniso: isPhone ? 2 : 4,
      quality: isPhone ? 'med' : 'high',
    });
  }
  return st.kitMats;
}

function buildKitGroup(st, specName, lod, kitMats) {
  const key = `${specName}|${lod}`;
  let prims = st.kitProtos.get(key);
  if (!prims) {
    const k = PIT_SPECS[specName].build(lod);
    prims = k.b.toPrimitives();
    st.kitProtos.set(key, prims);
  }
  const grp = new THREE.Group();
  grp.name = `kit-${specName}`;
  for (let i = 0; i < prims.length; i++) {
    const prim = prims[i];
    const m = new THREE.Mesh(prim.geometry, kitMats.get(prim.family));
    grp.add(m);
  }
  return grp;
}

function makePanelMesh(w, h, paintFn, opts = {}) {
  const pw = opts.pw || 1024, ph = opts.ph || Math.max(128, Math.round(pw * (h / w)));
  const cv = document.createElement('canvas');
  cv.width = pw; cv.height = ph;
  const c = cv.getContext('2d');
  paintFn(c, pw, ph);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    roughness: opts.roughness != null ? opts.roughness : 0.42,
    metalness: opts.metalness != null ? opts.metalness : 0.08,
    emissive: opts.emissive ? new THREE.Color(opts.emissive) : new THREE.Color(0x000000),
    emissiveMap: opts.emissive ? tex : null,
    emissiveIntensity: opts.emissiveIntensity || 0,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const geo = new THREE.PlaneGeometry(w, h);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.userData.dispose = () => { tex.dispose(); mat.dispose(); geo.dispose(); };
  return mesh;
}

function worldBoxCorners(mesh, w, h) {
  mesh.updateMatrixWorld(true);
  const hw = w * 0.5, hh = h * 0.5;
  return [
    new THREE.Vector3(-hw, -hh, 0).applyMatrix4(mesh.matrixWorld),
    new THREE.Vector3(hw, -hh, 0).applyMatrix4(mesh.matrixWorld),
    new THREE.Vector3(hw, hh, 0).applyMatrix4(mesh.matrixWorld),
    new THREE.Vector3(-hw, hh, 0).applyMatrix4(mesh.matrixWorld),
  ];
}

// ---------------------------------------------------------------------------
// 6. Scene Renderers (Driver, Helmet, Team Wear, Garage/PitWall/Paddock/Board)
// ---------------------------------------------------------------------------
async function renderDriverView(st, ctx, W, H, k, tv, driver, slots, wear, look, view, hi, isPhone) {
  const useLite = isLowTierDriverMode(isPhone);
  const rig = useLite ? await acquirePhoneDriverRig(st) : await acquireDriverRig(st);
  paintDriverSuitTextures(rig, tv, driver, slots, wear, look, TEAMWEAR_HELPERS);
  if (!rig.isStatic) {
    const gloveMat = await getBrandedGloveMaterial(rig, tv, wear, look, slots, isPhone);
    rig.skinned.material = [rig.suitMat, gloveMat];
  }

  // Mount hero helmet (js/helmet.js: guarantees Hamilton Perplexity crown on every team!)
  const helmet = createHelmet(driver, { detail: 'hero', quality: isPhone ? 'med' : 'high', team: tv });
  while (rig.helmetMount.children.length > 0) rig.helmetMount.remove(rig.helmetMount.children[0]);
  rig.helmetMount.add(helmet);

  drawStudioBackdrop(ctx, W, H, wear.body);
  const spots = [];
  const cam = st.camera;

  const renderStanding = (dx, dy, dw, dh, isBack, mode, yawOverride = null) => {
    clearContent(st);
    const yaw = yawOverride != null ? yawOverride : (isBack ? Math.PI - 0.10 : 0.10);
    rig.holder.rotation.set(0, yaw, 0);
    rig.holder.position.set(0, 0, 0);
    st.contentRoot.add(rig.holder);

    // Camera framing per view mode
    if (mode === 'torso') {
      cam.fov = 22;
      cam.position.set(0.0, 1.32, 2.53);
      cam.lookAt(0.0, 1.30, 0.0);
    } else if (mode === 'legs') {
      cam.fov = 24;
      const distance = fitCameraDist(0.72, 1.08, cam.fov, dw / Math.max(1, dh), 1.015) + 0.17;
      cam.position.set(0.0, 0.56, distance);
      cam.lookAt(0.0, 0.53, 0.0);
    } else {
      cam.fov = 24;
      cam.position.set(0.0, 0.94, 4.42);
      cam.lookAt(0.0, 0.90, 0.0);
    }

    renderSubView(st, ctx, dx, dy, dw, dh, k, cam);

    // Project 3D slot bounds into CSS pixel kitSpots
    const list = rig.isStatic
      ? (isBack ? PHONE_DRIVER_BACK_SLOTS : PHONE_DRIVER_FRONT_SLOTS)
      : (isBack ? DRIVER_BACK_SLOTS : DRIVER_FRONT_SLOTS);
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (mode === 'torso' && s.y < 0.92) continue;
      if (mode === 'legs' && s.y > 1.06) continue;
      const r = projectDriverSlot(rig, s, cam, dx, dy, dw, dh, isBack);
      spots.push({ id: s.id, brand: slots[s.id] || null, x: r.x, y: r.y, w: r.w, h: r.h });
    }
    // Project slim Nomex gloves slots (both hands, cleanly outside hips!)
    if (!isBack && mode !== 'torso') {
      const handSpecs = rig.isStatic
        ? [[null, 0.246, 0.875, 0.110, 0.068, 0.125], [null, -0.246, 0.875, 0.110, 0.068, 0.125]]
        : [['LeftHand', 0.468, 0.935, 0.095, 0.068, 0.098], ['RightHand', -0.468, 0.935, 0.095, 0.068, 0.098]];
      for (const [bName, gx, gy, gz, gw, gh] of handSpecs) {
        const r = projectDriverSlot(rig, { bone: bName, x: gx, y: gy, z: gz, w: gw, h: gh }, cam, dx, dy, dw, dh, false);
        spots.push({ id: 'gloves', brand: slots.gloves || null, x: r.x, y: r.y, w: r.w, h: r.h });
      }
    }
  };

  const renderPodiumCap = (dx, dy, dw, dh) => {
    clearContent(st);
    const cap = createCapObject(st, tv, wear, look, slots.driverCap, null);
    cap.rotation.set(0.18, -0.28, 0);
    st.contentRoot.add(cap);
    frameAccessory(cam, dw, dh);
    renderSubView(st, ctx, dx, dy, dw, dh, k, cam);
    const pts = [
      new THREE.Vector3(-0.08, -0.02, 0.11).applyMatrix4(cap.matrixWorld),
      new THREE.Vector3(0.08, -0.02, 0.11).applyMatrix4(cap.matrixWorld),
      new THREE.Vector3(0.08, 0.09, 0.11).applyMatrix4(cap.matrixWorld),
      new THREE.Vector3(-0.08, 0.09, 0.11).applyMatrix4(cap.matrixWorld),
    ];
    const r = projectPointsRect(pts, cam, dx, dy, dw, dh, 18, 14);
    spots.push({ id: 'driverCap', brand: slots.driverCap || null, x: r.x, y: r.y, w: r.w, h: r.h });
    cap.userData.dispose();
  };

  const capSz = Math.max(10, Math.min(13, W * 0.02 + 6));
  const m = Math.max(6, Math.min(W, H) * 0.025);

  if (view === 'both') {
    const narrow = W < 500;
    const capW = Math.min(W * (narrow ? 0.20 : 0.22), narrow ? 78 : 130), capH = capW * 0.78;
    const figW = (W - m * 3 - (narrow ? capW * 0.85 : capW * 0.55)) * 0.5;
    const figH = H - m * 2 - capSz * 1.9;
    renderStanding(m, m, figW, figH, false, 'full');
    drawCaption(ctx, 'Front', m + figW * 0.5, H - m - capSz * 0.5, capSz);
    renderStanding(m * 2 + figW, m, figW, figH, true, 'full');
    drawCaption(ctx, 'Back', m * 2 + figW * 1.5, H - m - capSz * 0.5, capSz);
    // Podium cap cleanly tucked at bottom right
    const cx = W - capW - m, cy = H - capH - capSz * 1.8 - m;
    renderPodiumCap(cx, cy, capW, capH);
    drawCaption(ctx, 'Podium cap', cx + capW * 0.5, cy + capH + capSz * 0.75, Math.max(9, capSz - 1));
  } else if (view === 'back') {
    const fh = H - m * 2 - capSz * 1.8;
    renderStanding(m, m, W - m * 2, fh, true, 'full');
    drawCaption(ctx, 'Back', W * 0.5, H - m - capSz * 0.5, capSz);
  } else if (view === 'threequarter' || view === '3q') {
    const fh = H - m * 2 - capSz * 1.8;
    renderStanding(m, m, W - m * 2, fh, false, 'full', -0.44);
    drawCaption(ctx, 'Three-quarter', W * 0.5, H - m - capSz * 0.5, capSz);
  } else if (view === 'torso' || view === 'legs') {
    const fh = H - m * 2 - capSz * 1.8;
    renderStanding(m, m, W - m * 2, fh, false, view);
    drawCaption(ctx, view === 'torso' ? 'Suit upper front' : 'Suit lower front', W * 0.5, H - m - capSz * 0.5, capSz);
  } else {
    // 'front'
    const fh = H - m * 2 - capSz * 1.8;
    renderStanding(m, m, W - m * 2, fh, false, 'full');
    const capW = Math.min(W * 0.28, 128), capH = capW * 0.78;
    const cx = W - capW - m, cy = H - capH - capSz * 1.8 - m;
    renderPodiumCap(cx, cy, capW, capH);
    drawCaption(ctx, 'Podium cap', cx + capW * 0.5, cy + capH + capSz * 0.7, Math.max(9, capSz - 1));
  }

  // Cleanup helmet skin ref after blit (keep driverRig cached!)
  rig.helmetMount.remove(helmet);
  if (helmet.userData && helmet.userData.dispose) helmet.userData.dispose();

  drawHighlights(ctx, spots, hi, wear.trim);
  return spots;
}

// 3D Helmet views using js/helmet.js createHelmet('hero')
const HELMET_SLOT_3D = {
  front: [
    { id: 'helmetVisor', p: [0, 0.040, 0.135], hw: 0.068, hh: 0.018 },
    { id: 'helmetFront', p: [0, -0.068, 0.167], hw: 0.056, hh: 0.022 },
    { id: 'helmetChinSide', p: [0.095, -0.065, 0.095], hw: 0.032, hh: 0.022 },
    { id: 'helmetChinSide', p: [-0.095, -0.065, 0.095], hw: 0.032, hh: 0.022 },
  ],
  side: [
    { id: 'helmetSide', p: [0.096, 0.084, -0.006], hw: 0.056, hh: 0.025, sideAxis: true },
    { id: 'helmetLowerSide', p: [0.108, -0.065, 0.010], hw: 0.042, hh: 0.016, sideAxis: true },
    { id: 'helmetChinSide', p: [0.105, -0.068, 0.088], hw: 0.034, hh: 0.020, sideAxis: true },
  ],
  top: [
    { id: 'helmetTop', p: [0, 0.132, -0.012], hw: 0.068, hh: 0.072, topAxis: true },
  ],
  rear: [
    { id: 'helmetRear', p: [0, -0.043, -0.150], hw: 0.062, hh: 0.026 },
  ],
};

function renderHelmetView(st, ctx, W, H, k, tv, driver, slots, wear, view, hi, isPhone) {
  drawStudioBackdrop(ctx, W, H, wear.body);
  const spots = [];
  const cam = st.camera;
  const helmet = createHelmet(driver, { detail: 'hero', quality: isPhone ? 'med' : 'high', team: tv });

  const renderOne = (v, dx, dy, dw, dh) => {
    clearContent(st);
    helmet.rotation.set(0, 0, 0);
    st.contentRoot.add(helmet);
    cam.fov = 26;
    if (v === 'side') {
      cam.position.set(0.84, 0.03, 0.02);
      cam.up.set(0, 1, 0);
      cam.lookAt(0, 0.005, -0.005);
    } else if (v === 'top') {
      cam.position.set(0, 0.84, -0.001);
      cam.up.set(0, 0, 1);
      cam.lookAt(0, 0, 0);
    } else if (v === 'rear') {
      cam.position.set(0, 0.03, -0.84);
      cam.up.set(0, 1, 0);
      cam.lookAt(0, 0.005, 0);
    } else {
      cam.position.set(0, 0.03, 0.84);
      cam.up.set(0, 1, 0);
      cam.lookAt(0, 0.005, 0);
    }
    renderSubView(st, ctx, dx, dy, dw, dh, k, cam);
    cam.up.set(0, 1, 0);

    for (const s of (HELMET_SLOT_3D[v] || [])) {
      const [px, y, pz] = s.p;
      const py = s.id === 'helmetRear' && helmet.userData.crown ? 0.029 : y;
      let pts;
      if (s.sideAxis) {
        pts = [
          new THREE.Vector3(px, py - s.hh, pz - s.hw),
          new THREE.Vector3(px, py - s.hh, pz + s.hw),
          new THREE.Vector3(px, py + s.hh, pz + s.hw),
          new THREE.Vector3(px, py + s.hh, pz - s.hw),
        ];
      } else if (s.topAxis) {
        pts = [
          new THREE.Vector3(px - s.hw, py, pz - s.hh),
          new THREE.Vector3(px + s.hw, py, pz - s.hh),
          new THREE.Vector3(px + s.hw, py, pz + s.hh),
          new THREE.Vector3(px - s.hw, py, pz + s.hh),
        ];
      } else {
        pts = [
          new THREE.Vector3(px - s.hw, py - s.hh, pz),
          new THREE.Vector3(px + s.hw, py - s.hh, pz),
          new THREE.Vector3(px + s.hw, py + s.hh, pz),
          new THREE.Vector3(px - s.hw, py + s.hh, pz),
        ];
      }
      const r = projectPointsRect(pts, cam, dx, dy, dw, dh, 14, 10);
      spots.push({ id: s.id, brand: slots[s.id] || null, x: r.x, y: r.y, w: r.w, h: r.h });
    }
  };

  const m = Math.max(8, Math.min(W, H) * 0.03);
  const capSz = Math.max(10, Math.min(13, W * 0.02 + 5));
  if (view === 'all') {
    const views = [['front', 'Front'], ['side', 'Side'], ['top', 'Top'], ['rear', 'Rear']];
    const cols = W / H > 2.2 ? 4 : 2, rows = Math.ceil(4 / cols);
    const cw = (W - m * 2) / cols, ch = (H - m * 2) / rows;
    views.forEach(([v, lbl], i) => {
      const rx = m + (i % cols) * cw, ry = m + Math.floor(i / cols) * ch;
      renderOne(v, rx + 4, ry + 2, cw - 8, ch - capSz * 1.8);
      drawCaption(ctx, lbl, rx + cw * 0.5, ry + ch - capSz * 0.65, capSz);
    });
  } else {
    const v = ['front', 'side', 'top', 'rear'].includes(view) ? view : 'front';
    renderOne(v, m, m, W - m * 2, H - m * 2 - capSz * 1.6);
    drawCaption(ctx, v[0].toUpperCase() + v.slice(1), W * 0.5, H - m - capSz * 0.5, capSz);
  }

  clearContent(st);
  if (helmet.userData && helmet.userData.dispose) helmet.userData.dispose();
  drawHighlights(ctx, spots, hi, wear.trim);
  return spots;
}

function frameGarment(cam, width, height, jacket = false) {
  const aspect = width / Math.max(1, height);
  const distance = fitCameraDist(0.716, jacket ? 0.79 : 0.745, 26, aspect, 1.025) + 0.115;
  cam.fov = 26;
  cam.position.set(0, 0.04, distance);
  cam.lookAt(0, jacket ? 0.02 : 0.006, 0);
}

// Centre the object including the brim or mic, not just its local origin.
// These are the projected extents at each display angle, excluding shadows.
function frameAccessory(cam, width, height, view = 'front') {
  const side = view === 'side', headset = view === 'headset';
  const x = side ? -0.036 : -0.004;
  const minWidth = side ? 0.332 : headset ? 0.310 : 0.230;
  const minHeight = side ? 0.262 : headset ? 0.330 : 0.293;
  cam.fov = 26;
  const distance = fitCameraDist(minWidth, minHeight, 26, width / Math.max(1, height), 1.075);
  cam.position.set(x, headset ? 0.06 : 0.10, distance);
  cam.lookAt(x, side ? 0.015 : headset ? 0.012 : -0.004, side ? 0.01 : 0);
}

function garmentBox(obj, x, y, z, hw, hh) {
  return [
    new THREE.Vector3(x - hw, y - hh, z).applyMatrix4(obj.matrixWorld),
    new THREE.Vector3(x + hw, y - hh, z).applyMatrix4(obj.matrixWorld),
    new THREE.Vector3(x + hw, y + hh, z).applyMatrix4(obj.matrixWorld),
    new THREE.Vector3(x - hw, y + hh, z).applyMatrix4(obj.matrixWorld),
  ];
}

// 3D Team Wear view: high-detail driver rig dressed as pit crew + sculpted 3D shirt/jacket/cap/headset
async function renderTeamWearView(st, ctx, W, H, k, tv, slots, wear, look, hi, isPhone) {
  // The sheet is blitted once and cached. Give tiny sleeve and collar text a
  // filtered downsample on 1x desktops without changing its CSS pick boxes.
  if (!isPhone) k = Math.max(k, 1.5);
  ctx.imageSmoothingQuality = 'high';
  const useLiteCrew = isLowTierDriverMode(isPhone);
  const crewRig = useLiteCrew ? await acquirePhoneDriverRig(st) : await acquireDriverRig(st);
  drawStudioBackdrop(ctx, W, H, wear.body);
  const spots = [];
  const cam = st.camera;
  const m = Math.max(8, Math.min(W, H) * 0.025);
  const capSz = Math.max(9.5, Math.min(12.5, W * 0.018 + 5));

  // Build sculpted procedural teamwear assets & dress high-detail rig as FIA pit crew mechanic
  const shirt = createGarmentObject(st, tv, wear, look, slots, false, { isPhone });
  const jacket = createGarmentObject(st, tv, wear, look, slots, true, { isPhone });
  const capObj = createCapObject(st, tv, wear, look, slots.cap, slots.capSide, { isPhone });
  const headset = createHeadsetObject(st, tv, wear, look, slots.headset, { isPhone, showShadow: true });

  paintPitCrewSuitTextures(crewRig, tv, slots, wear, look, TEAMWEAR_HELPERS, STANDING_SUIT);
  if (!crewRig.isStatic) {
    const crewGloveMat = await getBrandedGloveMaterial(
      crewRig,
      tv,
      wear,
      look,
      { gloves: slots.crewSuit || slots.gloves },
      isPhone
    );
    crewRig.skinned.material = [crewRig.suitMat, crewGloveMat];
  }
  const { crewDriver, crewHelmetTv } = buildCrewHelmetInputs(tv, wear, slots);
  if (!st.crewHelmetCache) st.crewHelmetCache = new Map();
  const hKey = `${helmetSkinKey(crewDriver, crewHelmetTv, 1024)}|${wear.body}|${wear.trim}|${wear.line}|${slots.crewHelmet ? (slots.crewHelmet.id || slots.crewHelmet.name || '') : ''}`;
  let crewHelmet = st.crewHelmetCache.get(hKey);
  if (crewHelmet) {
    // Refresh LRU order
    st.crewHelmetCache.delete(hKey);
    st.crewHelmetCache.set(hKey, crewHelmet);
  } else {
    // detail:'hero' + quality:'low' keeps the full hero shell/visor/hardware with crisp 1024px skin
    // and keeps helmet.js GEOS/GRID/TEX caches hot across consecutive Team Wear renders!
    crewHelmet = createHelmet(crewDriver, {
      detail: 'hero',
      quality: 'low',
      team: crewHelmetTv,
    });
    st.crewHelmetCache.set(hKey, crewHelmet);
    while (st.crewHelmetCache.size > 6) {
      const oldestKey = st.crewHelmetCache.keys().next().value;
      const oldH = st.crewHelmetCache.get(oldestKey);
      st.crewHelmetCache.delete(oldestKey);
      if (oldH && oldH.userData && oldH.userData.dispose) oldH.userData.dispose();
    }
  }
  const crewAcc = buildPitCrewAccessories(st, crewRig, wear, isPhone);
  const restraint = crewRig.neckHans?.getObjectByName('standing-head-restraint');
  const prevRestraintVis = restraint?.visible;

  // Responsive layout: 2-row studio showcase on landscape, 3-row clean stack on phone
  const narrow = W / H < 1.05;
  let cells;
  if (!narrow) {
    const topH = (H - m * 3) * 0.57, botH = (H - m * 3) - topH;
    const w3 = (W - m * 4) / 3;
    const w4 = (W - m * 5) / 4;
    cells = {
      shirtFront: [m, m, w3, topH],
      jacket: [m * 2 + w3, m, w3, topH],
      crew: [m * 3 + w3 * 2, m, w3, topH],
      shirtBack: [m, m * 2 + topH, w4, botH],
      capFront: [m * 2 + w4, m * 2 + topH, w4, botH],
      capSide: [m * 3 + w4 * 2, m * 2 + topH, w4, botH],
      headset: [m * 4 + w4 * 3, m * 2 + topH, w4, botH],
    };
  } else {
    const r1H = (H - m * 4) * 0.36, r2H = (H - m * 4) * 0.36, r3H = (H - m * 4) * 0.28;
    const w2 = (W - m * 3) / 2, w3 = (W - m * 4) / 3;
    cells = {
      shirtFront: [m, m, w2, r1H],
      jacket: [m * 2 + w2, m, w2, r1H],
      crew: [m, m * 2 + r1H, w2, r2H],
      shirtBack: [m * 2 + w2, m * 2 + r1H, w2, r2H],
      capFront: [m, m * 3 + r1H + r2H, w3, r3H],
      capSide: [m * 2 + w3, m * 3 + r1H + r2H, w3, r3H],
      headset: [m * 3 + w3 * 2, m * 3 + r1H + r2H, w3, r3H],
    };
  }

  const pushProj = (id, pts, rect) => {
    const r = projectPointsRect(pts, cam, rect[0], rect[1], rect[2], rect[3] - capSz * 1.6, 12, 10);
    spots.push({ id, brand: slots[id] || null, x: r.x, y: r.y, w: r.w, h: r.h });
  };

  try {
    // 1. Team Shirt Front
    {
      const R = cells.shirtFront;
      clearContent(st);
      shirt.rotation.set(0, 0.08, 0);
      st.contentRoot.add(shirt);
      frameGarment(cam, R[2], R[3] - capSz * 1.6);
      renderSubView(st, ctx, R[0], R[1], R[2], R[3] - capSz * 1.6, k, cam);
      drawCaption(ctx, 'Team shirt front', R[0] + R[2] * 0.5, R[1] + R[3] - capSz * 0.55, capSz);
      pushProj('teamShirtCollar', garmentBox(shirt, 0, 0.310, 0.11, 0.095, 0.028), R);
      for (const p of POLO_PRINTS) {
        if (p.id && !p.back) pushProj(p.id, garmentBox(shirt, p.x, p.y, 0.121, p.w / 2, p.h / 2), R);
      }
      for (const s of [-1, 1]) pushProj('teamShirtSleeve', garmentBox(shirt, 0.256 * s, 0.149, 0.06, 0.05, 0.04), R);
    }

    // 2. Team Jacket Front
    {
      const R = cells.jacket;
      clearContent(st);
      jacket.rotation.set(0, -0.08, 0);
      st.contentRoot.add(jacket);
      frameGarment(cam, R[2], R[3] - capSz * 1.6, true);
      renderSubView(st, ctx, R[0], R[1], R[2], R[3] - capSz * 1.6, k, cam);
      drawCaption(ctx, 'Team jacket', R[0] + R[2] * 0.5, R[1] + R[3] - capSz * 0.55, capSz);
      for (const p of JACKET_PRINTS) {
        if (p.id) pushProj(p.id, garmentBox(jacket, p.x, p.y, 0.132, p.w / 2, p.h / 2), R);
      }
      for (const s of [-1, 1]) pushProj('teamJacketSleeve', garmentBox(jacket, 0.268 * s, 0.094, 0.06, 0.05, 0.042), R);
    }

    // 3. High-Detail Pit Crew Kit Figure (acquireDriverRig / acquirePhoneDriverRig + crew helmet + 3D protective gear)
    {
      const R = cells.crew;
      clearContent(st);
      while (crewRig.helmetMount.children.length > 0) crewRig.helmetMount.remove(crewRig.helmetMount.children[0]);
      crewRig.helmetMount.add(crewHelmet, crewAcc.helmetAttach);
      crewRig.holder.add(crewAcc.bodyAttach);
      if (restraint) restraint.visible = false;
      crewRig.holder.rotation.set(0, 0.14, 0);
      crewRig.holder.position.set(0, 0, 0);
      st.contentRoot.add(crewRig.holder);
      cam.fov = 24;
      cam.position.set(0, 0.94, 4.42);
      cam.lookAt(0, 0.90, 0);
      renderSubView(st, ctx, R[0], R[1], R[2], R[3] - capSz * 1.6, k, cam);
      drawCaption(ctx, 'Pit crew kit', R[0] + R[2] * 0.5, R[1] + R[3] - capSz * 0.55, capSz);
      const box = (x, y, z, hw, hh) => [
        new THREE.Vector3(x - hw, y - hh, z).applyMatrix4(crewRig.holder.matrixWorld),
        new THREE.Vector3(x + hw, y - hh, z).applyMatrix4(crewRig.holder.matrixWorld),
        new THREE.Vector3(x + hw, y + hh, z).applyMatrix4(crewRig.holder.matrixWorld),
        new THREE.Vector3(x - hw, y + hh, z).applyMatrix4(crewRig.holder.matrixWorld),
      ];
      pushProj('crewHelmet', box(0, 1.60, 0.14, 0.105, 0.085), R);
      pushProj('crewSuit', box(0, 1.214, 0.15, 0.135, 0.065), R);
    }

    // 4. Team Shirt Back
    {
      const R = cells.shirtBack;
      clearContent(st);
      shirt.rotation.set(0, Math.PI - 0.08, 0);
      st.contentRoot.add(shirt);
      frameGarment(cam, R[2], R[3] - capSz * 1.6);
      renderSubView(st, ctx, R[0], R[1], R[2], R[3] - capSz * 1.6, k, cam);
      drawCaption(ctx, 'Team shirt back', R[0] + R[2] * 0.5, R[1] + R[3] - capSz * 0.55, capSz);
      const p = POLO_PRINTS.find(q => q.id === 'teamShirtBack');
      pushProj(p.id, garmentBox(shirt, p.x, p.y, -0.125, p.w / 2, p.h / 2), R);
    }

    // 5. Team Cap Front
    {
      const R = cells.capFront;
      clearContent(st);
      capObj.rotation.set(0.18, -0.22, 0);
      st.contentRoot.add(capObj);
      frameAccessory(cam, R[2], R[3] - capSz * 1.6);
      renderSubView(st, ctx, R[0], R[1], R[2], R[3] - capSz * 1.6, k, cam);
      drawCaption(ctx, 'Team cap', R[0] + R[2] * 0.5, R[1] + R[3] - capSz * 0.55, capSz);
      const pts = [
        new THREE.Vector3(-0.075, -0.01, 0.115).applyMatrix4(capObj.matrixWorld),
        new THREE.Vector3(0.075, -0.01, 0.115).applyMatrix4(capObj.matrixWorld),
        new THREE.Vector3(0.075, 0.088, 0.115).applyMatrix4(capObj.matrixWorld),
        new THREE.Vector3(-0.075, 0.088, 0.115).applyMatrix4(capObj.matrixWorld),
      ];
      pushProj('cap', pts, R);
    }

    // 6. Team Cap Side
    {
      const R = cells.capSide;
      clearContent(st);
      capObj.rotation.set(0.12, -Math.PI * 0.48, 0);
      st.contentRoot.add(capObj);
      frameAccessory(cam, R[2], R[3] - capSz * 1.6, 'side');
      renderSubView(st, ctx, R[0], R[1], R[2], R[3] - capSz * 1.6, k, cam);
      drawCaption(ctx, 'Cap side', R[0] + R[2] * 0.5, R[1] + R[3] - capSz * 0.55, capSz);
      const pts = [
        new THREE.Vector3(0.105, -0.005, -0.065).applyMatrix4(capObj.matrixWorld),
        new THREE.Vector3(0.105, -0.005, 0.065).applyMatrix4(capObj.matrixWorld),
        new THREE.Vector3(0.105, 0.072, 0.065).applyMatrix4(capObj.matrixWorld),
        new THREE.Vector3(0.105, 0.072, -0.065).applyMatrix4(capObj.matrixWorld),
      ];
      pushProj('capSide', pts, R);
    }

    // 7. Pit Wall Headset
    {
      const R = cells.headset;
      clearContent(st);
      headset.rotation.set(0.12, -0.78, 0);
      st.contentRoot.add(headset);
      frameAccessory(cam, R[2], R[3] - capSz * 1.6, 'headset');
      renderSubView(st, ctx, R[0], R[1], R[2], R[3] - capSz * 1.6, k, cam);
      drawCaption(ctx, 'Pit wall headset', R[0] + R[2] * 0.5, R[1] + R[3] - capSz * 0.55, capSz);
      const pts = [
        new THREE.Vector3(0.135, -0.070, -0.052).applyMatrix4(headset.matrixWorld),
        new THREE.Vector3(0.135, -0.070, 0.052).applyMatrix4(headset.matrixWorld),
        new THREE.Vector3(0.135, 0.034, 0.052).applyMatrix4(headset.matrixWorld),
        new THREE.Vector3(0.135, 0.034, -0.052).applyMatrix4(headset.matrixWorld),
      ];
      pushProj('headset', pts, R);
    }
  } finally {
    clearContent(st);
    crewRig.holder.remove(crewAcc.bodyAttach);
    crewRig.helmetMount.remove(crewHelmet);
    crewRig.helmetMount.remove(crewAcc.helmetAttach);
    if (restraint) restraint.visible = prevRestraintVis;
    crewAcc.dispose();
    shirt.userData.dispose();
    jacket.userData.dispose();
    capObj.userData.dispose();
    headset.userData.dispose();
  }

  drawHighlights(ctx, spots, hi, wear.trim);
  return spots;
}

// ---------------------------------------------------------------------------
// 7. 3D Garage, Pit Wall, Paddock, Partner Board & Combined Sheet Scenes
// ---------------------------------------------------------------------------
function paintMiniBoardCanvas(c, w, h, tv, slots, wear, look) {
  c.fillStyle = LIGHT;
  c.fillRect(0, 0, w, h);
  c.fillStyle = wear.body;
  c.fillRect(0, 0, w, h * 0.13);
  if (look && look.web) drawWebBand(c, look, 0, h * 0.13, w, h * 0.035, 0);
  drawTeamMark(c, tv, w * 0.5, h * 0.065, w * 0.42, h * 0.09, wear.body);
  const list = boardListOf(tv, slots);
  if (list.length) {
    const cols = Math.min(6, Math.max(3, Math.ceil(Math.sqrt(list.length * 1.4))));
    const rows = Math.ceil(list.length / cols);
    const y0 = h * 0.18, ih = h - y0 - h * 0.04, cw = (w - 16) / cols, ch = ih / Math.max(1, rows);
    list.forEach((b, i) => {
      const col = i % cols, row = Math.floor(i / cols);
      drawBrandWithLook(c, tv, look, b, 8 + col * cw + cw * 0.5, y0 + row * ch + ch * 0.5, cw * 0.78, ch * 0.56, { hc: ch * 0.68, surface: LIGHT });
    });
  }
}

async function renderGarageBay3D(st, ctx, dx, dy, dw, dh, k, tv, slots, wear, look, isPhone, includeU11Spots) {
  const lod = isPhone ? 1 : 0;
  const kitMats = acquireKitMaterials(st, isPhone);
  kitMats.setDefaultTint(hexToRgb01(wear.body), hexToRgb01(wear.trim), 0.37, 0);

  clearContent(st);
  const owned = [];
  const root = new THREE.Group();
  st.contentRoot.add(root);

  // Blender-modelled pit garage bay + cantilevered pit-stop overhead boom gantry
  const bay = await buildStageGarageBay(st, { lod, wear, kitMats, isPhone, buildFallback: buildKitGroup });
  const gantry = buildKitGroup(st, 'pit_stop_gantry', lod, kitMats);
  root.add(bay, gantry);

  // Add pit lane asphalt apron in front of garage (z < -1.12)
  const apronGeo = new THREE.PlaneGeometry(24, 14);
  const apronMat = new THREE.MeshStandardMaterial({ color: 0x22252c, roughness: 0.86, metalness: 0.05 });
  const apron = new THREE.Mesh(apronGeo, apronMat);
  apron.rotation.x = -Math.PI / 2;
  apron.position.set(0, 0.02, -6.5);
  root.add(apron);
  owned.push(apronGeo, apronMat);

  // Standing 3D pit crew mechanic from pitcrew.glb inside the garage threshold
  let crewMat = null;
  try {
    const crewPack = await acquirePitCrewPack(st, isPhone);
    crewMat = createPitCrewMaterial(tv, wear, look, slots, true);
    const crewGeo = crewPack.meshes.Crew_StandIdle || Object.values(crewPack.meshes)[0];
    const m1 = new THREE.Mesh(crewGeo, crewMat);
    m1.position.set(-4.35, 0.12, 1.35);
    m1.rotation.y = Math.PI + 0.25; // Facing pit lane (-Z)
    root.add(m1);
  } catch (e) { /* keep going if pitcrew unavailable */ }

  const trackPanels = [];
  const addPanel = (id, w, h, pos, rot, paintFn, pOpts) => {
    const m = makePanelMesh(w, h, paintFn, pOpts);
    m.position.set(pos[0], pos[1], pos[2]);
    if (rot) m.rotation.set(rot[0], rot[1], rot[2]);
    root.add(m);
    owned.push(m.userData);
    trackPanels.push({ id, mesh: m, w, h });
    return m;
  };

  // NOTE on pit_garage_bay orientation: front faces -Z (pit lane is at -Z, back wall is at +7.40)!
  // So panels facing the camera at -Z rotate Y by Math.PI!
  // 1. Mezzanine Header Fascia (garageHeader) at y=5.12, z=-0.09 (clear above pitGantry sightline!)
  addPanel('garageHeader', 14.8, 1.12, [0, 5.12, -0.09], [0, Math.PI, 0], (c, pw, ph) => {
    const bg = wear.body;
    c.fillStyle = bg;
    c.fillRect(0, 0, pw, ph);
    c.fillStyle = wear.trim;
    c.fillRect(0, ph - 16, pw, 16);
    if (look && look.web) drawWebBand(c, look, 0, ph - 38, pw, 22, 0);
    drawTeamMark(c, tv, pw * 0.14, ph * 0.48, pw * 0.18, ph * 0.68, bg);
    if (slots.garageHeader) {
      drawBrandWithLook(c, tv, look, slots.garageHeader, pw * 0.56, ph * 0.48, pw * 0.46, ph * 0.62, { hc: ph * 0.72, surface: bg });
    } else {
      c.font = `800 ${Math.round(ph * 0.42)}px ${FONT}`;
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillStyle = inkOnHex(bg);
      c.fillText(String(tv.name || tv.short || tv.id || '').toUpperCase(), pw * 0.56, ph * 0.48);
    }
  }, { pw: 1024, ph: 128, emissive: '#ffffff', emissiveIntensity: 0.12 });

  // 2. Overhead Pit Stop Gantry Banner (pitGantry) mounted below boom so header + gantry never overlap
  addPanel('pitGantry', 5.2, 0.54, [0, 3.68, -4.60], [0, Math.PI, 0], (c, pw, ph) => {
    const bg = '#151820';
    c.fillStyle = bg;
    c.fillRect(0, 0, pw, ph);
    c.fillStyle = wear.body;
    c.fillRect(0, 0, pw, 14);
    c.fillStyle = wear.trim;
    c.fillRect(0, ph - 12, pw, 12);
    if (slots.pitGantry) {
      drawBrandWithLook(c, tv, look, slots.pitGantry, pw * 0.5, ph * 0.52, pw * 0.68, ph * 0.60, { hc: ph * 0.68, surface: bg });
    } else {
      drawTeamMark(c, tv, pw * 0.5, ph * 0.52, pw * 0.36, ph * 0.56, bg);
    }
  }, { pw: 768, ph: 128, emissive: '#ffffff', emissiveIntensity: 0.10 });

  // 3. Garage Back Wall Hero Team Panel (garage) at z = 7.26, y = 2.15 (left-center bay)
  addPanel('garage', 7.2, 1.55, [-3.3, 2.20, 7.24], [0, Math.PI, 0], (c, pw, ph) => {
    const bg = wear.body;
    c.fillStyle = bg;
    c.fillRect(0, 0, pw, ph);
    c.fillStyle = wear.trim;
    c.fillRect(0, 0, pw, 14);
    if (look && look.web) drawWebBand(c, look, 0, ph - 26, pw, 22, 0);
    const same = slots.garage && markIs(tv, slots.garage);
    if (!same) drawTeamMark(c, tv, pw * 0.22, ph * 0.5, pw * 0.30, ph * 0.62, bg);
    if (slots.garage) {
      drawBrandWithLook(c, tv, look, slots.garage, same ? pw * 0.5 : pw * 0.66, ph * 0.5, same ? pw * 0.72 : pw * 0.56, ph * 0.62, { hc: ph * 0.72, surface: bg });
    }
  }, { pw: 1024, ph: 256, emissive: '#ffffff', emissiveIntensity: 0.14 });

  // 4. Partner Board hanging on Back Wall right side (garageBoard) at z = 7.24, x = +3.85
  addPanel('garageBoard', 4.8, 1.85, [3.85, 2.15, 7.24], [0, Math.PI, 0], (c, pw, ph) => {
    paintMiniBoardCanvas(c, pw, ph, tv, slots, wear, look);
  }, { pw: 768, ph: 320, emissive: '#ffffff', emissiveIntensity: 0.12 });

  if (includeU11Spots) {
    // 5. Left & Right Side Wall Panels positioned below shelf beam (unobstructed!)
    addPanel('garageWallLeft', 4.8, 1.24, [7.46, 1.72, 3.45], [0, -Math.PI / 2, 0], (c, pw, ph) => {
      c.fillStyle = LIGHT;
      c.fillRect(0, 0, pw, ph);
      c.fillStyle = wear.body;
      c.fillRect(0, 0, pw, 22);
      if (slots.garageWallLeft) drawBrandWithLook(c, tv, look, slots.garageWallLeft, pw * 0.5, ph * 0.54, pw * 0.76, ph * 0.62, { hc: ph * 0.72, surface: LIGHT });
    }, { pw: 768, ph: 256 });

    addPanel('garageWallRight', 4.8, 1.24, [-7.46, 1.72, 3.45], [0, Math.PI / 2, 0], (c, pw, ph) => {
      c.fillStyle = LIGHT;
      c.fillRect(0, 0, pw, ph);
      c.fillStyle = wear.body;
      c.fillRect(0, 0, pw, 22);
      if (slots.garageWallRight) drawBrandWithLook(c, tv, look, slots.garageWallRight, pw * 0.5, ph * 0.54, pw * 0.76, ph * 0.62, { hc: ph * 0.72, surface: LIGHT });
    }, { pw: 768, ph: 256 });

    // 6. Epoxy Garage Floor Mat Brand Decal (garageFloor)
    addPanel('garageFloor', 4.6, 2.4, [0, 0.16, 1.85], [-Math.PI / 2, 0, Math.PI], (c, pw, ph) => {
      const bg = '#272b34';
      c.fillStyle = bg;
      c.fillRect(0, 0, pw, ph);
      c.strokeStyle = wear.trim;
      c.lineWidth = 14;
      c.strokeRect(10, 10, pw - 20, ph - 20);
      if (slots.garageFloor) drawBrandWithLook(c, tv, look, slots.garageFloor, pw * 0.5, ph * 0.5, pw * 0.78, ph * 0.62, { hc: ph * 0.72, surface: bg });
      else drawTeamMark(c, tv, pw * 0.5, ph * 0.5, pw * 0.36, ph * 0.50, bg);
    }, { pw: 768, ph: 384, roughness: 0.28 });

    // 7. Rolling Tool Cabinets Brand Panel (garageCabinets) on front trolley face
    addPanel('garageCabinets', 1.65, 0.78, [5.65, 0.66, 1.02], [0, Math.PI, 0], (c, pw, ph) => {
      const bg = wear.body;
      c.fillStyle = bg;
      c.fillRect(0, 0, pw, ph);
      c.fillStyle = '#15171d';
      c.fillRect(0, 0, pw, 16);
      if (slots.garageCabinets) drawBrandWithLook(c, tv, look, slots.garageCabinets, pw * 0.5, ph * 0.56, pw * 0.80, ph * 0.62, { hc: ph * 0.72, surface: bg });
    }, { pw: 512, ph: 256 });

    // 8. Heated Tyre Blankets Stack & Brand Panel (tyreBlankets) at left/right front apron
    const stackGrp = new THREE.Group();
    stackGrp.position.set(-5.75, 0.12, 1.45);
    const tyreGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.34, 24);
    const blanketMat = new THREE.MeshStandardMaterial({ color: 0x16181e, roughness: 0.78 });
    const stripeMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(wear.body), roughness: 0.65 });
    for (let i = 0; i < 3; i++) {
      const ty = new THREE.Mesh(tyreGeo, blanketMat);
      ty.position.y = 0.18 + i * 0.36;
      stackGrp.add(ty);
      const stp = new THREE.Mesh(new THREE.CylinderGeometry(0.366, 0.366, 0.06, 24), stripeMat);
      stp.position.y = 0.18 + i * 0.36;
      stackGrp.add(stp);
      owned.push(stp.geometry);
    }
    root.add(stackGrp);
    owned.push(tyreGeo, blanketMat, stripeMat);

    addPanel('tyreBlankets', 1.45, 0.68, [-5.75, 0.72, 1.04], [0, Math.PI, 0], (c, pw, ph) => {
      const bg = '#15171d';
      c.fillStyle = bg;
      c.fillRect(0, 0, pw, ph);
      c.fillStyle = wear.trim;
      c.fillRect(0, 0, pw, 14);
      c.fillRect(0, ph - 14, pw, 14);
      if (slots.tyreBlankets) drawBrandWithLook(c, tv, look, slots.tyreBlankets, pw * 0.5, ph * 0.5, pw * 0.80, ph * 0.64, { hc: ph * 0.72, surface: bg });
    }, { pw: 512, ph: 256 });
  }

  // Camera positioned cleanly in pit lane looking into the 3D garage & under gantry (aspect-aware so zero edge clip)
  const cam = st.camera;
  cam.fov = 34;
  const gAspect = dw / Math.max(1, dh);
  const gDist = Math.max(13.8, fitCameraDist(13.6, 5.4, 34, gAspect, 1.08) + 1.0);
  cam.position.set(0.0, 2.85, -gDist);
  cam.lookAt(0.0, 2.42, 1.6);
  if (!st.kitWarmed) {
    sizeRenderer(st, 64, 64);
    cam.aspect = 1;
    cam.updateProjectionMatrix();
    st.scene.updateMatrixWorld(true);
    if (typeof st.renderer.compileAsync === 'function') {
      await st.renderer.compileAsync(st.scene, cam);
    } else {
      st.renderer.compile(st.scene, cam);
    }
    st.renderer.clear(true, true, true);
    st.renderer.render(st.scene, cam);
    st.kitWarmed = true;
  }
  renderSubView(st, ctx, dx, dy, dw, dh, k, cam);

  const spots = [];
  for (const tp of trackPanels) {
    const r = projectPointsRect(worldBoxCorners(tp.mesh, tp.w, tp.h), cam, dx, dy, dw, dh, 14, 12);
    spots.push({ id: tp.id, brand: slots[tp.id] || null, x: r.x, y: r.y, w: r.w, h: r.h });
  }

  clearContent(st);
  if (crewMat) crewMat.userData.dispose();
  for (const o of owned) if (o && o.dispose) o.dispose();
  return spots;
}

async function renderPitWall3D(st, ctx, dx, dy, dw, dh, k, tv, slots, wear, look, isPhone, includeU11Spots) {
  const usePhone = isLowTierDriverMode(isPhone);
  clearContent(st);

  const crewPack = await acquirePitCrewPack(st, usePhone);
  const crewMat = createPitCrewMaterial(tv, wear, look, slots, false);

  const built = buildPitWallScene(
    st,
    tv,
    slots,
    wear,
    look,
    { isPhone: usePhone, includeU11Spots, crewPack, crewMat },
    {
      drawBrandWithLook,
      drawTeamMark,
      drawWebBand,
      inkOnHex,
      driverById,
      createHeadsetObject,
    }
  );
  st.contentRoot.add(built.root);

  const cam = st.camera;
  cam.fov = 29;
  const pwAspect = dw / Math.max(1, dh);
  const pwDist = Math.max(8.8, fitCameraDist(includeU11Spots ? 8.8 : 6.8, 3.65, 29, pwAspect, 1.12));
  // Architectural 3/4 pit-lane angle revealing canopy overhang, open right glass windscreen, desk, stools, dual monitors & antennas
  cam.position.set(includeU11Spots ? 2.55 : 1.95, 2.18, pwDist);
  cam.lookAt(includeU11Spots ? -0.26 : -0.62, 1.46, 0.08);
  if (!st.kitWarmed) {
    sizeRenderer(st, 64, 64);
    cam.aspect = pwAspect;
    cam.updateProjectionMatrix();
    st.scene.updateMatrixWorld(true);
    st.renderer.compile(st.scene, cam);
    st.renderer.clear(true, true, true);
    st.renderer.render(st.scene, cam);
    st.kitWarmed = true;
  }
  renderSubView(st, ctx, dx, dy, dw, dh, k, cam);

  const spots = [];
  for (const tp of built.trackPanels) {
    const r = projectPointsRect(worldBoxCorners(tp.mesh, tp.w, tp.h), cam, dx, dy, dw, dh, 14, 12);
    spots.push({ id: tp.id, brand: slots[tp.id] || null, x: r.x, y: r.y, w: r.w, h: r.h });
  }

  clearContent(st);
  crewMat.userData.dispose();
  built.dispose();
  return spots;
}

/**
 * Feathered radial studio contact shadow disc (blends seamlessly into studio backdrop;
 * zero harsh rectangular floor slab cutouts!).
 */
function createStudioShadowDisc(width, depth, maxAlpha = 0.68) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const c = cv.getContext('2d');
  const g = c.createRadialGradient(64, 64, 6, 64, 64, 62);
  g.addColorStop(0.0, `rgba(0,0,0,${maxAlpha})`);
  g.addColorStop(0.45, `rgba(0,0,0,${(maxAlpha * 0.55).toFixed(3)})`);
  g.addColorStop(0.78, `rgba(0,0,0,${(maxAlpha * 0.16).toFixed(3)})`);
  g.addColorStop(1.0, 'rgba(0,0,0,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(cv);
  const geo = new THREE.PlaneGeometry(width, depth);
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
  const m = new THREE.Mesh(geo, mat);
  m.rotation.x = -Math.PI / 2;
  m.userData = { dispose: () => { geo.dispose(); mat.dispose(); tex.dispose(); } };
  return m;
}

/** Builds a realistic 3D extruded aluminum 4-chord lattice truss segment between two points. */
function buildTrussSpan(length, width, chordR, mat, owned) {
  const g = new THREE.Group();
  const hw = width * 0.5;
  const chordGeo = new THREE.CylinderGeometry(chordR, chordR, length, 8);
  owned.push(chordGeo);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const c = new THREE.Mesh(chordGeo, mat);
      c.position.set(sx * hw, 0, sz * hw);
      g.add(c);
    }
  }
  const nBays = Math.max(3, Math.round(length / (width * 1.15)));
  const bayH = length / nBays;
  const diagLen = Math.hypot(width, bayH);
  const diagAngle = Math.atan2(width, bayH);
  const diagGeo = new THREE.CylinderGeometry(chordR * 0.55, chordR * 0.55, diagLen, 6);
  const rungGeo = new THREE.CylinderGeometry(chordR * 0.55, chordR * 0.55, width, 6);
  rungGeo.rotateZ(Math.PI / 2);
  owned.push(diagGeo, rungGeo);
  for (let i = 0; i < nBays; i++) {
    const yc = -length * 0.5 + (i + 0.5) * bayH;
    const flip = (i % 2 === 0) ? 1 : -1;
    // Front & back diagonal cross-braces
    for (const sz of [-1, 1]) {
      const d = new THREE.Mesh(diagGeo, mat);
      d.position.set(0, yc, sz * hw);
      d.rotation.z = flip * diagAngle;
      g.add(d);
      const r = new THREE.Mesh(rungGeo, mat);
      r.position.set(0, yc - bayH * 0.5, sz * hw);
      g.add(r);
    }
  }
  return g;
}

function renderPaddockItem3D(st, ctx, dx, dy, dw, dh, k, tv, slots, wear, look, kind, isPhone = false) {
  clearContent(st);
  const tier = isPhone ? 'phone' : 'full';
  const built = buildPaddockItem(kind, {
    tv, slots, wear, look, tier,
    helpers: {
      drawBrandWithLook,
      drawTeamMark,
      drawWebBand,
    },
  });
  st.contentRoot.add(built.root);

  const cam = st.camera;
  const cp = built.cameraPreset;
  cam.fov = cp.fov;
  const aspect = dw / Math.max(1, dh);
  const dist = Math.max(cp.minDist, fitCameraDist(cp.fitW, cp.fitH, cp.fov, aspect, cp.margin));
  cam.position.set(cp.camOffsetX, cp.camY, dist);
  cam.lookAt(cp.target[0], cp.target[1], cp.target[2]);

  if (!st.kitWarmed) {
    sizeRenderer(st, 64, 64);
    cam.aspect = aspect;
    cam.updateProjectionMatrix();
    st.scene.updateMatrixWorld(true);
    st.renderer.compile(st.scene, cam);
    st.renderer.clear(true, true, true);
    st.renderer.render(st.scene, cam);
    st.kitWarmed = true;
  }

  renderSubView(st, ctx, dx, dy, dw, dh, k, cam);
  const r = projectPointsRect(worldBoxCorners(built.spotMesh, built.sw, built.sh), cam, dx, dy, dw, dh, 16, 12);

  clearContent(st);
  built.dispose();
  return [{ id: built.spotId, brand: slots[built.spotId] || null, x: r.x, y: r.y, w: r.w, h: r.h }];
}

function boardFitLayout(w, h, nTop, nRow) {
  let best = null;
  for (const tc of [nTop, Math.ceil(nTop / 2)]) {
    for (const rc of [13, 10, 9, 8, 7, 6, 5, 4]) {
      if (rc < tc && tc !== nTop) continue;
      const tr = Math.ceil(nTop / tc), rw = Math.ceil(nRow / rc), gap = Math.min(18, h * 0.032);
      const u = Math.min((h - gap) / (tr * 2 + rw), w / rc / 1.55);
      const th = Math.min(2 * u, w / tc / 1.55);
      const s = Math.min(w / rc * 0.78 / 3.2, u * 0.5);
      const st = Math.min(w / tc * 0.78 / 3.2, th * 0.5);
      const score = Math.min(s, st / 1.5);
      if (!best || score > best.score * 1.04) best = { score, tc, rc, tr, rw, u, th, gap };
    }
  }
  return best;
}

async function renderPartnerBoard3D(st, ctx, W, H, k, tv, slots, wear, look, hi, isPhone = false) {
  drawStudioBackdrop(ctx, W, H, wear.body);
  const m = Math.max(8, Math.min(W, H) * 0.025);
  const capSz = Math.max(10, Math.min(13, W * 0.02 + 5));
  const rows = boardRowsOf(tv, slots);
  const nTaken = rows.top.length + rows.row.length;

  clearContent(st);
  const owned = [];
  const root = new THREE.Group();
  st.contentRoot.add(root);

  // Architectural 3D studio partner press wall with brushed aluminium gallery frame, overhead wash bar & soft floor shadow
  const bw = 4.6, bh = Math.max(2.35, Math.min(3.35, bw * ((H - capSz * 2.5) / Math.max(200, W))));
  const bezelGeo = new THREE.BoxGeometry(bw + 0.22, bh + 0.22, 0.14);
  const bezelMat = new THREE.MeshStandardMaterial({ color: 0x262b36, roughness: 0.30, metalness: 0.78 });
  const bezel = new THREE.Mesh(bezelGeo, bezelMat);
  root.add(bezel);
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xbac3d2, roughness: 0.24, metalness: 0.88 });
  const topBarGeo = new THREE.BoxGeometry(bw + 0.26, 0.055, 0.18);
  const topBar = new THREE.Mesh(topBarGeo, rimMat); topBar.position.set(0, bh * 0.5 + 0.11, 0.02); root.add(topBar);
  const botBar = new THREE.Mesh(topBarGeo, rimMat); botBar.position.set(0, -bh * 0.5 - 0.11, 0.02); root.add(botBar);
  const lightBarGeo = new THREE.BoxGeometry(bw * 0.78, 0.04, 0.05);
  const lightBarMat = new THREE.MeshBasicMaterial({ color: 0xf4f7ff });
  const lightBar = new THREE.Mesh(lightBarGeo, lightBarMat); lightBar.position.set(0, bh * 0.5 + 0.16, 0.24); root.add(lightBar);
  const armGeo = new THREE.CylinderGeometry(0.012, 0.012, 0.26, 8);
  armGeo.rotateX(Math.PI / 2);
  for (const ax of [-bw * 0.32, 0, bw * 0.32]) {
    const a = new THREE.Mesh(armGeo, rimMat); a.position.set(ax, bh * 0.5 + 0.16, 0.12); root.add(a);
  }
  const bShadow = createStudioShadowDisc(bw + 1.2, 1.4, 0.62);
  bShadow.position.set(0, -bh * 0.5 - 0.18, 0.15);
  root.add(bShadow);
  owned.push(bezelGeo, bezelMat, rimMat, topBarGeo, lightBarGeo, lightBarMat, armGeo, bShadow.userData);

  // Paint high-res 2048px board surface & record normalized UV cell rectangles
  const texW = 1600, texH = Math.round(texW * (bh / bw));
  const cellRects = [];
  const panel = makePanelMesh(bw, bh, (c, pw, ph) => {
    c.fillStyle = LIGHT;
    c.fillRect(0, 0, pw, ph);
    const barH = Math.round(ph * 0.055);
    c.fillStyle = wear.body;
    c.fillRect(0, 0, pw, barH);
    if (look && look.web) drawWebBand(c, look, 0, barH, pw, Math.round(ph * 0.016), 0);
    const pad = Math.round(Math.min(pw, ph) * 0.028);
    const topY = barH + pad + (look && look.web ? Math.round(ph * 0.016) : 0);
    const iw = pw - pad * 2, ih = ph - topY - pad;
    const f = boardFitLayout(iw, ih, rows.nTop, rows.nRow);

    // Headline row (8 places: boardTop)
    const cwTop = iw / f.tc;
    for (let i = 0; i < rows.nTop; i++) {
      const col = i % f.tc, row = Math.floor(i / f.tc);
      const x = pad + col * cwTop, y = topY + row * f.th;
      const brand = rows.top[i] || null;
      if (brand) {
        drawBrandWithLook(c, tv, look, brand, x + cwTop * 0.5, y + f.th * 0.5, cwTop * 0.80, f.th * 0.54, { hc: f.th * 0.68, surface: LIGHT });
      } else {
        rrPath(c, x + cwTop * 0.08, y + f.th * 0.14, cwTop * 0.84, f.th * 0.72, 6);
        c.fillStyle = 'rgba(21,22,26,0.065)';
        c.fill();
      }
      cellRects.push({ id: 'boardTop', place: i, brand, u0: x / pw, v0: y / ph, u1: (x + cwTop) / pw, v1: (y + f.th) / ph });
    }

    // Divider line
    const divY = topY + f.tr * f.th + f.gap * 0.5;
    c.fillStyle = 'rgba(21,22,26,0.14)';
    c.fillRect(pad, divY, iw, 2);

    // Standard rows (52 places: boardRow)
    const rowY0 = topY + f.tr * f.th + f.gap;
    const cwRow = iw / f.rc;
    for (let i = 0; i < rows.nRow; i++) {
      const col = i % f.rc, row = Math.floor(i / f.rc);
      const x = pad + col * cwRow, y = rowY0 + row * f.u;
      const brand = rows.row[i] || null;
      if (brand) {
        drawBrandWithLook(c, tv, look, brand, x + cwRow * 0.5, y + f.u * 0.5, cwRow * 0.80, f.u * 0.52, { hc: f.u * 0.66, surface: LIGHT });
      } else {
        rrPath(c, x + cwRow * 0.08, y + f.u * 0.16, cwRow * 0.84, f.u * 0.68, 4);
        c.fillStyle = 'rgba(21,22,26,0.055)';
        c.fill();
      }
      cellRects.push({ id: 'boardRow', place: i, brand, u0: x / pw, v0: y / ph, u1: (x + cwRow) / pw, v1: (y + f.u) / ph });
    }
  }, { pw: texW, ph: texH, roughness: 0.35, emissive: '#ffffff', emissiveIntensity: 0.16 });
  panel.position.z = 0.078;
  root.add(panel);
  owned.push(panel.userData);

  const cam = st.camera;
  cam.fov = 36;
  const dist = Math.max((bh * 0.56) / Math.tan((cam.fov * Math.PI / 180) * 0.5), (bw * 0.56) / (Math.tan((cam.fov * Math.PI / 180) * 0.5) * ((W - m * 2) / Math.max(100, H - m * 2 - capSz * 1.9))));
  const camZ = dist * 1.12;
  const garageBg = await mountBoardGarageWall(st, root, { wear, camZ, isPhone });
  if (garageBg) bShadow.visible = false;
  cam.position.set(0, 0.04, camZ);
  cam.lookAt(0, 0, 0);

  const dh = H - m * 2 - capSz * 1.9;
  renderSubView(st, ctx, m, m, W - m * 2, dh, k, cam);
  drawCaption(ctx, `Partner board, ${nTaken} of ${rows.nTop + rows.nRow} places taken`, W * 0.5, H - m - capSz * 0.55, capSz);

  // Project all 60 cells into exact CSS pixel kitSpots!
  panel.updateMatrixWorld(true);
  const spots = [];
  for (let i = 0; i < cellRects.length; i++) {
    const cr = cellRects[i];
    const x0 = (cr.u0 - 0.5) * bw, x1 = (cr.u1 - 0.5) * bw;
    const y0 = (0.5 - cr.v0) * bh, y1 = (0.5 - cr.v1) * bh;
    const pts = [
      new THREE.Vector3(x0, y0, 0).applyMatrix4(panel.matrixWorld),
      new THREE.Vector3(x1, y0, 0).applyMatrix4(panel.matrixWorld),
      new THREE.Vector3(x1, y1, 0).applyMatrix4(panel.matrixWorld),
      new THREE.Vector3(x0, y1, 0).applyMatrix4(panel.matrixWorld),
    ];
    const r = projectPointsRect(pts, cam, m, m, W - m * 2, dh, 4, 4);
    spots.push({ id: cr.id, place: cr.place, brand: cr.brand, x: r.x, y: r.y, w: r.w, h: r.h });
  }

  clearContent(st);
  for (const o of owned) if (o && o.dispose) o.dispose();
  drawHighlights(ctx, spots, hi, wear.trim);
  return spots;
}

async function renderGarageSceneView(st, ctx, W, H, k, tv, slots, wear, look, sceneName, hi, isPhone) {
  const m = Math.max(8, Math.min(W, H) * 0.025);
  const capSz = Math.max(10, Math.min(13, W * 0.02 + 5));

  if (sceneName === 'board') {
    return renderPartnerBoard3D(st, ctx, W, H, k, tv, slots, wear, look, hi, isPhone);
  }
  drawStudioBackdrop(ctx, W, H, wear.body);
  let spots = [];

  if (sceneName === 'garage') {
    const dh = H - m * 2 - capSz * 1.9;
    spots = await renderGarageBay3D(st, ctx, m, m, W - m * 2, dh, k, tv, slots, wear, look, isPhone, true);
    drawCaption(ctx, 'Garage from the pit lane', W * 0.5, H - m - capSz * 0.55, capSz);
    // When boardTop or boardRow is highlighted while on garage scene, highlight the mounted garageBoard
    const effectiveHi = (hi === 'boardTop' || hi === 'boardRow') ? 'garageBoard' : hi;
    drawHighlights(ctx, spots, effectiveHi, wear.trim);
    return spots;
  }

  if (sceneName === 'pitwall') {
    const dh = H - m * 2 - capSz * 1.9;
    spots = await renderPitWall3D(st, ctx, m, m, W - m * 2, dh, k, tv, slots, wear, look, isPhone, true);
    drawCaption(ctx, 'Pit wall stand and pit board', W * 0.5, H - m - capSz * 0.55, capSz);
    drawHighlights(ctx, spots, hi, wear.trim);
    return spots;
  }

  if (sceneName === 'paddock') {
    const items = [
      ['backdrop', LABEL.backdrop || 'Media backdrop'],
      ['transporter', LABEL.transporter || 'Transporter'],
      ['hospitality', LABEL.hospitality || 'Hospitality unit'],
    ];
    const cols = W / H < 0.95 ? 1 : 3;
    const rows = Math.ceil(3 / cols);
    const cw = (W - m * (cols + 1)) / cols, ch = (H - m * (rows + 1)) / rows;
    for (let i = 0; i < items.length; i++) {
      const rx = m + (i % cols) * (cw + m), ry = m + Math.floor(i / cols) * (ch + m);
      const sp = renderPaddockItem3D(st, ctx, rx, ry, cw, ch - capSz * 1.8, k, tv, slots, wear, look, items[i][0], isPhone);
      spots.push(...sp);
      drawCaption(ctx, items[i][1], rx + cw * 0.5, ry + ch - capSz * 0.55, capSz);
    }
    drawHighlights(ctx, spots, hi, wear.trim);
    return spots;
  }

  // Combined Garage & Paddock sheet (no scene or unknown scene -> used by newteam.js & tests)
  const wide = W / H >= 1.3;
  let bayR, restR;
  if (wide) {
    const bw = (W - m * 3) * 0.52;
    bayR = [m, m, bw, H - m * 2];
    restR = [m * 2 + bw, m, W - m * 3 - bw, H - m * 2];
  } else {
    const bh = (H - m * 3) * 0.48;
    bayR = [m, m, W - m * 2, bh];
    restR = [m, m * 2 + bh, W - m * 2, H - m * 3 - bh];
  }
  const baySpots = await renderGarageBay3D(st, ctx, bayR[0], bayR[1], bayR[2], bayR[3] - capSz * 1.8, k, tv, slots, wear, look, isPhone, false);
  spots.push(...baySpots);
  drawCaption(ctx, 'Garage, gantry and partner board', bayR[0] + bayR[2] * 0.5, bayR[1] + bayR[3] - capSz * 0.55, capSz);

  // Right / bottom 2x2 grid: Pit wall, Media backdrop, Transporter, Hospitality
  const cw = (restR[2] - m) * 0.5, ch = (restR[3] - m) * 0.5;
  const sub = [
    ['pitwall', LABEL.pitWall || 'Pit wall stand'],
    ['backdrop', LABEL.backdrop || 'Media backdrop'],
    ['transporter', LABEL.transporter || 'Transporter'],
    ['hospitality', LABEL.hospitality || 'Hospitality unit'],
  ];
  for (let i = 0; i < 4; i++) {
    const rx = restR[0] + (i % 2) * (cw + m), ry = restR[1] + Math.floor(i / 2) * (ch + m);
    const sp = sub[i][0] === 'pitwall'
      ? await renderPitWall3D(st, ctx, rx, ry, cw, ch - capSz * 1.6, k, tv, slots, wear, look, isPhone, false)
      : renderPaddockItem3D(st, ctx, rx, ry, cw, ch - capSz * 1.6, k, tv, slots, wear, look, sub[i][0], isPhone);
    spots.push(...sp);
    drawCaption(ctx, sub[i][1], rx + cw * 0.5, ry + ch - capSz * 0.5, Math.max(9, capSz - 1));
  }

  drawHighlights(ctx, spots, hi, wear.trim);
  return spots;
}

async function renderKitCombinedView(st, ctx, W, H, k, tv, slots, wear, look, hi, isPhone) {
  drawStudioBackdrop(ctx, W, H, wear.body);
  const m = Math.max(8, Math.min(W, H) * 0.025);
  const capSz = Math.max(10, Math.min(12.5, W * 0.02 + 5));
  const spots = [];
  const cam = st.camera;

  const shirt = createGarmentObject(st, tv, wear, look, slots, false);
  const capObj = createCapObject(st, tv, wear, look, slots.cap, slots.capSide);

  const wide = W / H >= 1.2;
  const leftW = wide ? (W - m * 3) * 0.42 : W - m * 2;
  const bayR = wide ? [m * 2 + leftW, m, W - m * 3 - leftW, H - m * 2] : [m, m, W - m * 2, (H - m * 3) * 0.50];
  const shirtR = wide ? [m, m, leftW, (H - m * 3) * 0.62] : [m, m * 2 + bayR[3], (W - m * 3) * 0.62, (H - m * 3) * 0.50];
  const capR = wide ? [m, m * 2 + shirtR[3], leftW, (H - m * 3) * 0.38] : [m * 2 + shirtR[2], m * 2 + bayR[3], (W - m * 3) * 0.38, (H - m * 3) * 0.50];

  // Shirt
  clearContent(st);
  shirt.rotation.set(0, 0.08, 0);
  st.contentRoot.add(shirt);
  const shirtH = shirtR[3] - capSz * 1.5;
  frameGarment(cam, shirtR[2], shirtH);
  renderSubView(st, ctx, shirtR[0], shirtR[1], shirtR[2], shirtH, k, cam);
  drawCaption(ctx, 'Team shirt', shirtR[0] + shirtR[2] * 0.5, shirtR[1] + shirtR[3] - capSz * 0.5, capSz);
  const p = POLO_PRINTS.find(q => q.id === 'teamShirt');
  const pts = garmentBox(shirt, p.x, p.y, 0.121, p.w / 2, p.h / 2);
  spots.push({ id: p.id, brand: slots[p.id] || null, ...projectPointsRect(pts, cam, shirtR[0], shirtR[1], shirtR[2], shirtH) });

  // Cap
  clearContent(st);
  capObj.rotation.set(0.18, -0.22, 0);
  st.contentRoot.add(capObj);
  frameAccessory(cam, capR[2], capR[3] - capSz * 1.5);
  renderSubView(st, ctx, capR[0], capR[1], capR[2], capR[3] - capSz * 1.5, k, cam);
  drawCaption(ctx, 'Team cap', capR[0] + capR[2] * 0.5, capR[1] + capR[3] - capSz * 0.5, capSz);
  spots.push({ id: 'cap', brand: slots.cap || null, x: capR[0] + capR[2] * 0.25, y: capR[1] + capR[3] * 0.22, w: capR[2] * 0.5, h: capR[3] * 0.35 });

  // Garage Bay
  const baySpots = await renderGarageBay3D(st, ctx, bayR[0], bayR[1], bayR[2], bayR[3] - capSz * 1.5, k, tv, slots, wear, look, isPhone, false);
  spots.push(...baySpots);
  drawCaption(ctx, 'Garage', bayR[0] + bayR[2] * 0.5, bayR[1] + bayR[3] - capSz * 0.5, capSz);

  shirt.userData.dispose();
  capObj.userData.dispose();
  drawHighlights(ctx, spots, hi, wear.trim);
  return spots;
}

// ---------------------------------------------------------------------------
// 8. Public Entry Points for js/kit2d.js
// ---------------------------------------------------------------------------
let _logoProbeCtx = null;
function getLogoProbeCtx() {
  if (!_logoProbeCtx) {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 4;
    _logoProbeCtx = cv.getContext('2d');
  }
  return _logoProbeCtx;
}

async function preloadSceneLogos(tv, slots, wear, look) {
  const probe = getLogoProbeCtx();
  const surfaces = [wear.body, wear.side, wear.trim, LIGHT, '#151820'];
  const br = boardRowsOf(tv, slots);
  const allBrands = new Set();
  for (const v of Object.values(slots)) if (v) allBrands.add(v);
  for (const b of br.top) if (b) allBrands.add(b);
  for (const b of br.row) if (b) allBrands.add(b);
  if (look && look.titleMark) allBrands.add(look.titleMark);

  for (let pass = 0; pass < 3; pass++) {
    const miss = withMissing(() => {
      if (tv.id) {
        findTeamLogo(tv.id, 'color');
        findTeamLogo(tv.id, 'white');
        findTeamLogo(tv.id, 'black');
      }
      for (const brand of allBrands) {
        for (const surf of surfaces) {
          placeBrand(probe, brand, 180, 72, { surface: surf });
        }
      }
    });
    if (!miss.size) break;
    const loaded = await loadMissing(miss);
    if (!loaded) break;
  }
}

export async function renderFigure3D(canvas, kind, tv, driverInfo, opts = {}) {
  if (opts && opts.__primeOnly) return [];
  const st = getStage();
  if (!st) return null;

  const isPhone = isPhoneViewport();
  const dpr = Math.min(isPhone ? 1.5 : 2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
  const cw = canvas.clientWidth, ch = canvas.clientHeight;
  let W, H, k, targetW, targetH;
  if (cw && ch) {
    if (cw === canvas.width && ch === canvas.height && !canvas.style.width && !canvas.style.height) {
      canvas.style.width = cw + 'px';
      canvas.style.height = ch + 'px';
    }
    W = cw; H = ch; k = dpr;
    targetW = Math.round(W * k);
    targetH = Math.round(H * k);
  } else {
    W = canvas.width || 520;
    H = canvas.height || 400;
    k = 1;
    targetW = W;
    targetH = H;
  }

  noteTeam(tv);
  const slots = resolveSlots(tv);
  const wear = wearOf(tv);
  const look = dressOf(tv);
  const drv = driverInfo || DRIVER0;
  const subKey = kind === 'garage' ? (opts.scene || 'sheet') : (opts.view || 'default');
  const hi = opts.highlight || '';
  const tierKey = isLowTierDriverMode(isPhone) ? 'lite' : 'full';
  const cacheKey = `${kind}|${subKey}|${tierKey}|${hi}|${W}x${H}@${k}|${teamVisualKey(tv, slots, kind === 'driver' || kind === 'helmet' ? drv : null)}`;

  const blitToCanvas = (srcCanvas, wasHidden, tStart) => {
    if (canvas.width !== targetW) canvas.width = targetW;
    if (canvas.height !== targetH) canvas.height = targetH;
    const outCtx = canvas.getContext('2d', { willReadFrequently: true });
    outCtx.setTransform(1, 0, 0, 1, 0, 0);
    outCtx.clearRect(0, 0, targetW, targetH);
    outCtx.drawImage(srcCanvas, 0, 0, targetW, targetH);
    canvas.dataset.figPainted = '1';
    if (wasHidden) {
      const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - tStart;
      if (elapsed >= 24) {
        void canvas.offsetWidth;
        canvas.style.transition = 'opacity 150ms ease';
      } else {
        canvas.style.transition = '';
      }
      canvas.style.opacity = '1';
    }
  };

  // Synchronous cache hit: paint immediately with zero blank frame and zero hide/fade.
  const cachedFast = RENDER_CACHE.get(cacheKey);
  if (cachedFast) {
    blitToCanvas(cachedFast.canvas, false, 0);
    return cachedFast.spots.slice();
  }

  const tStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const wasHidden = !canvas.dataset.figPainted;
  if (wasHidden) {
    canvas.style.transition = '';
    canvas.style.opacity = '0';
  }

  // Preload core livery/helmet sheets PLUS every lazy partner/team logo referenced by this team's slots
  await Promise.all([
    preloadLiveryAssets().catch(() => null),
    preloadHelmetAssets().catch(() => null),
  ]);
  await preloadSceneLogos(tv, slots, wear, look);

  const cached = RENDER_CACHE.get(cacheKey);
  if (cached) {
    blitToCanvas(cached.canvas, wasHidden, tStart);
    return cached.spots.slice();
  }

  // Paint onto an offscreen canvas so we can cache the finished studio frame & handle missing logos cleanly
  const buf = document.createElement('canvas');
  buf.width = targetW;
  buf.height = targetH;
  const bCtx = buf.getContext('2d', { willReadFrequently: true });
  bCtx.imageSmoothingEnabled = true;
  bCtx.imageSmoothingQuality = 'high';

  let spots = [];
  for (let round = 0; round < 3; round++) {
    bCtx.setTransform(1, 0, 0, 1, 0, 0);
    bCtx.clearRect(0, 0, buf.width, buf.height);
    bCtx.setTransform(k, 0, 0, k, 0, 0);

    let renderPromise = null;
    const miss = withMissing(() => {
      if (kind === 'driver') {
        renderPromise = renderDriverView(st, bCtx, W, H, k, tv, drv, slots, wear, look, opts.view || 'front', hi, isPhone);
      } else if (kind === 'helmet') {
        spots = renderHelmetView(st, bCtx, W, H, k, tv, drv, slots, wear, opts.view || 'all', hi, isPhone);
      } else if (kind === 'wear') {
        renderPromise = renderTeamWearView(st, bCtx, W, H, k, tv, slots, wear, look, hi, isPhone);
      } else if (kind === 'garage') {
        renderPromise = renderGarageSceneView(st, bCtx, W, H, k, tv, slots, wear, look, opts.scene || null, hi, isPhone);
      } else if (kind === 'kit') {
        renderPromise = renderKitCombinedView(st, bCtx, W, H, k, tv, slots, wear, look, hi, isPhone);
      }
    });
    if (renderPromise) {
      spots = await renderPromise;
      // these scenes paint after an await, outside the withMissing() above: the files they asked for are in pendingLogos()
      for (const u of pendingLogos()) miss.add(u);
    }
    if (!miss.size) break;
    const loaded = await loadMissing(miss);
    if (!loaded) break;
  }

  cachePut(RENDER_CACHE, MAX_CACHE, cacheKey, { canvas: buf, spots });
  blitToCanvas(buf, wasHidden, tStart);
  return spots.slice();
}

let _figureAssetsPromise = null;

/**
 * Downloads and parses figure-stage GLBs (pitcrew) and scene logos into memory
 * WITHOUT creating a WebGL context or compiling shaders. Safe to run during
 * title-screen idle time while keeping post-reveal shader links at zero.
 */
export async function preloadFigureStageAssets({ teamVisual = null, isPhone = null } = {}) {
  const phone = isPhone == null ? isPhoneViewport() : !!isPhone;
  if (isLowTierDriverMode(phone)) return false;
  if (_figureAssetsPromise) return _figureAssetsPromise;
  _figureAssetsPromise = (async () => {
    const tv = teamVisual && teamVisual.id
      ? teamVisual
      : { id: 'ferrari', color: '#E8002D', livery: { base: '#E8002D', secondary: '#181818', accent: '#FFFFFF' } };
    noteTeam(tv);
    const slots = resolveSlots(tv);
    const wear = wearOf(tv);
    const look = dressOf(tv);
    const pitUrl = phone ? PITCREW_LOD1_GLB_URL : PITCREW_GLB_URL;
    await Promise.all([
      loadGLB(pitUrl, { cache: true, label: 'Pit crew' }).catch(() => null),
      loadGLB(DRIVER_BODY_URL, { cache: true, label: 'Standing driver' }).catch(() => null),
      preloadSceneLogos(tv, slots, wear, look).catch(() => null),
    ]);
    return true;
  })().catch((err) => {
    console.warn('[figure-stage] asset preload warning:', err && err.message);
    _figureAssetsPromise = null;
    return false;
  });
  return _figureAssetsPromise;
}

const yieldIdleSlice = () => new Promise(r => setTimeout(r, 12));

/**
 * Preloads desktop figure-stage GLBs (pitcrew, driver rig) and warms + pins
 * all WebGL shader programs for Team Wear, Garage, Pit Wall, Paddock, Partner Board, and Portraits
 * so opening those views never triggers late downloads or shader links.
 * Skips heavy work on phone/low tiers.
 */
export async function preloadFigureStage({ teamVisual = null, driverInfo = DRIVER0, isPhone = null } = {}) {
  const phone = isPhone == null ? isPhoneViewport() : !!isPhone;
  if (isLowTierDriverMode(phone)) return false;
  const st = getStage();
  if (!st) return false;
  if (st.preloadPromise) return st.preloadPromise;

  st.preloadPromise = (async () => {
    const tv = teamVisual && teamVisual.id
      ? teamVisual
      : { id: 'ferrari', color: '#E8002D', livery: { base: '#E8002D', secondary: '#181818', accent: '#FFFFFF' } };
    noteTeam(tv);
    const slots = resolveSlots(tv);
    const wear = wearOf(tv);
    const look = dressOf(tv);
    const drv = driverInfo || DRIVER0;

    await Promise.all([
      preloadLiveryAssets().catch(() => null),
      preloadHelmetAssets().catch(() => null),
      preloadSceneLogos(tv, slots, wear, look).catch(() => null),
      acquirePitCrewPack(st, false).catch(() => null),
      acquireDriverRig(st).catch(() => null),
    ]);

    const W = 240, H = 160;
    const buf = document.createElement('canvas');
    buf.width = W;
    buf.height = H;
    const ctx = buf.getContext('2d');
    const prevWarming = st.warming;
    st.warming = true;
    try {
      await renderTeamWearView(st, ctx, W, H, 1, tv, slots, wear, look, '', false);
      await yieldIdleSlice();
      await renderGarageSceneView(st, ctx, W, H, 1, tv, slots, wear, look, 'garage', '', false);
      await yieldIdleSlice();
      await renderGarageSceneView(st, ctx, W, H, 1, tv, slots, wear, look, 'pitwall', '', false);
      await yieldIdleSlice();
      await renderGarageSceneView(st, ctx, W, H, 1, tv, slots, wear, look, 'paddock', '', false);
      await yieldIdleSlice();
      await renderGarageSceneView(st, ctx, W, H, 1, tv, slots, wear, look, 'board', '', false);
      await yieldIdleSlice();
      await renderPortraitDataUrl({ name: drv.name || 'Driver', color: tv.color || '#E8002D', teamVisual: tv, driver: drv, role: 'driver', size: 96 });
      await renderPortraitDataUrl({ name: 'Principal', color: tv.color || '#E8002D', teamVisual: tv, role: 'staff', size: 96 });
      PORTRAIT_CACHE.clear();
    } finally {
      st.warming = prevWarming;
      clearContent(st);
    }
    return true;
  })().catch(err => {
    console.warn('[figure-stage] preload warning:', err && err.message);
    if (st) st.preloadPromise = null;
    return false;
  });

  return st.preloadPromise;
}

// ---------------------------------------------------------------------------
// 9. Photo-Less 3D Portrait Renderer (ZERO GLB download — uses js/helmet.js +
//    sculpted team-kit shoulders & headset; cached per person and livery!)
// ---------------------------------------------------------------------------
function hashName(str) {
  let h = 2166136261;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

function syntheticHelmetFor(name, color, existingHelmet) {
  if (existingHelmet && existingHelmet.base) return existingHelmet;
  const h = hashName(name);
  const accents = ['#ffffff', '#ffd200', '#00d2be', '#ff4020', '#40a8ff', '#d8e0ec'];
  const base = color || '#3a4256';
  const accent = accents[h % accents.length];
  const accent2 = lumHex(base) > 0.45 ? '#15171d' : '#f2f4f8';
  return { base, accent, accent2 };
}

// Portraits see a helmet or a headset, never the entire car. Keep unrelated placement changes out of their cache.
export function portraitMarkKey(tv, role, driver) {
  if (role === 'driver') return helmetSkinKey(driver, tv, 512);
  return [resolveSlots(tv).headset || '', tv.identity || '', tv.logo || '', tv.look || '', tv.code || ''].join('|');
}

/**
 * Renders a crisp 3D helmet-and-shoulders (for drivers without photos: academy, regens,
 * custom-team drivers) OR team-kit + headset bust (for staff & player manager),
 * returning a cached PNG data URL. Uses zero GLB downloads so regular menus stay light.
 */
export async function renderPortraitDataUrl({
  name = '',
  color = '#3a3a4a',
  teamVisual = null,
  driver = null,
  role = 'driver', // 'driver' | 'staff' | 'manager'
  size = 128,
} = {}) {
  const st = getStage();
  if (!st) return null;

  const tv = teamVisual && teamVisual.id ? teamVisual : { id: 'custom', color, livery: { base: color, secondary: shade(color, 0.55), accent: inkOnHex(color) } };
  const wear = wearOf(tv);
  const look = dressOf(tv);
  const drvObj = driver && driver.id
    ? driver
    : { id: 'p_' + hashName(name), code: String(name || '').slice(0, 3).toUpperCase(), num: '', helmet: syntheticHelmetFor(name, color, driver && driver.helmet) };

  const key = `${role}|${name}|${color}|${tv.id}|${wear.body}|${wear.trim}|${wear.line}|${portraitMarkKey(tv, role, drvObj)}|${size}`;
  if (PORTRAIT_CACHE.has(key)) return PORTRAIT_CACHE.get(key);

  await Promise.all([
    preloadLiveryAssets().catch(() => null),
    preloadHelmetAssets().catch(() => null),
  ]);

  const dim = Math.max(64, Math.min(192, Math.round(size)));
  const cv = document.createElement('canvas');
  cv.width = cv.height = dim;
  const ctx = cv.getContext('2d');
  // Finish newly contracted artwork before using the shared stage or caching a still of a blank surface.
  const helmetObj = role === 'driver' ? createHelmet(drvObj, { detail: 'hero', quality: 'low', team: tv }) : null;
  const headsetBrand = role === 'driver' ? null : resolveSlots(tv).headset;
  if (helmetObj?.userData?.ready) await helmetObj.userData.ready;
  if (headsetBrand) {
    const missing = withMissing(() => drawBrandWithLook(ctx, tv, look, headsetBrand, 0, 0, 96, 60, { mark: true, surface: wear.body }));
    if (missing.size) await loadMissing(missing);
  }
  drawStudioBackdrop(ctx, dim, dim, wear.body);

  clearContent(st);
  const owned = [];
  const root = new THREE.Group();
  st.contentRoot.add(root);

  // Smooth sculpted athletic shoulders & racing suit collar bust (no sharp cone trapezoid!)
  const shGeo = new THREE.SphereGeometry(0.245, 32, 20);
  shGeo.scale(1.16, 0.72, 0.62);
  const shMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(wear.body),
    roughness: 0.86,
    metalness: 0.0,
    sheen: 0.30,
    sheenRoughness: 0.85,
  });
  const shoulders = new THREE.Mesh(shGeo, shMat);
  shoulders.position.set(0, -0.235, -0.005);
  root.add(shoulders);

  // Subtle sculpted trim shoulder piping / chest yoke band
  const yokeGeo = new THREE.TorusGeometry(0.115, 0.012, 12, 28);
  yokeGeo.scale(1.12, 0.68, 1.0);
  yokeGeo.rotateX(Math.PI * 0.48);
  const yokeMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(wear.trim), roughness: 0.65 });
  const yoke = new THREE.Mesh(yokeGeo, yokeMat);
  yoke.position.set(0, -0.095, 0.005);
  root.add(yoke);

  // Fireproof dark Nomex neck / high collar
  const colGeo = new THREE.CylinderGeometry(0.072, 0.088, 0.085, 24);
  const colMat = new THREE.MeshPhysicalMaterial({ color: 0x161920, roughness: 0.90, sheen: 0.25 });
  const collar = new THREE.Mesh(colGeo, colMat);
  collar.position.set(0, -0.048, -0.004);
  root.add(collar);
  owned.push(shGeo, shMat, yokeGeo, yokeMat, colGeo, colMat);

  let hsObj = null;
  if (role === 'driver') {
    helmetObj.position.set(0, 0.068, 0.01);
    helmetObj.rotation.set(0.04, 0.24, 0);
    helmetObj.scale.setScalar(0.96);
    root.add(helmetObj);
  } else {
    // Staff / Team Principal / Manager: sleek sculpted head silhouette + team pit-wall headset + team polo
    const headGeo = new THREE.SphereGeometry(0.102, 24, 18);
    headGeo.scale(0.88, 1.06, 0.96);
    const headMat = new THREE.MeshPhysicalMaterial({ color: 0x242a38, roughness: 0.55, metalness: 0.12, sheen: 0.2 });
    const head = new THREE.Mesh(headGeo, headMat);
    head.position.set(0, 0.072, 0);
    root.add(head);
    owned.push(headGeo, headMat);

    hsObj = createHeadsetObject(st, tv, wear, look, headsetBrand);
    hsObj.position.set(0, 0.088, 0.005);
    hsObj.rotation.set(0.04, 0.26, 0);
    hsObj.scale.setScalar(0.96);
    root.add(hsObj);
  }

  const cam = st.camera;
  cam.fov = 26;
  cam.position.set(0.02, 0.04, 1.08);
  cam.lookAt(0, -0.02, 0);
  renderSubView(st, ctx, 0, 0, dim, dim, 1, cam);

  clearContent(st);
  if (helmetObj && helmetObj.userData && helmetObj.userData.dispose) helmetObj.userData.dispose();
  if (hsObj && hsObj.userData && hsObj.userData.dispose) hsObj.userData.dispose();
  for (const o of owned) if (o && o.dispose) o.dispose();

  const url = cv.toDataURL('image/png');
  cachePut(PORTRAIT_CACHE, MAX_PORTRAITS, key, url);
  return url;
}

// ---------------------------------------------------------------------------
// 10. Full GPU Resource Cleanup (called on screen unmount / before race start)
// ---------------------------------------------------------------------------
export function disposeFigureStage() {
  RENDER_CACHE.clear();
  if (!_stage) return;
  const st = _stage;
  _stage = null;
  try {
    clearContent(st);
    if (st.driverRig) {
      const r = st.driverRig;
      if (r.frontTex) r.frontTex.dispose();
      if (r.backTex) r.backTex.dispose();
      if (r.suitMat) r.suitMat.dispose();
      if (r.skinned && r.skinned.geometry) r.skinned.geometry.dispose();
      for (const m of r.customGloveMats.values()) {
        if (m.userData && m.userData.gloveLogoTex) m.userData.gloveLogoTex.dispose();
        if (m.map) m.map.dispose();
        m.dispose();
      }
      r.customGloveMats.clear();
      if (r.neckGeo) r.neckGeo.dispose();
      if (r.neckMat) r.neckMat.dispose();
      if (r.shadowTex) r.shadowTex.dispose();
      if (r.shadowMat) r.shadowMat.dispose();
      if (r.shadowGeo) r.shadowGeo.dispose();
    }
    if (st.phoneDriverRig) {
      const r = st.phoneDriverRig;
      if (r.frontTex) r.frontTex.dispose();
      if (r.backTex) r.backTex.dispose();
      if (r.suitMat) r.suitMat.dispose();
      if (r.bodyGeo) r.bodyGeo.dispose();
      if (r.neckHans && r.neckHans.userData && r.neckHans.userData.dispose) r.neckHans.userData.dispose();
      if (r.shadowTex) r.shadowTex.dispose();
      if (r.shadowMat) r.shadowMat.dispose();
      if (r.shadowGeo) r.shadowGeo.dispose();
    }
    if (st.kitMats) st.kitMats.dispose();
    disposeStageGarageMaterials(st);
    for (const prims of st.kitProtos.values()) {
      for (const p of prims) if (p.geometry) p.geometry.dispose();
    }
    st.kitProtos.clear();
    for (const pack of st.sharedGeos.values()) {
      for (const g of Object.values(pack)) if (g && g.dispose) g.dispose();
    }
    st.sharedGeos.clear();
    if (st.pinDisposables) {
      for (const d of st.pinDisposables) if (d && d.dispose) d.dispose();
      st.pinDisposables.length = 0;
    }
    if (st.pinTex) {
      for (const t of st.pinTex) if (t && t.dispose) t.dispose();
    }
    if (st.pinnedSigs) st.pinnedSigs.clear();
    if (st.envRT) st.envRT.dispose();
    st.renderer.dispose();
  } catch (e) {
    console.warn('[figure-stage] dispose error:', e && e.message);
  }
}

export default {
  isWebGLStageAvailable,
  renderFigure3D,
  preloadFigureStage,
  renderPortraitDataUrl,
  disposeFigureStage,
};
