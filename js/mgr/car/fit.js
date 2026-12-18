// Track fit (update 16): how each circuit of the calendar suits a car, and what a development project does about it.
// Pure logic, Node safe. Owner: fm_car_dept.
//
// Every second in here comes from the race model's own function (js/sim.js trackFit, trackFitGrid, teamForm): this file never
// repeats a formula of the sim, it only compares, ranks and puts the answers into words. So the screens cannot drift from the
// races. All figures are for the car alone and are estimates: the drivers, the set-up and the day come on top.
//
//   trackFits(state, teamId)                 -> { [circuitId]: fit } for every round of the calendar
//   trackFit(state, teamId, roundOrCircuit)  -> fit | null
//   fitView(state, teamId)                   -> the whole Track fit view (character, rounds, best and worst, coming rounds)
//   projectFit(state, teamId, spec, opts)    -> what one development project does circuit by circuit
import * as SIM from '../../sim.js';
import * as S from '../services.js';
import { gridPerf, partById } from './model.js';
import { forecast } from './dev.js';

// A circuit is Strong or Weak for a car from this many seconds a lap away from the car's own season average.
export const FIT_BAND = 0.03;
// What counts as a power circuit, a downforce circuit and a circuit that is hard on tyres (the sim's own circuit numbers).
export const TRAIT = { power: 0.3, downforce: -0.3, tyre: 1.1, easy: 0.85 };
const LOOK_AHEAD = 7;

