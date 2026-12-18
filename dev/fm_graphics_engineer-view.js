// Dev only (fm_graphics_engineer): the race view driven by a small stand-in field, for look development and screenshots.
// Not part of the game flow. Query: c=circuit id, q=low|med|high|auto, cam=auto|tv|chase|onboard|heli|pit, focus=driverId,
// scene=race|grid|pitstop|finish, s=lap position of the leader at the start (m), t=seconds to run before the first picture,
// speed=time factor, rain, wet, line (0..1), sc=1 (safety car out), lights=0..5, hud=0 (hide the dev controls),
// safe=1 (apply the HUD safe areas of the desktop layout), pt=seconds into the pit stop, gap=mean gap in metres.
// Hooks: window.__ready, window.advanceTime(ms), window.__stats, window.__view, window.__snap, window.__errors
import { createRaceView } from '../js/race/view.js';
import { circuitById } from '../js/circuits/index.js';
import { TEAMS, DRIVERS, registerTeam } from '../js/data/season.js';
import { boxIndexOf } from '../js/scenery/teamlook.js';
import { GARAGE_AHEAD } from '../js/pitmotion.js';
import * as AI from '../js/ai.js';
import * as THREE from 'three';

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
// move=hamilton:williams : the driver races for another team (he swaps seats with that team's first driver)
if (q.get('move')) {
  const [dId, tId] = q.get('move').split(':'), e = entries.find(x => x.driverId === dId), o = entries.find(x => x.teamId === tId);
  if (e && o && e.teamId !== tId) { o.teamId = e.teamId; e.teamId = tId; }
}
const stage = document.getElementById('stage');
// found=1 : a twelfth team joins the grid (id team12, Tsunoda and Camara, the stand-in of dev/fm_race_engineer-session);
// found=Name:Short:CODE:rrggbb:rrggbb names and colours it. team=team12 makes it the player's team.
// With state=<fixture> a team the career founded joins by itself, with its own drivers.
const founded = [], driversArg = {};
if (q.get('found')) {
  const f = q.get('found').split(':'), hx = (v, d) => (/^[0-9a-f]{6}$/i.test(v || '') ? '#' + v : d);
  const def = registerTeam({ id: 'team12', name: f[0] && f[0] !== '1' ? f[0] : 'Test Grand Prix', short: f[1] || 'Test GP', code: f[2] || 'TGP', chassis: 'TGP-01', pu: 'Ferrari', base: 'Silverstone, United Kingdom', principal: 'Test Principal',
    color: hx(f[3], '#19C3B2'), color2: hx(f[4], '#101820'), drivers: ['tsunoda', 'camara'], perf: { pace: 52, reliability: 66, power: 90, aero: 50, tyreWear: 72 }, sponsors: [],
    livery: { base: hx(f[3], '#19C3B2'), secondary: hx(f[4], '#101820'), accent: '#FFFFFF', finish: 'gloss', design: 'classic' }, custom: true });
  founded.push(def);
}
// slots=crewSuit:perplexity,pitGantry:visa,garage:none ... : the player team's partner positions, as the livery screen would save them
const teamsArg = {};
// state=<fixture> : the team visuals of a saved career (dev/fixtures/<fixture>.json), built the way the race session builds them
if (q.get('state')) {
  const game = await import('../js/mgr/game.js'), text = await (await fetch(`./fixtures/${q.get('state')}.json`)).text();
  const st = game.deserialize ? game.deserialize(text) : JSON.parse(text);
  for (const t of TEAMS) teamsArg[t.id] = game.teamVisual(st, t.id);
  for (const id of Object.keys(st.teams || {})) {
    if (TEAMS.some(t => t.id === id) || founded.length) continue;
    const cfg = game.sessionConfig(st, 'race'), mine = (cfg.entries || []).filter(e => e.teamId === id);
    for (const e of mine) driversArg[e.driverId] = cfg.drivers[e.driverId];
    founded.push(Object.assign({}, game.teamVisual(st, id), { id, drivers: mine.map(e => e.driverId), visual: cfg.teams[id] }));
  }
}
for (const def of founded) {
  teamsArg[def.id] = def.visual || def;
  for (const id of def.drivers) entries.push({ driverId: id, teamId: def.id, pace: 50 });
}
const allTeams = TEAMS.concat(founded);
const playerDrivers = allTeams.find(t => t.id === playerTeam).drivers.slice();
if (q.get('slots')) {
  const t = allTeams.find(x => x.id === playerTeam), slots = {};
  for (const part of q.get('slots').split(',')) { const [k, v] = part.split(':'); if (k) slots[k] = !v || v === 'none' ? null : v; }
  // on top of a career's visual (state=) the given positions are added to the ones it has
  const cur = teamsArg[playerTeam];
  teamsArg[playerTeam] = Object.assign({}, t, cur, { livery: Object.assign({}, t.livery, cur && cur.livery, { slots: cur && cur.livery && cur.livery.slots ? Object.assign({}, cur.livery.slots, slots) : slots }) });
}
// board=8:52 : the player team's partner board with that many headline and standard names (brands that have artwork);
// boards=3:20 : the same for every other team; rows=1 : a career's flat board list (state=) with its first eight as headline row
if (q.get('board') || q.get('boards') || q.get('rows')) {
  const { BRAND_IDS } = await import('../js/data/brand-assets.js');
  const give = (tId, spec, off) => {
    const [nt, nr] = spec.split(':').map(Number), t = allTeams.find(x => x.id === tId), cur = Object.assign({}, t, teamsArg[tId]);
    const pick = (n, o) => Array.from({ length: n }, (_, k) => BRAND_IDS[(o + k * 7) % BRAND_IDS.length]).filter((b, k, a) => a.indexOf(b) === k);
    const top = pick(nt || 0, off), row = pick(nr || 0, off + 3).filter(b => !top.includes(b));
    teamsArg[tId] = Object.assign(cur, { livery: Object.assign({}, cur.livery, { boardRows: { top, row }, board: top.concat(row) }) });
  };
  if (q.get('boards')) allTeams.forEach((t, i) => { if (t.id !== playerTeam) give(t.id, q.get('boards'), 11 + i * 13); });
  if (q.get('board')) give(playerTeam, q.get('board'), 0);
  if (q.get('rows')) for (const t of allTeams) { const v = teamsArg[t.id], lv = v && v.livery; if (lv && Array.isArray(lv.board) && !lv.boardRows) teamsArg[t.id] = Object.assign({}, v, { livery: Object.assign({}, lv, { boardRows: { top: lv.board.slice(0, 8), row: lv.board.slice(8) } }) }); }
}
// look=alpine:gucci : the team carries a look (js/livery-slots.js TEAM_LOOKS), as the game state does from 2027
// paint=alpine:112233:ddeeff : the team is repainted by the player (base, secondary); wins over a look
if (q.get('look')) {
  const { TEAM_LOOKS } = await import('../js/livery-slots.js');
  for (const part of q.get('look').split(',')) {
    const [tId, lId] = part.split(':'), t = TEAMS.find(x => x.id === tId), lk = TEAM_LOOKS && TEAM_LOOKS[tId] && TEAM_LOOKS[tId][lId];
    if (t && lk) teamsArg[tId] = Object.assign({}, t, teamsArg[tId], { look: lId, logo: lk.logo, color: lk.color, color2: lk.color2 });
  }
}
if (q.get('paint')) {
  const [tId, b, s2] = q.get('paint').split(':'), t = TEAMS.find(x => x.id === tId);
  if (t) { const cur = Object.assign({}, t, teamsArg[tId]); teamsArg[tId] = Object.assign(cur, { livery: Object.assign({}, cur.livery, { colors: { base: '#' + b, secondary: '#' + (s2 || 'ffffff') } }) }); }
}
const view = await createRaceView(stage, { circuit: circuitId, cars: entries.map(e => ({ driverId: e.driverId, teamId: e.teamId })), playerDrivers, quality: q.get('q') || 'auto', teams: teamsArg, drivers: driversArg });
const path = view.path, L = path.length, P = path.pit;
const line = AI.buildRaceLine(path), zones = AI.buildZones(path, line);
const cal = AI.calibrate(path, line, zones, circuitById[circuitId].targetLap || path.circuit.targetLap);
const prof = cal.profile;
const teamIdx = boxIndexOf;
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
if (scene === 'garage') {
  // practice: the focus team and its neighbours wait in the garage, the rest are out on track
  const id = q.get('focus') || playerDrivers[1], me = byId.get(id), ti = teamIdx(me.teamId);
  for (const c of cars) {
    const i = teamIdx(c.teamId);
    if (Math.abs(i - ti) > 1) { c.q = { state: 'flying' }; continue; }
    const box = P.box(i, {}), n = cars.filter(x => x.teamId === c.teamId).indexOf(c);
    // Match timed.js apronStop: Watch rolls the car back from its stop to the door.
    const door = path.wrap(box.s + (n === 1 ? 4.3 : -4.3)), k = path.at(door, {}).k || 0;
    c.s = path.wrap(door + GARAGE_AHEAD / Math.max(0.5, 1 - box.d * k)); c.d = box.d; c.v = 0; c.inPit = true; c.pitPhase = 'stop'; c.q = { state: 'garage' };
    c._pit = { phase: 'stop', box: { s: c.s, d: c.d }, real: box, stopT: 1e9, hold: true, t: 0, to: null };
  }
}
if (scene === 'finish') { snap.phase = 'racing'; snap.lap = snap.totalLaps; }

