// F1 Manager 26: tests for the core (services, game flow, board, saving). Run: node tests/fm_core_engineer-core.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as G from '../js/mgr/game.js';
import * as S from '../js/mgr/services.js';
import * as BOARD from '../js/mgr/board.js';
import { TEAMS, CALENDAR } from '../js/data/season.js';
import * as PEOPLE from '../js/mgr/people.js';
import * as CAR from '../js/mgr/car.js';
import * as PADDOCK from '../js/data/paddock.js';

G.setStrict(true);
let n = 0; const ok = (name, f) => { f(); n++; console.log('ok  ' + name); };
const fresh = (teamId = 'ferrari', extra = {}) => G.newGame({ manager: { name: 'Team Principal', cc: 'gb', background: 'engineer', ...(extra.manager || {}) }, teamId, seed: 11, ...extra });
const readAll = (st) => { for (const m of st.inbox) m.read = true; };
const toWeekend = (st) => { for (let i = 0; i < 400; i++) { const r = G.advance(st); if (r.stop === 'weekend') return r; if (r.stop === 'decision') readAll(st); else if (r.stop) throw new Error('unexpected stop ' + r.stop); } throw new Error('no weekend'); };
const playWeekend = (st) => { for (const s of G.weekend(st).sessions) if (s.status !== 'done') G.simSession(st, s.id, { engine: 'fast' }); return G.finishWeekend(st); };

ok('services: dates, money, rng', () => {
  assert.equal(S.addDays('2026-02-28', 1), '2026-03-01');
  assert.equal(S.daysBetween('2026-01-01', '2027-01-01'), 365);
  assert.equal(S.weekday('2026-03-08'), 0);
  assert.equal(S.costCap(2026), 215e6);
  assert.ok(S.costCap(2040) > S.costCap(2030) && S.costCap(2030) > S.costCap(2027));
  assert.ok(S.prizeFor(1, 2040) > S.prizeFor(1, 2027) && S.prizeFor(1, 2027) > S.prizeFor(10, 2027));
  const a = fresh(), b = fresh();
  assert.equal(S.rand(a, 'x'), S.rand(b, 'x'));
  assert.equal(JSON.stringify(a.calendar), JSON.stringify(b.calendar));
});

ok('newGame: every team, plain JSON, a first decision, a positive cap room', () => {
  for (const t of TEAMS) {
    const st = fresh(t.id);
    assert.equal(st.game, 'f1-manager-26'); assert.equal(st.teamId, t.id); assert.equal(st.date, '2026-02-16'); assert.equal(st.phase, 'preseason');
    assert.equal(Object.keys(st.teams).length, 11); assert.equal(st.calendar.length, CALENDAR.length);
    assert.deepEqual(JSON.parse(JSON.stringify(st)), st);
    assert.ok(S.pendingDecision(st), 'welcome decision');
    assert.ok(S.capRoom(st) > 0, `${t.id} cap room ${S.capRoom(st)}`);
    assert.ok(S.cash(st) > 0);
    const objs = G.objectives(st); assert.ok(objs.length >= 4 && objs.every(o => o.text && o.status));
    for (const id of S.teamIds(st)) { const l = G.lineup(st, id); assert.equal(l.length, 2); const p = G.teamPerf(st, id); assert.ok(p.pace > 40 && p.pace <= 100.5 && p.pit > 0 && p.strategy > 0); }
    assert.equal(G.entries(st).length, 22);
  }
});

ok('advance: stops on the decision, then on the first weekend, never simulates a session by itself', () => {
  const st = fresh();
  let r = G.advance(st); assert.equal(r.stop, 'decision'); assert.equal(r.days, 0);
  r = G.advance(st); assert.equal(r.stop, 'decision', 'still blocked until read');
  readAll(st);
  r = G.advance(st, { maxDays: 1 });
  if (!r.stop) assert.equal(st.date, '2026-02-17');
  r = toWeekend(st);
  assert.equal(st.date, S.addDays(st.calendar[0].date, -2)); assert.equal(st.phase, 'season');
  assert.ok(st.weekend && st.weekend.round === 1);
  assert.deepEqual(st.weekend.sessions.map(s => s.status), ['ready', 'locked', 'locked']);
  r = G.advance(st); assert.equal(r.stop, 'weekend'); assert.equal(r.days, 0);
  assert.equal(st.weekend.sessions[0].status, 'ready', 'advance must not run sessions');
  assert.equal(G.finishWeekend(st).ok, false);
});

