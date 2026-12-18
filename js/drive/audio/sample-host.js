// Drive audio made of real recordings.
//
// Same contract as host.js (a control vector written once per frame plus one-shot events), so index.js drives
// either one with the same code. This host plays the recordings of assets/audio/pack-drive.js on Web Audio nodes:
// engine loops recorded on a dyno at fixed revs with and without load, tyre, surface, wind and weather loops, and
// one-shots for gearshifts, impacts, the pit stop and the start lights. Sources and licences (all CC0):
// assets/audio/CREDITS.md. Engine coloration and shift envelopes are shared with the broadcast mix.

import { retryImport } from '../../retry-import.js';
import { defineSchema } from './dsp/schema.js';
import { RPM_IDLE } from './engine.js';
import { createRecordedEngine, bankRate, micCutoff } from './recorded-engine.js';
import { decodeSamplePack } from './sample-pack.js';

const K = {};
defineSchema(K);
export const P = K.P;
export const EV = K.EV;
export const CAMERA = K.CAMERA;
export const SURFACE = K.SURFACE;
export const cameraCode = K.cameraCode;
export const surfaceCode = K.surfaceCode;

const MAX_SHOTS = 28;

// Mix level of each family. Loops and one-shots are levelled when the pack is built, so these are the balance.
const LV = {
  opp: 0.75, pack: 0.28,
  wind: 0.34, road: 0.2, scrub: 0.22, squeal: 0.12, kerb: 0.42, grass: 0.4, gravel: 0.7, scrape: 0.45,
  rain: 0.3, spray: 0.3, crowdBed: 0.32, crowd: 0.5,
  shift: 0.42, light: 0.28, lightsOut: 0.3, thump: 0.62, crunch: 0.44, thud: 0.5, scrapeHit: 0.42, kerbHit: 0.42, bottom: 0.3,
  aero: 0.2, overtake: 0.26, radio: 0.24, chime: 0.3, pitLimiter: 0.26, wheelgun: 0.38, air: 0.3, splash: 0.4, thunder: 0.8,
};

const LOOPS = ['wind', 'road', 'scrub', 'squeal', 'kerb', 'grass', 'gravel', 'scrape', 'rain', 'spray', 'crowd_bed'];
const PANNED = { scrape: 1, spray: 1, crowd_bed: 1 };

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const sat = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const rnd = (a, b) => a + Math.random() * (b - a);

