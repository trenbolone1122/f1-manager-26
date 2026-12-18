// F1 Manager 26: widgets shared by the shell screens (fm_shell_builder). Built on the kit; other screens may import them too.
//   circuitMap(circuitId, { sectors })      SVG outline of the real circuit, drawn when the geometry has loaded
//   circuitFacts(circuitId) -> Promise      { name, city, country, lengthM, laps, corners, lapRecord, direction }
//   forecastStrip(weather)                  the session forecast as eight blocks (bar height is the chance of rain, strength of colour the intensity)
//   rainRisk(weather)                       { pct, label, tone, summary }
//   conditionsPill(result)                  Dry / Mixed / Wet as recorded with the result
//   resultsTable(result, { limit })         classification of any session
//   gridView(order)                         starting grid, two columns
//   objectiveRow(o)                         one board objective with its progress
//   sessionName(id)                         label of a session id
import { retryImport } from '../retry-import.js';
import { h, ui, fmtLap, fmtGap, fmtMoney, teamInfo, driverInfo, currentState, ordinal } from './kit.js';
import { circuitById } from '../circuits/index.js';
import { CALENDAR } from '../data/season.js';

// The department engines, for the summaries on shell screens. Any of them may be missing; use safe().
const optional = async (p) => { try { return await retryImport(p, import.meta.url); } catch (e) { return null; } };
export const [CAR, PEOPLE, COMM] = await Promise.all([optional('../mgr/car.js'), optional('../mgr/people.js'), optional('../mgr/commercial.js')]);
/** Runs fn and returns its value, or the fallback when it throws or returns nothing. */
export const safe = (fn, fallback = null) => { try { const v = fn(); return v == null ? fallback : v; } catch (e) { return fallback; } };

const SVGNS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs = {}) => { const e = document.createElementNS(SVGNS, tag); for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v); return e; };

/** Why a round runs away from home (round 16, the Bahrain Grand Prix in Malaysia): the note kept with the real calendar in js/data/season.js, or null. */
export const roundNote = (entryOrId) => {
  const id = entryOrId && typeof entryOrId === 'object' ? entryOrId.id : entryOrId;
  const r = CALENDAR.find((c) => c.id === id);
  return r && / in /.test(r.name) && r.real && r.real.note ? r.real.note : null;
};
/** Every relocated round of the real calendar: [{ round, name, note }]. */
export const roundNotes = () => CALENDAR.filter((c) => roundNote(c.id)).map((c) => ({ round: c.round, name: c.name, note: c.real.note }));

export const SESSION_NAME = { practice: 'Practice', sprintQuali: 'Sprint Qualifying', sprint: 'Sprint', quali: 'Qualifying', race: 'Race' };
export const sessionName = (id) => SESSION_NAME[id] || id;
export const shortGp = (name) => String(name || '').replace(/ Grand Prix\b/, ' GP');

