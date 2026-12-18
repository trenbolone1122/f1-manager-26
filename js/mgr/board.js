// F1 Manager 26: the board (fm_core_engineer). Season objectives realistic to each team, confidence, dismissal and job offers.
// Pure logic on the plain JSON state. state.board belongs to this file:
//   { objectives: [{ id, kind, target, weight }], confidence, start, status: 'ok'|'warning'|'dismissed', offers: [{ teamId, reason, date }],
//     trend: [confidence after each round], lastReview: {...} | null, since: season the manager joined this team, grace: rounds before the board may act,
//     credit: 0..2 goodwill banked by titles (one is used up by each season without one), missed: seasons in a row below the target }
//   lastReview is always from the current team (null after a move). status is 'warning' whenever confidence is below 30.
import * as S from './services.js';
import * as commercialMod from './commercial.js';
import * as carMod from './car.js';
import { BACKGROUNDS } from '../data/world.js';

// A financier's board gives more time: falls in confidence are divided by this.
const patience = (state) => { const b = (BACKGROUNDS || []).find(x => x.id === (state.manager && state.manager.background)); const k = b && b.effects && b.effects.boardPatience; return Number.isFinite(k) && k > 0 ? k : 1; };

const WARN = 30;   // below this the board is on a final warning
const fn = (mod, name) => (typeof mod[name] === 'function' ? mod[name] : null);
const teamPerfPace = (state, id) => { const f = fn(carMod, 'carPerf'); const p = f ? f(state, id) : null; return (p && p.pace) || ((S.teamDef(state, id) || {}).perf || {}).pace || 70; };
// The player is always chief executive. state.manager.post is 'ceo' when a team principal works for them; missing or 'both' when they hold both posts.
const postTitle = (state) => (state.manager && state.manager.post === 'ceo' ? 'CEO' : 'CEO and team principal');
const nameOf = (state, id) => { const f = fn(commercialMod, 'teamName'); const n = f ? f(state, id) : null; const t = state.teams[id]; return (n && (n.short || n.name)) || (t && (t.short || t.name)) || id; };

// ---------- expectations ----------
// What the owners of a team think is a fair constructors' result this season: stature, last season and the car they have.
export function expectation(state, teamId) {
  const ids = S.teamIds(state); const n = ids.length;
  const t = state.teams[teamId]; const prof = S.teamProfile(teamId);
  const rankBy = (score) => ids.slice().sort((a, b) => score(b) - score(a)).indexOf(teamId) + 1;
  const paceRank = rankBy(id => teamPerfPace(state, id));
  // A team entered in this career has everything to build: until it has finished a season its owners ask for no more than a place on the grid.
  if (t.custom && !(t.form && t.form.seasons)) return n;
  // First season: what the paddock expected of the team before the year, tempered by the car it actually has.
  if (state.season === 2026 && prof && Number.isFinite(+prof.expectation) && !(t.form && t.form.seasons)) return S.clamp(Math.round(0.5 * +prof.expectation + 0.5 * paceRank), 1, n - 1);
  const statRank = rankBy(id => (state.teams[id].form && state.teams[id].form.prestige) || 50);
  const last = (t.form && t.form.lastPos) || paceRank;
  // Stature sets the ambition and holds it: a big team does not settle for the midfield after one bad year, a small one is not asked for titles after one good one.
  const raw = 0.3 * last + 0.3 * paceRank + 0.4 * statRank;
  // no board asks its team to finish last, except the owners of a team in its first three seasons
  return S.clamp(Math.round(S.clamp(raw, statRank - 3, statRank + 2)), 1, t.custom && (t.form.seasons || 0) < 3 ? n : n - 1);
}

// The secondary sporting target that goes with a constructors' target, scaled to the length of the calendar.
function sportingGoal(target, rounds) {
  const k = rounds / 23; const r = (x) => Math.max(1, Math.round(x * k));
  if (target <= 1) return { kind: 'wins', target: r(7) };
  if (target === 2) return { kind: 'wins', target: r(3) };
  if (target === 3) return { kind: 'podiums', target: r(8) };
  if (target === 4) return { kind: 'podiums', target: r(3) };
  if (target === 5) return { kind: 'pointsRaces', target: r(16) };
  if (target === 6) return { kind: 'pointsRaces', target: r(12) };
  if (target === 7) return { kind: 'pointsRaces', target: r(9) };
  if (target === 8) return { kind: 'pointsRaces', target: r(6) };
  if (target === 9) return { kind: 'points', target: r(18) };
  if (target === 10) return { kind: 'points', target: r(8) };
  if (target >= 12) return { kind: 'points', target: 1 };
  return { kind: 'points', target: r(3) };
}