ok('weekend: one session at a time, weather shared by the weekend, results recorded', () => {
  const st = fresh(); toWeekend(st);
  assert.ok(st.weekend.weather && Number.isFinite(st.weekend.weather.key));
  const cfgP = G.sessionConfig(st, 'practice'); const cfgR = G.sessionConfig(st, 'race');
  assert.ok(cfgP.weather && cfgR.weather && cfgP.weather.key === cfgR.weather.key, 'one weather seed for the weekend');
  assert.ok(Array.isArray(cfgR.weather.forecast) && typeof cfgR.weather.summary === 'string');
  assert.equal(cfgP.entries.length, 22); assert.equal(cfgP.playerTeamId, 'ferrari'); assert.equal(cfgP.playerDrivers.length, 2);
  assert.throws(() => G.simSession(st, 'race', { engine: 'fast' }), /not open/);
  assert.equal(G.applyResult(st, 'quali', { completed: true, classification: [{}] }).ok, false);
  const p = G.simSession(st, 'practice', { engine: 'fast' });
  assert.equal(p.classification.length, 22); assert.ok(Object.keys(st.weekend.prep).length >= 22);
  assert.equal(st.round, 0);
  // a session the player left is not recorded
  assert.equal(G.applyResult(st, 'quali', { completed: false, classification: p.classification }).ok, false);
  assert.equal(st.weekend.sessions[1].status, 'ready');
  const q = G.simSession(st, 'quali', { engine: 'fast' });
  const grid = G.sessionConfig(st, 'race').grid; assert.equal(grid.length, 22); assert.equal(grid[0], q.classification.slice().sort((a, b) => a.grid - b.grid)[0].driverId);
  const cash0 = S.cash(st);
  const race = G.simSession(st, 'race', { engine: 'fast' });
  assert.equal(st.round, 1); assert.equal(st.date, st.calendar[0].date);
  assert.equal(race.classification.reduce((a, r) => a + r.points, 0), 101, 'all 101 points awarded');
  const tb = G.standings(st); assert.equal(tb.constructors.reduce((a, r) => a + r.points, 0), 101); assert.equal(tb.drivers[0].wins, 1);
  const rec = G.roundRecord(st, 1); assert.ok(rec.sessions.practice && rec.sessions.quali && rec.sessions.race);
  assert.ok(['dry', 'wet', 'mixed'].includes(rec.sessions.race.cond));
  assert.equal(S.cash(st) <= cash0, true);
  assert.equal(G.applyResult(st, 'race', race).ok, false, 'no double booking');
  const f = G.finishWeekend(st); assert.equal(f.ok, true); assert.equal(st.weekend, null); assert.equal(st.date, S.addDays(st.calendar[0].date, 1));
  assert.ok(st.inbox.some(m => m.cat === 'race'));
});

ok('sprint weekend has five sessions and sprint points', () => {
  const st = fresh('mclaren');
  for (;;) { toWeekend(st); if (G.weekend(st).entry.sprint) break; playWeekend(st); readAll(st); }
  const w = G.weekend(st); assert.deepEqual(w.sessions.map(s => s.id), ['practice', 'sprintQuali', 'sprint', 'quali', 'race']);
  const before = G.standings(st).constructors.reduce((a, r) => a + r.points, 0);
  G.simSession(st, 'practice', { engine: 'fast' }); G.simSession(st, 'sprintQuali', { engine: 'fast' }); G.simSession(st, 'sprint', { engine: 'fast' });
  assert.equal(G.standings(st).constructors.reduce((a, r) => a + r.points, 0) - before, 36);
  assert.equal(G.weekend(st).next, 'quali');
});

ok('the model engine runs a whole weekend too', () => {
  const st = fresh('haas'); toWeekend(st);
  for (const s of G.weekend(st).sessions) { const r = G.simSession(st, s.id); assert.ok(r.classification.length === 22, s.id); assert.equal(r.engine, 'model', `${s.id} must run on the race model, not on the fallback`); }
  assert.equal(G.finishWeekend(st).ok, true);
});

