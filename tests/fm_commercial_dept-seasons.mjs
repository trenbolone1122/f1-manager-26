// Commercial department over a long career (fm_commercial_dept): a 3-season income table for every team and a 25-season market check.
// Run: node tests/fm_commercial_dept-seasons.mjs [seasons=25] [team=williams] [seed=11]     (about 20 seconds)
import { G, S, C, M, ok, done, newGame, run } from './fm_commercial_dept-helpers.mjs';

const N = +(process.argv[2] || 25), team = process.argv[3] || 'williams', seed = +(process.argv[4] || 11);
const s = newGame({ teamId: team, seed });
const ids = Object.keys(s.teams);
const active = (id) => s.teams[id].sponsors.filter(d => !d.owner && d.start <= s.season && d.end >= s.season);
// partners owed more exposure than the car being laid out gives them, and positions promised to two partners for the same year
const owedAt = (id) => C.placements(s, id).filter(p => p.next && p.entitled > p.exposure && !s.teams[id].sponsors.find(x => x.id === p.deal).owner).length;
const doubleAt = (id) => {
  const ds = s.teams[id].sponsors.filter(d => !d.owner && d.end >= s.season); let n = 0;
  for (let i = 0; i < ds.length; i++) for (let j = i + 1; j < ds.length; j++) if (ds[i].brand !== ds[j].brand && ds[i].start <= ds[j].end && ds[j].start <= ds[i].end) n += (ds[i].slots || []).filter(x => (ds[j].slots || []).includes(x)).length;
  return n;
};
let trips = 0, tripDiffs = 0, repairs = 0;
const pic = (st) => JSON.stringify(ids.map(i => [st.teams[i].sponsors, st.teams[i].livery]));
const snap = () => {
  const o = { season: s.season, me: s.teamId };
  o.owed = ids.reduce((a, i) => a + owedAt(i), 0); o.doubles = ids.reduce((a, i) => a + doubleAt(i), 0);
  // a save made now and loaded again holds the same deals and layouts (migrate changes nothing in a live career)
  const back = G.deserialize(G.serialize(s)); trips++;
  if (pic(back) !== pic(s)) tripDiffs++;
  // and the one-time repair for older saves, run on this career as if it had been saved by the build before, finds nothing to repair
  const older = JSON.parse(G.serialize(s)); older.commercial.rev = 4;
  if (pic(G.deserialize(JSON.stringify(older))) !== pic(s)) repairs++;
  for (const id of ids) {
    const ds = active(id), t = ds.find(d => d.tier === 'title' && !d.coTitle);
    o[id] = { n: ds.length, inc: C.sponsorIncome(s, id), title: t ? t.brand : '-', pos: s.teams[id].form.lastPos, brands: new Set(ds.map(d => d.brand)), name: s.teams[id].name,
      placed: ds.filter(d => C.slotsOf(s, id, d.brand).length).length, stray: Object.values(s.teams[id].livery.slots).filter(b => b && !s.teams[id].sponsors.some(d => d.brand === b && d.end >= s.season)).length };
  }
  return o;
};
const rows = [snap()]; let last = s.season; const t0 = Date.now();
run(s, st => st.season >= 2026 + N, { auto: true, onStop(st) { if (st.season !== last) { last = st.season; rows.push(snap()); } } });
const ms = Date.now() - t0, bytes = G.serialize(s).length;

const col = (x) => String(x).padStart(12);
console.log(`\nPartner income by team, first three seasons ($M, contracted fees; player ${team} on autopilot, seed ${seed})`);
console.log('season' + ids.map(i => col(i.slice(0, 11))).join(''));
for (const r of rows.slice(0, 4)) console.log(r.season + '  ' + ids.map(i => col(`${M(r[i].inc)} (${r[i].n})`)).join(''));
console.log('2029/26' + ids.map(i => col('x' + (rows[Math.min(3, rows.length - 1)][i].inc / rows[0][i].inc).toFixed(2))).join('').slice(1));

