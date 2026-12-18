#!/usr/bin/env node
// F1 Manager 26: headless career run (fm_core_engineer). Plays N full seasons for one team with simple automatic decisions
// and prints a balance report per season: champions, standings, each team's car, cash, income, cap use, sponsor income,
// salaries and lineup (with ages and changes), plus the save size. It stops with a non-zero exit code on any crash or broken invariant.
//
//   node tools/sim-seasons.mjs --team ferrari --seasons 3
//   node tools/sim-seasons.mjs --team haas --seasons 25 --brief
// Options: --team <id>  --seasons <n>  --seed <n>  --engine fast|model (default fast)  --bg <background id>  --difficulty <0..100>
//          --brief (one block per season instead of the full table)  --json <file> (write the report as JSON)  --save <file> (write the final save)
//          --hands-off (do not call the departments' autoManage for the player's team)
//          --found player|rival (enter a twelfth team in the first off-season; the player runs it, or it joins as a rival)
//          --found-at offseason|preseason (default offseason: right after the last race; preseason: in January of the next year)
//          --found-name <name>  --found-follow name|engine|title  --found-engine <maker id>  --found-title <brand id>
import { writeFileSync } from 'node:fs';
import * as G from '../js/mgr/game.js';
import * as S from '../js/mgr/services.js';
import * as carMod from '../js/mgr/car.js';
import * as peopleMod from '../js/mgr/people.js';
import * as commercialMod from '../js/mgr/commercial.js';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i < 0 ? d : (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true); };
const TEAM = String(opt('team', 'ferrari')); const SEASONS = Math.max(1, +opt('seasons', 3) || 3); const ENGINE = String(opt('engine', 'fast'));
const BRIEF = !!opt('brief', false); const HANDS_OFF = !!opt('hands-off', false); const SEED = +opt('seed', 26) || 26;
const FOUND = ['player', 'rival'].includes(opt('found', null)) ? opt('found') : null; const FOUND_AT = opt('found-at', 'offseason') === 'preseason' ? 'preseason' : 'offseason';
const M = (x) => (x == null ? '-' : (x / 1e6).toFixed(0));
const pad = (s, n) => String(s).padEnd(n).slice(0, n); const lpad = (s, n) => String(s).padStart(n);
const fn = (mod, name) => (typeof mod[name] === 'function' ? mod[name] : null);
const MODS = [carMod, peopleMod, commercialMod];

G.setStrict(true);
const state = G.newGame({ manager: { name: 'Headless Run', cc: 'gb', background: String(opt('bg', 'engineer')) }, teamId: TEAM, seed: SEED, settings: { difficulty: +opt('difficulty', 50) } });
const firstSeason = state.season; const lastSeason = firstSeason + SEASONS - 1;
const problems = []; const report = { team: TEAM, seasons: [], problems };
const problem = (msg) => { problems.push(`${state.season} ${state.date}: ${msg}`); };

// ---------- automatic decisions ----------
let managed = 0;
function manage() {
  if (HANDS_OFF) return;
  for (const mod of MODS) { const f = fn(mod, 'autoManage'); if (f) { f(state); managed++; } }
}
function readInbox() { for (const m of state.inbox) m.read = true; }

// ---------- invariants ----------
function walk(v, path, out) {
  if (typeof v === 'number') { if (!Number.isFinite(v)) out.push(path); return; }
  if (v && typeof v === 'object') for (const k of Object.keys(v)) { if (out.length > 5) return; walk(v[k], path + '.' + k, out); }
  else if (v === undefined) out.push(path + ' (undefined)');
}
function check(where) {
  const ids = S.teamIds(state); const seen = new Map();
  for (const id of ids) {
    const l = G.lineup(state, id);
    if (!Array.isArray(l) || l.length !== 2 || !l[0] || !l[1] || l[0] === l[1]) problem(`${where}: ${id} lineup is ${JSON.stringify(l)}`);
    for (const d of l || []) { if (seen.has(d)) problem(`${where}: ${d} races for ${seen.get(d)} and ${id}`); seen.set(d, id); }
    const p = G.teamPerf(state, id);
    for (const k of ['pace', 'power', 'aero', 'tyreWear', 'reliability', 'pit', 'strategy']) if (!Number.isFinite(p[k])) problem(`${where}: ${id} perf.${k} is ${p[k]}`);
    if (p.pace < 40 || p.pace > 100.5) problem(`${where}: ${id} pace ${p.pace} out of range`);
    const c = state.teams[id].finance.cash;
    if (!Number.isFinite(c)) problem(`${where}: ${id} cash is ${c}`);
  }
  const bad = []; walk(state, 'state', bad); if (bad.length) problem(`${where}: non-finite numbers at ${bad.slice(0, 4).join(', ')}`);
}

