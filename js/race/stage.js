// Shared 3D circuit stage used by both Drive mode (js/drive/view.js) and Race watch mode (js/race/view.js).
//
// Owns WebGLRenderer, scene, camera, adaptive perf/tiers (js/drive/perf/**), circuit build + environment,
// procedural sky, post-processing, procedural road/props/nature, reflection probe, sun shadow,
// static-matrix freezing, and zero-allocation reflection/probe scene pruning.
import { retryImport } from '../retry-import.js';
import * as THREE from 'three';
import { buildTrack } from '../track.js';
import { createPostFX } from './postfx.js';
import { resolveQuality } from '../scenery/quality.js';
import { yieldPaint } from '../drive/perf/index.js';
import { POPIN_AUDIT_ON, attachPopinStage, setPopinPhase, resetPopinWarmup, setPopinMirrorPass } from '../drive/perf/popin-hook.js';

const safe = (fn, ...a) => { try { return fn && fn(...a); } catch (e) { console.warn('[stage]', e); return undefined; } };

export const L_WORLD = 0;
export const L_NEAR = 1;
// Keep the driver's eye point and lens. Lowering the gaze by two degrees
// fits the lower rotary switches without widening or distorting the road.
export const CK = { eye: [0, 0.74, 0.30], pitch: -0.037, fov: 74 };

export const FALLBACK_TIER = {
  low:  { pr: 1.25, lod0: 0, lod1: 0, far: 900, aa: false, mirror: 320 },
  med:  { pr: 1.5, lod0: 28, lod1: 380, far: 1500, aa: false, mirror: 512 },
  high: { pr: 2, lod0: 40, lod1: 540, far: 2200, aa: false, mirror: 768 },
};

const CLAMP_ROLES = new Set(['paint', 'paint_b', 'paint_accent', 'carbon', 'carbon_matte', 'carbon_misc', 'metal_dark']);

function shouldClampMat(m) {
  if (!m || (!m.isMeshStandardMaterial && !m.isMeshPhysicalMaterial)) return false;
  const role = m.userData && m.userData.role ? String(m.userData.role) : '';
  const name = String(m.name || '').toLowerCase();
  if (CLAMP_ROLES.has(role)) return true;
  return name.startsWith('look-paint') || name.startsWith('look-carbon') || name === 'paint' || name === 'paint_b' || name === 'carbon' || name === 'carbon_matte';
}

function patchDownClamp(mat, src, downClampUniform, downFloorUniform) {
  const prevOBC = src.onBeforeCompile;
  const prevKey = typeof src.customProgramCacheKey === 'function' ? src.customProgramCacheKey.bind(src) : null;
  mat.customProgramCacheKey = () => {
    const base = prevKey ? prevKey() : (src.name || 'car');
    return String(base).indexOf('|ck-down-clamp-v1') >= 0 ? base : base + '|ck-down-clamp-v1';
  };
  mat.onBeforeCompile = (shader, rend) => {
    if (prevOBC) prevOBC(shader, rend);
    shader.uniforms.uCockpitDownClamp = downClampUniform;
    shader.uniforms.uCockpitDownFloor = downFloorUniform;
    if (shader.vertexShader.indexOf('vDownClampN') === -1) {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vDownClampN;')
        .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nvDownClampN = normalize( objectNormal );');
    }
    if (shader.fragmentShader.indexOf('uCockpitDownClamp') === -1) {
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          '#include <common>\nuniform float uCockpitDownClamp;\nuniform float uCockpitDownFloor;\nvarying vec3 vDownClampN;'
        )
        .replace(
          '#include <lights_fragment_end>',
          `#include <lights_fragment_end>
if ( uCockpitDownClamp > 0.001 ) {
  float dcFace = gl_FrontFacing ? 1.0 : -1.0;
  float dcNy = normalize( vDownClampN ).y * dcFace;
  float dcDown = smoothstep( 0.08, -0.24, dcNy );
  float dcScale = mix( 1.0, uCockpitDownFloor, uCockpitDownClamp * dcDown );
  reflectedLight.indirectSpecular *= dcScale;
  #ifdef USE_CLEARCOAT
    clearcoatSpecularIndirect *= dcScale;
  #endif
}`
        );
    }
  };
  mat.userData = Object.assign({}, mat.userData, { _ckDownClampWrapped: true });
}

/**
 * Attaches the downward-normal specular clamp uniform to exterior car bodywork/halo materials.
 * - clone: true (drive mode): clones materials on the target root so probe envMap and clamp stay isolated.
 * - clone: false (watch mode): wraps shared team materials once at load time so focus cuts never compile shaders,
 *   and restores every patched material on dispose() so zero shader patches survive across sessions.
 */
export function wrapCockpitDownClamp(root, downClampUniform, downFloorUniform, opts = {}) {
  if (!root) return { dispose() {} };
  const clone = opts.clone !== false;
  const excludeRoot = opts.excludeRoot || null;
  const clonedMap = new Map();
  const clonedList = [];
  const patchedList = [];
  const isExcluded = (o) => {
    if (!excludeRoot) return false;
    for (let p = o; p; p = p.parent) if (p === excludeRoot) return true;
    return false;
  };
  const wrap = (src) => {
    if (!shouldClampMat(src)) return src;
    if (!clone) {
      if (src.userData && src.userData._ckDownClampWrapped) return src;
      const prevOBC = src.onBeforeCompile;
      const prevKey = src.customProgramCacheKey;
      const prevUserData = src.userData;
      patchDownClamp(src, src, downClampUniform, downFloorUniform);
      src.needsUpdate = true;
      patchedList.push({ mat: src, prevOBC, prevKey, prevUserData });
      return src;
    }
    let c = clonedMap.get(src);
    if (!c) {
      c = src.clone();
      patchDownClamp(c, src, downClampUniform, downFloorUniform);
      clonedMap.set(src, c);
      clonedList.push(c);
    }
    return c;
  };
  root.traverse((o) => {
    if (!o.isMesh || !o.material || isExcluded(o)) return;
    if (o.name === 'MirrorGlass_L' || o.name === 'MirrorGlass_R') return;
    if (Array.isArray(o.material)) {
      let changed = false;
      const next = o.material.map((m) => { const w = wrap(m); if (w !== m) changed = true; return w; });
      if (changed) o.material = next;
    } else {
      const w = wrap(o.material);
      if (w !== o.material) o.material = w;
    }
  });
  return {
    dispose() {
      for (const m of clonedList) m.dispose();
      clonedList.length = 0;
      for (const p of patchedList) {
        p.mat.onBeforeCompile = p.prevOBC;
        p.mat.customProgramCacheKey = p.prevKey;
        p.mat.userData = p.prevUserData;
        p.mat.needsUpdate = true;
      }
      patchedList.length = 0;
    },
  };
}

