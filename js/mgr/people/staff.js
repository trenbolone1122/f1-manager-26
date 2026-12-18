// People department: senior staff (fm_people_dept). Pure logic.
//
// Staff = { id, name, role: 'ceo'|'tp'|'td'|'aero'|'re'|'sd', team, cc, born, rating: { overall, ...skills }, salary, end,
//           st: 'active' | 'leave' (gardening leave, joins on next.from) | 'free' | 'retired',
//           next: null | { team, role, slot, salary, end, from, bond?, out? },  cool, talk (failed talks with the player, see base.js), gen }
//           next.bond (Update 10): a driver id. He starts on the car of that driver once the driver is in the team; next.out is the
//           engineer the player chose to let go when he arrives.
// team.staff = { ceo?: id, tp: id | null, td, aero, re: [id, id], sd, rap: [n, n] }
//   Update 15: two posts lead a team. ceo is the chief executive and is only there when someone other than the principal holds
//   it: without one the principal holds both posts. At the player's team the manager is always the chief executive (no ceo), and
//   tp is null while he is the principal as well (state.manager.post 'both', the default) or the principal he appointed ('ceo').
//   re[i] is the race engineer of team.drivers[i]; rap[i] counts the races that pairing has done together (rapport).
//   A role may be null for a while after a departure: a deputy covers at a lower level until someone is hired.
// Update 14: retired, lastTeam (the last season worked and the team left on retiring), fin, finFrom (the last and first season of a
//   final contract with the player, see the comeback section), title (a title that differs from the one in the data).
import { STAFF, S, STREAM, clamp, age, teamAppeal, teamLabel, perk, isPlayerTeam, hash01, talksBlocked, talksWait, talksNext, talksLine, talksFail, talksHold, talksMemory, talksSecond, talksClear } from './base.js';
import * as CAR from '../car.js';
import { SKILLS, staffSalary, makeStaff } from './gen.js';

export const ROLES = ['td', 'aero', 're', 'sd'];
export const ROLE_NAME = { ceo: 'Chief executive', tp: 'Team principal', td: 'Technical director', aero: 'Head of aerodynamics', re: 'Race engineer', sd: 'Sporting director' };
export const LEAVE_DAYS = { td: 180, aero: 150, sd: 120, re: 90, tp: 180, ceo: 180 };
export const DEPUTY = 62;               // level of the deputy who covers a vacant role
const TALK_ROUNDS = 3;
const staffData = Object.fromEntries(STAFF.map((s) => [s.id, s]));

export const P = (state, id) => (id && state.staff ? state.staff[id] : null) || null;
const slotOf = (team, id) => { const s = team.staff; if (!s) return null; for (const r of ['ceo', 'tp', 'td', 'aero', 'sd']) if (s[r] === id) return { role: r, slot: 0 }; const i = (s.re || []).indexOf(id); return i >= 0 ? { role: 're', slot: i } : null; };
const getSlot = (team, role, slot = 0) => (role === 're' ? team.staff.re[slot] : team.staff[role]) || null;
function setSlot(team, role, slot, id) { if (role === 're') { team.staff.re[slot] = id; team.staff.rap[slot] = 0; } else if (role === 'ceo' && !id) delete team.staff.ceo; else team.staff[role] = id; }
// The two leading posts share three skills. A principal is rated on leadership first, a chief executive on the commercial side (as in world.js).
const LEAD_ROLES = ['tp', 'ceo'];
const isLead = (p) => !!p && LEAD_ROLES.includes(p.role);
const leadOverall = (r, role) => { const w = role === 'ceo' ? [0.3, 0.45, 0.25] : [0.45, 0.3, 0.25]; const v = (k) => (r[k] == null ? r.overall : r[k]); return Math.round((v('leadership') * w[0] + v('commercial') * w[1] + v('politics') * w[2]) * 10) / 10; };
const isOwner = (p) => !!(staffData[p.id] || {}).owner;
// state.manager.post follows the player's own team: 'ceo' while it has a principal, else 'both'. Written only when it changes.
function syncPost(state) {
  const m = state.manager, t = state.teams && state.teams[state.teamId]; if (!m || !t || !t.staff) return;
  const want = t.staff.tp ? 'ceo' : 'both';
  if ((m.post || 'both') !== want) m.post = want;
}

// ---------- init ----------
// The record of a real person as a career starts with it.
function fromData(state, src) {
  const rating = { overall: src.rating.overall };
  // where the research gives one figure only, the three skills spread a little around it (same for every career)
  const keys = SKILLS[src.role] || [], off = keys.map((k) => hash01(`skill|${src.id}|${k}`) * 6 - 3), mean = off.reduce((x, y) => x + y, 0) / (off.length || 1);
  keys.forEach((k, i) => { rating[k] = src.rating[k] == null ? clamp(Math.round(src.rating.overall + off[i] - mean), 40, 99) : src.rating[k]; });
  return { id: src.id, name: src.name, role: src.role, team: src.team || null, cc: src.cc, born: src.born, rating, salary: src.salary || staffSalary(src.role, rating.overall),
    end: src.team ? (src.end || state.season + 1) : null, st: src.team ? 'active' : 'free', next: null };
}
export function initStaff(state) {
  state.staff = {};
  for (const src of STAFF) state.staff[src.id] = fromData(state, src);
  for (const [teamId, team] of Object.entries(state.teams)) {
    const mine = STAFF.filter((s) => s.team === teamId);
    const one = (role) => { const s = mine.find((x) => x.role === role); return s ? s.id : null; };
    const res = mine.filter((s) => s.role === 're');
    const re = (team.drivers || []).map((drv) => { const s = res.find((x) => x.driver === drv); return s ? s.id : null; });
    for (const s of res) if (!re.includes(s.id)) { const i = re.indexOf(null); if (i >= 0) re[i] = s.id; else if (re.length < 2) re.push(s.id); }
    while (re.length < 2) re.push(null);
    team.staff = { tp: one('tp'), td: one('td'), aero: one('aero'), re: re.slice(0, 2), sd: one('sd'), rap: [24, 24] };
    if (one('ceo')) team.staff.ceo = one('ceo');
    // extra people of a role beyond the slots become free agents
    for (const s of mine) if (!slotOf(team, s.id)) { const p = state.staff[s.id]; p.team = null; p.st = 'free'; p.end = null; }
  }
  stepAside(state, state.teamId, (state.manager || {}).post === 'ceo');
  syncPost(state);
  return state.staff;
}
// The real leaders make way for the player. He is always the chief executive, so a chief executive of the team goes in any case.
// The principal goes too, unless the player has chosen to be chief executive only (keep): then he stays on his contract.
function stepAside(state, teamId, keep = false) {
  const team = state.teams[teamId]; if (!team || !team.staff) return;
  for (const role of keep ? ['ceo'] : ['ceo', 'tp']) {
    const p = P(state, team.staff[role]); if (!team.staff[role]) continue;
    setSlot(team, role, 0, null);
    if (p) { p.team = null; p.st = 'free'; p.end = null; p.was = teamId; }
  }
}
// The manager takes a job elsewhere. The old team is led by the game again: a principal he had appointed stays, otherwise one is
// named as before, and a chief executive who had made way for him returns if he is still free. At the new team the chief executive
// makes way, and so does the principal unless the manager moves as chief executive only (state.manager.post 'ceo' when this is
// called: game.js sets it from the player's choice, and without a choice the post he held at the old team carries over).
export function staffTeamChange(state, fromTeamId, toTeamId) {
  const from = state.teams[fromTeamId], keep = (state.manager || {}).post === 'ceo';
  if (from && from.staff && !from.staff.tp) {
    const pool = Object.values(state.staff).filter((p) => p.role === 'tp' && p.st === 'free' && !p.next && p.fin == null);
    const p = pool.find((x) => x.was === fromTeamId) || pool.sort((a, b) => b.rating.overall - a.rating.overall)[0] || makeStaff(state, 'tp');
    hire(state, p, fromTeamId, 'tp', 0, { salary: p.salary, end: state.season + 2 });
  }
  if (from && from.staff && !from.staff.ceo) {
    const p = Object.values(state.staff).find((x) => x.role === 'ceo' && x.st === 'free' && !x.next && x.was === fromTeamId);
    if (p) hire(state, p, fromTeamId, 'ceo', 0, { salary: p.salary, end: state.season + 2 });
  }
  if (from && from.staff && from.staff.tp) { const p = P(state, from.staff.tp); if (p) { delete p.stay; if (p.fin != null) { p.end = Math.max(p.end || 0, p.fin); delete p.fin; delete p.finFrom; } } }
  stepAside(state, toTeamId, keep);
  syncPost(state);
}

