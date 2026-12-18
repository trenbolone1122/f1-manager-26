// F1 26 audio engine (owner: audio_engineer).
//
// Everything audible is a recording shipped as base64 MP3 inside text modules under assets/audio/
// (local binary fetch is blocked in the sandbox), imported lazily and decoded with decodeAudioData:
//   pack-menu     ui clicks + menu music        (loaded on init)
//   pack-drive    engine loops, tyres, surfaces, session sfx, crowd   (loaded right after, or via preload('drive'))
//   pack-results  results and podium music      (loaded last, or on demand)
// Sources and licences: assets/audio/CREDITS.md
//
// Public API (see CONTRACT.md). Every method is a safe no-op before init() and never throws.
//   audio.init()                 call from a user gesture; safe to call twice
//   audio.setVolumes({ master, engine, sfx, music, crowd })      0..1 each
//   audio.playerEngine({ rpm 0..1, throttle 0..1, speed m/s, gear, limiter, overtake, level? })     every frame
//        rpm 0 = idle (4,000 rpm), 1 = redline (12,500 rpm), linear in between
//   audio.environment({ speed, slip 0..1, surface, rumble 0..1, lockup 0..1, wind })          every frame
//        wind: optional multiplier on the speed-driven wind rush (default 1, e.g. 0.6 in a tow); bottoming: optional 0..1
//   audio.traffic([{ dist, pan, rpm 0..1, closing, id? }])       up to 4 nearest cars, every frame
//   audio.sfx(name, { strength, pan, gain })
//   audio.crowd(level)           one grandstand reaction per call (rate limited), size follows level
//   audio.music('menu' | 'results' | 'podium' | null)
//   audio.pause(), audio.resume(), audio.stopSession()
// F1 Manager 26: createBroadcastSound(view ctx) near the end of this file is the race broadcast mix, driven by js/race/view.js.
// Extras: audio.preload('drive' | 'results' | 'all') -> Promise, audio.ready(name), audio.debug()

import { retryImport } from './retry-import.js';
import { RPM_IDLE, RPM_SPAN } from './drive/audio/engine.js';
import { createRecordedEngine, bankRate } from './drive/audio/recorded-engine.js';
import { createBroadcastField } from './drive/audio/broadcast.js';
import { decodeSamplePack } from './drive/audio/sample-pack.js';
const PACKS = {
  menu: () => retryImport('../assets/audio/pack-menu.js', import.meta.url),
  drive: () => retryImport('../assets/audio/pack-drive.js', import.meta.url),
  results: () => retryImport('../assets/audio/pack-results.js', import.meta.url),
};

// relative mix level of each sample family (files are peak normalised); conservative on purpose
const LEVEL = {
  shift: 0.42,
  traffic: 0.8, wind: 0.32, scrub: 0.21, squeal: 0.11, kerb: 0.42, grass: 0.36, gravel: 0.7, bottom: 0.25,
  light: 0.28, lights_out: 0.3, pit_limiter: 0.26, wheelgun: 0.36, radio: 0.24, overtake_on: 0.26, aero_open: 0.2, aero_close: 0.2,
  chequered: 0.34, fastest_lap: 0.3, penalty: 0.3, kerb_hit: 0.4, thump: 0.6, crunch: 0.42,
  ui_click: 0.22, ui_move: 0.16, ui_confirm: 0.24, crowd: 0.5, mus_menu: 0.5, mus_results: 0.46, mus_podium: 0.5,
};
const MAX_SHOTS = 24;

let ctx = null, isOffline = false, G = null, watchdog = 0, hidden = false;
const vol = { master: 0.8, engine: 0.8, sfx: 0.8, music: 0.55, crowd: 0.6 };
const state = { inited: false, paused: false, music: null, musicPlaying: null };
const buffers = new Map();       // key -> AudioBuffer
const info = {};                 // key -> meta from the pack
const packs = {};                // name -> { promise, ready, error }
let engineMeta = null;           // { on: [{ key, rpm }], off: [{ key, rpm }], traffic, opp }
const shots = new Set();         // live one-shots on the session buses
const lastSfx = {};

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
const rnd = (a, b) => a + Math.random() * (b - a);
const now = () => (ctx ? ctx.currentTime : 0);
function warn(where, e) { try { if (!warn.seen[where]) { warn.seen[where] = 1; console.warn('[audio] ' + where, e); } } catch (_) { /* ignore */ } }
warn.seen = {};

// smoothed parameter helper: only talks to the AudioParam when the target really moved
function mk(param, tc, eps) { return { param, tc, eps: eps || 0.0015, last: NaN }; }
function sp(p, v, tc) {
  if (!(v === v)) return;
  if (Math.abs(v - p.last) < p.eps && p.last === p.last) return;
  p.last = v;
  try { p.param.setTargetAtTime(v, ctx.currentTime, tc || p.tc); } catch (e) { /* ignore */ }
}
function hold(p, v) { p.last = v; try { p.param.cancelScheduledValues(0); p.param.setValueAtTime(v, ctx.currentTime); } catch (e) { /* ignore */ } }
function rampTo(param, v, secs) {
  const t = ctx.currentTime;
  try {
    if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(t); else { const cur = param.value; param.cancelScheduledValues(t); param.setValueAtTime(cur, t); }
    param.linearRampToValueAtTime(v, t + secs);
  } catch (e) { try { param.value = v; } catch (_) { /* ignore */ } }
}

