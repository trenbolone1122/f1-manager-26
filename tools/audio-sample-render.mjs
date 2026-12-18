// Offline render of the game's sound with a real Web Audio implementation in Node (node-web-audio-api), so
// the mix can be measured without a browser. Scenarios lap, crash, pit and wet drive the Drive audio
// (js/drive/audio/sample-host.js); scenario shell drives the menus and the watched race (js/audio.js).
//
//   node tools/audio-sample-render.mjs [--out out/audio_samples] [--only name]
//   node tools/audio-sample-render.mjs --world m2_hotlap_spa_integrated     (a scenario from tools/audio-scenarios.mjs:
//        the real world and physics step, and the game's own createDriveAudio().updateSession() drives the sound)
//
// Each scenario writes <name>.wav (48 kHz stereo, 16 bit) and <name>.json (what was driven, frame by frame).
// The scenarios drive the host's control vector directly: they test the sounds and the mix, not the physics.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const wa = require('node-web-audio-api');
globalThis.window = globalThis.window || { AudioContext: wa.AudioContext, OfflineAudioContext: wa.OfflineAudioContext, addEventListener() {}, removeEventListener() {} };
const { createSampleHost, P, EV, CAMERA, SURFACE } = await import('../js/drive/audio/sample-host.js');

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const OUT = opt('--out', 'out/audio_samples'), ONLY = opt('--only', null), WORLD = opt('--world', null);
const SR = 48000, HZ = 60;
const sat = (v) => Math.max(0, Math.min(1, v));

// Gear model for the scripts: road speed to revs, with the upshift at 12,300 rpm.
const TOP = [23, 35, 47, 58, 68, 77, 86, 96];
function drive(state, dt, thr, brk) {
  const s = state; s.ev = [];
  s.v = Math.max(0, s.v + dt * (thr * (16 - 0.14 * s.v) - brk * 42 - 0.4 - 0.002 * s.v * s.v));
  let g = s.gear;
  while (g < 8 && s.v > TOP[g - 1] * 0.985) g++;
  while (g > 1 && s.v < TOP[g - 2] * 0.80) g--;
  if (g !== s.gear) { s.ev.push(g > s.gear ? 1 : -1); s.gear = g; }
  s.rpm = Math.max(4000, Math.min(12600, (s.v / TOP[g - 1]) * 12300));
  if (s.v < 14 && thr > 0.02) s.rpm = Math.max(s.rpm, 4000 + thr * 6800 * (1 - s.v / 14));
  s.thr = thr; s.brk = brk;
}
function base(h, s, cam) {
  const c = h.ctl;
  c[P.ACTIVE] = 1; c[P.PAUSED] = 0; c[P.ENGINE_LEVEL] = 1; c[P.CAMERA] = cam;
  c[P.RPM] = s.rpm; c[P.THROTTLE] = s.thr; c[P.BRAKE] = s.brk; c[P.GEAR] = s.gear; c[P.SPEED] = s.v; c[P.WIND_MUL] = 1;
  for (const d of s.ev) h.sendEvent(EV.SHIFT, d, sat((s.rpm - 4000) / 10800), s.thr);
}
const car = () => ({ v: 0, gear: 1, rpm: 4000, thr: 0, brk: 0, ev: [] });