// ---------- queries ----------
export function staffInfo(state, id) {
  const p = P(state, id); if (!p) return null;
  const src = staffData[id] || {};
  const team = p.team && state.teams[p.team];
  const pos = team ? slotOf(team, id) : null;
  return { id, name: p.name, role: p.role, roleName: ROLE_NAME[p.role], title: p.title || src.title || ROLE_NAME[p.role], team: p.team, retired: p.retired == null ? null : p.retired, fin: p.fin == null ? null : p.fin, cc: p.cc, born: p.born, age: age(state, p), rating: { ...p.rating },
    salary: p.salary, end: p.end, st: p.st, next: p.next ? { ...p.next } : null, note: src.note || null, now: p.st === 'free' ? (src.status && !src.team ? src.status : null) : null,
    slot: pos ? pos.slot : null, driver: pos && pos.role === 're' ? team.drivers[pos.slot] : null, generated: !!p.gen, est: true };
}
const skill = (p, k) => (p && p.st === 'active' ? (p.rating[k] == null ? p.rating.overall : p.rating[k]) : DEPUTY);
const mult = (score) => 1 + (score - 80) * 0.006;
const BG_KEYS = new Set(['designSpeed', 'aeroGain', 'reliability', 'strategy', 'pitStop', 'setup', 'driverDev', 'correlation']);
// Update 15: what the team principal adds. His leadership lifts the race team and the design office a little: the same formula
// for every team, 80 = 1.00, k a point, never more than cap either way. A team whose chief executive is his own principal (the
// player who holds both posts) has the term at 1.00. blend: a principal whose data gives him a technical post (world.js alt, role
// 'td': Adrian Newey) heads the technical office, so for design and reliability the team works with this share of his technical
// skill and the rest from its technical director, whenever that is better than the technical director alone. The constants are
// an object so that a test can switch the whole of Update 15 off (k 0, blend 0) and compare with the build before it.
export const LEADERSHIP = { k: 0.002, cap: 0.03, blend: 0.5 };
export const LEAD_KEYS = ['designSpeed', 'strategy', 'pitStop', 'setup'];
const TECH_KEYS = ['design', 'reliability'];
function principalTerm(state, s) {
  const tp = P(state, s.tp); if (!tp || tp.st !== 'active' || !LEADERSHIP.k) return 1;
  const v = Math.round(tp.rating.leadership == null ? tp.rating.overall : tp.rating.leadership);   // the whole number the screens show is the one that counts
  return 1 + clamp((v - 80) * LEADERSHIP.k, -LEADERSHIP.cap, LEADERSHIP.cap);
}
const techHead = (state, s, Q = (id) => P(state, id)) => { const tp = Q(s.tp), alt = tp && tp.st === 'active' && tp.role === 'tp' ? altOf(tp) : null; return alt && alt.role === 'td' && LEADERSHIP.blend > 0 ? alt.rating : null; };
// Update 16: the technical lead of a team and what he himself adds. The lead is the principal when his data gives him a technical
// post (he heads the office, as in the blend above), else the technical director. A lead whose data carries a gift (world.js:
// Adrian Newey, an estimate) multiplies design speed and reliability by it, and it is the whole of two keys the car department
// reads: devGain (what a project finds) and devRisk (failed upgrades, below 1 is better). For everybody else both keys are
// exactly 1. The gift is on the person, so it goes where he goes and stops when he leaves or retires. GIFT.on false switches it
// off for a test that compares with the build before it.
export const GIFT = { on: true };
export const GIFT_KEYS = ['designSpeed', 'devGain', 'devRisk', 'reliability'];
function leadOf(state, s, Q = (id) => P(state, id)) {
  const tp = Q(s.tp), alt = tp && tp.st === 'active' && tp.role === 'tp' ? altOf(tp) : null;
  if (alt && alt.role === 'td') return { p: tp, post: 'tp', title: (staffData[tp.id] || {}).title || alt.title };
  const td = Q(s.td);
  return td && td.st === 'active' ? { p: td, post: 'td', title: td.title || (altOf(td) && altOf(td).role === 'td' ? altOf(td).title : (staffData[td.id] || {}).title) || ROLE_NAME.td } : null;
}
const giftOf = (lead) => { const g = lead && GIFT.on ? (staffData[lead.p.id] || {}).gift : null; return g || null; };
// Multiplier around 1 from the people in the senior roles (80 = 1.00, each point 0.6 %). For the player's team the manager's background perk of the same key is folded in.
// opts.without: a person id. The same answer with that person out of his post: a deputy covers a technical or race role, and
// without the principal there is no leadership term, no technical head and no gift.
export function staffEffect(state, teamId, key, opts = null) {
  const team = state.teams && state.teams[teamId]; const s = team && team.staff;
  if (!s || !state.staff) return 1;
  const out = opts && opts.without ? opts.without : null, Q = (id) => (id && id === out ? null : P(state, id));
  const tdP = Q(s.td), aero = Q(s.aero), sd = Q(s.sd), re = (s.re || []).map((id) => Q(id));
  const avg = (k) => (skill(re[0], k) + skill(re[1], k)) / 2;
  const head = techHead(state, s, Q), gift = giftOf(leadOf(state, s, Q));
  const tdSkill = (k) => { const v = skill(tdP, k); return head && TECH_KEYS.includes(k) && head[k] != null ? Math.max(v, (1 - LEADERSHIP.blend) * v + LEADERSHIP.blend * head[k]) : v; };
  let score = 80;
  switch (key) {
    case 'designSpeed': score = 0.6 * tdSkill('leadership') + 0.4 * tdSkill('design'); break;
    case 'aeroGain': score = 0.7 * (0.6 * skill(aero, 'downforce') + 0.4 * skill(aero, 'efficiency')) + 0.3 * tdSkill('design'); break;
    case 'correlation': score = skill(aero, 'correlation'); break;
    case 'reliability': score = tdSkill('reliability'); break;
    case 'setup': score = avg('setup'); break;
    case 'strategy': score = 0.6 * (0.5 * skill(sd, 'operations') + 0.5 * skill(sd, 'regulations')) + 0.4 * avg('communication'); break;
    case 'pitStop': score = skill(sd, 'pitStops'); break;
    case 'driverDev': score = avg('feedback'); break;
    case 'devGain': case 'devRisk': break;                     // the gift only
    default: return 1;
  }
  let m = mult(score);
  if (LEAD_KEYS.includes(key)) m *= principalTerm(state, { tp: Q(s.tp) ? s.tp : null });
  if (gift && typeof gift[key] === 'number') m *= gift[key];
  if (isPlayerTeam(state, teamId) && BG_KEYS.has(key)) m *= perk(state, key);
  return Math.round(m * 1000) / 1000;
}
/**
 * What the principal of a team adds, for display. -> { id, leadership, term (the multiplier on LEAD_KEYS, 1 without a principal),
 *   tech: null | { design, reliability, td: { design, reliability } } (the blended technical skills where he heads the office) }
 */
export function principalEffect(state, teamId) {
  const team = state.teams && state.teams[teamId], s = team && team.staff; if (!s) return { id: null, leadership: null, term: 1, tech: null };
  const tp = P(state, s.tp), head = techHead(state, s), tdP = P(state, s.td);
  const bl = (k) => Math.max(skill(tdP, k), (1 - LEADERSHIP.blend) * skill(tdP, k) + LEADERSHIP.blend * head[k]);
  return { id: tp && tp.st === 'active' ? tp.id : null, leadership: tp && tp.st === 'active' ? Math.round(tp.rating.leadership == null ? tp.rating.overall : tp.rating.leadership) : null,
    term: Math.round(principalTerm(state, s) * 10000) / 10000,
    tech: head ? { design: bl('design'), reliability: bl('reliability'), td: { design: skill(tdP, 'design'), reliability: skill(tdP, 'reliability') } } : null };
}
/** The person the car screens credit. -> null | { id, name, post: 'tp' | 'td', title, gift: null | { designSpeed, devGain, devRisk, reliability } } */
export function techLead(state, teamId) {
  const team = state.teams && state.teams[teamId], s = team && team.staff; if (!s || !state.staff) return null;
  const lead = leadOf(state, s); if (!lead) return null;
  const g = giftOf(lead);
  return { id: lead.p.id, name: lead.p.name, post: lead.post, title: lead.title, gift: g ? { ...g } : null };
}
/**
 * What the technical lead adds, measured: each key is staffEffect with him over staffEffect with him out of his post (a deputy
 * for a technical director; no leadership term, technical head or gift for a principal). 1.12 is 12 percent better; devRisk 0.8
 * is a fifth fewer failed upgrades. -> null | { id, name, post, title, gift (boolean), designSpeed, aeroGain, devGain, devRisk, reliability }
 */
export const TECH_LEAD_KEYS = ['designSpeed', 'aeroGain', 'devGain', 'devRisk', 'reliability'];
export function techLeadEffect(state, teamId) {
  const lead = techLead(state, teamId); if (!lead) return null;
  const out = { id: lead.id, name: lead.name, post: lead.post, title: lead.title, gift: !!lead.gift };
  for (const k of TECH_LEAD_KEYS) out[k] = Math.round(staffEffect(state, teamId, k) / staffEffect(state, teamId, k, { without: lead.id }) * 1000) / 1000;
  return out;
}
/**
 * The same, as the figures the screens and the inbox show: whole percentages for a standard project, read from the car
 * department's own forecast (car.js techImpact) so that the Staff and Development screens agree, and from the ratios above when
 * that is not there. -> null | { id, name, post, title, gift, est: true, figs: [{ key: 'time' | 'gain' | 'fail' | 'rel', label, pct, good }] }
 */
export function techLeadFigures(state, teamId) {
  const e = techLeadEffect(state, teamId); if (!e) return null;
  const pc = (x) => Math.round((x - 1) * 100);
  let v = { time: pc(1 / e.designSpeed), gain: pc(e.devGain * e.aeroGain), fail: pc(e.devRisk), rel: pc(e.reliability) };
  try {
    const t = typeof CAR.techImpact === 'function' ? CAR.techImpact(state, teamId) : null;
    if (t && t.id === e.id && Array.isArray(t.rows)) { const at = (k) => { const r = t.rows.find((x) => x.key === k); return r && typeof r.pct === 'number' ? r.pct : 0; }; v = { time: at('time'), gain: at('gain'), fail: at('fail'), rel: at('rel') }; }
  } catch (err) { /* the ratios stand */ }
  const figs = [['time', 'Design time', false], ['gain', 'Gain per project', true], ['fail', 'Failed upgrades', false], ['rel', 'Reliability work', true]]
    .map(([key, label, up]) => ({ key, label, pct: v[key], good: v[key] === 0 ? null : (v[key] > 0) === up }));
  return { id: e.id, name: e.name, post: e.post, title: e.title, gift: e.gift, est: true, figs };
}
/** The technical lead's own skill in a technical key ('design', 'reliability', 'leadership'), DEPUTY when the office has no lead. Read by practice.js. */
export function techLeadSkill(state, teamId, key = 'design') {
  const team = state.teams && state.teams[teamId], s = team && team.staff; if (!s || !state.staff) return DEPUTY;
  const lead = leadOf(state, s); if (!lead) return DEPUTY;
  const r = lead.post === 'tp' ? (altOf(lead.p) || {}).rating || lead.p.rating : lead.p.rating;
  return r[key] == null ? r.overall : r[key];
}
export function engineerOf(state, driverId) {
  for (const team of Object.values(state.teams)) { const i = (team.drivers || []).indexOf(driverId); if (i >= 0 && team.staff) return team.staff.re[i] || null; }
  return null;
}
// What a driver gets from his own race engineer in practice and on the radio: multipliers around 1. Rapport builds over the first ten races together.
export function engineerEffect(state, driverId) {
  for (const team of Object.values(state.teams)) {
    const i = (team.drivers || []).indexOf(driverId); if (i < 0 || !team.staff) continue;
    // An engineer with a bond to this driver (BONDS below) has full rapport from the first race, whatever the count says.
    const p = P(state, team.staff.re[i]); const rapport = p && bonded(p.id, driverId) ? 1 : Math.min(1, ((team.staff.rap || [])[i] || 0) / 10);
    const rap = 0.97 + 0.03 * rapport;
    const f = (k) => Math.round(mult(skill(p, k)) * rap * 1000) / 1000;
    return { engineer: p ? p.id : null, setup: f('setup'), feedback: f('feedback'), communication: f('communication'), rapport };
  }
  return { engineer: null, setup: 1, feedback: 1, communication: 1, rapport: 0 };
}
export function staffIds(team) { const s = team.staff || {}; return [s.ceo, s.tp, s.td, s.aero, ...(s.re || []), s.sd].filter(Boolean); }
export function staffSalaries(state, teamId) { const team = state.teams[teamId]; if (!team) return 0; let sum = 0; for (const id of staffIds(team)) { const p = P(state, id); if (p) sum += p.salary || 0; } return sum; }
export function staffRoundEnd(state) { for (const team of Object.values(state.teams)) if (team.staff && team.staff.rap) team.staff.rap = team.staff.rap.map((n, i) => (team.staff.re[i] ? Math.min(40, (n || 0) + 1) : 0)); }
// The two race engineers change cars. Both pairings start again.
export function swapEngineers(state, teamId) { const s = state.teams[teamId].staff; s.re = [s.re[1], s.re[0]]; s.rap = [0, 0]; return { ok: true }; }

