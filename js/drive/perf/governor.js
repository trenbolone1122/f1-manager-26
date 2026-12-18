// Adaptive frame-time governor for Drive mode.
//
// Watches real frame timing (separating GPU-bound vs CPU-bound via EXT_disjoint_timer_query_webgl2
// when available) and maintains smooth frame pacing without oscillation or collapse:
//   1. Steers dynamic render scale first within the tier's [renderScaleMin, renderScaleMax] range,
//      quantised in discrete steps with hysteresis and cooldown so post-processing render targets
//      are never re-allocated per frame.
//   2. Sheds features in a fixed order once render scale hits its floor (or immediately when strictly
//      CPU-bound): mirrorSkip -> probeRate -> ao -> shadowRes -> grassDensity -> rainCount.
//   3. Restores features in strict LIFO order, then steps render scale back up when sustained
//      headroom returns (handling 60 Hz vsync via GPU/CPU load timing).
//   4. Ignores single-frame hitches, pauses, tab switches, and short transition grace windows so
//      a transient spike can never trigger a collapse or death spiral.
import { getTierSettings, TIER_ORDER } from './gpu.js';
import { POPIN_AUDIT_ON, logPopinEvent } from './popin-hook.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export const SHED_ORDER = [
  'ao',
  'postFx',
  'shadowRes',
  'rainCount',
  'crowdDensity',
  'mirrorBudget1',
  'mirrorBudget2',
];
// Number of non-reflection shed stages that must shed (along with render scale) before shrinking reflection budget.
const PRE_MIRROR_SHED_COUNT = 5;

const WIN_SIZE = 32;

function roundStep(v, step) {
  return Math.round(v / step) * step;
}

/**
 * Computes a trimmed percentile (resistant to single-frame spikes) from a ring buffer without
 * allocating on the hot path by writing into a caller-owned scratch array.
 */
function percentileFromRing(ring, count, scratch, q) {
  if (count <= 0) return 0;
  for (let i = 0; i < count; i++) scratch[i] = ring[i];
  // Insertion sort on <=32 elements: fast, deterministic, zero allocations.
  for (let i = 1; i < count; i++) {
    const x = scratch[i];
    let j = i - 1;
    while (j >= 0 && scratch[j] > x) {
      scratch[j + 1] = scratch[j];
      j--;
    }
    scratch[j + 1] = x;
  }
  const idx = clamp(Math.floor(q * (count - 1)), 0, count - 1);
  return scratch[idx];
}

/**
 * createFrameGovernor(opts)
 *
 * opts:
 *   tier: 'low' | 'med' | 'high' | 'ultra'
 *   enabled?: boolean (default true)
 *   lockedScale?: number | null (when user passes explicit ?scale=, disables dynamic scaling)
 *   hooks?: {
 *     setRenderScale?(scale, { viewportOnly }): void
 *     setViewportScale?(scale): boolean   // optional zero-realloc sub-viewport scaling
 *     setMirrorSkip?(cockpitSkip, roadSkip, enabled): void
 *     setProbeSkip?(skip): void
 *     setAO?(enabled): void
 *     setShadowScale?(scale, skip): void
 *     setGrassDensity?(density, lodMul): void
 *     setRainScale?(scale): void
 *   }
 */
