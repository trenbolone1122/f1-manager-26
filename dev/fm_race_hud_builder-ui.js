// Race HUD harness (fm_race_hud_builder). No WebGL: a stand-in picture, the HUD, and a model that feeds it.
//   ?type=race|sprint|quali|sprintQuali|practice  &laps=14  &weather=dry|wet|showers  &team=ferrari  &circuit=monza
//   &speed=4       start speed
//   &model=fake    (default) the small stand-in model in dev/fm_race_hud_builder-fake.js
//   &model=real    js/race/model.js createRace with a config from dev/fixtures (&fixture=weekend&session=race)
//   &manual=1      no animation loop: drive time with window.advanceTime(ms)
// window.__fm = { race, ui, config, api, log }   window.advanceTime(ms) steps the model and repaints.
import { createRaceUI } from '../js/race/ui.js';
import { circuitById } from '../js/circuits/index.js';
import * as STRAT from '../js/strategy.js';
import { fakeConfig, createFakeRace } from './fm_race_hud_builder-fake.js';

const q = new URLSearchParams(location.search);
const container = document.getElementById('session');
const stage = document.createElement('div'); stage.className = 'rc-stage'; container.appendChild(stage);
const log = [];

// Update 12, &cars=24: a session with a founded twelfth team. Its name, code and colours are in config.teams only, the way
// sessionConfig gives them for a career that founded one; the page does not register it in the season data, so nothing here
// can lean on a table of the 11 real teams. &mine=team12 puts the player in it. Its two drivers are the first two real
// drivers of the season data with no seat in the session.
async function addTwelfth(config, mine) {
  const { driverById } = await import('../js/data/season.js');
  const taken = new Set(config.entries.map((e) => e.driverId));
  const free = Object.values(driverById).filter((d) => !taken.has(d.id) && d.code && d.last).slice(0, 2);
  const tmpl = config.entries.filter((e) => e.teamId === 'cadillac');
  const vis = { ...config.teams.cadillac, id: 'team12', name: 'Northern Lights Grand Prix', short: 'Northern Lights', code: 'NLG', chassis: 'NL01', color: '#19C3B1', color2: '#F2C14E', custom: true,
    drivers: free.map((d) => d.id), sponsors: [], livery: { base: '#0E2A33', secondary: '#19C3B1', accent: '#F2C14E', finish: 'gloss', design: 'split' } };
  delete vis.logo; delete vis.look;
  config.teams.team12 = vis;
  free.forEach((d, i) => {
    const t = tmpl[i] || tmpl[0];
    config.entries.push({ ...t, driverId: d.id, teamId: 'team12', code: d.code, num: d.num, color: vis.color, first: d.first, last: d.last, name: d.name || `${d.first} ${d.last}`, teamName: vis.short, paceQ: t.paceQ + 0.004, paceR: t.paceR + 0.004 });
    config.drivers[d.id] = { ...d, team: 'team12', role: 'race', seat: 'race' };
    if (config.prep && config.prep[t.driverId]) config.prep[d.id] = JSON.parse(JSON.stringify(config.prep[t.driverId]));
  });
  if (Array.isArray(config.grid)) for (const d of free) if (!config.grid.includes(d.id)) config.grid.push(d.id);
  if (config.setupFx && config.setupFx.cadillac != null) config.setupFx.team12 = config.setupFx.cadillac;
  if (mine) { config.playerTeamId = 'team12'; config.playerDrivers = free.map((d) => d.id); }
}
// Update 10, &gucci=1: Alpine in the Gucci look. The session's team visual carries the name, the colours and the logo key, the way
// teamVisual gives them in a career where Gucci is Alpine's title partner. &mine=alpine puts the player in that team.
async function gucciAlpine(config, mine) {
  const a = config.teams.alpine; if (!a) return;
  let look = null;
  try { const LS = await import('../js/livery-slots.js'); look = LS.TEAM_LOOKS && LS.TEAM_LOOKS.alpine && LS.TEAM_LOOKS.alpine.gucci; } catch (e) { /* stand-in shades below */ }
  const color = (look && look.color) || '#C9A227', color2 = (look && look.color2) || '#0B6B3A';
  config.teams.alpine = { ...a, name: 'Gucci Racing Alpine Formula One Team', short: 'Alpine', look: 'gucci', logo: 'alpine-gucci', color, color2 };
  for (const e of config.entries) if (e.teamId === 'alpine') { e.color = color; e.teamName = 'Alpine'; }
  if (mine) { config.playerTeamId = 'alpine'; config.playerDrivers = config.entries.filter((e) => e.teamId === 'alpine').map((e) => e.driverId); }
}

