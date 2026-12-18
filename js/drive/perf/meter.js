// Drive mode: live performance meter, GPU timer query tracker, on-screen overlay and window.__perf().
//
// Usage:
//   const meter = createPerfMeter({ renderer, gpu, governor, getMeta, overlayContainer, showOverlay });
//   // each frame:
//   meter.beginFrame(now);
//   ... view.update(...) ...
//   meter.markUpdateEnd();
//   meter.beginGpu();
//   ... view.render() ...
//   meter.endGpu();
//   meter.endFrame({ calls, triangles, quality, renderScale, pixelRatio, size, camera, worldTime, paused });
//
// window.__perf() returns a plain JSON snapshot of percentiles, GPU/CPU ms, renderer counts, tier and governor state.

const STYLE_ID = 'f1drive-perf-overlay-style';
const OVERLAY_CSS = `
.dp-perf{position:absolute;right:18px;top:18px;z-index:22;width:236px;padding:8px 10px;border-radius:8px;
  background:rgba(8,10,14,.82);border:1px solid rgba(255,255,255,.12);color:#d7dce6;
  font:600 11px/1.38 ui-monospace,SFMono-Regular,Menlo,monospace;pointer-events:none;text-shadow:none;
  backdrop-filter:blur(6px);white-space:pre;}
.dp-perf canvas{display:block;width:216px;height:36px;margin-top:6px;border-radius:4px;background:rgba(255,255,255,.04);}
`;

function round(v, d = 2) {
  if (v == null || !Number.isFinite(v)) return null;
  const k = d === 1 ? 10 : d === 2 ? 100 : 1;
  return Math.round(v * k) / k;
}

function percentiles(buf, count, scratch) {
  if (count <= 0) return { p50: 0, p95: 0, p99: 0, max: 0, mean: 0, min: 0, samples: 0 };
  let sum = 0, mn = Infinity, mx = 0;
  for (let i = 0; i < count; i++) {
    const v = buf[i];
    scratch[i] = v;
    sum += v;
    if (v < mn) mn = v;
    if (v > mx) mx = v;
  }
  const view = scratch.subarray(0, count);
  view.sort();
  const at = p => view[Math.min(count - 1, Math.max(0, Math.floor((count - 1) * p)))];
  return {
    p50: round(at(0.50), 2),
    p95: round(at(0.95), 2),
    p99: round(at(0.99), 2),
    max: round(mx, 2),
    mean: round(sum / count, 2),
    min: round(mn, 2),
    samples: count,
  };
}

// Non-blocking WebGL2 GPU timer query ring (EXT_disjoint_timer_query_webgl2).
function createGpuTimer(gl) {
  if (!gl || typeof gl.createQuery !== 'function') return null;
  const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  if (!ext) return null;
  const POOL = 8;
  const free = [];
  const pending = [];
  for (let i = 0; i < POOL; i++) free.push(gl.createQuery());
  let active = null;
  let disjointCount = 0;

  return {
    supported: true,
    get disjointCount() { return disjointCount; },
    begin() {
      if (active || free.length === 0) return false;
      const q = free.pop();
      gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
      active = q;
      return true;
    },
    end() {
      if (!active) return;
      gl.endQuery(ext.TIME_ELAPSED_EXT);
      pending.push(active);
      active = null;
    },
    poll(onSample) {
      if (pending.length === 0) return;
      const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT);
      if (disjoint) disjointCount++;
      while (pending.length > 0) {
        const q = pending[0];
        if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break;
        pending.shift();
        const ns = gl.getQueryParameter(q, gl.QUERY_RESULT);
        free.push(q);
        if (!disjoint && typeof ns === 'number' && ns >= 0) {
          onSample(ns * 1e-6);
        }
      }
    },
    dispose() {
      if (active) {
        try { gl.endQuery(ext.TIME_ELAPSED_EXT); } catch (e) { /* ignore */ }
        free.push(active);
        active = null;
      }
      while (pending.length) free.push(pending.pop());
      for (const q of free) {
        try { gl.deleteQuery(q); } catch (e) { /* ignore */ }
      }
      free.length = 0;
    },
  };
}

