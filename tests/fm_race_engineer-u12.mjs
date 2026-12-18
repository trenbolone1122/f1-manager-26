// F1 Manager 26, Update 12: a twelfth team on the grid. 24 cars in the full model and in the fast simulation, a twelfth
// pit box, qualifying 24 to 17 to 10, clean starts from P23 and P24 at every circuit, and 22 car results that have not moved.
// Run: node tests/fm_race_engineer-u12.mjs
//   --golden   prints the 22 car digests instead of testing (FM_ROOT=<a clean copy of a commit> to take them from that commit)
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const ROOT = process.env.FM_ROOT || fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const SIM = await import(ROOT + '/js/sim.js');
const DATA = await import(ROOT + '/js/data/season.js');
const { createRace, simulateSession } = await import(ROOT + '/js/race/model.js');
const TRK = await import(ROOT + '/js/race/tracks.js');
const WK = await import(ROOT + '/js/race/weekend.js');

let n = 0; const ok = (name, f) => { f(); n++; console.log('ok  ' + name); };
const DRY = { actual: { keys: [[-0.3, 0], [1.5, 0]] } };
const PLAYERS = ['leclerc', 'hamilton'];
const CAR_L = 5.3, CAR_W = 1.9;

// A founded team as the career registers it: the shape of a TEAMS entry. Its two drivers are real drivers without a 2026 race seat.
const DEF12 = {
  id: 'team12', name: 'Test Grand Prix', short: 'Test GP', code: 'TGP', chassis: 'TGP-01', pu: 'Ferrari', base: 'Silverstone, United Kingdom', principal: 'Test Principal',
  color: '#19C3B2', color2: '#101820', drivers: ['tsunoda', 'camara'], perf: { pace: 52, reliability: 66, power: 90, aero: 50, tyreWear: 72 }, sponsors: [],
  livery: { base: '#19C3B2', secondary: '#101820', accent: '#FFFFFF', finish: 'gloss', design: 'split' }, custom: true, since: 2027, follow: 'name',
};
const entries22 = (form = 11) => SIM.applyForm(SIM.buildEntries(), form).map((e) => ({ ...e, pit: 0.6, strategy: 0.6 }));
function entries24(form = 11) {
  DATA.registerTeam(DEF12);
  const grid = DATA.TEAMS.flatMap(t => t.drivers.map(d => ({ driverId: d, teamId: t.id }))).concat(DEF12.drivers.map(d => ({ driverId: d, teamId: DEF12.id })));
  return SIM.applyForm(SIM.buildEntries({ grid }), form).map((e) => ({ ...e, pit: e.teamId === DEF12.id ? 0.45 : 0.6, strategy: 0.6 }));
}
const lapsOf = (circuitId, pct = 100) => Math.max(5, Math.round(SIM.circuitInfo(circuitId).laps * pct / 100));
const ids = (res) => res.classification.map(r => r.driverId);
const sum = (a) => a.reduce((x, y) => x + y, 0);