async function build() {
  const model = q.get('model') || 'fake';
  if (model === 'real') {
    const [{ createRace }, core] = await Promise.all([import('../js/race/model.js'), import('../js/mgr/game.js')]);
    const text = await (await fetch(`./fixtures/${q.get('fixture') || 'weekend'}.json`)).text();
    const game = core.game || core.default || core;
    const state = game.deserialize ? game.deserialize(text) : JSON.parse(text);
    const config = game.sessionConfig(state, q.get('session') || 'race');
    if (q.get('laps')) config.laps = +q.get('laps');
    if (q.get('cars') === '24') await addTwelfth(config, q.get('mine') === 'team12');
    if (q.get('gucci')) await gucciAlpine(config, q.get('mine') === 'alpine');
    // &staff=set: practice terms for the player's cars as people.practiceStaff gives them (strong on the first car, weak on the second);
    // &staff=none: the session says nothing about where the cars start (a session from before Update 16)
    if (q.get('staff') === 'none' || q.get('staff') === 'old') delete config.practiceFx;
    if (q.get('staff') === 'set' && config.type === 'practice') {
      const [a, b] = config.playerDrivers;
      config.practiceFx = { ...(config.practiceFx || {}),
        [a]: { start: { setup: 0.52, knowledge: 0.41, tyreData: 0.41 }, yield: { setup: 1.18, knowledge: 1.12, tyreData: 1.13 }, why: ['Peter Bonnington 93', 'Adrian Newey 99', 'simulator level 5'],
          whyBy: { setup: ['Peter Bonnington 93', 'Adrian Newey 99', 'simulator level 5'], knowledge: ['Peter Bonnington, communication 95', '434 starts', 'consistency 92'], tyreData: ['Peter Bonnington, feedback 92', 'Jonathan Wheatley 93'] } },
        [b]: { start: { setup: 0.24, knowledge: 0.3, tyreData: 0.31 }, yield: { setup: 0.87, knowledge: 0.93, tyreData: 0.95 }, why: ['Alexandre Iliopoulos 78', 'simulator level 3', 'Alan Permane 82'],
          whyBy: { setup: ['Alexandre Iliopoulos 78', 'simulator level 3', 'Alan Permane 82'], knowledge: ['Alexandre Iliopoulos, communication 78', 'consistency 85', '89 starts'], tyreData: ['Riccardo Adami, feedback 80', '8 races together', 'Andy Stevenson 84'] } } };
    }
    // live as in js/race/session.js: qualifying waits between segments for the player to go on
    const race = createRace({ ...config, live: true });
    // &staff=old: a session and a result as they were before Update 16 (no start, no reasons)
    if (q.get('staff') === 'old') {
      const snap = race.snapshot.bind(race), res = race.result.bind(race);
      race.snapshot = () => { const s = snap(); for (const c of s.cars) if (c.q) { delete c.q.prepStart; delete c.q.prepWhy; } return s; };
      race.result = () => { const r = res(); if (r) delete r.prepInfo; return r; };
    }
    return { config, race, real: true };
  }
  const config = fakeConfig({ type: q.get('type') || 'race', circuitId: q.get('circuit') || 'monza', laps: +(q.get('laps') || 14), teamId: q.get('team') || 'ferrari', weather: q.get('weather') || 'showers', seed: +(q.get('seed') || 7) });
  if (q.get('retire')) config.retirePlayer = true;      // one of the player's cars retires on lap 2
  let circuit = null; try { circuit = await circuitById[config.circuitId].load(); } catch (e) { circuit = null; }
  return { config, race: createFakeRace(config, circuit), real: false };
}

const { config, race, real } = await build();
const settings = { quality: 'low', sound: true };
let speed = +(q.get('speed') || 1), paused = false;
const api = {
  command: (cmd) => { log.push(cmd); return race.command(cmd); },
  setSpeed: (x) => { speed = x; if (race.setSpeed) race.setSpeed(x); },
  pause: () => { paused = true; if (race.pause) race.pause(); },
  resume: () => { paused = false; if (race.resume) race.resume(); },
  focus: (id) => { log.push({ type: 'focus', id }); },
  camera: (name) => { log.push({ type: 'camera', name }); },
  quit: () => { log.push({ type: 'quit' }); ui.dispose(); container.insertAdjacentHTML('beforeend', '<p id="left" style="position:absolute;inset:0;display:grid;place-items:center;color:#fff;font:600 18px var(--font-body)">Session left</p>'); stop = true; },
  finish: () => { log.push({ type: 'finish' }); ui.dispose(); container.insertAdjacentHTML('beforeend', '<p id="left" style="position:absolute;inset:0;display:grid;place-items:center;color:#fff;font:600 18px var(--font-body)">Session complete</p>'); stop = true; },
  result: () => race.result(),
  save: q.get('save') === 'none' ? undefined : () => new Promise((res) => setTimeout(() => res(q.get('save') === 'fail' ? { ok: false, text: 'Could not reach the save service' } : { ok: true }), 300)),
  strategy: STRAT,
  settings,
  set: (k, v) => { settings[k] = v; log.push({ type: 'set', k, v }); },
};
if (race.setSpeed) race.setSpeed(speed);

const ui = createRaceUI(container, { config, api });
let stop = false, clock = 0; const manual = !!q.get('manual');
function advance(ms) {
  if (stop) return;
  let left = paused ? 0 : (ms / 1000) * speed;
  if (real) { if (left > 0) race.step(left); }
  else while (left > 1e-6) { const h = Math.min(0.1, left); race.step(h); left -= h; }
  const snap = race.snapshot(); if (real) { snap.speed = speed; snap.paused = paused; }
  if (manual) { clock += ms; ui.update(snap, clock); } else ui.update(snap);
}
window.advanceTime = (ms) => { let n = Math.max(1, Math.round(ms / 100)); const each = ms / n; while (n-- > 0) advance(each); ui.refresh && ui.refresh(); };
window.__fm = { race, ui, config, api, log, get speed() { return speed; }, get paused() { return paused; } };
ui.update(race.snapshot(), manual ? 0 : undefined);
if (!manual) {
  let prev = performance.now();
  const loop = (now) => { if (stop) return; advance(Math.min(100, now - prev)); prev = now; requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
}
window.__ready = true;