export function setObjectives(state, { keepConfidence = true } = {}) {
  const b = state.board || (state.board = {});
  const target = expectation(state, state.teamId);
  const rounds = (state.calendar || []).length || 23;
  const goal = sportingGoal(target, Math.max(1, rounds - (state.phase === 'season' ? state.round : 0)));
  const si = fn(commercialMod, 'sponsorIncome');
  const partners = si ? si(state, state.teamId) : 0;
  b.objectives = [
    { id: 'constructors', kind: 'constructors', target, weight: 50 },
    { id: 'sporting', kind: goal.kind, target: goal.target, weight: 20 },
    { id: 'cap', kind: 'cap', target: S.costCap(state.season), weight: 10 },
    { id: 'cash', kind: 'cash', target: 0, weight: 10 },
  ];
  // Partner income only becomes a board target when there is a real portfolio to grow.
  if (partners > 0) b.objectives.push({ id: 'partners', kind: 'partners', target: Math.round(partners * 1.04 / 1e5) * 1e5, weight: 10 });
  if (!keepConfidence || typeof b.confidence !== 'number') b.confidence = 60;
  b.start = b.confidence;
  b.trend = [];
  if (b.status !== 'dismissed') b.status = b.confidence < WARN ? 'warning' : 'ok';   // the status always says what the confidence says
  if (!b.offers) b.offers = [];
  b.base = { wins: 0, podiums: 0, pointsRaces: 0, points: 0, ...teamTotals(state, state.teamId) };   // what the team had when these objectives were set
  return b.objectives;
}

export function initBoard(state) {
  state.board = { objectives: [], confidence: 60, start: 60, status: 'ok', offers: [], trend: [], lastReview: null, since: state.season, grace: 6 };
  setObjectives(state, { keepConfidence: true });
  return state.board;
}