ok('rain: a wet race is recorded as wet in the results, the season summary and the history', () => {
  const st = G.deserialize(readFileSync(new URL('../dev/fixtures/wet-weekend-race.json', import.meta.url), 'utf8'));
  const cfg = G.sessionConfig(st, 'race'); assert.equal(cfg.weather.actual.kind, 'wet');
  const r = G.simSession(st, 'race'); assert.equal(r.engine, 'model'); assert.equal(r.conditions, 'wet');
  assert.ok(r.classification.filter(x => x.status === 'FIN').every(x => (x.tyres || []).every(c => c === 'I' || c === 'W')), 'nobody finishes a wet race having used slicks');
  const round = st.weekend.round; G.finishWeekend(st);
  assert.equal(st.results[st.season].find(x => x.round === round).sessions.race.cond, 'wet');
  assert.ok(G.seasonSummary(st).rounds.some(x => x.cond === 'wet'));
  assert.ok(st.inbox.some(m => /Conditions: wet\./.test(m.body || '')));
  const mixed = G.deserialize(readFileSync(new URL('../dev/fixtures/mixed-weekend-done.json', import.meta.url), 'utf8'));
  const race = G.weekend(mixed).sessions.find(x => x.id === 'race').result; assert.equal(race.conditions, 'mixed');
  assert.ok(race.classification.some(x => (x.tyres || []).includes('I')) && race.classification.some(x => (x.tyres || []).some(c => 'SMH'.includes(c))), 'a mixed race uses rain tyres and slicks');
});

ok('manager background perks for strategy and pit stops are applied once, by the people department', () => {
  assert.equal(typeof PEOPLE.staffEffect, 'function');
  for (const team of ['haas', 'williams', 'ferrari']) {
    const a = fresh(team, { manager: { background: 'strategist' } }); const b = fresh(team, { manager: { background: 'engineer' } });
    for (const [key, out] of [['strategy', 'strategy'], ['pitStop', 'pit']]) {
      const sa = PEOPLE.staffEffect(a, team, key), sb = PEOPLE.staffEffect(b, team, key);
      assert.ok(sa > sb, `${team} ${key}: the strategist perk is inside staffEffect`);
      const fac = key === 'pitStop' && typeof CAR.facilityEffect === 'function' ? CAR.facilityEffect(a, team, 'pitStop') : 1;
      const want = S.clamp(0.6 + (sa * fac - 1) * 2.5, 0.15, 1);
      assert.ok(Math.abs(G.teamPerf(a, team)[out] - want) < 1e-9, `${team} ${out}: ${G.teamPerf(a, team)[out]} against ${want}, the perk must not be added again`);
      // a rival's pit wall gets nothing from the player's background
      const other = team === 'haas' ? 'alpine' : 'haas';
      assert.equal(G.teamPerf(a, other)[out], G.teamPerf(b, other)[out]);
    }
  }
});

ok('money: monthly payments, ledger for the player only, cap accounting', () => {
  const st = fresh('williams'); readAll(st);
  const plan = st.teams.williams.finance.plan; const c0 = S.cash(st); const cap0 = S.capSpend(st);
  while (st.date < '2026-03-01') G.advance(st, { maxDays: 1 });
  const f = st.teams.williams.finance;
  assert.ok(f.ledger.some(l => l.cat === 'prize') && f.ledger.some(l => l.cat === 'overheads') && f.ledger.some(l => l.cat === 'funding'));
  assert.ok(Math.abs((f.season.income.prize || 0) - plan.prize / 10) < 2);
  assert.ok(S.capSpend(st) >= cap0 + plan.overheads / 12 - 2);
  assert.ok(Number.isFinite(S.cash(st)) && S.cash(st) !== c0);
  assert.equal(st.teams.ferrari.finance.ledger.length, 0);
  const chk = S.chargeCheck(st, 'williams', 1e12); assert.equal(chk.ok, false);
  assert.equal(S.charge(st, 'williams', 1e12, { cat: 'development', label: 'x' }), false);
  const fc = G.financeForecast(st); assert.ok(Number.isFinite(fc.cashEnd) && fc.cap === 215e6 && fc.capRoom === S.capRoom(st));
});