const r3 = (x) => Math.round(x * 1000) / 1000;
const r1 = (x) => Math.round(x * 10) / 10;
const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve'];
const word = (n) => WORDS[n] || String(n);
const lc = (s) => String(s).charAt(0).toLowerCase() + String(s).slice(1);
const list = (a) => (a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}` : a[0] || '');
const secText = (v) => `${Math.abs(v).toFixed(2)} s`;
const fineText = (v) => `${Math.abs(v).toFixed(Math.abs(v) < 0.0995 ? 3 : 2)} s`;   // small gains to the thousandth
const sgn = (v, d = 2) => `${v < 0 ? '-' : '+'}${Math.abs(v).toFixed(d)}`;

// The cars as the race will see them: car numbers from the model, and the difficulty setting on the rivals' pace (js/mgr/game.js entries).
// The cars that race this season, and the player's own car even before its first season (an estimate against this year's grid).
function raceGrid(state) {
  const g = gridPerf(state); const out = {};
  const diff = ((state.settings && state.settings.difficulty != null ? state.settings.difficulty : 50) - 50) * 0.04;
  for (const id in g) { if (!state.teams[id] || !state.teams[id].car || !(S.onGrid(state, id) || S.isPlayer(state, id))) continue; out[id] = { ...g[id], pace: g[id].pace + (S.isPlayer(state, id) ? 0 : diff) }; }
  return out;
}

// One pass per state and day: every circuit of the calendar for every car. Recomputed when a car or the calendar changes.
const cache = new WeakMap();
function base(state) {
  const grid = raceGrid(state); const cal = state.calendar || [];
  const key = `${state.date}|${state.round}|${cal.map((c) => c.circuit).join(',')}|${JSON.stringify(grid)}`;
  const hit = cache.get(state); if (hit && hit.key === key) return hit;
  const ids = Object.keys(grid); const circuits = {};
  for (const c of cal) {
    if (circuits[c.circuit]) continue;
    const rows = SIM.trackFitGrid(grid, c.circuit); const by = {}; for (const r of rows) by[r.teamId] = r;
    circuits[c.circuit] = { rows, by, ch: SIM.circuitCharacter(c.circuit) };
  }
  // each car's own average over the calendar, per term and in total (a circuit used twice counts twice)
  const mean = {};
  for (const id of ids) {
    const m = { total: 0, by: {} }; for (const t of SIM.FIT_TERMS) m.by[t.id] = 0;
    for (const c of cal) { const r = circuits[c.circuit].by[id]; m.total += r.fit / cal.length; for (const t of SIM.FIT_TERMS) m.by[t.id] += (r.by[t.id] || 0) / cal.length; }
    mean[id] = m;
  }
  const out = { key, grid, ids, circuits, mean, fits: {} };
  cache.set(state, out);
  return out;
}

const TERM_LABEL = { straights: 'Straights and corners', tyres: 'Tyres' };
const termLabel = (t) => TERM_LABEL[t.id] || t.label;

// The reason in a few words: the largest cause, read against what the circuit is.
function reasonOf(level, parts, ch) {
  if (level === 'level') return 'Nothing here helps or hurts much';
  const good = level === 'strong'; const dir = good ? 1 : -1;
  const main = parts.slice().sort((a, b) => b.sec * dir - a.sec * dir)[0];
  if (main && main.id === 'straights') {
    if (ch.power > 0) return good ? 'Long straights suit the car' : 'Short of top speed here';
    if (ch.power < 0) return good ? 'Slow corners suit the car' : 'Short of downforce here';
    return good ? 'The layout suits the car' : 'The layout does not suit the car';
  }
  if (main && main.id === 'tyres') {
    if (ch.tyre >= 1) return good ? 'Looks after its tyres here' : 'Hard on its tyres here';
    return good ? 'Low tyre wear suits the car' : 'Its tyre care counts for little here';
  }
  return good ? 'The circuit suits the car' : 'The circuit does not suit the car';
}

function makeFit(state, b, teamId, entry) {
  const c = b.circuits[entry.circuit]; const row = c.by[teamId]; const m = b.mean[teamId];
  const delta = r3(row.fit - m.total);
  const parts = SIM.FIT_TERMS.map((t) => ({ id: t.id, label: termLabel(t), sec: r3((row.by[t.id] || 0) - m.by[t.id]) }));
  const level = delta >= FIT_BAND ? 'strong' : delta <= -FIT_BAND ? 'weak' : 'level';
  return {
    circuit: entry.circuit, round: entry.round, level, label: level === 'strong' ? 'Strong' : level === 'weak' ? 'Weak' : 'Level', tone: level === 'strong' ? 'pos' : level === 'weak' ? 'neg' : 'neutral',
    reason: reasonOf(level, parts, c.ch), delta,
    deltaText: Math.abs(delta) < 0.005 ? 'Level with your average' : `${secText(delta)} a lap ${delta > 0 ? 'faster' : 'slower'}`,
    rank: row.rank, of: c.rows.length, gap: r3(row.gap), parts, est: true,
    nav: { screen: 'development', params: { tab: 'fit', circuit: entry.circuit } },
  };
}

/** Every circuit of the calendar for one team: { [circuitId]: fit }. An empty object when the team has no car. */
export function trackFits(state, teamId) {
  if (!state || !state.teams || !state.teams[teamId] || !state.teams[teamId].car || !(state.calendar || []).length) return {};
  const b = base(state); if (!b.mean[teamId]) return {};
  if (b.fits[teamId]) return b.fits[teamId];
  const out = {};
  for (const entry of state.calendar) if (!out[entry.circuit]) out[entry.circuit] = makeFit(state, b, teamId, entry);
  b.fits[teamId] = out;
  return out;
}

const entryOf = (state, x) => (state.calendar || []).find((c) => (typeof x === 'number' ? c.round === x : c.circuit === x || c.id === x || String(c.round) === String(x))) || null;

/** The fit of one team at a round (number) or a circuit (id): see the top of the file. null when there is nothing to say. */
export function trackFit(state, teamId, roundOrCircuitId) {
  if (!state || roundOrCircuitId == null) return null;
  const entry = entryOf(state, roundOrCircuitId); if (!entry) return null;
  return trackFits(state, teamId)[entry.circuit] || null;
}

// ---------- the car's character ----------
const CHAR = [
  { key: 'aero', label: 'Downforce' }, { key: 'power', label: 'Straight line' }, { key: 'tyreWear', label: 'Tyre care' }, { key: 'reliability', label: 'Reliability' },
];
const against = (d) => (d >= 4 ? 'well above' : d >= 1.5 ? 'above' : d > -1.5 ? 'level with' : d > -4 ? 'below' : 'well below');
function character(b, teamId) {
  const ids = b.ids; const mine = b.grid[teamId];
  const rows = CHAR.map(({ key, label }) => {
    const vals = ids.map((id) => b.grid[id][key]); const avg = vals.reduce((a, v) => a + v, 0) / vals.length;
    const diff = mine[key] - avg;
    return { key, label, value: r1(mine[key]), avg: r1(avg), best: r1(Math.max(...vals)), diff: r1(diff), rank: 1 + vals.filter((v) => v > mine[key] + 1e-9).length, of: ids.length, word: against(diff),
      text: `${sgn(diff, 1)} against the grid average` };
  });
  // the balance the race model reads: power against downforce, against the same for the average car
  const bal = (id) => b.grid[id].power - b.grid[id].aero;
  const lean = bal(teamId) - ids.reduce((a, id) => a + bal(id), 0) / ids.length;
  const tyre = rows[2].diff; const rel = rows[3].diff;
  const kind = lean >= 2 ? 'A straight-line car' : lean <= -2 ? 'A downforce car' : 'A balanced car';
  const why = Math.abs(lean) < 0.05 ? 'its power and downforce sit where the average car has them'
    : `${Math.abs(lean).toFixed(1)} points more ${lean > 0 ? 'toward top speed' : 'toward downforce'} than the average car`;
  const tyres = tyre >= 1.5 ? 'It is kind to its tyres' : tyre <= -1.5 ? 'It is hard on its tyres' : 'It is average on its tyres';
  const rely = rel >= 1.5 ? 'more reliable than most' : rel <= -1.5 ? 'less reliable than most' : 'about as reliable as most';
  return { kind, lean: r1(lean), rows, text: `${kind}: ${why}. ${tyres} and ${rely}.`, detail: `${why.charAt(0).toUpperCase() + why.slice(1)}. ${tyres} and ${rely}.` };
}

// ---------- the calendar ----------
function traitsOf(ch) {
  const out = [];
  if (ch.power >= TRAIT.power) out.push({ id: 'power', label: 'Power circuit' });
  else if (ch.power <= TRAIT.downforce) out.push({ id: 'downforce', label: 'Downforce circuit' });
  else out.push({ id: 'mixed', label: 'Mixed layout' });
  if (ch.tyre >= TRAIT.tyre) out.push({ id: 'tyre', label: 'hard on tyres' });
  else if (ch.tyre <= TRAIT.easy) out.push({ id: 'easy', label: 'easy on tyres' });
  return out;
}
const recOf = (state, round) => ((state.results && state.results[state.season]) || []).find((r) => r && r.round === round) || null;
const rowsOf = (rec, key) => { const s = rec && rec.sessions && rec.sessions[key]; return s && Array.isArray(s.classification) ? s.classification : null; };
// Place among the teams in a session, by each team's best car.
function teamRank(rows, teamId) {
  if (!rows) return null;
  const bestOf = {}; for (const r of rows) if (r.teamId && (bestOf[r.teamId] == null || r.pos < bestOf[r.teamId])) bestOf[r.teamId] = r.pos;
  if (bestOf[teamId] == null) return null;
  return 1 + Object.values(bestOf).filter((p) => p < bestOf[teamId]).length;
}
// What happened at a round already run: the team's places, and the part of that weekend's form that belonged to the car
// (the exact figure the sim applied, from the weekend's seed; nothing is drawn here).
function actualOf(state, b, teamId, entry) {
  const rec = recOf(state, entry.round); const q = rowsOf(rec, 'quali'); const r = rowsOf(rec, 'race');
  if (!q && !r) return null;
  const own = (rows) => (rows || []).filter((x) => x.teamId === teamId).sort((x, y) => x.pos - y.pos).map((x) => ({ driverId: x.driverId, pos: x.pos, out: x.status != null && x.status !== 'FIN' }));
  let form = null, formRank = null;
  try {
    const seed = S.seedFor(state, 'weekend', state.season, entry.round); const lap = b.circuits[entry.circuit].ch.lap;
    const f = {}; let mean = 0; for (const id of b.ids) { f[id] = SIM.teamForm(seed, id); mean += f[id] / b.ids.length; }
    form = r3(-(f[teamId] - mean) * lap);
    const c = b.circuits[entry.circuit]; const gap = (id) => c.by[id].gap + (f[id] - mean) * lap;
    formRank = 1 + b.ids.filter((id) => gap(id) < gap(teamId) - 1e-9).length;
  } catch (e) { form = null; formRank = null; }
  return { quali: own(q), race: own(r), qualiRank: teamRank(q, teamId), raceRank: teamRank(r, teamId), form, formRank };
}

// "Five of the next seven circuits reward top speed."
const cap = (t) => String(t).charAt(0).toUpperCase() + String(t).slice(1);
function comingText(rows, lead) {
  const n = rows.length; if (!n) return null;
  const count = (id) => rows.filter((r) => r.traits.some((t) => t.id === id)).length;
  const group = n === 1 ? `${lead} circuit` : `${lead} ${lc(word(n))} circuits`;
  const items = [[count('power'), 'reward top speed', 'rewards top speed'], [count('downforce'), 'reward downforce', 'rewards downforce'], [count('tyre'), 'are hard on tyres', 'is hard on tyres']].filter((x) => x[0]);
  if (!items.length) return `${cap(group)} ${n === 1 ? 'asks' : 'ask'} for a bit of everything.`;
  if (n === 1) return `${cap(group)} ${list(items.map((x) => x[2]))}.`;
  if (items.length === 1) { const [c, many, one] = items[0]; return `${c === n ? 'All' : word(c)} of ${group} ${c === 1 ? one : many}.`; }
  return `Of ${group}, ${list(items.map((x) => `${lc(word(x[0]))} ${x[0] === 1 ? x[2] : x[1]}`))}.`;
}

/**
 * The Track fit view of one team. -> null | {
 *   teamId, est: true, band (seconds from the average that make a circuit Strong or Weak), spread (best minus worst, seconds a lap),
 *   character: { kind, lean, text, rows: [{ key, label, value, avg, best, diff, rank, of, word, text }] },
 *   terms: [{ id, label }],
 *   rounds: [{ round, circuit, name, cc, date, sprint, status: 'run' | 'now' | 'coming', fit, lap, traits: [{ id, label }], power, tyre,
 *              actual: null | { quali: [{ driverId, pos }], race: [{ driverId, pos, out }], qualiRank, raceRank, form, formRank } }],
 *   best: [round rows], worst: [round rows], next: round row | null,
 *   coming: { n, rounds, text, sec, parts: [{ id, label, sec }], advice },
 *   note }
 */
export function fitView(state, teamId) {
  const fits = trackFits(state, teamId); if (!Object.keys(fits).length) return null;
  const b = base(state); const wk = state.weekend ? state.weekend.round : null;
  const rounds = state.calendar.map((entry) => {
    const ch = b.circuits[entry.circuit].ch; const fit = { ...fits[entry.circuit], round: entry.round };
    const run = !!(recOf(state, entry.round) && rowsOf(recOf(state, entry.round), 'race')) || (entry.round <= (state.round || 0) && entry.round !== wk);
    const status = entry.round === wk ? 'now' : run ? 'run' : 'coming';
    return { round: entry.round, circuit: entry.circuit, name: entry.name, cc: entry.cc, date: entry.date, sprint: !!entry.sprint, status, fit, lap: ch.lap,
      traits: traitsOf(ch), power: ch.power, tyre: ch.tyre, actual: status === 'run' ? actualOf(state, b, teamId, entry) : null };
  });
  const sorted = rounds.slice().sort((x, y) => y.fit.delta - x.fit.delta || x.round - y.round);
  const spread = sorted.length ? r3(sorted[0].fit.delta - sorted[sorted.length - 1].fit.delta) : 0;
  const flat = spread < 0.01;
  const todo = rounds.filter((r) => r.status !== 'run'); const ahead = todo.slice(0, LOOK_AHEAD);
  const parts = SIM.FIT_TERMS.map((t) => ({ id: t.id, label: termLabel(t), sec: r3(ahead.reduce((a, r) => a + (r.fit.parts.find((p) => p.id === t.id) || { sec: 0 }).sec, 0) / Math.max(1, ahead.length)) }));
  const sec = r3(ahead.reduce((a, r) => a + r.fit.delta, 0) / Math.max(1, ahead.length));
  const lead = ahead.length === todo.length ? 'the last' : 'the next';
  let advice = null;
  if (ahead.length) {
    const worst = parts.slice().sort((x, y) => x.sec - y.sec)[0]; const pw = ahead.filter((r) => r.power >= TRAIT.power).length, df = ahead.filter((r) => r.power <= TRAIT.downforce).length;
    if (worst && worst.sec <= -0.01) advice = worst.id === 'tyres' ? `Tyres cost you about ${secText(worst.sec)} a lap over these rounds against your average. Tyre care work pays most here.`
      : worst.id === 'straights' ? `The layouts cost you about ${secText(worst.sec)} a lap over these rounds against your average. ${pw >= df ? 'Low drag and power' : 'Downforce'} work pays most here.` : null;
    else if (sec >= 0.01) advice = `These rounds suit the car by about ${secText(sec)} a lap against your average.`;
    else advice = 'These rounds are close to your average. Develop for outright pace.';
  }
  return {
    teamId, est: true, band: FIT_BAND, spread, flat, character: character(b, teamId), terms: SIM.FIT_TERMS.map((t) => ({ id: t.id, label: termLabel(t) })),
    rounds, best: flat ? [] : sorted.slice(0, 3), worst: flat ? [] : sorted.slice(-3).reverse(), next: todo[0] || null,
    coming: { n: ahead.length, left: todo.length, rounds: ahead.map((r) => r.round), text: comingText(ahead, lead), sec, parts, advice },
    note: 'An estimate for the car alone, as it is today. Drivers, set-up and the day still move results, often by more than this.',
  };
}

// ---------- what a project does, circuit by circuit ----------
const perfPlus = (p, d) => ({ ...p, pace: p.pace + (d.pace || 0), aero: p.aero + (d.aero || 0), power: p.power + (d.power || 0), tyreWear: p.tyreWear + (d.tyreWear || 0) });
// Seconds a lap a change of the car is worth at one circuit: the pace it adds (the same share of a lap everywhere) and what the
// change of character does there. Both from the sim, against the same grid before and after.
function gainAt(b, teamId, circuit, d) {
  const lap = b.circuits[circuit].ch.lap; const p0 = b.grid[teamId];
  const f0 = SIM.trackFit(p0, circuit, { grid: b.grid }); const f1 = SIM.trackFit(perfPlus(p0, d), circuit, { grid: b.grid });
  const pace = (d.pace || 0) * SIM.MODEL.CAR_K * lap; const by = {};
  for (const t of SIM.FIT_TERMS) by[t.id] = (f1.by[t.id] || 0) - (f0.by[t.id] || 0);
  return { pace, fit: f1.total - f0.total, by, sec: pace + f1.total - f0.total };
}

/**
 * What a development project is worth circuit by circuit. spec as for forecast (upgrade or research on a part); opts.f is a
 * forecast already made for it. -> null (reliability and chassis work: the same at every circuit) | {
 *   est: true, focus, label, mean (seconds a lap over the calendar), same (true when no circuit differs by 0.005 s),
 *   rows: [{ round, circuit, name, status, counts (true when the part is on the car by then), sec, extra (sec against the mean) }],
 *   best: [rows], least: [rows],
 *   balance: { lean, to, move, tyre, text },
 *   scope: { kind: 'rounds' | 'season', n, text }, sec (seconds a lap over the scope),
 *   coming: text | null, options: [{ focus, label, sec, chosen }], advice: text | null }
 */
export function projectFit(state, teamId, spec, opts = {}) {
  if (!spec || spec.kind === 'reliability' || spec.kind === 'chassis' || spec.kind === 'bspec') return null;
  if (!Object.keys(trackFits(state, teamId)).length) return null;
  const f = opts.f || forecast(state, teamId, spec); if (!f || !f.car) return null;
  const b = base(state); const view = fitView(state, teamId); const d = f.car;
  const research = f.kind === 'research';
  const rows = view.rounds.map((r) => {
    const g = gainAt(b, teamId, r.circuit, d);
    return { round: r.round, circuit: r.circuit, name: r.name, status: r.status, counts: research || (r.status !== 'run' && f.ready != null && r.date > f.ready), sec: r3(g.sec), by: g.by };
  });
  const mean = rows.reduce((a, r) => a + r.sec, 0) / Math.max(1, rows.length);
  for (const r of rows) r.extra = r3(r.sec - mean);
  const sorted = rows.slice().sort((x, y) => y.sec - x.sec || x.round - y.round);
  const same = sorted.length < 2 || sorted[0].sec - sorted[sorted.length - 1].sec < 0.005;
  // where the car's balance goes
  const ch = view.character; const move = (d.power || 0) - (d.aero || 0); const to = r1(ch.lean + move);
  const side = (v) => (Math.abs(v) < 0.05 ? 'level with the average car' : `${Math.abs(v).toFixed(1)} ${v > 0 ? 'toward top speed' : 'toward downforce'}`);
  const balBits = [];
  if (Math.abs(move) >= 0.05) balBits.push(`Moves the balance ${Math.abs(move).toFixed(1)} points ${move > 0 ? 'toward top speed' : 'toward downforce'}: from ${side(ch.lean)} to ${side(to)}`);
  else balBits.push('Leaves the balance between power and downforce where it is');
  if ((d.tyreWear || 0) >= 0.05) balBits.push(`tyre care ${sgn(d.tyreWear, 1)}`);
  const balance = { lean: ch.lean, to, move: r1(move), tyre: r1(d.tyreWear || 0), text: `${balBits.join(', ')}.` };
  // the rounds it will race in: this season after delivery, or a whole season for next year's car and for parts that arrive too late
  const live = rows.filter((r) => r.counts && !research); const useSeason = research || !live.length;
  const pool = useSeason ? rows : live.slice(0, LOOK_AHEAD);
  const avg = (list, pick) => list.reduce((a, r) => a + pick(r), 0) / Math.max(1, list.length);
  const scope = { kind: useSeason ? 'season' : 'rounds', n: pool.length,
    text: research ? `over a season on these ${pool.length} circuits` : useSeason ? 'over a full season: it is ready after the last race' : pool.length === live.length ? `over the ${pool.length === 1 ? 'last round' : `last ${lc(word(pool.length))} rounds`} it will race` : `over its first ${lc(word(pool.length))} rounds` };
  const circuits = pool.map((r) => r.circuit);
  const viewRows = pool.map((r) => view.rounds.find((x) => x.round === r.round));
  // the same part with each focus it can have, over the same rounds
  const part = partById[spec.part] || null; const focuses = (part && part.focus) || [];
  const options = focuses.map((F) => {
    const ff = F.id === f.focus ? f : forecast(state, teamId, { ...spec, focus: F.id });
    const s = ff && ff.car ? avg(circuits, (c) => gainAt(b, teamId, c, ff.car).sec) : 0;
    return { focus: F.id, label: F.label, sec: r3(s), chosen: F.id === f.focus };
  });
  const mine = options.find((o) => o.chosen) || null; const alt = options.filter((o) => !o.chosen).sort((x, y) => y.sec - x.sec)[0] || null;
  let advice = null;
  if (mine && alt) {
    const diff = alt.sec - mine.sec; const edge = Math.max(0.002, 0.15 * Math.max(Math.abs(alt.sec), Math.abs(mine.sec)));   // a sixth more counts as a difference
    advice = diff >= edge ? `${alt.label} is worth more ${scope.text}: about ${fineText(alt.sec)} a lap against ${fineText(mine.sec)}.`
      : diff <= -edge ? `The better focus ${scope.text}: about ${fineText(mine.sec)} a lap against ${fineText(alt.sec)} for ${lc(alt.label)}.`
      : `Little to choose between this and ${lc(alt.label)} ${scope.text}: about ${fineText((mine.sec + alt.sec) / 2)} a lap each.`;
  }
  return {
    est: true, focus: f.focus, mean: r3(mean), same, rows, best: same ? [] : sorted.slice(0, 3), least: same ? [] : sorted.slice(-3).reverse(), balance,
    scope, sec: r3(avg(pool, (r) => r.sec)), coming: useSeason ? null : comingText(viewRows, pool.length === live.length ? 'the last' : 'its first'), options, advice,
    note: 'Estimate for the car alone. Drivers, set-up and the day still move results.',
  };
}