// ---------------------------------------------------------------------------------------------------------------------
// Circuits
// ---------------------------------------------------------------------------------------------------------------------
const circuitCache = new Map();
function loadCircuit(id) {
  if (!circuitCache.has(id)) {
    const entry = circuitById[id];
    circuitCache.set(id, entry ? entry.load().then((c) => ({ c, map: buildMap(c) })).catch((e) => { console.warn('[parts] circuit failed', id, e); return null; }) : Promise.resolve(null));
  }
  return circuitCache.get(id);
}
function buildMap(c) {
  const n = c.n || Math.floor(c.pts.length / 3); const step = Math.max(1, Math.ceil(n / 480));
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < n; i++) { const x = c.pts[i * 3], z = c.pts[i * 3 + 2]; if (x < minX) minX = x; if (x > maxX) maxX = x; if (z < minZ) minZ = z; if (z > maxZ) maxZ = z; }
  const w = maxX - minX || 1, hh = maxZ - minZ || 1; const pad = 8; const sc = (100 - pad * 2) / Math.max(w, hh);
  const ox = (100 - w * sc) / 2, oz = (100 - hh * sc) / 2;
  const P = (i) => { const k = ((i % n) + n) % n; return [+(ox + (c.pts[k * 3] - minX) * sc).toFixed(2), +(oz + (c.pts[k * 3 + 2] - minZ) * sc).toFixed(2)]; };
  const seg = (a, b) => { let d = ''; for (let i = a; i < b; i += step) { const [x, y] = P(i); d += `${d ? 'L' : 'M'}${x} ${y}`; } const [x, y] = P(b); return `${d}L${x} ${y}`; };
  const ds = c.ds || (c.lengthM / n);
  const s1 = c.sectors ? Math.round(c.sectors[0] / ds) : Math.round(n / 3); const s2 = c.sectors ? Math.round(c.sectors[1] / ds) : Math.round((2 * n) / 3);
  const [sx, sy] = P(0); const [ax, ay] = P(Math.max(2, Math.round(40 / ds)));
  const ang = Math.atan2(ay - sy, ax - sx) * 180 / Math.PI;
  return { d: seg(0, n) + 'Z', parts: [seg(0, s1), seg(s1, s2), seg(s2, n)], sx, sy, ang };
}
/** SVG outline of a circuit. sectors: colour the three sectors. The element fills its box (square viewBox). */
export function circuitMap(circuitId, { sectors = false, cls = '' } = {}) {
  const svg = svgEl('svg', { viewBox: '0 0 100 100', class: `cmap ${cls}`.trim(), role: 'img', 'aria-label': `${(circuitById[circuitId] || {}).name || 'Circuit'} layout` });
  loadCircuit(circuitId).then((r) => {
    if (!r) return;
    const m = r.map;
    svg.append(svgEl('path', { d: m.d, class: 'cmap-base' }));
    if (sectors) m.parts.forEach((d, i) => svg.append(svgEl('path', { d, class: `cmap-s cmap-s${i + 1}` })));
    else svg.append(svgEl('path', { d: m.d, class: 'cmap-line' }));
    const g = svgEl('g', { transform: `translate(${m.sx} ${m.sy}) rotate(${m.ang.toFixed(1)})` });
    g.append(svgEl('rect', { x: -0.9, y: -3.2, width: 1.8, height: 6.4, class: 'cmap-start' }));
    svg.append(g);
    svg.classList.add('ready');
  });
  return svg;
}
export function circuitFacts(circuitId) {
  return loadCircuit(circuitId).then((r) => {
    if (!r) return null; const c = r.c;
    return { name: c.name, city: c.city, country: c.country, lengthM: c.lengthM, laps: c.laps, corners: c.corners ? c.corners.length : null, lapRecord: c.lapRecord || null, direction: c.direction, targetLap: c.targetLap };
  });
}
/** A kv block that fills in when the circuit data has loaded. */
export function circuitFactsBlock(circuitId, { laps = null, dense = true } = {}) {
  const box = h('div.cfacts');
  circuitFacts(circuitId).then((f) => {
    if (!f) return;
    const rows = [
      ['Circuit', f.name], ['Length', `${(f.lengthM / 1000).toFixed(3)} km`], ['Corners', f.corners != null ? String(f.corners) : ''],
      ['Race distance', laps && laps !== f.laps ? `${laps} laps (${f.laps} at full length)` : `${f.laps} laps`],
      f.lapRecord ? ['Lap record', `${fmtLap(f.lapRecord.time)} ${f.lapRecord.driver}, ${f.lapRecord.year}`] : null,
    ].filter((r) => r && r[1]);
    box.append(ui.kv(rows, { dense }));
  });
  return box;
}

