// fm_people_dept: CONTRACT.md Update 16, section 9 (practice follows staff quality): people.practiceStaff and its helpers.
// timeout 300 node tests/fm_people_dept-u16d.mjs
// Read only input, used when it is there (the checks that need it are skipped otherwise and say so):
//   /tmp/cur7.json                               the user's career (Aston Martin, 1 July 2028, twelve teams, Bonnington on Hamilton's car)
//   dev/fixtures/twelve-player-midseason.json    a career whose player runs the twelfth team
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import * as G from '../js/mgr/game.js';
import * as S from '../js/mgr/services.js';
import * as P from '../js/mgr/people.js';
import { unregisterTeam } from '../js/data/season.js';

const SAVE = '/tmp/cur7.json', FIX = new URL('../dev/fixtures/', import.meta.url).pathname;
G.setStrict(true);
let n = 0; const ok = (label) => { n++; console.log(`ok ${String(n).padStart(2)}  ${label}`); };
const skip = (label) => console.log(`skip   ${label}`);
const fresh = (teamId = 'haas', seed = 26, background = 'racer') => { unregisterTeam(); return G.newGame({ manager: { name: 'Team Principal', cc: 'gb', background }, teamId, seed }); };
const rawState = (file) => { const j = JSON.parse(readFileSync(file, 'utf8')); return j.state || j; };
const load = (file) => { unregisterTeam(); return G.deserialize(JSON.stringify(rawState(file))); };
const BARS = P.PRACTICE_BARS, K = P.PRACTICE;
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const near = (a, b, eps, what) => assert.ok(Math.abs(a - b) <= eps, `${what}: ${a} against ${b}`);
const grid = (state) => S.teamIds(state).flatMap((t) => state.teams[t].drivers.filter(Boolean));
function centred(state, what) {
  const g = P.practiceGrid(state), ids = grid(state);
  assert.deepEqual(Object.keys(g).sort(), [...ids].sort(), `${what}: one entry for every race driver`);
  for (const bar of BARS) {
    near(mean(ids.map((id) => g[id].start[bar])), K.base, 1e-9, `${what}: mean start ${bar}`);
    near(mean(ids.map((id) => g[id].yield[bar])), 1, 1e-9, `${what}: mean yield ${bar}`);
    for (const id of ids) {
      const r = g[id];
      assert.ok(r.start[bar] >= K.startLim[0] - 1e-12 && r.start[bar] <= K.startLim[1] + 1e-12, `${what}: ${id} start ${bar} ${r.start[bar]}`);
      assert.ok(r.yield[bar] >= K.yieldLim[0] - 1e-12 && r.yield[bar] <= K.yieldLim[1] + 1e-12, `${what}: ${id} yield ${bar} ${r.yield[bar]}`);
    }
  }
  return g;
}
const copyOK = (r, what) => {
  assert.deepEqual(r.why, r.whyBy.setup, `${what}: why is the Setup list`);
  for (const bar of BARS) {
    const list = r.whyBy[bar]; assert.ok(Array.isArray(list) && list.length >= 1 && list.length <= 3, `${what}: ${bar} has ${list.length} reasons`);
    for (const t of list) assert.ok(typeof t === 'string' && t.length > 2 && t.length <= 44 && !/[\u2014\u2013!]|\.$|\p{Extended_Pictographic}/u.test(t), `${what}: reason "${t}"`);
  }
};
const range = (g, kind, bar) => { const v = Object.values(g).map((r) => r[kind][bar]); return [Math.min(...v), Math.max(...v)]; };

// 1. the grid average does not move: every team as the player's, a new career
{
  for (const [team, seed, bg] of [['haas', 26, 'racer'], ['mclaren', 3, 'strategist'], ['cadillac', 77, 'engineer'], ['astonmartin', 5, 'commercial']]) {
    const st = fresh(team, seed, bg), g = centred(st, `new ${team}`);
    for (const id of grid(st)) copyOK(g[id], `new ${team} ${id}`);
  }
  ok('a new career: the grid mean of every opening value is 0.34 and of every yield 1, for four different player teams; every value inside the limits; reasons are short phrases');
}

// 2. pure: nothing is written, nothing is drawn, the same answer twice, the one-driver call agrees with the grid call
{
  const st = fresh('williams', 7), before = G.serialize(st);
  const g1 = P.practiceGrid(st), g2 = P.practiceGrid(st);
  assert.deepEqual(g1, g2);
  for (const id of grid(st)) assert.deepEqual(P.practiceStaff(st, id), g1[id], id);
  assert.equal(P.practiceStaff(st, 'nobody-of-that-name').engineer, null);
  assert.equal(G.serialize(st), before, 'the state is untouched');
  ok('pure: the state is byte for byte the same after the calls, two calls agree, and practiceStaff(driver) is practiceGrid()[driver]; an unknown id does not throw');
}