// ------------------------------------------------------------------ 22 cars: the same seed gives the same result as before
const drivers22 = DATA.TEAMS.flatMap(t => t.drivers).sort();
function digest(res) {
  // Guard both comparison and --golden: a repeatable but unfinished or empty session is never a reference.
  const label = `${res.circuitId} ${res.type}`, cl = res.classification;
  assert.equal(res.completed, true, `${label}: completed`);
  assert.equal(cl.length, 22, `${label}: all 22 cars classified`);
  assert.deepEqual(ids(res).sort(), drivers22, `${label}: exactly the starting field`);
  cl.forEach((r, i) => assert.equal(r.pos, i + 1, `${label}: classification in position order`));
  assert.deepEqual(cl.map(r => r.grid).sort((a, b) => a - b), cl.map(r => r.pos), `${label}: one car per grid slot`);
  const first = cl[0];
  assert.ok(first.status === 'FIN' && first.laps > 0 && Number.isFinite(first.time) && first.time > 0, `${label}: valid winning time`);
  if (res.type === 'race' || res.type === 'sprint') assert.equal(first.laps, res.laps, `${label}: full distance`);
  return SIM.hashSeed(JSON.stringify([cl.map(r => [r.driverId, r.pos, r.grid, r.laps, r.time, r.best, r.pits, r.tyres, r.status, r.penalty, r.points]),
    res.fastestLap, (res.events || []).length, (res.stops || []).length, (res.segments || []).map(s => [s.name, s.times, s.eliminated])]));
}
function digests22() {
  const out = {};
  for (const [cid, pct] of [['monaco', 100], ['cota', 100], ['monza', 50]]) {
    const base = { circuitId: cid, entries: entries22(), seed: 7, playerTeamId: 'ferrari', playerDrivers: PLAYERS };
    const q = simulateSession({ ...base, type: 'quali', weather: DRY }); out[cid + ' quali'] = digest(q);
    const laps = lapsOf(cid, pct);
    out[cid + ' race'] = digest(simulateSession({ ...base, type: 'race', laps, grid: ids(q), weather: DRY }));
    out[cid + ' race, rain'] = digest(simulateSession({ ...base, type: 'race', laps, grid: ids(q), seed: 9, weather: { actual: { keys: [[-0.3, 0], [0.3, 0], [0.4, 0.6], [0.7, 0.5], [0.85, 0], [1.5, 0]] } } }));
    const sq = simulateSession({ ...base, type: 'sprintQuali', weather: DRY }); out[cid + ' sprint qualifying'] = digest(sq);
    out[cid + ' sprint'] = digest(simulateSession({ ...base, type: 'sprint', laps: Math.max(5, Math.round(laps / 3)), grid: ids(sq), weather: DRY }));
    out[cid + ' practice'] = digest(simulateSession({ ...base, type: 'practice', weather: DRY }));
    const fq = SIM.simulateQualifying({ circuit: cid, entries: base.entries, seed: 7 }); out[cid + ' fast qualifying'] = digest(fq);
    out[cid + ' fast race'] = digest(SIM.simulateRace({ circuit: cid, entries: base.entries, grid: ids(fq), laps, seed: 7 }));
    out[cid + ' fast sprint'] = digest(SIM.simulateRace({ circuit: cid, entries: base.entries, grid: ids(fq), laps: Math.round(laps / 3), sprint: true, seed: 7 }));
  }
  return out;
}
// Originally taken from a clean copy of commit 9b65cf3 (Update 10, before the twelfth team).
// They follow the season data: if team or driver numbers change on purpose, take them again from the commit before the change.
// Update 16: every car starts a race or a sprint with a full battery (it was 70%). The nine race and sprint digests of the
// full model were taken again with that one change; the other eighteen (timed sessions and the fast simulation) did not move.
// Update 16, track fit: a car's power-against-downforce character and its tyre care are measured against the grid and the
// calendar (MODEL.BIAS 0.004, MODEL.TYRE_FIT 0.0015) and weekend form is 0.0033. All 27 were taken again. With the two fit
// constants at zero and form at 0.0035 the old and the new code give the same 27 digests, so nothing else moved.
// A clean ec415a6 comparison showed all 18 driven sessions had moved since Update 16 (pit paths, spacing and passing).
// These 18 values include the subsequent calibrated dry acceleration, qualifying traffic and safety-car launch fixes.
// Two independent runs agreed after the lap-time checks passed. The nine fast results are unchanged from Update 16.
// From the checkout under test (or ec415a6 to compare before the fixes):
//   FM_ROOT="$PWD" node tests/fm_race_engineer-u12.mjs --golden
// The sustained closing and deployment rules change the nine full-model races
// and sprints only. Practice, qualifying and all fast simulation digests stay fixed.
const GOLDEN = {
  'monaco quali': 2974472401,
  'monaco race': 2280620958,
  'monaco race, rain': 2858007859,
  'monaco sprint qualifying': 2883079383,
  'monaco sprint': 3586376573,
  'monaco practice': 99245617,
  'monaco fast qualifying': 2729481949,
  'monaco fast race': 605750578,
  'monaco fast sprint': 3179944246,
  'cota quali': 2622004192,
  'cota race': 709077110,
  'cota race, rain': 4178878132,
  'cota sprint qualifying': 3670472316,
  'cota sprint': 1094761509,
  'cota practice': 1977204798,
  'cota fast qualifying': 3731539848,
  'cota fast race': 1557238934,
  'cota fast sprint': 914408912,
  'monza quali': 455889471,
  'monza race': 2961591561,
  'monza race, rain': 2102015122,
  'monza sprint qualifying': 1067691723,
  'monza sprint': 3924897594,
  'monza practice': 2148897057,
  'monza fast qualifying': 119027264,
  'monza fast race': 774041425,
  'monza fast sprint': 562927558,
};
if (process.argv.includes('--golden')) { console.log(Object.entries(digests22()).map(([k, v]) => `  '${k}': ${v},`).join('\n')); process.exit(0); }