// ---------------------------------------------------------------------------------------------------------------------
// Weather
// ---------------------------------------------------------------------------------------------------------------------
const RAIN_LABEL = (r) => (r < 0.04 ? 'Dry' : r < 0.2 ? 'Drizzle' : r < 0.5 ? 'Light rain' : r < 0.78 ? 'Rain' : 'Heavy rain');
/** Rain risk of a session from config.weather. Null weather reads as dry. */
export function rainRisk(weather) {
  if (!weather || !Array.isArray(weather.forecast) || !weather.forecast.length) return { pct: 0, label: 'Dry', tone: 'neutral', summary: 'Dry', peak: 0 };
  const top = weather.chance != null ? weather.chance : weather.forecast.reduce((m, b) => Math.max(m, b.chance || 0), 0);
  const peak = weather.forecast.reduce((m, b) => ((b.chance || 0) >= 0.3 ? Math.max(m, b.rain || 0) : m), 0);
  const pct = Math.round(top * 100);
  return { pct, peak, label: pct < 8 ? 'Dry' : `${pct}% rain`, tone: pct < 8 ? 'neutral' : pct < 30 ? 'info' : pct < 60 ? 'warn' : 'neg', summary: weather.summary || (pct < 8 ? 'Dry' : 'Rain possible') };
}
/** The forecast for one session: eight blocks across the session, bar height = rain intensity, label = chance of rain. */
export function forecastStrip(weather, { compact = false } = {}) {
  const risk = rainRisk(weather);
  const blocks = (weather && weather.forecast) || [];
  if (!blocks.length) return h('div.fc', { class: compact && 'fc-compact' }, h('div.fc-head', ui.icon('cloud', { size: 15 }), h('b', 'Dry'), h('span.muted', 'No rain forecast')));
  const dur = blocks[blocks.length - 1].t1 || 1;
  const mins = (t) => `${Math.round(t / 60)}'`;
  return h('div.fc', { class: compact && 'fc-compact' },
    h('div.fc-head', ui.icon('cloud', { size: 15 }), h('b', risk.summary), h('span.muted', risk.pct < 8 ? 'Rain is unlikely' : `Up to ${risk.pct}% chance of rain`)),
    h('div.fc-blocks', { role: 'img', 'aria-label': `Forecast: ${risk.summary}` }, blocks.map((b) => {
      const c = b.chance || 0; const wet = c >= 0.3;
      return h('div.fc-block', { title: `${mins(b.t0)} to ${mins(b.t1)}: ${Math.round(c * 100)}% chance, ${RAIN_LABEL(wet ? b.rain || 0 : 0).toLowerCase()}` },
        h('div.fc-bar', h('i', { style: { height: `${Math.max(4, Math.round(c * 100))}%`, opacity: String(wet ? Math.min(1, 0.5 + 0.6 * (b.rain || 0)) : 0.4) } })),
        compact ? null : h('span.fc-pct', { class: c >= 0.5 ? 'wet' : null }, `${Math.round(c * 100)}%`));
    })),
    compact ? null : h('div.fc-axis', h('span', 'Start'), h('span', mins(dur / 2)), h('span', mins(dur))));
}
const COND = { dry: ['Dry', 'neutral'], wet: ['Wet', 'info'], mixed: ['Mixed conditions', 'info'], damp: ['Damp', 'info'] };
/** Conditions a session was run in, as recorded on the result (conditions or cond). */
export function conditionsPill(result) {
  const k = String((result && (result.conditions || result.cond)) || 'dry').toLowerCase();
  const [label, tone] = COND[k] || [k.charAt(0).toUpperCase() + k.slice(1), 'info'];
  return ui.pill(label, tone, { icon: 'cloud' });
}

// ---------------------------------------------------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------------------------------------------------
const isQ = (r) => r.type === 'quali' || r.type === 'sprintQuali';
const isRace = (r) => r.type === 'race' || r.type === 'sprint';
const gapText = (row, i) => (row.status && row.status !== 'FIN' ? row.status : i === 0 ? '' : typeof row.gap === 'string' ? row.gap : row.gap != null ? fmtGap(row.gap) : '');
const raceTime = (sec) => { if (sec == null || !isFinite(sec)) return ''; const hh = Math.floor(sec / 3600), mm = Math.floor((sec % 3600) / 60), ss = sec % 60; return `${hh ? hh + ':' : ''}${hh ? String(mm).padStart(2, '0') : mm}:${ss.toFixed(3).padStart(6, '0')}`; };