// ---------- progress ----------
function teamTotals(state, teamId) {
  const c = (state.standings && state.standings.constructors && state.standings.constructors[teamId]) || {};
  return { wins: c.wins || 0, podiums: c.podiums || 0, pointsRaces: c.pointsRaces || 0, points: c.points || 0 };
}
const TEXT = {
  constructors: (o) => (o.target <= 1 ? 'Win the constructors championship' : o.target >= 12 ? 'Establish the team on the grid' : `Finish ${S.ordinal(o.target)} or better in the constructors championship`),
  wins: (o) => `Win ${o.target} ${o.target === 1 ? 'race' : 'races'}`,
  podiums: (o) => `Take ${o.target} ${o.target === 1 ? 'podium' : 'podiums'}`,
  pointsRaces: (o) => `Score points in ${o.target} ${o.target === 1 ? 'race' : 'races'}`,
  points: (o) => `Score ${o.target} ${o.target === 1 ? 'point' : 'points'}`,
  cap: () => 'Stay within the cost cap',
  cash: () => 'End the season with a positive cash balance',
  partners: (o) => `Grow partner income to ${S.fmtMoney(o.target)} a year`,
};
// Objectives with live progress: [{ id, kind, text, target, value, progress 0..1, status: 'met'|'onTrack'|'atRisk'|'failed', weight, valueText }]
export function objectives(state) {
  const b = state.board; if (!b || !b.objectives) return [];
  const id = state.teamId; const tot = teamTotals(state, id); const base = b.base || {};
  const over = S.isOffseason(state) || state.round >= (state.calendar || []).length;
  const share = S.seasonProgress(state);
  return b.objectives.map((o) => {
    let value = 0, progress = 0, status = 'onTrack', valueText = '';
    if (o.kind === 'constructors') {
      value = S.constructorsPos(state, id); valueText = S.ordinal(value);
      progress = S.clamp(1 - (value - o.target) / 5, 0, 1);
      status = value <= o.target ? (over ? 'met' : 'onTrack') : over ? 'failed' : 'atRisk';
      if (!state.round && !over) { status = 'onTrack'; progress = 0; valueText = 'Not started'; }
    } else if (o.kind === 'wins' || o.kind === 'podiums' || o.kind === 'pointsRaces' || o.kind === 'points') {
      value = Math.max(0, tot[o.kind] - (base[o.kind] || 0)); valueText = `${value} of ${o.target}`;
      progress = S.clamp(value / o.target, 0, 1);
      status = value >= o.target ? 'met' : over ? 'failed' : progress + 0.12 >= share ? 'onTrack' : 'atRisk';
    } else if (o.kind === 'cap') {
      const lim = o.target + S.capBonus(state, id);      // a one-off allowance moves the line the board judges by
      value = S.capSpend(state, id); valueText = `${S.fmtMoney(value)} of ${S.fmtMoney(lim)}`;
      progress = S.clamp(value / lim, 0, 1);
      status = value > lim ? 'failed' : over ? 'met' : S.capRoom(state, id) < 0 ? 'atRisk' : 'onTrack';
    } else if (o.kind === 'cash') {
      value = S.cash(state, id); valueText = S.fmtMoney(value);
      progress = value >= 0 ? 1 : 0;
      status = value >= 0 ? (over ? 'met' : 'onTrack') : over ? 'failed' : 'atRisk';
    } else if (o.kind === 'partners') {
      const si = fn(commercialMod, 'sponsorIncome'); value = si ? si(state, id) : 0; valueText = `${S.fmtMoney(value)} a year`;
      progress = S.clamp(value / o.target, 0, 1);
      status = value >= o.target ? (over ? 'met' : 'onTrack') : over ? 'failed' : value >= o.target * 0.94 ? 'onTrack' : 'atRisk';
    }
    return { id: o.id, kind: o.kind, text: TEXT[o.kind] ? TEXT[o.kind](o) : o.kind, target: o.kind === 'cap' ? o.target + S.capBonus(state, id) : o.target, value, valueText, progress, status, weight: o.weight };
  });
}

// ---------- confidence ----------
function setConfidence(state, value, why) {
  const b = state.board; const before = b.confidence;
  b.confidence = Math.round(S.clamp(value, 0, 100) * 10) / 10;
  if (b.status === 'dismissed') return;
  if (b.confidence <= 0) return dismiss(state, why);
  b.status = b.confidence < WARN ? 'warning' : 'ok';
  if (b.confidence < 20 && before >= 20) {
    S.inbox(state, { from: 'Board', cat: 'board', title: 'The board is losing patience', decision: true, link: { screen: 'board', params: null },
      body: `Confidence in you has fallen to ${Math.round(b.confidence)} percent. ${why || 'Results have to improve.'} If it reaches zero the board will replace you.` });
  }
}
// Results alone can only cost so much in one season: 35 points from where the year began, or 20 (and never below 20) while the
// goodwill of a recent title lasts. Money trouble and a cost cap breach are not covered by this ({ hard: true }).
const YEAR_FALL = 35, YEAR_FALL_CREDIT = 20;
function yearFloor(b) {
  const start = typeof b.start === 'number' ? b.start : b.confidence;
  return b.credit > 0 ? Math.max(20, start - YEAR_FALL_CREDIT) : Math.max(0, start - YEAR_FALL);
}
export function adjustConfidence(state, delta, why, { hard = false } = {}) {
  const b = state.board;
  if (!b || b.status === 'dismissed' || !delta) return;
  // a new manager gets a few races before the board can act on results
  let floor = b.grace > 0 ? 12 : 0;
  if (delta < 0) { delta /= patience(state); if (!hard) floor = Math.max(floor, yearFloor(b)); }
  const next = b.confidence + delta;
  setConfidence(state, delta < 0 ? Math.max(Math.min(floor, b.confidence), next) : next, why);
}