// 3. a fixed slope: one point of an engineer is worth the same on any car
{
  const st = fresh('haas', 26), ids = grid(st), a = ids[0], b = ids[ids.length - 1];
  const g0 = P.practiceGrid(st);
  for (const [who, skill, bar, w] of [[a, 'setup', 'setup', K.w.re], [b, 'setup', 'setup', K.w.re], [a, 'feedback', 'tyreData', K.w.fb], [b, 'communication', 'knowledge', K.w.comm]]) {
    const s2 = G.deserialize(G.serialize(st)), re = s2.staff[P.engineerOf(s2, who)]; re.rating[skill] += 1;
    const g = P.practiceGrid(s2), other = ids.find((x) => x !== who && s2.drivers[x].team !== s2.drivers[who].team);
    near((g[who].start[bar] - g[other].start[bar]) - (g0[who].start[bar] - g0[other].start[bar]), K.start[bar] * w, 1e-9, `${who} ${skill} start`);
    near((g[who].yield[bar] - g[other].yield[bar]) - (g0[who].yield[bar] - g0[other].yield[bar]), K.gain[bar] * w, 1e-9, `${who} ${skill} yield`);
    const mate = s2.teams[s2.drivers[who].team].drivers.find((x) => x !== who);
    near(g[mate].start[bar] - g[other].start[bar], g0[mate].start[bar] - g0[other].start[bar], 1e-9, 'the other car of the team is not helped');
    centred(s2, `after ${skill} +1`);
  }
  // the technical lead and the simulator help both cars alike
  const s3 = G.deserialize(G.serialize(st)); s3.staff[s3.teams.haas.staff.td].rating.design += 4;
  const g3 = P.practiceGrid(s3), [h1, h2] = s3.teams.haas.drivers, far = ids.find((x) => s3.drivers[x].team !== 'haas');
  for (const h of [h1, h2]) near((g3[h].start.setup - g3[far].start.setup) - (g0[h].start.setup - g0[far].start.setup), 4 * K.w.lead * K.start.setup, 1e-9, 'technical director +4');
  const s4 = G.deserialize(G.serialize(st)); s4.teams.haas.facilities.simulator.level += 1; s4.teams.haas.facilities.simulator.condition = 100;
  const g4 = P.practiceGrid(s4); for (const h of [h1, h2]) assert.ok(g4[h].start.setup > g3[h].start.setup - 4 * K.w.lead * K.start.setup + 0.005 && g4[h].yield.setup > g0[h].yield.setup + 0.005, 'a better simulator lifts both cars');
  ok('fixed slope: one more point of setup, feedback or radio on an engineer moves his own car by exactly the slope on either of two teams and not his team mate; the technical director and the simulator lift both cars');
}

// 4. per driver, not per team; rapport; the bond
{
  const st = fresh('haas', 26), t = st.teams.haas, [d0, d1] = t.drivers;
  st.staff[t.staff.re[0]].rating.setup = 95; st.staff[t.staff.re[1]].rating.setup = 75;
  const g = P.practiceGrid(st);
  near(g[d0].start.setup - g[d1].start.setup, 20 * K.start.setup, 1e-9, 'twenty points between the two engineers');
  assert.ok(g[d0].why[0].endsWith(' 95') && g[d0].why[0].startsWith(st.staff[t.staff.re[0]].name), `the strong engineer leads the reasons: ${g[d0].why}`);
  assert.ok(g[d1].why.includes(`${st.staff[t.staff.re[1]].name} 75`), `the weak one is named: ${g[d1].why}`);
  const s2 = G.deserialize(G.serialize(st)); s2.teams.haas.staff.rap = [0, 10];
  const r0 = P.practiceStaff(s2, d0), r1 = P.practiceStaff(s2, d1);
  assert.equal(r0.rapport, 0); assert.equal(r1.rapport, 1); assert.ok(r0.whyBy.setup.includes('new pairing') || r0.parts.setup.some((x) => x.text === 'new pairing'));
  s2.teams.haas.staff.rap = [10, 10]; const full = P.practiceStaff(s2, d0);
  // against another team's car, so that the shift of the grid mean cancels
  const far = grid(s2).find((x) => s2.drivers[x].team !== 'haas'); s2.teams.haas.staff.rap = [0, 10];
  const lo = P.practiceGrid(s2); s2.teams.haas.staff.rap = [10, 10]; const hi = P.practiceGrid(s2);
  near((hi[d0].start.setup - hi[far].start.setup) - (lo[d0].start.setup - lo[far].start.setup), K.rapport * K.start.setup, 1e-9, 'ten races together');
  assert.ok(full.start.setup > r0.start.setup);
  s2.teams.haas.staff.rap = [3, 10]; assert.ok(P.practiceStaff(s2, d0).parts.setup.some((x) => x.text === '3 races together'));
  // vacant: a deputy, said so
  const s3 = G.deserialize(G.serialize(st)), gone = s3.staff[s3.teams.haas.staff.re[0]]; Object.assign(gone, { team: null, st: 'free', end: null }); s3.teams.haas.staff.re[0] = null;
  const v = P.practiceStaff(s3, d0); assert.equal(v.engineer, null); assert.equal(v.why[0], 'no race engineer'); assert.ok(v.start.setup < g[d1].start.setup); centred(s3, 'a vacant engineer');
  ok('per driver: twenty points between the two engineers of one team are twenty slopes between its two cars and each is named; a new pairing costs five points and says so; a vacant post reads "no race engineer" and the grid stays centred');
}

