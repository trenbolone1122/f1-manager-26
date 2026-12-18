// fm_people_dept: line-ups over many seasons. node tests/fm_people_dept-career.mjs [--long]
// Three seasons with three different teams, then twenty-five seasons with three teams (eight with --long).
import assert from 'node:assert/strict';
import * as P from '../js/mgr/people.js';
import { GRID_2027, DRIVERS } from '../js/data/season.js';
import { JUNIORS, STAFF } from '../js/data/world.js';
import { runCareer } from './fm_people_dept-lib.mjs';

// ---------- seat changes per winter ----------
// One career is one draw: any change to the order of the random draws reshuffles it, and about one 25-season career in ten
// has a winter with more than ten new seat holders (two champions retire and a rich team changes both drivers). So a bound on
// every winter of one seed fails by chance. The guard is on the distribution instead, over every winter of the long careers:
// the mean, the share of busy winters (more than 8 changes), the share of very busy ones (more than 10), and a hard maximum
// that no single winter may pass.
// Reference distribution, measured 2026-11-29 on 48 careers of 25 seasons per build, same seeds on both (1152 winters each):
//   commit 5832577 (release of Update 16b): mean 4.25, sd 2.33, p90 7, p99 10, 3.6% above 8, 0.6% above 10, largest 13
//   commit 67e4eb3 (the build before it):   mean 4.24, sd 2.23, p90 7, p99 10, 3.0% above 8, 0.3% above 10, largest 13
// The old bound (every winter at most 10) failed 7 of those 48 careers at 5832577 and 3 of 48 at 67e4eb3.
// False alarms: each limit is where a build with the reference figures fails about once in a thousand runs, and on the
// measured careers of either build no single career and none of 20000 random sets of three failed. Power with three careers:
// a build whose every winter has two more changes fails every time, one more change about two runs in three. So a failure
// here most likely means the driver market changed, not that a seed was unlucky: measure many seeds before moving a limit.
const CHURN = { mean: 4.3, sd: 2.35, over8: 0.04, over10: 0.007, max: 14, z: 3.1, alpha: 1e-3 };
const binomAbove = (n, p, k) => { let pmf = (1 - p) ** n, cdf = pmf; for (let i = 1; i <= k; i++) { pmf *= ((n - i + 1) / i) * (p / (1 - p)); cdf += pmf; } return 1 - cdf; };   // P(more than k of n)
const allowed = (n, p) => { let k = 0; while (binomAbove(n, p, k) >= CHURN.alpha) k++; return k; };
function churnGuard(lists, label) {
  const all = lists.flat(), n = all.length, mean = avg(all), limit = CHURN.mean + CHURN.z * CHURN.sd / Math.sqrt(n);
  const over8 = all.filter((x) => x > 8).length, over10 = all.filter((x) => x > 10).length, max8 = allowed(n, CHURN.over8), max10 = allowed(n, CHURN.over10);
  assert.ok(mean <= limit, `${label}: ${mean.toFixed(2)} seat changes a winter on average over ${n} winters (limit ${limit.toFixed(2)}, reference ${CHURN.mean})`);
  assert.ok(over8 <= max8, `${label}: ${over8} of ${n} winters with more than 8 seat changes (limit ${max8})`);
  assert.ok(over10 <= max10, `${label}: ${over10} of ${n} winters with more than 10 seat changes (limit ${max10})`);
  return `seat changes a winter ${mean.toFixed(2)} on average over ${n} winters (limit ${limit.toFixed(2)}), ${over8} above 8 (limit ${max8}), ${over10} above 10 (limit ${max10}), largest ${Math.max(...all)} (limit ${CHURN.max})`;
}

const real = new Set([...DRIVERS, ...JUNIORS].map((d) => `${d.first} ${d.last}`.toLowerCase()).concat(STAFF.map((s) => s.name.toLowerCase())));
const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;

function review(res, label, seasons) {
  assert.deepEqual(res.problems, [], `${label}:\n${res.problems.slice(0, 20).join('\n')}`);
  assert.equal(res.grids.length, seasons, `${label}: ${res.grids.length} grids`);
  for (const g of res.grids) {
    const ids = Object.values(g.teams).flatMap((t) => t.drivers);
    assert.equal(ids.length, 22, `${label} ${g.season}: 22 race drivers`);
    assert.equal(new Set(ids).size, 22, `${label} ${g.season}: nobody races for two teams`);
    const all = Object.values(g.teams).flatMap((t) => [...t.drivers, t.reserve, ...t.academy].filter(Boolean));
    assert.equal(new Set(all).size, all.length, `${label} ${g.season}: nobody is on two teams' books`);
    const a = avg(g.ages), o = avg(g.overall);
    assert.ok(a >= 24.5 && a <= 32.5, `${label} ${g.season}: average age ${a.toFixed(1)}`);
    assert.ok(Math.max(...g.ages) <= 46 && Math.min(...g.ages) >= 17, `${label} ${g.season}: ages ${Math.min(...g.ages)} to ${Math.max(...g.ages)}`);
    assert.ok(o >= 82 && o <= 90, `${label} ${g.season}: average overall ${o.toFixed(1)}`);
    if (g.season > res.grids[0].season) assert.ok(g.changes <= CHURN.max, `${label} ${g.season}: ${g.changes} seat changes in one winter (no winter may pass ${CHURN.max})`);
  }
  const st = res.state;
  for (const d of Object.values(st.drivers)) if (d.gen) assert.ok(!real.has(`${d.first} ${d.last}`.toLowerCase()), `generated driver named after a real person: ${d.first} ${d.last}`);
  for (const p of Object.values(st.staff)) if (p.gen) assert.ok(!real.has(p.name.toLowerCase()), `generated staff named after a real person: ${p.name}`);
}