ok('22 cars: 27 complete sessions match the reference results with and without a founded team registered', () => {
  DATA.unregisterTeam(DEF12.id);
  const a = digests22();
  assert.equal(Object.keys(GOLDEN).length, 27);
  for (const k of Object.keys(GOLDEN)) assert.equal(a[k], GOLDEN[k], `${k} changed`);
  DATA.registerTeam(DEF12);
  assert.deepEqual(digests22(), a, 'a registered twelfth team does not touch a 22 car session');
});

// ------------------------------------------------------------------ the twelfth pit box
ok('pit boxes: real teams keep their box, the founded team has the twelfth, last before the pit exit, with room at all 25 circuits', () => {
  DATA.TEAMS.forEach((t, i) => assert.equal(TRK.boxIndexOf(t.id), i));
  assert.equal(DATA.TEAMS.length, 11); assert.equal(TRK.boxIndexOf('team12'), 11);
  let tight = 1e9, where = '';
  for (const id of Object.keys(TRK.CIRCUIT_MODULES)) {
    const path = TRK.getTrack(id).path, P = path.pit, o = (s) => path.wrap(s - P.entryS);
    const b10 = P.box(10), b11 = P.box(11);
    assert.ok(Math.abs(path.wrap(b11.s - b10.s) - P.boxSpacing) < 1e-6, `${id}: box 12 is one spacing after box 11`);
    assert.ok(P.boxSpacing >= 12, `${id}: ${P.boxSpacing} m between boxes`);
    for (let i = 0; i < 11; i++) assert.ok(Math.abs(path.delta(P.box(i).s, b11.s)) >= P.boxSpacing - 1e-6, `${id}: box 12 is clear of box ${i + 1}`);
    assert.ok(o(b11.s) > o(b10.s), `${id}: it is the last box in the lane`);
    const room = P.zoneLen - P.ramp - o(b11.s);          // full-width lane left after the box, before the exit blend
    assert.ok(room >= 20, `${id}: ${room.toFixed(0)} m of full-width lane after box 12`);
    assert.ok(Number.isFinite(b11.d) && Math.abs(b11.d - b10.d) < 1.5, `${id}: box 12 is in line with the row`);
    if (room < tight) { tight = room; where = id; }
  }
  console.log(`    least room after box 12: ${tight.toFixed(0)} m at ${where}`);
});

// ------------------------------------------------------------------ knockout numbers
ok('qualifying format: 24 cars go 24, 17, 10 (seven out twice); 22 cars still go 22, 16, 10', () => {
  for (const sprint of [false, true]) {
    const f = WK.qualifyingFormat(24, sprint);
    assert.deepEqual(f.map(s => [s.cars, s.through, s.out]), [[24, 17, 7], [17, 10, 7], [10, 0, 0]]);
    assert.deepEqual(WK.qualifyingFormat(22, sprint).map(s => [s.cars, s.through, s.out]), [[22, 16, 6], [16, 10, 6], [10, 0, 0]]);
  }
});