/** Classification table for a session result (full result or the compact season record). */
export function resultsTable(result, { limit = null, dense = true, maxHeight = null } = {}) {
  const st = currentState(); const mine = st ? st.teamId : null;
  const rows = (result.classification || []).slice(0, limit || 99);
  const drv = { key: 'driver', label: 'Driver', render: (r) => ui.driver(r.driverId, { photo: false, sub: teamInfo(r.teamId).short }) };
  const pos = { key: 'pos', label: 'Pos', width: 48, render: (r) => (r.status && r.status !== 'FIN' && isRace(result) ? h('span.pos.pos-out', r.status === 'DNF' ? 'RET' : r.status) : ui.pos(r.pos)) };
  let columns;
  if (isQ(result)) {
    const seg = (k) => ({ key: k, label: k.toUpperCase(), num: true, hide: 'sm', render: (r) => (r[k] != null ? fmtLap(r[k]) : '') });
    columns = [pos, drv, seg('q1'), seg('q2'), seg('q3'), { key: 'time', label: 'Best', num: true, render: (r) => h('b', r.time != null ? fmtLap(r.time) : r.best != null ? fmtLap(r.best) : 'No time') },
      { key: 'gap', label: 'Gap', num: true, render: (r, i) => (i === 0 || r.gap == null ? '' : fmtGap(typeof r.gap === 'number' ? r.gap : (r.time != null && rows[0].time != null ? r.time - rows[0].time : null))) }];
    if (!rows.some((r) => r.gap != null)) columns[columns.length - 1].render = (r, i) => (i === 0 || r.time == null || rows[0].time == null ? '' : fmtGap(r.time - rows[0].time));
  } else if (isRace(result)) {
    columns = [pos, drv,
      { key: 'grid', label: 'Grid', num: true, hide: 'sm', render: (r) => { const d = (r.grid || r.pos) - r.pos; return h('span', r.grid || '', r.status === 'FIN' && d ? h('small', { class: d > 0 ? 'tone-pos' : 'tone-neg' }, ` ${d > 0 ? '+' : ''}${d}`) : null); } },
      { key: 'time', label: 'Time', num: true, render: (r, i) => (i === 0 ? h('b', raceTime(r.time)) : gapText(r, i) === 'DNF' ? h('span.muted', r.reason || 'Retired') : gapText(r, i)) },
      { key: 'tyres', label: 'Tyres', hide: 'sm', render: (r) => h('span.tyres', (r.tyres || []).map((c) => ui.tyre(c, { size: 18 }))) },
      { key: 'best', label: 'Best lap', num: true, hide: 'sm', render: (r) => { const fl = result.fastestLap && result.fastestLap.driverId === r.driverId; return h('span', { class: fl ? 'tone-fl' : null, title: fl ? 'Fastest lap' : null }, r.best != null ? fmtLap(r.best) : ''); } },
      { key: 'points', label: 'Pts', num: true, width: 52, render: (r) => (r.points ? h('b', r.points) : '') }];
  } else {
    columns = [pos, drv, { key: 'best', label: 'Best lap', num: true, render: (r) => h('b', r.best != null ? fmtLap(r.best) : r.time != null ? fmtLap(r.time) : '') },
      { key: 'gap', label: 'Gap', num: true, render: (r, i) => (i === 0 ? '' : typeof r.gap === 'number' ? fmtGap(r.gap) : '') },
      { key: 'laps', label: 'Laps', num: true, hide: 'sm', render: (r) => r.laps || '' }];
  }
  return ui.table({ columns, rows, dense, maxHeight, rowClass: (r) => [r.teamId === mine && 'is-player', r.status && r.status !== 'FIN' && isRace(result) && 'is-out'].filter(Boolean).join(' ') });
}
/** Starting grid from a list of driver ids (pole first), drawn as the two staggered columns of a real grid. */
export function gridView(order, { limit = 26 } = {}) {
  const st = currentState(); const mine = st ? st.teamId : null;
  const teamOf = (id) => { if (st) for (const t of Object.values(st.teams)) if ((t.drivers || []).includes(id)) return t.id; return driverInfo(id).team; };
  return h('ol.sgrid', (order || []).slice(0, limit).map((id, i) => {
    const d = driverInfo(id); const tid = teamOf(id); const t = teamInfo(tid);
    return h('li.sgrid-slot', { class: [i % 2 ? 'r' : 'l', tid === mine && 'is-player'], style: { '--tc': t.color } }, h('span.sgrid-pos.num', i + 1), h('i'), h('b', d.code), h('small', t.short));
  }));
}