// ------------------------------------------------------------------ context and mix graph
function buildGraph() {
  const c = ctx, g = {};
  const gain = (v) => { const n = c.createGain(); n.gain.value = v; return n; };
  g.master = gain(vol.master);
  // one gentle bus compressor that also catches peaks, then a soft clipper as the last safety net
  g.comp = c.createDynamicsCompressor();
  g.comp.threshold.value = -11; g.comp.knee.value = 12; g.comp.ratio.value = 3; g.comp.attack.value = 0.005; g.comp.release.value = 0.18;
  g.trim = gain(0.72);            // takes back the automatic make-up gain of the compressor
  g.clip = c.createWaveShaper();
  const curve = new Float32Array(2049);
  for (let i = 0; i < 2049; i++) { const x = (i - 1024) / 1024, a = Math.abs(x); curve[i] = a < 0.7 ? x : Math.sign(x) * (0.7 + 0.28 * Math.tanh((a - 0.7) / 0.28)); }
  g.clip.curve = curve;
  g.master.connect(g.comp); g.comp.connect(g.trim); g.trim.connect(g.clip); g.clip.connect(c.destination);
  g.gate = gain(1); g.gate.connect(g.master);                  // pause gate for everything in the session world
  // Match the close mic to Drive through this bus's quieter compressor/trim,
  // leaving headroom for nearby cars without raising menus or the weather.
  g.engine = gain(vol.engine); g.engineTrim = gain(1.72);
  g.engine.connect(g.engineTrim); g.engineTrim.connect(g.gate);
  g.sfx = gain(vol.sfx); g.sfx.connect(g.gate);
  g.crowd = gain(vol.crowd); g.crowd.connect(g.gate);
  g.ui = gain(vol.sfx); g.ui.connect(g.master);                // menu clicks stay audible while paused
  g.musicGate = gain(1); g.musicGate.connect(g.master);
  g.music = gain(vol.music); g.music.connect(g.musicGate);
  g.p = { master: mk(g.master.gain, 0.03), engine: mk(g.engine.gain, 0.03), sfx: mk(g.sfx.gain, 0.03), crowd: mk(g.crowd.gain, 0.03), ui: mk(g.ui.gain, 0.03), music: mk(g.music.gain, 0.05) };
  G = g;
}

