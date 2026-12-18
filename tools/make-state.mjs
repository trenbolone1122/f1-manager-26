#!/usr/bin/env node
// F1 Manager 26: fixture states for the UI agents (fm_core_engineer). Plays a real career headless and writes saves to dev/fixtures:
//   preseason.json     a fresh career on its first day (16 February 2026), nothing read yet
//   midseason.json     between two races in the middle of the first season
//   weekend.json       a sprint weekend that has just opened: practice is next
//   weekend-quali.json the same weekend with practice, sprint qualifying and the sprint done: qualifying is next
//   weekend-done.json  every session done, waiting for "finish weekend"
//   season-end.json    after the last race, before endSeason (advance returns 'seasonEnd')
//   offseason.json     in the off-season, season review still unread
//   sacked.json        the same December day with the manager dismissed and job offers open
//   new-team.json      the same day after taking the first offer: a new board, objectives still to come
//   new-season.json    31 December: advance returns 'newSeason'
//   career-5.json      pre-season of the fifth season (history, records and hall of fame filled)
// Rain (the weather of every weekend is known from the career seed, so the tool looks ahead and picks the weekends):
//   mixed-weekend.json       a weekend in the first season whose race is rain affected (starts wet and dries, or showers): just opened, practice next
//   mixed-weekend-race.json  the same weekend with practice and qualifying done: the race is next
//   mixed-weekend-done.json  the same weekend with the race done (result.conditions is 'mixed' or 'wet'), waiting for "finish weekend"
//   wet-weekend.json         a second career (the first seed after --seed with a race that is wet from start to finish), mid-season, that weekend just opened
//   wet-weekend-race.json    the same weekend with practice and qualifying done: the wet race is next
//   wet-weekend-done.json    the wet race done (result.conditions 'wet'), waiting for "finish weekend"
// The first season is played on the race model (so results carry weather, stops, safety cars); seasons two to four of career-5 use the
// quick statistical engine unless --engine model is given. --engine fast makes everything quick and dry (no rain fixtures).
// Load one with game.deserialize(text), with "Load a save file" on the title screen, or dev/screen.html?screen=<id>&fixture=<name>&nogl=1.
// Usage: node tools/make-state.mjs [--team ferrari] [--seed 26] [--engine model|fast]
//
// A twelfth team (Update 12): node tools/make-state.mjs --found player|rival|both [--team williams] [--found-follow name|engine|title]
// writes only these (the first season is played on the quick engine, the team is entered in the first off-season, the weekend of the
// second season's first round is run on the race model unless --engine fast):
//   twelve-<who>-winter.json         the off-season day the team was entered (12 teams in the career, 11 in the 2026 tables)
//   twelve-<who>-preseason.json      1 January: 12 teams on the grid, new cars, objectives set
//   twelve-<who>-weekend.json        round 1 just opened with 24 cars: practice next
//   twelve-<who>-weekend-quali.json  practice done: qualifying next (7 out in Q1 and in Q2)
//   twelve-<who>-weekend-done.json   every session done, waiting for "finish weekend"
//   twelve-<who>-midseason.json      between rounds 8 and 9: standings with 12 teams and 24 drivers
//   twelve-<who>-season-end.json     after the last race, before endSeason
// <who> is player (the manager runs the new team) or rival (the manager stays, the game runs it).
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as G from '../js/mgr/game.js';
import * as carMod from '../js/mgr/car.js';
import * as peopleMod from '../js/mgr/people.js';
import * as commercialMod from '../js/mgr/commercial.js';
import * as S from '../js/mgr/services.js';
import { weekendWeather, sessionWeather } from '../js/race/weather.js';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i < 0 ? d : args[i + 1]; };
const TEAM = opt('team', 'ferrari'); const SEED = +opt('seed', 26) || 26; const ENGINE_ARG = opt('engine', null); const ENGINE = ENGINE_ARG || 'model'; let engine = ENGINE;
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'dev', 'fixtures');
mkdirSync(OUT, { recursive: true });
G.setStrict(true);

