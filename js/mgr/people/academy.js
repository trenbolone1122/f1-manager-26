// People department: the junior ladder, academies, scouting, super licences and rookie practice outings (fm_people_dept). Pure logic.
import { S, STREAM, clamp, r1, roundMoney, hash01, age, ageOn, facilityEffect, facilityLevel, teamAppeal, teamLabel, perk, isPlayerTeam, nextSeason, RULES_FIN, juniorById, weekendLive } from './base.js';
import { D, fullName, grow, bumpMorale, seatAcademy, detach, academyBuyout, inF1, assignNumber } from './drivers.js';
import { makeJunior } from './gen.js';

// Series the game follows. tier orders the single-seater ladder; pro = a professional series outside it.
// field/mean/sd describe the rest of the grid (the drivers the game does not track by name). cost = a season's budget for a front, midfield and budget seat (estimates).
// sl = FIA super licence points for the final championship positions (lower series simplified).
export const SERIES = {
  Karting: { tier: 0, field: 34, mean: 43, sd: 4, up: 'F4', seat: 0.5, cost: [250e3, 180e3, 120e3], sl: [4, 3, 2, 1] },
  F4: { tier: 1, field: 32, mean: 50, sd: 4, up: 'FRECA', seat: 0.6, cost: [450e3, 350e3, 250e3], sl: [12, 10, 7, 5, 3, 2, 1] },
  FRECA: { tier: 2, field: 30, mean: 56, sd: 4, up: 'F3', seat: 0.65, cost: [900e3, 700e3, 500e3], sl: [25, 20, 15, 10, 7, 5, 3, 2, 1] },
  GB3: { tier: 2, field: 24, mean: 55, sd: 4, up: 'F3', seat: 0.65, cost: [750e3, 600e3, 450e3], sl: [15, 12, 10, 7, 5, 3, 2, 1] },
  'Eurocup-3': { tier: 2, field: 26, mean: 55, sd: 4, up: 'F3', seat: 0.65, cost: [750e3, 600e3, 450e3], sl: [15, 12, 10, 7, 5, 3, 2, 1] },
  F3: { tier: 3, field: 30, mean: 61.5, sd: 3.5, up: 'F2', seat: 0.7, cost: [1.5e6, 1.1e6, 0.8e6], sl: [30, 25, 20, 15, 12, 9, 7, 5, 3, 2] },
  F2: { tier: 4, field: 22, mean: 67, sd: 3.5, up: null, seat: 0.78, cost: [3.0e6, 2.3e6, 1.7e6], sl: [40, 40, 40, 30, 20, 10, 8, 6, 4, 3] },
  'Super Formula': { pro: true, field: 22, mean: 71, sd: 4, seat: 0.6, cost: [1.8e6, 1.4e6, 1.0e6], sl: [25, 20, 15, 10, 7, 5, 3, 2, 1] },
  IndyCar: { pro: true, field: 27, mean: 73, sd: 4, seat: 0.55, sl: [40, 30, 20, 10, 8, 6, 4, 3, 2, 1] },
  'Formula E': { pro: true, field: 22, mean: 75, sd: 3, seat: 0.5, sl: [30, 25, 20, 10, 8, 6, 4, 3, 2, 1] },
  WEC: { pro: true, field: 36, mean: 73, sd: 4, seat: 0.45, sl: [30, 24, 20, 16, 12, 10, 8, 6, 4, 2] },
  IMSA: { pro: true, field: 30, mean: 71, sd: 4, seat: 0.45, sl: [18, 14, 10, 7, 5, 3, 2, 1] },
  other: { pro: true, field: 24, mean: 66, sd: 4, seat: 0.4, sl: [] },
};
export const LEVELS = ['front', 'mid', 'budget'];
export const LEVEL_NAME = { front: 'Front-running seat', mid: 'Midfield seat', budget: 'Budget seat' };
const LEVEL_PACE = { front: 3, mid: 0, budget: -3 };
// Real teams of the main series by how competitive their cars usually are, so a funded seat has a name.
const SERIES_TEAMS = {
  F2: { front: ['Campos Racing', 'Invicta Racing', 'Prema Racing', 'ART Grand Prix'], mid: ['Hitech', 'DAMS Lucas Oil', 'MP Motorsport', 'Rodin Motorsport'], budget: ['Trident', 'AIX Racing', 'Van Amersfoort Racing'] },
  F3: { front: ['Trident', 'Prema Racing', 'Campos Racing', 'ART Grand Prix'], mid: ['MP Motorsport', 'Hitech', 'Rodin Motorsport', 'Van Amersfoort Racing'], budget: ['AIX Racing', 'DAMS Lucas Oil'] },
  FRECA: { front: ['Prema Racing', 'R-ace GP', 'ART Grand Prix'], mid: ['Van Amersfoort Racing', 'Trident', 'MP Motorsport'], budget: ['Saintéloc Racing', 'CL Motorsport'] },
};
export const SL_NEED = 40;
export const isLadder = (series) => !!(SERIES[series] && !SERIES[series].pro);
export const seriesOf = (d) => (d && d.series && SERIES[d.series] ? d.series : null);
const slPoints = (series, pos) => ((SERIES[series] || {}).sl || [])[pos - 1] || 0;

// ---------- super licence ----------
// Simple and visible: 40 points from the last three seasons and 18 years old. Once held it is kept.
export function superLicence(state, driverId) {
  const d = D(state, driverId); if (!d) return { held: false, points: 0, need: SL_NEED, byYear: [0, 0, 0], ageOk: false, practice: false };
  const by = (d.slp || [0, 0, 0]).slice(-3), points = by.reduce((a, b) => a + b, 0), ageOk = age(state, d) >= 18;
  return { held: !!d.sl, points: d.sl ? Math.max(points, SL_NEED) : points, need: SL_NEED, byYear: by, ageOk, practice: !!d.sl || (ageOk && (points >= 25 || d.series === 'F2')) };
}
function checkLicence(state, d) {
  if (d.sl || age(state, d) < 18) return false;
  if ((d.slp || []).slice(-3).reduce((a, b) => a + b, 0) < SL_NEED) return false;
  d.sl = true;
  if (isPlayerTeam(state, d.team)) S.inbox(state, { from: 'Academy', cat: 'people', title: `${fullName(d)} qualifies for a super licence`, body: `${fullName(d)} now has the 40 points needed to race in Formula 1.`, link: { screen: 'academy', params: {} } });
  return true;
}

