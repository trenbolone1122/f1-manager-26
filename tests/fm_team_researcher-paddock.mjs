// Consistency checks for js/data/paddock.js. Run: node tests/fm_team_researcher-paddock.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as P from '../js/data/paddock.js';
import { TEAMS, RULES } from '../js/data/season.js';

const { RULES_FIN: R, TEAM_PROFILE: TP, ENGINES, FACILITIES } = P;
let n = 0; const ok = (c, msg) => { n++; assert.ok(c, msg); };
const isInt = (v) => Number.isInteger(v);
const money = (v, lo, hi, what) => ok(isInt(v) && v >= lo && v <= hi, `${what}: ${v} not an integer in [${lo}, ${hi}]`);
const isUrl = (u) => typeof u === 'string' && /^https:\/\/[a-z0-9.-]+\.[a-z]{2,}\/\S+$/i.test(u);
const cleanCopy = (str, what) => ok(typeof str === 'string' && str.length > 0 && !/[\u2014\u2013!]|[\u{1F000}-\u{1FAFF}\u2600-\u27BF]/u.test(str), `${what}: empty or banned punctuation: ${str}`);

const FAC_IDS = ['factory', 'design', 'windTunnel', 'simulator', 'dyno', 'pitCrew', 'academy', 'hospitality'];
const KEYS = ['designSpeed', 'buildSpeed', 'aeroGain', 'correlation', 'pitStop', 'setup', 'driverDev', 'scouting', 'sponsorAppeal', 'reliability'];
const TEAM_IDS = TEAMS.map(t => t.id);

// exports
for (const k of ['RULES_FIN', 'TEAM_PROFILE', 'ENGINES', 'FACILITIES', 'FACILITY_IDS', 'FACILITY_EFFECT_KEYS', 'engineById', 'facilityById', 'engineIdForPu', 'facilityLevels', 'atrAllowance', 'prizeForPosition', 'prizeForTeam', 'entryFeeFor']) ok(k in P, `missing export ${k}`);

// ---- RULES_FIN
ok(R.costCap[2026] === 215e6 && isInt(R.costCap[2027]), 'cost cap');
ok(Array.isArray(R.capExclusions) && R.capExclusions.length >= 8, 'cap exclusions');
R.capExclusions.forEach((s, i) => cleanCopy(s, `capExclusions[${i}]`));
ok(R.atr.periodsPerYear === 6 && R.atr.baseline.runs === 320 && R.atr.baseline.cfdItems === 2000, 'ATR baseline');
for (let p = 1; p <= 11; p++) ok(R.atr.pct[p] >= 70 && R.atr.pct[p] <= 115 && (p === 1 || R.atr.pct[p] >= R.atr.pct[p - 1]), `ATR pct ${p}`);
ok(R.atr.pct[1] === 70 && R.atr.pct[7] === 100 && R.atr.pct[10] === 115 && R.atr.newTeamPct === 115, 'ATR scale');
ok(TEAM_IDS.every(id => R.atr.h1_2026[id] >= 70 && R.atr.h1_2026[id] <= 115), 'ATR H1 2026 covers every team');
ok(P.atrAllowance(1).runs === 224 && P.atrAllowance(7).runs === 320 && P.atrAllowance(3, true).pct === 115, 'atrAllowance');
const sum = (a) => a.reduce((x, y) => x + y, 0);
ok(Math.abs(sum(R.prize.share10) - 100) < 0.05 && R.prize.share10.length === 10, 'share10 sums to 100');
ok(Math.abs(sum(R.prize.share11) - 100) < 0.05 && R.prize.share11.length === 11, 'share11 sums to 100');
for (let p = 1; p <= 11; p++) { money(R.prize.byPosition[p], 40e6, 200e6, `byPosition[${p}]`); if (p > 1) ok(R.prize.byPosition[p] < R.prize.byPosition[p - 1], 'byPosition falls'); }
for (let p = 1; p <= 10; p++) money(R.prize.byPosition2025[p], 40e6, 200e6, `byPosition2025[${p}]`);
for (let p = 1; p <= 11; p++) { const v = P.prizeForPosition(p, 2027, 11); money(v, 40e6, 220e6, `prizeForPosition(${p})`); ok(Math.abs(v - R.prize.byPosition[p]) <= 2e6, `prizeForPosition(${p}) matches table`); }
ok(P.prizeForPosition(1, 2030) > P.prizeForPosition(1, 2027), 'pool grows');
ok(P.prizeForTeam('ferrari', 4) === P.prizeForPosition(4) + R.prize.historic.ferrari + R.prize.heritage.ferrari, 'prizeForTeam');
ok(TEAM_IDS.every(id => isInt(R.entryFee.paid2026[id]) && R.entryFee.paid2026[id] >= R.entryFee.base), 'entry fees 2026');
ok(Math.abs(P.entryFeeFor(833, true) - R.entryFee.paid2026.mclaren) < 5000 && Math.abs(P.entryFeeFor(469) - R.entryFee.paid2026.mercedes) < 5000, 'entryFeeFor reproduces 2026 fees');
money(R.puSupplyPrice, 15e6, 30e6, 'puSupplyPrice');
ok(Math.abs(R.puSupplyPriceEUR[2026] * R.usdPerEur - R.puSupplyPrice) < 50000, 'PU price conversion');
ok(R.rookieFP1 === 4 && R.rookieFP1PerCar === 2, 'rookie FP1');
ok(R.future2030.teamsPerMaker === 2 && isInt(R.future2030.puSupplyPrice), 'future2030');
ok(R.capBreach.precedents.every(x => TEAM_IDS.includes(x.team)), 'breach precedents');

