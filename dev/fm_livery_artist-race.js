// Dev only (fm_livery_artist): the race view with changed liveries, to check that cars on track pick up what the paint shop did.
// It is fm_graphics_engineer's stand-in field (dev/fm_graphics_engineer-view.js, same query) plus one parameter:
//   lv=team:slot:brand[:slot:brand...][;team:...]   (groups title: and all: as in the livery viewer; brand "none" empties a slot;
//   design:<id> and colors:<base>-<secondary>-<accent> (hex without #) are accepted in place of a slot pair)
// The team visuals built from it are passed to createRaceView as opts.teams, the way js/mgr/game.js does for a real session.
import { createRaceView } from '../js/race/view.js';
import { circuitById } from '../js/circuits/index.js';
import { TEAMS, DRIVERS } from '../js/data/season.js';
import * as AI from '../js/ai.js';
import { defaultSlots } from '../js/livery-slots.js';
import { TEAM_DEALS } from '../js/data/sponsors.js';
import { CUR6_VISUAL, CUR6_DRIVERS } from './fm_livery_artist-cur6.js';

function liveryTeams(spec) {
  const out = {};
  for (const part of String(spec || '').split(';')) {
    const f = part.split(':'), t = TEAMS.find(x => x.id === f[0]);
    if (!t) continue;
    const slots = defaultSlots(t.id), livery = Object.assign({}, t.livery, { slots, rev: 2 });
    const GROUP = { title: ['sidepod', 'engineCover', 'rearWing', 'nose', 'frontWing', 'halo', 'mirror', 'suitChest', 'helmetVisor', 'garage', 'cap'], all: Object.keys(slots) };
    for (let i = 1; i + 1 < f.length; i += 2) {
      const k = f[i], v = f[i + 1];
      if (k === 'design') livery.design = v;
      else if (k === 'colors') { const c = v.split('-').map(x => '#' + x); livery.colors = { base: c[0], secondary: c[1], accent: c[2] }; }
      else for (const id of GROUP[k] || [k]) slots[id] = v === 'none' || !v ? null : v;
    }
    // active partner list as the game's teamVisual gives it: the team's real 2026 deals plus the brands put on a position
    livery.partners = [...new Set([...(TEAM_DEALS[t.id] || []).filter(d => d.start <= 2026 && d.end >= 2026).map(d => d.brand), ...Object.values(slots).filter(Boolean)])];
    out[t.id] = Object.assign({}, t, { livery });
  }
  return out;
}

const q = new URLSearchParams(location.search);
const num = (k, d) => (q.has(k) && isFinite(+q.get(k)) ? +q.get(k) : d);
window.__errors = [];
window.addEventListener('error', e => window.__errors.push(String(e.message)));
window.addEventListener('unhandledrejection', e => window.__errors.push(String(e.reason && e.reason.stack || e.reason)));
if (q.get('hud') === '0') document.body.classList.add('hide');

const circuitId = q.get('c') || 'monza';
const scene = q.get('scene') || 'race';
const playerTeam = q.get('team') || 'ferrari';
const rng = AI.makeRng(num('seed', 11));