// After every Grand Prix. rec is the round record written by game.js.
export function onRound(state, rec) {
  const b = state.board; if (!b || b.status === 'dismissed') return;
  if (b.grace > 0) b.grace--;
  const id = state.teamId; const cons = b.objectives.find(o => o.kind === 'constructors');
  const target = cons ? cons.target : 6; const n = S.teamIds(state).length;
  let delta = 0;
  // 1. the weekend itself: best car against where a team with this target should finish
  const race = rec && rec.sessions && rec.sessions.race;
  if (race) {
    const mine = race.classification.filter(r => r.teamId === id);
    const best = Math.min(99, ...mine.filter(r => r.status === 'FIN').map(r => r.pos));
    const expect = target * 2 - 0.5;                       // lead car of the Nth best team
    let gap = best === 99 ? -3 : S.clamp((expect - best) / 2, -4, 4);
    // A team well short of its target in the table, or last when asked only to get off the bottom, earns no credit for a
    // finish outside the points (a midfield team one place short is still judged race by race).
    if (gap > 0 && best > 10 && state.round >= 4) { const miss = S.constructorsPos(state, id) - target; if (miss >= 2 || (miss === 1 && target >= n - 1)) gap = 0; }
    delta += gap * 0.3;
    if (best === 1) delta += target <= 2 ? 0.6 : 2.5;      // a win means more to a team that does not expect one
    else if (best <= 3 && target >= 4) delta += 1;
  }
  // 2. the table, once it means something
  if (state.round >= 4) {
    const pos = S.constructorsPos(state, id);
    // a team asked only to get off the bottom of the table is given more time to do it
    const floor = target >= n - 1 && pos > target;
    delta += floor ? -0.2 : pos > target ? Math.max(-1.6, (target - pos) * 0.4) : Math.min(0.5, (target - pos) * 0.25);   // meeting the target holds confidence, beating it builds it
    if (pos > target && !floor && state.round >= Math.ceil((state.calendar || []).length * 0.6)) delta -= 0.3;
  }
  delta *= 1 + (target <= 3 ? 0.15 : 0) - (target >= 9 ? 0.15 : 0);   // big teams are less patient
  adjustConfidence(state, delta, `The team is ${S.ordinal(S.constructorsPos(state, id))} in the constructors championship against a target of ${S.ordinal(target)}.`);
  b.trend.push(Math.round(b.confidence));
  if (b.trend.length > 30) b.trend.shift();
}

// First of each month: money trouble worries the board.
export function onMonth(state) {
  const b = state.board; if (!b || b.status === 'dismissed') return;
  const c = S.cash(state, state.teamId);
  if (c < 0) adjustConfidence(state, c < -25e6 ? -4 : -2, `The team is ${S.fmtMoney(-c)} overdrawn.`, { hard: true });
}