export function createPerfMeter(opts = {}) {
  const renderer = opts.renderer || null;
  const gl = renderer && typeof renderer.getContext === 'function' ? renderer.getContext() : null;
  const winSize = Math.max(60, opts.windowSize || 360);
  const hitchMs = opts.hitchMs || 33.4;

  // Pre-allocated ring buffers (zero per-frame allocations)
  const frameBuf = new Float64Array(winSize);
  const cpuBuf = new Float64Array(winSize);
  const updateBuf = new Float64Array(winSize);
  const gpuBuf = new Float64Array(winSize);
  const scratch = new Float64Array(winSize);

  let fHead = 0, fCount = 0;
  let gHead = 0, gCount = 0;
  let totalFrames = 0;
  let lastRafNow = 0;
  let cpuStart = 0;
  let updateMsCur = 0;
  let lastFrameMs = 16.67;
  let lastCpuMs = 0;
  let lastGpuMs = null;

  let over33 = 0, over50 = 0, over100 = 0, pauseGaps = 0;
  const worstHitches = [];
  const MAX_HITCHES = 20;

  let gpuProfile = opts.gpu || null;
  let governor = opts.governor || null;
  let budgetFn = opts.getBudget || null;
  const loadStages = {};
  let loadTotalMs = null;

  const lastMeta = {
    calls: 0, triangles: 0, programs: 0, textures: 0, geometries: 0,
    quality: gpuProfile ? gpuProfile.tier : 'med',
    renderScale: 1, pixelRatio: 1, size: [0, 0], drawSize: [0, 0],
    camera: '', worldTime: 0, lods: [0, 0, 0, 0],
  };

  const gpuTimer = createGpuTimer(gl);
  // Hoisted callback so beginFrame() allocates zero closures per frame
  function onGpuSample(ms) {
    gpuBuf[gHead] = ms;
    gHead = (gHead + 1) % winSize;
    if (gCount < winSize) gCount++;
    lastGpuMs = ms;
  }

  // Track tab hide/show so the first rAF after returning from background is counted as a pauseGap, not a hitch
  let wasHidden = false;
  const onVisibility = () => {
    if (typeof document !== 'undefined' && document.hidden) wasHidden = true;
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibility);
  }

  // Overlay DOM (optional, attached on demand)
  let overlayEl = null, overlayText = null, overlayCanvas = null, overlayCtx = null;
  let overlayVisible = false;
  let lastOverlayMs = 0;

  function ensureStyle() {
    if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
    const st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = OVERLAY_CSS;
    document.head.appendChild(st);
  }

  function attachOverlay(container) {
    if (typeof document === 'undefined' || !container) return;
    if (overlayEl) {
      if (overlayEl.parentNode !== container) container.appendChild(overlayEl);
      return;
    }
    ensureStyle();
    overlayEl = document.createElement('div');
    overlayEl.className = 'dp-perf';
    overlayText = document.createElement('div');
    overlayCanvas = document.createElement('canvas');
    overlayCanvas.width = 216;
    overlayCanvas.height = 36;
    overlayCtx = overlayCanvas.getContext('2d');
    overlayEl.appendChild(overlayText);
    overlayEl.appendChild(overlayCanvas);
    overlayEl.style.display = overlayVisible ? 'block' : 'none';
    container.appendChild(overlayEl);
  }

  function setOverlay(on) {
    overlayVisible = !!on;
    if (overlayEl) overlayEl.style.display = overlayVisible ? 'block' : 'none';
  }

  function drawSparkline() {
    if (!overlayCtx || fCount === 0) return;
    const ctx = overlayCtx, W = 216, H = 36, maxMs = 45;
    ctx.clearRect(0, 0, W, H);
    // Reference lines: 16.67ms (60fps) and 33.33ms (30fps)
    const y60 = Math.round(H - (16.67 / maxMs) * H) + 0.5;
    const y30 = Math.round(H - (33.33 / maxMs) * H) + 0.5;
    ctx.strokeStyle = 'rgba(48,209,88,0.35)';
    ctx.beginPath(); ctx.moveTo(0, y60); ctx.lineTo(W, y60); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,214,10,0.35)';
    ctx.beginPath(); ctx.moveTo(0, y30); ctx.lineTo(W, y30); ctx.stroke();

    const n = Math.min(fCount, 108);
    const start = (fHead - n + winSize) % winSize;
    for (let i = 0; i < n; i++) {
      const ms = frameBuf[(start + i) % winSize];
      const h = Math.max(1, Math.min(H, (ms / maxMs) * H));
      ctx.fillStyle = ms > 33.4 ? '#ff453a' : ms > 20 ? '#ffd60a' : '#30d158';
      ctx.fillRect(i * 2, H - h, 1.6, h);
    }
  }

  function refreshOverlay(now) {
    if (!overlayVisible || !overlayText || now - lastOverlayMs < 250) return;
    lastOverlayMs = now;
    const s = snapshot();
    const gStr = s.gpuMs.supported && s.gpuMs.samples > 0 ? `${s.gpuMs.p50}/${s.gpuMs.p95}` : 'n/a';
    const govScale = s.governor ? (s.governor.renderScale ?? s.governor.scale ?? 1) : 1;
    const govStr = s.governor ? `s=${govScale.toFixed(2)} ${s.governor.shedLevel > 0 ? 'shed' + s.governor.shedLevel : 'full'}` : 'off';
    overlayText.textContent =
      `${s.fps.avg} fps (p50 ${s.frameMs.p50} p95 ${s.frameMs.p95} p99 ${s.frameMs.p99})\n` +
      `cpu ${s.cpuMs.p50}ms  gpu ${gStr}ms  [${s.bound}]\n` +
      `${s.render.calls} calls  ${Math.round(s.render.triangles / 1000)}k tris  ${s.render.programs} prog\n` +
      `${s.tier} @${s.render.pixelRatio}x ${s.render.drawSize[0]}x${s.render.drawSize[1]}\n` +
      `gov ${govStr}  tex ${s.render.textures} geo ${s.render.geometries}`;
    drawSparkline();
  }

  function pushHitch(entry) {
    if (worstHitches.length < MAX_HITCHES) {
      worstHitches.push(entry);
      worstHitches.sort((a, b) => b.ms - a.ms);
    } else if (entry.ms > worstHitches[MAX_HITCHES - 1].ms) {
      worstHitches[MAX_HITCHES - 1] = entry;
      worstHitches.sort((a, b) => b.ms - a.ms);
    }
  }

  function beginFrame(now = performance.now()) {
    cpuStart = performance.now();
    updateMsCur = 0;
    if (gpuTimer) gpuTimer.poll(onGpuSample);
    if (lastRafNow > 0) {
      lastFrameMs = now - lastRafNow;
    }
    lastRafNow = now;
  }

  function markUpdateEnd() {
    updateMsCur = performance.now() - cpuStart;
  }

  function beginGpu() {
    if (gpuTimer) gpuTimer.begin();
  }

  function endGpu() {
    if (gpuTimer) gpuTimer.end();
  }

  function endFrame(meta = null) {
    const now = performance.now();
    lastCpuMs = now - cpuStart;
    const paused = !!(meta && meta.paused);
    const hiddenResume = wasHidden;
    if (wasHidden && !(typeof document !== 'undefined' && document.hidden)) wasHidden = false;
    const gap = lastFrameMs > 250 && (paused || hiddenResume || totalFrames === 0);

    if (meta) {
      if (meta.calls != null) lastMeta.calls = meta.calls;
      if (meta.triangles != null) lastMeta.triangles = meta.triangles;
      if (meta.quality != null) lastMeta.quality = meta.quality;
      if (meta.renderScale != null) lastMeta.renderScale = meta.renderScale;
      if (meta.pixelRatio != null) lastMeta.pixelRatio = meta.pixelRatio;
      if (meta.size) { lastMeta.size[0] = meta.size[0]; lastMeta.size[1] = meta.size[1]; }
      if (meta.camera != null) lastMeta.camera = meta.camera;
      if (meta.worldTime != null) lastMeta.worldTime = meta.worldTime;
      if (meta.lods) {
        lastMeta.lods[0] = meta.lods[0] || 0;
        lastMeta.lods[1] = meta.lods[1] || 0;
        lastMeta.lods[2] = meta.lods[2] || 0;
        lastMeta.lods[3] = meta.lods[3] || 0;
      }
    }
    if (renderer) {
      const m = renderer.info.memory;
      lastMeta.geometries = m.geometries;
      lastMeta.textures = m.textures;
      lastMeta.programs = renderer.info.programs ? renderer.info.programs.length : 0;
      if (meta == null || meta.calls == null) lastMeta.calls = renderer.info.render.calls;
      if (meta == null || meta.triangles == null) lastMeta.triangles = renderer.info.render.triangles;
      const d = renderer.domElement;
      if (d) { lastMeta.drawSize[0] = d.width; lastMeta.drawSize[1] = d.height; }
    }

    if (gap) {
      pauseGaps++;
    } else if (totalFrames > 0 && !paused) {
      frameBuf[fHead] = lastFrameMs;
      cpuBuf[fHead] = lastCpuMs;
      updateBuf[fHead] = updateMsCur;
      fHead = (fHead + 1) % winSize;
      if (fCount < winSize) fCount++;
      if (lastFrameMs > 33.4) over33++;
      if (lastFrameMs > 50.0) over50++;
      if (lastFrameMs > 100.0) over100++;
      if (lastFrameMs >= hitchMs) {
        pushHitch({
          frame: totalFrames,
          t: round(lastMeta.worldTime, 2),
          ms: round(lastFrameMs, 2),
          cpuMs: round(lastCpuMs, 2),
          gpuMs: lastGpuMs != null ? round(lastGpuMs, 2) : null,
          calls: lastMeta.calls,
          tris: lastMeta.triangles,
          cam: lastMeta.camera,
        });
      }
    }
    totalFrames++;
    refreshOverlay(now);
  }

  function classifyBound(fStat, cStat, gStat) {
    if (fStat.samples < 10) return 'warming';
    const hasGpu = gStat.supported && gStat.samples >= 5;
    if (hasGpu) {
      if (gStat.p50 > 13.5 && gStat.p50 >= cStat.p50 * 1.15) return 'gpu';
      if (cStat.p50 > 12.0 && cStat.p50 > gStat.p50 * 1.15) return 'cpu';
      if (fStat.p50 >= 15.5 && fStat.p50 <= 17.5 && gStat.p50 < 12.5 && cStat.p50 < 12.0) return 'vsync';
      return gStat.p50 >= cStat.p50 ? 'gpu' : 'cpu';
    }
    if (cStat.p50 > 12.5) return 'cpu';
    if (fStat.p50 > 19.0 && cStat.p50 < 9.0) return 'gpu';
    if (fStat.p50 >= 15.5 && fStat.p50 <= 17.5) return 'vsync';
    return 'unknown';
  }

  function snapshot() {
    const fStat = percentiles(frameBuf, fCount, scratch);
    const cStat = percentiles(cpuBuf, fCount, scratch);
    const uStat = percentiles(updateBuf, fCount, scratch);
    const gRaw = percentiles(gpuBuf, gCount, scratch);
    const gStat = {
      supported: !!(gpuTimer && gpuTimer.supported),
      ...gRaw,
      disjointCount: gpuTimer ? gpuTimer.disjointCount : 0,
    };
    const bound = classifyBound(fStat, cStat, gStat);
    const govState = governor && typeof governor.state === 'function' ? governor.state() : null;

    return {
      fps: {
        avg: fStat.mean > 0 ? Math.round(1000 / fStat.mean) : 0,
        p50: fStat.p50 > 0 ? Math.round(1000 / fStat.p50) : 0,
        instant: lastFrameMs > 0 ? Math.round(1000 / lastFrameMs) : 0,
      },
      frameMs: fStat,
      cpuMs: cStat,
      updateMs: uStat,
      gpuMs: gStat,
      bound,
      totalFrames,
      hitches: {
        over33ms: over33,
        over50ms: over50,
        over100ms: over100,
        pauseGaps,
        worst: worstHitches.slice(0, 12),
      },
      render: {
        calls: lastMeta.calls,
        triangles: lastMeta.triangles,
        programs: lastMeta.programs,
        textures: lastMeta.textures,
        geometries: lastMeta.geometries,
        pixelRatio: round(lastMeta.pixelRatio, 3),
        renderScale: round(lastMeta.renderScale, 3),
        cssSize: [lastMeta.size[0], lastMeta.size[1]],
        drawSize: [lastMeta.drawSize[0], lastMeta.drawSize[1]],
        lods: lastMeta.lods.slice(),
        camera: lastMeta.camera,
      },
      tier: lastMeta.quality,
      gpu: gpuProfile ? {
        renderer: gpuProfile.renderer,
        tier: gpuProfile.tier,
        detectedTier: gpuProfile.detectedTier,
        auto: gpuProfile.auto,
        source: gpuProfile.source,
        benchMs: gpuProfile.bench ? gpuProfile.bench.ms : null,
        benchScore: gpuProfile.bench ? gpuProfile.bench.score : null,
      } : null,
      governor: govState,
      budget: budgetFn ? budgetFn() : null,
      load: { totalMs: loadTotalMs, stages: { ...loadStages } },
    };
  }

  function reset() {
    fHead = 0; fCount = 0;
    gHead = 0; gCount = 0;
    totalFrames = 0;
    lastRafNow = 0;
    over33 = 0; over50 = 0; over100 = 0; pauseGaps = 0;
    worstHitches.length = 0;
  }

  function recordLoadStage(name, ms) {
    loadStages[name] = round(ms, 1);
  }

  function setLoadTotal(ms) {
    loadTotalMs = round(ms, 1);
  }

  if (opts.overlayContainer) attachOverlay(opts.overlayContainer);
  if (opts.showOverlay) setOverlay(true);

  const meter = {
    beginFrame,
    markUpdateEnd,
    beginGpu,
    endGpu,
    endFrame,
    snapshot,
    reset,
    attachOverlay,
    setOverlay,
    toggleOverlay() { setOverlay(!overlayVisible); return overlayVisible; },
    setGpuProfile(p) { gpuProfile = p; if (p && p.tier) lastMeta.quality = p.tier; },
    setGovernor(g) { governor = g; },
    setBudgetFn(fn) { budgetFn = fn; },
    recordLoadStage,
    setLoadTotal,
    get lastFrameMs() { return lastFrameMs; },
    get lastCpuMs() { return lastCpuMs; },
    get lastGpuMs() { return lastGpuMs; },
    get gpuTimerSupported() { return !!(gpuTimer && gpuTimer.supported); },
    dispose() {
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
      if (gpuTimer) gpuTimer.dispose();
      if (overlayEl && overlayEl.parentNode) overlayEl.parentNode.removeChild(overlayEl);
      overlayEl = overlayText = overlayCanvas = overlayCtx = null;
      if (typeof window !== 'undefined' && window.__perf === perfFn) delete window.__perf;
    },
  };

  const perfFn = () => meter.snapshot();
  if (typeof window !== 'undefined' && opts.exposeGlobal !== false) {
    window.__perf = perfFn;
  }
  return meter;
}

export default { createPerfMeter };