// ---------------------------------------------------------------------------------------------- the stand-in field
const entries = [];
for (const t of TEAMS) for (const id of t.drivers) entries.push({ driverId: id, teamId: t.id, pace: (t.perf && t.perf.pace) || 80 });
entries.sort((a, b) => b.pace - a.pace + (rng() - 0.5) * 6);
// move=<driver>:<team>[:<driver he replaces>]: a transfer (the two drivers swap seats), to check a driver's helmet in another team's car
let playerDrivers = TEAMS.find(t => t.id === playerTeam).drivers.slice();
if (q.get('move')) {
  const [who, to, forWhom] = q.get('move').split(':'), a = entries.find(e => e.driverId === who), team = TEAMS.find(t => t.id === to);
  const b = a && team && a.teamId !== to ? entries.find(e => e.driverId === (forWhom || team.drivers[0])) : null;
  if (a && b) { const from = a.teamId; a.teamId = to; b.teamId = from; playerDrivers = entries.filter(e => e.teamId === playerTeam).map(e => e.driverId); }
}
// save=cur6 (update 16): Aston Martin as in the user's career (his partners and positions, Bearman and Hamilton in the cars);
// swap=slot:brand,slot:brand puts test brands on positions of that car
const lvTeams = liveryTeams(q.get('lv'));
if (q.get('save') === 'cur6') {
  const v = JSON.parse(JSON.stringify(CUR6_VISUAL)); v.livery.rev = (v.livery.rev || 0) + 1;
  for (const kv of (q.get('swap') || '').split(',')) { const [k, b] = kv.split(':'); if (k) v.livery.slots[k] = b === 'none' || !b ? null : b; }
  v.livery.partners = [...new Set([...v.livery.partners, ...Object.values(v.livery.slots).filter(Boolean)])];
  lvTeams.astonmartin = v;
  const mine = entries.filter(e => e.teamId === 'astonmartin'), old = mine.map(e => e.driverId);
  CUR6_DRIVERS.forEach((id, i) => { const o = entries.find(e => e.driverId === id); if (o && o !== mine[i]) o.driverId = old[i]; mine[i].driverId = id; });
  playerDrivers = CUR6_DRIVERS.slice();
}
const stage = document.getElementById('stage');
const view = await createRaceView(stage, { circuit: circuitId, cars: entries.map(e => ({ driverId: e.driverId, teamId: e.teamId })), playerDrivers, quality: q.get('q') || 'auto', teams: lvTeams });
const path = view.path, L = path.length, P = path.pit;
const line = AI.buildRaceLine(path), zones = AI.buildZones(path, line);
const cal = AI.calibrate(path, line, zones, circuitById[circuitId].targetLap || path.circuit.targetLap);
const prof = cal.profile;
const teamIdx = id => Math.max(0, TEAMS.findIndex(t => t.id === id));
const weather = { rain: num('rain', 0), wetness: num('wet', num('rain', 0) > 0 ? 0.7 : 0), line: num('line', -1), trend: 'steady', declaredWet: num('rain', 0) > 0.3, forecast: [] };
if (weather.line < 0) weather.line = weather.wetness;
const wetPace = () => 1 - 0.13 * weather.wetness;
const tyreFor = () => (weather.wetness > 0.6 ? 'W' : weather.wetness > 0.15 ? 'I' : null);

const snap = { phase: scene === 'grid' ? 'grid' : 'racing', flag: 'green', t: 0, lap: 1, totalLaps: num('laps', 12), speed: num('speed', 1), paused: false, lights: scene === 'grid' ? num('lights', 0) : null, cars: [], events: [], radio: [], fastest: null, sc: null, weather };
const s0 = num('s', 420), meanGap = num('gap', 46);
let back = 0;
const cars = entries.map((e, i) => {
  const g = path.gridSlot(i, {});
  if (i > 0) back += (i % 5 === 2 ? 12 + rng() * 7 : meanGap * (0.45 + rng() * 1.1));
  const onGrid = scene === 'grid';
  const c = {
    driverId: e.driverId, teamId: e.teamId, pos: i + 1, s: onGrid ? g.s : path.wrap(s0 - back), d: onGrid ? g.d : 0, v: 0, lap: onGrid ? 0 : 1, gap: 0, interval: 0, lastLap: null, bestLap: null,
    tyre: { compound: tyreFor() || ['M', 'M', 'S', 'H', 'M'][i % 5], age: 3, wear: 0.1 }, stops: 0, inPit: false, pitPhase: null, pit: null, out: false, hidden: false,
    pace: 'balanced', energy: 'balanced', battery: 0.7, damage: 0, penalty: 0, isPlayer: playerDrivers.includes(e.driverId), aero: 'corner', om: false, brake: 0, steer: undefined,
    k: 0.985 + 0.015 * (1 - i / 22) + (rng() - 0.5) * 0.004, dist: onGrid ? g.s - L : s0 - back, off: 0, offT: 0, pitLap: 2 + (i * 7) % 5, _pit: null, launch: 0.15 + rng() * 0.25, perf: cal.perf,
  };
  if (!onGrid) { c.d = line.at(c.s, 'd'); c.v = prof.at(c.s) * c.k * wetPace(); }
  return c;
});
snap.cars = cars;
const byId = new Map(cars.map(c => [c.driverId, c]));
const idx = s => Math.round(path.wrap(s) / path.ds) % path.n;
const A = {};
let tGrid = 0, sc = null;
if (q.get('sc') === '1') { sc = { type: 'sc', s: path.wrap(s0 + 40), d: 0, v: 55, out: true, ending: false, lapsLeft: 2 }; snap.sc = sc; snap.phase = 'sc'; snap.flag = 'sc'; }