// ---------- init ----------
export function initAcademy(state) {
  for (const d of Object.values(state.drivers)) {
    if (d.role === 'retired') continue;
    if (d.series === 'none' || !SERIES[d.series]) { delete d.series; if (!juniorById[d.id] || d.role !== 'free') delete d.seriesTeam; }
    if (d.series) { d.level = d.level || levelFromTeam(d.series, d.seriesTeam); d.yrs = d.yrs || 1; }
    if (!d.slp) d.slp = [0, 0, 0];
    if (!d.sl && d.series) { const prior = Math.round(clamp((d.rating.overall - 62) * 1.0, 0, 12)); d.slp = [0, prior, prior]; }
  }
}
function levelFromTeam(series, team) { const t = SERIES_TEAMS[series]; if (!t || !team) return 'mid'; for (const l of LEVELS) if (t[l].some((x) => team.startsWith(x.split(' ')[0]))) return l; return 'mid'; }
const pickTeam = (state, series, level) => { const t = SERIES_TEAMS[series]; return t ? t[level][Math.floor(S.rand(state, STREAM) * t[level].length)] : null; };

// ---------- the junior season (end of year) ----------
// One championship position per tracked driver in every series, development from the year's running, super licence points.
export function juniorSeason(state) {
  const Y = state.season, groups = {};
  for (const d of Object.values(state.drivers)) { const s = seriesOf(d); if (!s || d.role === 'retired' || d.role === 'race') continue; (groups[s] = groups[s] || []).push(d); }
  for (const [series, list] of Object.entries(groups)) {
    const cfg = SERIES[series], taken = new Set(), entries = [];
    for (const d of list) {
      const j = juniorById[d.id], real = Y === 2026 && j && j.result2026 ? /^P(\d+) in (.+)$/.exec(j.result2026) : null;
      if (real && labelSeries(real[2]) === series) { let p = +real[1]; while (taken.has(p)) p++; taken.add(p); finish(state, d, series, p, +real[1] === 1 ? real[2] : null); continue; }
      entries.push({ d, score: d.rating.overall + LEVEL_PACE[d.level || 'mid'] + S.randGauss(state, STREAM, 0, 2.6) });
    }
    for (let i = list.length; i < cfg.field; i++) entries.push({ d: null, score: S.randGauss(state, STREAM, cfg.mean, cfg.sd) });
    entries.sort((a, b) => b.score - a.score);
    let pos = 1;
    for (const e of entries) { while (taken.has(pos)) pos++; if (e.d) finish(state, e.d, series, pos); pos++; }
  }
}
// The real 2026 results name the championship ('P1 in Italian F4', 'P2 in Indy NXT'); this maps that label to the series the game runs.
const labelSeries = (label) => (SERIES[label] ? label : /F4$/.test(label) ? 'F4' : /^OK |kart/i.test(label) ? 'Karting' : 'other');
// Youngest age at the start of a season in each series.
const MIN_AGE = { F4: 15, FRECA: 15, GB3: 15, 'Eurocup-3': 15, F3: 16, F2: 17 };
// `champion` is the real championship a driver won in 2026 when the game files it under a wider bucket ('Indy NXT' under 'other').
function finish(state, d, series, pos, champion) {
  const cfg = SERIES[series];
  if (series === 'F2') {
    d.f2Seasons = Math.max((d.f2Seasons || 0) + 1, d.yrs || 1);
    if (pos === 1) d.f2Title = state.season;
  }
  d.res = [{ y: state.season, s: series, p: pos }, ...(d.res || [])].slice(0, 4);
  d.slp = [...(d.slp || [0, 0, 0]).slice(-2), slPoints(series, pos) + Math.min(4, d.fp1 || 0)];
  const k = (pos <= 3 ? 1.15 : pos > 14 ? 0.9 : 1) * (d.level === 'front' ? 1.05 : d.level === 'budget' ? 0.95 : 1);
  grow(state, d, 1, cfg.seat * k + (inF1(d) ? 0.05 * Math.min(4, d.fp1 || 0) : 0));
  // 'other' collects many championships, so first place in it is not a title: only a real, named one is reported.
  const won = series === 'other' ? champion : pos === 1 ? (series === 'F2' ? 'Formula 2' : series === 'F3' ? 'Formula 3' : series) : null;
  if (pos === 1 || won) bumpMorale(d, 8);
  if (won && (cfg.tier >= 3 || cfg.pro)) S.log(state, `${fullName(d)} wins the ${won} title`);
  checkLicence(state, d);
}

// Where a driver should race next year. A champion moves up; so does anyone in the top five or with two seasons at a level.
export function recommendedSeries(state, d) {
  const s = seriesOf(d); if (!s) return null;
  const cfg = SERIES[s]; if (cfg.pro) return s;
  const last = (d.res || [])[0], pos = last && last.s === s ? last.p : 99, a = age(state, d) + 1;
  if (s === 'F2') return pos === 1 || (d.yrs || 1) >= 3 ? after(d) : 'F2';
  if (s === 'Karting') return a >= 15 ? 'F4' : 'Karting';
  if ((pos <= 5 || (d.yrs || 1) >= 2) && a >= (MIN_AGE[cfg.up] || 0)) return cfg.up;
  return s;
}
// Life after Formula 2 for a driver without a Formula 1 seat: Super Formula for academy drivers, otherwise a professional series.
const after = (d) => (d.team ? 'Super Formula' : ['WEC', 'Formula E', 'IndyCar', 'Super Formula'][Math.floor(hash01('after|' + d.id) * 4)]);