export function createFrameGovernor(opts = {}) {
  let tier = TIER_ORDER.includes(opts.tier) ? opts.tier : 'high';
  let cfg = getTierSettings(tier);
  let enabled = opts.enabled !== false;
  const hooks = opts.hooks || {};
  const lockedScale = opts.lockedScale != null && opts.lockedScale > 0 ? opts.lockedScale : null;
  const hasViewportScale = typeof hooks.setViewportScale === 'function';
  // Starts optimistic if hook exists, but switches to conservative RT-resize cadence
  // automatically if hooks.setViewportScale(scale) returns false (e.g. post lacks sub-viewport scaling).
  let viewportScaleActive = hasViewportScale;

  const scaleStep = () => (viewportScaleActive ? 0.04 : 0.05);
  const downCooldownSec = () => (viewportScaleActive ? 0.75 : 1.6);
  const severeCooldownSec = () => (viewportScaleActive ? 0.45 : 0.9);
  const UP_COOLDOWN_BASE_SEC = 5.0;
  const UP_COOLDOWN_MAX_SEC = 30.0;
  const GRACE_INITIAL_SEC = 1.6;
  const GRACE_TRANSITION_SEC = 0.85;
  const RESIZE_INFO = Object.freeze({ viewportOnly: false });
  const mirrorFlags = { cockpit: true, road: true };

  // Rolling windows (zero per-frame allocations)
  const frameWin = new Float64Array(WIN_SIZE);
  const cpuWin = new Float64Array(WIN_SIZE);
  const gpuWin = new Float64Array(WIN_SIZE);
  const scratch = new Float64Array(WIN_SIZE);
  let winIdx = 0;
  let winCount = 0;
  let gpuIdx = 0;
  let gpuCount = 0;

  const scaleBounds = (c) => {
    const rs = c && c.renderScale;
    if (rs && typeof rs === 'object') {
      return {
        min: rs.min != null ? rs.min : 0.65,
        def: rs.default != null ? rs.default : 1.0,
        max: rs.max != null ? rs.max : 1.0,
      };
    }
    const v = typeof rs === 'number' ? rs : 1.0;
    return { min: Math.min(v, 0.65), def: v, max: Math.max(v, 1.0) };
  };

  let bounds = scaleBounds(cfg);
  let maxTier = tier;
  let renderScale = lockedScale != null ? lockedScale : bounds.def;
  let shedLevel = 0; // 0..SHED_ORDER.length (0 = no features shed)

  // Pacing timers & state
  let graceSec = GRACE_INITIAL_SEC;
  let downCooldown = 0;
  let upCooldown = UP_COOLDOWN_BASE_SEC;
  let upBackoff = UP_COOLDOWN_BASE_SEC;
  let overBudgetSec = 0;
  let severeSec = 0;
  let headroomSec = 0;
  let lastActionAt = -999;
  let lastActionDir = 0; // -1 down, +1 up
  let tierLocked = false;
  let clockSec = 0;
  let frameCounter = 0;

  // Counters & derived telemetry
  let changes = 0;
  let scaleChanges = 0;
  let shedChanges = 0;
  const tierDrops = 0;
  let oscillations = 0;
  let ignoredOutliers = 0;
  let consecutiveSlow = 0;
  let lastBound = 'warming';
  let lastFrameP75 = 16.67;
  let lastCpuP75 = 0;
  let lastGpuP75 = null;
  let lastLoadMs = 0;

  // Effective feature state exposed to callers (pull or push via hooks)
  const effective = {
    renderScale,
    cockpitMirrorEnabled: !!(cfg.cockpitMirror && cfg.cockpitMirror.enabled),
    cockpitMirrorSkip: 1,
    roadMirrorEnabled: !!(cfg.roadMirror && cfg.roadMirror.enabled),
    roadMirrorSkip: 1,
    mirrorBudget: 0,
    probeEnabled: cfg.probe.enabled,
    probeSkip: cfg.probe.frameSkip,
    aoEnabled: cfg.ao.enabled,
    postFxEnabled: true,
    shadowScale: 1.0,
    shadowSkip: 1,
    grassDensity: cfg.vegetation.density,
    crowdDensity: 1.0,
    lodMul: 1.0,
    rainScale: 1.0,
  };

  function recomputeEffective(invokeHooks = true) {
    const active = (name) => {
      const idx = SHED_ORDER.indexOf(name);
      return idx >= 0 && shedLevel > idx;
    };

    const shedAO = active('ao');
    const shedShadow = active('shadowRes');
    const shedCrowd = active('crowdDensity');
    const shedRain = active('rainCount');
    const shedPostFx = active('postFx');
    const shedMirror1 = active('mirrorBudget1');
    const shedMirror2 = active('mirrorBudget2');

    // Wet-road reflections and cockpit wing mirrors follow the tier's enabled budget (OFF on phone;
    // ALWAYS every frame on low/med/high/ultra where enabled, never stepped — only resolution/reach shrink).
    const cockpitMirrorOn = !!(cfg.cockpitMirror && cfg.cockpitMirror.enabled);
    const roadMirrorOn = !!(cfg.roadMirror && cfg.roadMirror.enabled);
    effective.renderScale = renderScale;
    effective.cockpitMirrorEnabled = cockpitMirrorOn;
    effective.cockpitMirrorSkip = 1;
    effective.roadMirrorEnabled = roadMirrorOn;
    effective.roadMirrorSkip = 1;
    effective.mirrorBudget = shedMirror2 ? 2 : shedMirror1 ? 1 : 0;

    effective.probeEnabled = cfg.probe.enabled;
    effective.probeSkip = 1;

    effective.aoEnabled = cfg.ao.enabled && !shedAO;
    effective.postFxEnabled = !shedPostFx;

    effective.shadowScale = shedShadow ? 0.5 : 1.0;
    effective.shadowSkip = 1;

    // Governor must never shrink LOD distances or alter flora/structure tiers mid-session.
    effective.grassDensity = cfg.vegetation.density;
    effective.lodMul = 1.0;
    effective.crowdDensity = shedCrowd ? 0.45 : 1.0;

    effective.rainScale = shedRain ? 0.55 : 1.0;

    if (!invokeHooks) return;
    if (POPIN_AUDIT_ON) {
      logPopinEvent({
        kind: 'shed_change',
        cls: 'governor',
        id: `tier=${tier}|shed=${shedLevel}|lodMul=${effective.lodMul}|crowd=${effective.crowdDensity}`,
        inFrustum: true,
        unoccluded: true,
        projH: 0,
        detail: SHED_ORDER.slice(0, shedLevel).join(','),
      });
    }
    try {
      if (hooks.setMirrorSkip) {
        mirrorFlags.cockpit = cockpitMirrorOn;
        mirrorFlags.road = roadMirrorOn;
        hooks.setMirrorSkip(1, 1, mirrorFlags);
      }
      if (hooks.setMirrorBudget) hooks.setMirrorBudget(effective.mirrorBudget);
      if (hooks.setProbeSkip) hooks.setProbeSkip(effective.probeSkip, effective.probeEnabled);
      if (hooks.setAO) hooks.setAO(effective.aoEnabled);
      if (hooks.setPostFx) hooks.setPostFx(effective.postFxEnabled);
      if (hooks.setShadowScale) hooks.setShadowScale(effective.shadowScale, effective.shadowSkip);
      if (hooks.setCrowdDensity) hooks.setCrowdDensity(effective.crowdDensity);
      if (hooks.setRainScale) hooks.setRainScale(effective.rainScale);
    } catch (e) {
      console.warn('[perf governor] hook error', e);
    }
  }

  function applyScale(nextScale) {
    const minS = bounds.min;
    const maxS = bounds.max;
    const snapped = clamp(Math.round(roundStep(nextScale, scaleStep()) * 1000) / 1000, minS, maxS);
    if (Math.abs(snapped - renderScale) < 0.005) return false;
    renderScale = snapped;
    effective.renderScale = renderScale;
    scaleChanges++;
    changes++;
    try {
      if (hasViewportScale) {
        const ok = hooks.setViewportScale(renderScale);
        viewportScaleActive = !!ok;
        if (ok) return true;
      }
      if (hooks.setRenderScale) hooks.setRenderScale(renderScale, RESIZE_INFO);
    } catch (e) {
      console.warn('[perf governor] scale hook error', e);
    }
    return true;
  }

  function resetWindows() {
    winIdx = 0;
    winCount = 0;
    gpuIdx = 0;
    gpuCount = 0;
    consecutiveSlow = 0;
    overBudgetSec = 0;
    severeSec = 0;
    headroomSec = 0;
  }

  function notifyTransition(reason = 'transition', customGraceSec) {
    graceSec = Math.max(graceSec, customGraceSec != null ? customGraceSec : GRACE_TRANSITION_SEC);
    overBudgetSec = 0;
    severeSec = 0;
    headroomSec = 0;
    // Keep ring windows intact on tiny transitions; flush on major ones
    if (reason === 'tier' || reason === 'resume' || reason === 'visibility' || reason === 'reset') {
      resetWindows();
    }
  }

  function setTier(nextTier) {
    if (!TIER_ORDER.includes(nextTier)) return tier;
    tier = nextTier;
    maxTier = nextTier;
    tierLocked = false;
    cfg = getTierSettings(tier);
    bounds = scaleBounds(cfg);
    shedLevel = 0;
    renderScale = lockedScale != null ? lockedScale : bounds.def;
    upBackoff = UP_COOLDOWN_BASE_SEC;
    downCooldown = 0;
    upCooldown = UP_COOLDOWN_BASE_SEC;
    consecutiveSlow = 0;
    recomputeEffective(true);
    if (lockedScale == null) {
      try {
        if (hasViewportScale) {
          const ok = hooks.setViewportScale(renderScale);
          viewportScaleActive = !!ok;
          if (!ok && hooks.setRenderScale) hooks.setRenderScale(renderScale, RESIZE_INFO);
        } else if (hooks.setRenderScale) {
          hooks.setRenderScale(renderScale, RESIZE_INFO);
        }
      } catch (e) { /* ignore */ }
    }
    notifyTransition('tier', GRACE_INITIAL_SEC);
    return tier;
  }

  function stepDown(severe, bound, collapse = false) {
    const canScale = lockedScale == null && renderScale > bounds.min + 0.005;
    const targetMs = 1000 / cfg.targetFps;
    // When strictly CPU-bound (GPU still comfortably under budget), shed CPU-effective
    // stages (mirrorSkip, probe/lodMul, shadowSkip) before shrinking renderScale.
    // If GPU is also over budget or all shed stages are exhausted, allow renderScale down.
    const cpuOver = lastCpuP75 > targetMs * 0.92;
    const gpuOver = lastGpuP75 != null && lastGpuP75 > targetMs * 1.05;
    const cpuOnly = !gpuOver && (cpuOver || (bound === 'cpu' && (
      lastGpuP75 != null && lastGpuP75 < targetMs * 0.72
    )));

    // Anti-oscillation: if we just upgraded recently and had to drop back, lengthen restore backoff
    if (lastActionDir > 0 && (clockSec - lastActionAt) < 8.0) {
      oscillations++;
      upBackoff = Math.min(UP_COOLDOWN_MAX_SEC, upBackoff * 1.65);
    }

    // Sustained >120 ms collapse: reduce resolution and shed non-LOD features, never switch quality tier mid-session
    if (collapse) {
      let acted = false;
      const targetShed = Math.min(PRE_MIRROR_SHED_COUNT, Math.max(shedLevel + 2, 3));
      if (targetShed > shedLevel) {
        shedLevel = targetShed;
        shedChanges++;
        changes++;
        recomputeEffective(true);
        acted = true;
      }
      if (canScale) {
        const step = scaleStep();
        if (applyScale(renderScale - step * 2)) acted = true;
      }
      if (acted) {
        lastActionAt = clockSec;
        lastActionDir = -1;
        downCooldown = severeCooldownSec();
        upCooldown = upBackoff;
        overBudgetSec = 0;
        severeSec = 0;
        headroomSec = 0;
      }
      return acted;
    }

    let acted = false;
    if (canScale && !cpuOnly) {
      // Dynamic resolution first when GPU-bound: 1 step normally, 2 steps under severe sustained overload
      const step = scaleStep();
      const delta = severe ? step * 2 : step;
      acted = applyScale(renderScale - delta);
    }

    if (!acted && shedLevel < PRE_MIRROR_SHED_COUNT) {
      // Shed non-LOD features: ao -> postFx -> shadowRes -> rainCount -> crowdDensity
      shedLevel++;
      shedChanges++;
      changes++;
      recomputeEffective(true);
      acted = true;
    }

    if (!acted && canScale) {
      // Drop render scale to floor before shrinking reflection resolution/reach
      const step = scaleStep();
      acted = applyScale(renderScale - (severe ? step * 2 : step));
    }

    if (!acted && shedLevel < SHED_ORDER.length) {
      // Last-resort reflection budget shrink (mirrorBudget1 -> mirrorBudget2) with hysteresis; never turned off
      shedLevel++;
      shedChanges++;
      changes++;
      recomputeEffective(true);
      acted = true;
    }

    if (acted) {
      lastActionAt = clockSec;
      lastActionDir = -1;
      downCooldown = severe ? severeCooldownSec() : downCooldownSec();
      upCooldown = upBackoff;
      overBudgetSec = 0;
      severeSec = 0;
      headroomSec = 0;
    }
    return acted;
  }

  function stepUp() {
    let acted = false;
    // Strict LIFO restore: bring features back before raising resolution back to default
    if (shedLevel > 0) {
      shedLevel--;
      shedChanges++;
      changes++;
      recomputeEffective(true);
      acted = true;
    } else if (lockedScale == null && renderScale < bounds.def - 0.005) {
      acted = applyScale(Math.min(bounds.def, renderScale + scaleStep()));
    }

    if (acted) {
      lastActionAt = clockSec;
      lastActionDir = 1;
      upCooldown = upBackoff;
      downCooldown = Math.max(downCooldown, 0.9);
      headroomSec = 0;
    }
    return acted;
  }

  /**
   * Call once per frame with frame delta in seconds and timing telemetry.
   * sample: { frameMs, cpuMs, gpuMs, bound, paused, hidden }
   */
  function tick(dtSec, sample = {}) {
    frameCounter++;
    const safeDt = clamp(Number.isFinite(dtSec) && dtSec > 0 ? dtSec : 1 / 60, 0.001, 0.1);
    clockSec += safeDt;

    if (!enabled) return;

    // Never react while paused, hidden, or during a tab switch
    if (sample.paused || sample.hidden || (typeof document !== 'undefined' && document.hidden)) {
      notifyTransition('visibility', GRACE_TRANSITION_SEC);
      return;
    }

    const frameMs = sample.frameMs;
    if (!(frameMs > 0) || !Number.isFinite(frameMs)) return;

    const rawCpuMs = Number.isFinite(sample.cpuMs) && sample.cpuMs >= 0 ? sample.cpuMs : frameMs;

    // Ignore genuine tab switches, pauses, or isolated single-frame GC blips (>120 ms with low CPU),
    // but DO NOT discard sustained heavy overload frames (>=2 slow frames in a row or high real CPU work).
    if (frameMs > 120) {
      const isPauseGap = consecutiveSlow === 0 && frameMs > 450 && rawCpuMs < 60;
      const isIsolatedBlip = consecutiveSlow === 0 && rawCpuMs < 45;
      consecutiveSlow++;
      if (isPauseGap || isIsolatedBlip) {
        ignoredOutliers++;
        graceSec = Math.max(graceSec, 0.35);
        return;
      }
      // Sustained real >120 ms collapse must never sit waiting behind a grace window
      if (consecutiveSlow >= 4) graceSec = 0;
    } else {
      consecutiveSlow = 0;
    }

    if (graceSec > 0) {
      graceSec = Math.max(0, graceSec - safeDt);
      return;
    }

    // Record into zero-alloc rolling windows (clamp extreme overload frames to 250 ms)
    frameWin[winIdx] = Math.min(frameMs, 250);
    cpuWin[winIdx] = Math.min(rawCpuMs, 250);
    winIdx = (winIdx + 1) % WIN_SIZE;
    if (winCount < WIN_SIZE) winCount++;

    if (sample.gpuMs != null && Number.isFinite(sample.gpuMs) && sample.gpuMs > 0 && sample.gpuMs < 250) {
      gpuWin[gpuIdx] = sample.gpuMs;
      gpuIdx = (gpuIdx + 1) % WIN_SIZE;
      if (gpuCount < WIN_SIZE) gpuCount++;
    }

    if (downCooldown > 0) downCooldown = Math.max(0, downCooldown - safeDt);
    if (upCooldown > 0) upCooldown = Math.max(0, upCooldown - safeDt);

    // Wait until we have enough samples (~0.35s) before making decisions,
    // or react faster after 6 consecutive >120 ms overload frames so severe collapses shed immediately.
    const minSamples = consecutiveSlow >= 6 ? 6 : 16;
    if (winCount < minSamples) {
      lastBound = 'warming';
      return;
    }

    // 75th percentile is resilient to isolated 1-2 frame glitches while catching real drops quickly
    const fP75 = percentileFromRing(frameWin, winCount, scratch, 0.75);
    // One missed refresh in six is only 51 fps, yet the 75th percentile is
    // still 16.7 ms. Inspect the sorted frame window before reusing scratch.
    const targetMs = 1000 / Math.max(30, cfg.targetFps || 60);
    // Alternating short and long intervals on high-refresh panels can have
    // a high p75 even at 60+ fps. Only count timing pressure below target.
    let windowMs = 0;
    for (let i = 0; i < winCount; i++) windowMs += frameWin[i];
    const behind = windowMs > targetMs * 1.025 * winCount;
    const missedPresents = winCount === WIN_SIZE && fP75 >= 0.94 * targetMs
      && fP75 < 1.13 * targetMs && scratch[WIN_SIZE - 4] >= 1.5 * targetMs && behind;
    const cP75 = percentileFromRing(cpuWin, winCount, scratch, 0.75);
    const gP75 = gpuCount >= 8 ? percentileFromRing(gpuWin, gpuCount, scratch, 0.75) : null;

    lastFrameP75 = fP75;
    lastCpuP75 = cP75;
    lastGpuP75 = gP75;

    const highWater = targetMs * 1.13;    // e.g. ~18.8 ms at 60 fps
    const severeWater = targetMs * 1.48;  // e.g. ~24.7 ms at 60 fps
    const lowWater = targetMs * 0.76;     // e.g. ~12.7 ms load for confident upgrade

    // Classify GPU vs CPU bound using timer queries when available
    if (gP75 != null) {
      if (gP75 > cP75 * 1.15 && gP75 > targetMs * 0.72) lastBound = 'gpu';
      else if (cP75 > gP75 * 1.15 && cP75 > targetMs * 0.72) lastBound = 'cpu';
      else if (fP75 <= targetMs * 1.06 && Math.max(gP75, cP75) < targetMs * 0.82) lastBound = 'vsync';
      else lastBound = gP75 >= cP75 ? 'gpu' : 'cpu';
    } else if (sample.bound) {
      lastBound = sample.bound;
    } else {
      lastBound = cP75 > targetMs * 0.85 ? 'cpu' : (fP75 > highWater ? 'gpu' : 'vsync');
    }

    // Effective load accounts for GPU timer query so we can detect genuine GPU overload OR headroom
    // even under 60 Hz vsync (where frameMs quantises to 16.67 or 33.33 ms).
    const loadMs = gP75 != null ? Math.max(gP75, cP75) : Math.max(fP75, cP75);
    lastLoadMs = loadMs;

    const isCollapse = fP75 >= 120 || cP75 >= 120 || consecutiveSlow >= 6;
    const isSevere = isCollapse || (behind && fP75 > severeWater) || cP75 > severeWater * 0.92 || (gP75 != null && gP75 > severeWater * 0.92);
    // Only use this earlier trigger when GPU pressure is measured and a
    // viewport step is available. Never turn down effects for a compositor stall.
    const viewportPressure = missedPresents && gP75 != null && gP75 >= targetMs * 0.93
      && cP75 < targetMs * 0.92 && lockedScale == null && renderScale > bounds.min + 0.005;
    const isOver = viewportPressure || isSevere || (behind && fP75 > highWater) || cP75 > targetMs * 1.05 || (gP75 != null && gP75 > targetMs * 1.05);

    if (isOver) {
      overBudgetSec += safeDt;
      if (isSevere) severeSec += safeDt; else severeSec = Math.max(0, severeSec - safeDt * 0.5);
      headroomSec = 0;

      if (downCooldown <= 0) {
        if (isCollapse && (consecutiveSlow >= 6 || severeSec >= 0.45)) {
          stepDown(true, lastBound, true);
        } else if (severeSec >= 0.35) {
          stepDown(true, lastBound, false);
        } else if (overBudgetSec >= 0.75) {
          stepDown(false, lastBound, false);
        }
      }
      return;
    }

    // Decay pressure timers smoothly
    overBudgetSec = Math.max(0, overBudgetSec - safeDt * 1.5);
    severeSec = Math.max(0, severeSec - safeDt * 2.0);

    // Check restoration headroom (shed -> renderScale; never switch quality tier mid-session)
    const canRestore = shedLevel > 0 || (lockedScale == null && renderScale < bounds.def - 0.005);
    if (!canRestore) {
      // Stable at default settings: gradually relax oscillation backoff back to base
      if (upBackoff > UP_COOLDOWN_BASE_SEC && (clockSec - lastActionAt) > 15) {
        upBackoff = Math.max(UP_COOLDOWN_BASE_SEC, upBackoff - safeDt * 0.25);
      }
      return;
    }

    const hasHeadroom = gP75 != null
      ? (fP75 <= targetMs * 1.06 && loadMs < lowWater)
      : (fP75 <= targetMs * 1.04 && cP75 < targetMs * 0.70);

    if (hasHeadroom) {
      headroomSec += safeDt;
      if (upCooldown <= 0 && headroomSec >= 3.0) {
        stepUp();
      }
    } else {
      headroomSec = Math.max(0, headroomSec - safeDt);
    }
  }

  // Per-frame enable helpers: every visible reflection/shadow runs every frame or not at all (no modulo frame-skip).
  function shouldRunMirror(kind = 'cockpit') {
    if (kind === 'road') return !!effective.roadMirrorEnabled;
    return !!effective.cockpitMirrorEnabled;
  }

  function shouldUpdateProbe() {
    return !!effective.probeEnabled;
  }

  function shouldUpdateShadow() {
    return true;
  }

  function state() {
    return {
      enabled,
      tier,
      maxTier,
      tierDrops,
      tierLocked,
      renderScale: Math.round(renderScale * 1000) / 1000,
      scaleRange: [bounds.min, bounds.max],
      defaultScale: bounds.def,
      lockedScale,
      shedLevel,
      shedActive: SHED_ORDER.slice(0, shedLevel),
      bound: lastBound,
      frameP75: Math.round(lastFrameP75 * 100) / 100,
      cpuP75: Math.round(lastCpuP75 * 100) / 100,
      gpuP75: lastGpuP75 != null ? Math.round(lastGpuP75 * 100) / 100 : null,
      loadMs: Math.round(lastLoadMs * 100) / 100,
      targetMs: Math.round((1000 / Math.max(30, cfg.targetFps || 60)) * 100) / 100,
      changes,
      scaleChanges,
      shedChanges,
      oscillations,
      ignoredOutliers,
      consecutiveSlow,
      effective: { ...effective },
    };
  }

  function forceShed(level = SHED_ORDER.length) {
    shedLevel = clamp(level | 0, 0, SHED_ORDER.length);
    shedChanges++;
    changes++;
    recomputeEffective(true);
    return shedLevel;
  }

  recomputeEffective(false);

  return {
    tick,
    setTier,
    forceShed,
    setEnabled(v) { enabled = !!v; },
    notifyTransition,
    shouldRunMirror,
    shouldUpdateProbe,
    shouldUpdateShadow,
    state,
    get renderScale() { return renderScale; },
    get shedLevel() { return shedLevel; },
    get effective() { return effective; },
    get tier() { return tier; },
  };
}

export default { createFrameGovernor, SHED_ORDER };