// 5. limits: extreme people stay inside the limits and the grid mean is put back
{
  const st = fresh('ferrari', 3);
  const t = st.teams.ferrari, u = st.teams.cadillac;
  for (const k of ['setup', 'feedback', 'communication']) { st.staff[t.staff.re[0]].rating[k] = 99; st.staff[u.staff.re[0]].rating[k] = 40; st.staff[u.staff.re[1]].rating[k] = 40; }
  st.staff[u.staff.td].rating.design = 40; st.staff[u.staff.sd].rating.operations = 40; st.staff[u.staff.sd].rating.regulations = 40;
  const g = centred(st, 'extreme');
  assert.ok(g[u.drivers[0]].start.setup <= K.startLim[0] + 1e-9 && g[u.drivers[0]].yield.setup <= K.yieldLim[0] + 1e-9, 'the weakest car sits on the lower limits');
  assert.ok(g[t.drivers[0]].start.setup > g[t.drivers[1]].start.setup);
  ok('limits: with engineers of 99 and 40 every value stays inside 0.15 to 0.60 and 0.80 to 1.20 and the grid means are still exactly 0.34 and 1');
}

// 6. a rookie in first practice takes a regular's car: that car's engineer as a new pairing, his own experience, the grid unmoved
{
  const st = fresh('mclaren', 101), t = st.teams.mclaren, reg = t.drivers[1], rk = t.reserve || (t.academy || [])[0];
  assert.ok(rk, 'McLaren has a reserve or an academy driver');
  const g0 = P.practiceGrid(st), r = P.practiceStaff(st, rk, { seat: reg });
  assert.equal(r.engineer, t.staff.re[1]); assert.equal(r.rapport, 0); assert.equal(r.teamId, 'mclaren');
  assert.ok(r.start.setup < g0[reg].start.setup, 'a new pairing starts lower than the regular');
  near(g0[reg].start.setup - r.start.setup, K.rapport * (1 - 0) * K.start.setup * (g0[reg].rapport), 1e-9, 'setup: the same car less the rapport');
  assert.ok(r.start.knowledge <= g0[reg].start.knowledge + 1e-9, 'he knows the tracks no better');
  assert.deepEqual(P.practiceGrid(st), g0); assert.deepEqual(P.practiceStaff(st, reg, { seat: reg }), g0[reg]);
  const lone = P.practiceStaff(st, rk); assert.equal(lone.engineer, null); assert.ok(lone.start.setup >= K.startLim[0] && lone.yield.setup >= K.yieldLim[0]);
  ok('first practice: a reserve in a regular\'s car gets that car\'s engineer as a new pairing with his own starts, inside the limits, and the regulars\' figures do not move');
}