// ---------- programmes (the player funds a seat for each academy driver) ----------
export const seatCost = (series, level) => { const c = (SERIES[series] || {}).cost; return c ? c[LEVELS.indexOf(level)] : 0; };

// Eligibility comes from age and completed seasons, never from the last item selected.
// Keep unavailable series in the menu along with the rule that blocks them.
export function programmeSeries(state, driverId) {
  const d = D(state, driverId); if (!d) return [];
  const year = programmeSeason(state);
  const years = ageOn(d.born, year === state.season ? state.date : `${year}-01-01`);
  const f2 = (d.res || []).filter((r) => r.s === 'F2');
  const title = d.f2Title || f2.find((r) => r.p === 1)?.y;
  const completed = Math.max(d.f2Seasons || 0, f2.length, d.series === 'F2' ? (d.yrs || 1) - (year === state.season ? 1 : 0) : 0);
  const plan = !seatsOpen(state) && d.next && (d.next.seat === 'race' || d.next.team !== d.team);
  return Object.keys(SERIES).filter((s) => SERIES[s].cost).map((series) => {
    let reason = null;
    if (plan) reason = `Already signed for ${year}.`;
    else if (years < MIN_AGE[series]) reason = `Minimum age ${MIN_AGE[series]}.`;
    else if (series === 'F2' && title) reason = `F2 champion in ${title}.`;
    else if (series === 'F2' && completed >= 3) reason = 'Three F2 seasons completed.';
    else if (series === 'Super Formula' && years < 18 && !completed && !['F2', 'Super Formula'].includes(d.originalSeat ? d.originalSeat.series : d.series)) reason = 'Available after F2 or at age 18.';
    return { series, reason };
  });
}
export function programmeOptions(state, driverId) {
  const d = D(state, driverId); if (!d) return [];
  const cur = seriesOf(d), available = programmeSeries(state, driverId).filter((o) => !o.reason).map((o) => o.series);
  const rec = [recommendedSeries(state, d), cur, 'FRECA', 'F4', 'Karting'].find((s) => available.includes(s));
  return available.flatMap((series) => LEVELS.map((level) => ({ series, level, cost: seatCost(series, level), recommended: series === rec, stepUp: !!cur && SERIES[series].tier > SERIES[cur].tier })));
}
// Seats for this season can be bought and changed until the first race has been run: through pre-season and the first race weekend.
// (The phase turns to 'season' on the Friday of round 1, which used to close the seats two days before anything had raced.)
export const seatsOpen = (state) => state.phase === 'preseason' || (state.phase === 'season' && !state.round);
// The season a programme chosen today applies to: this one until round 1 has been run, otherwise the next.
export const programmeSeason = (state) => (seatsOpen(state) ? state.season : nextSeason(state));
// Once the first race has been run, and in the off-season, the choice is stored and paid at the start of next year. Before that it replaces this year's seat and the difference is settled at once.
export function setProgramme(state, driverId, { series, level }) {
  const d = D(state, driverId), teamId = d && d.team;
  if (!d || !isPlayerTeam(state, teamId) || !(d.role === 'academy' || d.role === 'reserve')) return { ok: false, reason: 'Not one of your academy drivers.' };
  const opt = programmeOptions(state, driverId).find((o) => o.series === series && o.level === level);
  if (!opt) return { ok: false, reason: programmeSeries(state, driverId).find((o) => o.series === series)?.reason || 'That seat is not available to him.' };
  if (!seatsOpen(state)) { d.prog = { series, level }; return { ok: true, cost: opt.cost, due: `${nextSeason(state)}-01-01` }; }
  // A seat he already holds this year counts as funded (his 2026 season, or the season he was signed in), so only the difference is due.
  const held = seriesOf(d) && SERIES[d.series].cost && LEVELS.includes(d.level) ? seatCost(d.series, d.level) : 0;
  const paid = d.paid != null ? d.paid : held, diff = opt.cost - paid;
  if (diff > 0 && !S.charge(state, teamId, diff, { cat: 'academy', label: `${series} seat, ${fullName(d)}`, capped: false })) return { ok: false, reason: `You cannot afford the extra ${S.fmtMoney(diff)}.` };
  if (diff < 0) S.refund(state, teamId, -diff, { cat: 'academy', label: `Seat change, ${fullName(d)}`, capped: false });
  if (d.series !== series) {
    // Switching out and back before round one must not erase his previous seasons.
    if (!d.originalSeat) d.originalSeat = { year: state.season, series: d.series || null, years: d.yrs || 1 };
    if (d.series === 'F2' && d.yrs > 1) d.f2Seasons = Math.max(d.f2Seasons || 0, d.yrs - 1);
    d.yrs = d.originalSeat.series === series ? d.originalSeat.years : 1;
  }
  if (d.role === 'reserve' && isLadder(d.series)) d.acad = true;
  d.series = series; d.level = level; d.seriesTeam = pickTeam(state, series, level); d.paid = opt.cost; delete d.prog;
  return { ok: true, cost: opt.cost, due: null };
}
// The programme the driver will have next year: the player's choice or the default (recommended series, midfield seat).
export function programmeFor(state, d) {
  if (!seatsOpen(state) && d.next && (d.next.seat === 'race' || d.next.team !== d.team)) return null;
  if (d.prog?.series === 'F2' && (d.f2Title || d.f2Seasons >= 3)) return { series: 'Super Formula', level: 'mid', cost: seatCost('Super Formula', 'mid'), chosen: false };
  if (d.prog && SERIES[d.prog.series]) return { ...d.prog, cost: seatCost(d.prog.series, d.prog.level), chosen: true };
  let s = recommendedSeries(state, d);
  if (!s && d.role === 'academy') { const a = age(state, d) + (seatsOpen(state) ? 0 : 1); s = a <= 16 ? 'F4' : a <= 18 ? 'FRECA' : a <= 22 ? 'F3' : null; }
  if (!s || !SERIES[s].cost) return null;
  return { series: s, level: 'mid', cost: seatCost(s, 'mid'), chosen: false };
}
export function academyMembers(state, teamId) {
  const t = state.teams[teamId]; if (!t) return [];
  const ids = (t.academy || []).slice();
  const r = t.reserve && D(state, t.reserve);
  if (r && (r.acad || (seriesOf(r) && isLadder(r.series)))) ids.unshift(r.id);
  return ids;
}
// Update 10: four more places at every level, for every team (6 + 2 * level: 8 at level 1, 16 at level 5).
export const academyCapacity = (state, teamId) => 6 + 2 * Math.round(facilityLevel(state, teamId, 'academy'));
export function academyBudget(state, teamId) {
  let sum = 0; for (const id of academyMembers(state, teamId)) { const p = academyView(state, id)?.next; if (p) sum += p.cost; }
  return sum;
}