const written = [];
function write(name, state) {
  const text = G.serialize(state); G.deserialize(text);   // must load again
  writeFileSync(join(OUT, name), text);
  written.push(`${name.padEnd(20)} ${(text.length / 1024).toFixed(0).padStart(5)} KB  ${state.date}  season ${state.season}  round ${state.round}  phase ${state.phase}${state.weekend ? `  weekend ${state.weekend.sessions.map(s => s.id + ':' + s.status).join(' ')}` : ''}`);
}
const manage = (state) => { for (const m of [carMod, peopleMod, commercialMod]) if (typeof m.autoManage === 'function') m.autoManage(state); };
const readAll = (state) => { for (const m of state.inbox) m.read = true; };
const simAll = (state) => { for (const s of G.weekend(state).sessions) if (s.status !== 'done') G.simSession(state, s.id, { engine }); };
// ---------- rain ----------
// What each race of a season will be like: the same call the game makes when the weekend opens.
function forecast(state) {
  return state.calendar.map((e) => {
    const ids = e.sprint ? ['practice', 'sprintQuali', 'sprint', 'quali', 'race'] : ['practice', 'quali', 'race'];
    const ww = weekendWeather({ circuitId: e.circuit, date: e.date, seed: S.seedFor(state, 'weekend', state.season, e.round), sessions: ids.map(id => ({ id, type: id })),
      season: { seed: S.seedFor(state, 'weather', state.season), round: e.round, rounds: state.calendar } });
    const kinds = Object.fromEntries(ids.map(id => [id, sessionWeather(ww, id).actual.kind]));
    return { round: e.round, circuit: e.circuit, sprint: !!e.sprint, kinds, race: kinds.race, rainy: ids.filter(id => kinds[id] !== 'dry').length };
  });
}
let rainPlan = null;   // { round, prefix, want } for the career being played
const rainNotes = [];
function rainFixtures(state) {
  if (!rainPlan || state.weekend.round !== rainPlan.round || state.season !== rainPlan.season) return false;
  const { prefix } = rainPlan;
  write(`${prefix}-weekend.json`, state);
  for (const s of G.weekend(state).sessions) { if (s.id === 'race') break; G.simSession(state, s.id, { engine }); }
  write(`${prefix}-weekend-race.json`, state);
  const res = G.simSession(state, 'race', { engine });
  write(`${prefix}-weekend-done.json`, state);
  const e = state.calendar.find(r => r.round === rainPlan.round);
  rainNotes.push(`${prefix}-weekend*: round ${e.round} ${e.name}, sessions ${G.weekend(state).sessions.map(x => `${x.id} ${x.result.conditions || 'dry'}`).join(', ')}; race winner ${res.classification[0].driverId}, ${(res.stops || []).length} stops, ${res.safetyCars || 0} safety cars`);
  rainPlan.got = res.conditions;
  return true;
}

// Plays on until `until(stop)` says to hand the state back at that stop.
function play(state, until) {
  for (let guard = 0; guard < 20000; guard++) {
    const r = G.advance(state, { maxDays: 7 });
    manage(state);
    if (!r.stop) continue;
    if (until(r)) return r;
    if (r.stop === 'decision') { if (r.dismissed) G.acceptOffer(state, G.jobOffers(state)[0].teamId); readAll(state); }
    else if (r.stop === 'weekend') { if (!rainFixtures(state)) simAll(state); G.finishWeekend(state); readAll(state); }
    else if (r.stop === 'seasonEnd') { G.endSeason(state); }
    else if (r.stop === 'newSeason') { G.startNextSeason(state); }
  }
  throw new Error('make-state: the career did not reach the requested point');
}

// ---------- a twelfth team ----------
function twelve(who) {
  const st = G.newGame({ manager: { name: 'Alex Morgan', cc: 'gb', background: 'engineer' }, teamId: TEAM, seed: SEED });
  engine = 'fast';
  play(st, (r) => r.stop === 'seasonEnd');
  G.endSeason(st); G.advance(st, { maxDays: 0 }); readAll(st);
  const o = G.teamEntryOptions(st); const eng = o.engines.find(e => e.ok); const ttl = o.titles.find(t => t.ok) || null;
  const name = o.suggest.names[0]; const code = G.suggestTeamCode(name); const follow = o.follow.includes(opt('found-follow', null)) ? opt('found-follow', null) : ttl ? 'title' : 'name';
  const r = G.foundTeam(st, { name, short: code.short, code: code.code, engine: eng && eng.id, title: ttl && ttl.brand, livery: { mode: 'auto', follow }, manage: who === 'player' });
  if (!r.ok) throw new Error(`make-state --found ${who}: ${r.reason}`);
  manage(st);
  write(`twelve-${who}-winter.json`, st);
  play(st, (x) => x.stop === 'newSeason');
  G.startNextSeason(st); manage(st);
  write(`twelve-${who}-preseason.json`, st);
  readAll(st);
  play(st, (x) => x.stop === 'weekend' && st.weekend.round === 1);
  write(`twelve-${who}-weekend.json`, st);
  engine = ENGINE;
  for (const ses of G.weekend(st).sessions) { if (ses.id === 'quali') break; G.simSession(st, ses.id, { engine }); }
  write(`twelve-${who}-weekend-quali.json`, st);
  simAll(st);
  write(`twelve-${who}-weekend-done.json`, st);
  G.finishWeekend(st); readAll(st);
  engine = 'fast';
  play(st, (x) => x.stop === 'weekend' && st.weekend.round === 8);
  simAll(st); G.finishWeekend(st); G.advance(st, { maxDays: 2 });
  write(`twelve-${who}-midseason.json`, st);
  readAll(st);
  play(st, (x) => x.stop === 'seasonEnd');
  write(`twelve-${who}-season-end.json`, st);
}
const FOUND = opt('found', null);
if (FOUND) {
  if (!['player', 'rival', 'both'].includes(FOUND)) throw new Error('make-state: --found takes player, rival or both');
  for (const who of FOUND === 'both' ? ['rival', 'player'] : [FOUND]) twelve(who);
  console.log(`Fixtures with a twelfth team for ${TEAM} in ${OUT}:`);
  for (const l of written) console.log('  ' + l);
  process.exit(0);
}

