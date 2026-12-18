// Consistency check for js/data/world.js. Run: node tests/fm_people_researcher-world.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as W from '../js/data/world.js';
import { TEAMS, DRIVERS, CALENDAR } from '../js/data/season.js';

const errs = [];
const ok = (c, msg) => { if (!c) errs.push(msg); };
const teamIds = TEAMS.map((t) => t.id);
const driverIds = DRIVERS.map((d) => d.id);
const SK = { ceo: ['leadership', 'commercial', 'politics'], tp: ['leadership', 'commercial', 'politics'], td: ['design', 'reliability', 'leadership'], aero: ['downforce', 'efficiency', 'correlation'], re: ['setup', 'feedback', 'communication'], sd: ['pitStops', 'operations', 'regulations'] };
const in100 = (n) => Number.isInteger(n) && n >= 0 && n <= 100;
const bornOk = (b) => /^\d{4}(-\d{2}-\d{2})?$/.test(b) && !Number.isNaN(new Date(b).getTime());
const badCopy = (s) => /[\u2014\u2013!]|\p{Extended_Pictographic}/u.test(s);

for (const k of ['STAFF', 'DRIVER_CONTRACTS', 'JUNIORS', 'BACKGROUNDS']) ok(W[k], `missing export ${k}`);

// STAFF
const sIds = new Set();
for (const s of W.STAFF) {
  ok(!sIds.has(s.id), `duplicate staff id ${s.id}`); sIds.add(s.id);
  ok(SK[s.role], `${s.id}: bad role`);
  ok(s.team === null || teamIds.includes(s.team), `${s.id}: bad team`);
  ok(/^[a-z]{2}$/.test(s.cc), `${s.id}: bad cc`);
  ok(bornOk(s.born), `${s.id}: bad born ${s.born}`);
  ok(in100(s.rating.overall), `${s.id}: bad overall`);
  for (const k of SK[s.role] || []) ok(in100(s.rating[k]), `${s.id}: missing skill ${k}`);
  ok(Number.isInteger(s.salary) && s.salary > 0, `${s.id}: bad salary`);
  ok(s.est === true, `${s.id}: est`);
  ok(s.team === null ? s.end === 0 : s.end >= 2026 && s.end <= 2032, `${s.id}: bad end ${s.end}`);
  ok(s.note && !badCopy(s.note) && !badCopy(s.title || ''), `${s.id}: note copy`);
  if (s.role === 're' && s.team) ok(driverIds.includes(s.driver), `${s.id}: bad driver ${s.driver}`);
}
for (const t of TEAMS) {
  const st = W.STAFF.filter((s) => s.team === t.id);
  for (const [role, n] of [['tp', 1], ['td', 1], ['aero', 1], ['sd', 1], ['re', 2]]) ok(st.filter((s) => s.role === role).length === n, `${t.id}: needs ${n} ${role}`);
  const res = st.filter((s) => s.role === 're').map((s) => s.driver).sort();
  ok(JSON.stringify(res) === JSON.stringify([...t.drivers].sort()), `${t.id}: race engineers ${res} do not match drivers ${t.drivers}`);
  // Update 15: two posts per team. Exactly one team principal and at most one chief executive; with no 'ceo' row the principal holds both.
  const tp = st.find((s) => s.role === 'tp'), ceos = st.filter((s) => s.role === 'ceo');
  ok(ceos.length <= 1, `${t.id}: ${ceos.length} chief executives`);
  // season.js names the head of the team, who is the chief executive at Alpine (Briatore) and the principal everywhere else
  ok([tp, ...ceos].some((s) => s && t.principal.includes(s.name.split(' ').pop())), `${t.id}: neither ${tp && tp.name} nor ${ceos.map((s) => s.name).join()} matches season.js ${t.principal}`);
}
const fa = W.STAFF.filter((s) => s.team === null);
ok(fa.length >= 20, `free-agent staff ${fa.length} < 20`);
for (const r of ['td', 'aero', 're', 'sd']) ok(fa.filter((s) => s.role === r).length >= 3, `free agents: fewer than 3 ${r}`);

// DRIVER_CONTRACTS
for (const id of Object.keys(W.DRIVER_CONTRACTS)) ok(driverIds.includes(id), `contract for unknown driver ${id}`);
for (const d of DRIVERS) {
  const c = W.DRIVER_CONTRACTS[d.id];
  ok(c, `no contract for ${d.id}`); if (!c) continue;
  ok(Number.isInteger(c.salary) && c.salary >= 250000 && c.salary <= 70000000, `${d.id}: salary`);
  ok(c.end >= 2026 && c.end <= 2032, `${d.id}: end`);
  ok([0, 1, 2].includes(c.role), `${d.id}: role`);
  ok(c.est === true && ['signed', 'expiring'].includes(c.status), `${d.id}: est/status`);
  ok(!badCopy(c.note || ''), `${d.id}: note copy`);
  if (W.DRIVER_WET) ok(in100(W.DRIVER_WET[d.id]), `${d.id}: wet`);
}
for (const t of TEAMS) {
  const roles = t.drivers.map((id) => W.DRIVER_CONTRACTS[id]?.role).sort().join('');
  ok(roles === '00' || roles === '12', `${t.id}: driver roles ${roles}`);
}