const SCENARIOS = {
  // standing start, flat out through the gears, lift, brake hard with a locked wheel, back on the power
  lap: { dur: 26, cam: CAMERA.COCKPIT, step(t, dt, h, s, once) {
    const thr = t < 1 ? 0.35 : t < 13 ? 1 : t < 14 ? 0 : t < 17 ? 0 : 1, brk = t >= 14 && t < 17 ? 0.9 : 0;
    drive(s, dt, thr, brk); base(h, s, this.cam);
    h.ctl[P.LOCKUP] = t > 15.2 && t < 16.2 ? 0.8 : 0; h.ctl[P.SLIP] = t > 17.2 && t < 19 ? 0.55 : 0.05;
    if (once(0.2)) h.sendEvent(EV.LIGHT, 0.92, 0); if (once(0.9)) h.sendEvent(EV.LIGHT, 1, 1);
    h.ctl[P.RUMBLE] = t > 20 && t < 21.5 ? 0.8 : 0; if (once(20)) h.sendEvent(EV.KERB_HIT, 0.7, -0.6, s.v);
    h.ctl[P.REV_LIMITER] = 0;
  } },
  // steady high speed, then off the road: grass, gravel, a barrier hit and a scrape along the wall
  crash: { dur: 14, cam: CAMERA.CHASE, step(t, dt, h, s, once) {
    if (t === 0) { s.v = 70; s.gear = 6; }
    drive(s, dt, t < 3 ? 1 : 0, t > 5 && t < 9 ? 0.5 : 0); base(h, s, this.cam);
    h.ctl[P.SURFACE] = t > 3 && t < 5 ? SURFACE.GRASS : t >= 5 && t < 8 ? SURFACE.GRAVEL : SURFACE.TRACK;
    h.ctl[P.SLIP] = t > 2.5 && t < 3.2 ? 0.9 : 0.1;
    if (once(8)) h.sendEvent(EV.COLLISION, 0.9, -0.6, 0, 0.8);
    h.ctl[P.SCRAPE_LVL] = t > 8.1 && t < 10 ? 0.8 : 0; h.ctl[P.SCRAPE_PAN] = -0.7;
    if (once(10.5)) h.sendEvent(EV.COLLISION, 0.5, 0.5, 1, 0.4);
    if (once(11.5)) h.sendEvent(EV.COLLISION, 0.6, 0.3, 4, 0);
    if (once(12.5)) h.sendEvent(EV.BOTTOM, 0.8, s.v);
  } },
  // pit lane on the limiter, the stop (jacks, guns, tyres, drop), away again
  pit: { dur: 14, cam: CAMERA.CHASE, step(t, dt, h, s, once) {
    if (t === 0) { s.v = 22; s.gear = 2; }
    const stop = t >= 5 && t < 7.6;
    if (t < 4) { s.v = 22.2; s.rpm = 7950; s.thr = 0.3; s.brk = 0; s.ev = []; } else if (t < 5) { drive(s, dt, 0, 0.9); } else if (stop) { s.v = 0; s.rpm = 4850 + (t > 7.0 ? (t - 7.0) / 0.34 * 2650 : 0); s.thr = 0; s.ev = []; } else drive(s, dt, 1, 0);
    base(h, s, this.cam);
    h.ctl[P.PIT_LIMITER] = t < 4 || (t > 7.6 && t < 9.5 && s.v > 21) ? 1 : 0; h.ctl[P.IN_PIT_LANE] = t < 10 ? 1 : 0; h.ctl[P.PIT_WALL] = t < 10 ? 0.6 : 0;
    const T = t - 5;
    if (once(5)) h.sendEvent(EV.PIT_ACTION, 0, 0.95, 0, 0);
    if (once(5.45)) { h.sendEvent(EV.WHEEL_GUN, 0.96, -0.68, 1, 1.05); h.sendEvent(EV.WHEEL_GUN, 0.92, 0.68, 1, 0.98); }
    if (once(5.65)) { h.sendEvent(EV.WHEEL_GUN, 0.94, -0.58, 1, 0.93); h.sendEvent(EV.WHEEL_GUN, 0.90, 0.58, 1, 0.89); }
    if (once(6.15)) { h.sendEvent(EV.PIT_ACTION, 2, 0.92, -0.35, 0); h.sendEvent(EV.PIT_ACTION, 2, 0.85, 0.35, 0); }
    if (once(6.22)) { h.sendEvent(EV.WHEEL_GUN, 1.0, -0.68, 2, 1.06); h.sendEvent(EV.WHEEL_GUN, 0.96, 0.68, 2, 1.0); }
    if (once(6.42)) { h.sendEvent(EV.WHEEL_GUN, 0.98, -0.58, 2, 0.94); h.sendEvent(EV.WHEEL_GUN, 0.94, 0.58, 2, 0.90); }
    if (once(7.05)) h.sendEvent(EV.PIT_ACTION, 1, 0.9, 0, 0);
    if (once(7.24)) h.sendEvent(EV.PIT_ACTION, 1, 1.0, 0, 1);
    void T;
  } },
  // wet race: rain, spray, thunder near and far, a splash, another car passing, a tunnel
  wet: { dur: 20, cam: CAMERA.COCKPIT, step(t, dt, h, s, once) {
    if (t === 0) { s.v = 40; s.gear = 4; }
    drive(s, dt, t < 16 ? 0.8 : 0.3, 0); base(h, s, this.cam);
    h.ctl[P.RAIN] = sat(t / 3); h.ctl[P.WET] = sat(t / 4); h.ctl[P.PUDDLE] = t > 9 && t < 10 ? 0.6 : 0;
    if (once(4)) h.sendEvent(EV.THUNDER, 120, -0.4, 1); if (once(11)) h.sendEvent(EV.THUNDER, 1100, 0.5, 0.8);
    if (once(9.3)) h.sendEvent(EV.SPLASH, 0.8, 0.3);
    const o = P.OPPONENTS, d = Math.abs(t - 7) * 14 + 3, on = t > 5 && t < 9.5;      // one car goes by
    h.ctl[o] = on ? 1 / (1 + (d / 17) * (d / 17) * 0.65 + d / 48) : 0; h.ctl[o + 1] = Math.max(-1, Math.min(1, (t - 7) * 0.9)); h.ctl[o + 2] = t < 7 ? 1.08 : 0.93;
    h.ctl[o + 3] = 10500; h.ctl[o + 4] = d; h.ctl[o + 5] = t < 7 ? 1 : 0; h.ctl[o + 6] = 1; h.ctl[o + 7] = 1;
    h.ctl[P.SPRAY_AHEAD] = t > 7 && t < 9 ? 0.7 : 0; h.ctl[P.SPRAY_PAN] = 0.2;
    h.ctl[P.TUNNEL] = t > 13 && t < 16 ? 1 : 0;
    h.ctl[P.CROWD_PROX] = t > 17 ? 0.9 : 0; if (once(17.5)) h.sendEvent(EV.CROWD_CHEER, 0.8, 0.2);
  } },
};