ok('a full season, the review, the off-season and the rollover', () => {
  const st = fresh('ferrari'); let sum = null; let stops = 0;
  for (let i = 0; i < 3000 && st.season === 2026; i++) {
    const r = G.advance(st);
    if (r.stop === 'decision') readAll(st);
    else if (r.stop === 'weekend') { assert.equal(playWeekend(st).ok, true); stops++; }
    else if (r.stop === 'seasonEnd') {
      assert.equal(st.round, 23); sum = G.endSeason(st);
      assert.equal(st.phase, 'offseason'); assert.ok(sum.champions && sum.champions.driver && sum.champions.constructor);
      assert.equal(sum.rounds.length, 23); assert.ok(sum.review && sum.review.grade);
      assert.equal(st.history.length, 1); assert.equal(st.history[0].season, 2026); assert.equal(st.history[0].rounds.length, 23);
      assert.equal(G.endSeason(st).season, 2026, 'endSeason twice is harmless'); assert.equal(st.history.length, 1);
    } else if (r.stop === 'newSeason') {
      assert.equal(st.date, '2026-12-31');
      const cashes = S.teamIds(st).map(id => st.teams[id].finance.cash); assert.ok(cashes.every(Number.isFinite));
      const res = G.startNextSeason(st); assert.deepEqual(res, { ok: true, season: 2027 });
    }
  }
  assert.equal(stops, 23); assert.equal(st.season, 2027); assert.equal(st.date, '2027-01-01'); assert.equal(st.phase, 'preseason'); assert.equal(st.round, 0);
  assert.equal(st.calendar.length, 23);
  for (let i = 0; i < 23; i++) { const a = CALENDAR[i], b = st.calendar[i]; assert.equal(b.id, a.id); assert.equal(S.weekday(b.date), S.weekday(a.date)); assert.equal(S.yearOf(b.date), 2027); assert.ok(Math.abs(S.daysBetween(a.date, b.date) - 365) <= 3); }
  assert.equal(G.standings(st).constructors.reduce((a, r) => a + r.points, 0), 0);
  assert.ok(st.teams.ferrari.finance.last && st.teams.ferrari.finance.last.season === 2026);
  assert.ok(st.results[2026].every(r => r.sessions.race.order), 'last season is trimmed to finishing orders');
  const hof = G.hallOfFame(st); assert.equal(hof.champions.length, 1); assert.equal(hof.manager.races, 23); assert.equal(hof.manager.seasons.length, 1); assert.ok(hof.drivers.wins.length > 0);
  // career tables: the baseline is the end of 2025, so base + this career's records equals the driver's own stats (no 2026 counted twice)
  if (typeof PEOPLE.careerBase === 'function') {
    const fresh = G.hallOfFame(G.newGame({ teamId: 'ferrari', name: 'Test', seed: 5 }));
    assert.equal(fresh.drivers.wins[0].id, 'hamilton'); assert.equal(fresh.drivers.wins[0].wins, 105); assert.equal(fresh.drivers.titles.find(d => d.id === 'verstappen').titles, 4);
    assert.ok(fresh.drivers.wins.every(d => d.name && d.name !== d.id), 'former drivers have real names');
    const all = [...hof.drivers.wins, ...hof.drivers.podiums, ...hof.drivers.poles];
    for (const d of all) { const sd = st.drivers && st.drivers[d.id]; if (!sd || !sd.stats) continue; for (const k of ['wins', 'podiums', 'poles', 'starts']) assert.equal(d[k], sd.stats[k], `${d.id} ${k}`); }
    assert.equal(hof.drivers.wins.reduce((a, d) => a + d.gameWins, 0) <= 23, true);
  }
  assert.ok(S.pendingDecision(st), 'objectives for the new season');
  assert.equal(st.board.objectives.find(o => o.kind === 'cap').target, S.costCap(2027));
});