// ---- TEAM_PROFILE
assert.deepEqual(Object.keys(TP).sort(), [...TEAM_IDS].sort(), 'TEAM_PROFILE ids must equal season.js TEAMS ids');
const seen2025 = new Set();
for (const id of TEAM_IDS) {
  const t = TP[id];
  money(t.budget, 150e6, 700e6, `${id}.budget`); money(t.cash0, 10e6, 120e6, `${id}.cash0`); money(t.ownerFunding, 0, 400e6, `${id}.ownerFunding`);
  money(t.prize2025, 0, 300e6, `${id}.prize2025`);
  ok(t.est === true, `${id}.est`);
  ok(isInt(t.staffCount) && t.staffCount >= 300 && t.staffCount <= 1600, `${id}.staffCount`);
  ok(isInt(t.expectation) && t.expectation >= 1 && t.expectation <= 11, `${id}.expectation`);
  cleanCopy(t.objective, `${id}.objective`); cleanCopy(t.notes, `${id}.notes`); cleanCopy(t.owner, `${id}.owner`);
  if (id === 'cadillac') ok(t.constructors2025 === null && t.prize2025 === 0, 'cadillac is new');
  else {
    ok(isInt(t.constructors2025) && t.constructors2025 >= 1 && t.constructors2025 <= 10 && !seen2025.has(t.constructors2025), `${id}.constructors2025`);
    seen2025.add(t.constructors2025);
    const exp = R.prize.byPosition2025[t.constructors2025] + (R.prize.historic[id] || 0) + (R.prize.heritage[id] || 0);
    ok(t.prize2025 === exp, `${id}.prize2025 ${t.prize2025} != ${exp}`);
    ok(Math.abs(P.entryFeeFor(t.points2025, t.constructors2025 === 1) - R.entryFee.paid2026[id]) < 5000, `${id} entry fee matches points2025`);
    ok(R.atr.h1_2026[id] === R.atr.pct[t.constructors2025], `${id} ATR H1 2026 matches 2025 position`);
  }
  assert.deepEqual(Object.keys(t.facilities).sort(), [...FAC_IDS].sort(), `${id}.facilities ids`);
  for (const f of FAC_IDS) { ok(isInt(t.facilities[f].level) && t.facilities[f].level >= 1 && t.facilities[f].level <= 5, `${id}.${f}.level`); cleanCopy(t.facilities[f].basis, `${id}.${f}.basis`); }
  assert.deepEqual(P.facilityLevels(id), Object.fromEntries(FAC_IDS.map(f => [f, t.facilities[f].level])));
  ok(Array.isArray(t.sources) && t.sources.length >= 2 && t.sources.every(isUrl), `${id}.sources`);
  ok(t.cash0 < t.budget * 0.25, `${id} cash0 is a fraction of budget`);
}
ok(seen2025.size === 10, 'ten 2025 positions');
// order of budgets makes sense
ok(TP.haas.budget === Math.min(...TEAM_IDS.map(i => TP[i].budget)), 'haas is the smallest budget');
// nobody outspends Ferrari and Mercedes; Aston Martin is funded level with them (a game rule, see TEAM_PROFILE.astonmartin.invest)
{ const top = Math.max(...TEAM_IDS.map(i => TP[i].budget));
  ok(TP.ferrari.budget === top && TP.mercedes.budget === top, 'Ferrari and Mercedes have the biggest budget');
  ok(TP.astonmartin.budget === top && TP.astonmartin.invest > 0 && TP.astonmartin.invest < TP.astonmartin.ownerFunding, 'Aston Martin is on par with the biggest budget'); }