// New season: every driver in a series moves to next year's seat. The player's academy seats are paid here.
// Seats are limited: a series only takes as many newcomers as it has room for, best results first. CAP = drivers the game follows per series.
export const CAP = { F2: 22, F3: 30, FRECA: 26, GB3: 18, 'Eurocup-3': 18, F4: 30, Karting: 24 };
const clearSeries = (d) => { delete d.series; delete d.seriesTeam; delete d.level; delete d.yrs; };
function enter(state, d, series, level, mine) {
  const cur = seriesOf(d);
  if (series !== cur) { d.yrs = 1; d.seriesTeam = pickTeam(state, series, level); }
  else { d.yrs = (d.yrs || 1) + 1; if (SERIES_TEAMS[series] && (mine || d.level !== level || !d.seriesTeam)) d.seriesTeam = pickTeam(state, series, level); }
  d.series = series; d.level = level;
}
export function ladderNewSeason(state) {
  const count = {}, movers = [];
  const add = (s) => { count[s] = (count[s] || 0) + 1; };
  const proCount = {}; for (const d of Object.values(state.drivers)) if (d.series && SERIES[d.series] && SERIES[d.series].pro && d.role !== 'retired' && d.role !== 'race') proCount[d.series] = (proCount[d.series] || 0) + 1;
  for (const d of Object.values(state.drivers)) {
    if (d.role === 'retired') continue;
    delete d.originalSeat;
    if (d.role === 'race') { clearSeries(d); delete d.prog; delete d.paid; continue; }
    const cur = seriesOf(d); delete d.paid;
    const mine = isPlayerTeam(state, d.team) && (d.role === 'academy' || (d.role === 'reserve' && (d.acad || isLadder(d.series))));
    if (mine) {
      const p = programmeFor(state, d); delete d.prog;
      if (!p) { if (cur && !SERIES[cur].pro) clearSeries(d); else if (cur) { d.yrs = (d.yrs || 1) + 1; } continue; }
      let level = p.level, cost = p.cost; const series = p.series;
      if (!S.charge(state, d.team, cost, { cat: 'academy', label: `${series} seat, ${fullName(d)}`, capped: false })) {
        level = 'budget'; cost = seatCost(series, level);
        if (!S.charge(state, d.team, cost, { cat: 'academy', label: `${series} seat, ${fullName(d)}`, capped: false })) {
          S.inbox(state, { from: 'Academy', cat: 'people', decision: true, title: `No seat for ${fullName(d)}`, body: `The team could not pay for a ${series} seat. ${fullName(d)} sits out the season and will not develop.`, link: { screen: 'academy', params: {} } });
          clearSeries(d); bumpMorale(d, -20); continue;
        }
        S.inbox(state, { from: 'Academy', cat: 'people', title: `${fullName(d)} moved to a budget seat`, body: `There was not enough cash for the seat you chose in ${series}.`, link: { screen: 'academy', params: {} } });
      }
      d.paid = cost; enter(state, d, series, level, true); add(series);
      continue;
    }
    if (!cur) continue;
    const want = recommendedSeries(state, d) || cur;
    if (want === cur) { add(cur); enter(state, d, cur, aiLevel(state, d, cur), false); continue; }
    movers.push({ d, cur, want });
  }
  // top of the ladder first, so the seats that open up are known before the next level moves
  const tier = (s) => (SERIES[s].pro ? 9 : SERIES[s].tier);
  const lastPos = (d, s) => { const r = (d.res || [])[0]; return r && r.s === s ? r.p : 30; };
  movers.sort((a, b) => tier(b.cur) - tier(a.cur) || (b.d.team ? 1 : 0) - (a.d.team ? 1 : 0) || lastPos(a.d, a.cur) - lastPos(b.d, b.cur) || b.d.potential - a.d.potential);
  for (const m of movers) {
    const { d, cur } = m; let want = m.want;
    if (SERIES[want].pro) {                                                                    // leaving Formula 2 for a professional career, wherever there is room
      const n = (x) => proCount[x] || 0;
      if (n(want) >= 16) want = ['Super Formula', 'WEC', 'Formula E', 'IndyCar', 'IMSA'].sort((x, y) => n(x) - n(y))[0];
      proCount[want] = n(want) + 1; enter(state, d, want, 'mid', false); add(want); continue;
    }
    if (SERIES[want].tier === 2) {                                                             // out of Formula 4: three regional series
      const opts = ['FRECA', 'GB3', 'Eurocup-3'].sort((a, b) => hash01(`reg|${d.id}|${a}`) * (a === 'FRECA' ? 0.5 : 1) - hash01(`reg|${d.id}|${b}`) * (b === 'FRECA' ? 0.5 : 1));
      want = opts.find((s) => (count[s] || 0) < CAP[s]) || null;
    } else if ((count[want] || 0) >= CAP[want]) want = null;
    if (want) { enter(state, d, want, aiLevel(state, d, want), false); add(want); continue; }
    // no seat at the next level: one more year where he is, or the end of the single-seater road
    if ((d.yrs || 1) < 3 && age(state, d) < 22) { add(cur); enter(state, d, cur, aiLevel(state, d, cur), false); continue; }
    if (SERIES[cur].tier >= 3 && d.rating.overall >= 66 && S.rand(state, STREAM) < 0.5) { enter(state, d, hash01('sc|' + d.id) < 0.6 ? 'WEC' : 'IMSA', 'mid', false); continue; }
    clearSeries(d);
  }
}
function aiLevel(state, d, series) {
  const u = S.rand(state, STREAM), strong = d.rating.overall >= (SERIES[series].mean || 60) + 3;
  return d.team ? (u < 0.6 ? 'front' : 'mid') : strong ? (u < 0.5 ? 'front' : 'mid') : u < 0.2 ? 'front' : u < 0.7 ? 'mid' : 'budget';
}

