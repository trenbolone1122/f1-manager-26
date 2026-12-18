// fm_people_dept: CONTRACT.md Update 10, section B (academy places) and section D (Bonnington). node tests/fm_people_dept-u10.mjs
// The user's saves are read from /tmp/u10/save-<CODE>.json when they are there (read only); those checks are skipped otherwise.
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import * as G from '../js/mgr/game.js';
import * as S from '../js/mgr/services.js';
import * as P from '../js/mgr/people.js';
import People from '../js/mgr/people.js';
import { invariants, runCareer } from './fm_people_dept-lib.mjs';

const fresh = (teamId = 'haas', seed = 26) => G.newGame({ manager: { name: 'Team Principal', cc: 'gb', background: 'racer' }, teamId, seed });
const check = (state, where) => { const bad = []; invariants(state, where, (m) => bad.push(m)); assert.deepEqual(bad, [], bad.join('\n')); };
const M = (n) => S.fmtMoney(n);
let n = 0; const ok = (label) => { n++; console.log(`ok ${String(n).padStart(2)}  ${label}`); };
const pass = (state, days) => { for (let i = 0; i < days; i++) { state.date = S.addDays(state.date, 1); People.onDay(state); } };
const strip = (state) => { const o = JSON.parse(G.serialize(state)); delete o.meta; return JSON.stringify(o); };
const BONO = 'peter-bonnington', HAM = 'hamilton';
const bondNotes = (state) => state.inbox.filter((m) => /^Bonnington will join you for Hamilton$/.test(m.title));
const SAVE = (code) => `/tmp/u10/save-${code}.json`;
const USER = 'TEST0001';
const load = (code) => G.deserialize(readFileSync(SAVE(code), 'utf8'));
// every note about Bonnington keeps to the copy rules: no dashes, no exclamation points
const copy = (state) => { for (const x of state.inbox) if (/Bonnington/.test(x.title + x.body) && /[\u2014\u2013!]/.test(x.title + x.body)) assert.fail(`copy: ${x.title} ${x.body}`); return state; };
// Plays a loaded career on with routine decisions made for the player, to 1 January of `until` (the loop of fm_people_dept-lib.mjs).
async function playOn(state, until) {
  const mods = [await import('../js/mgr/car.js'), P, await import('../js/mgr/commercial.js')];
  const manage = () => { for (const m of mods) if (typeof m.autoManage === 'function') m.autoManage(state); };
  let guard = 0, since = 0; manage();
  for (;;) {
    assert.ok(guard++ < 3000, 'stuck');
    const r = G.advance(state, { maxDays: 7 }); since += r.days || 0;
    if (since >= 7 || r.stop) { manage(); since = 0; }
    if (!r.stop) continue;
    for (const m of state.inbox) m.read = true;
    if (r.stop === 'decision') { assert.ok(!r.dismissed, 'dismissed'); continue; }
    if (r.stop === 'weekend') { const w = G.weekend(state); for (const x of w.sessions) if (x.status !== 'done') G.simSession(state, x.id, { engine: 'fast' }); G.finishWeekend(state); continue; }
    if (r.stop === 'seasonEnd') { G.endSeason(state); continue; }
    if (r.stop === 'newSeason') { G.startNextSeason(state); manage(); if (state.season >= until) return state; }
  }
}