// each level 1..5 is in use somewhere, and no facility is flat across the grid
for (const f of FAC_IDS) ok(new Set(TEAM_IDS.map(i => TP[i].facilities[f].level)).size >= 3, `${f} levels vary across teams`);

// ---- ENGINES
const ids = new Set();
for (const e of ENGINES) {
  ok(!ids.has(e.id), `duplicate engine ${e.id}`); ids.add(e.id);
  ok(['supplier', 'prospect'].includes(e.status), `${e.id}.status`);
  for (const k of ['power', 'energy', 'reliability', 'drivability']) ok(isInt(e.perf[k]) && e.perf[k] >= 40 && e.perf[k] <= 100, `${e.id}.perf.${k}`);
  money(e.customerFee, 10e6, 30e6, `${e.id}.customerFee`);
  ok(isInt(e.capacity) && e.capacity >= 1 && e.capacity <= 4 && e.capacity >= e.teams.length, `${e.id}.capacity`);
  ok(typeof e.name === 'string' && typeof e.maker === 'string' && typeof e.brand === 'string' && e.est === true, `${e.id} strings`);
  ok(Array.isArray(e.sources) && e.sources.length >= 1 && e.sources.every(isUrl), `${e.id}.sources`);
  if (e.notes) cleanCopy(e.notes, `${e.id}.notes`);
  if (e.status === 'supplier') {
    ok(TEAM_IDS.includes(e.works) && e.teams.includes(e.works), `${e.id}.works`);
    ok(e.perf.power === TEAMS.find(t => t.id === e.works).perf.power, `${e.id}.perf.power equals works team baseline`);
    assert.deepEqual([...e.teams].sort(), [...RULES.powerUnit.suppliers[e.pu]].sort(), `${e.id}.teams match season.js`);
    ok(e.customerFee <= R.puSupplyPrice, `${e.id} fee within the price cap`);
    ok(!e.prospect, `${e.id} supplier has no prospect block`);
    for (const [c, y] of Object.entries(e.contracts)) ok(e.teams.includes(c) && c !== e.works && y >= 2026 && y <= 2032, `${e.id}.contracts.${c}`);
  } else {
    ok(e.teams.length === 0 && e.works === null, `${e.id} prospect has no teams`);
    const p = e.prospect;
    ok(p && isInt(p.interest) && p.interest >= 0 && p.interest <= 100 && isInt(p.readiness) && p.readiness >= 0 && p.readiness <= 100, `${e.id}.prospect scores`);
    cleanCopy(p.basis, `${e.id}.prospect.basis`); money(p.worksFunding, 20e6, 250e6, `${e.id}.prospect.worksFunding`);
  }
}
for (const need of ['bmw', 'porsche', 'toyota', 'hyundai', 'renault', 'gm']) ok(P.engineById[need] && P.engineById[need].status === 'prospect', `prospect ${need}`);
ok(P.engineById.gm.programme.team === 'cadillac' && P.engineById.gm.programme.targetYear === 2030, 'GM programme');
for (const t of TEAMS) { const eid = P.engineIdForPu(t.pu); ok(eid && P.engineById[eid].teams.includes(t.id), `${t.id} pu ${t.pu} maps to an engine that lists it`); }
assert.deepEqual(Object.keys(RULES.powerUnit.suppliers).sort(), ENGINES.filter(e => e.status === 'supplier').map(e => e.pu).sort(), 'suppliers equal season.js');