// ---------- season review ----------
// The word and tone a screen shows for each verdict.
const OUTCOME_LABEL = { delighted: ['Delighted', 'pos'], content: ['Satisfied', 'neutral'], disappointed: ['Disappointed', 'warn'], warning: ['Final warning', 'warn'], dismissed: ['Dismissed', 'neg'] };
const GRADES = [[88, 'A'], [74, 'B'], [58, 'C'], [42, 'D'], [26, 'E'], [-1, 'F']];
// The board's verdict on the season so far. Pure: nothing changes until applyReview.
export function boardReview(state) {
  const b = state.board; if (!b) return null;
  const list = objectives(state); const id = state.teamId;
  const cons = list.find(o => o.kind === 'constructors');
  const pos = S.constructorsPos(state, id); const target = cons ? cons.target : pos;
  let score = 0, weight = 0, delta = 0, hard = 0;   // hard: the part that is about money and the rules, not results
  for (const o of list) {
    weight += o.weight;
    if (o.kind === 'constructors') {
      const miss = pos - target;
      score += o.weight * (pos === 1 || miss < 0 ? 1 : miss === 0 ? 0.9 : miss === 1 ? 0.4 : miss === 2 ? 0.15 : 0);
      delta += miss <= -3 ? 18 : miss === -2 ? 14 : miss === -1 ? 10 : miss === 0 ? (pos === 1 ? 10 : 4) : miss === 1 ? -8 : miss === 2 ? -16 : -26;
      const floor = miss === 1 && target >= S.teamIds(state).length - 1;   // last when asked for second to last
      if (floor) delta += 3;
      if (miss > 0) delta -= (floor ? 3 : 6) * (b.missed || 0);   // patience runs out when the target is missed year after year
    } else {
      const ok = o.status === 'met' || o.status === 'onTrack';
      score += o.weight * (ok ? 1 : o.progress * 0.7);
      // staying inside the cap and in the black is expected, not rewarded
      // a breach of the cap is judged by its size: under 1 percent, under 5 percent (the FIA's minor breach), or more
      if (o.kind === 'cap') { const pct = o.target ? 100 * (o.value - o.target) / o.target : 0; hard += ok ? 0 : pct < 1 ? -6 : pct < 5 ? -12 : -18; }
      else if (o.kind === 'cash') hard += ok ? 0 : -8;
      else delta += o.kind === 'partners' ? (ok ? 2 : -3) : (ok ? 4 : -5 * (1 - o.progress));
    }
  }
  const pct = weight ? Math.round(100 * score / weight) : 50;
  let grade = GRADES.find(g => pct >= g[0])[1];
  // the top grade is for a title or for beating the target, not for simply meeting it
  if (grade === 'A' && pos !== 1 && pos >= target) grade = 'B';
  // a manager's first season with a team can end in a warning, not in dismissal
  const first = b.since === state.season && b.confidence > 0;
  const start = typeof b.start === 'number' ? b.start : b.confidence;
  let soft = b.confidence + delta;
  // A season that won the title or beat the target never ends with less confidence than it began with, and one that met the target holds it.
  if (pos === 1) soft = Math.max(soft, start + 10, 80);
  else if (pos < target) soft = Math.max(soft, start + 5);
  else if (pos === target) soft = Math.max(soft, start - 5);
  // Results alone cannot cost more than the yearly limit (see yearFloor).
  soft = Math.max(soft, Math.min(yearFloor(b), b.confidence));
  const after = S.clamp(soft + hard, first ? 15 : b.credit > 0 ? 10 : 0, 100);
  delta = after - b.confidence;
  // The verdict comes from the same place as the grade and the confidence: a missed target or a poor grade is never "satisfied".
  const outcome = after <= 0 ? 'dismissed' : after < 30 ? 'warning' : (pos === 1 || pos < target) && pct >= 74 && (after >= 75 || (pos === 1 && after >= 50)) ? 'delighted'
    : pos > target || grade > 'C' ? 'disappointed' : 'content';
  const name = nameOf(state, id);
  const line = {
    dismissed: `The board of ${name} has decided to make a change. Your time as ${postTitle(state)} ends here.`,
    warning: `The board of ${name} expected more. You keep the job, but next season has to be better.`,
    disappointed: `The board of ${name} is disappointed with the season. It still backs you, and it expects better next year.`,
    content: `The board of ${name} is satisfied with the season and backs you for the next one.`,
    delighted: `The board of ${name} is delighted. You have its full backing and a stronger hand in next season's budget.`,
  }[outcome];
  return { season: state.season, teamId: id, pos, target, grade, score: pct, delta: Math.round(delta), before: Math.round(b.confidence), after: Math.round(after), outcome,
    label: OUTCOME_LABEL[outcome][0], tone: OUTCOME_LABEL[outcome][1], text: line, objectives: list };
}

// Called by game.endSeason: the verdict takes effect. Returns the review.
export function applyReview(state) {
  const b = state.board; if (!b || b.status === 'dismissed') return b ? b.lastReview : null;
  const r = boardReview(state);
  // the figures are those of the day of the review; money moves on afterwards, so the cash line carries its date
  b.lastReview = { season: r.season, date: state.date, teamId: r.teamId, pos: r.pos, target: r.target, grade: r.grade, score: r.score, delta: r.delta, before: r.before, after: r.after, outcome: r.outcome,
    label: r.label, tone: r.tone, text: r.text,
    objectives: r.objectives.map(o => ({ text: o.text, valueText: o.kind === 'cash' ? `${o.valueText} on ${S.fmtDate(state.date, { year: false })}` : o.valueText, status: o.status })) };
  // manager reputation: what the rest of the paddock makes of the job done
  const m = state.manager; m.rep = S.clamp((m.rep == null ? 50 : m.rep) + (r.target - r.pos) * 5 + (r.pos === 1 ? 10 : 0) + (r.grade === 'A' ? 4 : 0), 5, 100);
  b.grace = 0;
  b.missed = r.pos > r.target ? (b.missed || 0) + 1 : 0;
  // goodwill: a title (constructors', or the drivers' title for one of the team's drivers) banks a year of protection, up to two
  const champ = S.driversOrder(state)[0];
  const title = r.pos === 1 || !!(champ && champ.team === state.teamId && (champ.points || 0) > 0);
  b.credit = title ? Math.min(2, (b.credit || 0) + 1) : Math.max(0, (b.credit || 0) - 1);
  setConfidence(state, r.after, r.text);
  if (b.status !== 'dismissed') {
    S.inbox(state, { from: 'Board', cat: 'board', title: `Season review: grade ${r.grade}`, body: r.text, decision: true, link: { screen: 'board', params: null } });
    approach(state, r);
  }
  return b.lastReview;
}