ok('board: poor results end in dismissal, an offer always follows, the career goes on', () => {
  const st = fresh('ferrari'); readAll(st);
  st.board.grace = 0; BOARD.adjustConfidence(st, -200, 'test');
  assert.notEqual(st.board.status, 'dismissed', 'results alone cannot empty the board\'s confidence in one season');
  assert.equal(st.board.confidence, st.board.start - 35);
  assert.equal(st.board.status, 'warning', 'the status says what the confidence says: below 30 is a warning');
  BOARD.setObjectives(st, { keepConfidence: true }); assert.equal(st.board.status, 'warning', 'new objectives do not hide a low confidence');
  BOARD.adjustConfidence(st, 10, 'test'); assert.equal(st.board.status, 'ok');
  BOARD.adjustConfidence(st, -200, 'test', { hard: true });
  assert.equal(st.board.status, 'dismissed');
  assert.match(st.board.dismissal.text, /^The board of .+ has decided to make a change\. \S/, 'the reason is kept with the day it happened');
  assert.equal(st.board.dismissal.date, st.date);
  const r = G.advance(st); assert.equal(r.stop, 'decision'); assert.equal(r.dismissed, true);
  readAll(st); assert.equal(G.advance(st).dismissed, true, 'reading the message is not enough');
  const offers = G.jobOffers(st); assert.ok(offers.length >= 1 && offers.every(o => o.teamId !== 'ferrari'));
  assert.ok(offers.every(o => o.kind === 'dismissed' && /^Needs someone to run the team/.test(o.reason)), 'the offer carries a line to print, the code is in kind');
  assert.equal(G.declineOffers(st), false);
  const res = G.acceptOffer(st, offers[0].teamId); assert.equal(res.ok, true);
  assert.equal(st.teamId, offers[0].teamId); assert.equal(st.teams[st.teamId].isPlayer, true); assert.equal(st.teams.ferrari.isPlayer, false);
  assert.equal(st.board.status, 'ok'); assert.equal(st.manager.teamHistory.length, 2);
  readAll(st); assert.equal(toWeekend(st).stop, 'weekend');
  assert.equal(playWeekend(st).ok, true);
});

ok('board: a title season never lowers confidence, and recent titles bank goodwill', () => {
  const setTable = (st, order) => order.forEach((id, i) => { st.standings.constructors[id].points = 500 - i * 40; });
  const others = TEAMS.map(t => t.id).filter(id => id !== 'ferrari');
  // champions after a year spent chasing: the in-season slide is wiped out by the title
  let st = fresh('ferrari'); let b = st.board;
  b.grace = 0; b.since = 2025; b.start = 83; b.confidence = 50; b.objectives.find(o => o.kind === 'constructors').target = 1;
  setTable(st, ['ferrari', ...others]);
  let r = BOARD.boardReview(st);
  assert.equal(r.pos, 1); assert.equal(r.grade, 'A'); assert.ok(r.after >= 88, `after ${r.after}`); assert.equal(r.outcome, 'delighted'); assert.ok(r.delta > 0);
  BOARD.applyReview(st); assert.equal(st.board.credit, 1);
  // third the year after a run of titles: a bad year, not the sack
  st = fresh('ferrari'); b = st.board;
  b.grace = 0; b.since = 2025; b.credit = 2; b.start = 63; b.confidence = 30; b.missed = 0; b.objectives.find(o => o.kind === 'constructors').target = 1;
  setTable(st, [others[0], others[1], 'ferrari', ...others.slice(2)]);
  r = BOARD.boardReview(st);
  assert.equal(r.pos, 3); assert.ok(r.after >= 30 && r.after <= 63, `after ${r.after}`); assert.notEqual(r.outcome, 'dismissed');
  BOARD.adjustConfidence(st, -200, 'test'); assert.equal(st.board.status, 'ok'); assert.ok(st.board.confidence >= 20);
  BOARD.applyReview(st); assert.equal(st.board.status, 'ok'); assert.equal(st.board.credit, 1);
  // without that goodwill the same year costs more, but never more than 35 points from where it began
  st = fresh('ferrari'); b = st.board;
  b.grace = 0; b.since = 2025; b.start = 63; b.confidence = 30; b.objectives.find(o => o.kind === 'constructors').target = 1;
  setTable(st, [...others.slice(0, 6), 'ferrari', ...others.slice(6)]);
  r = BOARD.boardReview(st);
  assert.ok(r.after >= 63 - 35 - 0.5 && r.after < 35, `after ${r.after}`);
  assert.equal(r.outcome, 'warning'); assert.equal(r.label, 'Final warning');
  // the verdict, the grade and the confidence tell one story: a missed target is never "satisfied"
  st = fresh('williams'); b = st.board;
  b.grace = 0; b.since = 2025; b.start = 70; b.confidence = 62; b.objectives.find(o => o.kind === 'constructors').target = 7;
  setTable(st, [...TEAMS.map(t => t.id).filter(id => id !== 'williams').slice(0, 8), 'williams', ...TEAMS.map(t => t.id).filter(id => id !== 'williams').slice(8)]);
  r = BOARD.boardReview(st);
  assert.equal(r.pos, 9); assert.equal(r.outcome, 'disappointed'); assert.equal(r.label, 'Disappointed'); assert.ok(/disappointed/.test(r.text) && !/satisfied/.test(r.text));
  const lr = BOARD.applyReview(st); assert.equal(lr.date, st.date); assert.ok(lr.objectives.some(o => / on \d+ \w+$/.test(o.valueText)), 'the cash line carries its date');
  for (const pos of [1, 4, 7, 8, 11]) for (const conf of [10, 35, 60, 90]) {
    const s2 = fresh('williams'); const b2 = s2.board; b2.grace = 0; b2.since = 2025; b2.start = conf; b2.confidence = conf; b2.objectives.find(o => o.kind === 'constructors').target = 7;
    const o2 = TEAMS.map(t => t.id).filter(id => id !== 'williams'); setTable(s2, [...o2.slice(0, pos - 1), 'williams', ...o2.slice(pos - 1)]);
    const v = BOARD.boardReview(s2);
    if (v.outcome === 'content' || v.outcome === 'delighted') assert.ok(v.pos <= v.target && v.grade <= 'C' && v.after >= 30, `${pos}/${conf}: ${v.outcome} with grade ${v.grade}, after ${v.after}`);
    if (v.pos <= v.target) assert.ok(v.after >= conf - 5 - 23, `${pos}/${conf}`);
  }
});