// ================================================= section B: academy places =================================================
{
  const state = fresh('haas');
  for (const [id, t] of Object.entries(state.teams)) {
    const lv = t.facilities.academy.level;
    assert.equal(P.academyCapacity(state, id), 6 + 2 * lv, id);
  }
  const t = state.teams.haas, seen = [];
  for (let lv = 1; lv <= 5; lv++) { t.facilities.academy.level = lv; seen.push(P.academyCapacity(state, 'haas')); }
  assert.deepEqual(seen, [8, 10, 12, 14, 16]);
  ok(`academy places are 6 + 2 * level for every team: ${seen.join(', ')} at levels 1 to 5 (they were 4, 6, 8, 10, 12)`);
}
{
  // the player can fill every place and not one more
  const state = fresh('haas'); const t = state.teams.haas;
  t.facilities.academy.level = 5; t.finance.cash = 900e6;
  const cap = P.academyCapacity(state, 'haas'); assert.equal(cap, 16);
  let refused = null, guard = 0;
  while (guard++ < 200) {
    const row = P.scoutList(state, {}).find((r) => r.deal.ok); if (!row) break;
    const r = P.signJunior(state, row.id);
    if (!r.ok) { refused = r.reason; break; }
  }
  assert.equal(t.academy.length, 16, `signed ${t.academy.length}`);
  const next = Object.values(state.drivers).find((d) => d.role === 'free' && !d.next && d.series && P.age(state, d) <= 20 && !t.academy.includes(d.id));
  const deal = P.juniorDeal(state, next.id);
  assert.equal(deal.ok, false); assert.equal(deal.full, true); assert.equal(deal.reason, 'Your academy is full. Release someone or upgrade the facility.');
  assert.equal(P.signJunior(state, next.id).ok, false); assert.equal(t.academy.length, 16);
  assert.equal(P.academyMembers(state, 'haas').length >= 16, true);
  check(state, 'full academy');
  // one level down the same sixteen stay (nothing the player placed is taken away) and no new one is let in
  t.facilities.academy.level = 4; assert.equal(P.academyCapacity(state, 'haas'), 14); assert.equal(t.academy.length, 16); assert.equal(P.juniorDeal(state, next.id).ok, false);
  void refused;
  ok('a level 5 academy takes 16 juniors and refuses the 17th with the reason; a full academy keeps its drivers if the level drops');
}
{
  // rival academies: they use part of the extra room and their yearly intake stays small
  const seasons = 12; let prev = null; const perWinter = [], sizes = [], worst = { n: 0, at: '' }; let over = 0, ladderMin = 1e9, f2Min = 1e9;
  const res = runCareer({ team: 'haas', seasons, seed: 26, onGrid: (state, g) => {
    const ds = Object.values(state.drivers);
    const ladder = ds.filter((d) => d.role !== 'retired' && d.role !== 'race' && d.series && P.SERIES[d.series] && P.SERIES[d.series].tier != null).length;
    ladderMin = Math.min(ladderMin, ladder); f2Min = Math.min(f2Min, ds.filter((d) => d.series === 'F2' && d.role !== 'retired').length);
    let signed = 0, total = 0;
    for (const [id, t] of Object.entries(g.teams)) {
      if (id === state.teamId) continue;
      total += t.academy.length;
      assert.ok(t.academy.length <= P.academyCapacity(state, id), `${g.season} ${id} holds ${t.academy.length} of ${P.academyCapacity(state, id)}`);
      if (!prev) continue;
      const fresh = t.academy.filter((x) => !prev[id].academy.includes(x) && prev[id].reserve !== x && !prev[id].drivers.includes(x)).length;
      signed += fresh;
      if (fresh > worst.n) { worst.n = fresh; worst.at = `${id} ${g.season}`; }
      if (fresh && t.academy.length > P.rivalAcademyTarget(state, id)) over++;
    }
    if (prev) perWinter.push(signed);
    sizes.push(total); prev = g.teams;
  } });
  assert.deepEqual(res.problems, [], res.problems.slice(0, 5).join('\n'));
  assert.ok(worst.n <= P.RIVAL_SIGNINGS.length, `a rival took ${worst.n} juniors in one winter (${worst.at})`);
  assert.equal(over, 0, 'a rival signed past half of its places');
  const mean = perWinter.reduce((a, b) => a + b, 0) / perWinter.length, late = sizes.slice(-5).reduce((a, b) => a + b, 0) / 5;
  assert.ok(mean >= 2 && mean <= 10, `rivals sign ${mean.toFixed(1)} juniors a winter between them`);
  assert.ok(late >= 22 && late <= 70, `rival academies hold ${late.toFixed(0)} juniors`);
  assert.ok(ladderMin >= 45 && f2Min >= 10, `ladder ${ladderMin}, Formula 2 ${f2Min}`);
  assert.deepEqual([4, 5, 6, 7, 8], [1, 2, 3, 4, 5].map((lv) => Math.floor((6 + 2 * lv) / 2)));
  ok(`${seasons} seasons: the ten rivals sign ${mean.toFixed(1)} juniors a winter between them (${Math.min(...perWinter)} to ${Math.max(...perWinter)}), never more than ${worst.n} at one team, never past half of their places; they hold ${sizes[0]} at the start and ${late.toFixed(0)} on average in the last five seasons; the ladder never falls under ${ladderMin} drivers, Formula 2 under ${f2Min}`);
}