// ---------- low-level moves ----------
function leave(state, p) {
  const team = p.team && state.teams[p.team];
  if (team) { const pos = slotOf(team, p.id); if (pos) setSlot(team, pos.role, pos.slot, null); }
  const mine = p.team && p.team === state.teamId;
  p.team = null; p.st = 'free'; p.end = null; delete p.stay;
  if (mine) syncPost(state);
}
function hire(state, p, teamId, role, slot, { salary, end }) {
  const team = state.teams[teamId];
  if (p.team) leave(state, p);
  setSlot(team, role, slot, p.id);
  // someone who moves between the two leading posts is rated for the post he takes
  if (isLead(p) && LEAD_ROLES.includes(role) && (p.role !== role || p.rating.overall == null)) p.rating.overall = leadOverall(p.rating, role);
  p.team = teamId; p.role = role; p.st = 'active'; p.salary = Math.round(salary); p.end = end; p.next = null; talksClear(p); delete p.was;
  if (teamId === state.teamId) syncPost(state);
}
export function staffSeverance(state, id) {
  const p = P(state, id); if (!p || !p.team || p.end == null) return 0;
  const left = state.phase === 'offseason' ? 0 : state.phase === 'preseason' ? 1 : 1 - S.seasonProgress(state);
  return Math.round((p.salary * (0.75 * left + 0.5 * Math.max(0, p.end - state.season))) / 1e4) * 1e4;
}

// ---------- the market and negotiation (player) ----------
// A team joins the grid (entry.js): a free agent starts in the role he was chosen for. No talks, no gardening leave.
export function entryAppoint(state, teamId, role, slot, p, terms) {
  const team = state.teams[teamId];
  if (!team || !team.staff || !p || p.st !== 'free' || p.team) return false;
  hire(state, p, teamId, role, slot || 0, terms);
  return true;
}
export function staffInterest(state, id, teamId) {
  const p = P(state, id); const out = { score: 0, willing: false, reasons: [] };
  if (!p || p.st === 'retired') return out;
  const add = (label, value) => { value = Math.round(value); if (value) out.reasons.push({ label, value }); return value; };
  const appeal = teamAppeal(state, teamId), own = p.team === teamId;
  let s = 50;
  if (own) { s += add('Settled in the team', 15); s += add(appeal >= 50 ? 'Believes in the project' : 'Doubts about the project', clamp((appeal - 50) * 0.25, -12, 12)); }
  else if (p.st === 'free' || p.st === 'leave') { s += add('Available now', 22); s += add(appeal >= 50 ? 'An attractive team' : 'A rebuilding team', clamp((appeal - 50) * 0.3, -14, 14)); }
  else {
    const cur = teamAppeal(state, p.team);
    s += add(appeal >= cur ? 'A step up from the current team' : 'A step down from the current team', clamp((appeal - cur) * 0.6, -40, 28));
    s += add('Loyal to the current team', -12);
    if ((p.end || 0) > state.season + 1) s += add('On a long contract', -6);
  }
  if (isPlayerTeam(state, teamId)) { const k = perk(state, 'staffTalks'); if (k !== 1) s += add('Your engineering reputation', (k - 1) * 100); }
  out.score = Math.round(clamp(s, 0, 100)); out.willing = out.score >= 35;
  return out;
}
function staffDemand(state, p, teamId) {
  const interest = staffInterest(state, p.id, teamId).score, own = p.team === teamId;
  const fair = staffSalary(postFor(p), postOverall(p));
  const m = clamp(1.3 - interest / 170, 0.85, 1.2);
  let floor = Math.max(fair * 0.9, p.salary * (own ? 0.95 : p.st === 'active' ? 1.12 : 0.85)) * m * (0.96 + 0.06 * hash01(`sfloor|${p.id}|${state.season}|${(state.rng && state.rng.seed) || 0}`));
  floor = Math.round(floor / 25e3) * 25e3;
  return { fair, floor, ask: Math.round(floor * 1.2 / 25e3) * 25e3, interest };
}
export function staffDealType(state, id) {
  const p = P(state, id), teamId = state.teamId;
  if (!p || p.st === 'retired') return { ok: false, reason: 'Retired.' };
  // Update 15: the player can appoint a team principal. A chief executive under contract elsewhere is not on the market, and
  // nobody on the owner's side of a team is ever for hire.
  if (isOwner(p)) return { ok: false, reason: 'On the owner\'s side of his team. Not for hire.' };
  if (p.role === 'ceo' && p.team && p.team !== teamId) return { ok: false, reason: 'Chief executives under contract are not on the market.' };
  if (p.fin != null) return { ok: false, reason: `On a final contract to ${p.fin}.` };          // Update 14: only the comeback functions deal with him
  if (p.next) return { ok: false, reason: p.next.team === teamId ? `Joins you on ${S.fmtDate(p.next.from)}.` : `Has agreed to join ${teamLabel(state, p.next.team)}.` };
  const wait = talksWait(state, p, lastOf(p));
  if (wait) return { ok: false, reason: wait.line, wait };
  if (p.team === teamId) return { ok: true, mode: 'renew', leave: 0 };
  if (p.st === 'free') return { ok: true, mode: 'sign', leave: 0 };
  return { ok: true, mode: 'sign', leave: LEAVE_DAYS[p.role] || 120, from: p.team, buyout: Math.round(p.salary * 0.6 / 25e3) * 25e3 };
}
// The post someone takes at the player's team: a chief executive can only come as team principal, because the player is the chief executive.
const postFor = (p) => (p.role === 'ceo' ? 'tp' : p.role);
const postOverall = (p) => (p.role === 'ceo' ? leadOverall(p.rating, 'tp') : p.rating.overall);
// role 'tp', or leads: true with no role: the principals the player could appoint are listed too (principalMarket, without the
// retired ones, who are on the comeback list).
export function staffMarket(state, { role = null, leads = false } = {}) {
  const teamId = state.teamId, out = [];
  if (role === 'tp' || (leads && !role)) for (const r of principalMarket(state)) {
    if (r.kind === 'retired') continue;
    out.push({ id: r.id, role: 'tp', team: r.team, kind: r.kind, overall: r.overall, age: r.age, interest: r.interest, willing: r.ok, blocker: r.reason, ask: r.ask, ...(r.wait ? { wait: r.wait } : {}), leave: r.leave, salary: P(state, r.id).salary, end: r.end });
  }
  for (const p of Object.values(state.staff)) {
    if (p.st === 'retired' || isLead(p) || p.team === teamId || (role && p.role !== role)) continue;      // principals: principalMarket
    const type = staffDealType(state, p.id), interest = staffInterest(state, p.id, teamId), dm = staffDemand(state, p, teamId), mem = talksMemory(state, p, talkKey(p));
    const bo = BONDS[p.id] ? bondOffer(state, teamId, p.id) : null;      // bond: he can be signed outright for his driver (bondOffer)
    out.push({ ...(bo && bo.status === 'offer' ? { bond: { driver: bo.driver, last: bo.driverLast, salary: bo.salary, buyout: bo.buyout, starts: bo.starts, now: bo.when === 'now', ok: bo.ok, reason: bo.reason } } : {}), id: p.id, role: p.role, team: p.team, kind: p.st === 'free' ? 'free' : 'contracted', overall: p.rating.overall, age: age(state, p), interest: interest.score,
      willing: type.ok && interest.willing, blocker: type.ok ? (interest.willing ? null : (interest.reasons.slice().sort((a, b) => a.value - b.value)[0] || {}).label || 'Not interested') : type.reason,
      ask: mem ? mem.ask.salary : dm.ask, ...(type.wait ? { wait: type.wait } : {}), leave: type.leave || 0, salary: p.salary, end: p.end });
  }
  return out.sort((a, b) => b.overall - a.overall);
}
export function openStaffTalks(state, id) {
  const p = P(state, id), teamId = state.teamId;
  const type = staffDealType(state, id); if (!type.ok) return { ok: false, reason: type.reason };
  const interest = staffInterest(state, id, teamId);
  if (!interest.willing) { const worst = interest.reasons.slice().sort((a, b) => a.value - b.value)[0]; return { ok: false, reason: worst ? `${worst.label}.` : 'Not interested.', interest }; }
  const dm = staffDemand(state, p, teamId);
  // Second chance (base.js): the minimum and the last position of earlier talks about this deal are remembered.
  const key = talkKey(p), mem = talksMemory(state, p, key), second = talksSecond(state, p), last = lastOf(p);
  const talks = { ok: true, kind: 'staff', id, team: teamId, role: postFor(p), mode: type.mode, leave: type.leave || 0, buyout: type.buyout || 0, from: type.from || null, round: 0, max: TALK_ROUNDS, status: 'open',
    interest: interest.score, reasons: interest.reasons, ask: mem ? { ...mem.ask } : { salary: dm.ask, years: 3 }, fair: dm.fair, years: [2, 4], _floor: mem ? mem.floor : dm.floor, _key: key, agreed: null, last: null };
  if (mem) { talks._over = mem.over; if (mem.hold) talks._hold = mem.hold; }
  if (second) talks.attempt = 2;
  const held = mem && mem.hold ? `${last} stands by the terms you agreed last time and will not take less.` : null;
  talks.note = second ? (held ? `Second and last attempt. ${held}` : mem ? `Second and last attempt. ${last} remembers where the talks ended.` : 'Second and last attempt.') : held;
  return talks;
}
const lastOf = (p) => p.name.split(' ').slice(-1)[0];
const talkKey = (p) => `${postFor(p)}|${p.team || 'free'}`;
function staffRequired(talks, offer) { let req = talks._floor; const [lo, hi] = talks.years; if (offer.years < lo) req *= 1 + 0.05 * (lo - offer.years); if (offer.years > hi) req *= 1 + 0.05 * (offer.years - hi); return req * (talks._hold || 1); }
const staffMemory = (talks) => { const need = staffRequired(talks, talks.ask); return { key: talks._key, floor: talks._floor, ask: { ...talks.ask }, over: need > 0 ? Math.max(1, talks.ask.salary / need) : 1, ...(talks._hold ? { hold: talks._hold } : {}) }; };
// offer = { salary, years }
export function proposeStaff(state, talks, offer) {
  const p = P(state, talks.id);
  if (!p || talks.status === 'walked') return { status: 'walked', reason: 'Talks are over.' };
  const still = staffDealType(state, talks.id); if (!still.ok) { talks.status = 'walked'; return { status: 'walked', reason: still.reason }; }
  offer = { salary: Math.max(0, Math.round(offer.salary)), years: clamp(Math.round(offer.years || 1), 1, 5) };
  const req = staffRequired(talks, offer); talks.last = offer;
  const last = lastOf(p);
  // the terms stated at the table are never refused
  if (offer.salary >= req || (offer.years === talks.ask.years && offer.salary >= talks.ask.salary)) { talks.status = 'accepted'; talks.agreed = offer; return { status: 'accepted', reason: `${last} accepts.` }; }
  talks.round++; const low = offer.salary < req * 0.7; if (low) talks.round = Math.min(talks.max, talks.round + 1);
  if (talks.round >= talks.max) {
    talks.status = 'walked';
    const f = talksFail(state, p, last, staffMemory(talks)); talks.wait = f.line;
    return { status: 'walked', reason: `${last} ends the talks. You could not agree terms.`, wait: f.line, fails: f.n };
  }
  const c = { years: clamp(offer.years, talks.years[0], talks.years[1]) };
  const need = staffRequired(talks, c), step = [0.75, 0.35, 0.1][talks.round - 1] || 0.1;
  let k = 1 + 0.2 * step;
  if (talks._over != null) k = Math.min(k, Math.max(1, talks._over));      // second attempt: never above the position the talks ended on
  c.salary = Math.ceil(need * k / 25e3 - 1e-6) * 25e3;
  if (c.years === talks.ask.years) c.salary = Math.min(c.salary, talks.ask.salary);
  talks.ask = c;
  const fin = talks.round === talks.max - 1 ? ' This is the final position.' : '';
  return { status: 'counter', counter: c, reason: `${last} asks for ${S.fmtMoney(c.salary)} a year for ${c.years} ${c.years === 1 ? 'season' : 'seasons'}.${fin}` };
}
/** The player leaves the table: the staff version of endDriverTalks (market.js). Safe to call twice; { dry: true } changes nothing. */
export function endStaffTalks(state, talks, { dry = false } = {}) {
  const p = talks && talks.ok ? P(state, talks.id) : null;
  if (!p) return { failed: false };
  if (talks.status === 'accepted' && talks.agreed) {
    if (!dry) {
      const base = staffRequired({ ...talks, _hold: 1 }, talks.agreed);
      talksHold(state, p, { key: talks._key, floor: talks._floor, ask: { ...talks.agreed }, over: 1, hold: Math.max(talks._hold || 1, base > 0 ? talks.agreed.salary / base : 1) });
      talks.status = 'left';
    }
    return { failed: false, held: true };
  }
  if (talks.status !== 'open' || !talks.last) return { failed: false };
  if (dry) { const nx = talksNext(state, p); return { failed: true, n: nx.n, until: nx.cool, line: talksLine(nx.n, nx.cool, lastOf(p)) }; }
  talks.status = 'walked';
  const f = talksFail(state, p, lastOf(p), staffMemory(talks)); talks.wait = f.line;
  return { failed: true, n: f.n, until: f.cool, line: f.line };
}
/** { n, until, line } while this person will not talk to the player after failed talks, else null. */
export const staffTalksWait = (state, id) => { const p = P(state, id); return p ? talksWait(state, p, lastOf(p)) : null; };
// opts = { slot: 0|1 (race engineers), buyout: boolean (pay his team to halve the gardening leave) }
export function signStaff(state, talks, opts = {}) {
  const p = P(state, talks.id), teamId = talks.team, team = state.teams[teamId];
  if (!p || talks.status !== 'accepted' || !talks.agreed) return { ok: false, reason: 'No agreed terms.' };
  const still = staffDealType(state, talks.id); if (!still.ok) return { ok: false, reason: still.reason };
  const o = talks.agreed;
  if (talks.mode === 'renew') { p.salary = o.salary; p.end = state.season + o.years; S.log(state, `${p.name} extends with ${teamLabel(state, teamId)} to ${p.end}`); talks.status = 'signed'; talksClear(p); return { ok: true, joins: null }; }
  const role = postFor(p), was = p.role;
  const slot = role === 're' ? (opts.slot === 1 ? 1 : opts.slot === 0 ? 0 : team.staff.re[0] ? (team.staff.re[1] ? 0 : 1) : 0) : 0;
  let days = still.leave || 0;
  if (days && opts.buyout) {
    if (!S.charge(state, teamId, still.buyout, { cat: 'staff', label: `Early release, ${p.name}`, capped: false })) return { ok: false, reason: `You cannot afford the ${S.fmtMoney(still.buyout)} early release.` };
    if (still.from && state.teams[still.from]) S.income(state, still.from, still.buyout, { cat: 'transfers', label: `Early release, ${p.name}` });
    days = Math.round(days / 2);
  }
  const end = state.season + o.years - (state.phase === 'offseason' ? 0 : 1);
  if (!days) {
    const cur = getSlot(team, role, slot); if (cur) dismiss(state, P(state, cur), true);
    hire(state, p, teamId, role, slot, { salary: o.salary, end: Math.max(end, state.season) });
    S.log(state, `${p.name} joins ${teamLabel(state, teamId)} as ${ROLE_NAME[role].toLowerCase()}`);
    talks.status = 'signed'; return { ok: true, joins: state.date };
  }
  const old = p.team; leave(state, p); p.st = 'leave'; talksClear(p);
  p.next = { team: teamId, role, slot, salary: o.salary, end: Math.max(end, state.season), from: S.addDays(state.date, days) };
  if (old && !isPlayerTeam(state, old) && was !== 'ceo') aiFill(state, old, was);
  S.log(state, `${p.name} leaves ${teamLabel(state, old)} and will join ${teamLabel(state, teamId)} after gardening leave`);
  talks.status = 'signed';
  return { ok: true, joins: p.next.from };
}
function dismiss(state, p, force) {
  if (!p || !p.team) return 0;
  const cost = staffSeverance(state, p.id), teamId = p.team;
  if (cost) { if (!S.charge(state, teamId, cost, { cat: 'severance', label: `Severance, ${p.name}`, capped: false, force })) return -1; }
  leave(state, p);
  return cost;
}
export function releaseStaff(state, id) {
  const p = P(state, id); if (!p || !p.team) return { ok: false, reason: 'Not under contract.' };
  const teamId = p.team, name = p.name, role = p.role;
  const cost = dismiss(state, p, false);
  if (cost < 0) return { ok: false, reason: `You cannot afford the ${S.fmtMoney(staffSeverance(state, id))} severance.` };
  S.log(state, `${teamLabel(state, teamId)} part company with ${ROLE_NAME[role].toLowerCase()} ${name}`);
  return { ok: true, cost };
}
// Cancels an agreed arrival (someone on gardening leave to the player). He is owed half a year's pay and becomes a free agent.
export function cancelStaffNext(state, id) {
  const p = P(state, id); if (!p || !p.next || p.next.team !== state.teamId) return { ok: false, reason: 'Nothing to cancel.' };
  const cost = Math.round(p.next.salary * 0.5);
  if (!S.charge(state, state.teamId, cost, { cat: 'severance', label: `Cancelled contract, ${p.name}`, capped: false })) return { ok: false, reason: `You cannot afford the ${S.fmtMoney(cost)} it costs to cancel.` };
  p.next = null; p.st = 'free';
  return { ok: true, cost };
}