function startPit(c) {
  const box = P.box(teamIdx(c.teamId), {});
  const mate = cars.find(o => o !== c && o.teamId === c.teamId && o._pit && o._pit.phase !== 'out');
  c._pit = { phase: 'in', box: { s: mate ? path.wrap(box.s - 7.5) : box.s, d: box.d }, real: { s: box.s, d: box.d }, stopT: 2.2 + rng() * 0.9, hold: !!mate, t: 0, wait: !!mate };
  c.inPit = true; c.pitPhase = 'in'; c.stops++;
}
function stepCar(c, dt) {
  if (c.out) { c.v = 0; return; }
  if (c._pit) {
    const p = c._pit;
    if (p.wait) {                    // double stack: wait behind the box until the team mate has left it
      const mate = cars.find(o => o !== c && o.teamId === c.teamId && o._pit && o._pit.phase === 'stop' && !o._pit.wait);
      if (!mate && p.phase === 'stop') { p.wait = false; p.hold = false; p.phase = 'in'; p.box = p.real; }
    }
    const ph = AI.pitStep(c, dt, path, cars.filter(o => o._pit).map(o => Object.assign(o, { pit: o._pit })));
    c.pit = null;
    if (ph === 'done') { c._pit = null; c.inPit = false; c.pitPhase = null; c.rejoin = 1; return; }
    c.pitPhase = p.wait && ph === 'stop' ? 'in' : ph;
    if (ph === 'stop' && !p.wait) {
      const to = p.to || (p.to = tyreFor() || (c.tyre.compound === 'H' ? 'M' : 'H'));
      c.pit = { t: p.t, dur: p.stopT, to };
      if (p.t > p.stopT * 0.72) { c.tyre.compound = to; c.tyre.age = 0; c.tyre.wear = 0; }
    }
    c.aero = 'corner'; c.brake = 0;
    return;
  }
  c.pit = null;
  const want = prof.at(c.s) * c.k * wetPace();
  let vT = want;
  if (sc && sc.out) vT = Math.min(vT, 62);
  // keep off the car ahead; sit in its tow, sometimes pull out of it
  let ahead = null, gapA = 1e9;
  for (const o of cars) { if (o === c || o._pit || o.out) continue; const g = path.delta(c.s, o.s); if (g > 0 && g < gapA) { gapA = g; ahead = o; } }
  if (sc && sc.out) { const g = path.delta(c.s, sc.s); if (g > 0 && g < gapA) { gapA = g; ahead = sc; } }
  c.offT -= dt;
  if (ahead && gapA < 30) {
    if (gapA < 9 + c.v * 0.06 && Math.abs((ahead.d || 0) - c.d) < 1.9) vT = Math.min(vT, ahead.v - (9 + c.v * 0.06 - gapA) * 0.8);
    if (c.offT < 0 && zones.inZone(c.s) && gapA < 22 && !(sc && sc.out)) { c.off = (line.at(c.s, 'd') > 0 ? -1 : 1) * 2.3; c.offT = 5 + rng() * 3; }
  }
  if (c.offT < 1.2) c.off = 0;
  const v0 = c.v;
  if (c.v < vT) c.v = Math.min(vT, c.v + Math.min(12.5, 2 + 900 / Math.max(c.v, 30)) * dt); else c.v = Math.max(vT, c.v - 46 * dt);
  c.brake = Math.max(0, Math.min(1, (v0 - c.v) / dt / 40));
  c.aero = zones.inZone(c.s) && weather.wetness < 0.5 ? 'straight' : 'corner';
  if (q.get('aero')) c.aero = q.get('aero');   // aero=corner|straight: hold the active aero in one mode (to check the rear wing mark)
  c.om = c.aero === 'straight' && !!ahead && gapA < 30;
  const hw = path.at(c.s, A).halfW - 1.1;
  let dT = Math.max(-hw, Math.min(hw, line.at(c.s, 'd') + c.off));
  if (c.rejoin > 0) { c.rejoin -= dt / 3; }
  c.d += Math.max(-3.5 * dt, Math.min(3.5 * dt, (dT - c.d)));
  const adv = c.v * dt / Math.max(0.5, 1 - c.d * A.k);
  const before = c.s;
  c.s = path.wrap(c.s + adv); c.dist += adv;
  if (c.s < before - L / 2) c.lap++;
  // pit: turn in at the entry on the planned lap
  if (P.zoneLen > 0 && c.lap === c.pitLap && c.stops === 0 && scene === 'race' && q.get('nopit') !== '1') {
    const toEntry = path.delta(c.s, P.entryS);
    if (toEntry < 2 && toEntry > -12) startPit(c);
  }
}
function stepWorld(dt) {
  snap.t += dt;
  if (snap.phase === 'grid') {
    tGrid += dt;
    if (!q.has('lights')) { snap.lights = tGrid < 2.5 ? 0 : Math.min(5, 1 + Math.floor((tGrid - 2.5) / 1)); if (tGrid > 8.4) { snap.phase = 'racing'; snap.lights = null; snap.events.unshift({ id: 1, t: snap.t, lap: 1, type: 'start', text: 'Lights out' }); } }
    return;
  }
  if (sc && sc.out) { sc.v = Math.min(62, prof.at(sc.s) * 0.62); sc.d = line.at(sc.s, 'd'); sc.s = path.wrap(sc.s + sc.v * dt); }
  for (const c of cars) { if (c.launch > 0 && c.v === 0 && scene === 'grid') { c.launch -= dt; continue; } stepCar(c, dt); }
  const order = cars.slice().sort((a, b) => b.dist - a.dist);
  order.forEach((c, i) => { c.pos = i + 1; c.interval = i ? (order[i - 1].dist - c.dist) / Math.max(20, c.v) : 0; c.gap = i ? (order[0].dist - c.dist) / Math.max(20, c.v) : 0; });
  snap.lap = Math.max(1, order[0].lap);
}
// scene presets
if (scene === 'pitstop') {
  const id = q.get('focus') || playerDrivers[1];
  const c = byId.get(id), box = P.box(teamIdx(c.teamId), {});
  c.s = box.s; c.d = box.d; c.v = 0; c.inPit = true; c.pitPhase = 'stop'; c.stops = 1;
  c._pit = { phase: 'stop', box: { s: box.s, d: box.d }, real: box, stopT: num('dur', 2.6), hold: q.get('hold') !== '0', t: num('pt', 1.1), to: tyreFor() || 'H' };
  c.pit = { t: c._pit.t, dur: c._pit.stopT, to: c._pit.to };
  // one more car coming down the lane, and one stacked behind if asked
  const o = cars.find(x => x.teamId !== c.teamId && !x.isPlayer);
  if (o && q.get('lane') !== '0') { o.s = path.wrap(box.s - 60); o.d = P.laneD(o.s) ?? o.d; o.v = P.limit; startPit(o); o._pit.phase = 'in'; }
  if (q.get('stack') === '1') { const m = cars.find(x => x.teamId === c.teamId && x !== c); m.s = path.wrap(box.s - 7.5); m.d = box.d; m.v = 0; m.inPit = true; m.pitPhase = 'in'; m._pit = { phase: 'stop', box: { s: m.s, d: m.d }, real: box, stopT: 2.5, hold: true, wait: true, t: 0 }; }
}
if (scene === 'finish') { snap.phase = 'racing'; snap.lap = snap.totalLaps; }