// JUNIORS
const SERIES = ['F2', 'F3', 'FRECA', 'GB3', 'Eurocup-3', 'F4', 'Karting', 'Super Formula', 'IndyCar', 'WEC', 'Formula E', 'IMSA', 'other', 'none'];
const names = new Set();
const jIds = new Set(); const codes = new Set(DRIVERS.map((d) => d.code));
for (const j of W.JUNIORS) {
  ok(!jIds.has(j.id), `duplicate junior id ${j.id}`); jIds.add(j.id);
  ok(!driverIds.includes(j.id), `${j.id}: collides with season.js driver`);
  ok(/^[A-Z]{3}$/.test(j.code) && !codes.has(j.code), `${j.id}: code ${j.code} not unique`); codes.add(j.code);
  ok(/^[a-z]{2}$/.test(j.cc), `${j.id}: cc`);
  ok(bornOk(j.born), `${j.id}: born ${j.born}`);
  ok(SERIES.includes(j.series), `${j.id}: series ${j.series}`);
  ok(j.seriesTeam, `${j.id}: seriesTeam`);
  ok(j.academy === null || teamIds.includes(j.academy), `${j.id}: academy`);
  for (const k of ['overall', 'pace', 'racecraft', 'consistency', 'tyre']) ok(in100(j.rating[k]), `${j.id}: rating.${k}`);
  ok(in100(j.potential) && j.potential >= j.rating.overall, `${j.id}: potential`);
  ok(typeof j.superLicence === 'boolean', `${j.id}: superLicence`);
  if (j.result2026) ok(/^P\d+ in [A-Z][A-Za-z0-9 -]+$/.test(j.result2026), `${j.id}: result2026 ${j.result2026}`);
  if (j.result2026 && ['F2', 'F3', 'FRECA', 'GB3', 'Eurocup-3', 'Super Formula', 'IndyCar', 'WEC', 'Formula E', 'IMSA'].includes(j.series)) ok(j.result2026.endsWith(` in ${j.series}`), `${j.id}: result2026 ${j.result2026} does not match series ${j.series}`);
  ok(!names.has(`${j.first} ${j.last}`), `${j.id}: duplicate name`); names.add(`${j.first} ${j.last}`);
  ok(!DRIVERS.some((d) => d.first === j.first && d.last === j.last), `${j.id}: already a season.js driver`);
  ok(/^[\x20-\x7e]+$/.test(`${j.first} ${j.last} ${j.seriesTeam} ${j.note || ''}`), `${j.id}: non-ASCII text`);
  ok(j.rating.overall <= 90 && Math.abs(j.rating.pace - j.rating.overall) <= 5, `${j.id}: rating out of scale`);
  const age = 2026 - Number(j.born.slice(0, 4));
  ok(age >= 12 && age <= 45, `${j.id}: age ${age}`);
  if (age >= 30) ok(j.potential - j.rating.overall <= 1, `${j.id}: veteran with headroom`);
  if (j.source) ok(/^https:\/\//.test(j.source), `${j.id}: source`);
  if (j.reserve) ok(teamIds.includes(j.reserve) && Number.isInteger(j.salary) && j.end >= 2026, `${j.id}: reserve fields`);
  ok(!badCopy(`${j.note || ''} ${j.seriesTeam}`), `${j.id}: copy`);
}
ok(W.JUNIORS.filter((j) => j.series === 'F2').length >= 21, 'F2 grid short');
ok(W.JUNIORS.filter((j) => j.series === 'F3').length >= 30, 'F3 grid short');
ok(W.JUNIORS.length >= 150, `juniors ${W.JUNIORS.length} < 150`);
for (const [s, n] of [['FRECA', 10], ['GB3', 6], ['Eurocup-3', 8], ['F4', 20], ['Karting', 6], ['Super Formula', 8], ['IndyCar', 12], ['WEC', 12], ['Formula E', 12], ['IMSA', 8]]) ok(W.JUNIORS.filter((j) => j.series === s).length >= n, `${s}: fewer than ${n}`);
ok(W.JUNIORS.filter((j) => j.freeAgent).length >= 12, 'fewer than 12 experienced free agents');
for (const t of teamIds) ok(W.JUNIORS.some((j) => j.academy === t) || DRIVERS.some((d) => d.team === t && d.role === 'reserve'), `${t}: no academy member or reserve`);

// BACKGROUNDS
const bg = W.BACKGROUNDS.map((b) => b.id).sort().join();
ok(bg === 'commercial,engineer,financier,racer,strategist', `backgrounds ${bg}`);
for (const b of W.BACKGROUNDS) ok(b.name && b.blurb && !badCopy(b.blurb) && Object.keys(b.effects).length > 0, `${b.id}: background shape`);

// CAREER_2025: end of 2025 Formula 1 career totals
const CK = ['starts', 'wins', 'podiums', 'poles', 'fastestLaps', 'titles', 'points', 'entries'];
const C25 = W.CAREER_2025;
for (const d of DRIVERS) ok(C25[d.id], `${d.id}: no CAREER_2025 row`);
for (const [id, c] of Object.entries(C25)) {
  ok(driverIds.includes(id) || W.JUNIORS.some((j) => j.id === id), `CAREER_2025 ${id}: unknown id`);
  ok(CK.every((k) => typeof c[k] === 'number' && c[k] >= 0) && Object.keys(c).length === CK.length, `CAREER_2025 ${id}: shape`);
  ok(c.wins <= c.podiums && c.podiums <= c.starts && c.poles <= c.entries && c.starts <= c.entries && c.fastestLaps <= c.starts, `CAREER_2025 ${id}: inconsistent totals`);
  ok(c.titles === 0 || c.wins > 0, `CAREER_2025 ${id}: title without a win`);
}
// Drivers who had not started a Grand Prix before 2026 must be all zero.
for (const id of ['lindblad', 'camara', 'hirakawa']) ok(CK.every((k) => C25[id][k] === 0), `CAREER_2025 ${id}: rookie not zero`);
// World champions on the 2026 grid up to 2025: Hamilton 7, Verstappen 4, Alonso 2, Norris 1 (2025). Nobody else.
const champs = { hamilton: 7, verstappen: 4, alonso: 2, norris: 1 };
for (const [id, c] of Object.entries(C25)) ok(c.titles === (champs[id] || 0), `CAREER_2025 ${id}: titles ${c.titles}`);
ok(Object.values(C25).reduce((a, c) => a + c.titles, 0) === 14, 'CAREER_2025: titles do not sum to 14');
ok(C25.antonelli.titles === 0 && C25.antonelli.wins === 0 && C25.antonelli.starts === 24, 'CAREER_2025 antonelli: not the 2025 baseline');
// Cross-check by subtraction: season.js totals after Round 20 minus the 2026 results in CALENDAR equal the 2025 baseline.
{
  const w26 = {}, p26 = {};
  for (const r of CALENDAR) { const x = r.real; if (!x || !x.winner) continue; w26[x.winner] = (w26[x.winner] || 0) + 1; for (const p of x.podium || []) p26[p] = (p26[p] || 0) + 1; }
  for (const d of DRIVERS) {
    ok(d.stats.wins - (w26[d.id] || 0) === C25[d.id].wins, `CAREER_2025 ${d.id}: wins do not match season.js minus 2026`);
    ok(d.stats.podiums - (p26[d.id] || 0) === C25[d.id].podiums, `CAREER_2025 ${d.id}: podiums do not match season.js minus 2026`);
    ok(d.stats.poles >= C25[d.id].poles && d.stats.starts >= C25[d.id].starts, `CAREER_2025 ${d.id}: more than the season.js total`);
  }
}
// JUNIORS: the `starts` field and CAREER_2025 agree, and every junior with starts has a row.
for (const j of W.JUNIORS) {
  if (j.starts > 0) ok(C25[j.id] && C25[j.id].starts === j.starts, `${j.id}: starts ${j.starts} has no matching CAREER_2025 row`);
  if (C25[j.id]) ok(j.starts === C25[j.id].starts && j.superLicence === true, `${j.id}: CAREER_2025 row does not match junior`);
}
ok(W.career2025('nobody').starts === 0 && W.career2025('hamilton').wins === 105, 'career2025 helper');

// Banned words and copy in the source file
const src = readFileSync(fileURLToPath(new URL('../js/data/world.js', import.meta.url)), 'utf8');
const banned = ['local' + 'Storage', 'session' + 'Storage', 'indexed' + 'DB', 'document.' + 'cookie'];
for (const w of banned) ok(!src.includes(w), `banned word ${w}`);
ok(!/[\u2014\u2013]/.test(src), 'dash characters in source');

if (errs.length) { console.error(errs.join('\n')); console.error(`FAIL (${errs.length})`); process.exit(1); }
const bySeries = SERIES.map((x) => `${x} ${W.JUNIORS.filter((j) => j.series === x).length}`).join(', ');
console.log(`series: ${bySeries}`);
console.log(`OK staff ${W.STAFF.length} (free agents ${fa.length}), contracts ${Object.keys(W.DRIVER_CONTRACTS).length}, juniors ${W.JUNIORS.length} (F2 ${W.JUNIORS.filter((j) => j.series === 'F2').length}, F3 ${W.JUNIORS.filter((j) => j.series === 'F3').length}, reserves ${W.JUNIORS.filter((j) => j.reserve).length}, free agents ${W.JUNIORS.filter((j) => j.freeAgent).length}), backgrounds ${W.BACKGROUNDS.length}`);