// ---------- reporting ----------
const age = (id) => { const d = G.driverInfo(state, id); const born = d && d.born ? +String(d.born).slice(0, 4) : null; return born ? state.season - born : null; };
const last = (id) => { const d = G.driverInfo(state, id); return (d && d.last) || id; };
const sponsors = (id) => { const f = fn(commercialMod, 'sponsorIncome'); return f ? f(state, id) : 0; };
const salaries = (id) => { const f = fn(peopleMod, 'salaryBill'); return f ? f(state, id) : 0; };
let prevLineups = Object.fromEntries(S.teamIds(state).map(id => [id, G.lineup(state, id)]));
const startPace = Object.fromEntries(S.teamIds(state).map(id => [id, G.teamPerf(state, id).pace]));

function seasonReport(sum, bytes, ms) {
  const cap = S.costCap(state.season); const tb = sum.table;
  const rows = tb.constructors.map((r) => {
    const id = r.id; const f = state.teams[id].finance; const p = G.teamPerf(state, id); const l = G.lineup(state, id);
    const was = prevLineups[id] || []; const changed = l.filter(d => !was.includes(d)).length;
    return { pos: r.pos, id, name: r.short || r.name, points: r.points, wins: r.wins, pace: +p.pace.toFixed(1), rel: +p.reliability.toFixed(0), cash: f.cash,
      income: S.seasonIncome(state, id), costs: S.seasonCosts(state, id), capSpend: f.season.capSpend || 0, capPct: Math.round(100 * (f.season.capSpend || 0) / cap),
      sponsors: f.season.income.sponsors || 0, sponsorDeals: sponsors(id), prize: f.season.income.prize || 0, funding: f.season.income.funding || 0, salaries: salaries(id),
      drivers: l.map(d => `${last(d)}${age(d) ? ' ' + age(d) : ''}`), ages: l.map(age), changed, player: id === state.teamId };
  });
  const ages = rows.flatMap(r => r.ages).filter(Boolean);
  const recs = (state.results && state.results[state.season]) || [];
  const out = { season: state.season, team: state.teamId, champions: sum.champions, pos: sum.team.pos, points: sum.team.points, wins: sum.team.wins, grade: sum.review && sum.review.grade, outcome: sum.review && sum.review.outcome,
    confidence: state.board.confidence, cap, rows, lineupChanges: rows.reduce((a, r) => a + r.changed, 0), avgAge: ages.length ? +(ages.reduce((a, b) => a + b, 0) / ages.length).toFixed(1) : null,
    oldest: ages.length ? Math.max(...ages) : null, paceSpread: +(Math.max(...rows.map(r => r.pace)) - Math.min(...rows.map(r => r.pace))).toFixed(1), paceTop: Math.max(...rows.map(r => r.pace)),
    conditions: sum.rounds.reduce((a, r) => { const k = r.cond || 'dry'; a[k] = (a[k] || 0) + 1; return a; }, {}),
    rainWeekends: recs.filter(r => Object.values(r.sessions || {}).some(x => x && x.cond && x.cond !== 'dry')).length,
    rainRaces: sum.rounds.filter(r => r.cond && r.cond !== 'dry').map(r => `${r.id} ${r.cond}`), bytes, ms };
  report.seasons.push(out);
  prevLineups = Object.fromEntries(S.teamIds(state).map(id => [id, G.lineup(state, id)]));
  const ch = sum.champions || {};
  console.log(`\n=== ${state.season}  ${ch.driverName || '?'} (${ch.driverTeam || '?'}) / ${ch.constructorName || '?'}  |  ${G.teamName(state, state.teamId).short}: P${out.pos}, ${out.points} pts, ${out.wins} wins, grade ${out.grade} (${out.outcome}), confidence ${Math.round(out.confidence)}  |  cap $${M(cap)}M  save ${(bytes / 1024).toFixed(0)} KB  ${ms} ms`);
  if (BRIEF) {
    console.log(`  order: ${rows.map(r => r.name).join(', ')}`);
    console.log(`  pace:  ${rows.map(r => `${r.id.slice(0, 4)} ${r.pace}`).join('  ')}  (spread ${out.paceSpread})`);
    console.log(`  cash:  ${rows.map(r => `${r.id.slice(0, 4)} ${M(r.cash)}`).join('  ')}`);
    console.log(`  spons: ${rows.map(r => `${r.id.slice(0, 4)} ${M(r.sponsors)}`).join('  ')}`);
    console.log(`  cap%:  ${rows.map(r => `${r.id.slice(0, 4)} ${r.capPct}`).join('  ')}`);
    console.log(`  lineups changed ${out.lineupChanges} seats, average age ${out.avgAge}, oldest ${out.oldest}  |  races: ${['dry', 'mixed', 'wet'].map(k => `${out.conditions[k] || 0} ${k}`).join(', ')}; weekends with rain in any session: ${out.rainWeekends}${out.rainRaces.length ? `; ${out.rainRaces.join(', ')}` : ''}`);
    return;
  }
  console.log(' P  team            pts  w  pace rel   cash  income  costs  cap%  spons  prize  fund   sal  drivers');
  for (const r of rows) console.log(`${lpad(r.pos, 2)}${r.player ? '*' : ' '} ${pad(r.name, 14)} ${lpad(r.points, 4)} ${lpad(r.wins, 2)}  ${lpad(r.pace.toFixed(1), 4)} ${lpad(r.rel, 3)}  ${lpad(M(r.cash), 5)}  ${lpad(M(r.income), 6)} ${lpad(M(r.costs), 6)}  ${lpad(r.capPct, 4)}  ${lpad(M(r.sponsors), 5)}  ${lpad(M(r.prize), 5)} ${lpad(M(r.funding), 5)} ${lpad(M(r.salaries), 5)}  ${r.drivers.join(', ')}${r.changed ? `  (${r.changed} new)` : ''}`);
  console.log(`   lineups changed ${out.lineupChanges} seats, average age ${out.avgAge}, oldest ${out.oldest}, pace spread ${out.paceSpread}  |  races: ${['dry', 'mixed', 'wet'].map(k => `${out.conditions[k] || 0} ${k}`).join(', ')}; weekends with rain in any session: ${out.rainWeekends}${out.rainRaces.length ? `; ${out.rainRaces.join(', ')}` : ''}`);
}