// ---------- dismissal and job offers ----------
function interest(state, teamId) {
  // how a team sees the manager: reputation against the stature of the seat
  const rep = state.manager.rep == null ? 50 : state.manager.rep;
  return rep - S.prestige(state, teamId) * 0.75 + 12;
}
function dismiss(state, why) {
  const b = state.board; const id = state.teamId;
  b.status = 'dismissed'; b.confidence = 0;
  // why it happened, on the day it happened: last season's review can say something quite different by now
  const lead = `The board of ${nameOf(state, id)} has decided to make a change.`;
  b.dismissal = { date: state.date, season: state.season, text: why && why.startsWith(lead) ? why : `${lead} ${why || 'It has lost confidence in the direction of the team.'}` };
  const m = state.manager; m.rep = S.clamp((m.rep == null ? 50 : m.rep) - 8, 5, 100);
  const others = S.teamIds(state).filter(t => t !== id);
  // Teams of lower standing than the one that let the manager go. There is always at least one way back in.
  const mine = S.prestige(state, id);
  let pool = others.filter(t => S.prestige(state, t) < mine - 4).sort((a, c) => interest(state, c) - interest(state, a));
  if (!pool.length) pool = others.slice().sort((a, c) => S.prestige(state, a) - S.prestige(state, c));
  const picks = pool.filter(t => interest(state, t) > 0).slice(0, 3);
  if (!picks.length) picks.push(pool.slice().sort((a, c) => S.prestige(state, a) - S.prestige(state, c))[0]);
  b.offers = picks.map(t => ({ teamId: t, reason: 'dismissed', date: state.date }));
  S.inbox(state, { from: 'Board', cat: 'board', title: `${nameOf(state, id)} has dismissed you`, decision: true, link: { screen: 'board', params: null },
    body: `${why || 'The board has lost confidence.'} ${picks.length === 1 ? `${nameOf(state, picks[0])} has been in touch about running the team.` : `${picks.map(t => nameOf(state, t)).join(', ').replace(/, ([^,]*)$/, ' and $1')} have been in touch about running their teams.`}` });
  S.log(state, `${nameOf(state, id)} parts company with ${m.name}, its ${postTitle(state)}`);
}
// After a strong season a bigger team whose own year went badly may come calling.
function approach(state, review) {
  const b = state.board; const id = state.teamId;
  if (review.pos > review.target || review.grade > 'B') return;
  const mine = S.prestige(state, id);
  const cands = S.teamIds(state).filter((t) => {
    if (t === id || S.prestige(state, t) < mine + 6) return false;
    const their = S.constructorsPos(state, t); const want = expectation(state, t);
    return their - want >= 2 && interest(state, t) > 0;
  }).sort((a, c) => S.prestige(state, c) - S.prestige(state, a)).slice(0, 2);
  if (!cands.length) return;
  b.offers = cands.map(t => ({ teamId: t, reason: 'approach', date: state.date }));
  S.inbox(state, { from: 'Paddock', cat: 'board', title: `${cands.map(t => nameOf(state, t)).join(' and ')} would like to talk`, decision: true, link: { screen: 'board', params: null },
    body: `Your season has been noticed. ${cands.length === 1 ? 'The team wants you to run it' : 'Both teams want you to run them'} next season. The offer stands until the new season starts.` });
}
// reason is a line a screen can print; kind keeps the code ('dismissed' | 'approach').
export const jobOffers = (state) => ((state.board && state.board.offers) || []).map((o) => {
  const pos = S.constructorsPos(state, o.teamId); const target = expectation(state, o.teamId);
  const reason = o.reason === 'approach' ? `Wants you to run the team in ${state.season + 1}` : S.isOffseason(state) ? `Needs someone to run the team in ${state.season + 1}` : 'Needs someone to run the team now';
  return { ...o, kind: o.reason, reason, name: state.teams[o.teamId].name, short: state.teams[o.teamId].short,
    prestige: S.prestige(state, o.teamId), pos, target, cash: S.cash(state, o.teamId) };
});
export function declineOffers(state) {
  const b = state.board; if (!b) return false;
  if (b.status === 'dismissed') return false;   // a dismissed manager needs a team to carry on
  b.offers = [];
  return true;
}
// Moves the manager to another team. game.acceptOffer wraps this and tells the departments.
// opts.founded: the manager entered this team (game.foundTeam); the welcome says so.
export function acceptOffer(state, teamId, opts = null) {
  const b = state.board; const offer = b && b.offers.find(o => o.teamId === teamId);
  if (!offer) return { ok: false, reason: 'That team has not made an offer.' };
  const from = state.teamId; const m = state.manager;
  const cur = (m.teamHistory || (m.teamHistory = []))[m.teamHistory.length - 1];
  if (cur && cur.to == null) { cur.to = state.season; cur.left = offer.reason === 'dismissed' ? 'dismissed' : 'moved'; }
  m.teamHistory.push({ teamId, from: state.season, date: state.date });
  if (state.teams[from]) state.teams[from].isPlayer = false;
  state.teamId = teamId; state.teams[teamId].isPlayer = true;
  // The last review belongs to the team that gave it, so the new board starts with a clean sheet. In the off-season the finished year
  // is not the new team's to answer for: objectives come with the new season, which is also the first one the board judges.
  const winter = S.isOffseason(state);
  state.board = { objectives: [], confidence: 60, start: 60, status: 'ok', offers: [], trend: [], lastReview: null,
    since: winter ? state.season + 1 : state.season, grace: 6 };
  if (!winter) setObjectives(state, { keepConfidence: true });
  // taking the job answers what the old board and the callers had sent
  const title = postTitle(state);   // the post chosen on accepting (game.acceptOffer sets it before this call)
  for (const msg of state.inbox || []) if (msg.cat === 'board' && msg.decision && !msg.read) msg.read = true;
  S.inbox(state, { from: 'Board', cat: 'board', title: `Welcome to ${state.teams[teamId].name}`, decision: true, link: { screen: 'board', params: null },
    body: opts && opts.founded ? (winter ? `You are ${title} of the team you entered. The owners set their objectives when the ${state.season + 1} season starts. For a first year they ask for a team that is established on the grid.`
        : `You are ${title} of the team you entered. The owners have set their objectives for ${state.season}. ${objectives(state).slice(0, 2).map(o => o.text).join('. ')}.`)
      : winter ? `You are the new ${title}. The board sets its objectives when the ${state.season + 1} season starts. It expects ${S.ordinal(expectation(state, teamId))} or better in the constructors championship.`
      : `You are the new ${title}. The board has set its objectives for ${state.season}. ${objectives(state).slice(0, 2).map(o => o.text).join('. ')}.` });
  S.log(state, `${state.teams[teamId].short || state.teams[teamId].name} names ${m.name} as ${title}`);
  return { ok: true, from, to: teamId };
}

// New season: confidence settles back towards neutral, open approaches lapse, new targets are set.
export function onNewSeason(state) {
  const b = state.board; if (!b || b.status === 'dismissed') return;
  // Last year only counts for so much, so confidence settles back towards neutral. After two seasons in a row below the target
  // the board stops giving that benefit of the doubt: a low confidence is carried into the new season in full.
  const settled = Math.round(b.confidence * 0.7 + 58 * 0.3);
  b.confidence = (b.missed || 0) >= 2 && settled > b.confidence ? Math.round(b.confidence) : settled;
  b.offers = [];
  setObjectives(state, { keepConfidence: true });
}