function checkKnockout(res, names, label) {
  assert.equal(res.completed, true, label); assert.equal(res.classification.length, 24, label);
  assert.equal(new Set(ids(res)).size, 24, `${label}: 24 different drivers`);
  assert.deepEqual(res.segments.map(s => s.name), names);
  const [s1, s2, s3] = res.segments, cl = res.classification, sid = (s) => s.times.map(x => x.driverId);
  assert.deepEqual([s1.times.length, s2.times.length, s3.times.length], [24, 17, 10], `${label}: 24, 17 and 10 cars in the segments`);
  assert.deepEqual([s1.eliminated.length, s2.eliminated.length], [7, 7], `${label}: seven out, twice`);
  assert.deepEqual(sid(s1).slice(17), cl.slice(17).map(r => r.driverId), `${label}: P18 to P24 are the cars out in the first segment`);
  assert.deepEqual(sid(s2).slice(10), cl.slice(10, 17).map(r => r.driverId), `${label}: P11 to P17 are the cars out in the second`);
  assert.deepEqual(sid(s3), cl.slice(0, 10).map(r => r.driverId), `${label}: the top ten is the order of the last segment`);
  cl.forEach((r, i) => { assert.equal(r.pos, i + 1); if (i >= 10) assert.equal(r.q3, null); if (i >= 17) assert.equal(r.q2, null); });
  assert.ok(cl.filter(r => r.best != null).length >= 22, `${label}: nearly everyone sets a time`);
}
function checkRace(res, grid, sprint, label) {
  const cl = res.classification;
  assert.equal(res.completed, true, label); assert.equal(cl.length, 24, label);
  assert.equal(new Set(ids(res)).size, 24, `${label}: 24 different drivers`);
  cl.forEach((r, i) => assert.equal(r.pos, i + 1));
  assert.deepEqual(cl.slice().sort((a, b) => a.grid - b.grid).map(r => r.driverId), grid, `${label}: the grid is the qualifying order, P1 to P24`);
  const pts = SIM.POINTS[sprint ? 'sprint' : 'race'], fin = cl.filter(r => r.status === 'FIN');
  assert.ok(fin.length >= 16, `${label}: ${fin.length} finishers`);
  cl.forEach((r, i) => assert.equal(r.points, r.status === 'FIN' && i < pts.length ? pts[i] : 0, `${label}: points for P${i + 1}`));
  assert.equal(sum(cl.map(r => r.points)), sum(pts), `${label}: all the points are given out, to the first ${pts.length} only`);
  const t = fin.filter(r => r.laps === fin[0].laps).map(r => r.time); assert.deepEqual(t, [...t].sort((a, b) => a - b), `${label}: cars on the lead lap are in time order`);
  return fin;
}

const WEEKENDS = [['monaco', false], ['hungaroring', false], ['zandvoort', true], ['cota', true]];