ok('a winter move: the new board starts clean, objectives come with the new season, and the money stays tight', () => {
  const st = fresh('haas'); let moved = null; let from = null;
  for (let i = 0; i < 4000 && st.season === 2026; i++) {
    const r = G.advance(st);
    if (r.stop === 'decision') {
      if (r.dismissed) {
        const offers = G.jobOffers(st); assert.ok(offers.length && offers.every(o => o.kind === 'dismissed' && o.reason === 'Needs someone to run the team in 2027'));
        from = st.teamId; assert.equal(G.acceptOffer(st, offers[0].teamId).ok, true); moved = st.teamId;
        // the finished year belongs to the old team: no objectives, no review, and 2027 is the first season this board judges
        assert.deepEqual(st.board.objectives, []); assert.equal(st.board.lastReview, null); assert.equal(st.board.since, 2027); assert.equal(st.board.status, 'ok');
        assert.deepEqual(G.objectives(st), []); assert.equal(G.seasonSummary(st).review, null);
        assert.ok(st.inbox.some(m => /^Welcome to/.test(m.title) && /sets its objectives when the 2027 season starts/.test(m.body)));
        assert.deepEqual(st.inbox.filter(m => m.cat === 'board' && m.decision && !m.read).map(m => m.title.replace(/ to .*/, '')), ['Welcome'], 'taking the job answers the old board\'s messages');
        assert.equal(st.board.dismissal, undefined);
      }
      readAll(st);
    } else if (r.stop === 'weekend') assert.equal(playWeekend(st).ok, true);
    else if (r.stop === 'seasonEnd') {
      const sum = G.endSeason(st);
      assert.equal(sum.champions.driverTeamName, st.teams[sum.champions.driverTeam].short, 'the champion is recorded with the team he won with');
      BOARD.adjustConfidence(st, -200, 'test', { hard: true }); assert.equal(st.board.status, 'dismissed');
      assert.ok(st.board.lastReview && st.board.lastReview.teamId === 'haas', 'while between jobs the last review is still the one that was given');
    } else if (r.stop === 'newSeason') { assert.ok(moved, 'the manager took a job before the new season'); assert.equal(G.startNextSeason(st).ok, true); }
  }
  assert.equal(st.season, 2027); assert.equal(st.teamId, moved); assert.notEqual(moved, from);
  assert.ok(st.board.objectives.length >= 4 && G.objectives(st).every(o => o.status !== 'failed')); assert.equal(st.board.since, 2027);
  const c = G.hallOfFame(st).champions[0]; assert.ok(c.driverTeam && c.driverTeamName);
  // money: the plan remembers what the team earned when the owners sized their contribution, and funding never exceeds that contribution
  const p = st.teams[moved].finance.plan; assert.ok(Number.isFinite(p.incomeBase) && p.incomeBase > 0);
  // prize money: published figures to 2027, then it moves with inflation like the cost cap, and the fixed columns stay as they are
  assert.equal(S.prizeFor(4, 2027, 'ferrari'), PADDOCK.prizeForTeam('ferrari', 4, 2027, 11));
  const g = S.prizeFor(1, 2040) / S.prizeFor(1, 2027); assert.ok(Math.abs(g - Math.pow(1 + S.INFLATION, 13)) < 0.01, `prize growth ${g}`);
  assert.ok(Math.abs(S.prizeFor(1, 2050) / S.costCap(2050) - S.prizeFor(1, 2028) / S.costCap(2028)) < 0.03, 'prize money keeps pace with the cost cap, no faster');
  // the forecast counts the car budget still to be spent
  const fc = G.financeForecast(st); assert.ok(fc.costsLeft.development > 0 && fc.costsLeft.development <= p.dev + 1);
});