// ---------------------------------------------------------------------------------------------------------------------
// Board objectives
// ---------------------------------------------------------------------------------------------------------------------
const OBJ = { met: ['Met', 'pos', 'circle-check'], onTrack: ['On track', 'pos', 'check'], atRisk: ['At risk', 'warn', 'triangle-alert'], failed: ['Missed', 'neg', 'x'] };
export function objectiveRow(o) {
  const [label, tone, icon] = OBJ[o.status] || ['', 'neutral', null];
  return h('div.obj', h('div.obj-head', h('b', o.text), ui.pill(label, tone, { icon })),
    ui.bar({ value: Math.round((o.progress || 0) * 100), max: 100, tone: tone === 'neutral' ? null : tone, height: 6 }),
    h('div.obj-foot', h('span.muted', o.kind === 'constructors' ? 'Now' : 'Progress'), h('span.num', o.valueText || '')));
}

// ---------------------------------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------------------------------
/** "3 days ago", "just now" for a timestamp in ms. */
export function ago(ms) {
  if (!ms) return ''; const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return 'just now'; if (s < 3600) { const m = Math.floor(s / 60); return `${m} ${m === 1 ? 'minute' : 'minutes'} ago`; }
  if (s < 86400) { const hr = Math.floor(s / 3600); return `${hr} ${hr === 1 ? 'hour' : 'hours'} ago`; }
  const d = Math.floor(s / 86400); return `${d} ${d === 1 ? 'day' : 'days'} ago`;
}
/** One line that says where a saved career stands. */
export function saveLine(m) {
  if (!m) return '';
  const phase = m.phase === 'offseason' ? 'Off-season' : m.phase === 'preseason' ? 'Pre-season' : m.rounds ? `Round ${Math.min((m.round || 0) + 1, m.rounds)} of ${m.rounds}` : '';
  return [m.season, phase, m.pos && (m.round > 0 || m.phase === 'offseason') ? `${ordinal(m.pos)} in the constructors` : null].filter(Boolean).join(' · ');
}
export const PHASE_LABEL = { preseason: 'Pre-season', season: 'Season', offseason: 'Off-season' };
export { fmtMoney };

// ---------------------------------------------------------------------------------------------------------------------
// The board's verdict on a season -> [label, tone]. New reviews carry their own label and tone; older saves only have the outcome.
const OUTCOMES = { delighted: ['Delighted', 'pos'], content: ['Satisfied', 'neutral'], disappointed: ['Disappointed', 'warn'], warning: ['Final warning', 'warn'], dismissed: ['Dismissed', 'neg'] };
export const verdict = (r) => { const f = (r && OUTCOMES[r.outcome]) || ['', 'neutral']; return [(r && r.label) || f[0], (r && r.tone) || f[1]]; };

// ---------------------------------------------------------------------------------------------------------------------
// The player's post (Update 15): he is always the chief executive, and either the team principal as well or with one beside him.
// ---------------------------------------------------------------------------------------------------------------------
/** The player's post: 'ceo' when he has a team principal, 'both' when he holds both posts (also for a career from before the posts). */
export const postOf = (st) => safe(() => (PEOPLE && PEOPLE.postOf ? PEOPLE.postOf(st) : st && st.manager && st.manager.post === 'ceo' ? 'ceo' : 'both'), 'both');
/** 'CEO and team principal' or 'CEO' for a state or a post; { long: true } writes 'Chief executive'. */
export const postTitle = (stOrPost, { long = false } = {}) => { const post = typeof stOrPost === 'string' ? stOrPost : postOf(stOrPost); const ceo = long ? 'Chief executive' : 'CEO'; return post === 'ceo' ? ceo : `${ceo} and team principal`; };
/** The team principal of a team as the people module knows him ({ id, name, cc, title, salary, ... }), or null: none, or the player himself. */
export const principalOf = (st, teamId) => safe(() => { const l = PEOPLE.leadership(st, teamId); return l && l.tp && !l.tp.player ? l.tp : null; }, null);
/**
 * postChoice({ value = 'both' | 'ceo', onChange(post), both: 'line under the first option', ceo: 'line under the second',
 *              ceoOff: 'why the second cannot be chosen' | null, label = 'Your role' }) -> Element (a radio group; it keeps its own state)
 * The same two options wherever the player takes charge of a team: a new career, a job elsewhere, a team he founds.
 */