// ---------- a twelfth team ----------
let founded = null;
function found() {
  if (!FOUND || founded || state.teams.team12) return;
  const can = G.teamEntry(state);
  if (!can.ok) { problem(`--found: ${can.reason}`); return; }
  const o = G.teamEntryOptions(state);
  const pick = (list, key, want) => (typeof want === 'string' && list.find(x => x[key] === want && x.ok)) || list.find(x => x.ok) || null;
  const engine = pick(o.engines, 'id', opt('found-engine', null)); const title = pick(o.titles, 'brand', opt('found-title', null));
  const name = typeof opt('found-name', null) === 'string' ? opt('found-name') : o.suggest.names[0];
  const code = G.suggestTeamCode(name);
  const follow = o.follow.includes(opt('found-follow', null)) ? opt('found-follow') : title ? 'title' : 'name';
  const form = { name, short: code.short, code: code.code, engine: engine && engine.id, title: title && title.brand, livery: { mode: 'auto', follow }, manage: FOUND === 'player' };
  const before = state.teamId; const cashBefore = Object.fromEntries(S.teamIds(state).map(id => [id, S.cash(state, id)]));
  const r = G.foundTeam(state, form);
  if (!r.ok) { problem(`--found: foundTeam refused: ${r.reason}`); return; }
  for (const id of Object.keys(cashBefore)) if (S.cash(state, id) !== cashBefore[id]) problem(`--found: the cash of ${id} moved when the team was entered`);
  const id = r.teamId; const t = state.teams[id]; const p = t.finance.plan; const order = S.teamIds(state).slice().sort((a, b) => G.teamPerf(state, b).pace - G.teamPerf(state, a).pace);
  const dn = (d) => { const i = G.driverInfo(state, d); return (i && i.name) || d; };
  founded = { id, on: state.date, phase: state.phase, season: can.season, manage: form.manage, name: t.name, short: t.short, code: form.code, engine: t.engine && t.engine.supplier, title: ((t.sponsors || []).find(d => d.tier === 'title') || {}).brand || null,
    budget: p.budget, funding: p.funding, prize: S.prizeFor(S.teamIds(state).length, can.season, id, S.teamIds(state).length), cash: S.cash(state, id), pace: +G.teamPerf(state, id).pace.toFixed(1), paceRank: order.indexOf(id) + 1,
    gapToNext: +(G.teamPerf(state, order[order.length - 2]).pace - G.teamPerf(state, id).pace).toFixed(1), drivers: G.lineup(state, id).map(dn), colours: (state.customTeams[0] || {}).livery };
  report.founded = founded;
  if (form.manage && state.teamId !== id) problem('--found player: the manager did not move to the new team');
  if (!form.manage && state.teamId !== before) problem('--found rival: the manager moved');
  console.log(`\n  ${state.date}: ${t.name} (${form.code}) entered for ${can.season}, ${form.manage ? 'run by the player' : 'run by the game'}. Engine ${founded.engine}, title partner ${founded.title || 'none'}, drivers ${founded.drivers.join(' and ')}.`);
  console.log(`  budget $${M(founded.budget)}M, owner funding $${M(founded.funding)}M a year, prize money $${M(founded.prize)}M, cash $${M(founded.cash)}M, pace ${founded.pace} (rank ${founded.paceRank} of ${order.length}, ${founded.gapToNext} behind the next car)`);
  check('team entered');
}