const state = G.newGame({ manager: { name: 'Alex Morgan', cc: 'gb', background: 'engineer' }, teamId: TEAM, seed: SEED });
write('preseason.json', state);

// the sixth round of the calendar that is a sprint weekend gives the UI the longest session list
const sprintRound = (state.calendar.find(r => r.sprint && r.round >= 9) || state.calendar.find(r => r.sprint) || state.calendar[9]).round;
if (engine === 'model') {
  // a rain-affected race of this season that is not one of the two weekends used above; the wettest weekend wins
  const c = forecast(state).filter(f => f.race !== 'dry' && f.race !== 'wet' && f.round !== sprintRound && f.round !== sprintRound - 1 && f.round > 2).sort((a, b) => b.rainy - a.rainy)[0];
  if (c) rainPlan = { season: state.season, round: c.round, prefix: 'mixed' }; else rainNotes.push(`No mixed race in ${state.season} for seed ${SEED}: no mixed-weekend fixtures. Try another --seed.`);
}
play(state, (r) => r.stop === 'weekend' && state.weekend.round === sprintRound - 1);
simAll(state); G.finishWeekend(state);
G.advance(state, { maxDays: 2 });
write('midseason.json', state);
readAll(state);
play(state, (r) => r.stop === 'weekend' && state.weekend.round === sprintRound);
write('weekend.json', state);
for (const s of G.weekend(state).sessions) { if (s.id === 'quali') break; G.simSession(state, s.id, { engine: ENGINE }); }
write('weekend-quali.json', state);
simAll(state);
write('weekend-done.json', state);
G.finishWeekend(state); readAll(state);
play(state, (r) => r.stop === 'seasonEnd');
write('season-end.json', state);
// Two more off-season states from a copy taken before the review: dismissed in December with offers on the table, and the
// day after taking one. The copy is given a manager past the first season, on a final warning and asked for the title, so the review
// that follows is a real one and every line on the screen agrees with it.
{
  const st = G.deserialize(G.serialize(state));
  const b = st.board; b.confidence = 12; b.start = 12; b.status = 'warning'; b.since = st.season - 1; b.missed = 1; b.credit = 0;
  b.objectives.find((o) => o.kind === 'constructors').target = 1;
  G.endSeason(st);
  G.advance(st, { maxDays: 0 });
  if (st.board.status !== 'dismissed') throw new Error('sacked fixture: the review did not end in dismissal');
  write('sacked.json', st);
  G.acceptOffer(st, G.jobOffers(st)[0].teamId);
  write('new-team.json', st);
}
G.endSeason(state);
G.advance(state, { maxDays: 0 });
write('offseason.json', state);
readAll(state);
play(state, (r) => r.stop === 'newSeason');
write('new-season.json', state);
if (!ENGINE_ARG) engine = 'fast';   // the later seasons only fill the history
play(state, (r) => r.stop === 'newSeason' && state.season === 2029);
G.startNextSeason(state);
write('career-5.json', state);

// A second career for a race that is wet from the lights to the flag.
if (ENGINE === 'model') {
  engine = 'model';
  for (let seed = SEED + 1; seed < SEED + 60; seed++) {
    const st = G.newGame({ manager: { name: 'Alex Morgan', cc: 'gb', background: 'engineer' }, teamId: TEAM, seed });
    const c = forecast(st).filter(f => f.race === 'wet' && f.round >= 4 && f.round <= 16).sort((a, b) => a.round - b.round)[0];
    if (!c) continue;
    rainPlan = { season: st.season, round: c.round, prefix: 'wet', seed };
    play(st, (r) => r.stop === 'weekend' && st.weekend.round === c.round + 1);
    if (rainPlan.got === 'wet') { rainNotes.push(`wet-weekend* come from a second career with seed ${seed}.`); break; }
    rainNotes.pop();   // the model called it mixed: try the next seed
  }
  rainPlan = null;
}

console.log(`Fixtures for ${TEAM} in ${OUT}:`);
for (const l of written) console.log('  ' + l);
for (const l of rainNotes) console.log('  ' + l);