// ---------------------------------------------------------------------------------------------- drive the view
if (q.get('cam')) view.setCamera(q.get('cam'));
if (q.get('focus')) view.setFocus(q.get('focus'));
if (q.get('safe') === '1') { const w = stage.clientWidth, h = stage.clientHeight; if (w > 700) view.setSafeArea({ left: 250 / w, right: 0, top: 0, bottom: 230 / h * 0.5 }); }
if (q.get('fixed') !== '0') view.fixedResolution = q.has('t') || q.get('hud') === '0';
const STEP = 1 / 60;
function advance(ms, draw = true) {
  let left = ms / 1000;
  while (left > 1e-6) {
    const dt = Math.min(STEP, left); left -= dt;
    for (let i = 0, n = Math.max(1, Math.round(snap.speed)); i < n; i++) stepWorld(dt * snap.speed / n);
    view.update(snap, dt);
  }
  if (draw) view.render();
  window.__stats = view.stats();
}
// run-in without pictures, then a second with the director live
{
  const t = num('t', 0);
  const skip = window.__skipRender; window.__skipRender = true;
  if (t > 0) { const sp = snap.speed; for (let left = t; left > 0; left -= STEP) stepWorld(STEP); snap.speed = sp; }
  if (scene === 'finish') { snap.phase = 'finished'; snap.flag = 'chequered'; }
  view.update(snap, 0);
  view.director.cutNow();
  advance(num('settle', 1200), false);
  // near=<seconds>: run on (no pictures) until the focus car fills at least size= of the picture width and sits inside the middle of it
  if (q.has('near')) {
    const cam = view.camera3d, want = num('size', 0.3), v = cam.position.clone();
    for (let left = num('near', 30); left > 0; left -= 0.05) {
      advance(50, false);
      const c = view.cars.find(k => (k.id || k.driverId) === view.focusId); if (!c) break;
      v.set(c.x, c.y + 0.4, c.z); const d = v.distanceTo(cam.position);
      // heading from the last step; side = how square-on the car is to the lens (1 = pure profile), front = it comes towards the camera
      const first = c._px === undefined, hx = c.x - (first ? c.x : c._px), hz = c.z - (first ? c.z : c._pz), hl = Math.hypot(hx, hz) || 1; c._px = c.x; c._pz = c.z;
      if (first || hl < 0.01) continue;
      const tx = (c.x - cam.position.x) / d, tz = (c.z - cam.position.z) / d, along = (hx * tx + hz * tz) / hl, side = Math.sqrt(Math.max(0, 1 - along * along));
      v.project(cam);
      const frac = (5.4 * side + 1.9 * Math.abs(along)) / (2 * d * Math.tan(cam.fov * Math.PI / 360) * cam.aspect);
      if (frac >= want && side > num('sidemin', 0.6) && along < 0.2 && Math.abs(v.x) < 0.45 && Math.abs(v.y) < 0.5 && v.z < 1) { window.__near = { frac: Math.round(frac * 100) / 100, t: snap.t }; break; }
    }
  }
  window.__skipRender = skip;
}
view.render(); view.render();
window.__stats = view.stats(); if (window.__near) window.__stats.near = window.__near;
window.__view = view; window.__snap = snap;
window.advanceTime = ms => advance(ms, true);
window.render_game_to_text = () => JSON.stringify({ circuit: circuitId, t: snap.t, phase: snap.phase, lights: snap.lights, camera: view.camera, shot: view.shot, focus: view.focusId, weather, stats: view.stats() });

