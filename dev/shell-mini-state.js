// A small contract-shaped game state for the harness, used only until js/mgr/game.js exports newGame (fm_shell_builder).
import { TEAMS, CALENDAR } from '../js/data/season.js';

export async function miniState(teamId = 'ferrari') {
  const teams = {};
  for (const t of TEAMS) {
    teams[t.id] = { id: t.id, name: t.name, short: t.short, origName: t.name, color: t.color, color2: t.color2, isPlayer: t.id === teamId, drivers: [...t.drivers], reserve: null,
      staff: {}, academy: [], car: {}, facilities: {}, engine: {}, sponsors: [], livery: { slots: {}, colors: null, design: null, rev: 0 },
      finance: { cash: 120e6, ledger: [], season: { income: {}, costs: {}, capSpend: 0 } }, form: {} };
  }
  const state = { game: 'f1-manager-26', v: 1, meta: { id: 'mini', created: 0, updated: 0, name: 'Harness' }, manager: { name: 'Team Principal', cc: 'us', background: 'commercial', teamHistory: [] },
    teamId, season: 2026, date: '2026-02-16', phase: 'preseason', round: 0,
    calendar: CALENDAR.map(({ round, id, name, official, circuit, cc, date, laps, sprint }) => ({ round, id, name, official, circuit, cc, date, laps, sprint })),
    weekend: null, settings: { raceLength: 25, difficulty: 50, quality: 'auto', speed: 1, units: 'kmh', autosave: true }, rng: { seed: 1, n: {} },
    teams, drivers: {}, staff: {}, brands: {}, engines: {}, inbox: [], results: { 2026: [] }, standings: { drivers: {}, constructors: {} }, history: [], board: { objectives: [], confidence: 60 } };
  for (const name of ['car', 'people', 'commercial']) {
    try { const m = await import(`../js/mgr/${name}.js`); if (m.default && m.default.init) m.default.init(state); } catch (e) { console.warn(`[mini state] ${name}.init failed`, e); }
  }
  return state;
}