export function createSampleHost() {
  let ctx = null, ownCtx = false, live = false, failed = false, starting = null;
  let G = null;                         // graph
  let ready = false, loading = null;    // pack state
  let buffers = new Map();
  let engineMeta = null;
  let session = null;                   // running loop sources, null between sessions
  const shots = new Set();
  const pickCache = {}, pickLast = {};
  const st = { crowdT: -99, radioT: -99, serial: new Float32Array(K.P.OPP_VOICES).fill(-1) };
  const meter = { peak: 0, rms: 0, clipped: 0, compDb: 0, limGain: 1, cpuUs: 0 };

  const ctl = new Float32Array(P.SIZE);
  ctl[P.RPM] = RPM_IDLE;
  ctl[P.WIND_MUL] = 1;
  ctl[P.VOL_MASTER] = 0.85;
  ctl[P.VOL_ENGINE] = 1.0;
  ctl[P.VOL_SFX] = 1.0;
  ctl[P.VOL_CROWD] = 0.8;

  // ---------------------------------------------------------------- smoothed parameters
  // One automation event per real change: a parameter is only rescheduled when its target moves by more than eps.
  const mk = (param, tc, eps) => ({ param, tc, eps: eps || 0.0015, last: NaN });
  function sp(p, v, tc) {
    if (!p || !(v === v)) return;
    if (Math.abs(v - p.last) < p.eps) return;
    p.last = v;
    try { p.param.setTargetAtTime(v, ctx.currentTime, tc || p.tc); } catch (_) { /* ignore */ }
  }
  function hold(p, v) {
    if (!p) return;
    p.last = v;
    try { p.param.cancelScheduledValues(0); p.param.setValueAtTime(v, ctx.currentTime); } catch (_) { /* ignore */ }
  }

  // ---------------------------------------------------------------- pack
  function loadPack() {
    if (loading) return loading;
    loading = (async () => {
      try {
        const mod = await retryImport('../../../assets/audio/pack-drive.js', import.meta.url);
        const data = mod.default || mod, meta = data._meta || {};
        buffers = await decodeSamplePack(data, ctx);
        engineMeta = meta.engine || null;
        ready = !!(engineMeta && buffers.has(engineMeta.on[0].key));
      } catch (e) { console.warn('[drive-audio] sound pack failed to load:', e); ready = false; }
      return ready;
    })();
    return loading;
  }

  // ---------------------------------------------------------------- graph
  function echo() {
    // Decaying noise as the impulse response of a hard-walled space. This is the one computed signal in the mix.
    const sr = ctx.sampleRate, n = Math.floor(sr * 1.3), buf = ctx.createBuffer(2, n, sr);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c); let lp = 0;
      for (let i = 0; i < n; i++) { const t = i / sr; lp += ((Math.random() * 2 - 1) - lp) * 0.35; d[i] = lp * Math.exp(-t * 5.2) * (t < 0.012 ? t / 0.012 : 1); }
    }
    return buf;
  }
  function buildGraph() {
    const c = ctx, g = {};
    const gain = (v) => { const x = c.createGain(); x.gain.value = v; return x; };
    const pan = () => (c.createStereoPanner ? c.createStereoPanner() : c.createGain());
    g.gate = gain(0); g.gate.connect(c.destination);
    g.comp = c.createDynamicsCompressor();
    g.comp.threshold.value = -9; g.comp.knee.value = 6; g.comp.ratio.value = 8; g.comp.attack.value = 0.004; g.comp.release.value = 0.16;
    // Safety stage after the compressor: straight below 0.7, then a smooth knee that cannot pass 0.99, so a
    // thunderclap on top of a full mix never reaches the output as digital clipping.
    g.safe = c.createWaveShaper(); g.safeIn = gain(0.5);
    { const N = 2049, k = new Float32Array(N);
      for (let i = 0; i < N; i++) { const x = (i / (N - 1) * 2 - 1) * 2, a = Math.abs(x); k[i] = Math.sign(x) * (a <= 0.7 ? a : 0.7 + 0.29 * Math.tanh((a - 0.7) / 0.29)); }
      g.safe.curve = k; }
    g.comp.connect(g.safeIn); g.safeIn.connect(g.safe); g.safe.connect(g.gate);
    g.master = gain(ctl[P.VOL_MASTER]); g.master.connect(g.comp);
    g.engine = gain(ctl[P.VOL_ENGINE]); g.sfx = gain(ctl[P.VOL_SFX]); g.crowd = gain(ctl[P.VOL_CROWD]); g.ui = gain(ctl[P.VOL_SFX]);
    g.duck = gain(1);                               // the engine steps back under a radio message
    g.engine.connect(g.duck); g.duck.connect(g.master); g.sfx.connect(g.master); g.crowd.connect(g.master); g.ui.connect(g.master);
    g.send = gain(0); g.verb = c.createConvolver(); g.verb.buffer = echo(); g.verbOut = gain(0.9);
    g.duck.connect(g.send); g.sfx.connect(g.send); g.send.connect(g.verb); g.verb.connect(g.verbOut); g.verbOut.connect(g.master);

    // other cars
    g.opp = [];
    for (let i = 0; i <= P.OPP_VOICES; i++) {       // the last voice is the far pack
      const v = {};
      v.gA = gain(0); v.gB = gain(0);
      v.lp = c.createBiquadFilter(); v.lp.type = 'lowpass'; v.lp.frequency.value = 2000; v.lp.Q.value = 0.4;
      v.g = gain(0); v.pn = pan();
      v.gA.connect(v.lp); v.gB.connect(v.lp); v.lp.connect(v.g); v.g.connect(v.pn); v.pn.connect(g.engine);
      v.p = { gA: mk(v.gA.gain, 0.03), gB: mk(v.gB.gain, 0.03), lp: mk(v.lp.frequency, 0.08, 5), g: mk(v.g.gain, 0.07, 0.0005), pan: v.pn.pan ? mk(v.pn.pan, 0.07, 0.003) : null };
      g.opp.push(v);
    }

    // tyres, surfaces, air, weather, grandstands
    g.env = {};
    for (const k of LOOPS) {
      const v = { g: gain(0), pn: PANNED[k] ? pan() : null };
      const bus = k === 'crowd_bed' ? g.crowd : g.sfx;
      if (v.pn) { v.g.connect(v.pn); v.pn.connect(bus); } else v.g.connect(bus);
      v.p = { g: mk(v.g.gain, k === 'rain' ? 0.5 : 0.06, 0.0005), pan: v.pn && v.pn.pan ? mk(v.pn.pan, 0.1, 0.004) : null };
      g.env[k] = v;
    }
    g.p = {
      master: mk(g.master.gain, 0.05), engine: mk(g.engine.gain, 0.05), sfx: mk(g.sfx.gain, 0.05), ui: mk(g.ui.gain, 0.05), crowd: mk(g.crowd.gain, 0.05),
      gate: mk(g.gate.gain, 0.04), send: mk(g.send.gain, 0.25, 0.003), duck: mk(g.duck.gain, 0.08),
    };
    G = g;
  }

  // ---------------------------------------------------------------- session loops
  function loopSource(key, dest) {
    const buf = buffers.get(key); if (!buf) return null;
    const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
    src.connect(dest); src.start(ctx.currentTime, Math.random() * buf.duration * 0.9);
    return src;
  }
  function rateOf(src, tc) { return src ? mk(src.playbackRate, tc, 0.0004) : null; }
  function startSession() {
    const M = engineMeta;
    const s = { engine: createRecordedEngine(ctx, G.engine, M, loopSource), voice: {}, opp: [], env: {} };
    // other cars use the far microphone of the same engine when the pack has it
    const anch = M.opp && M.opp.length === 2 && buffers.has(M.opp[0].key) && buffers.has(M.opp[1].key) ? M.opp : [M.on[0], M.on[M.on.length - 1]];
    s.anch = anch;
    for (const v of G.opp) {
      const a = loopSource(anch[0].key, v.gA), b = loopSource(anch[1].key, v.gB);
      s.opp.push({ a, b, ra: rateOf(a, 0.05), rb: rateOf(b, 0.05) });
    }
    for (const k of LOOPS) { const src = loopSource(k, G.env[k].g); s.env[k] = { src, r: rateOf(src, 0.08) }; }
    session = s; st.serial.fill(-1);
  }
  function stopSession() {
    const s = session; if (!s) return; session = null;
    const t = ctx.currentTime + 0.25;
    const kill = (src) => { if (!src) return; try { src.stop(t); } catch (_) { /* ignore */ } src.onended = () => { try { src.disconnect(); } catch (_) { /* ignore */ } }; };
    s.engine.stop();
    for (const o of s.opp) { kill(o.a); kill(o.b); }
    for (const k of LOOPS) kill(s.env[k].src);
    for (const v of G.opp) sp(v.p.g, 0, 0.03);
    for (const k of LOOPS) sp(G.env[k].p.g, 0, 0.03);
    for (const v of shots) { try { v.g.gain.setTargetAtTime(0, ctx.currentTime, 0.02); v.src.stop(t); } catch (_) { /* ignore */ } }
  }

  // ---------------------------------------------------------------- one-shots
  function pick(base) {
    if (buffers.has(base)) return base;
    let list = pickCache[base];
    if (!list) { list = pickCache[base] = []; for (const k of buffers.keys()) if (k.startsWith(base + '_') && k.length === base.length + 2) list.push(k); }
    if (!list.length) return null;
    let i = Math.floor(Math.random() * list.length);
    if (list.length > 1 && list[i] === pickLast[base]) i = (i + 1) % list.length;
    pickLast[base] = list[i];
    return list[i];
  }
  function shot(base, o) {
    if (!ready || !G) return null;
    const key = pick(base); if (!key) return null;
    o = o || {};
    if (shots.size >= MAX_SHOTS) return null;
    try {
      const t = ctx.currentTime + Math.max(0, o.delay || 0);
      const src = ctx.createBufferSource(); src.buffer = buffers.get(key); src.playbackRate.value = clamp(o.rate || 1, 0.25, 4);
      const g = ctx.createGain(); g.gain.value = clamp(o.gain == null ? 1 : o.gain, 0, 2);
      let tail = g, lp = null, pn = null;
      src.connect(g);
      if (o.lp) { lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = o.lp; lp.Q.value = 0.5; tail.connect(lp); tail = lp; }
      if (o.pan && ctx.createStereoPanner) { pn = ctx.createStereoPanner(); pn.pan.value = clamp(o.pan, -1, 1); tail.connect(pn); tail = pn; }
      tail.connect(o.bus || G.sfx);
      const v = { src, g };
      src.onended = () => { try { src.disconnect(); g.disconnect(); if (lp) lp.disconnect(); if (pn) pn.disconnect(); } catch (_) { /* ignore */ } shots.delete(v); };
      shots.add(v);
      src.start(t);
      return v;
    } catch (_) { return null; }
  }

  function collision(str, pan, mat, debris) {
    const s = sat(str);
    if (mat === 2) { shot('scrape_hit', { gain: LV.scrapeHit * (0.3 + 0.7 * s), rate: rnd(0.9, 1.15), pan }); return; }
    if (mat === 5) { shot('crunch', { gain: LV.crunch * 0.55 * (0.4 + 0.6 * s), rate: rnd(1.2, 1.4), pan }); return; }   // foam board, sign
    if (mat === 4) {                                                                                                  // tyre wall, plastic barrier
      shot('thud', { gain: LV.thud * (0.45 + 0.55 * s), rate: rnd(0.7, 0.85), pan });
      if (s > 0.5) shot('crunch', { gain: LV.crunch * (s - 0.3), rate: rnd(0.85, 1), pan, delay: 0.015 });
    } else if (mat === 1) {                                                                                           // another car
      shot('crunch', { gain: LV.crunch * (0.35 + 0.65 * s), rate: rnd(0.9, 1.12), pan });
      shot('thump', { gain: LV.thump * 0.6 * (0.25 + 0.75 * s), rate: rnd(1.0, 1.2), pan, delay: 0.008 });
    } else {                                                                                                          // concrete, steel
      shot('thump', { gain: LV.thump * (0.25 + 0.75 * s), rate: rnd(0.9, 1.1) * (1.15 - 0.3 * s), pan });
      if (s > 0.3) shot('crunch', { gain: LV.crunch * sat((s - 0.3) / 0.6 + 0.2), rate: rnd(0.9, 1.12), pan, delay: 0.012 });
      if (mat === 3) shot('scrape_hit', { gain: LV.scrapeHit * 0.6 * s, rate: rnd(0.8, 0.95), pan, delay: 0.02 });
    }
    if (debris > 0.3) shot('crunch', { gain: LV.crunch * 0.7 * sat(debris), rate: rnd(1.05, 1.3), pan: clamp(pan + rnd(-0.3, 0.3), -1, 1), delay: rnd(0.06, 0.14) });
  }

  function shift(dir, rn, load) {
    if (!session.engine.shift(dir, load)) return;
    if (dir > 0) {
      shot('shift_up', { gain: LV.shift * (0.45 + 0.55 * rn) * (0.4 + 0.6 * load), rate: rnd(0.94, 1.07), bus: G.engine, delay: 0.012 });
    } else {
      shot('shift_dn', { gain: LV.shift * 0.8 * (0.5 + 0.5 * rn), rate: rnd(0.92, 1.08) * (0.85 + 0.3 * rn), bus: G.engine });
    }
  }

  function sendEvent(code, a = 0, b = 0, x = 0, y = 0) {
    if (!live || !ready || !G || !session) return;
    switch (code | 0) {
      case EV.SHIFT: shift(a, sat(b), sat(x)); break;
      case EV.LIGHT: shot(b ? 'lights_out' : 'light', { gain: (b ? LV.lightsOut : LV.light) * a, bus: G.ui }); break;
      case EV.COLLISION: collision(a, b, x | 0, y); break;
      case EV.KERB_HIT: shot('kerb_hit', { gain: LV.kerbHit * (0.4 + 0.6 * sat(a)), rate: rnd(0.9, 1.12), pan: b }); break;
      case EV.SUSP_THUMP: shot('thud', { gain: LV.thud * (0.3 + 0.7 * sat(a)), rate: rnd(0.9, 1.15), pan: b }); break;
      case EV.BOTTOM: shot('bottom', { gain: LV.bottom * (0.4 + 0.6 * sat(a)), rate: rnd(0.9, 1.12) }); break;
      case EV.AERO: shot(a ? 'aero_open' : 'aero_close', { gain: LV.aero * (b || 1) }); break;
      case EV.OVERTAKE_ON: shot('overtake_on', { gain: LV.overtake * (a || 1), bus: G.ui }); break;
      case EV.RADIO: {
        const t = ctx.currentTime, d = clamp(b || 1.4, 0.4, 4);
        if (t - st.radioT > 0.3) { st.radioT = t; shot('radio', { gain: LV.radio * (a || 1), bus: G.ui }); }
        try { const p = G.duck.gain; p.cancelScheduledValues(t); p.setTargetAtTime(0.72, t, 0.06); p.setTargetAtTime(1, t + d, 0.25); } catch (_) { /* ignore */ }
        break;
      }
      case EV.THUNDER: {
        // a: distance in metres. Far thunder arrives later, quieter and duller.
        const near = sat(260 / Math.max(a, 40));
        shot('thunder', { gain: LV.thunder * sat(y || 1) * (0.2 + 0.8 * near), lp: 500 + 9000 * near, pan: b * 0.7, delay: Math.min(a / 343, 4), rate: rnd(0.92, 1.06) });
        break;
      }
      case EV.SPLASH: shot('splash', { gain: LV.splash * (0.35 + 0.65 * sat(a)), rate: rnd(0.85, 1.15), pan: b }); break;
      case EV.CROWD_CHEER: {
        const t = ctx.currentTime; if (t - st.crowdT < 3.2 || a < 0.06) break; st.crowdT = t;
        shot(a > 0.55 ? 'crowd_big' : 'crowd_small', { gain: LV.crowd * (0.35 + 0.65 * sat(a)), rate: rnd(0.97, 1.03), pan: b * 0.6, bus: G.crowd });
        break;
      }
      case EV.WHEEL_GUN: shot('wheelgun', { gain: LV.wheelgun * (a || 1), rate: clamp((y || 1) * rnd(0.97, 1.03), 0.6, 1.6), pan: b }); break;
      case EV.CHIME: {
        const k = a | 0;
        shot(k === 0 ? 'fastest_lap' : k === 1 ? 'chequered' : k === 2 ? 'penalty' : 'pit_limiter', { gain: (k === 3 ? LV.pitLimiter : LV.chime) * (b || 1), bus: G.ui });
        break;
      }
      case EV.PIT_ACTION: {
        const k = a | 0, g = b || 1;
        if (k === 0) { shot('air', { gain: LV.air * g, rate: 1.25, pan: x }); shot('thud', { gain: LV.thud * 0.5 * g, rate: 1.2, pan: x, delay: 0.05 }); }       // jacks lift the car
        else if (k === 1 && y) shot('thud', { gain: LV.thud * g, rate: 0.72, pan: x });                                                                 // the car drops onto its tyres
        else if (k === 1) { shot('shift_dn', { gain: LV.shift * g, rate: 0.8, pan: x }); shot('air', { gain: LV.air * 0.6 * g, rate: 1.6, pan: x }); }     // jack release
        else if (k === 2) shot('thud', { gain: LV.thud * 0.7 * g, rate: rnd(1.1, 1.25), pan: x });                                                      // a tyre seated on its hub
        else if (k === 4) shot('radio_req', { gain: LV.radio * g, bus: G.ui });
        else if (k === 5) shot('radio_no', { gain: LV.radio * g, bus: G.ui });
        else if (k === 6) shot('radio_ok', { gain: LV.radio * g, bus: G.ui });
        break;
      }
      default: break;                                // gravel stones are in the gravel recording itself
    }
  }

  // ---------------------------------------------------------------- per-frame state
  // equal-power crossfade between two anchors spaced in log rpm; results in w2 (no allocation per frame)
  const w2 = [1, 0];
  function weights2(lo, hi, rpm) {
    const u = sat(Math.log(rpm / lo) / Math.log(hi / lo));
    w2[0] = Math.cos(u * Math.PI / 2); w2[1] = Math.sin(u * Math.PI / 2);
  }
  function pushState() {
    if (!live || !G) return;
    sp(G.p.master, ctl[P.VOL_MASTER]); sp(G.p.engine, ctl[P.VOL_ENGINE]); sp(G.p.sfx, ctl[P.VOL_SFX]); sp(G.p.ui, ctl[P.VOL_SFX]); sp(G.p.crowd, ctl[P.VOL_CROWD]);
    const active = ctl[P.ACTIVE] > 0.5, paused = ctl[P.PAUSED] > 0.5;
    sp(G.p.gate, active && !paused ? 1 : 0, paused ? 0.03 : 0.08);
    if (!ready) return;
    if (active && !session) startSession();
    else if (!active && session) { stopSession(); return; }
    if (!session) return;

    const s = session, cam = ctl[P.CAMERA] | 0, inside = cam !== CAMERA.CHASE;
    const speed = Math.max(0, ctl[P.SPEED]), moving = sat(speed / 6);
    const voice = s.voice;
    voice.rpm = ctl[P.RPM]; voice.throttle = ctl[P.THROTTLE];
    voice.limiter = ctl[P.PIT_LIMITER] > 0.5 ? 'pit' : ctl[P.REV_LIMITER] > 0.5;
    voice.overtake = ctl[P.OVERTAKE] > 0.5;
    voice.level = sat(ctl[P.ENGINE_LEVEL]) * (inside ? 1 : 0.9);
    voice.cutoff = micCutoff(cam === CAMERA.COCKPIT ? 'cockpit' : cam === CAMERA.NOSE ? 'nose' : inside ? 'tcam' : 'chase');
    s.engine.update(voice);

    // ---- other cars: six nearest, then the rest of the field as one distant voice
    const A = s.anch;
    for (let i = 0; i < P.OPP_VOICES; i++) {
      const o = P.OPPONENTS + i * P.OPP_STRIDE, v = G.opp[i], so = s.opp[i], g = ctl[o];
      if (!so.a || g < 0.003) { sp(v.p.g, 0); continue; }
      if (ctl[o + 7] !== st.serial[i]) { st.serial[i] = ctl[o + 7]; hold(v.p.g, 0); if (v.p.pan) hold(v.p.pan, ctl[o + 1] * 0.85); }   // a different car took this voice
      const rpm = clamp(ctl[o + 3] || 9000, 3000, 15500), r = rpm * (ctl[o + 2] || 1), behind = sat(ctl[o + 5]);
      weights2(A[0].rpm, A[1].rpm, rpm);
      sp(v.p.gA, w2[0]); sp(v.p.gB, w2[1]); sp(so.ra, bankRate(r, A[0].rpm)); sp(so.rb, bankRate(r, A[1].rpm));
      const near = 9 / (9 + Math.max(0, ctl[o + 4]));
      sp(v.p.lp, (900 + 7500 * Math.pow(near, 0.7)) * (1 - 0.45 * behind));
      sp(v.p.g, LV.opp * g * (0.55 + 0.45 * sat(ctl[o + 6])) * (1 - 0.25 * behind));
      if (v.p.pan) sp(v.p.pan, clamp(ctl[o + 1], -1, 1) * 0.85);
    }
    {
      const v = G.opp[P.OPP_VOICES], so = s.opp[P.OPP_VOICES], en = sat(ctl[P.PACK_ENERGY]);
      const rpm = clamp(ctl[P.PACK_RPM] || 9500, 3000, 15500), r = rpm * (ctl[P.PACK_DOPPLER] || 1);
      weights2(A[0].rpm, A[1].rpm, rpm);
      sp(v.p.gA, w2[0]); sp(v.p.gB, w2[1]); sp(so.ra, bankRate(r, A[0].rpm)); sp(so.rb, bankRate(r, A[1].rpm));
      sp(v.p.lp, 750); sp(v.p.g, LV.pack * en); if (v.p.pan) sp(v.p.pan, clamp(ctl[P.PACK_PAN], -1, 1) * 0.6);
    }

    // ---- air and road
    const E = G.env, R = s.env, q = speed / 90, surface = ctl[P.SURFACE] | 0;
    const loose = surface === SURFACE.GRASS || surface === SURFACE.GRAVEL;
    sp(E.wind.p.g, LV.wind * clamp(ctl[P.WIND_MUL], 0, 1.5) * Math.min(1.25, q * q) * (1 - 0.3 * sat(ctl[P.SLIPSTREAM])) * (inside ? 1 : 0.75));
    sp(R.wind.r, 0.85 + 0.35 * sat(speed / 95));
    sp(E.road.p.g, LV.road * Math.pow(sat(speed / 70), 1.2) * (loose ? 0.35 : 1)); sp(R.road.r, 0.7 + 0.6 * sat(speed / 90));

    // ---- tyres: slicks mostly howl; only real sliding or a locked wheel brings the squeal in, and never on a wet road
    const wet = sat(ctl[P.WET]), tarmac = (loose ? 0.15 : 1) * (1 - 0.7 * wet);
    const slip = Math.max(sat(ctl[P.SLIP]), 0.8 * sat(ctl[P.WHEELSPIN])), lock = sat(ctl[P.LOCKUP]);
    sp(E.scrub.p.g, LV.scrub * Math.pow(sat((slip - 0.08) / 0.92), 1.4) * moving * tarmac); sp(R.scrub.r, 0.82 + 0.3 * slip + 0.12 * sat(speed / 80));
    sp(E.squeal.p.g, LV.squeal * Math.max(lock, Math.pow(sat((slip - 0.7) / 0.3), 2) * 0.5) * moving * tarmac); sp(R.squeal.r, 0.9 + 0.2 * lock + 0.1 * sat(speed / 80));

    // ---- surfaces: the kerb buzz is tied to speed because the serrations pass under the tyre
    sp(E.kerb.p.g, LV.kerb * sat(ctl[P.RUMBLE]) * moving); sp(R.kerb.r, clamp(speed / 42, 0.45, 2.3));
    sp(E.grass.p.g, LV.grass * (surface === SURFACE.GRASS ? sat(speed / 28) : 0)); sp(R.grass.r, 0.75 + 0.5 * sat(speed / 50));
    sp(E.gravel.p.g, LV.gravel * (surface === SURFACE.GRAVEL ? sat(speed / 22) : 0)); sp(R.gravel.r, 0.8 + 0.4 * sat(speed / 40));
    const bot = sat(ctl[P.BOTTOMING]), scr = Math.max(sat(ctl[P.SCRAPE_LVL]), bot > 0.2 ? 0.5 * bot * moving : 0);
    sp(E.scrape.p.g, LV.scrape * scr); sp(R.scrape.r, 0.8 + 0.5 * sat(speed / 60)); sp(E.scrape.p.pan, scr > 0.01 ? clamp(ctl[P.SCRAPE_PAN], -1, 1) * 0.8 : 0);

    // ---- weather
    const rain = sat(ctl[P.RAIN]), ahead = sat(ctl[P.SPRAY_AHEAD]);
    sp(E.rain.p.g, LV.rain * Math.pow(rain, 0.8) * (inside ? 1 : 0.8));
    const own = Math.max(wet, sat(ctl[P.PUDDLE])) * sat(speed / 45) * 0.85;
    sp(E.spray.p.g, LV.spray * Math.max(own, ahead)); sp(R.spray.r, 0.8 + 0.5 * sat(speed / 80));
    sp(E.spray.p.pan, ahead > own ? clamp(ctl[P.SPRAY_PAN], -1, 1) * 0.7 : 0);

    // ---- grandstands and hard walls
    sp(E.crowd_bed.p.g, LV.crowdBed * sat(ctl[P.CROWD_PROX])); sp(E.crowd_bed.p.pan, clamp(ctl[P.CROWD_PAN], -1, 1) * 0.8);
    sp(G.p.send, clamp(0.5 * sat(ctl[P.TUNNEL]) + 0.14 * sat(ctl[P.PIT_WALL]) + 0.22 * sat(ctl[P.UNDER_STAND]), 0, 0.55));
  }

  // ---------------------------------------------------------------- lifecycle
  async function start(options = {}) {
    if (live) {
      if (ownCtx && ctx.state === 'suspended') { try { await ctx.resume(); } catch (_) { /* ignore */ } }
      return true;
    }
    if (failed) return false;
    if (starting) return starting;
    starting = (async () => {
      try {
        if (options.context) { ctx = options.context; ownCtx = false; }
        else {
          const AC = typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : null;
          if (!AC) { failed = true; return false; }
          ctx = new AC({ latencyHint: 'interactive' }); ownCtx = true;
        }
        buildGraph();
        live = true;
        if (ownCtx && ctx.state === 'suspended') { try { ctx.resume().catch(() => {}); } catch (_) { /* ignore */ } }
        loadPack().then(() => { try { pushState(); } catch (_) { /* ignore */ } });
        return true;
      } catch (err) {
        console.warn('[drive-audio] Web Audio unavailable:', err);
        failed = true; live = false;
        return false;
      } finally { starting = null; }
    })();
    return starting;
  }
  function reset() { if (live && G && session) { stopSession(); } }
  /** Resolves when the sound pack is decoded and every message so far has been applied (used by offline renders). */
  function sync() { return loading ? loading.then(() => { pushState(); }) : Promise.resolve(); }
  async function suspend() { if (ownCtx && ctx && ctx.state === 'running') { try { await ctx.suspend(); } catch (_) { /* ignore */ } } }
  async function resume() { if (ownCtx && ctx && ctx.state === 'suspended') { try { await ctx.resume(); } catch (_) { /* ignore */ } } }
  function dispose() {
    if (G && session) stopSession();
    live = false;
    if (G) { try { G.gate.disconnect(); } catch (_) { /* ignore */ } G = null; }
    if (ownCtx && ctx) { try { ctx.close(); } catch (_) { /* ignore */ } }
    ctx = null; ownCtx = false;
  }

  return {
    ctl, start, pushState, sendEvent, reset, sync, suspend, resume, dispose,
    get live() { return live; },
    get failed() { return failed; },
    get ready() { return ready; },
    get context() { return ctx; },
    get sampleRate() { return ctx ? ctx.sampleRate : 48000; },
    get meter() { return meter; },
  };
}