export function postChoice({ value = 'both', onChange = null, both = '', ceo = '', ceoOff = null, label = 'Your role' } = {}) {
  let cur = value === 'ceo' && !ceoOff ? 'ceo' : 'both';
  const opt = (post, title, line, off) => h('button.post-opt', { type: 'button', role: 'radio', disabled: !!off, dataset: { post }, onClick: () => { if (cur === post) return; cur = post; paint(); if (onChange) onChange(post); } },
    h('i.post-dot'), h('b', title), off || line ? h('small', off || line) : null);
  const opts = [opt('both', 'CEO and team principal', both, null), opt('ceo', 'CEO', ceo, ceoOff)];
  function paint() { for (const el of opts) { const on = el.dataset.post === cur; el.classList.toggle('on', on); el.setAttribute('aria-checked', String(on)); } }
  paint();
  return h('div.post-choice', label ? h('span.field-label', label) : null, h('div.post-opts', { role: 'radiogroup', 'aria-label': label || 'Your role' }, opts));
}

// ---------------------------------------------------------------- Track fit (Update 16): how a circuit suits the player's car.
// The numbers are the car department's (js/mgr/car.js trackFit / trackFits); the shell only shows them. All of it is an estimate.
/** The fit of the player's car (or teamId's) at a round or circuit: { level, label, tone, reason, delta, deltaText, rank, of, parts, nav } or null. */
export const trackFit = (st, roundOrCircuit, teamId = null) => safe(() => (CAR && typeof CAR.trackFit === 'function' && st ? CAR.trackFit(st, teamId || st.teamId, roundOrCircuit) : null), null);
/** Every circuit of the calendar at once: { [circuitId]: fit }, empty when the car department has no answer. */
export const trackFits = (st, teamId = null) => safe(() => (CAR && typeof CAR.trackFits === 'function' && st ? CAR.trackFits(st, teamId || st.teamId) : null), null) || {};
const FIT_TONE = { strong: 'pos', level: 'neutral', weak: 'neg' };
const fitWords = (fit) => [fit.reason, fit.deltaText].filter(Boolean).join('. ');
/** fitChip(fit) -> the small chip (Strong, Level, Weak) with the reason as its title, or null without a fit. */
export function fitChip(fit) {
  if (!fit || !fit.label) return null;
  const el = ui.pill(fit.label, fit.tone || FIT_TONE[fit.level] || 'neutral', { icon: 'gauge', title: `Track fit: ${fitWords(fit)} (estimate)` });
  el.classList.add('fit-chip'); el.dataset.fit = fit.level || ''; el.setAttribute('aria-label', `Track fit ${String(fit.label).toLowerCase()}`);
  return el;
}
/**
 * fitLine(fit, { onOpen }) -> one line for a card: the chip, the reason and the seconds a lap, marked as an estimate.
 * With onOpen it is a button (the caller opens the Track fit view: fit.nav = { screen, params }).
 */
export function fitLine(fit, { onOpen = null } = {}) {
  if (!fit || !fit.label) return null;
  const open = typeof onOpen === 'function' && fit.nav && fit.nav.screen ? onOpen : null;
  return h(open ? 'button.fit-line' : 'div.fit-line', { type: open ? 'button' : null, dataset: { fit: fit.level || '' }, onClick: open ? () => open(fit) : null, 'aria-label': open ? `Track fit ${String(fit.label).toLowerCase()}. ${fitWords(fit)}. Open track fit` : null },
    fitChip(fit),
    h('span.fit-line-why', fit.reason ? h('b', fit.reason) : null, h('small', `Track fit estimate: ${[fit.deltaText ? fit.deltaText.charAt(0).toLowerCase() + fit.deltaText.slice(1) : null, fit.rank && fit.of ? `${ordinal(fit.rank)} of ${fit.of} on car pace` : null].filter(Boolean).join(', ') || String(fit.label).toLowerCase()}`)),
    open ? ui.icon('chevron-right', { size: 16 }) : null);
}