// ---------- rival academies and the yearly intake ----------
// How many juniors a rival team tries to keep: half of its places, so a level 5 academy aims for 8 of 16. RIVAL_SIGNINGS is the chance
// of a first and of a second signing in one winter.
export const RIVAL_SIGNINGS = [0.6, 0.35];
export const rivalAcademyTarget = (state, teamId) => Math.floor(academyCapacity(state, teamId) / 2);
export function academiesNewSeason(state) {
  const ai = Object.keys(state.teams).filter((id) => !isPlayerTeam(state, id));
  for (const teamId of ai) {
    const t = state.teams[teamId];
    // let go: too old for a junior programme, or stuck
    for (const id of (t.academy || []).slice()) {
      const d = D(state, id); if (!d) { t.academy = t.academy.filter((x) => x !== id); continue; }
      const a = age(state, d), s = seriesOf(d);
      const stuck = (s === 'F2' && (d.yrs || 1) >= 3 && d.rating.overall < 76) || (!s && a >= 22) || (a >= 24 && d.rating.overall < 78) || a >= 28 || (a >= 21 && d.potential < 76);
      if (stuck && S.rand(state, STREAM) < 0.8) detach(state, d);
    }
    // sign: the best unattached young driver the scouts rate. Rivals use half of the room the facility gives them
    // (4 of 8 places at level 1, 8 of 16 at level 5) and take one junior a year, now and then a second when they are well short.
    const cap = rivalAcademyTarget(state, teamId);
    for (let k = 0; k < RIVAL_SIGNINGS.length; k++) {
      const have = (t.academy || []).length;
      if (have >= cap || (k > 0 && cap - have < 3) || S.rand(state, STREAM) >= RIVAL_SIGNINGS[k]) break;
      const pool = Object.values(state.drivers).filter((d) => d.role === 'free' && !d.next && isLadder(d.series) && age(state, d) <= 21)
        .map((d) => ({ d, score: d.potential * 0.6 + d.rating.overall * 0.4 + S.randGauss(state, STREAM, 0, 4) })).sort((a, b) => b.score - a.score);
      const c = pool[0];
      if (!c || c.score < 70) break;
      seatAcademy(state, c.d, teamId, state.season + 2); c.d.morale = 68; if (c.d.potential >= 86) S.log(state, `${teamLabel(state, teamId)} sign ${fullName(c.d)} to their academy`);
    }
  }
}
// The yearly intake, after the ladder has moved. Real drivers fill the ladder first; generated newcomers join at the bottom (Formula 4)
// only when that level has thinned out. While the regional level is nearly empty a few start there instead, so Formula 3 never dries up.
export function intake(state) {
  const count = (tiers) => Object.values(state.drivers).filter((d) => d.role !== 'retired' && d.role !== 'race' && isLadder(d.series) && tiers.includes(SERIES[d.series].tier)).length;
  const low = count([0, 1]), mid = count([2]);
  const nLow = Math.round(clamp(16 - low, 0, 10)), nMid = Math.round(clamp((8 - mid) * 0.6, 0, 5));
  let star = S.rand(state, STREAM) < 0.3;
  const made = [];
  for (let i = 0; i < nLow + nMid; i++) {
    const d = makeJunior(state, { star, entry: i < nLow ? 'F4' : 'FRECA' }); star = false;
    d.level = 'mid'; d.yrs = 1; made.push(d.id);
  }
  return made;
}