ok('the full model: a standard weekend at Monaco and the Hungaroring, a sprint weekend at Zandvoort and COTA, 24 cars, full distance', () => {
  for (const [cid, sprintWeekend] of WEEKENDS) {
    const t0 = Date.now(), es = entries24(), base = { circuitId: cid, entries: es, seed: 21, playerTeamId: 'ferrari', playerDrivers: PLAYERS, weather: DRY };
    const fp = simulateSession({ ...base, type: 'practice' });
    assert.equal(fp.classification.length, 24, `${cid} practice`); assert.equal(new Set(ids(fp)).size, 24);
    assert.ok(fp.classification.filter(r => r.best != null && r.laps >= 5).length >= 22, `${cid}: the field runs in practice`);
    for (const d of DEF12.drivers) { const r = fp.classification.find(x => x.driverId === d); assert.ok(r.best != null && r.laps >= 5, `${cid}: ${d} of the new team ran in practice (${r.laps} laps)`); assert.ok(fp.prep && fp.prep[d], `${cid}: ${d} has practice knowledge`); }
    let note = '';
    if (sprintWeekend) {
      const sq = simulateSession({ ...base, type: 'sprintQuali' }); checkKnockout(sq, ['SQ1', 'SQ2', 'SQ3'], `${cid} sprint qualifying`);
      const sp = simulateSession({ ...base, type: 'sprint', laps: lapsOf(cid, 33), grid: ids(sq) }); checkRace(sp, ids(sq), true, `${cid} sprint`);
      note = `, sprint won by ${sp.classification[0].driverId}`;
    }
    const q = simulateSession({ ...base, type: 'quali' }); checkKnockout(q, ['Q1', 'Q2', 'Q3'], `${cid} qualifying`);
    const laps = lapsOf(cid), race = simulateSession({ ...base, type: 'race', laps, grid: ids(q) });
    const fin = checkRace(race, ids(q), false, `${cid} race`);
    assert.equal(fin[0].laps, laps, `${cid}: the winner covers ${laps} laps`);
    // the new team races like anybody else: it stops for tyres in its own box and is classified
    for (const d of DEF12.drivers) {
      const r = race.classification.find(x => x.driverId === d); assert.equal(r.teamId, 'team12');
      if (r.status === 'FIN') { assert.ok(r.pits >= 1 && new Set(r.tyres).size >= 2, `${cid}: ${d} made a stop and used two compounds`); assert.ok(race.stops.some(s => s.driverId === d), `${cid}: the stop of ${d} is in the list`); }
    }
    const pole = q.classification[0], slow = q.classification.filter(r => r.best != null).pop();
    assert.ok(slow.best / pole.best < 1.06, `${cid}: the whole grid is within 6 percent of pole (${(slow.best / pole.best).toFixed(4)})`);
    console.log(`    ${cid}: pole ${pole.driverId}, won by ${race.classification[0].driverId}${note}, ${fin.length} finishers, ${race.stops.length} stops, new team P${DEF12.drivers.map(d => race.classification.find(x => x.driverId === d).pos).join(' and P')}, ${Date.now() - t0} ms`);
  }
});

ok('the fast simulation: the same four weekends with 24 cars', () => {
  for (const [cid, sprintWeekend] of WEEKENDS) {
    const es = entries24(), laps = lapsOf(cid);
    if (sprintWeekend) {
      const sq = SIM.simulateQualifying({ circuit: cid, entries: es, sprint: true, seed: 31 }); checkKnockout(sq, ['SQ1', 'SQ2', 'SQ3'], `${cid} fast sprint qualifying`);
      const sp = SIM.simulateRace({ circuit: cid, entries: es, grid: ids(sq), laps: lapsOf(cid, 33), sprint: true, seed: 32 }); checkRace(sp, ids(sq), true, `${cid} fast sprint`);
    }
    const q = SIM.simulateQualifying({ circuit: cid, entries: es, seed: 33 }); checkKnockout(q, ['Q1', 'Q2', 'Q3'], `${cid} fast qualifying`);
    const race = SIM.simulateRace({ circuit: cid, entries: es, grid: ids(q), laps, seed: 34 }); checkRace(race, ids(q), false, `${cid} fast race`);
    for (const d of DEF12.drivers) assert.equal(race.classification.find(x => x.driverId === d).teamId, 'team12');
  }
  // a team the data does not know at all still gets a car: the numbers the career passes in, or the defaults
  DATA.unregisterTeam(DEF12.id);
  const grid = DATA.TEAMS.flatMap(t => t.drivers.map(d => ({ driverId: d, teamId: t.id }))).concat(DEF12.drivers.map(d => ({ driverId: d, teamId: 'team12' })));
  const plain = SIM.buildEntries({ grid }), given = SIM.buildEntries({ grid, overrides: { teams: { team12: { pace: 40, reliability: 60, power: 80, aero: 45, tyreWear: 70 } } } });
  assert.equal(plain.length, 24); assert.ok(plain.every(e => Number.isFinite(e.paceQ) && Number.isFinite(e.paceR) && Number.isFinite(e.reliability)));
  assert.ok(given[22].paceQ > plain[22].paceQ, 'the car numbers of the career decide the pace of the new team');
  DATA.registerTeam(DEF12);
});