// ---------- one or two final seasons (Update 14) ----------
// The player can ask a retired member of staff back into his old kind of post for one or two seasons. He always says yes, on the
// salary the market gives someone of his rating. Whoever holds the post leaves as in any appointment (severance). The contract is
// final: p.fin is its last season and p.finFrom its first. While it runs the yearly retirement roll passes him by, rival teams do
// not hire him, and ordinary talks are closed. When it ends he stops for good: someone retired with p.fin cannot be asked again.
// Update 15: a retired principal or chief executive returns as the player's team principal (the player stays chief executive).
// A principal whose data gives him a second role (world.js alt) has the choice: Adrian Newey returns as team principal or as
// technical director with the skills of that role (opts.as; without it the second role, as before Update 15).
export const STAFF_FINAL_MAX = 2;
export const RETIRED_KEEP = 3;       // seasons a retired person the game made up stays available
const altOf = (p) => (staffData[p.id] || {}).alt || null;
const comebackFirst = (state) => state.season + (state.phase === 'offseason' ? 1 : 0);      // the first season he works, as in signStaff
/**
 * What bringing him back would look like. Nothing changes.
 * -> { ok, reason, kind: 'return'|'extend', id, name, role, roleName, title, rating, overall, age, salary, first, years: [1, 2],
 *      slots: [{ slot, holder, holderName, severance, driver }], extend: { end } }
 */
export function staffComebackInfo(state, id, opts = {}) {
  const p = P(state, id), teamId = state.teamId, team = state.teams[teamId];
  if (!p || !team || !team.staff) return { ok: false, reason: 'Unknown person.' };
  // the posts he can take: his own kind (a chief executive comes as team principal), and the second role of his data
  const here = p.team === teamId && p.st === 'active', second = !here && isLead(p) ? altOf(p) : null;
  const posts = here ? [p.role] : second ? ['tp', second.role] : [postFor(p)];
  const role = posts.includes(opts.as) ? opts.as : second ? second.role : posts[0], alt = second && role === second.role ? second : null;
  const rating = alt ? { ...alt.rating } : { ...p.rating, ...(isLead(p) && p.role !== role ? { overall: leadOverall(p.rating, role) } : {}) };
  const base = { id, name: p.name, role, roleName: ROLE_NAME[role], posts, title: alt ? alt.title : p.title || (staffData[id] || {}).title || ROLE_NAME[role], rating, overall: rating.overall, age: age(state, p), cc: p.cc };
  const no = (reason) => ({ ok: false, reason, ...base });
  if (p.fin != null && p.team === teamId) {
    if (p.fin - p.finFrom + 1 >= STAFF_FINAL_MAX) return no('Two final seasons is the most.');
    if (p.fin < state.season) return no('The final contract has ended.');
    return { ok: true, kind: 'extend', ...base, salary: p.salary, first: p.fin + 1, years: [1], slots: [], extend: { end: p.fin + 1 } };
  }
  if (p.st === 'retired' && p.fin != null) return no('Has had the final seasons and stays retired.');
  if (isOwner(p)) return no('On the owner\'s side of his team. Not for hire.');
  if (!(p.st === 'retired' || (p.st === 'free' && !p.next && (second || p.fin != null)))) return no(p.st === 'retired' ? 'Retired.' : 'Has not retired.');
  const first = comebackFirst(state), last = p.finFrom != null ? p.finFrom + STAFF_FINAL_MAX - 1 : first + STAFF_FINAL_MAX - 1;
  const years = [1, 2].filter((y) => first + y - 1 <= last);
  if (!years.length) return no('Has had the final seasons.');
  const slots = (role === 're' ? [0, 1] : [0]).map((slot) => {
    const holder = getSlot(team, role, slot), h = P(state, holder);
    const coming = Object.values(state.staff).find((o) => o.next && o.next.team === teamId && o.next.role === role && (o.next.slot || 0) === slot);
    return { slot, holder, holderName: h ? h.name : null, severance: h ? staffSeverance(state, holder) : 0, driver: role === 're' ? team.drivers[slot] || null : null,
      ok: !coming, reason: coming ? `${coming.name} is signed for this post and starts on ${S.fmtDate(coming.next.from)}. Cancel that deal first.` : null };
  });
  if (!slots.some((x) => x.ok)) return { ...no(slots[0].reason), slots };
  // pay: the scale of the post. Someone with a second role is paid for the better of the two, whichever post he takes.
  const salary = Math.max(staffSalary(role, rating.overall), second && !alt ? staffSalary(second.role, second.rating.overall) : 0);
  return { ok: true, kind: 'return', ...base, salary, first, years, slots };
}
/** Brings him back. opts = { years: 1|2, slot: 0|1 (race engineers), as: the post, see staffComebackInfo }. -> { ok, reason, kind, role, end, salary, severance } */
export function staffComeback(state, id, opts = {}) {
  const info = staffComebackInfo(state, id, opts); if (!info.ok) return { ok: false, reason: info.reason };
  if (info.kind === 'extend') return extendStaffComeback(state, id);
  const p = P(state, id), teamId = state.teamId, alt = isLead(p) && altOf(p) && altOf(p).role === info.role ? altOf(p) : null;
  if (!info.years.includes(opts.years)) return { ok: false, reason: info.years.length === 1 ? 'Only one season is open.' : 'Choose one season or two.' };
  const open = info.slots.filter((x) => x.ok);
  const slot = open.find((x) => x.slot === opts.slot) || (opts.slot == null ? open.find((x) => !x.holder) || open[0] : null);
  if (!slot) return { ok: false, reason: (info.slots.find((x) => x.slot === opts.slot) || {}).reason || 'Choose a post.' };
  const end = info.first + opts.years - 1;
  if (alt) { p.role = alt.role; p.rating = { ...alt.rating }; p.title = alt.title; }
  let severance = 0;
  if (slot.holder) severance = Math.max(0, dismiss(state, P(state, slot.holder), true));
  p.st = 'free'; delete p.idle;
  hire(state, p, teamId, info.role, slot.slot, { salary: info.salary, end });
  if (p.finFrom == null) p.finFrom = info.first;
  p.fin = end;
  S.log(state, `${p.name} comes out of retirement as ${ROLE_NAME[info.role].toLowerCase()} of ${teamLabel(state, teamId)}`);
  return { ok: true, kind: 'return', role: info.role, slot: slot.slot, end, salary: info.salary, severance };
}
/** Adds the second and last season to a one-season final contract. Same pay. */
export function extendStaffComeback(state, id) {
  const info = staffComebackInfo(state, id); if (!info.ok) return { ok: false, reason: info.reason };
  if (info.kind !== 'extend') return { ok: false, reason: 'Not on a final contract with you.' };
  const p = P(state, id); p.end = info.extend.end; p.fin = info.extend.end;
  S.log(state, `${p.name} adds a last season with ${teamLabel(state, state.teamId)}, to ${p.fin}`);
  return { ok: true, kind: 'extend', role: p.role, end: p.fin, salary: p.salary, severance: 0 };
}
/**
 * Retired people who can be asked back, or cannot with a reason, best first. role: one role only.
 * -> [{ id, name, role, title, overall, rating, age, cc, retired, lastTeam, salary, ok, reason, years, generated }]
 */