function wav(buf) {
  const n = buf.length, L = buf.getChannelData(0), R = buf.getChannelData(1), out = Buffer.alloc(44 + n * 4);
  out.write('RIFF', 0); out.writeUInt32LE(36 + n * 4, 4); out.write('WAVEfmt ', 8); out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(2, 22);
  out.writeUInt32LE(SR, 24); out.writeUInt32LE(SR * 4, 28); out.writeUInt16LE(4, 32); out.writeUInt16LE(16, 34); out.write('data', 36); out.writeUInt32LE(n * 4, 40);
  let clipped = 0;
  for (let i = 0; i < n; i++) {
    for (const [ch, d] of [[0, L], [1, R]]) { let v = d[i]; if (Math.abs(v) > 1) { clipped++; v = Math.sign(v); } out.writeInt16LE(Math.round(v * 32767), 44 + i * 4 + ch * 2); }
  }
  return { out, clipped };
}

// Menus and the watched race: menu music with interface sounds, then a wet race seen from a trackside camera
// (start lights, the field going by, spray, a pit stop near the microphone, the flag).
const SHELL = { dur: 24 };
async function renderShell() {
  const warnings = []; const cw = console.warn; console.warn = (...a) => { warnings.push(a.map(String).join(' ')); };
  const { audio, createBroadcastSound } = await import('../js/audio.js');
  const ctx = new wa.OfflineAudioContext(2, Math.round(SHELL.dur * SR), SR);
  if (!audio.init({ context: ctx })) throw new Error('audio did not start');
  if (!(await audio.preload('all')) && !audio.ready('drive')) throw new Error('sound packs did not decode');
  const cars = []; for (let i = 0; i < 6; i++) cars.push({ id: 'c' + i, isPlayer: i === 0, x: 0, y: 0, z: -40 - i * 9, h: 0, v: 0, throttle: 1 });
  const cam = { position: { x: 12, y: 3, z: 0 }, matrixWorld: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 12, 3, 0, 1] } };
  const bc = createBroadcastSound({ cars });
  const fired = new Set(); let now = 0; const log = [];
  const once = (at) => { if (now >= at && !fired.has(at)) { fired.add(at); return true; } return false; };
  const frame = (t) => {
    now = t; const dt = 1 / HZ;
    if (once(0)) audio.music('menu');
    for (const [at, n] of [[1, 'uiMove'], [1.4, 'uiMove'], [1.8, 'uiMove'], [2.4, 'uiClick'], [3.2, 'uiMove'], [3.8, 'uiConfirm']]) if (once(at)) audio.sfx(n);
    if (once(5)) audio.music(null);
    if (t < 7) { log.push([+t.toFixed(3), 0, 0, 0, 0, 0]); return; }
    const T = t - 7, lights = T < 5 ? Math.min(5, Math.floor(T) + 1) : 0, racing = T >= 5.4;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      if (racing) { c.v = Math.min(80, c.v + 14 * dt); c.z += c.v * dt; if (c.z > 420) c.z -= 640; }   // they come round again
      if (i === 5 && T > 9) { c.x = 8; c.z = 6; c.v = 0; c.inPit = true; }                                 // one car stops in front of the camera
    }
    const snapshot = { phase: racing ? 'racing' : 'grid', lights, events: T > 16 ? [{ id: 1, type: 'finish', driverId: 'c0' }] : [],
      weather: { rain: 0.8, line: 0.7, wetness: 0.8 },
      cars: [{ driverId: 'c5', pitPhase: T > 10 && T < 13 ? 'stop' : 'lane', pit: { t: T - 10, dur: 3 } }] };
    bc.update(dt, snapshot, { speed: 1, camera: cam, shot: {}, focus: cars[0] });
    log.push([+t.toFixed(3), 0, 0, +cars[0].v.toFixed(1), 1, 0]);
  };
  frame(0);
  let abort; const aborted = new Promise((_, rej) => { abort = rej; });
  for (let f = 1; f < Math.floor(SHELL.dur * HZ); f++) { const t = f / HZ; ctx.suspend(t).then(() => { frame(t); return ctx.resume(); }).catch(abort); }
  const buf = await Promise.race([ctx.startRendering(), aborted]);
  console.warn = cw;
  if (warnings.length) throw new Error('audio warnings: ' + warnings.join(' | '));
  return { buf, log };
}