// ---- FACILITIES
assert.deepEqual(FACILITIES.map(f => f.id), FAC_IDS, 'facility ids and order');
assert.deepEqual(P.FACILITY_IDS, FAC_IDS); assert.deepEqual([...P.FACILITY_EFFECT_KEYS].sort(), [...KEYS].sort());
const used = new Set();
for (const f of FACILITIES) {
  cleanCopy(f.name, `${f.id}.name`); cleanCopy(f.blurb, `${f.id}.blurb`);
  ok(f.effects.length >= 1 && f.effects.every(k => KEYS.includes(k)), `${f.id}.effects`); f.effects.forEach(k => used.add(k));
  ok(f.levels.length === 5, `${f.id} has five levels`);
  f.levels.forEach((l, i) => {
    ok(l.level === i + 1, `${f.id} level order`); money(l.cost, 1e6, 80e6, `${f.id}.L${l.level}.cost`); money(l.upkeep, 2e5, 20e6, `${f.id}.L${l.level}.upkeep`);
    ok(isInt(l.days) && l.days >= 20 && l.days <= 730, `${f.id}.L${l.level}.days`);
    if (i) ok(l.cost > f.levels[i - 1].cost && l.days >= f.levels[i - 1].days && l.upkeep > f.levels[i - 1].upkeep, `${f.id} levels rise`);
    assert.deepEqual(Object.keys(l.mult).sort(), [...f.effects].sort(), `${f.id}.L${l.level}.mult keys`);
    for (const k of f.effects) ok(l.mult[k] >= 0.9 && l.mult[k] <= 1.1 && (l.level !== 3 || l.mult[k] === 1), `${f.id}.L${l.level}.mult.${k}`);
  });
  ok(f.capShare >= 0 && f.capShare <= 1, `${f.id}.capShare`);
}
assert.deepEqual([...used].sort(), [...KEYS].sort(), 'every effect key is provided by some facility');

// ---- display copy is timeless: nothing dated after the game start (16 Feb 2026)
const future = /\b(202[7-9]|20[3-9]\d)\b|\b(January|March|April|May|June|July|August|September|October|November|December|mid-|during|late|start of|end of|said in) 2026\b/;
const copy = [];
for (const id of TEAM_IDS) { copy.push([`${id}.notes`, TP[id].notes], [`${id}.objective`, TP[id].objective]); for (const f of FAC_IDS) copy.push([`${id}.${f}.basis`, TP[id].facilities[f].basis]); }
for (const e of ENGINES) { if (e.notes) copy.push([`${e.id}.notes`, e.notes]); if (e.prospect) copy.push([`${e.id}.basis`, e.prospect.basis]); }
for (const f of FACILITIES) copy.push([`${f.id}.blurb`, f.blurb]);
for (const [what, str] of copy) ok(!future.test(str), `${what} carries a date after the game start: ${str}`);
ok(!/2026/.test(P.engineById.gm.programme.note), 'gm programme note is not dated after the game start');

// ---- file hygiene
const src = readFileSync(fileURLToPath(new URL('../js/data/paddock.js', import.meta.url)), 'utf8');
ok(!/[\u2014\u2013]/.test(src), 'no dashes other than hyphen in the file');
ok(!new RegExp(['local' + 'Storage', 'session' + 'Storage', 'indexed' + 'DB', 'document\\.cookie'].join('|')).test(src), 'no browser storage words');
ok(!/\b(document|window|THREE)\b/.test(src.replace(/\/\/.*$/gm, '')), 'no DOM or Three references');
ok(!/^import\s/m.test(src), 'no imports');

console.log(`paddock.js OK: ${n} checks, ${TEAM_IDS.length} teams, ${ENGINES.length} engines, ${FACILITIES.length} facilities`);
