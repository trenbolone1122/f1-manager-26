// Unified Drive-mode performance facade combining GPU tiering, telemetry meter,
// adaptive frame governor, hitch-free session warm-up, and scene budget auditing.
import {
  TIER_ORDER,
  TIERS,
  legacyQualityOf,
  getTierSettings,
  detectGpuTier,
  loadSavedPerf,
  saveQualityOverride,
  clearSavedPerf,
} from './gpu.js';
import { createPerfMeter } from './meter.js';
import { createFrameGovernor, SHED_ORDER } from './governor.js';
import { warmupSession, runChunked, yieldToBrowser, yieldPaint } from './warmup.js';
import { auditScene, auditTextures, enforceShadowBudget, createChunkCuller } from './budget.js';
import {
  PART_STEMS,
  loadCarPartLods,
  loadCarLodPrototypes,
  tagSilhouetteShadows,
  budgetCockpitShadows,
  extractCarRig,
  selectCarLod,
  createCarLodController,
  createCarLodManager,
} from './lod.js';
import {
  DRIVER_BODY_URL,
  KTX2_MANIFEST,
  RETRY_BACKOFF_MS,
  MANDATORY_ASSETS,
  isRetryableStatus,
  computeAttemptTimeoutMs,
  fetchWithRetry,
  fetchBinaryCached,
  importWithRetry,
  getMandatoryAssets,
  requireAssets,
  isAssetLoaded,
  getMissingMandatoryAssets,
  clearLoaderCaches,
  initKTX2Support,
  getKTX2Loader,
  setMaxTextureSize,
  getMaxTextureSize,
  createGLTFLoader,
  loadGLB,
  loadTextureAsync,
  loadTextureDeferred,
  trimCompressedMipmaps,
  beginAssetLoad,
  setAssetLoadPhase,
  setAssetProgressListener,
  getAssetLoadState,
  prefetchSessionAssets,
  getLoaderCacheStats,
} from './loaders.js';

export {
  TIER_ORDER,
  TIERS,
  legacyQualityOf,
  SHED_ORDER,
  getTierSettings,
  detectGpuTier,
  loadSavedPerf,
  saveQualityOverride,
  clearSavedPerf,
  createPerfMeter,
  createFrameGovernor,
  warmupSession,
  runChunked,
  yieldToBrowser,
  yieldPaint,
  auditScene,
  auditTextures,
  enforceShadowBudget,
  createChunkCuller,
  PART_STEMS,
  loadCarPartLods,
  loadCarLodPrototypes,
  tagSilhouetteShadows,
  budgetCockpitShadows,
  extractCarRig,
  selectCarLod,
  createCarLodController,
  createCarLodManager,
  DRIVER_BODY_URL,
  KTX2_MANIFEST,
  RETRY_BACKOFF_MS,
  MANDATORY_ASSETS,
  isRetryableStatus,
  computeAttemptTimeoutMs,
  fetchWithRetry,
  fetchBinaryCached,
  importWithRetry,
  getMandatoryAssets,
  requireAssets,
  isAssetLoaded,
  getMissingMandatoryAssets,
  clearLoaderCaches,
  initKTX2Support,
  getKTX2Loader,
  setMaxTextureSize,
  getMaxTextureSize,
  createGLTFLoader,
  loadGLB,
  loadTextureAsync,
  loadTextureDeferred,
  trimCompressedMipmaps,
  beginAssetLoad,
  setAssetLoadPhase,
  setAssetProgressListener,
  getAssetLoadState,
  getLoaderCacheStats,
};

/**
 * Initializes GPU detection, telemetry meter, and frame governor for a Drive view.
 *
 * opts: {
 *   container?: HTMLElement,
 *   requested?: 'auto'|'low'|'med'|'high'|'ultra',
 *   lockedScale?: number | null,
 *   overlay?: boolean,
 *   governorEnabled?: boolean,
 *   hooks?: {
 *     setRenderScale?(scale, info): void,
 *     setViewportScale?(scale): boolean,
 *     setMirrorSkip?(cockpitSkip, roadSkip, enabledFlags): void,
 *     setProbeSkip?(skip, enabled): void,
 *     setAO?(enabled): void,
 *     setShadowScale?(scale, skip): void,
 *     setGrassDensity?(density, lodMul): void,
 *     setRainScale?(scale): void,
 *   },
 * }
 */