export async function createStage(container, opts = {}) {
  if (!container) throw new Error('createStage needs a container');
  const undo = [];
  let disposed = false;

  // All FALLBACK_TIER levels set aa:false (post-processing handles MSAA), so create the single WebGLRenderer
  // first and probe GPU quality through its own context — avoids leaking an extra WebGL2 probe context per session.
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
      alpha: false,
      stencil: false,
      preserveDrawingBuffer: !!opts.capture,
    });
  } catch (e) {
    throw new Error('WebGL is not available on this device');
  }
  let quality = resolveQuality(opts.quality, safe(() => renderer.getContext()));
  const canvas = renderer.domElement;
  Object.assign(canvas.style, { position: 'absolute', left: '0', top: '0', width: '100%', height: '100%', display: 'block', touchAction: 'none' });
  canvas.setAttribute('aria-label', opts.ariaLabel || 'Race view');
  if (getComputedStyle(container).position === 'static') container.style.position = 'relative';
  container.appendChild(canvas);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(opts.fov || 58, 1.6, 0.5, 9000);
  const size = { w: 0, h: 0, pr: 0 };

  const part = async (file, make) => {
    try {
      const m = await retryImport(file, import.meta.url);
      if (!disposed) return await make(m);
    } catch (e) {
      console.warn('[stage] ' + file, e);
    }
    return null;
  };

  // ---------------------------------------------------------------- performance & tiers
  let dynScale = 1, perfLive = false, mirrorBudget = 0;
  const lockedScale = opts.renderScale && opts.renderScale !== 1 ? opts.renderScale : null;

  let road = null, props = null, nature = null, carProbe = null, sunShadow = null;
  let actors = {
    cars: [],
    weather: null,
    cockpit: null,
    fx: null,
    sparks: null,
    contact: null,
    crew: null,
    watchFx: null,
    safetyCar: null,
    getFocusCar: null,
    isCockpitView: null,
    getCamName: null,
    onTierChange: null,
    onResize: null,
  };

  const cfg = () => perf ? perf.settings : null;

  const syncAdaptiveMsaa = (sc) => {
    if (!post || typeof post.setMsaa !== 'function' || opts.samples != null) return;
    const tierCfg = cfg();
    const baseMsaa = tierCfg ? (tierCfg.msaa | 0) : 0;
    if (baseMsaa <= 0) { post.setMsaa(false); return; }
    const defScale = tierCfg && tierCfg.renderScale ? (tierCfg.renderScale.default || 1) : 1;
    post.setMsaa(!(perf && perf.tier === 'med' && sc < defScale - 0.005));
  };

  const tierToLegacy = t => (t === 'ultra' ? 'high' : t === 'phone' ? 'low' : t);

  const perfHooks = {
    setRenderScale(sc) { if (!perfLive) return; dynScale = sc; syncAdaptiveMsaa(sc); size.w = 0; resize(); },
    setViewportScale(sc) { if (!perfLive || !post || typeof post.setViewportScale !== 'function') return false; post.setViewportScale(sc); dynScale = sc; syncAdaptiveMsaa(sc); return true; },
    setAO(on) { if (perfLive && post && post.setAO) post.setAO(on); },
    setPostFx(on) {
      if (!perfLive || !post) return;
      const tierCfg = cfg();
      if (post.setBloom) post.setBloom(!!(on && (!tierCfg || !tierCfg.bloom || tierCfg.bloom.enabled)));
      if (post.setSpeedBlur) post.setSpeedBlur(!!(on && (!tierCfg || !tierCfg.speedBlur || tierCfg.speedBlur.enabled)));
    },
    setMirrorBudget(level) {
      mirrorBudget = Math.max(0, Math.min(2, level | 0));
      if (!perfLive) return;
      if (road && typeof road.setMirrorBudget === 'function') safe(() => road.setMirrorBudget(mirrorBudget));
      if (actors.cockpit && typeof actors.cockpit.setMirrorBudget === 'function') safe(() => actors.cockpit.setMirrorBudget(mirrorBudget));
    },
    setShadowScale(scale, skip) { if (perfLive && sunShadow && sunShadow.setScale) sunShadow.setScale(scale, skip); },
    setCrowdDensity(d) {
      if (!perfLive) return;
      if (props && typeof props.setCrowdDensity === 'function') safe(() => props.setCrowdDensity(d));
    },
    setGrassDensity() {
      // Governor must never call props.setQuality or change flora/LOD distances mid-session.
    },
    setRainScale(sc) { if (perfLive && actors.weather && actors.weather.setQuality) actors.weather.setQuality(sc < 0.7 ? 'med' : buildQuality); },
    setTier() {
      // Governor must never switch the quality tier mid-session (prevents shader relinks and LOD cascades).
    },
  };

  const perf = opts.perf === false ? null : await part('../drive/perf/index.js', m => m.initDrivePerf(renderer, {
    container,
    requested: opts.quality || 'auto',
    overlay: !!opts.perfOverlay,
    governorEnabled: opts.governor !== false,
    lockedScale,
    hooks: perfHooks,
  }));
  let warmupRunning = false;
  if (perf) {
    quality = perf.legacyQuality;
    dynScale = lockedScale ?? perf.governor.renderScale ?? 1;
    if (typeof perf.warmup === 'function') {
      const origWarmup = perf.warmup.bind(perf);
      perf.warmup = async (...wArgs) => {
        warmupRunning = true;
        perfLive = false;
        if (POPIN_AUDIT_ON) resetPopinWarmup();
        try {
          return await origWarmup(...wArgs);
        } finally {
          warmupRunning = false;
        }
      };
    }
  }
  const buildQuality = quality;
  const pixelRatio = () => perf
    ? Math.min(window.devicePixelRatio || 1, perf.settings.maxPixelRatio || 1) * dynScale
    : Math.min(window.devicePixelRatio || 1, FALLBACK_TIER[quality].pr) * (opts.renderScale || 1);

  const lookOff = new Set(opts.look === 'old' ? ['sky', 'road', 'props', 'nature', 'post', 'probe', 'shadow'] : String(opts.nolook || '').split(',').filter(Boolean));
  const lookOn = k => !lookOff.has(k);

  const reportProgress = (pct, label) => {
    if (typeof opts.onProgress === 'function') safe(opts.onProgress, pct, label);
  };

  // ---------------------------------------------------------------- track, environment, sky, post
  reportProgress(36, 'Building circuit');
  await yieldPaint();
  if (disposed) { renderer.dispose(); throw new Error('cancelled'); }
  const track = await buildTrack(opts.circuit, { quality: buildQuality, renderer, teams: opts.teams || null });
  if (disposed) { track.dispose(); renderer.dispose(); throw new Error('cancelled'); }
  const path = track.path;
  scene.add(track.group);
  const env = track.applyEnvironment(scene, renderer) || {};
  const sun = env.sun || null;
  if (sun) sun.userData.manualTarget = true;
  const scn = track.scenery || {};

  if (opts.shadows === false) { renderer.shadowMap.enabled = false; if (sun) sun.castShadow = false; }
  if (opts.shadowType) {
    renderer.shadowMap.type = ({ basic: THREE.BasicShadowMap, pcf: THREE.PCFShadowMap, soft: THREE.PCFSoftShadowMap, vsm: THREE.VSMShadowMap })[opts.shadowType] || renderer.shadowMap.type;
  }
  if (opts.casters === 'cars' || opts.casters === 'none') track.group.traverse(o => { o.castShadow = false; });

  reportProgress(47, 'Generating sky');
  await yieldPaint();
  if (disposed) { track.dispose(); renderer.dispose(); throw new Error('cancelled'); }
  const rain0 = opts.rain0 || 0;
  const skyPreset = opts.sky || (opts.night ? 'night' : env.isNight ? 'night' : env.time === 'dusk' ? 'dusk' : rain0 > 0.7 ? 'rain_storm' : rain0 > 0.2 ? 'overcast' : 'partly_cloudy');
  const sky = lookOn('sky') ? await part('../drive/look/sky.js', m => m.createSky({ renderer, scene, quality: buildQuality, preset: skyPreset })) : null;
  reportProgress(54, 'Loading car models');
  await yieldPaint();
  if (disposed) { safe(() => sky && sky.dispose && sky.dispose()); track.dispose(); renderer.dispose(); throw new Error('cancelled'); }
  function adoptSky() {
    if (!sky) return;
    const dome = scene.getObjectByName('sky'); if (dome && sky.background !== dome) dome.visible = false;
    if (sun && sky.sun) {
      const d = sun.position.clone().sub(sun.target.position).length() || 300;
      sun.position.copy(sun.target.position).addScaledVector(sky.sun.direction, d);
      if (sky.sun.color) sun.color.copy(sky.sun.color);
      if (sky.sun.intensity != null) sun.intensity = sky.sun.intensity;
    }
    const hemi = scene.getObjectByName('trackHemi'), fill = scene.getObjectByName('trackFill');
    if (hemi) hemi.intensity *= sky.ambient != null ? sky.ambient : 0.25;
    if (fill) fill.intensity = 0;
    if (sky.fog && scene.fog) {
      if (sky.fog.color) scene.fog.color.copy(sky.fog.color);
      if ('near' in scene.fog && sky.fog.near != null) scene.fog.near = sky.fog.near;
      if ('far' in scene.fog && sky.fog.far != null) scene.fog.far = sky.fog.far;
    }
    if (sky.exposure != null) renderer.toneMappingExposure = sky.exposure;
  }
  safe(adoptSky);

  const initNight = !!(env.isNight || opts.night || (sky && ((typeof sky.nightFactor === 'number' && sky.nightFactor > 0.5) || sky.preset === 'night')));
  const postOpts = {
    quality: opts.post || (perf ? perf.settings.postQuality || quality : quality),
    night: initNight,
    samples: opts.samples != null ? opts.samples : (perf ? perf.settings.msaa : 4),
    tier: perf ? perf.tier : quality,
    settings: cfg(),
  };
  const post = (lookOn('post') ? await part('../drive/look/post.js', m => (m.createPostFX || m.createPost)(renderer, postOpts)) : null) || createPostFX(renderer, postOpts);
  if (POPIN_AUDIT_ON) {
    attachPopinStage({
      renderer,
      canvas,
      scene,
      camera,
      track,
      post,
      perf,
      get quality() { return quality; },
      getCamMode: () => (actors.getCamName ? actors.getCamName() : 'unknown'),
      getPropsGroup: () => (props ? props.group : null),
      getNatureGroup: () => (nature ? nature.group : null),
    });
  }
  const sunOff = sun ? sun.position.clone().sub(sun.target.position) : null;
  const tunnelAt = sun && sun.castShadow && !initNight && scn.tunnels && scn.tunnels.length ? scn.inTunnel : null;

  // ---------------------------------------------------------------- size
  function resize() {
    const w = Math.max(2, container.clientWidth || 2), h = Math.max(2, container.clientHeight || 2), pr = pixelRatio();
    if (w === size.w && h === size.h && pr === size.pr) return;
    size.w = w; size.h = h; size.pr = pr;
    renderer.setPixelRatio(pr); renderer.setSize(w, h, false);
    post.setSize(w, h, pr);
    camera.aspect = w / h; camera.updateProjectionMatrix();
    if (actors.onResize) safe(actors.onResize);
  }
  resize();
  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver(() => resize());
    ro.observe(container);
    undo.push(() => ro.disconnect());
  }
  const onWin = () => resize();
  window.addEventListener('resize', onWin);
  undo.push(() => window.removeEventListener('resize', onWin));

  // ---------------------------------------------------------------- static matrices & zero-alloc mirror pruning
  const mirrorHiddenNodes = [];
  const mirrorProxyCars = [];
  const mirrorSwappedCars = [];
  const mirrorSwappedLods = [];
  const mirrorCamFwd = new THREE.Vector3();
  let natureMirrorSkip = null, natureWoodSkip = null, natureFwdOnlySkip = null, natureL2FolSkip = null, natureChildCount = -1;
  let propsMirrorSkip = null, propsRearSkip = null, propsProbeSkip = null, propsBarriersRoot = null, propsChildCount = -1;
  let trackRoadSkip = null, trackCockpitSkip = null, trackProbeSkip = null, trackProbeSkySkip = null, trackProbeNonGround = null, trackSpatial = null, trackChildCount = -1;
  let crewSkipMirror = null, crewSkipProbe = null, crewSkipMirrorLow = null, crewChildCount = -1;
  let staticTrackCount = -1, staticPropsCount = -1, staticNatureCount = -1;
  const _bsCenter = new THREE.Vector3();

  function syncStaticMatrices() {
    if (track && track.group) {
      const ch = track.group.children;
      if (ch.length !== staticTrackCount) {
        staticTrackCount = ch.length;
        track.group.updateMatrixWorld(true);
        for (let i = 0; i < ch.length; i++) {
          const o = ch[i];
          if (o && o.isMesh && o.children.length === 0) {
            o.matrixAutoUpdate = false;
            o.matrixWorldAutoUpdate = false;
          }
        }
      }
    }
    if (props && props.group) {
      let total = 0;
      const pc = props.group.children;
      for (let i = 0; i < pc.length; i++) total += 1 + pc[i].children.length;
      if (total !== staticPropsCount) {
        staticPropsCount = total;
        props.group.matrixWorldAutoUpdate = true;
        props.group.updateMatrixWorld(true);
        props.group.matrixWorldAutoUpdate = false;
      }
    }
    if (nature && nature.group) {
      const nc = nature.group.children.length;
      if (nc !== staticNatureCount) {
        staticNatureCount = nc;
        nature.group.matrixWorldAutoUpdate = true;
        nature.group.updateMatrixWorld(true);
        nature.group.matrixWorldAutoUpdate = false;
      }
    }
  }

  function refreshMirrorSkipLists() {
    if (nature && nature.group && nature.group.children.length !== natureChildCount) {
      const ch = nature.group.children;
      natureChildCount = ch.length;
      const woodSpecies = new Set();
      for (let i = 0; i < ch.length; i++) {
        const n = ch[i].name || '';
        const idx = n.indexOf('_L');
        if (idx > 0 && n.endsWith('_wood')) woodSpecies.add(n.slice(0, idx));
      }
      natureMirrorSkip = [];
      natureWoodSkip = [];
      natureFwdOnlySkip = [];
      natureL2FolSkip = [];
      for (let i = 0; i < ch.length; i++) {
        const o = ch[i];
        const n = o.name || '';
        const idx = n.indexOf('_L');
        const isTree = idx > 0 && woodSpecies.has(n.slice(0, idx));
        if (!isTree) natureMirrorSkip.push(o);
        else if (n.endsWith('_wood')) natureWoodSkip.push(o);
        else if (n.endsWith('_L1_fol')) natureFwdOnlySkip.push(o);
        else if (n.endsWith('_L2_fol')) {
          natureFwdOnlySkip.push(o);
          natureL2FolSkip.push(o);
        }
      }
    }
    if (props && props.group) {
      let total = 0;
      for (let i = 0; i < props.group.children.length; i++) total += 1 + props.group.children[i].children.length;
      if (total !== propsChildCount) {
        propsChildCount = total;
        propsMirrorSkip = [];
        propsRearSkip = [];
        propsProbeSkip = [];
        propsBarriersRoot = null;
        for (let i = 0; i < props.group.children.length; i++) {
          const g = props.group.children[i];
          if (g && g.name === 'procedural-barriers') propsBarriersRoot = g;
        }
        props.group.traverse((o) => {
          if (!o.isMesh) return;
          const n = o.name || '';
          const u = o.userData;
          if ((u && u.kitCrowd) || n.includes('crowd') || n.includes('_min') || n.includes('_glass') || n.includes('fence')) {
            propsMirrorSkip.push(o);
            return;
          }
          if (n.endsWith('_LOD1') || n.endsWith('_LOD1_shd') || n.endsWith('_LOD2') || (n.startsWith('kit_bar_') && n.endsWith('_L2'))) {
            propsRearSkip.push(o);
          }
          if ((n.startsWith('kit_bar_') && (n.endsWith('_L1') || n.endsWith('_L2') || n.includes('_L2_solid'))) || n.endsWith('_LOD2')) {
            propsProbeSkip.push(o);
          }
        });
      }
    }
    if (actors.crew && actors.crew.group) {
      const cg = actors.crew.group;
      const count = cg.children.length;
      if (count !== crewChildCount) {
        crewChildCount = count;
        crewSkipMirror = [];
        crewSkipProbe = [];
        crewSkipMirrorLow = [];
        cg.traverse((o) => {
          const u = o.userData;
          if (!u) return;
          if (u.skipMirror) crewSkipMirror.push(o);
          if (u.skipProbe) crewSkipProbe.push(o);
          if (u.skipMirrorLow) crewSkipMirrorLow.push(o);
        });
      }
    }
    if (track && track.group && track.group.children.length !== trackChildCount) {
      const ch = track.group.children;
      trackChildCount = ch.length;
      trackRoadSkip = [];
      trackCockpitSkip = [];
      trackProbeSkip = [];
      trackProbeSkySkip = [];
      trackProbeNonGround = [];
      trackSpatial = [];
      track.group.updateMatrixWorld(true);
      for (let i = 0; i < ch.length; i++) {
        const o = ch[i];
        const n = o.name || '';
        if (n === 'paint' || n === 'kerb' || n === 'concrete' || n === 'prop' || n === 'fence' || n === 'crowd' || n === 'pk_glass' || n === 'pk_label' || n === 'pk_labelglow' || n === 'bldtop' || n === 'bld-arch-detail' || n === 'deck' || n === 'sign' || n === 'rail' || n === 'tyre' || n === 'trees' || (!n && o.isGroup)) {
          trackRoadSkip.push(o);
        }
        if (n === 'paint' || n === 'concrete' || n === 'prop' || n === 'fence' || n === 'crowd' || n === 'pk_glass' || n === 'pk_label' || n === 'pk_labelglow' || n === 'bldtop' || n === 'bld-arch-detail' || n === 'deck' || n === 'sign' || n === 'rail' || n === 'trees') {
          trackCockpitSkip.push(o);
        }
        if (n === 'paint' || n === 'kerb' || n === 'prop' || n === 'fence' || n === 'crowd' || n === 'pk_glass' || n === 'pk_label' || n === 'pk_labelglow' || n === 'bldtop' || n === 'bld-arch-detail' || n === 'deck' || n === 'sign' || n === 'rail' || n === 'tyre' || n === 'trees') {
          trackProbeSkip.push(o);
        }
        if (n === 'ground' || n === 'hills' || n === 'concrete' || n === 'armco' || n === 'tecpro' || n === 'tyre') {
          trackProbeSkySkip.push(o);
        }
        if (n !== 'ground' && n !== 'hills') {
          trackProbeNonGround.push(o);
        }
        if (n.startsWith('place:') && o.children) {
          for (let j = 0; j < o.children.length; j++) {
            const sub = o.children[j];
            if (sub && sub.name === 'place-far') {
              // Rain needs both sides of the distance handover. Hiding the
              // far proxy removes whole buildings from the road until LOD0.
              trackCockpitSkip.push(sub);
              trackProbeSkip.push(sub);
            }
          }
        }
        if (o.isMesh && !o.isInstancedMesh && o.geometry && n && n !== 'sky' && n !== 'hills' && n !== 'water') {
          if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
          const bs = o.geometry.boundingSphere;
          if (bs && bs.radius > 0 && bs.radius < 550) {
            _bsCenter.copy(bs.center).applyMatrix4(o.matrixWorld);
            const sx = o.scale ? Math.max(Math.abs(o.scale.x), Math.abs(o.scale.y), Math.abs(o.scale.z)) : 1;
            const r = bs.radius * sx;
            if (r > 0 && r < 550) {
              trackSpatial.push({ obj: o, cx: _bsCenter.x, cz: _bsCenter.z, r });
            }
          }
        }
      }
    }
  }

  function hideForMirror(obj) {
    if (obj && obj.visible) {
      obj.visible = false;
      mirrorHiddenNodes.push(obj);
    }
  }

  function useCarMirrorProxy(c, fallbackLod) {
    if (typeof c.car.setMirrorProxy === 'function') {
      c.car.setMirrorProxy(true);
      mirrorProxyCars.push(c);
    } else if (!c.isPlayer && typeof c.car.setLOD === 'function') {
      const curLod = c.car.lod != null ? c.car.lod : c.lod;
      const wantLod = Math.max(curLod, fallbackLod);
      if (wantLod !== curLod) {
        c.car.setLOD(wantLod);
        mirrorSwappedCars.push(c);
        mirrorSwappedLods.push(curLod);
      }
    }
  }

  function prepareMirrorPass(kind, faceIndex = -1) {
    if (POPIN_AUDIT_ON) setPopinMirrorPass(true);
    mirrorHiddenNodes.length = 0;
    mirrorProxyCars.length = 0;
    mirrorSwappedCars.length = 0;
    mirrorSwappedLods.length = 0;
    refreshMirrorSkipLists();

    const list = actors.cars || [];
    const focus = (actors.getFocusCar && actors.getFocusCar()) || list[0] || null;
    const inCockpit = !!(actors.isCockpitView && actors.isCockpitView());

    // 1. Interior cockpit, sparks, contact shadows, drive/watch FX, spray plumes, rain streaks & splashes
    if (actors.cockpit && actors.cockpit.group) hideForMirror(actors.cockpit.group);
    if (actors.sparks && actors.sparks.group) hideForMirror(actors.sparks.group);
    if (actors.contact && actors.contact.group) hideForMirror(actors.contact.group);
    if (actors.fx && actors.fx.group) hideForMirror(actors.fx.group);
    if (actors.watchFx && actors.watchFx.group) hideForMirror(actors.watchFx.group);
    const isLow = quality === 'low' || (kind !== 'road' && mirrorBudget >= 2);
    const isMed = !isLow && (quality === 'med' || mirrorBudget === 1);

    for (let i = 0; i < scene.children.length; i++) {
      const ch = scene.children[i];
      if (!ch || !ch.visible) continue;
      const n = ch.name || '';
      const u = ch.userData;
      if (
        (u && u.skipMirror)
        || (kind === 'probe' && u && u.skipProbe)
        || (kind !== 'probe' && isLow && u && u.skipMirrorLow)
        || n === 'spray-plumes' || n === 'sparks' || n === 'contact-shadows'
        || n === 'drive-fx' || n === 'watch-fx'
        || n === 'weather-precipitation' || n === 'weather-lightning-bolt'
      ) {
        hideForMirror(ch);
      }
    }
    if (crewSkipMirror) {
      for (let i = 0; i < crewSkipMirror.length; i++) hideForMirror(crewSkipMirror[i]);
    }
    if (kind === 'probe' && crewSkipProbe) {
      for (let i = 0; i < crewSkipProbe.length; i++) hideForMirror(crewSkipProbe[i]);
    }
    if (kind !== 'probe' && isLow && crewSkipMirrorLow) {
      for (let i = 0; i < crewSkipMirrorLow.length; i++) hideForMirror(crewSkipMirrorLow[i]);
    }

    // 2. Grass, bushes, 3D crowds, minor trackside props, thin wire catch fences, flat road decals
    if (natureMirrorSkip) {
      for (let i = 0; i < natureMirrorSkip.length; i++) hideForMirror(natureMirrorSkip[i]);
    }
    if (propsMirrorSkip) {
      for (let i = 0; i < propsMirrorSkip.length; i++) hideForMirror(propsMirrorSkip[i]);
    }

    // 3. Car culling + <=4-draw mirrorProxy swap
    if (kind === 'cockpit' && isLow && nature && nature.group) {
      hideForMirror(nature.group);
    }
    if (kind === 'road') {
      if (trackRoadSkip) {
        for (let i = 0; i < trackRoadSkip.length; i++) hideForMirror(trackRoadSkip[i]);
      }
      if (natureWoodSkip) {
        for (let i = 0; i < natureWoodSkip.length; i++) hideForMirror(natureWoodSkip[i]);
      }
      // Probe exclusions used to drop both L1 and L2 barriers in the wet
      // pass. Preserve the main pass's existing dithered silhouette instead.
      if (focus && focus.car && focus.car.group) {
        if (inCockpit) hideForMirror(focus.car.group);
        else if (focus.car.group.visible) useCarMirrorProxy(focus, 3);
      }
      const camX = camera.position.x, camZ = camera.position.z;
      camera.getWorldDirection(mirrorCamFwd);
      const cfx = mirrorCamFwd.x, cfz = mirrorCamFwd.z;
      // Scale culling radius only on narrow telephoto broadcast lenses (fov < 35 deg; drive mode stays 1.0)
      const lens = Math.tan(camera.fov * Math.PI / 360) / 0.4;
      const teleMul = lens < 0.7 ? Math.min(isLow ? 1.5 : 2.6, 0.7 / Math.max(0.22, lens)) : 1;
      if (trackSpatial) {
        const roadFar = (quality==='low' ? 200 : quality==='med' ? 265 : 340) * teleMul;
        for (let i = 0; i < trackSpatial.length; i++) {
          const ts = trackSpatial[i];
          if (!ts.obj.visible) continue;
          const dx = ts.cx - camX, dz = ts.cz - camZ;
          const lim = roadFar + ts.r;
          if (dx * dx + dz * dz > lim * lim || (dx * cfx + dz * cfz + ts.r) < -15) {
            hideForMirror(ts.obj);
          }
        }
      }
      // A car can project halfway back toward a low camera. Do not cull
      // it while a clearly visible section of wet track still reflects it.
      const baseRange = (quality==='low'?166:quality==='med'?215:290) * teleMul;
      const maxSq = baseRange * baseRange;
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        if (c === focus || !c.car.group.visible) continue;
        const dx = c.x - camX, dz = c.z - camZ;
        const dSq = dx * dx + dz * dz;
        const fwdDot = dx * cfx + dz * cfz;
        if (dSq > maxSq || fwdDot < -8) {
          hideForMirror(c.car.group);
          continue;
        }
        useCarMirrorProxy(c, 3);
      }
    } else if (kind === 'cockpit') {
      if (trackCockpitSkip) {
        for (let i = 0; i < trackCockpitSkip.length; i++) hideForMirror(trackCockpitSkip[i]);
      }
      if (natureWoodSkip) {
        for (let i = 0; i < natureWoodSkip.length; i++) hideForMirror(natureWoodSkip[i]);
      }
      if (natureFwdOnlySkip) {
        for (let i = 0; i < natureFwdOnlySkip.length; i++) hideForMirror(natureFwdOnlySkip[i]);
      }
      if (propsRearSkip) {
        for (let i = 0; i < propsRearSkip.length; i++) hideForMirror(propsRearSkip[i]);
      }
      const px = focus ? focus.x : camera.position.x;
      const pz = focus ? focus.z : camera.position.z;
      const ph = focus ? focus.h : 0;
      const pfx = Math.sin(ph), pfz = Math.cos(ph);
      if (trackSpatial) {
        const ckptFar = isLow ? 100 : isMed ? 130 : 150;
        for (let i = 0; i < trackSpatial.length; i++) {
          const ts = trackSpatial[i];
          if (!ts.obj.visible) continue;
          const dx = ts.cx - px, dz = ts.cz - pz;
          const lim = ckptFar + ts.r;
          if (dx * dx + dz * dz > lim * lim || (dx * pfx + dz * pfz - ts.r) > 6) {
            hideForMirror(ts.obj);
          }
        }
      }
      const maxSq = isLow ? (65 * 65) : isMed ? (80 * 80) : (95 * 95);
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        if (c === focus || !c.car.group.visible) continue;
        const dx = c.x - px, dz = c.z - pz;
        const dSq = dx * dx + dz * dz;
        const fwdDot = dx * pfx + dz * pfz;
        if (fwdDot > 5 || dSq > maxSq) {
          hideForMirror(c.car.group);
          continue;
        }
        useCarMirrorProxy(c, 3);
      }
    } else if (kind === 'probe') {
      if (faceIndex === 3) {
        if (props && props.group) hideForMirror(props.group);
        if (nature && nature.group) hideForMirror(nature.group);
        if (trackProbeNonGround) {
          for (let i = 0; i < trackProbeNonGround.length; i++) hideForMirror(trackProbeNonGround[i]);
        }
      } else {
        if (trackProbeSkip) {
          for (let i = 0; i < trackProbeSkip.length; i++) hideForMirror(trackProbeSkip[i]);
        }
        if (natureWoodSkip) {
          for (let i = 0; i < natureWoodSkip.length; i++) hideForMirror(natureWoodSkip[i]);
        }
        if (natureL2FolSkip) {
          for (let i = 0; i < natureL2FolSkip.length; i++) hideForMirror(natureL2FolSkip[i]);
        }
        if (propsProbeSkip) {
          for (let i = 0; i < propsProbeSkip.length; i++) hideForMirror(propsProbeSkip[i]);
        }
        if (trackSpatial && focus) {
          const px = focus.x, pz = focus.z;
          const probeFar = 190;
          for (let i = 0; i < trackSpatial.length; i++) {
            const ts = trackSpatial[i];
            if (!ts.obj.visible) continue;
            const dx = ts.cx - px, dz = ts.cz - pz;
            const lim = probeFar + ts.r;
            if (dx * dx + dz * dz > lim * lim) hideForMirror(ts.obj);
          }
        }
        if (faceIndex === 2) {
          if (propsBarriersRoot) hideForMirror(propsBarriersRoot);
          if (trackProbeSkySkip) {
            for (let i = 0; i < trackProbeSkySkip.length; i++) hideForMirror(trackProbeSkySkip[i]);
          }
        } else if (faceIndex === 0 || faceIndex === 1 || faceIndex === 4 || faceIndex === 5) {
          camera.getWorldDirection(mirrorCamFwd);
          const fDot = faceIndex === 0 ? mirrorCamFwd.x
            : faceIndex === 1 ? -mirrorCamFwd.x
            : faceIndex === 4 ? mirrorCamFwd.z
            : -mirrorCamFwd.z;
          if (fDot < -0.5) {
            if (natureFwdOnlySkip) {
              for (let i = 0; i < natureFwdOnlySkip.length; i++) hideForMirror(natureFwdOnlySkip[i]);
            }
            if (propsRearSkip) {
              for (let i = 0; i < propsRearSkip.length; i++) hideForMirror(propsRearSkip[i]);
            }
          }
        }
      }
      for (let i = 0; i < list.length; i++) {
        hideForMirror(list[i].car.group);
      }
      for (let i = 0; i < scene.children.length; i++) {
        const ch = scene.children[i];
        if (!ch || !ch.visible) continue;
        if (ch.name === 'safety-car' || (ch.userData && (ch.userData.skipMirror || ch.userData.skipProbe))) hideForMirror(ch);
      }
    }
  }

  function restoreMirrorPass() {
    for (let i = mirrorProxyCars.length - 1; i >= 0; i--) {
      mirrorProxyCars[i].car.setMirrorProxy(false);
    }
    mirrorProxyCars.length = 0;
    for (let i = mirrorSwappedCars.length - 1; i >= 0; i--) {
      mirrorSwappedCars[i].car.setLOD(mirrorSwappedLods[i]);
    }
    mirrorSwappedCars.length = 0;
    mirrorSwappedLods.length = 0;
    for (let i = mirrorHiddenNodes.length - 1; i >= 0; i--) {
      mirrorHiddenNodes[i].visible = true;
    }
    mirrorHiddenNodes.length = 0;
    if (POPIN_AUDIT_ON) setPopinMirrorPass(false);
  }

  const mirrorPassOptsRoad = {
    beforeRender: () => prepareMirrorPass('road'),
    afterRender: restoreMirrorPass,
    frameIndex: 0,
  };
  const mirrorPassOptsCockpit = {
    beforeRender: () => prepareMirrorPass('cockpit'),
    afterRender: restoreMirrorPass,
    frameIndex: 0,
  };

  function lightLayers() {
    scene.traverse(o => { if (o.isLight) o.layers.enable(L_NEAR); });
  }

  const lastShadowDir = new THREE.Vector3();
  let shadowDirSynced = false;

  async function buildLook({ world } = {}) {
    const lctx = { renderer, scene, track, quality: buildQuality, sky, camera, world };
    const wantProbe = lookOn('probe') && (perf ? perf.settings.probe && perf.settings.probe.enabled : buildQuality !== 'low');
    // Fetch look modules in parallel, then execute each CPU-heavy builder with paint yields between them
    // so the loading bar keeps animating instead of stalling one multi-second microtask turn.
    const loadMod = (spec) => retryImport(spec, import.meta.url).catch(e => { console.warn('[stage] ' + spec, e); return null; });
    const [mRoad, mProps, mNature, mProbe, mShadow] = await Promise.all([
      lookOn('road') ? loadMod('../drive/look/road.js') : null,
      lookOn('props') ? loadMod('../drive/world/props.js') : null,
      lookOn('nature') ? loadMod('../drive/world/nature.js') : null,
      wantProbe ? loadMod('../drive/look/probe.js') : null,
      lookOn('shadow') && sun ? loadMod('../drive/look/shadows.js') : null,
    ]);
    if (disposed) return { road: null, props: null, nature: null, carProbe: null, sunShadow: null };

    reportProgress(74, 'Building road surface');
    await yieldPaint();
    const rRoad = mRoad && !disposed ? await safe(() => mRoad.createRoadLook(lctx)) : null;

    reportProgress(76, 'Building trackside props');
    await yieldPaint();
    const rProps = mProps && !disposed ? await safe(() => mProps.createProps(lctx)) : null;

    reportProgress(78, 'Building trees and grass');
    await yieldPaint();
    const rNature = mNature && !disposed ? await safe(() => mNature.createNature(lctx)) : null;

    reportProgress(81, 'Preparing reflections and shadows');
    await yieldPaint();
    const rProbe = mProbe && !disposed ? await safe(() => mProbe.createCarProbe({
      ...lctx,
      beforeCapture: (faceIndex) => prepareMirrorPass('probe', faceIndex),
      afterCapture: restoreMirrorPass,
    })) : null;
    // Always create sunShadow when a sun exists so shared anatomical contact AO grounds every car on ALL tiers
    // (including low/phone and night), while directional sun shadow maps stay gated by GPU tier & night.
    const rShadow = mShadow && !disposed ? await safe(() => mShadow.createSunShadow({ renderer, scene, camera, sun, quality: buildQuality })) : null;
    road = rRoad;
    props = rProps;
    nature = rNature;
    carProbe = rProbe;
    sunShadow = rShadow;
    if (sunShadow) {
      const wantSunCast = !initNight && buildQuality !== 'low' && opts.shadows !== false;
      safe(() => sunShadow.setEnabled(wantSunCast));
      if (sky && sky.sun && sky.sun.direction) {
        lastShadowDir.copy(sky.sun.direction).normalize();
        shadowDirSynced = true;
        safe(() => sunShadow.setSunDirection(lastShadowDir));
      }
    }
    lightLayers();
    return { road, props, nature, carProbe, sunShadow };
  }

  function bindActors(next = {}) {
    Object.assign(actors, next);
    crewChildCount = -1;
    lightLayers();
  }

  function updateSunTarget(pos) {
    if (sunShadow) {
      if (sky && sky.sun && sky.sun.direction) {
        const sd = sky.sun.direction;
        if (!shadowDirSynced || Math.abs(sd.x - lastShadowDir.x) + Math.abs(sd.y - lastShadowDir.y) + Math.abs(sd.z - lastShadowDir.z) > 1e-4) {
          lastShadowDir.copy(sd);
          if (lastShadowDir.lengthSq() > 1e-6) lastShadowDir.normalize();
          shadowDirSynced = true;
          safe(() => sunShadow.setSunDirection(lastShadowDir));
        }
      }
      safe(() => sunShadow.update(pos));
    } else if (sun && sunOff && pos) {
      const r = sun.shadow && sun.shadow.camera ? sun.shadow.camera.right : 75;
      const texel = (2 * r) / (sun.shadow && sun.shadow.mapSize ? sun.shadow.mapSize.x : 1024);
      const tx = Math.round(pos.x / texel) * texel, tz = Math.round(pos.z / texel) * texel;
      sun.target.position.set(tx, pos.y, tz);
      sun.position.set(tx + sunOff.x, pos.y + sunOff.y, tz + sunOff.z);
      sun.target.updateMatrixWorld();
    }
  }

  function nightFactor() {
    const skyNight = sky && typeof sky.nightFactor === 'number' ? sky.nightFactor : (sky && sky.preset === 'night' ? 1 : 0);
    return Math.max(initNight ? 1 : 0, skyNight);
  }

  function applyTier(next, tierName) {
    if (perf) {
      const t = tierName || next;
      if (t !== perf.tier) perf.setTier(t);
      dynScale = lockedScale ?? perf.governor.renderScale ?? dynScale;
      mirrorBudget = perf.governor.effective ? (perf.governor.effective.mirrorBudget | 0) : 0;
      size.w = 0;
    }
    if (actors.onTierChange) safe(() => actors.onTierChange(next, tierName));
    // Wing mirrors have distinct High/Ultra and Phone/Low settings even
    // when the rest of the scene uses the same legacy material tier.
    if (actors.cockpit?.setQuality) safe(() => actors.cockpit.setQuality(tierName || next));
    if (actors.cockpit?.setMirrorBudget) safe(() => actors.cockpit.setMirrorBudget(mirrorBudget));
    if (next === quality) { syncAdaptiveMsaa(dynScale); resize(); return quality; }
    quality = next;
    post.setQuality(quality);
    syncAdaptiveMsaa(dynScale);
    if (!perfLive) {
      const nextShadow = quality !== 'low' && buildQuality !== 'low' && opts.shadows !== false && nightFactor() < 0.5;
      if (sunShadow) {
        safe(() => sunShadow.setQuality(quality));
        safe(() => sunShadow.setEnabled(nextShadow));
      } else {
        const shadowChanged = nextShadow !== renderer.shadowMap.enabled;
        renderer.shadowMap.enabled = nextShadow;
        if (sun) sun.castShadow = nextShadow;
        if (shadowChanged) {
          scene.traverse(o => {
            if (o.material) {
              const ms = Array.isArray(o.material) ? o.material : [o.material];
              for (const m of ms) m.needsUpdate = true;
            }
          });
        }
      }
      for (const m of [props, nature]) {
        if (m && m.setQuality) safe(() => m.setQuality(quality));
      }
    } else if (sunShadow && typeof sunShadow.setScale === 'function') {
      // While live, never toggle shadows on/off or change prop/flora quality tiers (avoids shader relinks and LOD pops).
      safe(() => sunShadow.setScale(quality === 'low' ? 0.5 : 1.0, 1));
    }
    if (actors.weather) safe(() => actors.weather.setQuality && actors.weather.setQuality(quality));
    for (const m of [actors.fx, actors.watchFx, road, carProbe]) {
      if (m && m.setQuality) safe(() => m.setQuality(quality));
    }
    if (road && typeof road.setMirrorBudget === 'function') safe(() => road.setMirrorBudget(mirrorBudget));
    if (actors.onTierChange) safe(() => actors.onTierChange(quality, tierName, true));
    size.w = 0;
    resize();
    return quality;
  }

  function setQuality(q) {
    if (perf) {
      const t = q === 'auto' || !q ? perf.gpu.detectedTier || perf.tier : q;
      return applyTier(tierToLegacy(t), t);
    }
    return applyTier(resolveQuality(q, renderer.getContext()));
  }

  // Detach session-scoped render-target textures (carProbe / sky / scene environment) from any materials
  // under the supplied roots so module-cached materials never carry a disposed envMap into a later session.
  function clearSharedBindings(roots) {
    const owned = new Set();
    if (carProbe && carProbe.envMap) owned.add(carProbe.envMap);
    if (sky && sky.envMap) owned.add(sky.envMap);
    if (scene && scene.environment) owned.add(scene.environment);
    if (owned.size === 0) return;
    const list = Array.isArray(roots) ? roots : [roots || scene];
    for (let r = 0; r < list.length; r++) {
      const root = list[r];
      if (!root || typeof root.traverse !== 'function') continue;
      root.traverse((o) => {
        if (!o || !o.isMesh || !o.material) return;
        const ms = Array.isArray(o.material) ? o.material : [o.material];
        for (let i = 0; i < ms.length; i++) {
          const m = ms[i];
          if (m && 'envMap' in m && m.envMap && owned.has(m.envMap)) {
            m.envMap = null;
          }
        }
      });
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    safe(() => clearSharedBindings([scene]));
    for (const fn of undo.splice(0).reverse()) safe(fn);
    for (const p of [road, props, nature, carProbe, sunShadow, sky]) if (p) safe(() => p.dispose());
    if (perf) safe(() => perf.dispose());
    safe(() => track.dispose());
    safe(() => post.dispose());
    safe(() => renderer.renderLists.dispose());
    safe(() => renderer.dispose());
    safe(() => renderer.forceContextLoss());
    if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
  }

  return {
    renderer, canvas, scene, camera, track, path, env, sun, scn, sunOff, tunnelAt, sky, post, perf,
    size, buildQuality, initNight, lookOn, cfg, pixelRatio,
    get quality() { return quality; },
    get tier() { return perf ? perf.tier : quality; },
    get renderScale() { return dynScale; },
    get mirrorBudget() { return mirrorBudget; },
    get perfLive() { return perfLive; },
    set perfLive(v) {
      if (warmupRunning && v) return;
      perfLive = !!v;
      if (POPIN_AUDIT_ON && perfLive) setPopinPhase('ready');
    },
    get road() { return road; },
    get props() { return props; },
    get nature() { return nature; },
    get carProbe() { return carProbe; },
    get sunShadow() { return sunShadow; },
    mirrorPassOptsRoad,
    mirrorPassOptsCockpit,
    buildLook,
    bindActors,
    lightLayers,
    syncStaticMatrices,
    prepareMirrorPass,
    restoreMirrorPass,
    updateSunTarget,
    nightFactor,
    syncAdaptiveMsaa,
    applyTier,
    setQuality,
    resize,
    clearSharedBindings,
    addCleanup(fn) { if (typeof fn === 'function') undo.push(fn); },
    isDisposed() { return disposed; },
    dispose,
  };
}

export default { createStage, wrapCockpitDownClamp, L_WORLD, L_NEAR, CK, FALLBACK_TIER };