// ---------------------------------------------------------------------------------------------- drive the view
// where the focus car (and the team board behind it in the garage) lands in the picture, in CSS px: for the framing tests
window.__frame = () => {
  const cam = view.camera3d, W = stage.clientWidth, H = stage.clientHeight, v = new THREE.Vector3();
  cam.updateMatrixWorld(true); cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
  const bb = pts => { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const p of pts) { v.set(p[0], p[1], p[2]).project(cam); const x = (v.x * 0.5 + 0.5) * W, y = (0.5 - v.y * 0.5) * H; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } return [x0, y0, x1, y1].map(n => Math.round(n)); };
  const c = view.cars.find(x => x.id === view.focusId) || view.cars[0], fx = Math.sin(c.h), fz = Math.cos(c.h), pts = [];
  for (const u of [-2.8, 2.8]) for (const w of [-1, 1]) for (const y of [0, 1]) pts.push([c.x + fx * u + fz * w, c.y + y, c.z + fz * u - fx * w]);
  let board = null, bd = 14;
  for (const g of (view.track.scenery && view.track.scenery.garageBoards) || []) { const d = Math.hypot((g.pts[0][0] + g.pts[2][0]) / 2 - c.x, (g.pts[0][2] + g.pts[2][2]) / 2 - c.z); if (d < bd && view.cars.some(x => x.id === c.id) ) { bd = d; board = g; } }
  // the partner board above it (update 11): the part of the wall over the team board, up to its top edge
  const mid = board ? (board.pts[0][1] + board.pts[2][1]) / 2 : 0;
  const partners = board && board.above ? bb(board.pts.map(p => [p[0], p[1] > mid ? p[1] + board.above - 0.08 : p[1] + 2 * (mid - p[1]), p[2]])) : null;
  return { car: bb(pts), board: board ? bb(board.pts) : null, partners, shot: view.shot && view.shot.type, safe: view.safeArea, size: [W, H] };
};
if (q.get('cam')) view.setCamera(q.get('cam'));
if (q.get('focus')) view.setFocus(q.get('focus'));
if (q.get('safe') === '1') { const w = stage.clientWidth, h = stage.clientHeight; if (w > 700) view.setSafeArea({ left: 250 / w, right: 0, top: 0, bottom: 230 / h * 0.5 }); }
// rect=x,y,w,h (CSS px): the clear rectangle a HUD would leave; everything outside it is dimmed like panels (mask=0: outline only)
if (q.get('rect')) {
  const [rx, ry, rw, rh] = q.get('rect').split(',').map(Number);
  view.setSafeArea({ x: rx, y: ry, width: rw, height: rh });
  const m = document.createElement('div');
  m.style.cssText = `position:absolute;left:${rx}px;top:${ry}px;width:${rw}px;height:${rh}px;pointer-events:none;z-index:5;outline:1px solid rgba(255,255,255,.55);` + (q.get('mask') === '0' ? '' : 'box-shadow:0 0 0 4000px rgba(8,10,16,.72);');
  stage.style.overflow = 'hidden'; stage.appendChild(m);
}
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
  if (q.get('top')) view.director.pitOverhead = q.get('top') === '1';
  if (q.get('survey') !== '0') view.director.surveyAll();
  view.update(snap, 0);
  view.director.cutNow();
  advance(num('settle', 1200), false);
  window.__skipRender = skip;
}
// eye=lat,fwd,h,lat,fwd,h[,fov] : an inspection camera in the frame of the focus team's pit box (lat from the pit wall, positive on
// the track side, fwd along the lane, h above the ground): where it stands and what it looks at. For stills of the pit wall and garage.
if (q.get('eye')) {
  const e = q.get('eye').split(',').map(Number), path = view.path, pit = path.pit, ti = boxIndexOf(playerTeam);
  const b = pit.box(ti, {}), a = path.at(b.s, {}), ed = path.edge(b.s, path._newEdge ? path._newEdge() : {}), ts = ed.pitWallD - b.d < 0 ? -1 : 1;
  const P = (lat, fwd, h) => [a.x + a.nx * (ed.pitWallD + ts * lat) + a.tx * fwd, a.y + h, a.z + a.nz * (ed.pitWallD + ts * lat) + a.tz * fwd];
  const cam = view.camera3d, p0 = P(e[0], e[1], e[2]), p1 = P(e[3], e[4], e[5]);
  cam.position.set(p0[0], p0[1], p0[2]); cam.up.set(0, 1, 0); cam.lookAt(p1[0], p1[1], p1[2]);
  cam.fov = e[6] || 44; cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
}
// the partner boards draw their logos after the scene is up: wait for them before the first still
for (let k = 0; k < 150; k++) { const cs = view.stats().crew, bd = cs && cs.board; if (!bd || bd.drawn) break; await new Promise(r => setTimeout(r, 100)); }
view.render(); view.render();
window.__stats = view.stats();
window.__view = view; window.__snap = snap; window.__teams = teamsArg;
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