// ---------- three seasons, three teams ----------
for (const [team, seed] of [['haas', 26], ['ferrari', 3], ['cadillac', 77]]) {
  const res = runCareer({ team, seasons: 3, seed });
  review(res, `${team} x3`, 3);
  // the confirmed 2027 grid is applied first for every rival team
  const g27 = res.grids.find((g) => g.season === 2027);
  for (const [tid, pair] of Object.entries(GRID_2027.teams)) {
    if (tid === team) continue;
    assert.deepEqual(g27.teams[tid].drivers.slice().sort(), pair.slice().sort(), `${team} career: 2027 ${tid} line-up ${g27.teams[tid].drivers} should be ${pair}`);
  }
  // no generated driver needed this early, the real pool is deep
  for (const g of res.grids) for (const t of Object.values(g.teams)) for (const id of t.drivers) assert.ok(!res.state.drivers[id] || !res.state.drivers[id].gen, `generated driver ${id} on the grid in ${g.season}`);
  console.log(`ok  ${team}: 3 seasons, seat changes per winter ${res.grids.slice(1).map((g) => g.changes).join(', ')}, 2027 grid as confirmed, save ${(res.bytes / 1024).toFixed(0)} KB`);
}

// ---------- twenty-five seasons ----------
const long = [['haas', 26], ['williams', 7], ['mclaren', 101]].concat(process.argv.includes('--long') ? [['ferrari', 33], ['cadillac', 34], ['haas', 4], ['haas', 12], ['williams', 31]] : []);
const winters = [];
for (const [team, seed] of long) {
  const perSeason = [];
  const res = runCareer({ team, seasons: 25, seed, onGrid(state, g) {
    const staff = Object.values(state.staff).filter((p) => p.st === 'active');
    const ladder = Object.values(state.drivers).filter((d) => d.role !== 'retired' && d.role !== 'race' && P.isLadder(d.series));
    perSeason.push({ season: g.season, staffAge: avg(staff.map((p) => P.age(state, p))), staffMax: Math.max(...staff.map((p) => P.age(state, p))), ladder: ladder.length, f2: ladder.filter((d) => d.series === 'F2').length,
      free: Object.values(state.drivers).filter((d) => d.role === 'free' && d.sl).length, gen: Object.values(state.teams).flatMap((t) => t.drivers).filter((id) => state.drivers[id].gen).length });
  } });
  review(res, `${team} x25`, 25);
  winters.push(res.grids.slice(1).map((g) => g.changes));
  assert.ok(res.bytes < 1.5 * 1024 * 1024, `save is ${(res.bytes / 1024).toFixed(0)} KB`);
  for (const s of perSeason) {
    assert.ok(s.staffAge >= 42 && s.staffAge <= 57, `${s.season}: staff average age ${s.staffAge.toFixed(1)}`);
    assert.ok(s.staffMax <= 76, `${s.season}: oldest working staff ${s.staffMax}`);
    assert.ok(s.ladder >= 45, `${s.season}: only ${s.ladder} drivers on the junior ladder`);
    assert.ok(s.f2 >= 10 && s.f2 <= 22, `${s.season}: ${s.f2} drivers in F2`);
    assert.ok(s.free >= 8, `${s.season}: only ${s.free} free agents with a licence`);
  }
  const lastGen = perSeason[perSeason.length - 1].gen;
  assert.ok(perSeason.slice(0, 5).every((s) => s.gen === 0), 'no generated driver on the grid in the first five seasons');
  assert.ok(lastGen >= 6, `after 25 seasons the grid has moved on: ${lastGen} newcomers racing`);
  const champs = new Set(); for (const g of res.grids) champs.add(Object.values(g.teams).flatMap((t) => t.drivers).sort((a, b) => 0)[0]);
  console.log(`ok  ${team}: 25 seasons to ${res.grids[24].season}, grid age ${avg(res.grids.map((g) => avg(g.ages))).toFixed(1)} on average (${Math.min(...res.grids.flatMap((g) => g.ages))} to ${Math.max(...res.grids.flatMap((g) => g.ages))}), staff age ${Math.min(...perSeason.map((s) => s.staffAge)).toFixed(1)} to ${Math.max(...perSeason.map((s) => s.staffAge)).toFixed(1)}, generated drivers racing at the end ${lastGen}, save ${(res.bytes / 1024).toFixed(0)} KB`);
}
console.log(`ok  ${long.length} careers of 25 seasons: ${churnGuard(winters, `${long.length} careers x25`)}`);
console.log('\nfm_people_dept career: passed');