// ---------------------------------------------------------------- Practice (Update 16, section 9): what each car reached and why.
// The three bars are what the practice result recorded (result.prep[driverId] = { setup, knowledge, tyreData }, each 0..1); the
// reason is the line recorded with it (result.prepInfo[driverId] = { start, why }). Nothing is worked out here and nothing is
// drawn from today's staff, so an old weekend shows what it has: the bars, and no reason line when none was recorded.
const PREP_BARS = [['setup', 'Setup'], ['knowledge', 'Track'], ['tyreData', 'Tyre data']];
const unit = (v) => (typeof v === 'number' && isFinite(v) ? Math.max(0, Math.min(1, v)) : null);
const phrase = (w) => (w == null ? '' : typeof w === 'string' ? w : String(w.text || w.label || '')).trim().replace(/\.$/, '');
/**
 * practiceFound(state, result, driverId) -> { driverId, bars: [{ id, label, value, pct, from, fromPct }], text, why, startText } | null
 * text is "Setup 78%, Track 71%, Tyre data 66%"; why is the staff line ("Chris Cronin 88, simulator level 3") or null;
 * startText is "Setup started at 46%" when the starting point was recorded. null when the result has no bars for this driver.
 */
export function practiceFound(st, result, driverId) {
  const prep = (result && result.prep && result.prep[driverId]) || (st && st.weekend && st.weekend.prep && st.weekend.prep[driverId]) || null;
  if (!prep || typeof prep !== 'object') return null;
  const info = (result && result.prepInfo && result.prepInfo[driverId]) || null; const start = (info && info.start) || null;
  const bars = PREP_BARS.map(([id, label]) => { const value = unit(prep[id]); const from = start ? unit(start[id]) : null;
    return value == null ? null : { id, label, value, pct: Math.round(value * 100), from, fromPct: from == null ? null : Math.round(from * 100) }; }).filter(Boolean);
  if (!bars.length) return null;
  const why = info ? (Array.isArray(info.why) ? info.why.map(phrase).filter(Boolean).join(', ') : phrase(info.why)) || null : null;
  const s0 = bars.find((b) => b.id === 'setup' && b.fromPct != null);
  return { driverId, bars, text: bars.map((b) => `${b.label} ${b.pct}%`).join(', '), why, startText: s0 ? `Setup started at ${s0.fromPct}%` : null };
}
/** practiceBlock(state, result, driverIds) -> the bars of each of the player's cars with the staff line under them, or null. */
export function practiceBlock(st, result, driverIds = []) {
  const found = driverIds.map((id) => practiceFound(st, result, id)).filter(Boolean); if (!found.length) return null;
  return h('div.prep-found', { dataset: { cars: found.length, starts: found.some((f) => f.bars.some((b) => b.fromPct != null)) ? '1' : '' } }, found.map((f) => h('div.prep-car', { dataset: { driver: f.driverId } },
    h('div.prep-who', ui.driver(f.driverId, { size: 28, team: false })),
    // where the car started is the dimmer first part of the bar, what practice added the brighter part after it
    h('div.prep-bars', f.bars.map((b) => { const split = b.fromPct != null && b.fromPct > 0 && b.fromPct < b.pct;
      const el = ui.bar({ value: b.pct, max: 100, label: b.label, right: `${b.pct}%`, cls: 'prep-bar', segments: split ? [{ value: b.fromPct, label: `Started at ${b.fromPct}%` }, { value: b.pct - b.fromPct, label: `Practice added ${b.pct - b.fromPct} points` }] : null });
      el.dataset.bar = b.id; if (split) el.classList.add('split'); el.setAttribute('aria-valuenow', String(b.pct)); el.setAttribute('aria-label', `${b.label} ${b.pct}%${b.fromPct != null ? `, started at ${b.fromPct}%` : ''}`); return el; })),
    f.why || f.startText ? h('p.prep-why', [f.startText, f.why].filter(Boolean).join(': '), '.') : null)));
}