async function renderWorld(name) {
  const { createDriveAudio } = await import('../js/drive/audio/index.js');
  const { buildScenarios, runScenarioTimeline } = await import('./audio-scenarios.mjs');
  const spec = ['m1', 'm2', 'm3'].flatMap((m) => buildScenarios(m)).find((x) => x.name === name);
  if (!spec) throw new Error('no scenario named ' + name);
  const frames = Math.round(spec.duration * HZ);
  const ctx = new wa.OfflineAudioContext(2, Math.round(spec.duration * SR), SR);
  const audio = createDriveAudio({ context: ctx });
  if (!(await audio.init({ context: ctx }))) throw new Error('drive audio did not start');
  await audio._host.sync();
  if (!audio._host.ready) throw new Error('sound pack did not decode');
  let waiting = null, abort, rendering = null; const aborted = new Promise((_, rej) => { abort = rej; });
  for (let f = 1; f < frames; f++) ctx.suspend(f / HZ).then(() => { const r = waiting; waiting = null; if (r) r(); }).catch(abort);
  const tel = await Promise.race([aborted, runScenarioTimeline(spec, audio, { ctrlHz: HZ, sampleRate: SR, onTick: (t, dt, f) => new Promise((res) => {
    if (f >= frames - 1) { res(); return; }
    waiting = res;
    if (f === 0) rendering = ctx.startRendering(); else ctx.resume().catch(abort);
  }) })]);
  ctx.resume().catch(abort);
  const buf = await Promise.race([rendering, aborted]);
  return { buf, log: tel.samples.map((r) => [r[0], Math.round(r[1]), r[3], +(r[2] / 3.6).toFixed(1), r[4], r[5]]), events: tel.events.map((e) => [e.t, e.type]) };
}