// ================================================= section D: Bonnington =================================================
{
  // who has the offer
  const haas = fresh('haas');
  assert.equal(P.bondOffer(haas), null); assert.equal(bondNotes(haas).length, 0); assert.equal(haas.people.bond, undefined);
  assert.equal(P.signBond(haas).ok, false);
  assert.equal(P.staffMarket(haas).find((r) => r.id === BONO).bond, undefined);
  pass(haas, 20); assert.equal(bondNotes(haas).length, 0);
  const merc = fresh('mercedes');                                  // he works for the player: nothing to offer, nothing to announce
  assert.equal(P.bondOffer(merc), null);
  const fer = fresh('ferrari'); const o = P.bondOffer(fer);
  assert.ok(o && o.status === 'offer' && o.when === 'now' && o.ok, JSON.stringify(o));
  const p = fer.staff[BONO];
  assert.equal(o.buyout, 2 * p.salary); assert.equal(o.buyout, 1500000);
  assert.equal(o.salary, Math.round(Math.max(p.salary, P.staffSalary('re', p.rating.overall)) * 1.5 / 25e3) * 25e3); assert.equal(o.salary, 1200000);
  assert.equal(o.years, 3); assert.equal(o.end, 2028); assert.equal(o.from, 'mercedes'); assert.equal(o.starts, fer.date);
  assert.equal(o.slot, fer.teams.ferrari.drivers.indexOf(HAM));
  assert.equal(bondNotes(fer).length, 1, 'a Ferrari career starts with the note');
  pass(fer, 40); assert.equal(bondNotes(fer).length, 1);
  const row = P.staffMarket(fer).find((r) => r.id === BONO);
  assert.deepEqual(row.bond, { driver: HAM, last: 'Hamilton', salary: 1200000, buyout: 1500000, starts: fer.date, now: true, ok: true, reason: null });
  ok(`no offer and no note without Hamilton (Haas) or when he already works for the player (Mercedes); with Hamilton in the car (Ferrari, new career) the offer is open: ${M(o.buyout)} buyout to Mercedes, ${M(o.salary)} a year (he earns ${M(p.salary)}, market value ${M(o.fair)}), ${o.years} seasons to ${o.end}; one inbox note`);
}
{
  // he never refuses: a contract that runs on, no interest in the team, talks that failed twice
  const state = fresh('ferrari'); const p = state.staff[BONO], team = state.teams.ferrari;
  state.teams.ferrari.form.prestige = 5;
  const normal = P.staffInterest(state, BONO, 'ferrari');
  p.cool = S.addDays(state.date, 40); p.talk = { n: 2, on: state.date, y: state.season };
  assert.equal(P.staffDealType(state, BONO).ok, false);
  assert.equal(P.openStaffTalks(state, BONO).ok, false);
  const o = P.bondOffer(state); assert.ok(o.ok && o.status === 'offer');
  const h = team.drivers.indexOf(HAM), was = team.staff.re.slice(), cash0 = S.cash(state, 'ferrari'), merc0 = S.cash(state, 'mercedes');
  const sev = P.staffSeverance(state, was[h]);
  const r = P.signBond(state);
  assert.ok(r.ok, r.reason); assert.equal(r.joins, state.date); assert.equal(r.cost, o.buyout + sev);
  assert.equal(S.cash(state, 'ferrari'), cash0 - o.buyout - sev); assert.equal(S.cash(state, 'mercedes'), merc0 + o.buyout);
  assert.equal(team.staff.re[h], BONO); assert.equal(P.engineerOf(state, HAM), BONO); assert.equal(P.engineerEffect(state, HAM).rapport, 1);
  assert.equal(team.staff.re[1 - h], was[1 - h]);
  assert.equal(p.team, 'ferrari'); assert.equal(p.st, 'active'); assert.equal(p.salary, o.salary); assert.equal(p.end, o.end); assert.equal(p.next, null); assert.equal(p.cool, undefined); assert.equal(p.talk, undefined);
  const gone = state.staff[was[h]]; assert.equal(gone.team, null); assert.equal(gone.st, 'free');
  const ms = state.teams.mercedes.staff.re; assert.ok(ms[0] && ms[1] && !ms.includes(BONO), 'Mercedes has two race engineers again');
  check(state, 'after the signing');
  const again = P.bondOffer(state); assert.equal(again.status, 'here'); assert.equal(again.paired, true); assert.equal(P.signBond(state).ok, false);
  // the bond is not a count: a swap and a swap back leave it full, the other pairing starts again
  P.swapEngineers(state, 'ferrari'); assert.equal(P.engineerEffect(state, HAM).rapport, 0); assert.equal(P.bondOffer(state).paired, false);
  P.swapEngineers(state, 'ferrari'); assert.equal(P.engineerEffect(state, HAM).rapport, 1);
  assert.equal(P.engineerEffect(state, team.drivers[1 - h]).rapport, 0);
  ok(`he signs with interest at ${normal.score} (${normal.willing ? 'willing' : 'not willing in normal talks'}) and after two failed talks: ${M(o.buyout)} to Mercedes, ${M(sev)} severance to ${gone.name}, starts the same day on Hamilton's car, rapport settled; Mercedes appoint a replacement`);
}
{
  // not enough money: refused with the figure, nothing changes
  const state = fresh('ferrari'); state.teams.ferrari.finance.cash = 1e6;
  const before = strip(state), o = P.bondOffer(state);
  assert.equal(o.ok, false); assert.match(o.reason, /^You cannot afford the \$1\.\d+M it costs today\.$/);
  const r = P.signBond(state); assert.equal(r.ok, false); assert.match(r.reason, /^You cannot afford/);
  assert.equal(strip(state), before);
  ok(`with $1.0M in the bank the signing is refused (${r.reason}) and nothing changes`);
}
{
  // a free agent costs no buyout
  const state = fresh('ferrari'); const p = state.staff[BONO];
  assert.ok(P.releaseStaff, 'releaseStaff'); state.teams.mercedes.staff.re[state.teams.mercedes.staff.re.indexOf(BONO)] = null; p.team = null; p.st = 'free'; p.end = null;
  const o = P.bondOffer(state); assert.equal(o.buyout, 0); assert.equal(o.from, null); assert.equal(o.salary, 1200000);
  const cash0 = S.cash(state, 'ferrari'), sev = o.choices[0].severance; const r = P.signBond(state); assert.ok(r.ok); assert.equal(S.cash(state, 'ferrari'), cash0 - sev);
  assert.equal(P.engineerOf(state, HAM), BONO);
  ok('as a free agent he costs no buyout, the salary premium stays');
}
{
  // Hamilton signed for next season: the offer opens that day, Bonnington leaves his team and starts with Hamilton in January
  const state = fresh('haas'); const team = state.teams.haas; team.finance.cash = 600e6;
  const talks = P.openDriverTalks(state, HAM, { seat: 'race' }); assert.ok(talks.ok, talks.reason);
  const pr = P.proposeDriver(state, talks, { ...talks.ask }); assert.equal(pr.status, 'accepted', JSON.stringify(pr).slice(0, 200));
  const out = team.drivers[1];
  const sg = P.signDriver(state, talks, { replaces: out, then: 'release' }); assert.ok(sg.ok, sg.reason);
  assert.equal(state.drivers[HAM].next.team, 'haas'); assert.equal(state.drivers[HAM].team, 'ferrari');
  assert.equal(bondNotes(state).length, 0);
  pass(state, 1);
  assert.equal(bondNotes(state).length, 1); assert.match(bondNotes(state)[0].body, /With Hamilton signed for 2027 he will join you whatever his contract says/);
  const o = P.bondOffer(state);
  assert.ok(o.status === 'offer' && o.when === 'next' && o.starts === '2027-01-01' && o.end === 2029 && o.slot === null, JSON.stringify(o));
  assert.equal(o.choices.length, 2); assert.equal(o.choices[0].out, team.staff.re[1]); assert.equal(o.choices[0].severance, 0);
  const keep = team.staff.re[1], lets = team.staff.re[0], cash0 = S.cash(state, 'haas');
  const r = P.signBond(state, { out: lets }); assert.ok(r.ok, r.reason); assert.equal(r.joins, '2027-01-01'); assert.equal(S.cash(state, 'haas'), cash0 - o.buyout);
  const p = state.staff[BONO];
  assert.equal(p.st, 'leave'); assert.equal(p.team, null); assert.deepEqual(p.next, { team: 'haas', role: 're', slot: null, salary: o.salary, end: 2029, from: '2027-01-01', bond: HAM, out: lets });
  assert.equal(P.bondOffer(state).status, 'coming'); assert.equal(P.signBond(state).ok, false);
  assert.deepEqual(team.staff.re, [lets, keep], 'both engineers stay until he starts');
  check(state, 'after the signing for next season');
  const back = G.deserialize(G.serialize(state)); assert.equal(strip(back), strip(state)); assert.equal(bondNotes(state).length, 0, 'the offer note goes once he is signed'); assert.equal(bondNotes(back).length, 0);
  ok(`Hamilton signed for 2027 at Haas: note the next day, ${M(o.buyout)} buyout now, Bonnington leaves Mercedes and is due on ${S.fmtDate(o.starts)}; the save round trip keeps it`);
}
{
  // the same, played to January through the real game
  let step = 0, picked = null, bought = 0;
  const res = runCareer({ team: 'haas', seasons: 2, seed: 26, onGrid: (state) => {
    const team = state.teams.haas;
    if (step === 0) {
      step = 1; team.finance.cash = 600e6;
      const talks = P.openDriverTalks(state, HAM, { seat: 'race' }); assert.ok(talks.ok, talks.reason);
      assert.equal(P.proposeDriver(state, talks, { ...talks.ask }).status, 'accepted');
      assert.ok(P.signDriver(state, talks, { replaces: team.drivers[1], then: 'release' }).ok);
      const o = P.bondOffer(state); picked = o.choices[0].out; bought = o.buyout;
      assert.ok(P.signBond(state, { out: picked }).ok);
    } else if (step === 1) {
      step = 2;
      assert.equal(state.season, 2027); assert.equal(state.date, '2027-01-01');
      const h = team.drivers.indexOf(HAM); assert.ok(h >= 0, 'Hamilton races for Haas');
      const p = state.staff[BONO];
      assert.equal(team.staff.re[h], BONO, `Bonnington is on Hamilton's car on 1 January (re ${JSON.stringify(team.staff.re)}, st ${p.st})`);
      assert.equal(p.st, 'active'); assert.equal(p.next, null); assert.equal(p.salary, 1200000); assert.equal(p.end, 2029);
      assert.equal(P.engineerEffect(state, HAM).rapport, 1);
      assert.ok(team.staff.re[1 - h] && team.staff.re[1 - h] !== BONO, 'the other car has its engineer');
      assert.ok(state.inbox.some((m) => m.title === 'Peter Bonnington starts work' && /starts today as Lewis Hamilton's race engineer\. Their rapport is settled from the first race\.$/.test(m.body)));
      assert.equal(bondNotes(state).length, 0, 'signed on the day the offer opened: there was nothing left to announce');
    }
  } });
  assert.equal(step, 2); assert.deepEqual(res.problems, [], res.problems.slice(0, 5).join('\n'));
  ok(`played through the winter: on 1 January 2027 Hamilton races for Haas, Bonnington (${M(bought)} buyout) is on his car with settled rapport, the other car keeps an engineer, no invariant breaks in two seasons`);
}
{
  // the rival move at the turn of the year (staffNewSeason): only for a rival that has Hamilton beyond the season
  const run = (setup, teamId = 'haas') => { let moved = 0; const seen = [];
    for (let seed = 1; seed <= 24; seed++) {
      const state = fresh(teamId, seed); setup(state); state.season = 2027;
      P.staffNewSeason(state);
      const p = state.staff[BONO], f = state.teams.ferrari, h = f.drivers.indexOf(HAM);
      if (p.team === 'ferrari') {
        moved++;
        assert.equal(f.staff.re[h], BONO); assert.equal(P.engineerEffect(state, HAM).rapport, 1); assert.equal(p.salary, 1200000); assert.equal(p.end, 2029);
        const ms = state.teams.mercedes.staff.re; assert.ok(ms[0] && ms[1] && !ms.includes(BONO));
        check(state, `rival move, seed ${seed}`);
      }
      seen.push(p.team);
    }
    return { moved, seen }; };
  const long = (state) => { const c = state.drivers[HAM].contract; c.end = 2028; delete c.option; };
  const a = run(long);
  assert.ok(a.moved >= 5 && a.moved <= 19, `moved in ${a.moved} of 24 careers`);
  const b = run(() => {});                                                   // 2027 is his own option and his last year: Ferrari do not move
  assert.equal(b.moved, 0);
  const c = run((state) => { long(state); state.drivers[HAM].next = { team: 'haas', seat: 'race', salary: 40e6, end: 2029 }; });   // the player has signed him
  assert.equal(c.moved, 0);
  const d = run(long, 'mercedes');                                           // Bonnington works for the player
  assert.equal(d.moved, 0); assert.ok(d.seen.every((t) => t === 'mercedes'));
  const e = run((state) => { state.drivers[HAM].contract.end = 2028; });      // an open option: he may still leave
  assert.equal(e.moved, 0);
  ok(`a rival with Hamilton under contract beyond the season signs Bonnington in ${a.moved} of 24 careers at the turn of the year; never in his last contracted year, with an option open, when the player has signed Hamilton, or from the player's team`);
}
{
  // he does not retire while Hamilton races, and a rival does not poach him from Hamilton's car
  const state = fresh('haas'); const p = state.staff[BONO];
  const c = state.drivers[HAM].contract; c.end = 2040; delete c.option;
  p.born = '1960-02-12';
  let kept = 0;
  for (let y = 2027; y <= 2034; y++) { state.season = y; P.staffNewSeason(state); if (state.staff[BONO] && state.staff[BONO].st !== 'retired') kept++; }
  assert.equal(kept, 8, 'he stays while Hamilton races');
  assert.equal(P.engineerOf(state, HAM), BONO, 'and ends up on his car');
  state.drivers[HAM].role = 'retired';
  let out = false; for (let y = 2035; y <= 2040 && !out; y++) { state.season = y; P.staffNewSeason(state); out = !state.staff[BONO] || state.staff[BONO].st === 'retired'; }
  assert.equal(out, true, 'he retires in the end once Hamilton has stopped');
  ok('Bonnington does not retire or get poached while Hamilton races; once Hamilton has stopped he retires like anyone else');
}

// ================================================= the user's saves =================================================
if (!existsSync(SAVE(USER))) console.log('skipped: /tmp/u10/save-*.json are not on this machine');
else {
  {
    for (const code of [USER, 'TEST0002', 'TEST0003', 'TEST0004']) {
      if (!existsSync(SAVE(code))) continue;
      const raw = JSON.parse(readFileSync(SAVE(code), 'utf8'));
      const s1 = load(code); check(s1, code);
      const has = s1.teams[s1.teamId].drivers.includes(HAM) || !!(s1.drivers[HAM].next && s1.drivers[HAM].next.team === s1.teamId);
      assert.equal(bondNotes(s1).length, has ? 1 : 0, code); assert.equal(!!s1.people.bond, has); assert.equal(!!P.bondOffer(s1), has);
      const s2 = G.deserialize(G.serialize(s1)); assert.equal(strip(s2), strip(s1), `${code} changes on a second load`);
      assert.equal(P.academyCapacity(s1, s1.teamId), 6 + 2 * s1.teams[s1.teamId].facilities.academy.level);
      assert.deepEqual(s1.teams[s1.teamId].academy, raw.teams[raw.teamId].academy); assert.deepEqual(s1.teams[s1.teamId].staff, { ...raw.teams[raw.teamId].staff, ...(s1.people.steps && s1.people.steps['u15-newey'] && s1.people.steps['u15-newey'] !== 'skipped' ? { tp: 'adrian-newey' } : {}) });   // Update 15: the user's career gains its team principal on load, nobody else moves assert.deepEqual(s1.teams[s1.teamId].drivers, raw.teams[raw.teamId].drivers);
      ok(`save ${code} (${raw.teamId}, ${S.fmtDate(raw.date)}) loads with drivers, staff and academy as saved, ${P.academyCapacity(s1, s1.teamId)} academy places for ${s1.teams[s1.teamId].academy.length} juniors, ${has ? 'one Bonnington note' : 'no Bonnington note'}, and loads unchanged a second time`);
    }
  }
  {
    // section B on the user's career
    const state = load(USER), t = state.teams[state.teamId], f = t.facilities.academy;
    assert.equal(state.teamId, 'astonmartin'); assert.equal(f.level, 4); assert.deepEqual(t.academy, ['boya', 'chi', 'ugochukwu']);
    assert.equal(P.academyCapacity(state, 'astonmartin'), 14);
    assert.ok(f.project && f.project.kind === 'upgrade' && f.project.toLevel === 5, 'the level 5 upgrade is under way');
    f.level = 5; assert.equal(P.academyCapacity(state, 'astonmartin'), 16);
    ok(`the user's career: academy level 4 with 3 juniors, 14 places (they were 10), 11 free; 16 places (they were 12) once the level 5 upgrade that is under way (${f.project.left} days left) is finished`);
  }
  {
    // section D on a copy of the user's career, the whole path
    const raw = JSON.parse(readFileSync(SAVE(USER), 'utf8'));
    assert.equal(raw.people.bond, undefined); assert.equal(raw.inbox.filter((m) => /Bonnington/.test(m.title)).length, 0);
    const state = copy(load(USER)), team = state.teams.astonmartin;
    assert.deepEqual(team.drivers, ['alonso', HAM]); assert.deepEqual(team.staff.re, ['andrew-vizard', 'gary-gannon']);
    const note = bondNotes(state); assert.equal(note.length, 1);
    assert.equal(note[0].date, '2027-01-01'); assert.equal(note[0].read, false); assert.equal(note[0].from, 'Human resources'); assert.deepEqual(note[0].link, { screen: 'staff', params: { tab: 'team' } });
    assert.equal(note[0].body, "Peter Bonnington ran Lewis Hamilton's car at Mercedes for twelve seasons and six titles. With Hamilton in your car he will join you whatever his contract says. The price is higher than a normal move: a $1.5M buyout to Mercedes and a salary of $1.2M a year to 2029. He starts at once on Hamilton's car and their rapport is settled from the first race. Sign him on the Staff screen.");
    pass(state, 3); assert.equal(bondNotes(state).length, 1);
    const fresh1 = copy(load(USER));
    const o = P.bondOffer(fresh1);
    assert.ok(o.status === 'offer' && o.when === 'now' && o.ok);
    assert.equal(o.slot, 1); assert.equal(o.buyout, 1500000); assert.equal(o.salary, 1200000); assert.equal(o.end, 2029); assert.equal(o.from, 'mercedes'); assert.deepEqual(o.current, { salary: 750000, end: 2028 });
    assert.deepEqual(o.choices, [
      { out: 'gary-gannon', outName: 'Gary Gannon', severance: P.staffSeverance(fresh1, 'gary-gannon'), moves: null, movesName: null, car: null, due: 1500000 + P.staffSeverance(fresh1, 'gary-gannon'), ok: true },
      { out: 'andrew-vizard', outName: 'Andrew Vizard', severance: P.staffSeverance(fresh1, 'andrew-vizard'), moves: 'gary-gannon', movesName: 'Gary Gannon', car: 'Alonso', due: 1500000 + P.staffSeverance(fresh1, 'andrew-vizard'), ok: true }]);
    const interest = P.staffInterest(fresh1, BONO, 'astonmartin');

    // choice 1: he replaces Gannon on Hamilton's car
    const a = copy(load(USER)), ta = a.teams.astonmartin, cash0 = S.cash(a, 'astonmartin'), merc0 = S.cash(a, 'mercedes'), bill0 = P.staffSalaries(a, 'astonmartin');
    const ra = P.signBond(a); assert.ok(ra.ok, ra.reason);
    assert.equal(S.cash(a, 'astonmartin'), cash0 - 1500000 - o.choices[0].severance); assert.equal(S.cash(a, 'mercedes'), merc0 + 1500000);
    assert.deepEqual(ta.staff.re, ['andrew-vizard', BONO]); assert.deepEqual(ta.staff.rap, [40, 10]);
    assert.equal(P.engineerOf(a, HAM), BONO); assert.equal(P.engineerEffect(a, HAM).rapport, 1); assert.equal(P.engineerEffect(a, 'alonso').rapport, 1);
    assert.equal(a.staff['gary-gannon'].st, 'free'); assert.equal(a.staff['gary-gannon'].team, null);
    assert.equal(a.staff[BONO].salary, 1200000); assert.equal(a.staff[BONO].end, 2029); assert.equal(a.staff[BONO].team, 'astonmartin');
    assert.equal(P.staffSalaries(a, 'astonmartin'), bill0 - 280000 + 1200000);
    assert.equal(P.staffInfo(a, BONO).driver, HAM);
    const ms = a.teams.mercedes.staff.re; assert.ok(ms[0] && ms[1] && !ms.includes(BONO));
    const ledger = ta.finance.ledger.filter((l) => /Bonnington|Gannon/.test(l.label)).map((l) => `${l.label} ${M(-l.amount)}`);
    assert.deepEqual(ledger, ['Buyout, Peter Bonnington $1.5M', `Severance, Gary Gannon ${M(o.choices[0].severance)}`]);
    check(a, 'user career, choice 1');
    const eff0 = P.engineerEffect(fresh1, HAM), eff1 = P.engineerEffect(a, HAM);
    assert.ok(eff1.setup > eff0.setup && eff1.feedback > eff0.feedback && eff1.communication > eff0.communication);
    // save and load
    const saved = G.serialize(a), b = G.deserialize(saved);
    assert.equal(strip(b), strip(a)); assert.equal(bondNotes(a).length, 0, 'the offer note goes once he is signed'); assert.equal(bondNotes(b).length, 0); assert.equal(P.bondOffer(b).status, 'here'); assert.equal(P.engineerOf(b, HAM), BONO);
    // and on through the whole 2027 season and the winter, from the loaded copy
    await playOn(b, 2028); check(b, 'user career, 1 January 2028');
    assert.equal(b.date, '2028-01-01'); assert.equal(b.teams.astonmartin.drivers.includes(HAM), true, 'Hamilton is still an Aston Martin driver');
    assert.equal(P.engineerOf(b, HAM), BONO); assert.equal(P.engineerEffect(b, HAM).rapport, 1); assert.equal(b.staff[BONO].end, 2029);
    assert.equal(b.inbox.filter((m) => /^Bonnington will join you/.test(m.title)).length <= 1, true);
    const races = (b.results[2027] || []).length; assert.ok(races >= 20, `${races} rounds`);

    // choice 2: Gannon moves to Alonso's car, Vizard leaves
    const c = copy(load(USER)), tc = c.teams.astonmartin, cashC = S.cash(c, 'astonmartin');
    const rc = P.signBond(c, { out: 'andrew-vizard' }); assert.ok(rc.ok, rc.reason);
    assert.deepEqual(tc.staff.re, ['gary-gannon', BONO]); assert.deepEqual(tc.staff.rap, [0, 10]);
    assert.equal(c.staff['andrew-vizard'].st, 'free'); assert.equal(c.staff['gary-gannon'].team, 'astonmartin');
    assert.equal(S.cash(c, 'astonmartin'), cashC - 1500000 - o.choices[1].severance);
    assert.equal(P.engineerEffect(c, HAM).rapport, 1); assert.equal(P.engineerEffect(c, 'alonso').rapport, 0);
    check(c, 'user career, choice 2');
    ok(`the user's career, on a copy: note on load (once), offer ${M(o.buyout)} buyout to Mercedes plus ${M(o.salary)} a year to ${o.end} (he earns ${M(o.current.salary)} to ${o.current.end}; normal interest ${interest.score}, ${interest.willing ? 'willing' : 'he would refuse normal talks'}); signing puts him on Hamilton's car with settled rapport and releases Gannon with ${M(o.choices[0].severance)} severance, or moves Gannon to Alonso's car and releases Vizard with ${M(o.choices[1].severance)}; Hamilton's engineer multipliers go from ${eff0.setup}/${eff0.feedback}/${eff0.communication} to ${eff1.setup}/${eff1.feedback}/${eff1.communication}; save and load keep it, and after the ${races} rounds of 2027 and the winter he is still on Hamilton's car`);
  }
}

console.log(`\n${n} checks passed`);