/** Any two cars whose bodies intersect (same place along the track and across it). */
function overlaps(R, only) {
  const out = [], cs = R.cars.filter(c => !c.out && !c.ghost && !c.hidden);
  if (R.sc && !R.sc.wait) cs.push(R.sc);
  for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) {
    const a = cs[i], b = cs[j]; if (only && !only(a, b)) continue;
    const ds = Math.abs(R.path.delta(a.s, b.s)), dd = Math.abs(a.d - b.d);
    if (ds < CAR_L - 0.5 && dd < CAR_W - 0.35) out.push(`${a.driverId || 'safety car'} and ${b.driverId || 'safety car'} at t ${R.t.toFixed(1)}: ${ds.toFixed(2)} m along, ${dd.toFixed(2)} m across${a.inPit || b.inPit ? ' (pit lane)' : ''}`);
  }
  return out;
}

ok('starts: 24 cars at all 25 circuits; P23 and P24 get away with no contact and stay off the wall for the first 200 m', () => {
  let slowest = 0, at = '';
  for (const id of Object.keys(TRK.CIRCUIT_MODULES)) {
    const es = entries24(), grid = es.slice().sort((a, b) => a.paceQ - b.paceQ).map(e => e.driverId);
    const race = createRace({ type: 'race', circuitId: id, entries: es, grid, laps: 6, seed: 3, playerTeamId: 'ferrari', playerDrivers: PLAYERS, autoPlayer: true, weather: DRY });
    const R = race.R, path = R.path, L = path.length, trk = race.track;
    assert.equal(R.cars.length, 24);
    // the grid: 24 different slots, 8 m apart, two columns, all on the road
    const slots = grid.map((d) => R.byId[d]);
    slots.forEach((c, i) => {
      assert.equal(c.gridPos, i + 1); assert.ok(Math.abs(c.d) <= trk.halfW(c.s) - 0.95 - 0.9, `${id}: P${i + 1} stands on the road`);
      if (i) assert.ok(Math.abs(path.delta(c.s, slots[i - 1].s) - 8) < 1e-6, `${id}: P${i + 1} is 8 m behind P${i}`);
    });
    assert.deepEqual(overlaps(R), [], `${id}: nobody overlaps on the grid`);
    const last = slots.slice(-2), s0 = new Map(last.map(c => [c, c.s])), t200 = new Map(), bad = [];
    while (!race.done && (R.tGo == null || R.t - R.tGo < 30)) {
      race.step(0.1);
      if (R.tGo == null) continue;
      bad.push(...overlaps(R));
      for (const c of last) {
        if (t200.has(c)) continue;
        if (c.out) { t200.set(c, -1); continue; }
        if (path.wrap(c.s - s0.get(c)) >= 200 && path.wrap(c.s - s0.get(c)) < L / 2) { t200.set(c, R.t - R.tGo); continue; }
        assert.ok(Math.abs(c.d) <= trk.halfW(c.s) - 0.95 + 0.05, `${id}: ${c.driverId} is ${(Math.abs(c.d) + 0.95 - trk.halfW(c.s)).toFixed(2)} m over the edge ${(R.t - R.tGo).toFixed(1)} s after the lights`);
      }
    }
    assert.deepEqual(bad.slice(0, 3), [], `${id}: no contact in the first 30 s`);
    for (const c of last) { const t = t200.get(c); assert.ok(t != null && (t === -1 || t < 9), `${id}: ${c.driverId} from P${c.gridPos} covers 200 m in ${t} s`); if (t > slowest) { slowest = t; at = id; } }
    assert.ok(!(R.pitKnots > 0));
  }
  console.log(`    slowest 200 m from the last row: ${slowest.toFixed(1)} s at ${at}`);
});