function ensureRunning() {
  if (!ctx || isOffline || hidden) return;
  if (ctx.state === 'suspended') { try { const p = ctx.resume(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* not allowed yet */ } }
}

function init(opts) {
  try {
    if (!ctx) {
      if (opts && opts.context) { ctx = opts.context; isOffline = !!opts.offline || typeof ctx.startRendering === 'function'; } else {
        const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return false;
        ctx = new AC({ latencyHint: 'interactive' });
      }
      buildGraph();
      state.inited = true;
      if (!isOffline) {
        try { document.addEventListener('visibilitychange', onVisibility); } catch (e) { /* ignore */ }
        watchdog = setInterval(checkStale, 200);
      }
      // The live broadcast only needs the drive pack. Do not decode music while loading a race.
      if (opts?.broadcast) loadPack('drive');
      else loadPack('menu').then(() => loadPack('drive')).then(() => loadPack('results')).catch(() => {});
    }
    ensureRunning();
    return true;
  } catch (e) { warn('init', e); return false; }
}

function onVisibility() {
  try {
    hidden = document.visibilityState === 'hidden';
    if (!ctx || isOffline) return;
    if (hidden) { const p = ctx.suspend(); if (p && p.catch) p.catch(() => {}); } else ensureRunning();
  } catch (e) { /* ignore */ }
}

// ------------------------------------------------------------------ packs: base64 MP3 -> AudioBuffer
function loadPack(name) {
  if (packs[name]) return packs[name].promise;
  const rec = packs[name] = { ready: false, error: null, promise: null };
  rec.promise = (async () => {
    try {
      const mod = await PACKS[name](); const data = mod.default || mod; const meta = data._meta || {};
      const decoded = await decodeSamplePack(data, ctx);
      for (const [key, sample] of decoded) {
        buffers.set(key, sample);
        info[key] = meta.items?.[key] || {};
      }
      if (meta.engine) engineMeta = meta.engine;
      rec.ready = true;
      if (state.music && state.musicPlaying !== state.music) startMusic();
    } catch (e) { rec.error = e; warn('pack ' + name, e); }
    return rec.ready;
  })();
  return rec.promise;
}
function preload(name) {
  try {
    if (name === 'all' || !name) return Promise.all([loadPack('menu'), loadPack('drive'), loadPack('results')]).then((r) => r.every(Boolean));
    if (!PACKS[name]) return Promise.resolve(false);
    return loadPack(name);
  } catch (e) { return Promise.resolve(false); }
}
const ready = (name) => !!(packs[name || 'drive'] && packs[name || 'drive'].ready);

// ------------------------------------------------------------------ one-shot voices
function pick(base) {
  // base 'crunch' -> crunch_a, crunch_b ... (never the same one twice in a row)
  if (buffers.has(base)) return base;
  const list = pick.cache[base] || (pick.cache[base] = []);
  if (!list.length || list.n !== buffers.size) { list.length = 0; for (const k of buffers.keys()) if (k.startsWith(base + '_') && k.length === base.length + 2) list.push(k); list.n = buffers.size; }
  if (!list.length) return null;
  let i = Math.floor(Math.random() * list.length);
  if (list.length > 1 && list[i] === pick.last[base]) i = (i + 1) % list.length;
  pick.last[base] = list[i];
  return list[i];
}
pick.cache = {}; pick.last = {};

function shot(key, o) {
  if (!ctx || !G) return null;
  const buf = buffers.get(key); if (!buf) return null;
  o = o || {};
  const world = o.bus !== G.ui && o.bus !== G.music;
  if (world && shots.size >= MAX_SHOTS) return null;
  try {
    const t = Math.max(ctx.currentTime, num(o.when, 0));
    const src = ctx.createBufferSource(); src.buffer = buf; src.playbackRate.value = clamp(num(o.rate, 1), 0.25, 4);
    const g = ctx.createGain(); g.gain.value = clamp(num(o.gain, 1), 0, 2);
    let tail = g, pan = null, lp = null;
    src.connect(g);
    if (o.lp) { lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = o.lp; lp.Q.value = 0.5; tail.connect(lp); tail = lp; }
    if (o.pan && ctx.createStereoPanner) { pan = ctx.createStereoPanner(); pan.pan.value = clamp(o.pan, -1, 1); tail.connect(pan); tail = pan; }
    tail.connect(o.bus || G.sfx);
    const v = { src, g, key, world };
    src.onended = () => { try { src.disconnect(); g.disconnect(); if (lp) lp.disconnect(); if (pan) pan.disconnect(); } catch (e) { /* ignore */ } shots.delete(v); };
    if (world) shots.add(v);
    src.start(t);
    return v;
  } catch (e) { warn('shot', e); return null; }
}
function killShots() {
  const t = ctx.currentTime;
  for (const v of shots) { try { v.g.gain.cancelScheduledValues(t); v.g.gain.setTargetAtTime(0, t, 0.012); v.src.stop(t + 0.08); } catch (e) { /* ignore */ } }
}

function loopSource(key, dest, rate) {
  const buf = buffers.get(key); if (!buf) return null;
  const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true; src.playbackRate.value = rate || 1;
  src.connect(dest); src.start(ctx.currentTime, Math.random() * buf.duration * 0.9);
  return src;
}
function stopSource(src, delay) { if (!src) return; try { src.stop(ctx.currentTime + (delay || 0)); } catch (e) { /* ignore */ } const s = src; src.onended = () => { try { s.disconnect(); } catch (e) { /* ignore */ } }; }

// ------------------------------------------------------------------ player or broadcast focus
const eng = { voice: null, mix: {}, stale: false, last: -1, gear: 0, id: null, shifts: 0,
  get load() { return this.voice?.load || 0; } };

function stopEngine() {
  if (eng.voice) eng.voice.stop();
  eng.voice = null; eng.gear = 0; eng.id = null; eng.last = -1; eng.shifts = 0;
}

function doShift(dir, rn, load) {
  if (eng.voice && !eng.voice.shift(dir, load)) return;
  eng.shifts++;
  // The actuator is heard through the same microphone as the power unit.
  const p = eng.mix, gain = LEVEL.shift * (eng.voice ? p.level : 1);
  const k = pick(dir > 0 ? 'shift_up' : 'shift_dn');
  if (k) shot(k, {
    gain: gain * (dir > 0 ? (0.45 + 0.55 * rn) * (0.4 + 0.6 * load) : 0.8 * (0.5 + 0.5 * rn)),
    rate: dir > 0 ? rnd(0.94, 1.07) : rnd(0.92, 1.08) * (0.85 + 0.3 * rn),
    bus: G.engine, pan: p.pan, lp: p.cutoff, when: now() + (dir > 0 ? 0.012 : 0),
  });
}

function playerEngine(p) {
  if (!ctx || !G || !p || !engineMeta || !buffers.has(engineMeta.on[0].key)) return;
  if (!eng.voice) eng.voice = createRecordedEngine(ctx, G.engine, engineMeta, loopSource);
  eng.stale = false; eng.last = ctx.currentTime;
  const m = eng.mix, rn = clamp01(num(p.rpm, 0));
  m.rpm = num(p.rpmRaw, RPM_IDLE + RPM_SPAN * rn);
  m.throttle = clamp01(num(p.throttle, 0)); m.level = clamp01(num(p.level, 1));
  m.overtake = p.overtake; m.pan = p.pan; m.doppler = p.doppler; m.cutoff = p.cutoff;
  m.limiter = p.limiter && p.speed < 30 ? 'pit' : p.limiter;
  const gear = num(p.gear, 0), id = p.id ?? null;
  if (eng.id === id && !p.suppressShift && gear > 0 && eng.gear > 0 && Math.abs(gear - eng.gear) === 1) {
    doShift(gear > eng.gear ? 1 : -1, rn, Math.max(eng.load, m.throttle));
  }
  eng.gear = gear; eng.id = id;
  eng.voice.update(m);
}

// ------------------------------------------------------------------ opponents
const traf = { nodes: null, voices: [], last: -1, stale: false };
function buildTraffic() {
  const c = ctx, out = c.createGain(); out.gain.value = 1; out.connect(G.engine);
  traf.nodes = { out, p: mk(out.gain, 0.06) };
  for (let i = 0; i < 4; i++) {
    const v = { id: null, dist: 999, pan: 0, src: null, idleT: 0, active: false };
    v.gA = c.createGain(); v.gB = c.createGain(); v.gA.gain.value = 0; v.gB.gain.value = 0;
    v.lp = c.createBiquadFilter(); v.lp.type = 'lowpass'; v.lp.frequency.value = 2000; v.lp.Q.value = 0.4;
    v.g = c.createGain(); v.g.gain.value = 0;
    v.pn = c.createStereoPanner ? c.createStereoPanner() : c.createGain();
    v.gA.connect(v.lp); v.gB.connect(v.lp); v.lp.connect(v.g); v.g.connect(v.pn); v.pn.connect(out);
    v.p = { gA: mk(v.gA.gain, 0.03), gB: mk(v.gB.gain, 0.03), lp: mk(v.lp.frequency, 0.08, 5), g: mk(v.g.gain, 0.07, 0.0005), pan: v.pn.pan ? mk(v.pn.pan, 0.07, 0.003) : null };
    traf.voices.push(v);
  }
}
function trafficVoiceOn(v) {
  const M = engineMeta;
  v.anch = M.opp?.length === 2 && M.opp.every(a => buffers.has(a.key)) ? M.opp : [M.on[0], M.on[M.on.length - 1]];
  v.src = [loopSource(v.anch[0].key, v.gA), loopSource(v.anch[1].key, v.gB)];
  v.rp = v.src.map((x) => (x ? mk(x.playbackRate, 0.05, 0.0005) : null));
}
function trafficVoiceOff(v) { if (v.src) { for (const x of v.src) stopSource(x, 0.3); v.src = null; } v.id = null; v.active = false; sp(v.p.g, 0, 0.05); }

function traffic(list) {
  if (!ctx || !G || !engineMeta || !buffers.has(engineMeta.on[0].key)) return;
  if (!traf.nodes) buildTraffic();
  const t = ctx.currentTime; traf.last = t;
  if (traf.stale) { traf.stale = false; sp(traf.nodes.p, 1); }
  const vs = traf.voices, count = Array.isArray(list) ? Math.min(4, list.length) : 0;
  // Reserve returning cars first. A new nearest car must not steal the channels
  // of all the others and restart the entire field at every overtake.
  for (const v of vs) v.next = null;
  let assigned = 0;
  for (let i = 0; i < count; i++) {
    const c = list[i]; if (c?.id == null) continue;
    for (const v of vs) if (!v.next && v.active && c.id === v.id) {
      v.next = c; assigned |= 1 << i; break;
    }
  }
  for (let i = 0; i < count; i++) {
    const c = list[i]; if (!c || (assigned & (1 << i))) continue;
    let best = null, score = Infinity;
    for (const v of vs) if (!v.next) {
      const d = v.active ? Math.abs(num(c.dist, 999) - v.dist) + 25 * Math.abs(num(c.pan, 0) - v.pan) : -1;
      if (d < score) { best = v; score = d; }
    }
    if (best) best.next = c;
  }
  for (const v of vs) {
    const c = v.next;
    if (!c) {
      if (v.active) { sp(v.p.g, 0); if (t - v.idleT > 1.2) trafficVoiceOff(v); }
      continue;
    }
    const dist = Math.max(0, num(c.dist, 999)), pan = clamp(num(c.pan, 0), -1, 1);
    const rn = clamp01(num(c.rpm, 0.6)), thr = clamp01(num(c.throttle, 0.8));
    const near = 13 / (13 + dist), fade = clamp01((170 - dist) / 60);
    const g = LEVEL.traffic * Math.pow(near, 0.91) * fade * (0.44 + 0.56 * rn)
      * (0.53 + 0.47 * thr) * clamp01(num(c.level, 1));
    if (g < 0.002) { sp(v.p.g, 0); if (v.active && t - v.idleT > 1.2) trafficVoiceOff(v); continue; }
    const fresh = !v.src;
    if (fresh) trafficVoiceOn(v);
    v.active = true; v.idleT = t; v.id = c.id ?? null; v.dist = dist; v.pan = pan;
    const rpm = RPM_IDLE + RPM_SPAN * rn;
    const heard = rpm * num(c.doppler, 343 / (343 - clamp(num(c.closing, 0), -90, 90)));
    const a = v.anch, u = clamp01(Math.log(rpm / a[0].rpm) / Math.log(a[1].rpm / a[0].rpm));
    sp(v.p.gA, Math.cos(u * Math.PI / 2)); sp(v.p.gB, Math.sin(u * Math.PI / 2));
    for (let i = 0; i < 2; i++) if (v.rp[i]) {
      const rate = bankRate(heard, a[i].rpm);
      if (fresh) hold(v.rp[i], rate); else sp(v.rp[i], rate, 0.027);
    }
    sp(v.p.lp, (950 + 7800 * Math.pow(near, 0.7)) * (0.68 + 0.32 * thr));
    sp(v.p.g, g); if (v.p.pan) sp(v.p.pan, pan * 0.85);
  }
}
function stopTraffic() { for (const v of traf.voices) { v.next = null; trafficVoiceOff(v); } }

// ------------------------------------------------------------------ tyres, surfaces, wind
const env = { nodes: null, running: false, last: -1, stale: false, botT: -9 };
function buildEnv() {
  const c = ctx, n = {}; const gain = (v) => { const x = c.createGain(); x.gain.value = v; return x; };
  n.out = gain(0); n.out.connect(G.sfx);
  // wind is a recording of air rushing past a moving car; the low-pass opens as the speed climbs
  n.windLp = c.createBiquadFilter(); n.windLp.type = 'lowpass'; n.windLp.frequency.value = 1400; n.windLp.Q.value = 0.5;
  n.gWind = gain(0); n.windLp.connect(n.gWind); n.gWind.connect(n.out);
  n.g = {}; n.p = { out: mk(n.out.gain, 0.06), wind: mk(n.gWind.gain, 0.12, 0.0005), windF: mk(n.windLp.frequency, 0.15, 20) };
  for (const k of ['scrub', 'squeal', 'kerb', 'grass', 'gravel']) { n.g[k] = gain(0); n.g[k].connect(n.out); n.p[k] = mk(n.g[k].gain, 0.05, 0.0005); }
  env.nodes = n;
}
function startEnv() {
  if (!buffers.has('scrub')) return false;
  if (!env.nodes) buildEnv();
  const n = env.nodes, s = {};
  s.r = {};
  s.wind = loopSource('wind', n.windLp); s.r.wind = s.wind ? mk(s.wind.playbackRate, 0.08, 0.002) : null;
  for (const k of ['scrub', 'squeal', 'kerb', 'grass', 'gravel']) { s[k] = loopSource(k, n.g[k]); s.r[k] = s[k] ? mk(s[k].playbackRate, 0.08, 0.002) : null; }
  n.src = s; env.running = true; env.stale = false;
  hold(n.p.out, 0); sp(n.p.out, 1, 0.08);
  return true;
}
function stopEnv() {
  const n = env.nodes; env.running = false; if (!n || !n.src) return;
  const s = n.src; n.src = null;
  hold(n.p.out, n.out.gain.value); sp(n.p.out, 0, 0.02);
  for (const k of ['wind', 'scrub', 'squeal', 'kerb', 'grass', 'gravel']) stopSource(s[k], 0.15);
  for (const k of ['wind', 'scrub', 'squeal', 'kerb', 'grass', 'gravel']) sp(n.p[k], 0, 0.02);
}

function environment(e) {
  if (!ctx || !G || !e) return;
  if (!env.running) { if (!startEnv()) return; }
  const n = env.nodes, s = n.src, t = ctx.currentTime; env.last = t;
  if (env.stale) { env.stale = false; sp(n.p.out, 1, 0.08); }
  const speed = Math.max(0, num(e.speed, 0)), slip = clamp01(num(e.slip, 0)), surface = e.surface || 'track';
  const lock = clamp01(e.lockup === true ? 1 : num(e.lockup, 0)), rumble = clamp01(num(e.rumble, surface === 'kerb' ? 0.75 : 0));
  const moving = clamp01(speed / 6);
  // wind: nothing at standstill, grows with the square of speed, brighter and a little higher as the speed climbs
  const w = clamp(num(e.wind, 1), 0, 1.5), q = speed / 90;
  sp(n.p.wind, LEVEL.wind * w * Math.min(1.25, q * q)); sp(n.p.windF, 1400 + speed * 90); if (s.r.wind) sp(s.r.wind, 0.85 + 0.35 * clamp01(speed / 95));
  // tyre scrub: F1 slicks mostly hiss and howl; only real sliding brings the squeal layer in
  const tarmac = surface === 'grass' || surface === 'gravel' ? 0.15 : 1;
  const sc = Math.pow(clamp01((slip - 0.08) / 0.92), 1.4) * moving * tarmac;
  sp(n.p.scrub, LEVEL.scrub * sc); if (s.r.scrub) sp(s.r.scrub, 0.82 + 0.3 * slip + 0.12 * clamp01(speed / 80));
  const sq = Math.max(lock, Math.pow(clamp01((slip - 0.7) / 0.3), 2) * 0.5) * moving * tarmac;
  sp(n.p.squeal, LEVEL.squeal * sq); if (s.r.squeal) sp(s.r.squeal, 0.9 + 0.2 * lock + 0.1 * clamp01(speed / 80));
  // kerbs: serrations pass under the tyre, so the buzz frequency is tied to speed
  sp(n.p.kerb, LEVEL.kerb * rumble * moving); if (s.r.kerb) sp(s.r.kerb, clamp(speed / 42, 0.45, 2.3));
  sp(n.p.grass, LEVEL.grass * (surface === 'grass' ? clamp01(speed / 28) : 0)); if (s.r.grass) sp(s.r.grass, 0.75 + 0.5 * clamp01(speed / 50));
  sp(n.p.gravel, LEVEL.gravel * (surface === 'gravel' ? clamp01(speed / 22) : 0)); if (s.r.gravel) sp(s.r.gravel, 0.8 + 0.4 * clamp01(speed / 40));
  const bot = clamp01(num(e.bottoming, 0));
  if (bot > 0.25 && t - env.botT > 0.35) { env.botT = t; shot('bottom', { gain: LEVEL.bottom * bot, rate: rnd(0.9, 1.12) }); }
}

function checkStale() {
  try {
    if (!ctx || !G) return; const t = ctx.currentTime;
    if (eng.voice && !eng.stale && t - eng.last > 0.4) { eng.stale = true; eng.voice.fade(); }
    if (env.running && !env.stale && t - env.last > 0.4) { env.stale = true; sp(env.nodes.p.out, 0, 0.05); }
    if (traf.nodes && !traf.stale && t - traf.last > 0.4) {
      traf.stale = true; sp(traf.nodes.p, 0);
      if (wx.air) { sp(wx.air.wind, 0); sp(wx.air.road, 0); }
      if (wx.nodes) { sp(wx.nodes.p.rain, 0); sp(wx.nodes.p.spray, 0); }
    }
  } catch (e) { /* ignore */ }
}

// ------------------------------------------------------------------ session sfx
const SFX = {
  light: (o) => shot('light', { gain: LEVEL.light * o.gain }),
  lightsOut: (o) => shot('lights_out', { gain: LEVEL.lights_out * o.gain }),
  shiftUp: () => doShift(1, 0.8, Math.max(eng.load, 0.6)),
  shiftDown: () => doShift(-1, 0.6, eng.load),
  collision: (o) => {
    const s = clamp01(num(o.strength, 0.5));
    const k = pick('thump'); if (k) shot(k, { gain: LEVEL.thump * (0.25 + 0.75 * s) * o.gain, rate: rnd(0.9, 1.1) * (1.15 - 0.3 * s), pan: o.pan });
    if (s > 0.3) { const c = pick('crunch'); if (c) shot(c, { gain: LEVEL.crunch * clamp01((s - 0.3) / 0.6 + 0.2) * o.gain, rate: rnd(0.9, 1.12), pan: o.pan, when: now() + 0.012 }); }
  },
  kerbHit: (o) => shot('kerb_hit', { gain: LEVEL.kerb_hit * (0.4 + 0.6 * clamp01(num(o.strength, 0.6))) * o.gain, rate: rnd(0.9, 1.12), pan: o.pan }),
  bottom: (o) => shot('bottom', { gain: LEVEL.bottom * (0.4 + 0.6 * clamp01(num(o.strength, 0.7))) * o.gain, rate: rnd(0.9, 1.12) }),
  pitLimiter: (o) => shot('pit_limiter', { gain: LEVEL.pit_limiter * o.gain }),
  wheelGun: (o) => { const k = pick('wheelgun'); if (k) shot(k, { gain: LEVEL.wheelgun * o.gain, rate: rnd(0.96, 1.05), pan: num(o.pan, rnd(-0.5, 0.5)) }); },
  radio: (o) => shot('radio', { gain: LEVEL.radio * o.gain }),
  overtakeOn: (o) => shot('overtake_on', { gain: LEVEL.overtake_on * o.gain }),
  aeroOpen: (o) => shot('aero_open', { gain: LEVEL.aero_open * o.gain }),
  aeroClose: (o) => shot('aero_close', { gain: LEVEL.aero_close * o.gain }),
  chequered: (o) => shot('chequered', { gain: LEVEL.chequered * o.gain }),
  fastestLap: (o) => shot('fastest_lap', { gain: LEVEL.fastest_lap * o.gain, bus: G.ui }),
  penalty: (o) => shot('penalty', { gain: LEVEL.penalty * o.gain, bus: G.ui }),
  uiClick: (o) => shot('ui_click', { gain: LEVEL.ui_click * o.gain, bus: G.ui }),
  uiMove: (o) => shot('ui_move', { gain: LEVEL.ui_move * o.gain, bus: G.ui }),
  uiConfirm: (o) => shot('ui_confirm', { gain: LEVEL.ui_confirm * o.gain, bus: G.ui }),
};
function sfx(name, opts) {
  if (!ctx || !G) return;
  const f = SFX[name]; if (!f) return;
  ensureRunning();
  const t = ctx.currentTime, gap = name === 'light' || name === 'wheelGun' ? 0.08 : 0.04;
  if (lastSfx[name] !== undefined && t - lastSfx[name] < gap && t >= lastSfx[name]) return;
  lastSfx[name] = t;
  const o = opts && typeof opts === 'object' ? opts : {};
  f({ strength: o.strength, pan: num(o.pan, 0), gain: clamp(num(o.gain, num(o.volume, 1)), 0, 1.5) });
}

// ------------------------------------------------------------------ crowd: one reaction per call, never a bed
const crowdState = { t: -99, level: 0, callT: -99 };
function crowd(level) {
  if (!ctx || !G) return;
  const lv = clamp01(num(level, 0)), t = ctx.currentTime;
  const rising = lv > crowdState.level + 0.12 || t - crowdState.callT > 0.5;
  crowdState.level = lv; crowdState.callT = t;
  if (lv < 0.06 || !rising || t - crowdState.t < 3.2) return;
  const k = pick(lv > 0.55 ? 'crowd_big' : 'crowd_small') || pick('crowd_small') || pick('crowd_big'); if (!k) return;
  crowdState.t = t;
  shot(k, { gain: LEVEL.crowd * (0.35 + 0.65 * lv), rate: rnd(0.97, 1.03), pan: rnd(-0.3, 0.3), bus: G.crowd });
}

// ------------------------------------------------------------------ music
const mus = { cur: null };
function fadeOutMusic(secs) {
  const m = mus.cur; mus.cur = null; state.musicPlaying = null; if (!m) return;
  try { rampTo(m.g.gain, 0, secs); m.src.stop(ctx.currentTime + secs + 0.05); } catch (e) { /* ignore */ }
}
function startMusic() {
  const name = state.music; if (!ctx || !G || !name) return;
  const key = 'mus_' + name, buf = buffers.get(key);
  if (!buf) { loadPack(name === 'menu' ? 'menu' : 'results'); return; }
  if (state.musicPlaying === name) return;
  fadeOutMusic(0.5);
  const src = ctx.createBufferSource(); src.buffer = buf; src.loop = !!(info[key] && info[key].loop);
  const g = ctx.createGain(); g.gain.value = 0; src.connect(g); g.connect(G.music);
  const m = { src, g, name };
  src.onended = () => { try { src.disconnect(); g.disconnect(); } catch (e) { /* ignore */ } if (mus.cur === m) { mus.cur = null; state.musicPlaying = null; if (info[key] && info[key].then && state.music === name) { state.music = info[key].then; startMusic(); } } };
  src.start(ctx.currentTime + 0.05); rampTo(g.gain, LEVEL[key] || 0.5, src.loop ? 0.6 : 0.08);
  mus.cur = m; state.musicPlaying = name;
}
function music(name) {
  const want = name === 'menu' || name === 'results' || name === 'podium' ? name : null;
  state.music = want;
  if (!ctx || !G) return;
  ensureRunning();
  if (!want) { fadeOutMusic(0.6); return; }
  startMusic();
}

// ------------------------------------------------------------------ transport
function setVolumes(v) {
  if (!v || typeof v !== 'object') return;
  for (const k of ['master', 'engine', 'sfx', 'music', 'crowd']) if (typeof v[k] === 'number' && isFinite(v[k])) vol[k] = clamp(v[k], 0, 1);
  if (!G) return;
  sp(G.p.master, vol.master); sp(G.p.engine, vol.engine); sp(G.p.sfx, vol.sfx); sp(G.p.ui, vol.sfx); sp(G.p.crowd, vol.crowd); sp(G.p.music, vol.music);
}
function pause() {
  state.paused = true; if (!G) return;
  rampTo(G.gate.gain, 0, 0.05); rampTo(G.musicGate.gain, 0, 0.05);
}
function resume() {
  state.paused = false; if (!G) return;
  ensureRunning();
  rampTo(G.gate.gain, 1, 0.12); rampTo(G.musicGate.gain, 1, 0.12);
}
function stopSession() {
  if (!G) return;
  stopEngine(); stopTraffic(); stopEnv(); stopWeatherNodes(); killShots();
  eng.last = -1; env.last = -1; crowdState.t = -99; crowdState.level = 0;
  state.paused = false; rampTo(G.gate.gain, 1, 0.2); rampTo(G.musicGate.gain, 1, 0.2);
}
function debug() {
  return {
    state: ctx ? ctx.state : 'none', time: now(), paused: state.paused, music: state.musicPlaying, wanted: state.music,
    packs: Object.fromEntries(Object.keys(PACKS).map((k) => [k, packs[k] ? (packs[k].ready ? 'ready' : packs[k].error ? 'error' : 'loading') : 'idle'])),
    buffers: buffers.size, shots: shots.size, engine: !!eng.voice, env: env.running, trafficVoices: traf.voices.filter((v) => v.src).length, volumes: { ...vol },
    focus: eng.voice ? { ...eng.mix, gear: eng.gear, shifts: eng.shifts, load: eng.load } : null,
  };
}

// ------------------------------------------------------------------ F1 Manager 26: the broadcast mix (owner: fm_graphics_engineer)
//
// createBroadcastSound(ctx) -> { update(dt, snapshot, { speed, paused, camera, shot, focus, info, cut }), setVolumes(v), dispose() }
// The race view calls update every frame. What you hear is what a television microphone at the camera would pick up:
//   - the full recorded power unit for the camera subject plus four nearby far-mic voices
//   - road and wind on a moving car, or a directional rush as it passes the camera
//   - five beeps and the launch, one crowd swell at the start and one at the flag
//   - wheel guns when a stop happens near the camera
//   - rain as a soft hiss that follows snapshot.weather.rain, and the wash of spray as a car goes by on a wet track
//   - chimes for the player's fastest lap and penalties
// Nothing loops unless something on screen is making the noise. Silent until audio.init() has run inside a user gesture.
const wx = { nodes: null, air: null };
function updateAir(focus, ff) {
  const speed = focus?.speed || 0, gain = ff * (focus?.air || 0);
  if (!wx.air && speed > 2 && buffers.has('wind') && buffers.has('road')) {
    const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : ctx.createGain();
    pan.connect(G.sfx);
    const wind = ctx.createGain(), road = ctx.createGain();
    wind.gain.value = road.gain.value = 0; wind.connect(pan); road.connect(pan);
    const a = loopSource('wind', wind), b = loopSource('road', road);
    wx.air = { a, b, wind: mk(wind.gain, 0.1, 0.0005), road: mk(road.gain, 0.064, 0.0005),
      windRate: mk(a.playbackRate, 0.09), roadRate: mk(b.playbackRate, 0.09),
      pan: pan.pan && mk(pan.pan, 0.064, 0.004) };
  }
  const p = wx.air; if (!p) return;
  sp(p.wind, 0.34 * gain * Math.min(1.25, (speed / 90) ** 2));
  sp(p.road, 0.2 * gain * Math.pow(clamp01(speed / 70), 1.2));
  sp(p.windRate, 0.85 + 0.35 * clamp01(speed / 95));
  sp(p.roadRate, 0.7 + 0.6 * clamp01(speed / 90));
  if (p.pan) sp(p.pan, (focus?.pan || 0) * 0.7);
}

function buildWeatherNodes() {
  // recordings from the drive pack: rain falling, and the wash of a car passing on a wet road
  if (!buffers.has('rain') || !buffers.has('spray')) return;
  const c = ctx, n = {};
  n.rain = c.createGain(); n.rain.gain.value = 0; n.rain.connect(G.sfx);
  n.sprayLp = c.createBiquadFilter(); n.sprayLp.type = 'lowpass'; n.sprayLp.frequency.value = 2500; n.sprayLp.Q.value = 0.4;
  n.spray = c.createGain(); n.spray.gain.value = 0;
  n.sprayPan = c.createStereoPanner ? c.createStereoPanner() : c.createGain();
  n.sprayLp.connect(n.spray); n.spray.connect(n.sprayPan); n.sprayPan.connect(G.sfx);
  n.rainSrc = loopSource('rain', n.rain); n.spraySrc = loopSource('spray', n.sprayLp);
  n.p = { rain: mk(n.rain.gain, 0.6, 0.0004), spray: mk(n.spray.gain, 0.09, 0.0004), pan: n.sprayPan.pan ? mk(n.sprayPan.pan, 0.1, 0.004) : null, lp: mk(n.sprayLp.frequency, 0.12, 20) };
  wx.nodes = n;
}
function stopWeatherNodes() {
  if (wx.air) {
    sp(wx.air.wind, 0, 0.018); sp(wx.air.road, 0, 0.018);
    stopSource(wx.air.a, 0.13); stopSource(wx.air.b, 0.13); wx.air = null;
  }
  const n = wx.nodes; if (!n) return; wx.nodes = null;
  sp(n.p.rain, 0, 0.018); sp(n.p.spray, 0, 0.018);
  stopSource(n.rainSrc, 0.13); stopSource(n.spraySrc, 0.13);
}

export function createBroadcastSound(view) {
  const cars = (view && view.cars) || [];
  const player = new Set(cars.filter((c) => c.isPlayer).map((c) => c.id));
  const st = { lights: 0, phase: null, pit: new Map(), seen: new Set(), firstEvents: true,
    finished: false, paused: false, gesture: null, disposed: false, master: vol.master };
  const field = createBroadcastField(cars);
  // A timed session can start straight after loading, without another tap.
  // Retain a gesture fallback where the context still needs an explicit unlock.
  if (!isOffline && typeof window !== 'undefined') {
    if (window.navigator?.userActivation?.hasBeenActive) init({ broadcast: true });
    if (!state.inited || ctx?.state === 'suspended') {
      st.gesture = () => {
        init({ broadcast: true });
        window.removeEventListener('pointerdown', st.gesture);
        window.removeEventListener('keydown', st.gesture); st.gesture = null;
      };
      window.addEventListener('pointerdown', st.gesture); window.addEventListener('keydown', st.gesture);
    }
  }

  function events(snapshot) {
    const ev = snapshot && snapshot.events; if (!ev || !ev.length) { st.firstEvents = false; return; }
    for (let i = Math.min(ev.length, 12) - 1; i >= 0; i--) {
      const e = ev[i]; if (!e || e.id == null || st.seen.has(e.id)) continue;
      st.seen.add(e.id);
      if (st.firstEvents) continue;                    // do not replay history when a race is resumed
      if (e.type === 'fastest' && player.has(e.driverId)) sfx('fastestLap');
      else if (e.type === 'penalty' && player.has(e.driverId)) sfx('penalty');
      else if (e.type === 'finish' && !st.finished) { st.finished = true; sfx('chequered'); crowd(1); }
      else if (e.type === 'overtake' && player.has(e.driverId)) crowd(0.4);
    }
    st.firstEvents = false;
    if (st.seen.size > 600) st.seen.clear();
  }

  function update(dt, snapshot, o) {
    if (st.disposed || !ctx || !G || !snapshot) return;
    o = o || {};
    const paused = !!o.paused, cam = o.camera;
    if (!packs.drive) loadPack('drive');
    if (paused !== st.paused) {
      st.paused = paused;
      rampTo(G.gate.gain, paused || state.paused ? 0 : 1, paused ? 0.045 : 0.085);
    }
    if (paused || !cam) return;
    // start: a beep with every red light, the launch as they go out, the grandstands with it
    const phase = snapshot.phase || 'racing', lights = snapshot.lights || 0;
    if (lights > st.lights && lights <= 5) sfx('light');
    if (st.lights >= 4 && !lights && phase !== 'grid' && st.phase === 'grid') { sfx('lightsOut'); crowd(1); }
    st.lights = lights; st.phase = phase;
    if (phase === 'finished' && !st.finished) { st.finished = true; sfx('chequered'); crowd(1); }
    events(snapshot);
    const { focus, near, ff, mx, mz, onboard, wash, washPan, wet } = field.update(snapshot, o);
    const e = cam.matrixWorld.elements, rx = e[0], rz = e[2];
    if (focus) playerEngine(focus);
    else if (eng.voice) stopEngine();
    traffic(near);
    updateAir(focus, ff);

    // pit stops: guns off, guns on. Only the ones the microphone is close to
    for (const c of snapshot.cars || []) {
      const id = c.driverId, was = st.pit.get(id) || 0;
      if (c.pitPhase !== 'stop' || !c.pit || !(c.pit.dur > 0)) { if (was) st.pit.set(id, 0); continue; }
      const u = c.pit.t / c.pit.dur, stage = u >= 0.6 ? 2 : u >= 0.1 ? 1 : 0.5;
      if (stage > was && stage >= 1) {
        const v = cars.find((x) => x.id === id);
        if (v) {
          const dist = Math.hypot(v.x - mx, v.z - mz);
          if (dist < 90) {
            const gain = clamp(14 / (14 + dist), 0.12, 1) * ff, pan = dist > 0.5 ? clamp(((v.x - mx) * rx + (v.z - mz) * rz) / dist, -1, 1) * 0.7 : 0, t0 = ctx.currentTime;
            for (let k = 0; k < 3; k++) { const key = pick('wheelgun'); if (key) shot(key, { gain: LEVEL.wheelgun * gain * rnd(0.7, 1), rate: rnd(0.95, 1.06), pan: clamp(pan + rnd(-0.25, 0.25), -1, 1), when: t0 + k * rnd(0.05, 0.11) }); }
          }
        }
      }
      st.pit.set(id, stage);
    }

    // weather
    const rain = snapshot.weather ? snapshot.weather.rain || 0 : 0;
    if ((rain > 0.02 || wash > 0.01) && !wx.nodes) buildWeatherNodes();
    if (wx.nodes) {
      const p = wx.nodes.p;
      sp(p.rain, 0.2 * Math.pow(clamp01(rain), 0.8) * (onboard ? 0.6 : 1) * ff);
      sp(p.spray, 0.3 * wash * clamp01(wet * 1.4) * ff, wash > 0.2 ? 0.07 : 0.3);
      if (p.pan) sp(p.pan, clamp(washPan, -1, 1) * 0.6);
      sp(p.lp, 2500 + 5000 * wash);
    }
  }

  return {
    update(dt, snapshot, o) { try { update(dt, snapshot, o); } catch (e) { warn('broadcast', e); } },
    setVolumes: (v) => audio.setVolumes(v),
    dispose() {
      if (st.disposed) return;
      st.disposed = true;
      try {
        if (st.gesture && typeof window !== 'undefined') { window.removeEventListener('pointerdown', st.gesture); window.removeEventListener('keydown', st.gesture); }
        if (ctx && G) stopSession();
        if (vol.master !== st.master) setVolumes({ master: st.master });
      } catch (e) { warn('broadcast dispose', e); }
    },
  };
}

function safe(fn, name) { return function () { try { return fn.apply(null, arguments); } catch (e) { warn(name, e); return undefined; } }; }
export const audio = {
  init: safe(init, 'init'), setVolumes: safe(setVolumes, 'setVolumes'), playerEngine: safe(playerEngine, 'playerEngine'),
  environment: safe(environment, 'environment'), traffic: safe(traffic, 'traffic'), sfx: safe(sfx, 'sfx'), crowd: safe(crowd, 'crowd'),
  music: safe(music, 'music'), pause: safe(pause, 'pause'), resume: safe(resume, 'resume'), stopSession: safe(stopSession, 'stopSession'),
  preload: (name) => { try { return preload(name); } catch (e) { return Promise.resolve(false); } }, ready, debug: safe(debug, 'debug'),
};
export default audio;