ok('first practice: a booked rookie drives the car, the race driver gets it back with half the knowledge', () => {
  if (typeof PEOPLE.practiceSwap !== 'function' || typeof PEOPLE.planRookieOuting !== 'function') return;
  for (const engine of ['fast', 'model']) {
    let st = null, rookie = null;
    for (const t of TEAMS) { const c = fresh(t.id); const el = PEOPLE.rookieOutings(c, t.id).eligible; if (el.length) { st = c; rookie = el[0]; break; } }
    assert.ok(st, 'a team with a rookie who may drive in practice');
    const race = G.lineup(st, st.teamId); const car = race[1];
    const b = PEOPLE.planRookieOuting(st, rookie, { car }); assert.equal(b.ok, true, b.reason); assert.equal(b.round, 1);
    readAll(st); toWeekend(st);
    const before = (st.drivers[rookie].fp1 || 0);
    let w = G.weekend(st); assert.equal(w.rookie.rookie, rookie); assert.equal(w.rookie.replaces, car); assert.ok(w.rookieNote && !/[!\u2014]/.test(w.rookieNote));
    const cfg = G.sessionConfig(st, 'practice');
    assert.equal(cfg.entries.length, 22);
    const e = cfg.entries.find(x => x.driverId === rookie); assert.ok(e && e.teamId === st.teamId, 'the rookie is on the entry list in the team\'s car');
    assert.ok(!cfg.entries.some(x => x.driverId === car), 'the race driver sits out');
    assert.deepEqual(cfg.playerDrivers, [race[0], rookie]); assert.deepEqual(cfg.practice.rookies, [rookie]); assert.ok(cfg.drivers[rookie] && cfg.drivers[rookie].last);
    assert.ok(!G.sessionConfig(st, 'quali').entries.some(x => x.driverId === rookie), 'qualifying is the race line-up');
    const res = G.simSession(st, 'practice', { engine });
    assert.equal(res.engine, engine);
    assert.ok(res.classification.some(r => r.driverId === rookie && r.teamId === st.teamId)); assert.ok(!res.classification.some(r => r.driverId === car));
    assert.equal(st.drivers[rookie].fp1 || 0, before + 1, 'the outing is counted once');
    w = G.weekend(st); assert.equal(w.rookie.rookie, rookie); assert.ok(w.rookieNote, 'the note stays after the session');
    assert.ok(!st.weekend.prep[rookie], 'the preparation belongs to the car');
    const mate = st.weekend.prep[race[0]], mine = st.weekend.prep[car];
    assert.ok(mine && mine.setup > 0 && mine.knowledge > 0 && mine.knowledge < mate.knowledge + 0.2, JSON.stringify([mine, mate]));
    for (const id of ['quali', 'race']) { const r = G.simSession(st, id, { engine }); assert.ok(r.classification.some(x => x.driverId === car)); assert.ok(!r.classification.some(x => x.driverId === rookie)); }
    assert.equal(G.finishWeekend(st).ok, true);
    assert.equal(st.drivers[rookie].fp1 || 0, before + 1, 'not counted again at the end of the round');
    assert.ok(!st.standings.drivers[rookie], 'no championship row for a practice driver');
    assert.deepEqual(JSON.parse(G.serialize(st)), st);
    toWeekend(st); assert.equal(G.weekend(st).rookie, null); assert.equal(G.sessionConfig(st, 'practice').practice, undefined);
  }
});