ok('safety car with 24 cars at Albert Park (least room after the twelfth box): a full pit lane, no knot, no contact, each team in its own box', () => {
  // Every race with a green first seven laps and both new cars running gets a safety car on lap 8 and must come through it clean.
  // The first of them in which the new team takes the cheap stop (each pit wall weighs it for itself) ends the search.
  let tried = 0, done = false;
  for (let sd = 5; sd < 25 && !done; sd++) {
    const race = createRace({ type: 'race', circuitId: 'albert-park', entries: entries24(), laps: lapsOf('albert-park', 50), seed: sd, playerTeamId: 'ferrari', playerDrivers: PLAYERS, autoPlayer: true, weather: DRY }), R = race.R;
    while (!race.done && !(R.lap >= 8 && R.flag === 'green' && !R.sc && !R.vsc)) race.step(0.25);
    if (!(!R.neutralId && R.lap === 8 && R.cars.filter(c => !c.out).length >= 23 && R.cars.filter(c => c.teamId === 'team12' && !c.out).length === 2)) continue;
    tried++;
    for (let i = 0; i < 300; i++) race.step(0.1);
    const P = R.path.pit, t0 = R.t, stops0 = R.stops.length, bad = [], boxed = new Map();
    const victim = R.cars.filter(c => !c.out && c.teamId !== 'team12').sort((a, b) => b.pos - a.pos)[0];
    R.retire(victim, 'Accident', 'Lost the rear and hit the wall.'); R.deploySC('Safety car deployed');
    let green = null, maxLane = 0, spread = null;
    while (!race.done && R.t < t0 + 1200) {
      race.step(0.1); bad.push(...overlaps(R));
      const inLane = R.cars.filter(c => c.inPit && !c.out); if (inLane.length > maxLane) maxLane = inLane.length;
      for (const c of inLane) if (c.pit && c.pit.phase === 'stop' && !c.pit.queue && c.v < 0.01 && !boxed.has(c)) boxed.set(c, R.path.delta(P.box(TRK.boxIndexOf(c.teamId)).s, c.s));
      if (R.sc && R.sc.bunched && !R.sc.ending && R.roadLead) spread = Math.max(...R.cars.filter(c => !c.out && !c.inPit && !c.finished).map(c => R.fwd(c.s, R.roadLead.s)));
      if (R.flag === 'green') { green = R.t; break; }
    }
    assert.ok(green != null, `seed ${sd}: the race goes green again`);
    assert.deepEqual(bad.slice(0, 3), [], `seed ${sd}: no contact under the safety car, on the road or in the pit lane`);
    assert.ok(!(R.pitKnots > 0), `seed ${sd}: no knot in the pit lane`);
    const stops = R.stops.slice(stops0);
    for (const [c, off] of boxed) assert.ok(Math.abs(off) < 0.6, `seed ${sd}: ${c.driverId} (${c.teamId}) stops ${off.toFixed(2)} m from its own box`);
    const left = R.cars.filter(c => !c.out).length;
    assert.ok(spread != null && spread < 60 * left, `seed ${sd}: the queue of ${left} behind the safety car is ${Math.round(spread)} m long`);
    const res = (() => { let g = 0; while (!race.done && g++ < 400000) race.step(60); return race.result(); })();
    assert.equal(res.classification.length, 24); assert.ok(res.classification.filter(r => r.status === 'FIN').length >= 18);
    const mine = [...boxed.keys()].filter(c => c.teamId === 'team12');
    console.log(`    seed ${sd}: ${stops.length} stops, ${maxLane} cars in the lane at once, queue ${Math.round(spread)} m, new team in box 12: ${mine.map(c => c.driverId).join(', ') || 'stayed out'}`);
    if (mine.length >= 1) { assert.ok(stops.length >= 10 && maxLane >= 6, `seed ${sd}: ${stops.length} stops under the safety car, up to ${maxLane} cars in the lane at once`); done = true; }
  }
  assert.ok(tried >= 1, 'found a race with a green first seven laps and both new cars running');
  assert.ok(done, `a car of the new team stopped under the safety car in one of ${tried} races`);
});