async function render(name, sc) {
  if (WORLD) return renderWorld(name);
  if (name === 'shell') return renderShell();
  const ctx = new wa.OfflineAudioContext(2, Math.round(sc.dur * SR), SR);
  const host = createSampleHost();
  if (!(await host.start({ context: ctx }))) throw new Error('host did not start');
  await host.sync();
  if (!host.ready) throw new Error('sound pack did not decode');
  const s = car(), fired = new Set(), log = [];
  let now = 0;
  const once = (at) => { if (now >= at && !fired.has(at)) { fired.add(at); return true; } return false; };
  const frame = (t) => { now = t; sc.step(t, 1 / HZ, host, s, once); host.pushState(); log.push([+t.toFixed(3), Math.round(s.rpm), s.gear, +s.v.toFixed(1), s.thr, s.brk]); };
  frame(0);
  const frames = Math.floor(sc.dur * HZ);
  let abort; const aborted = new Promise((_, rej) => { abort = rej; });
  for (let f = 1; f < frames; f++) { const t = f / HZ; ctx.suspend(t).then(() => { frame(t); return ctx.resume(); }).catch(abort); }
  return { buf: await Promise.race([ctx.startRendering(), aborted]), log };
}

fs.mkdirSync(OUT, { recursive: true });
for (const [name, sc] of WORLD ? [[WORLD, { dur: 0 }]] : [...Object.entries(SCENARIOS), ['shell', SHELL]]) {
  if (!WORLD && ONLY && ONLY !== name) continue;
  // The offline renderer in node-web-audio-api occasionally aborts when the graph changes between render
  // quanta (seen about one run in eight, independent of the random choices made). A retry is a fresh render.
  let res = null;
  for (let attempt = 1; attempt <= (name === 'shell' ? 1 : 4) && !res; attempt++) {
    try { res = await render(name, sc); } catch (err) { console.error(`${name}: renderer aborted (attempt ${attempt}): ${err && err.message}`); }
  }
  if (!res) throw new Error(name + ': offline renderer failed, run again');
  const { buf, log, events } = res;
  const { out, clipped } = wav(buf);
  fs.writeFileSync(path.join(OUT, name + '.wav'), out);
  fs.writeFileSync(path.join(OUT, name + '.json'), JSON.stringify({ name, sampleRate: SR, hz: HZ, columns: ['t', 'rpm', 'gear', 'speed', 'throttle', 'brake'], frames: log, events }));
  let peak = 0, sum = 0; const L = buf.getChannelData(0), R = buf.getChannelData(1);
  for (let i = 0; i < L.length; i++) { const a = Math.max(Math.abs(L[i]), Math.abs(R[i])); if (a > peak) peak = a; sum += L[i] * L[i]; }
  console.log(`${name}: ${(buf.length / SR).toFixed(1)}s peak ${peak.toFixed(3)} rms ${Math.sqrt(sum / L.length).toFixed(4)} clipped ${clipped}`);
}