ok('saving: round trip, meta, copies, bad files', () => {
  const st = fresh('audi'); toWeekend(st); G.simSession(st, 'practice', { engine: 'fast' });
  const text = G.serialize(st); const back = G.deserialize(text);
  assert.deepEqual(back, st); assert.equal(G.serialize(back), text);
  const meta = G.saveMeta(st); assert.ok(JSON.stringify(meta).length < 1024); assert.equal(meta.teamId, 'audi'); assert.equal(meta.season, 2026);
  const c = G.copyCareer(st, 'Second'); assert.notEqual(c.meta.id, st.meta.id); assert.equal(c.meta.name, 'Second'); assert.equal(c.date, st.date);
  assert.throws(() => G.deserialize('{"game":"unsupported-format"}'), /not an F1 Manager 26 save/);
  assert.throws(() => G.deserialize('nonsense'), /could not be read/);
  // the weekend carries on after a reload
  G.simSession(back, 'quali', { engine: 'fast' }); G.simSession(st, 'quali', { engine: 'fast' });
  assert.deepEqual(back.weekend.sessions[1].result.classification.map(r => r.driverId), st.weekend.sessions[1].result.classification.map(r => r.driverId), 'same seed, same result after a reload');
});

ok('save meta: the look of the player\'s team is carried only when it differs from the real team', () => {
  const HEAD_KEYS = ['name', 'manager', 'teamId', 'team', 'season', 'date', 'phase', 'round', 'rounds', 'next', 'pos', 'cash', 'seasons', 'v'];
  // every real team as it starts: the same line as before, no extra fields
  for (const t of TEAMS) { const st = fresh(t.id); assert.deepEqual(Object.keys(G.saveMeta(st)), HEAD_KEYS, `${t.id}: meta keys unchanged`); }
  const st = fresh('alpine'); const real = TEAMS.find(t => t.id === 'alpine'); const before = G.saveMeta(st);
  // the same colours written in another case, or the logo key of the team itself, are not a look
  st.teams.alpine.color = real.color.toUpperCase(); st.teams.alpine.logo = 'alpine';
  assert.deepEqual(G.saveMeta(st), before);
  // another identity: logo and both colours are in the line, everything else is as it was
  st.teams.alpine.logo = 'alpine-gucci'; st.teams.alpine.color = '#c9a24b'; st.teams.alpine.color2 = '#0d5c3a'; st.teams.alpine.look = 'gucci';
  const meta = G.saveMeta(st);
  assert.deepEqual(meta, { ...before, logo: 'alpine-gucci', color: '#c9a24b', color2: '#0d5c3a' });
  assert.ok(JSON.stringify(meta).length < 1024);
  // only what differs: a look that keeps the second colour does not repeat it
  st.teams.alpine.color2 = real.color2;
  assert.deepEqual(G.saveMeta(st), { ...before, logo: 'alpine-gucci', color: '#c9a24b' });
  // a rival wearing a look does not change the player's line
  const other = fresh('ferrari'); const line = G.saveMeta(other);
  other.teams.alpine.logo = 'alpine-gucci'; other.teams.alpine.color = '#c9a24b';
  assert.deepEqual(G.saveMeta(other), line);
  // the line is the same from the saved text (plain JSON; when a look applies on load is the commercial department's rule)
  assert.deepEqual(G.saveMeta(JSON.parse(G.serialize(st))), G.saveMeta(st));
  // malformed values are ignored
  st.teams.alpine.logo = 7; st.teams.alpine.color = null; delete st.teams.alpine.color2;
  assert.deepEqual(G.saveMeta(st), before);
});

ok('inbox stays bounded', () => {
  const st = fresh();
  for (let i = 0; i < 500; i++) S.inbox(st, { from: 'Test', cat: 'news', title: 'Line ' + i, body: 'x' });
  assert.ok(st.inbox.length <= 160);
});

console.log(`\n${n} tests passed`);