// dev controls
const bar = document.getElementById('bar'), info = document.getElementById('info');
const btn = (label, fn, on) => { const b = document.createElement('button'); b.textContent = label; b.addEventListener('click', () => { fn(); paint(); }); b._on = on; bar.appendChild(b); return b; };
for (const m of view.cameras) btn(m, () => view.setCamera(m), () => view.camera === m);
for (const x of [0, 1, 2, 4, 8, 16]) btn(x ? x + 'x' : 'pause', () => { snap.paused = x === 0; if (x) snap.speed = x; }, () => (x === 0 ? snap.paused : !snap.paused && snap.speed === x));
for (const ql of ['low', 'med', 'high']) btn(ql, () => view.setQuality(ql), () => view.quality === ql);
btn('dry', () => { weather.rain = 0; weather.wetness = 0; weather.line = 0; }, () => weather.rain === 0 && weather.wetness === 0);
btn('light rain', () => { weather.rain = 0.3; weather.wetness = 0.4; weather.line = 0.35; }, () => weather.rain === 0.3);
btn('heavy rain', () => { weather.rain = 0.9; weather.wetness = 0.95; weather.line = 0.95; }, () => weather.rain === 0.9);
btn('drying', () => { weather.rain = 0; weather.wetness = 0.55; weather.line = 0.12; }, () => weather.rain === 0 && weather.wetness === 0.55);
btn('unlock car', () => view.setFocus(null), () => !view.lockedId);
function paint() { for (const b of bar.children) b.classList.toggle('on', !!(b._on && b._on())); }
view.onPick(id => { view.setFocus(id); paint(); });
paint();
window.__ready = true;
if (q.get('live') !== '0' && !q.has('still')) {
  let last = performance.now(), n = 0;
  const loop = now => {
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (!snap.paused) for (let i = 0, k = Math.max(1, Math.round(snap.speed)); i < k; i++) stepWorld(dt * snap.speed / k);
    view.update(snap, dt); view.render();
    if (++n % 20 === 0) { const s = view.stats(); window.__stats = s; info.textContent = `${circuitId} [${s.quality}] ${s.fps} fps ${s.frameMs} ms\ncalls ${s.calls} tris ${s.triangles} pr ${s.pixelRatio}\n${s.shot ? s.shot.label : ''} ${s.shot ? s.shot.subject : ''}\nlod ${s.lods.join('/')} cams ${s.trackCams}`; }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