// ---------- scouting ----------
// How well the player's team knows a driver. Race and reserve drivers are public knowledge; own academy members are known; the rest
// is a range that narrows with the academy facility, the manager's eye for talent and each scouting report (0..3).
export function scoutView(state, driverId) {
  const d = D(state, driverId); if (!d) return null;
  const ov = Math.round(d.rating.overall), mine = isPlayerTeam(state, d.team);
  const young = age(state, d) <= 25;
  // a grown driver in Formula 1, or one who has retired from it, is a known quantity
  if ((inF1(d) || d.role === 'retired') && !young) return { overall: [ov, ov], potential: [d.potential, d.potential], exact: true, level: 3 };
  const acc = facilityEffect(state, state.teamId, 'scouting') * perk(state, 'scouting');
  const level = mine ? 3 : inF1(d) ? Math.max(2, d.sk || 0) : (d.sk || 0);
  const wOv = mine || inF1(d) ? 0 : Math.max(0, Math.round((4.5 - 1.5 * level) / (acc * acc)));
  const wPot = !young ? 0 : Math.max(mine ? 1 : 0, Math.round((mine ? 2 : 9 - 2.6 * level) / (acc * acc)));
  const seed = `${(state.rng && state.rng.seed) || 0}|${d.id}`;
  const cOv = ov + Math.round((hash01('sov|' + seed) * 2 - 1) * wOv * 0.6), cPot = Math.max(cOv, d.potential + Math.round((hash01('spot|' + seed) * 2 - 1) * wPot * 0.6));
  return { overall: [cOv - wOv, cOv + wOv], potential: [Math.max(cOv - wOv, cPot - wPot), Math.min(99, cPot + wPot)], exact: wOv === 0 && wPot === 0, level };
}
export const SCOUT_COST = 40e3, SCOUT_DAYS = 14;
export const scoutSlots = (state) => Math.max(1, Math.round(facilityLevel(state, state.teamId, 'academy')));
export const scoutsOut = (state) => Object.values(state.drivers).filter((d) => d.skDue).length;
export function scoutDriver(state, driverId) {
  const d = D(state, driverId); if (!d) return { ok: false, reason: 'Unknown driver.' };
  if (d.skDue) return { ok: false, reason: `A report is due on ${S.fmtDate(d.skDue)}.` };
  if ((d.sk || 0) >= 3 || scoutView(state, driverId).exact) return { ok: false, reason: 'Your scouts have nothing more to learn about him.' };
  if (scoutsOut(state) >= scoutSlots(state)) return { ok: false, reason: 'All your scouts are out. Wait for a report or upgrade the academy.' };
  if (!S.charge(state, state.teamId, SCOUT_COST, { cat: 'academy', label: `Scouting, ${fullName(d)}`, capped: false })) return { ok: false, reason: 'You cannot afford a scouting trip.' };
  d.skDue = S.addDays(state.date, SCOUT_DAYS);
  return { ok: true, due: d.skDue };
}
export function scoutingDay(state) {
  for (const d of Object.values(state.drivers)) {
    if (!d.skDue || d.skDue > state.date) continue;
    delete d.skDue; d.sk = Math.min(3, (d.sk || 0) + 1);
    const v = scoutView(state, d.id), rng = (r) => (r[0] === r[1] ? `${r[0]}` : `${r[0]} to ${r[1]}`);
    S.inbox(state, { from: 'Head of scouting', cat: 'people', title: `Scouting report: ${fullName(d)}`, body: `${d.series || 'No series'}${d.seriesTeam ? ', ' + d.seriesTeam : ''}. Ability ${rng(v.overall)}, potential ${rng(v.potential)}.`, link: { screen: 'academy', params: { tab: 'scouting', driver: d.id } } });
  }
}
// Everyone outside Formula 1 the scouts can watch. filters: { series, maxAge, cc, q, unattached }
export function scoutList(state, filters = {}) {
  const out = [], q = (filters.q || '').toLowerCase();
  for (const d of Object.values(state.drivers)) {
    if (d.role === 'retired' || d.role === 'race' || isPlayerTeam(state, d.team)) continue;
    if (d.role === 'reserve' && !seriesOf(d)) continue;
    if (!seriesOf(d) && d.role === 'free' && age(state, d) > 24) continue;                // experienced free agents live on the driver market
    const a = age(state, d);
    if (filters.series && (d.series || 'none') !== filters.series) continue;
    if (filters.maxAge && a > filters.maxAge) continue;
    if (filters.cc && d.cc !== filters.cc) continue;
    if (filters.unattached && d.team) continue;
    if (q && !`${d.first} ${d.last}`.toLowerCase().includes(q)) continue;
    const v = scoutView(state, d.id), deal = juniorDeal(state, d.id);
    out.push({ id: d.id, age: a, series: d.series || null, team: d.team, role: d.role, view: v, mid: (v.potential[0] + v.potential[1]) / 2, deal, last: (d.res || [])[0] || null, sl: superLicence(state, d.id) });
  }
  return out.sort((a, b) => b.mid - a.mid || (a.id < b.id ? -1 : 1));
}

// ---------- signing and releasing juniors (player) ----------
export function juniorDeal(state, driverId) {
  const d = D(state, driverId), teamId = state.teamId;
  if (!d || d.role === 'retired') return { ok: false, reason: 'Not available.' };
  if (d.team === teamId) return { ok: false, reason: 'Already with you.' };
  if (d.role === 'race') return { ok: false, reason: 'Races in Formula 1.' };
  const a = age(state, d);
  if (a > 23 || !isLadder(d.series || 'F4') && d.series) return { ok: false, reason: SERIES[d.series] && SERIES[d.series].pro ? 'An established professional. Approach him on the driver market.' : 'Too old for an academy place.' };
  if (d.next) return { ok: false, reason: 'Has agreed a move.' };
  if ((state.teams[teamId].academy || []).length >= academyCapacity(state, teamId)) return { ok: false, reason: 'Your academy is full. Release someone or upgrade the facility.', full: true };
  const v = scoutView(state, driverId), est = (v.overall[0] + v.overall[1]) / 2, estPot = (v.potential[0] + v.potential[1]) / 2;
  if (d.role === 'reserve') return { ok: false, reason: `Reserve driver at ${teamLabel(state, d.team)}.` };
  if (d.team) {
    const t = state.teams[d.team], best = (t.academy || []).map((id) => D(state, id)).filter(Boolean).sort((x, y) => y.potential - x.potential)[0];
    if (best && best.id === d.id && (t.academy || []).length > 1) return { ok: false, reason: `${teamLabel(state, d.team)} will not release their leading prospect.` };
    if (teamAppeal(state, d.team) > teamAppeal(state, teamId) + 25) return { ok: false, reason: `Prefers to stay with the ${teamLabel(state, d.team)} academy.` };
    return { ok: true, fee: academyBuyout(state, { rating: { overall: est }, potential: estPot }), from: d.team, kind: 'buyout' };
  }
  return { ok: true, fee: roundMoney(clamp(60e3 * Math.exp((est - 55) * 0.09) + Math.max(0, estPot - 82) * 25e3, 50e3, 1.5e6)), from: null, kind: 'signing' };
}
export function signJunior(state, driverId) {
  const d = D(state, driverId), teamId = state.teamId, deal = juniorDeal(state, driverId);
  if (!deal.ok) return { ok: false, reason: deal.reason };
  if (!S.charge(state, teamId, deal.fee, { cat: 'academy', label: `${deal.kind === 'buyout' ? 'Academy buy-out' : 'Signing fee'}, ${fullName(d)}`, capped: false })) return { ok: false, reason: `You cannot afford the ${S.fmtMoney(deal.fee)} fee.` };
  if (deal.from && state.teams[deal.from]) S.income(state, deal.from, deal.fee, { cat: 'transfers', label: `Academy buy-out, ${fullName(d)}` });
  seatAcademy(state, d, teamId, state.season + 2); d.morale = 70; d.sk = 3; delete d.skDue;
  S.log(state, `${teamLabel(state, teamId)} sign ${fullName(d)} to their academy`);
  return { ok: true, fee: deal.fee };
}