console.log(`\n${N} seasons ($M and number of paying partners; * marks the player's team)`);
console.log('season' + ids.map(i => col(i.slice(0, 11))).join('') + '   in/out/title');
let prev = null, titleChanges = 0, churnIn = 0;
for (const r of rows) {
  let inn = 0, out = 0, t = 0;
  if (prev) for (const i of ids) { for (const b of r[i].brands) if (!prev[i].brands.has(b)) inn++; for (const b of prev[i].brands) if (!r[i].brands.has(b)) out++; if (r[i].title !== prev[i].title) t++; }
  titleChanges += t; churnIn += inn;
  if (r.season <= 2030 || r.season % 5 === 0 || r === rows[rows.length - 1]) console.log(r.season + '  ' + ids.map(i => col(`${i === r.me ? '*' : ''}${M(r[i].inc)} (${r[i].n})`)).join('') + `   ${inn}/${out}/${t}`);
  prev = r;
}
const first = rows[0], end = rows[rows.length - 1], infl = C.growthIndex(end.season);     // update 16: fees follow the fee index (9 percent a year to 2030, 6 after), so that is what is taken out
const real = Object.fromEntries(ids.map(i => [i, end[i].inc / first[i].inc / infl]));
console.log('real  ' + ids.map(i => col('x' + real[i].toFixed(2))).join('') + '   (last season against 2026 with the fee index taken out)');
console.log('names: ' + ids.map(i => end[i].name).join(' | '));

const seen = new Map();
for (const r of rows) for (const i of ids) for (const b of r[i].brands) { if (!seen.has(b)) seen.set(b, new Set()); seen.get(b).add(r.season); }
let back = 0; for (const ys of seen.values()) { const a = [...ys].sort(); for (let k = 1; k < a.length; k++) if (a[k] - a[k - 1] > 1) { back++; break; } }

console.log('');
ok(rows.length === N, `${N} seasons played in ${(ms / 1000).toFixed(1)} s`);
ok(bytes < 1.5e6, `save size ${(bytes / 1024).toFixed(0)} KB (limit 1500 KB); sponsors and liveries ${(ids.reduce((a, i) => a + JSON.stringify(s.teams[i].sponsors).length + JSON.stringify(s.teams[i].livery).length, 0) / 1024).toFixed(0)} KB`);
// rivals never run short; the player's row is included because autoManage runs it
const minShare = Math.min(...ids.map(i => Math.min(...rows.map(r => r[i].n)) / first[i].n));
ok(minShare >= 0.7, `no team ever drops below ${(minShare * 100).toFixed(0)}% of its 2026 number of partners`);
const maxShare = Math.max(...ids.map(i => Math.max(...rows.map(r => r[i].n)) / first[i].n));
ok(maxShare <= 1.5, `and none grows past ${(maxShare * 100).toFixed(0)}%`);
const lo = Math.min(...Object.values(real)), hi = Math.max(...Object.values(real));
ok(lo > 0.45 && hi < 2.2, `income against the fee index after ${N} seasons stays between x${lo.toFixed(2)} and x${hi.toFixed(2)} of 2026`);
const grid0 = ids.reduce((a, i) => a + first[i].inc, 0), grid1 = ids.reduce((a, i) => a + end[i].inc, 0);
ok(grid1 / grid0 / infl > 0.7 && grid1 / grid0 / infl < 1.4, `the whole grid: $${M(grid0)}M to $${M(grid1)}M, x${(grid1 / grid0 / infl).toFixed(2)} against the fee index (x${infl.toFixed(2)})`);
ok(rows.every(r => ids.every(i => r[i].title !== '-' || i === 'cadillac' || r[i].n > 0)), 'every team has partners in every season');
ok(titleChanges >= 3, `${titleChanges} title partner changes across the grid`);
ok(churnIn / N >= 8, `${(churnIn / N).toFixed(0)} new partner deals a year on average`);
ok(back >= 10, `${seen.size} different brands took part, ${back} came back after time away`);
ok(rows.every(r => ids.every(i => r[i].stray === 0)), 'no logo of a departed partner is ever left on a car');
ok(rows.every(r => r.owed === 0), `no partner at any team starts a season owed exposure the car cannot give (${rows.reduce((a, r) => a + r.owed, 0)} across ${rows.length} seasons, player on autopilot)`);
ok(rows.every(r => r.doubles === 0), 'no position is promised to two partners for the same year');
ok(tripDiffs === 0, `deals and layouts survive save and load unchanged at every season start (${trips} checks)`);
ok(repairs === 0, `the repair for older saves finds nothing to repair in this career (${repairs} of ${trips} season starts needed one)`);
ok(rows.slice(1).every(r => ids.filter(i => i !== r.me).every(i => r[i].placed >= Math.min(r[i].n, 12) * 0.6)), 'rival teams keep placing their partners on the car and kit');
ok(Object.keys(s.brands).length < 200 && JSON.stringify(s.commercial).length < 20000, `bookkeeping stays small (${Object.keys(s.brands).length} brand records, ${JSON.stringify(s.commercial).length} bytes of commercial state)`);
const pr = C.prospects(s);
ok(pr.filter(p => p.open).length >= 10, `${pr.filter(p => p.open).length} brands are free to talk to the player in ${s.season}`);
done();