// ---------- the run ----------
const t0 = Date.now(); let tSeason = Date.now(); let guard = 0; let sinceManage = 0; let dismissals = 0; let weekends = 0;
try {
  manage();
  for (;;) {
    if (guard++ > 400 * SEASONS + 2000) { problem('the run did not finish (stuck in the advance loop)'); break; }
    const before = state.date;
    const r = G.advance(state, { maxDays: 7 });
    sinceManage += r.days || 0;
    if (sinceManage >= 7 || r.stop) { manage(); sinceManage = 0; }
    if (!r.stop) continue;
    if (r.stop === 'decision') {
      if (r.dismissed) {
        const offers = G.jobOffers(state);
        if (!offers.length) { problem('dismissed with no job offers'); break; }
        dismissals++;
        const from = state.teamId; const res = G.acceptOffer(state, offers[0].teamId);
        if (!res || res.ok === false) { problem(`could not accept the offer from ${offers[0].teamId}: ${res && res.reason}`); break; }
        console.log(`  ${state.date}: dismissed by ${from}, joined ${state.teamId}`);
      }
      readInbox(); continue;
    }
    if (r.stop === 'weekend') {
      const w = G.weekend(state);
      for (const s of w.sessions) if (s.status !== 'done') G.simSession(state, s.id, { engine: ENGINE });
      const f = G.finishWeekend(state); weekends++;
      if (!f || f.ok === false) { problem(`finishWeekend refused: ${f && f.reason}`); break; }
      if (weekends % 6 === 0) check(`after round ${state.round}`);
      readInbox(); continue;
    }
    if (r.stop === 'seasonEnd') {
      const sum = G.endSeason(state); check('season end');
      const text = G.serialize(state);
      if (text.length > 1.5e6) problem(`save is ${(text.length / 1024).toFixed(0)} KB, over the 1.5 MB limit`);
      const back = G.serialize(G.deserialize(text)); if (back !== text) problem('save does not survive a load and save round trip');
      seasonReport(sum, text.length, Date.now() - tSeason); tSeason = Date.now();
      readInbox();
      if (FOUND && FOUND_AT === 'offseason') { found(); manage(); }   // also at the end of the last season, so --save can hold a winter with 12 teams
      if (state.season >= lastSeason) break;
      continue;
    }
    if (r.stop === 'newSeason') { const res = G.startNextSeason(state); if (!res || res.ok === false) { problem('startNextSeason refused'); break; } if (FOUND && FOUND_AT === 'preseason') found(); manage(); check('new season'); readInbox(); continue; }
    if (state.date === before && !r.days) { problem(`advance returned stop "${r.stop}" and did not move`); break; }
  }
} catch (e) {
  console.error(`\nCRASH in ${state.season} on ${state.date} (round ${state.round}, phase ${state.phase}):\n`, e);
  problems.push(`crash: ${e && e.message}`);
}