const PM = await import(ROOT + '/js/pitmotion.js');
ok('garages in qualifying: the two cars of the new team wait in their own box and leave it', () => {
  for (const cid of ['albert-park', 'monaco']) {
    const race = createRace({ type: 'quali', circuitId: cid, entries: entries24(), seed: 2, playerTeamId: 'ferrari', playerDrivers: PLAYERS, autoPlayer: true, weather: DRY }), R = race.R, P = R.path.pit;
    const spots = R.cars.map(c => c.q.box);
    for (let i = 0; i < spots.length; i++) for (let j = i + 1; j < spots.length; j++) assert.ok(Math.abs(R.path.delta(spots[i].s, spots[j].s)) > 6.5, `${cid}: garage spots of ${R.cars[i].driverId} and ${R.cars[j].driverId} are apart`);
    // The car waits on the apron ahead of its door. Measure the door from the bay centre, allowing for pit-lane curvature.
    const team = R.cars.filter(c => c.teamId === 'team12'), bay = P.box(11);
    assert.equal(team.length, 2);
    for (const [i, c] of team.entries()) {
      const expected = i === 0 ? 4.3 : -4.3, k = R.path.at(R.path.wrap(bay.s + expected), {}).k || 0;
      const ahead = PM.GARAGE_AHEAD / Math.max(0.5, 1 - bay.d * k);
      const door = R.path.delta(bay.s, c.q.box.s) - ahead;
      assert.ok(Math.abs(door) < 5, `${cid}: ${c.driverId} waits at box 12`);
      assert.ok(Math.abs(door - expected) < 0.01, `${cid}: ${c.driverId} uses its own garage door`);
      assert.ok(Math.abs(c.q.box.d - bay.d) < 0.01, `${cid}: ${c.driverId} lines up with box 12`);
    }
    const bad = []; let ran = 0;
    while (!race.done && R.t < 600) { race.step(0.2); bad.push(...overlaps(R, (a, b) => a.teamId === 'team12' || b.teamId === 'team12')); }
    for (const c of team) if (c.q.ran || c.q.pub.runs > 0 || c.q.best != null) ran++;
    assert.equal(ran, 2, `${cid}: both new cars went out in the first ten minutes`);
    assert.deepEqual(bad.slice(0, 3), [], `${cid}: no contact around box 12`);
  }
});

ok('cost: a 24 car race step against a 22 car one', () => {
  const run = (es) => {
    const race = createRace({ type: 'race', circuitId: 'silverstone', entries: es, laps: 20, seed: 4, playerTeamId: 'ferrari', playerDrivers: PLAYERS, autoPlayer: true, weather: DRY });
    for (let i = 0; i < 600; i++) race.step(0.1);          // off the grid and into the first lap
    const t0 = process.hrtime.bigint(); let steps = 0;
    while (!race.done && steps < 12000) { race.step(0.1); steps++; }
    return Number(process.hrtime.bigint() - t0) / 1e3 / steps;          // microseconds per 0.1 s step
  };
  run(entries22());          // warm up
  const a = [], b = []; for (let i = 0; i < 3; i++) { a.push(run(entries22())); b.push(run(entries24())); }
  const m22 = Math.min(...a), m24 = Math.min(...b);
  console.log(`    22 cars: ${m22.toFixed(1)} us per step, 24 cars: ${m24.toFixed(1)} us per step, ${((m24 / m22 - 1) * 100).toFixed(0)} percent more`);
  assert.ok(m24 < m22 * 1.6 && m24 < 2000, 'two more cars cost a fraction, not a multiple');
});

console.log(`${n} twelfth team checks passed`);