// ---------- rookie practice outings ----------
export const rookieRequired = () => RULES_FIN.rookieFP1 || 4;
export function rookieOutings(state, teamId) {
  const t = state.teams[teamId]; if (!t) return { required: rookieRequired(), done: 0, remaining: rookieRequired(), eligible: [] };
  const per = RULES_FIN.rookieFP1PerCar || 2;
  let done = 0; const by = [];
  for (const d of Object.values(state.drivers)) if (d.fp1 && d.fp1Team === teamId) { done += d.fp1; by.push({ id: d.id, n: d.fp1 }); }
  const own = t.drivers.map((id) => D(state, id)).filter((d) => d && d.rookie);
  done += own.length * per;
  const eligible = [...(t.academy || []), t.reserve].map((id) => id && D(state, id)).filter((d) => d && (d.stats.starts || 0) <= 2 && superLicence(state, d.id).practice).sort((a, b) => b.rating.overall - a.rating.overall).map((d) => d.id);
  const required = rookieRequired();
  return { required, done: Math.min(done, Math.max(done, required)), remaining: Math.max(0, required - done), eligible, by, raceRookies: own.map((d) => d.id) };
}
// A rookie drove a first practice session for his team. Seat time, a super licence point and a happier junior.
export function recordRookieOuting(state, driverId) {
  const d = D(state, driverId); if (!d || !d.team) return { ok: false, reason: 'No such rookie.' };
  d.fp1 = (d.fp1 || 0) + 1; d.fp1Team = d.team;
  const t = state.teams[d.team]; if (t && t.fp1Plan && t.fp1Plan.id === d.id) delete t.fp1Plan;
  if (d.rating.overall < d.potential) { const g = Math.min(0.25, (d.potential - d.rating.overall) * 0.02); for (const k of ['overall', 'pace', 'racecraft', 'consistency', 'tyre']) d.rating[k] = r1(Math.min(99, d.rating[k] + g)); }
  bumpMorale(d, 4);
  return { ok: true, done: d.fp1 };
}
// The player books a rookie into first practice at the next Grand Prix whose practice has not been run. `car` is the race driver who
// gives up his car for that session (the slower of the two when not given). { ok, round, name, car } or { ok: false, reason }.
const sitsOut = (state, t, want) => {
  const ids = (t.drivers || []).filter(Boolean); if (want && ids.includes(want)) return want;
  return ids.slice().sort((a, b) => D(state, a).rating.overall - D(state, b).rating.overall)[0] || null;
};
// What a booking would be, without making it: { ok, round, name, car } or { ok: false, reason }.
export function rookieBooking(state, driverId, { car = null } = {}) {
  const t = state.teams[state.teamId]; if (!t) return { ok: false, reason: 'No team.' };
  if (state.phase === 'offseason') return { ok: false, reason: 'The season is over. Book him in once the new calendar starts.' };
  const r = rookieOutings(state, state.teamId);
  if (!r.eligible.includes(driverId)) return { ok: false, reason: 'He needs a practice licence: 18 years old with 25 licence points or a Formula 2 seat.' };
  const round = (state.round || 0) + (weekendLive(state) ? 2 : 1), entry = (state.calendar || []).find((c) => c.round === round);
  if (!entry) return { ok: false, reason: 'No Grand Prix is left this season.' };
  return { ok: true, round, name: entry.name || null, car: sitsOut(state, t, car) };
}
export function planRookieOuting(state, driverId, opts = {}) {
  const t = state.teams[state.teamId]; if (!t) return { ok: false, reason: 'No team.' };
  if (!driverId) { delete t.fp1Plan; return { ok: true, round: null }; }
  const b = rookieBooking(state, driverId, opts); if (!b.ok) return b;
  const d = D(state, driverId); if (d.num == null) assignNumber(state, d);
  t.fp1Plan = { id: driverId, round: b.round, car: b.car };
  return b;
}
export function rookiePlan(state, teamId = state.teamId) {
  const t = state.teams[teamId], p = t && t.fp1Plan; if (!p || !D(state, p.id)) return null;
  const entry = (state.calendar || []).find((c) => c.round === p.round);
  return { id: p.id, round: p.round, name: entry ? entry.name || null : null, car: sitsOut(state, t, p.car) };
}
// For the practice session of `round` (default: the weekend that is open, or the next one): the rookie who drives and the race driver
// whose car he takes. null when nobody is booked. game.js puts the rookie on the entry list in place of `replaces`.
export function practiceSwap(state, teamId = state.teamId, round = null) {
  const p = rookiePlan(state, teamId); if (!p || !p.car) return null;
  const now = round != null ? round : state.weekend ? state.weekend.round : (state.round || 0) + 1;
  const d = D(state, p.id);
  if (p.round !== now || d.team !== teamId || !rookieOutings(state, teamId).eligible.includes(p.id)) return null;
  return { rookie: p.id, replaces: p.car, round: p.round };
}
// One line for the weekend screen and the practice briefing, or null.
export function rookieNote(state, teamId = state.teamId) {
  const p = rookiePlan(state, teamId); if (!p || !p.car) return null;
  const d = D(state, p.id), c = D(state, p.car);
  const live = state.weekend && state.weekend.round === p.round;
  const entry = (state.calendar || []).find((x) => x.round === p.round);
  return live ? `${fullName(d)} drives ${fullName(c)}'s car in practice. ${c.last} is back in it for ${entry && entry.sprint ? 'sprint qualifying' : 'qualifying'}.`
    : `${fullName(d)} is booked to drive ${fullName(c)}'s car in practice at round ${p.round}${p.name ? `, the ${p.name}` : ''}.`;
}
// Rival teams run their rookies through the year; the player is reminded while there is still time.
export function rookieRoundEnd(state, rec) {
  const left = S.roundsLeft(state);
  const mine = state.teams[state.teamId], plan = mine && mine.fp1Plan;
  if (plan && rec && rec.round >= plan.round) {
    const d = D(state, plan.id);
    // The practice result lists him when he took the car. Fewer than three laps is not an outing; no row at all means the session
    // ran without the swap (an older save), and the booking is honoured.
    const prac = rec.sessions && rec.sessions.practice, row = prac && (prac.classification || []).find((x) => x.driverId === plan.id);
    if (d && d.team === state.teamId && rookieOutings(state, state.teamId).eligible.includes(d.id)) {
      if (row && (row.laps || 0) < 3) S.inbox(state, { from: 'Sporting director', cat: 'people', title: `${fullName(d)}'s practice outing did not count`, body: `${fullName(d)} completed ${row.laps || 0} ${row.laps === 1 ? 'lap' : 'laps'} in practice. An outing needs at least three. Book another session for it to count.` });
      else { recordRookieOuting(state, d.id); S.log(state, `${fullName(d)} drove first practice for ${teamLabel(state, state.teamId)}`); }
    }
    delete mine.fp1Plan;
  }
  for (const [teamId, t] of Object.entries(state.teams)) {
    const r = rookieOutings(state, teamId); if (!r.remaining) continue;
    if (isPlayerTeam(state, teamId)) {
      if (left === r.remaining + 2 || left === r.remaining) S.inbox(state, { from: 'Sporting director', cat: 'people', decision: left === r.remaining, title: `${r.remaining} rookie practice ${r.remaining === 1 ? 'outing' : 'outings'} still to run`, body: `Each team must give rookies ${r.required} first practice sessions a season. ${left} ${left === 1 ? 'round is' : 'rounds are'} left. Book a rookie into first practice on the Academy screen.`, link: { screen: 'academy', params: {} } });
      continue;
    }
    if (left <= r.remaining + 1 || (rec && rec.round % 5 === 0)) { const id = r.eligible[0]; if (id) recordRookieOuting(state, id); }
    void t;
  }
}
export const ROOKIE_FINE = 250e3;
export function rookieSeasonEnd(state) {
  const r = rookieOutings(state, state.teamId);
  for (const t of Object.values(state.teams)) delete t.fp1Plan;
  if (r.remaining > 0) {
    const fine = r.remaining * ROOKIE_FINE;
    S.charge(state, state.teamId, fine, { cat: 'fines', label: 'Missed rookie practice outings', capped: false, force: true });
    S.inbox(state, { from: 'FIA', cat: 'people', title: 'Rookie practice outings missed', body: `The team ran ${r.done} of the ${r.required} mandatory rookie sessions. The stewards have fined the team ${S.fmtMoney(fine)}.` });
  }
}