export async function initDrivePerf(renderer, opts = {}) {
  initKTX2Support(renderer);
  const tDetect0 = performance.now();
  const gpu = await detectGpuTier(renderer, {
    requested: opts.requested || 'auto',
    skipBench: !!opts.skipBench,
  });
  const detectMs = performance.now() - tDetect0;

  let tier = gpu.tier;
  let settings = getTierSettings(tier, gpu.caps || gpu.capabilities, gpu);
  setMaxTextureSize(settings.maxTextureSize);
  // Overlap session GLB downloads & KTX2 Worker transcodes with track/livery/scenery construction
  if (opts.prefetch !== false) {
    prefetchSessionAssets(renderer, { quality: settings.legacyQuality });
  }
  let warmupReport = null;
  let boundScene = null;
  let meter = null;

  const userHooks = opts.hooks || {};
  const govHooks = {
    ...userHooks,
    setTier(nextTier, reason) {
      if (!TIERS[nextTier]) return;
      tier = nextTier;
      settings = getTierSettings(tier, gpu.caps || gpu.capabilities, gpu);
      setMaxTextureSize(settings.maxTextureSize);
      if (meter) meter.setGpuProfile({ ...gpu, tier });
      if (typeof userHooks.setTier === 'function') userHooks.setTier(nextTier, reason);
    },
  };

  const governor = createFrameGovernor({
    tier,
    enabled: opts.governorEnabled !== false,
    lockedScale: opts.lockedScale != null && opts.lockedScale > 0 ? opts.lockedScale : null,
    hooks: govHooks,
  });

  meter = createPerfMeter({
    renderer,
    gpu,
    governor,
    overlayContainer: opts.container || null,
    showOverlay: !!opts.overlay,
    exposeGlobal: opts.exposeGlobal !== false,
  });
  meter.recordLoadStage('gpuDetect', detectMs);

  // Pre-allocated scratch object for tickGovernor (zero per-frame heap allocations)
  const tickSample = { frameMs: 16.67, cpuMs: 0, gpuMs: null, paused: false, hidden: false };

  // Expose lazy on-demand scene/texture budget audit on window without costing runtime frames
  if (typeof window !== 'undefined') {
    window.__perfAudit = () => (boundScene ? auditScene(boundScene, renderer) : null);
  }

  function setTier(nextTier) {
    if (!TIERS[nextTier]) return tier;
    tier = nextTier;
    settings = getTierSettings(tier, gpu.caps || gpu.capabilities, gpu);
    setMaxTextureSize(settings.maxTextureSize);
    governor.setTier(tier);
    meter.setGpuProfile({ ...gpu, tier });
    return tier;
  }

  async function warmup(ctx = {}) {
    boundScene = ctx.scene || boundScene;
    const t0 = performance.now();
    warmupReport = await warmupSession({
      renderer,
      cockpitMirrorsEnabled: !!(settings.cockpitMirror && settings.cockpitMirror.enabled),
      roadMirrorEnabled: !!(settings.roadMirror && settings.roadMirror.enabled),
      ...ctx,
    });
    meter.recordLoadStage('warmup', performance.now() - t0);
    governor.notifyTransition('warmup', 1.4);
    return warmupReport;
  }

  function tickGovernor(dtSec, paused = false, hidden = false) {
    tickSample.frameMs = meter.lastFrameMs;
    tickSample.cpuMs = meter.lastCpuMs;
    tickSample.gpuMs = meter.lastGpuMs;
    tickSample.paused = !!paused;
    tickSample.hidden = !!hidden;
    governor.tick(dtSec, tickSample);
  }

  function audit(scene = boundScene) {
    return auditScene(scene, renderer);
  }

  function dispose() {
    meter.dispose();
    if (typeof window !== 'undefined' && window.__perfAudit) {
      delete window.__perfAudit;
    }
    boundScene = null;
  }

  return {
    gpu,
    meter,
    governor,
    get tier() { return tier; },
    get legacyQuality() { return legacyQualityOf(tier); },
    get settings() { return settings; },
    get warmupReport() { return warmupReport; },
    setScene(sc) { boundScene = sc; },
    setTier,
    warmup,
    tickGovernor,
    audit,
    dispose,
  };
}

export default { initDrivePerf };