export function staffComebackMarket(state, { role = null } = {}) {
  const out = [];
  for (const p of Object.values(state.staff)) {
    const alt = isLead(p) ? altOf(p) : null;
    if (!(p.st === 'retired' || (p.st === 'free' && !p.next && (alt || p.fin != null))) || isOwner(p)) continue;
    // someone with two posts is listed under the one asked for, else under team principal when that post has no holder
    const team = state.teams[state.teamId], as = role && alt && [alt.role, 'tp'].includes(role) ? role : alt && team && team.staff && !team.staff.tp ? 'tp' : undefined;
    const info = staffComebackInfo(state, p.id, { as });
    if (role && info.role !== role) continue;
    out.push({ id: p.id, name: p.name, role: info.role, posts: info.posts || [info.role], title: info.title, overall: info.overall, rating: info.rating, age: info.age, cc: p.cc, retired: p.retired == null ? null : p.retired, lastTeam: p.lastTeam || p.was || null,
      salary: info.salary == null ? staffSalary(info.role, info.overall) : info.salary, ok: info.ok, reason: info.ok ? null : info.reason, years: info.years || [], generated: !!p.gen });
  }
  return out.sort((a, b) => (b.ok ? 1 : 0) - (a.ok ? 1 : 0) || b.overall - a.overall);
}

// ---------- chief executive and team principal (Update 15) ----------
// The player is always the chief executive of his team. state.manager.post says whether he is the team principal as well ('both',
// also when the field is missing) or has appointed one ('ceo'). It follows team.staff.tp of his team (syncPost).
export const postOf = (state) => ((state && state.manager && state.manager.post) === 'ceo' ? 'ceo' : 'both');
/** The player's title in a sentence: 'CEO and team principal' or 'CEO'. Takes a state or a post. { long: true }: 'Chief executive ...'. */
export function postTitle(state, { long = false } = {}) {
  const post = typeof state === 'string' ? state : postOf(state), ceo = long ? 'Chief executive' : 'CEO';
  return post === 'ceo' ? ceo : `${ceo} and team principal`;
}
/**
 * Who leads a team. -> { ceo, tp, combined }: combined is true when one person holds both posts, and then ceo and tp are the same
 * entry. An entry is { id, player, name, cc, title, age, overall, rating, salary, end, fin }; for the player id is null and
 * player true, with name and cc of the manager. tp is null only at a rival between two principals.
 */
export function leadership(state, teamId = state.teamId) {
  const team = state.teams && state.teams[teamId], s = team && team.staff;
  if (!s) return { ceo: null, tp: null, combined: true };
  const who = (id) => { const i = staffInfo(state, id); return i ? { id, player: false, name: i.name, cc: i.cc, title: i.title, age: i.age, overall: i.rating.overall, rating: i.rating, salary: i.salary, end: i.end, fin: i.fin } : null; };
  const tp = who(s.tp);
  if (isPlayerTeam(state, teamId)) {
    const m = state.manager || {}, me = { id: null, player: true, name: m.name || 'You', cc: m.cc || '', title: postTitle(tp ? 'ceo' : 'both', { long: true }) };
    return { ceo: me, tp: tp || me, combined: !tp };
  }
  const ceo = who(s.ceo);
  return { ceo: ceo || tp, tp, combined: !ceo };
}
/**
 * Everyone the player could appoint as team principal, best first: free principals and chief executives, retired ones (one or
 * two final seasons) and principals under contract at a rival (talks, then gardening leave). Chief executives in office and
 * people on the owner's side of a team are not listed.
 * -> [{ id, name, cc, age, title, kind: 'free'|'retired'|'contracted', team, end, retired, lastTeam, overall (as team principal),
 *       leadership, term (what he would add, see LEADERSHIP), ask (salary a year), leave (days), years, posts, interest, ok, reason, wait }]
 */
export function principalMarket(state) {
  const teamId = state.teamId, out = [];
  for (const p of Object.values(state.staff)) {
    if (!isLead(p) || isOwner(p) || p.team === teamId || (p.role === 'ceo' && p.team)) continue;
    const src = staffData[p.id] || {}, lead = p.rating.leadership == null ? p.rating.overall : p.rating.leadership;
    const row = { id: p.id, name: p.name, cc: p.cc, age: age(state, p), title: p.title || src.title || ROLE_NAME.tp, team: p.team, end: p.end, retired: p.retired == null ? null : p.retired, lastTeam: p.lastTeam || p.was || null,
      overall: postOverall({ ...p, role: 'ceo' }), leadership: lead, term: Math.round((1 + clamp((lead - 80) * LEADERSHIP.k, -LEADERSHIP.cap, LEADERSHIP.cap)) * 10000) / 10000, generated: !!p.gen };
    if (p.role === 'tp') row.overall = p.rating.overall;
    if (p.next) { out.push({ ...row, kind: 'contracted', ask: p.next.salary, leave: 0, years: [], posts: ['tp'], interest: 0, ok: false, reason: p.next.team === teamId ? `Joins you on ${S.fmtDate(p.next.from)}.` : `Has agreed to join ${teamLabel(state, p.next.team)}.` }); continue; }
    if (p.st === 'retired' || (p.st === 'free' && (altOf(p) || p.fin != null))) {
      const info = staffComebackInfo(state, p.id, { as: 'tp' });
      out.push({ ...row, kind: 'retired', ask: info.salary == null ? staffSalary('tp', row.overall) : info.salary, leave: 0, years: info.years || [], posts: info.posts || ['tp'], interest: 100, ok: info.ok, reason: info.ok ? null : info.reason });
      continue;
    }
    const type = staffDealType(state, p.id), interest = staffInterest(state, p.id, teamId), dm = staffDemand(state, p, teamId), mem = talksMemory(state, p, talkKey(p));
    out.push({ ...row, kind: p.team ? 'contracted' : 'free', ask: mem ? mem.ask.salary : dm.ask, leave: type.leave || 0, years: [2, 4], posts: ['tp'], interest: interest.score, ok: type.ok && interest.willing,
      reason: type.ok ? (interest.willing ? null : (interest.reasons.slice().sort((a, b) => a.value - b.value)[0] || {}).label || 'Not interested') : type.reason, ...(type.wait ? { wait: type.wait } : {}) });
  }
  return out.sort((a, b) => (b.ok ? 1 : 0) - (a.ok ? 1 : 0) || b.overall - a.overall);
}
/**
 * Changes the player's post.
 *   setPost(state, 'both')                          he takes the role of team principal himself; the principal leaves on the usual
 *                                                   severance terms (refused when the team cannot pay it)
 *   setPost(state, 'ceo', { tp, years, as })        appoints `tp` as team principal on the terms he asks: a free one starts at once, a
 *                                                   retired one comes for `years` final seasons (1 or 2), one under contract at a rival
 *                                                   after gardening leave (the post stays 'both' until he starts). Whoever holds the
 *                                                   post leaves on the usual terms.
 * -> { ok, reason, post (after the call), tp, joins (date, or null when he has started), salary, end, cost (severance paid) }
 */
export function setPost(state, post, opts = {}) {
  const team = state.teams && state.teams[state.teamId];
  if (!team || !team.staff) return { ok: false, reason: 'No team.' };
  if (post === 'both') {
    const id = team.staff.tp; let cost = 0;
    if (id) { const r = releaseStaff(state, id); if (!r.ok) return r; cost = r.cost; }
    syncPost(state);
    return { ok: true, post: postOf(state), tp: null, cost, left: id || null };
  }
  if (post !== 'ceo') return { ok: false, reason: 'Unknown post.' };
  const p = P(state, opts.tp);
  if (!p) return team.staff.tp ? { ok: true, post: postOf(state), tp: team.staff.tp, joins: null, cost: 0 } : { ok: false, reason: 'Choose a team principal.' };
  if (team.staff.tp === p.id) return { ok: true, post: postOf(state), tp: p.id, joins: null, salary: p.salary, end: p.end, cost: 0 };
  const row = principalMarket(state).find((r) => r.id === p.id);
  if (!row) return { ok: false, reason: isOwner(p) ? 'On the owner\'s side of his team. Not for hire.' : p.role === 'ceo' && p.team ? 'Chief executives under contract are not on the market.' : 'Not a team principal.' };
  if (!row.ok) return { ok: false, reason: row.reason };
  const holder = P(state, team.staff.tp), sev = holder ? staffSeverance(state, holder.id) : 0;
  if (row.kind === 'retired') {
    const r = staffComeback(state, p.id, { years: row.years.includes(opts.years) ? opts.years : row.years[0], as: 'tp' });
    return r.ok ? { ok: true, post: postOf(state), tp: p.id, joins: null, salary: r.salary, end: r.end, cost: r.severance } : r;
  }
  const talks = openStaffTalks(state, p.id); if (!talks.ok) return { ok: false, reason: talks.reason };
  const years = clamp(Math.round(opts.years || talks.ask.years), talks.years[0], talks.years[1]);
  const a = proposeStaff(state, talks, { salary: talks.ask.salary, years }); if (a.status !== 'accepted') return { ok: false, reason: a.reason };
  const r = signStaff(state, talks, {}); if (!r.ok) return r;
  const started = team.staff.tp === p.id;
  return { ok: true, post: postOf(state), tp: p.id, joins: started ? null : r.joins, salary: talks.agreed.salary, end: started ? p.end : p.next.end, cost: started ? sev : 0 };
}