// A junior leaves the player's academy. No severance is due on an academy agreement.
export function releaseJunior(state, driverId) {
  const d = D(state, driverId);
  if (!d || !isPlayerTeam(state, d.team) || d.role !== 'academy') return { ok: false, reason: 'Not one of your academy drivers.' };
  if (d.next?.team === state.teamId) return { ok: false, reason: 'Cancel the promotion in Drivers before releasing him.' };
  detach(state, d); d.morale = 50; delete d.prog; delete d.paid;
  S.log(state, `${teamLabel(state, state.teamId)} release ${fullName(d)} from their academy`);
  return { ok: true };
}
// Everything the academy screen shows for one of the player's juniors.
export function academyView(state, driverId) {
  const d = D(state, driverId); if (!d) return null;
  const v = scoutView(state, driverId), sl = superLicence(state, driverId);
  // Before round 1 the programme on show is the seat he holds this year; afterwards it is the plan for next year.
  const held = seatsOpen(state) && seriesOf(d) && SERIES[d.series].cost && LEVELS.includes(d.level) ? { series: d.series, level: d.level, cost: seatCost(d.series, d.level), chosen: true } : null;
  const prog = seatsOpen(state) ? held : programmeFor(state, d);
  return { id: d.id, age: age(state, d), role: d.role, series: seriesOf(d), seriesTeam: d.seriesTeam || null, level: d.level || null, years: d.yrs || 0, results: (d.res || []).slice(), view: v, licence: sl,
    next: prog, nextSeason: programmeSeason(state), recommended: recommendedSeries(state, d), fp1: d.fp1 || 0, morale: d.morale, canReserve: age(state, d) >= 18, canRace: !!d.sl, contractEnd: d.contract ? d.contract.end : null };
}
// The same routine decisions for the player's team (headless careers and tests only).
export function autoAcademy(state) {
  const teamId = state.teamId, t = state.teams[teamId]; if (!t) return;
  if (state.phase === 'season') {
    const r = rookieOutings(state, teamId), left = S.roundsLeft(state);
    if (r.remaining && r.eligible[0] && !(state.weekend && (state.weekend.sessions || []).some((s) => s.status === 'done')) && (r.done < Math.floor(S.roundsDone(state) / 5) || left <= r.remaining)) recordRookieOuting(state, r.eligible[0]);
    return;
  }
  for (const id of (t.academy || []).slice()) {
    const d = D(state, id); if (!d) continue; const a = age(state, d), s = seriesOf(d);
    if ((s === 'F2' && (d.yrs || 1) >= 3) || (!s && a >= 22) || a >= 25 || (a >= 21 && d.potential < 74)) releaseJunior(state, id);
  }
  if ((t.academy || []).length >= Math.min(3, academyCapacity(state, teamId))) return;
  const cash = S.cash(state, teamId);
  const c = scoutList(state, { unattached: true, maxAge: 20 }).find((x) => x.deal.ok && x.deal.fee <= cash * 0.03 && x.series && isLadder(x.series));
  if (c) signJunior(state, c.id);
}
