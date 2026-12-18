// Live session harness (fm_race_engineer): js/race/session.js runSession with the real model, view and HUD.
//   ?type=race|sprint|quali|sprintQuali|practice  &circuit=monza  &laps=12  &team=ferrari  &seed=3  &speed=1
//   &weather=dry|auto|rain|wet|clearing|showers   (auto: the circuit's climate for the date)   &date=2026-09-06
//   &radar=miss   with a weather preset: the forecast sees only the rain falling at the start
//   &q=low|med|high   &nogl=1 (overhead picture instead of 3D)
//   &autostart=0   a race waits on the grid for "Start race", as in the game (this page starts on its own by default)
//   &cars=24   a twelfth team (id team12, Tsunoda and Camara) joins the grid; &team=team12 runs it
//   &fixture=weekend&session=race   use game.sessionConfig on a state from dev/fixtures instead
// Hooks from the session: window.render_game_to_text(), window.advanceTime(ms), window.__skipRender, window.__fm.
// After the session: window.__result (the SessionResult) and window.__sessionDone = true.
import { runSession } from '../js/race/session.js';
import { weekendWeather, sessionWeather } from '../js/race/weekend.js';
import { rainAtKeys } from '../js/race/weather.js';
import { TEAMS, DRIVERS, CALENDAR, registerTeam } from '../js/data/season.js';
import * as SIM from '../js/sim.js';

const q = new URLSearchParams(location.search);
const KEYS = {
  dry: [[-0.3, 0], [1.5, 0]], wet: [[-0.3, 0.5], [1.5, 0.5]],
  rain: [[-0.3, 0], [0.28, 0], [0.4, 0.55], [1.5, 0.55]], clearing: [[-0.3, 0.5], [0.2, 0.5], [0.32, 0], [1.5, 0]],
  showers: [[-0.3, 0], [0.2, 0], [0.3, 0.6], [0.5, 0.6], [0.6, 0], [1.5, 0]],
};

async function build() {
  if (q.get('fixture')) {
    const game = await import('../js/mgr/game.js');
    const text = await (await fetch(`./fixtures/${q.get('fixture')}.json`)).text();
    const state = game.deserialize ? game.deserialize(text) : JSON.parse(text);
    const config = game.sessionConfig(state, q.get('session') || 'race');
    if (q.get('laps')) config.laps = +q.get('laps');
    return config;
  }
  const type = q.get('type') || 'race', circuitId = q.get('circuit') || 'monza', teamId = q.get('team') || 'ferrari', seed = +(q.get('seed') || 3);
  const teams = {}, drivers = {};
  const list = TEAMS.slice();
  if (q.get('cars') === '24') list.push(registerTeam({ id: 'team12', name: 'Test Grand Prix', short: 'Test GP', code: 'TGP', chassis: 'TGP-01', pu: 'Ferrari', base: 'Silverstone, United Kingdom', principal: 'Test Principal',
    color: '#19C3B2', color2: '#101820', drivers: ['tsunoda', 'camara'], perf: { pace: 52, reliability: 66, power: 90, aero: 50, tyreWear: 72 }, sponsors: [],
    livery: { base: '#19C3B2', secondary: '#101820', accent: '#FFFFFF', finish: 'gloss', design: 'split' }, custom: true, since: 2027, follow: 'name' }));
  for (const t of list) { teams[t.id] = { ...t }; for (const id of t.drivers) drivers[id] = { ...DRIVERS.find((d) => d.id === id), team: t.id }; }
  const seats = list.flatMap((t) => t.drivers.map((d) => ({ driverId: d, teamId: t.id })));
  const entries = SIM.applyForm(SIM.buildEntries({ grid: seats }), seed).map((e) => ({ ...e, pit: 0.6, strategy: 0.6 }));
  const grid = entries.slice().sort((a, b) => a.paceQ - b.paceQ).map((e) => e.driverId);
  const info = SIM.circuitInfo(circuitId), date = q.get('date') || '2026-09-06';
  const wx = q.get('weather') || 'dry';
  let weather = sessionWeather(weekendWeather({ circuitId, date, seed, sessions: [{ id: type, type }] }), type);
  if (KEYS[wx]) {
    // the preset replaces the hidden timeline, so the forecast is redrawn from it (an honest radar; add &radar=miss for one that sees only the rain already falling)
    const n = (weather.forecast || []).length || 6, dur = weather.dur || 5400, miss = q.get('radar') === 'miss';
    const forecast = Array.from({ length: n }, (_, b) => { const x = (b + 0.5) / n, rain = rainAtKeys(KEYS[wx], x), on = rain > 0.03 && (!miss || b === 0);
      return { t0: Math.round(b / n * dur), t1: Math.round((b + 1) / n * dur), rain: on ? Math.round(rain * 100) / 100 : 0, chance: on ? 0.9 : rain > 0.03 ? 0.2 : 0.03 }; });
    const labels = { dry: 'Dry', wet: 'Rain throughout', rain: 'Rain expected later', clearing: 'Wet start, drying later', showers: 'Showers expected' };
    weather = { ...weather, chance: wx === 'dry' ? 0 : 0.9, summary: labels[wx], forecast, actual: { kind: wx, keys: KEYS[wx] } };
  }
  if (wx === 'dry') weather = { ...weather, chance: 0, forecast: (weather.forecast || []).map((f) => ({ ...f, rain: 0, chance: 0 })) };
  const cal = CALENDAR.find((r) => r.circuit === circuitId) || {};
  return { type, season: 2026, round: { round: cal.round || 1, id: cal.id || circuitId, name: cal.name || 'Grand Prix', official: cal.official, circuit: circuitId, cc: cal.cc, date, laps: info.laps }, circuitId, entries, teams, drivers, grid,
    laps: +(q.get('laps') || Math.max(5, Math.round(info.laps * 0.25))), playerTeamId: teamId, playerDrivers: teams[teamId].drivers.slice(),
    settings: { raceLength: 25, difficulty: 50, quality: q.get('q') || 'auto', speed: +(q.get('speed') || 1) }, seed, weather };
}

const config = await build();
window.__config = config;
window.__settings = [];
runSession({ ...config, autoStart: q.get('autostart') !== '0', container: document.getElementById('session'), save: async () => ({ ok: true, text: 'Saved' }), onSetting: (key, value) => window.__settings.push([key, value]) }).then((result) => {
  window.__result = result; window.__sessionDone = true;
  const own = result.classification.filter((r) => config.playerDrivers.includes(r.driverId)).map((r) => `${r.driverId} P${r.pos} ${r.status}`).join(', ');
  const p = document.createElement('p'); p.id = 'done'; p.textContent = `Session over. completed: ${result.completed}\n${own}`; document.body.appendChild(p);
}, (e) => { window.__sessionError = String(e && e.stack || e); console.error(e); const p = document.createElement('p'); p.id = 'done'; p.textContent = 'The session stopped: ' + (e && e.message); document.body.appendChild(p); });