// One-time changes for a career saved before Update 15 (people.js, version 8). No random draws, and nobody who was in the career moves.
//   Zak Brown, Peter Bayer, Dan Towriss   join the career as chief executive of their real team. At the player's own team the
//                                         player is the chief executive, so there he is a free agent who returns if the player leaves.
//   Steve Nielsen                         joins as team principal of Alpine if Flavio Briatore still leads Alpine for the game:
//                                         Briatore becomes its chief executive. Otherwise Alpine's principal of today holds both
//                                         posts and Nielsen is a free agent.
//   every other team                      its principal holds both posts, as before.
export const UPDATE15_PEOPLE = ['zak-brown', 'peter-bayer', 'dan-towriss', 'steve-nielsen'];
export function update15(state) {
  const fresh = {};
  for (const id of UPDATE15_PEOPLE) {
    const src = staffData[id]; if (!src || state.staff[id]) continue;
    state.staff[id] = fresh[id] = { ...fromData(state, src), team: null, end: null, st: 'free' };
  }
  const end = (src) => Math.max(src.end || 0, state.season + 1);
  for (const [id, p] of Object.entries(fresh)) {
    const src = staffData[id], team = state.teams[src.team];
    if (src.role !== 'ceo' || !team || !team.staff) continue;
    if (isPlayerTeam(state, src.team)) p.was = src.team;
    else if (!team.staff.ceo) hire(state, p, src.team, 'ceo', 0, { salary: p.salary, end: end(src) });
  }
  const n = fresh['steve-nielsen'], b = state.staff['flavio-briatore'], alpine = state.teams.alpine;
  if (n && b && alpine && alpine.staff && !isPlayerTeam(state, 'alpine') && alpine.staff.tp === b.id && b.st === 'active' && !alpine.staff.ceo) {
    alpine.staff.tp = null; alpine.staff.ceo = b.id; b.role = 'ceo'; b.rating.overall = leadOverall(b.rating, 'ceo');
    hire(state, n, 'alpine', 'tp', 0, { salary: n.salary, end: end(staffData[n.id]) });
  }
  return Object.keys(fresh);
}
// Update 16, saves made before people version 9. No random draws, nobody moves, no contract or pay changes, a second load is a
// no-op. Someone whose data says holds (Adrian Newey) gets back what age took and the new figures: every skill of the post he
// holds today rises to at least the data (team principal 90, 80, 90, rated 87; technical director 99, 90, 93, rated 95). Only up.
// -> [ids that changed]
export function update16(state) {
  const changed = [];
  for (const src of STAFF) {
    if (!src.holds) continue;
    const p = P(state, src.id); if (!p || !p.rating) continue;
    const want = p.role === src.role || (isLead(p) && LEAD_ROLES.includes(src.role)) ? src.rating : src.alt && src.alt.role === p.role ? src.alt.rating : null;
    if (!want) continue;
    const before = JSON.stringify(p.rating);
    for (const k of SKILLS[p.role] || []) if (want[k] != null && (p.rating[k] == null || p.rating[k] < want[k])) p.rating[k] = want[k];
    const ov = isLead(p) ? leadOverall(p.rating, p.role) : want.overall;
    if (p.rating.overall == null || p.rating.overall < ov) p.rating.overall = ov;
    if (JSON.stringify(p.rating) !== before) changed.push(p.id);
  }
  return changed;
}
/**
 * A per-career instruction (people.js CAREER_STEPS): a named person becomes the player's team principal on a normal contract to
 * the end of `end`, and the player is chief executive only. Nothing is charged, nobody else moves, no random draws.
 *   retired or a free agent           he returns as team principal, paid on the staff scale (the better of his two posts)
 *   already with the player           (in his second post) he moves across to team principal and keeps the seasons and pay agreed;
 *                                     the post he leaves is open
 *   anything else                     nothing happens (he works for a rival, or the player has appointed someone else)
 * p.stay = end: he sees the contract out before he thinks of retiring. -> { ok, kind: 'returned'|'moved'|'already', from, salary, end, reason }
 */
export function installPrincipal(state, id, { end }) {
  const p = P(state, id), teamId = state.teamId, team = state.teams && state.teams[teamId], src = staffData[id];
  if (!p || !src || !team || !team.staff) return { ok: false, reason: 'unknown' };
  if (team.staff.tp === id) { syncPost(state); return { ok: true, kind: 'already', salary: p.salary, end: p.end }; }
  if (team.staff.tp) return { ok: false, reason: 'another principal' };
  if (p.next || Object.values(state.staff).some((o) => o.next && o.next.team === teamId && o.next.role === 'tp')) return { ok: false, reason: 'a signed move' };
  const alt = altOf(p) || (src.alt || null), tpRating = () => (src.role === 'tp' ? fromData(state, src).rating : { ...p.rating, overall: leadOverall(p.rating, 'tp') });
  if (p.team === teamId && p.st === 'active') {
    const pos = slotOf(team, id); if (!pos) return { ok: false, reason: 'no post' };
    setSlot(team, pos.role, pos.slot, null);
    p.rating = tpRating(); p.role = 'tp'; delete p.title; team.staff.tp = id; p.stay = Math.max(p.end || 0, p.fin || 0);
    syncPost(state);
    return { ok: true, kind: 'moved', from: pos.role, salary: p.salary, end: p.end };
  }
  if (p.team || (p.st !== 'retired' && p.st !== 'free')) return { ok: false, reason: 'works elsewhere' };
  if (p.role !== 'tp') { p.rating = tpRating(); delete p.title; }
  const salary = Math.max(staffSalary('tp', p.role === 'tp' ? p.rating.overall : leadOverall(p.rating, 'tp')), alt ? staffSalary(alt.role, alt.rating.overall) : 0);
  p.st = 'free'; delete p.idle; delete p.retired; delete p.lastTeam; delete p.fin; delete p.finFrom;
  p.role = 'tp';
  hire(state, p, teamId, 'tp', 0, { salary, end: Math.max(end, state.season) });
  p.stay = p.end;
  return { ok: true, kind: 'returned', salary, end: p.end };
}

// ---------- the bond between a race engineer and his driver (Update 10) ----------
// Peter Bonnington ran Lewis Hamilton's car at Mercedes from 2013 to 2024. Any team that has Hamilton as a race driver, now or signed
// for next season, can sign Bonnington as Hamilton's race engineer whatever Bonnington's contract says. It costs more than a normal
// move: a buyout to the team he leaves and a salary premium. There are no talks and he never refuses. On Hamilton's car the rapport
// is full from the first race (engineerEffect).
export const BONDS = { 'peter-bonnington': { driver: 'hamilton' } };
export const BOND_BUYOUT = 2;        // buyout: this many times his yearly salary, paid to the team he leaves (nothing for a free agent)
export const BOND_PREMIUM = 1.5;     // salary: this many times the higher of his present salary and his market value
export const BOND_YEARS = 3;         // seasons
export const BOND_AI_CHANCE = 0.5;   // a rival that has Hamilton beyond the season makes the same move at the turn of the year
const round25 = (n) => Math.round(n / 25e3) * 25e3;
export const bonded = (staffId, driverId) => !!(driverId && BONDS[staffId] && BONDS[staffId].driver === driverId);
// Is he on the car of his driver right now?
function bondPaired(state, p) {
  const b = p && BONDS[p.id], team = b && p.st === 'active' && p.team && state.teams[p.team]; if (!team) return false;
  const i = (team.drivers || []).indexOf(b.driver);
  return i >= 0 && team.staff.re[i] === p.id;
}
// Is his driver still racing (or signed to race)?
function bondHolds(state, p) {
  const b = p && BONDS[p.id], d = b && state.drivers && state.drivers[b.driver];
  return !!(d && d.role !== 'retired' && !d.retiring && (d.role === 'race' || (d.next && d.next.seat === 'race')));
}
const bondTerms = (p) => ({ fair: staffSalary('re', p.rating.overall), salary: round25(Math.max(p.salary || 0, staffSalary('re', p.rating.overall)) * BOND_PREMIUM), buyout: p.team && p.st === 'active' ? round25((p.salary || 0) * BOND_BUYOUT) : 0 });