// ---------- career summary ----------
const text = G.serialize(state);
const sizes = Object.keys(state).map(k => [k, JSON.stringify(state[k] === undefined ? null : state[k]).length]).sort((a, b) => b[1] - a[1]);
console.log(`\n=== Career summary: ${report.seasons.length} of ${SEASONS} seasons, ${weekends} race weekends, ${((Date.now() - t0) / 1000).toFixed(1)} s, engine ${ENGINE}, autoManage calls ${managed}, dismissals ${dismissals}`);
console.log(`Save: ${(text.length / 1024).toFixed(0)} KB  (${sizes.slice(0, 8).map(([k, n]) => `${k} ${(n / 1024).toFixed(0)}`).join(', ')} KB)`);
if (report.seasons.length) {
  const titles = {}; const dtitles = {};
  for (const s of report.seasons) if (s.champions) { titles[s.champions.constructorName] = (titles[s.champions.constructorName] || 0) + 1; dtitles[s.champions.driverName] = (dtitles[s.champions.driverName] || 0) + 1; }
  console.log(`Constructor titles: ${Object.entries(titles).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  console.log(`Driver titles: ${Object.entries(dtitles).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  console.log(`Pace drift (start to now): ${S.teamIds(state).map(id => `${id.slice(0, 4)} ${startPace[id] != null ? startPace[id].toFixed(1) : (founded ? founded.pace.toFixed(1) : '-')}>${G.teamPerf(state, id).pace.toFixed(1)}`).join('  ')}`);
  console.log(`Save size by season (KB): ${report.seasons.map(s => (s.bytes / 1024).toFixed(0)).join(' ')}`);
  console.log(`Player: ${report.seasons.map(s => `${s.season % 100} ${s.team.slice(0, 3)} P${s.pos}${s.grade}`).join('  ')}`);
  const hof = G.hallOfFame(state);
  if (founded) {
    const firsts = report.seasons.filter(s => s.season >= founded.season).map((s) => { const r = s.rows.find(x => x.id === founded.id); return r ? `${s.season} P${r.pos} ${r.points} pts, pace ${r.pace}, cash $${M(r.cash)}M` : `${s.season} not classified`; });
    console.log(`Twelfth team ${founded.name}: ${firsts.join('  |  ') || 'has not raced yet'}`);
    if (report.seasons.some(s => s.season >= founded.season && s.rows.length !== 12)) problems.push('a season after the entry does not have 12 teams in the table');
  }
  console.log(`Manager record: ${hof.manager.races} races, ${hof.manager.wins} wins, ${hof.manager.podiums} podiums, ${hof.manager.poles} poles, titles ${hof.manager.constructorTitles} constructors and ${hof.manager.driverTitles} drivers`);
}
report.bytes = text.length; report.sizes = Object.fromEntries(sizes);
if (typeof opt('json', null) === 'string') writeFileSync(opt('json'), JSON.stringify(report, null, 1));
if (typeof opt('save', null) === 'string') writeFileSync(opt('save'), text);
if (problems.length) { console.log(`\nPROBLEMS (${problems.length}):`); for (const p of problems.slice(0, 40)) console.log('  ' + p); process.exit(1); }
console.log('\nNo crashes, no broken invariants.');
