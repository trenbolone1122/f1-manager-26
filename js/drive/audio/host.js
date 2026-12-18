// Web Audio AudioWorklet host for the F1 drive synthesis engine.
// Supports both live AudioContext and OfflineAudioContext (for automated WAV verification),
// with zero per-frame allocations on the main thread and graceful ScriptProcessor-free
// failure detection so the caller can fall back to pre-rendered loops when worklets are unavailable.

import { createDsp, workletSource } from './dsp/index.js';

const PROCESSOR_NAME = 'f1-drive-synth';
const _dspMeta = createDsp();
export const P = _dspMeta.P;
export const EV = _dspMeta.EV;
export const CAMERA = _dspMeta.CAMERA;
export const SURFACE = _dspMeta.SURFACE;
export const cameraCode = _dspMeta.cameraCode;
export const surfaceCode = _dspMeta.surfaceCode;

/**
 * Create a Worklet host. Call `start({ context? })` from a user gesture (or pass an
 * OfflineAudioContext directly). Returns `true` when the AudioWorklet graph is live,
 * or `false` if AudioWorklet is unsupported or fails to load (never uses ScriptProcessorNode).
 */
export function createAudioHost(opts = {}) {
  const seed = opts.seed || 2026;
  const extraModules = opts.extraModules || [];

  let ctx = null;
  let ownCtx = false;
  let node = null;
  let gain = null;
  let blobUrl = null;
  let live = false;
  let starting = null;
  let failed = false;
  let meter = { peak: 0, rms: 0, clipped: 0, compDb: 0, limGain: 1, cpuUs: 0 };
  let syncSeq = 0;
  const syncWaiters = new Map();

  // Pre-allocated control buffer and message envelopes (zero per-frame GC).
  const ctl = new Float32Array(P.SIZE);
  ctl[P.RPM] = 4000;
  ctl[P.WIND_MUL] = 1;
  ctl[P.VOL_MASTER] = 0.85;
  ctl[P.VOL_ENGINE] = 1.0;
  ctl[P.VOL_SFX] = 1.0;
  ctl[P.VOL_CROWD] = 0.8;
  const stateMsg = { t: 'state', v: ctl };
  const evMsg = { t: 'ev', c: 0, a: 0, b: 0, x: 0, y: 0 };
  const resetMsg = { t: 'reset' };

  function supportsWorklet(targetCtx) {
    const AC = typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : null;
    if (targetCtx) {
      return !!(targetCtx.audioWorklet && typeof targetCtx.audioWorklet.addModule === 'function' && typeof AudioWorkletNode !== 'undefined');
    }
    return !!(AC && typeof AudioWorkletNode !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined' && URL.createObjectURL);
  }

  async function start(options = {}) {
    if (live) {
      if (ctx && ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        try { await ctx.resume(); } catch (_) {}
      }
      return true;
    }
    if (failed) return false;
    if (starting) return starting;

    starting = (async () => {
      try {
        const providedCtx = options.context || null;
        if (!supportsWorklet(providedCtx)) {
          failed = true;
          return false;
        }
        if (providedCtx) {
          ctx = providedCtx;
          ownCtx = false;
        } else {
          const AC = window.AudioContext || window.webkitAudioContext;
          ctx = new AC({ latencyHint: 'interactive' });
          ownCtx = true;
        }
        if (!ctx.audioWorklet || typeof ctx.audioWorklet.addModule !== 'function') {
          failed = true;
          return false;
        }

        const src = workletSource(extraModules, PROCESSOR_NAME);
        const blob = new Blob([src], { type: 'application/javascript' });
        blobUrl = URL.createObjectURL(blob);
        await ctx.audioWorklet.addModule(blobUrl);

        node = new AudioWorkletNode(ctx, PROCESSOR_NAME, {
          numberOfInputs: 0,
          numberOfOutputs: 1,
          outputChannelCount: [2],
          processorOptions: { seed },
        });
        node.port.onmessage = (e) => {
          const d = e.data;
          if (!d) return;
          if (d.t === 'meter' || d.t === 'stats') {
            if (d.v) {
              meter.peak = d.v.peak || 0;
              meter.rms = d.v.rms || 0;
              meter.clipped = d.v.clipped || 0;
              meter.compDb = d.v.compDb || 0;
              meter.limGain = d.v.limGain != null ? d.v.limGain : 1;
            }
            if (d.cpuUs != null) meter.cpuUs = d.cpuUs;
          } else if (d.t === 'sync') {
            const resolve = syncWaiters.get(d.id);
            if (resolve) {
              syncWaiters.delete(d.id);
              resolve();
            }
          }
        };

        gain = ctx.createGain();
        gain.gain.value = 1;
        node.connect(gain);
        gain.connect(ctx.destination);

        if (ownCtx && ctx.state === 'suspended') {
          try { ctx.resume().catch(() => {}); } catch (_) {}
        }

        live = true;
        node.port.postMessage(stateMsg);
        return true;
      } catch (err) {
        console.warn('[drive-audio] AudioWorklet unavailable, falling back:', err);
        failed = true;
        live = false;
        if (blobUrl) { try { URL.revokeObjectURL(blobUrl); } catch (_) {} blobUrl = null; }
        return false;
      } finally {
        starting = null;
      }
    })();

    return starting;
  }

  function pushState() {
    if (!live || !node) return;
    node.port.postMessage(stateMsg);
  }

  function sendEvent(code, a = 0, b = 0, x = 0, y = 0) {
    if (!live || !node) return;
    evMsg.c = code | 0;
    evMsg.a = a;
    evMsg.b = b;
    evMsg.x = x;
    evMsg.y = y;
    node.port.postMessage(evMsg);
  }

  function reset() {
    if (!live || !node) return;
    node.port.postMessage(resetMsg);
  }

  /** Wait for all previously posted state/event messages to be processed by the worklet (used in OfflineAudioContext). */
  function sync() {
    if (!live || !node) return Promise.resolve();
    const id = ++syncSeq;
    return new Promise((resolve) => {
      syncWaiters.set(id, resolve);
      node.port.postMessage({ t: 'sync', id });
    });
  }

  async function suspend() {
    if (ownCtx && ctx && ctx.state === 'running') {
      try { await ctx.suspend(); } catch (_) {}
    }
  }

  async function resume() {
    if (ownCtx && ctx && ctx.state === 'suspended') {
      try { await ctx.resume(); } catch (_) {}
    }
  }

  function dispose() {
    live = false;
    if (node) { try { node.disconnect(); } catch (_) {} node = null; }
    if (gain) { try { gain.disconnect(); } catch (_) {} gain = null; }
    if (blobUrl) { try { URL.revokeObjectURL(blobUrl); } catch (_) {} blobUrl = null; }
    if (ownCtx && ctx) { try { ctx.close(); } catch (_) {} }
    ctx = null;
    ownCtx = false;
  }

  return {
    ctl,
    start,
    pushState,
    sendEvent,
    reset,
    sync,
    suspend,
    resume,
    dispose,
    get live() { return live; },
    get failed() { return failed; },
    get context() { return ctx; },
    get sampleRate() { return ctx ? ctx.sampleRate : 48000; },
    get meter() { return meter; },
  };
}