// What the bond offers a team today. null when there is nothing to show (the driver is not a race driver of the team now or next
// season, or the engineer has retired). Otherwise:
//   { status: 'here', paired }            he already works for the team; paired says whether he is on his driver's car
//   { status: 'coming', from }            signed, starts on that date
//   { status: 'offer', when: 'now' | 'next', slot, starts, from (the team he leaves, or null), current: { salary, end } | null,
//     buyout, salary, fair, years, end, choices: [{ out, outName, severance, moves, movesName, car, due, ok }], out (the default
//     choice: the first the team can pay for), total (buyout plus the default severance, due on the day), ok, reason }
// A choice says who makes way: `out` leaves with `severance` (null: nobody leaves), `moves` goes to the other car (`car` is its driver).
// When the driver arrives next season the engineer starts with him on 1 January and the severance is settled then.
export function bondOffer(state, teamId = state.teamId, id = 'peter-bonnington') {
  const p = P(state, id), b = BONDS[id], team = state.teams && state.teams[teamId];
  if (!p || !b || !team || !team.staff || p.st === 'retired') return null;
  const d = state.drivers && state.drivers[b.driver]; if (!d || d.role === 'retired') return null;
  const slot = (team.drivers || []).indexOf(d.id);
  const due = slot < 0 && !!d.next && d.next.team === teamId && d.next.seat === 'race';
  if (slot < 0 && !due) return null;
  const base = { id, name: p.name, driver: d.id, driverName: `${d.first} ${d.last}`.trim(), driverLast: d.last, when: slot >= 0 ? 'now' : 'next', slot: slot >= 0 ? slot : null };
  if (p.team === teamId) return { ...base, status: 'here', paired: slot >= 0 && team.staff.re[slot] === id };
  if (p.next && p.next.team === teamId) return { ...base, status: 'coming', from: p.next.from };
  const t = bondTerms(p), now = slot >= 0;
  const end = now && state.phase !== 'offseason' ? state.season + BOND_YEARS - 1 : state.season + BOND_YEARS;
  const who = (sid) => { const x = P(state, sid); return x ? x.name : null; };
  const carOf = (k) => { const x = team.drivers[k] && state.drivers[team.drivers[k]]; return x ? x.last : null; };
  // who makes way: the engineer on his driver's car today. When the driver is still to arrive, the car he takes is the one of the
  // driver he replaces if that is known, otherwise the first car.
  const h = now ? slot : Math.max(0, (team.drivers || []).indexOf(d.next.replaces || ''));
  const cur = team.staff.re[h] || null, other = team.staff.re[1 - h] || null;
  const sev = (sid) => (now ? staffSeverance(state, sid) : 0);
  const choices = !cur ? [{ out: null, outName: null, severance: 0, moves: null, movesName: null, car: null }]
    : !other ? [{ out: null, outName: null, severance: 0, moves: cur, movesName: who(cur), car: carOf(1 - h) }, { out: cur, outName: who(cur), severance: sev(cur), moves: null, movesName: null, car: null }]
      : [{ out: cur, outName: who(cur), severance: sev(cur), moves: null, movesName: null, car: null }, { out: other, outName: who(other), severance: sev(other), moves: cur, movesName: who(cur), car: carOf(1 - h) }];
  // Each choice says what it costs today and whether the team can pay it. The default is the first the team can afford; when it can
  // afford none the offer is not ok and the reason names the cheapest.
  for (const c of choices) { c.due = t.buyout + c.severance; c.ok = S.chargeCheck(state, teamId, c.due, { capped: false }).ok; }
  const cheapest = choices.reduce((a, c) => (c.due < a.due ? c : a), choices[0]);
  const pick = choices.find((c) => c.ok) || cheapest;
  return { ...base, status: 'offer', starts: now ? state.date : `${state.season + 1}-01-01`, from: p.team || null, current: p.team ? { salary: p.salary, end: p.end } : null,
    buyout: t.buyout, salary: t.salary, fair: t.fair, years: BOND_YEARS, end, choices, out: pick.out, total: pick.due,
    ok: pick.ok, reason: pick.ok ? null : `You cannot afford the ${S.fmtMoney(cheapest.due)} it costs today.` };
}
// Puts him on his driver's car (slot h). `out` is the engineer who leaves; anyone else in the way moves to the other car.
function bondSeat(state, p, teamId, h, out, terms) {
  const team = state.teams[teamId], cur = team.staff.re[h] || null, other = team.staff.re[1 - h] || null;
  let cost = 0, left = null;
  if (cur) {
    const goes = !other ? (out === cur ? cur : null) : out === other ? other : cur;
    if (goes) { left = P(state, goes); cost = Math.max(0, dismiss(state, left, true)); }
    if (team.staff.re[h]) { setSlot(team, 're', 1 - h, cur); team.staff.re[h] = null; }      // he moves to the other car; that pairing starts again
  }
  hire(state, p, teamId, 're', h, terms);
  if (bonded(p.id, team.drivers[h])) team.staff.rap[h] = 10;
  return { cost, left };
}
// Signs him on the terms of bondOffer. opts.out: the id of the engineer who makes way (one of the offer's choices; default the first).
export function signBond(state, opts = {}) {
  const teamId = opts.teamId || state.teamId, id = opts.id || 'peter-bonnington';
  const o = bondOffer(state, teamId, id);
  if (!o) return { ok: false, reason: 'That is only open to the team that runs his driver.' };
  if (o.status !== 'offer') return { ok: false, reason: o.status === 'here' ? `${o.name} already works for you.` : `${o.name} joins you on ${S.fmtDate(o.from)}.` };
  const pick = o.choices.find((c) => c.out === (opts.out === undefined ? o.out : opts.out)) || o.choices[0];
  const due = o.buyout + pick.severance;
  if (!S.chargeCheck(state, teamId, due, { capped: false }).ok) return { ok: false, reason: `You cannot afford the ${S.fmtMoney(due)} it costs today.` };
  const p = P(state, id), old = p.team;
  if (o.buyout) {
    S.charge(state, teamId, o.buyout, { cat: 'staff', label: `Buyout, ${p.name}`, capped: false, force: true });
    if (old && state.teams[old]) S.income(state, old, o.buyout, { cat: 'transfers', label: `Buyout, ${p.name}` });
  }
  const terms = { salary: o.salary, end: o.end };
  let cost = o.buyout, joins = state.date;
  if (o.when === 'now') {
    cost += bondSeat(state, p, teamId, o.slot, pick.out, terms).cost;
    S.log(state, `${p.name} joins ${teamLabel(state, teamId)} as ${o.driverName}'s race engineer`);
  } else {
    leave(state, p); p.st = 'leave'; talksClear(p);
    p.next = { team: teamId, role: 're', slot: null, salary: o.salary, end: o.end, from: o.starts, bond: o.driver, out: pick.out || null };
    joins = o.starts;
    S.log(state, `${p.name} ${old ? `leaves ${teamLabel(state, old)} and ` : ''}will join ${teamLabel(state, teamId)} with ${o.driverName}`);
  }
  if (old && !isPlayerTeam(state, old)) aiFill(state, old, 're');
  if (isPlayerTeam(state, teamId)) bondNoteClear(state, id);
  return { ok: true, joins, cost, buyout: o.buyout, out: pick.out || null, moves: pick.moves || null };
}
// The day a bonded engineer on leave starts: on his driver's car. He waits while the driver is still due to arrive; if the driver
// is not coming after all he starts on the car that needs him most.
function bondArrive(state, p) {
  const n = p.next, team = state.teams[n.team], d = state.drivers[n.bond];
  let h = (team.drivers || []).indexOf(n.bond);
  if (h < 0 && d && d.next && d.next.team === n.team && d.next.seat === 'race') return false;
  const withDriver = h >= 0;
  if (h < 0) { const r = team.staff.re.map((x) => P(state, x)); h = !r[0] ? 0 : !r[1] ? 1 : r[0].rating.overall <= r[1].rating.overall ? 0 : 1; }
  const out = withDriver ? n.out : team.staff.re[h];
  const r = bondSeat(state, p, n.team, h, out, { salary: n.salary, end: n.end });
  if (isPlayerTeam(state, n.team)) {
    if (r.left) S.inbox(state, { from: 'Human resources', cat: 'people', title: `${r.left.name} leaves as ${p.name} arrives`, body: r.cost > 0 ? `Severance of ${S.fmtMoney(r.cost)} has been paid.` : 'No severance was due.' });
    S.inbox(state, { from: 'Human resources', cat: 'people', title: `${p.name} starts work`, link: { screen: 'staff', params: { tab: 'team' } },
      body: withDriver ? `${p.name} starts today as ${d.first} ${d.last}'s race engineer. Their rapport is settled from the first race.` : `${p.name} starts today as race engineer.` });
  }
  return true;
}
// One inbox note on the day the offer first opens to the player's team (also on load, and at the start of a career that has it).
// The flag in state.people is cleared when the team no longer has the driver, so a later reunion is announced again.
// The note says "sign him on the Staff screen", so it goes from the inbox the moment that is no longer true: he has signed, or the
// offer has lapsed because the driver left.
const bondNoteTitle = (state, id) => { const p = P(state, id), d = p && state.drivers[BONDS[id].driver]; return p && d ? `${lastOf(p)} will join you for ${d.last}` : null; };
function bondNoteClear(state, id) {
  const title = bondNoteTitle(state, id); if (!title || !Array.isArray(state.inbox)) return;
  if (state.inbox.some((m) => m.from === 'Human resources' && m.title === title)) state.inbox = state.inbox.filter((m) => !(m.from === 'Human resources' && m.title === title));
}
export function bondNote(state) {
  if (!state.people || !state.staff || !state.drivers || !state.teams[state.teamId]) return;
  for (const id of Object.keys(BONDS)) {
    const o = bondOffer(state, state.teamId, id);
    if (!o || o.status !== 'offer') bondNoteClear(state, id);
    if (!o) { delete state.people.bond; continue; }
    if (o.status !== 'offer' || state.people.bond) continue;
    state.people.bond = state.date;
    const paid = o.buyout ? `a ${S.fmtMoney(o.buyout)} buyout to ${teamLabel(state, o.from)} and a salary of ${S.fmtMoney(o.salary)} a year to ${o.end}` : `a salary of ${S.fmtMoney(o.salary)} a year to ${o.end}`;
    S.inbox(state, { from: 'Human resources', cat: 'people', title: `${lastOf(P(state, id))} will join you for ${o.driverLast}`, link: { screen: 'staff', params: { tab: 'team' } },
      body: `${o.name} ran ${o.driverName}'s car at Mercedes for twelve seasons and six titles. ${o.when === 'now' ? `With ${o.driverLast} in your car` : `With ${o.driverLast} signed for ${state.season + 1}`} he will join you whatever his contract says. The price is higher than a normal move: ${paid}. ${o.when === 'now' ? `He starts at once on ${o.driverLast}'s car` : `He starts with ${o.driverLast} on ${S.fmtDate(o.starts)}`} and their rapport is settled from the first race. Sign him on the Staff screen.` });
  }
}
// A rival that has the driver under contract beyond this season may make the same move at the turn of the year. Never from the
// player's team, and never for a team the driver is about to leave (his last contracted year, an open option, a signed move).
function aiBond(state) {
  for (const [id, b] of Object.entries(BONDS)) {
    const p = P(state, id), d = state.drivers[b.driver];
    if (!p || !d || p.next || (p.st !== 'active' && p.st !== 'free') || d.role !== 'race' || !d.team) continue;
    const teamId = d.team, team = state.teams[teamId], c = d.contract, h = team ? team.drivers.indexOf(d.id) : -1;
    if (h < 0 || !team.staff || isPlayerTeam(state, teamId)) continue;
    // both already at the same rival team but on different cars: the engineers change cars
    if (p.team === teamId) { if (team.staff.re[h] !== p.id) { swapEngineers(state, teamId); team.staff.rap[h] = 10; } continue; }
    if (isPlayerTeam(state, p.team) || d.next || d.retiring || !c || c.end <= state.season || c.option || c.standIn) continue;
    if (S.rand(state, STREAM) >= BOND_AI_CHANCE) continue;
    const t = bondTerms(p), old = p.team, cur = P(state, team.staff.re[h]);
    if (t.buyout) { S.charge(state, teamId, t.buyout, { cat: 'staff', label: `Buyout, ${p.name}`, capped: false, force: true }); if (old && state.teams[old]) S.income(state, old, t.buyout, { cat: 'transfers', label: `Buyout, ${p.name}` }); }
    if (cur) leave(state, cur);
    hire(state, p, teamId, 're', h, { salary: t.salary, end: state.season + BOND_YEARS - 1 });
    team.staff.rap[h] = 10;
    S.log(state, `${p.name} rejoins ${d.first} ${d.last} at ${teamLabel(state, teamId)} as his race engineer`);
    if (old) aiFill(state, old, 're');
  }
}

// ---------- rival teams ----------
function aiFill(state, teamId, role) {
  const team = state.teams[teamId];
  const slots = role === 're' ? [0, 1] : [0];
  for (const slot of slots) {
    if (getSlot(team, role, slot)) continue;
    const pool = Object.values(state.staff).filter((p) => p.role === role && p.st === 'free' && !p.next && p.fin == null && age(state, p) < 66)
      .map((p) => ({ p, score: p.rating.overall + (staffInterest(state, p.id, teamId).score - 50) * 0.1 + 3 * S.rand(state, STREAM) })).sort((a, b) => b.score - a.score);
    const p = pool.length ? pool[0].p : makeStaff(state, role);
    hire(state, p, teamId, role, slot, { salary: staffSalary(role, p.rating.overall), end: state.season + 2 + Math.floor(S.rand(state, STREAM) * 2) });
    S.log(state, `${teamLabel(state, teamId)} appoint ${p.name} as ${ROLE_NAME[role].toLowerCase()}`);
  }
}

// Every day: people coming off gardening leave start work.
export function staffDay(state) {
  for (const p of Object.values(state.staff)) {
    if (p.st !== 'leave' || !p.next || p.next.from > state.date) continue;
    const n = p.next, team = state.teams[n.team]; if (!team) { p.next = null; p.st = 'free'; continue; }
    if (n.bond) { bondArrive(state, p); continue; }
    const cur = getSlot(team, n.role, n.slot);
    if (cur) { const old = P(state, cur); const cost = dismiss(state, old, true); if (isPlayerTeam(state, n.team) && old) S.inbox(state, { from: 'Human resources', cat: 'people', title: `${old.name} leaves as ${p.name} arrives`, body: cost > 0 ? `Severance of ${S.fmtMoney(cost)} has been paid.` : 'No severance was due.' }); }
    hire(state, p, n.team, n.role, n.slot, { salary: n.salary, end: n.end });
    if (isPlayerTeam(state, n.team)) S.inbox(state, { from: 'Human resources', cat: 'people', title: `${p.name} starts work`, body: `${p.name} has completed gardening leave and starts today as ${ROLE_NAME[n.role].toLowerCase()}.`, link: { screen: 'staff', params: {} } });
  }
}

// New season: contracts, retirements, a little movement between rival teams, fresh faces when the market is thin.
export function staffNewSeason(state) {
  const Y = state.season;
  for (const p of Object.values(state.staff)) {
    // Update 14: a generated person who retired stays for RETIRED_KEEP seasons so that the player can ask him back, then goes
    if (p.st === 'retired') { if ((p.gen || !staffData[p.id]) && Y - (p.retired == null ? Y : p.retired) > RETIRED_KEEP) delete state.staff[p.id]; continue; }
    if (!talksBlocked(state, p)) talksClear(p);            // a wait that has run out is forgotten with the old season; one still running carries on
    const a = age(state, p);
    // experience still adds a little until the mid fifties, then it fades
    const drift = a < 50 ? 0.25 : a < 58 ? 0 : -0.5;
    // Update 16: someone whose data says holds keeps his ratings (the same numbers are drawn, so nobody else's year changes)
    const holds = !!(staffData[p.id] || {}).holds;
    if (drift && S.rand(state, STREAM) < 0.6) { for (const k of Object.keys(p.rating)) { const v = clamp(Math.round((p.rating[k] + drift * (0.5 + S.rand(state, STREAM))) * 10) / 10, 40, 99); if (!holds) p.rating[k] = v; } }
    // retirement comes gradually: race engineers leave the pit wall earlier, principals stay longest
    const base = isLead(p) ? 66 : p.role === 're' ? 54 : 60;
    const chance = a >= base + 9 ? 1 : a >= base + 5 ? 0.45 : a >= base + 2 ? 0.2 : a >= base ? 0.08 : 0;
    // someone with a bond stays in the paddock for as long as his driver races (BONDS below)
    // p.stay (Update 15): a season he has given his word to see out. Until it is over he does not retire.
    const held = bondHolds(state, p) || (p.stay != null && p.team && p.stay >= Y);
    if (p.stay != null && p.stay < Y) delete p.stay;
    const mine = p.team && isPlayerTeam(state, p.team), both = mine && p.role === 'tp';
    // Update 14: a final contract (the comeback section). While it runs nobody retires, whatever his age; when it is over he stops for good.
    const fin = p.fin != null, over = fin && p.fin < Y;
    if (over) {
      const teamId = p.team;
      if (teamId) { if (isPlayerTeam(state, teamId)) S.inbox(state, { from: 'Human resources', cat: 'people', decision: true, title: `${p.name} retires`, body: `The final contract as ${ROLE_NAME[p.role].toLowerCase()} ended with the ${Y - 1} season. ${lastOf(p)} has stopped for good. ${both ? 'You hold both roles again. You can appoint a new team principal on the Staff screen.' : 'Appoint a successor on the Staff screen.'}`, link: { screen: 'staff', params: both ? { tab: 'team' } : { tab: 'market', role: p.role } } }); else S.log(state, `${p.name} retires as ${ROLE_NAME[p.role].toLowerCase()} of ${teamLabel(state, teamId)}`); leave(state, p); }
      p.st = 'retired'; p.next = null; p.retired = Y - 1; if (teamId) p.lastTeam = teamId;
      continue;
    }
    const out = !fin && !held && p.st === 'free' && (a >= base + 2 || (p.idle = (p.idle || 0) + 1) >= (p.gen ? 3 : 6));
    if (out || (!fin && !held && p.st !== 'leave' && !p.next && chance && S.rand(state, STREAM) < chance)) {
      const teamId = p.team;
      if (teamId) { if (isPlayerTeam(state, teamId)) S.inbox(state, { from: 'Human resources', cat: 'people', decision: true, title: `${p.name} retires`, body: `Your ${ROLE_NAME[p.role].toLowerCase()} has retired. ${both ? 'You hold both roles again. ' : ''}You can ask ${lastOf(p)} back for one or two final seasons, or appoint a successor. Both are on the Staff screen.`, link: { screen: 'staff', params: { back: p.id } } }); else S.log(state, `${p.name} retires as ${ROLE_NAME[p.role].toLowerCase()} of ${teamLabel(state, teamId)}`); leave(state, p); }
      // someone the game made up who never held a post goes as before; everyone else stays in the records as retired
      if ((p.gen || !staffData[p.id]) && !teamId && !p.lastTeam) delete state.staff[p.id]; else { p.st = 'retired'; p.next = null; p.retired = Y - 1; if (teamId) p.lastTeam = teamId; }
      continue;
    }
    if (!p.team || p.end == null || p.end >= Y) continue;
    // contract ran out with last season
    if (isPlayerTeam(state, p.team)) {
      S.inbox(state, { from: 'Human resources', cat: 'people', decision: true, title: `${p.name} has left the team`, body: `The contract as ${ROLE_NAME[p.role].toLowerCase()} ended with the ${Y - 1} season and was not renewed. ${both ? 'You hold both roles again.' : 'A deputy covers until you appoint someone.'}`, link: { screen: 'staff', params: {} } });
      leave(state, p);
    } else if (!isLead(p) && !bondPaired(state, p) && (S.rand(state, STREAM) < 0.1 || betterFree(state, p))) { S.log(state, `${p.name} leaves ${teamLabel(state, p.team)}`); leave(state, p); }
    else { p.end = Y + 1 + Math.floor(S.rand(state, STREAM) * 3); p.salary = Math.max(p.salary, staffSalary(p.role, p.rating.overall)); }
  }
  aiBond(state);
  // a stronger team takes a good person from a weaker one now and then (never one half of a bonded pair, see BONDS)
  const ai = Object.keys(state.teams).filter((id) => !isPlayerTeam(state, id)).sort((a, b) => teamAppeal(state, b) - teamAppeal(state, a));
  let moves = 0;
  for (const teamId of ai) {
    if (moves >= 2 || S.rand(state, STREAM) > 0.3) continue;
    const role = ROLES[Math.floor(S.rand(state, STREAM) * ROLES.length)], team = state.teams[teamId];
    const slot = role === 're' ? Math.floor(S.rand(state, STREAM) * 2) : 0, cur = P(state, getSlot(team, role, slot));
    const target = Object.values(state.staff).filter((p) => p.role === role && p.st === 'active' && p.team && p.team !== teamId && !isPlayerTeam(state, p.team) && teamAppeal(state, p.team) < teamAppeal(state, teamId) - 12 && p.rating.overall > (cur ? cur.rating.overall + 3 : DEPUTY) && !bondPaired(state, p))
      .sort((a, b) => b.rating.overall - a.rating.overall)[0];
    if (!target || bondPaired(state, cur)) continue;
    const from = target.team;
    if (cur) leave(state, cur);
    hire(state, target, teamId, role, slot, { salary: Math.round(target.salary * 1.2 / 25e3) * 25e3, end: Y + 2 });
    S.log(state, `${target.name} moves from ${teamLabel(state, from)} to ${teamLabel(state, teamId)} as ${ROLE_NAME[role].toLowerCase()}`);
    aiFill(state, from, role); moves++;
  }
  // fill every gap at rival teams, including a missing principal
  for (const teamId of ai) {
    const team = state.teams[teamId];
    for (const role of ROLES) aiFill(state, teamId, role);
    if (!team.staff.tp) { const pool = Object.values(state.staff).filter((p) => p.role === 'tp' && p.st === 'free' && !p.next && p.fin == null).sort((a, b) => b.rating.overall - a.rating.overall); const p = pool[0] || makeStaff(state, 'tp'); hire(state, p, teamId, 'tp', 0, { salary: p.salary, end: Y + 2 }); S.log(state, `${teamLabel(state, teamId)} name ${p.name} team principal`); }
  }
  // new people come through every year (promoted deputies, arrivals from other series), and the market never runs dry
  for (const role of ROLES) {
    const n = Object.values(state.staff).filter((p) => p.role === role && p.st === 'free' && !p.next).length;
    const add = Math.max(n < 6 && S.rand(state, STREAM) < (role === 're' ? 0.9 : 0.6) ? 1 : 0, 3 - n);
    for (let i = 0; i < add; i++) makeStaff(state, role);
  }
}

// A rival team lets someone go at the end of a contract when a clearly better person is free.
function betterFree(state, p) {
  return Object.values(state.staff).some((o) => o.role === p.role && o.st === 'free' && !o.next && o.fin == null && o.rating.overall >= p.rating.overall + 4 && age(state, o) < 60 && staffInterest(state, o.id, p.team).score >= 45);
}
// Staff of the player whose deals end this season (for the mid-season reminder).
export function expiringStaff(state, teamId) { return staffIds(state.teams[teamId]).map((id) => P(state, id)).filter((p) => p && (p.role !== 'tp' || isPlayerTeam(state, teamId)) && p.role !== 'ceo' && p.end != null && p.end <= state.season); }
// A rival may tempt away one of the player's people in the last year of a contract. Called weekly late in the season.
export function aiStaffApproach(state) {
  if (state.phase !== 'season' || S.seasonProgress(state) < 0.6) return;
  for (const p of expiringStaff(state, state.teamId)) {
    if (p.fin != null || p.warned === state.season || S.rand(state, STREAM) > 0.06) continue;
    const suitors = Object.keys(state.teams).filter((id) => !isPlayerTeam(state, id) && teamAppeal(state, id) >= teamAppeal(state, state.teamId) - 10);
    if (!suitors.length) continue;
    p.warned = Y(state);
    S.inbox(state, { from: 'Human resources', cat: 'people', decision: true, title: `${p.name} has interest from rivals`, body: `The contract ends after this season and other teams are asking. Renew now to keep ${p.name}.`, link: { screen: 'staff', params: {} } });
  }
}
const Y = (state) => state.season;

// The same routine decisions for the player's team (headless careers and tests only): fill empty roles, extend deals that are running out.
export function autoStaff(state, teamId = state.teamId) {
  const team = state.teams[teamId]; if (!team || !team.staff) return;
  const coming = (role, slot) => Object.values(state.staff).some((p) => p.next && p.next.team === teamId && p.next.role === role && (p.next.slot || 0) === slot);
  for (const role of ROLES) { const slots = role === 're' ? [0, 1] : [0]; if (slots.some((s) => !getSlot(team, role, s) && !coming(role, s))) aiFill(state, teamId, role); }
  if (state.phase === 'offseason') for (const p of expiringStaff(state, teamId)) { if (p.fin != null || age(state, p) >= (p.role === 're' ? 61 : 67)) continue; p.end = state.season + 2; p.salary = Math.max(p.salary, staffSalary(p.role, p.rating.overall)); }
}