// 7. target ranges on the 2026 grid
{
  const st = fresh('haas', 26), g = P.practiceGrid(st);
  const [lo, hi] = range(g, 'start', 'setup'); assert.ok(hi >= 0.46 && hi <= 0.54 && lo >= 0.19 && lo <= 0.26, `setup start ${lo.toFixed(3)} to ${hi.toFixed(3)}`);
  for (const bar of ['knowledge', 'tyreData']) { const [a, b] = range(g, 'start', bar); assert.ok(a >= 0.25 && b <= 0.43 && b - a >= 0.08, `${bar} start ${a.toFixed(3)} to ${b.toFixed(3)}`); }
  for (const bar of BARS) { const [a, b] = range(g, 'yield', bar); assert.ok(b >= 1.10 && b <= 1.20 && a <= 0.93 && a >= 0.80, `${bar} yield ${a.toFixed(3)} to ${b.toFixed(3)}`); }
  const best = Object.values(g).sort((x, y) => y.start.setup - x.start.setup)[0], worst = Object.values(g).sort((x, y) => x.start.setup - y.start.setup)[0];
  ok(`the 2026 grid: Setup opens between ${Math.round(lo * 100)}% (${worst.driverId}) and ${Math.round(hi * 100)}% (${best.driverId}), Track and Tyre data in a narrower band, yields from about 0.85 to 0.91 at the weak end to about 1.15`);
}

// 8. the Staff screen figure: an engineer's own share against the average engineer
{
  const st = fresh('haas', 26), t = st.teams.haas; st.staff[t.staff.re[0]].rating.setup = 95;
  const e = P.engineerPractice(st, t.staff.re[0]), g = P.practiceGrid(st);
  assert.equal(e.driverId, t.drivers[0]); assert.deepEqual(e.start, g[t.drivers[0]].start); assert.equal(e.base, K.base);
  const res = grid(st).map((id) => st.staff[P.engineerOf(st, id)].rating.setup), rap = grid(st).map((id) => -K.rapport * (1 - g[id].rapport));
  near(e.own.start.setup, K.start.setup * ((95 - mean(res)) + (-K.rapport * (1 - e.rapport) - mean(rap))), 1e-9, 'his share is his skill and rapport against the grid average');
  assert.ok(e.own.yield.setup > 0.05 && e.own.start.setup > 0.05);
  assert.equal(P.engineerPractice(st, t.staff.td), null); assert.equal(P.engineerPractice(st, 'nobody'), null);
  ok('engineerPractice: his car\'s opening values and his own share of them against the average race engineer of the grid; null for anybody who is not a race engineer with a driver');
}

// 9. twelve teams, the player as the entrant
{
  const file = FIX + 'twelve-player-midseason.json';
  if (existsSync(file)) {
    const st = load(file), before = G.serialize(st), g = centred(st, 'twelve');
    assert.equal(S.teamIds(st).length, 12); for (const id of st.teams[st.teamId].drivers) { assert.ok(g[id], `${id} of the twelfth team`); copyOK(g[id], id); }
    assert.equal(G.serialize(st), before);
    ok(`a twelfth team run by the player: ${Object.keys(g).length} cars, centred, its two cars answered (${st.teams[st.teamId].drivers.map((id) => `${id} ${Math.round(g[id].start.setup * 100)}%`).join(', ')})`);
  } else { skip('no dev/fixtures/twelve-player-midseason.json'); }
}

// 10. the user's career
{
  if (existsSync(SAVE)) {
    const st = load(SAVE), before = G.serialize(st), g = centred(st, 'the user\'s career');
    for (const id of grid(st)) copyOK(g[id], id);
    const h = g.hamilton, b = g.bearman; assert.ok(h && b, 'Hamilton and Bearman race for him');
    assert.equal(h.engineer, 'peter-bonnington'); assert.equal(h.rapport, 1);
    assert.ok(h.start.setup - b.start.setup >= 0.08, `Hamilton ${h.start.setup.toFixed(3)} against Bearman ${b.start.setup.toFixed(3)}`);
    assert.ok(h.start.setup >= 0.46 && h.start.setup <= 0.54 && h.why[0] === 'Peter Bonnington 93', `Hamilton: ${h.start.setup.toFixed(3)} ${h.why}`);
    const [lo, hi] = range(g, 'start', 'setup'); assert.ok(hi <= 0.54 && lo >= 0.19 && lo <= 0.26, `setup start ${lo.toFixed(3)} to ${hi.toFixed(3)}`);
    assert.equal(G.serialize(st), before, 'the save is untouched');
    const w = st.weekend, pr = w && w.sessions.find((x) => x.id === 'practice');
    ok(`the user's career (${st.date}, ${S.teamIds(st).length} teams${pr ? `, practice ${pr.status}` : ''}): Hamilton opens Setup at ${Math.round(h.start.setup * 100)}% (${h.why.join(', ')}), Bearman at ${Math.round(b.start.setup * 100)}% (${b.why.join(', ')}); grid ${Math.round(lo * 100)}% to ${Math.round(hi * 100)}%; nothing in the save changes`);
  } else { skip(`no ${SAVE}: the user's career`); }
}

console.log(`\nfm_people_dept-u16d: ${n} checks passed`);
