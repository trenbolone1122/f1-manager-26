// F1 Manager 26: the people department (fm_people_dept). Drivers, senior staff, the academy and the junior ladder.
// Pure logic, plain JSON state: state.drivers, state.staff, state.people, and on every team drivers[2], reserve, academy[], staff{}.
// The screens import the named exports; game.js calls the hooks of the default export.
import { S, age } from './people/base.js';
import * as B from './people/base.js';
import * as DR from './people/drivers.js';
import * as MK from './people/market.js';
import * as ST from './people/staff.js';
import * as AC from './people/academy.js';
import * as EN from './people/entry.js';
import * as TI from './people/ties.js';
import * as MV from './people/moves.js';
import * as CB from './people/comeback.js';
import { SKILLS } from './people/gen.js';

export * from './people/drivers.js';
export * from './people/market.js';
export * from './people/staff.js';
export * from './people/academy.js';
export * from './people/entry.js';
export * from './people/ties.js';
export * from './people/moves.js';
export * from './people/comeback.js';
export * from './people/practice.js';
export * from './people/profile.js';
export { makeName, makeJunior, makeStaff, staffSalary, SKILLS } from './people/gen.js';
export { age, ageOn, teamAppeal, teamLabel, isPlayerTeam, marketSalary, reserveSalary, helmetFor, perk, careerBase, CAREER_2025, RETRY_DAYS, COOL_DAYS } from './people/base.js';

DR.setStaffDev(ST.staffEffect);

// ---------- queries other departments use ----------
// Yearly pay of the two race drivers, the reserve and the senior staff.
export const salaryBill = (state, teamId) => DR.driverSalaries(state, teamId) + ST.staffSalaries(state, teamId);
// Things the manager should deal with, most urgent first: [{ level: 'bad'|'warn'|'info', text, screen, params }]
export function lineupIssues(state, teamId = state.teamId) {
  const t = state.teams[teamId], out = []; if (!t || !state.drivers) return out;
  const Y = state.season, late = state.phase === 'offseason' || (state.phase === 'season' && S.seasonProgress(state) >= 0.5);
  const plan = MK.seatPlan(state, teamId);
  for (const [slot, id] of (t.drivers || []).entries()) {
    const d = DR.D(state, id); if (!d) { out.push({ level: 'bad', text: 'A race seat is empty.', screen: 'drivers' }); continue; }
    if (plan.bookings[slot] && !d.retiring) continue;
    if (d.contract && d.contract.standIn) out.push({ level: 'warn', text: `${DR.fullName(d)} is on a stand-in deal to the end of the season.`, screen: 'drivers', params: { tab: 'market' } });
    else if (d.retiring) {
      // Update 15: once the manager has agreed there is nothing to say; with the seat already filled it is news, not a task
      if (d.farewell != null) continue;
      if (plan.bookings[slot] || plan.open === 0) out.push({ level: 'info', text: `${DR.fullName(d)} retires after this season. His seat is filled for ${Y + 1}.`, screen: 'drivers' });
      else out.push({ level: 'warn', text: `${DR.fullName(d)} retires after this season.`, screen: 'drivers', params: { tab: 'market' } });
    }
    else if (d.next && d.next.team !== teamId) out.push({ level: 'warn', text: `${DR.fullName(d)} leaves for ${DR.teamLabel(state, d.next.team)} after this season.`, screen: 'drivers', params: { tab: 'market' } });
    else if (!d.next && d.contract && d.contract.end <= Y && late) out.push({ level: 'warn', text: `${DR.fullName(d)} is out of contract after this season.`, screen: 'drivers' });
  }
  if (late && plan.open > 0 && !out.some((i) => i.level !== 'info')) out.push({ level: 'warn', text: `A race seat is open for ${Y + 1}.`, screen: 'drivers', params: { tab: 'market' } });
  if (!t.reserve) out.push({ level: 'info', text: 'You have no reserve driver.', screen: 'drivers', params: { tab: 'market', seat: 'reserve' } });
  const s = t.staff || {};
  const gaps = [['td', s.td], ['aero', s.aero], ['re', (s.re || [])[0]], ['re', (s.re || [])[1]], ['sd', s.sd]].filter((x) => !x[1]);
  for (const [role] of gaps) out.push({ level: 'warn', text: `No ${ST.ROLE_NAME[role].toLowerCase()}. A deputy is covering.`, screen: 'staff', params: { tab: 'market', role } });
  if (late) for (const p of ST.expiringStaff(state, teamId)) if (!p.next) out.push({ level: 'info', text: `${p.name} is out of contract after this season.`, screen: 'staff' });
  if (state.phase === 'season') { const r = AC.rookieOutings(state, teamId); if (r.remaining > 0 && S.roundsLeft(state) <= r.remaining + 3) out.push({ level: 'warn', text: `${r.remaining} rookie practice ${r.remaining === 1 ? 'outing' : 'outings'} still to run.`, screen: 'academy' }); }
  const rank = { bad: 0, warn: 1, info: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}
// Number for the navigation badge of a screen.
export const issueCount = (state, screen) => lineupIssues(state).filter((i) => i.screen === screen && i.level !== 'info').length;

// ---------- hooks ----------
// Championships won in this career are recorded by game.js (state.records.drivers[id].t) just before the season-end hook.
// A driver's title count is his real total at the end of 2025 plus those. The same line repairs saves made before this existed.
function syncTitles(state) {
  const rec = (state.records && state.records.drivers) || {};
  for (const [id, r] of Object.entries(rec)) {
    const d = r && r.t > 0 && state.drivers[id]; if (!d || !d.stats) continue;
    const want = B.careerBase(id).titles + r.t;
    if (d.stats.titles !== want) d.stats.titles = want;
  }
}
function init(state) {
  state.people = { v: B.CAREER_2025 ? 9 : 2 };
  DR.initDrivers(state);
  ST.initStaff(state);
  AC.initAcademy(state);
  TI.initTies(state);
}
function migrate(state) {
  if (!state.drivers || !state.staff) { init(state); return; }
  if (!state.people) state.people = { v: 1 };
  for (const t of Object.values(state.teams)) { if (!t.academy) t.academy = []; if (t.reserve === undefined) t.reserve = null; }
  if ((state.people.v || 1) < 2) {
    // One-time fixes for saves made before version 2: an experienced reserve is not an academy member, and release fees have a ceiling.
    for (const d of Object.values(state.drivers)) if (d.acad && d.role === 'reserve' && (d.stats.starts || 0) > 2 && age(state, d) > 25) delete d.acad;
    for (const d of Object.values(state.drivers)) for (const c of [d.contract, d.next]) if (c && c.release > 120e6) c.release = 120e6;
    state.people.v = 2;
  }
  if (state.people.v < 3 && B.CAREER_2025) {
    // One-time rebase for saves made before version 3. Career totals used to start from the real figures after Round 20 of 2026;
    // they now start from the end of 2025, so the 2026 season is counted once (the one played in this career).
    for (const d of Object.values(state.drivers)) {
      if (d.gen || !d.stats) continue;
      const was = B.careerBefore(d.id), now = B.careerBase(d.id);
      for (const k of Object.keys(now)) if (was[k] !== now[k]) d.stats[k] = Math.max(0, (d.stats[k] || 0) - was[k] + now[k]);
      if (state.season === 2026 && d.role !== 'retired') d.rookie = now.starts <= 2;
    }
    state.people.v = 3;
  }
  if (state.people.v === 3) {
    // One-time fix for saves made before version 4: a driver who had retired in real life before the career starts is not a free agent.
    for (const d of Object.values(state.drivers)) { const y = DR.retiredAtStart(d.id); if (y && d.role === 'free' && !d.next) { DR.retire(state, d); d.retired = y; } }
    state.people.v = 4;
  }
  if (state.people.v === 4) {
    // One-time addition for saves made before version 5: driver options (world.js DRIVER_CONTRACTS[].option) on contracts that are
    // still the ones the career started with.
    for (const [id, dc] of Object.entries(B.DRIVER_CONTRACTS || {})) {
      const d = state.drivers[id], c = d && d.contract, home = (B.TEAMS.find((t) => t.drivers.includes(id)) || {}).id;
      if (!dc.option || !c || c.option || d.role !== 'race' || d.next || !c.est || c.team !== home || c.end < dc.option.season || state.season >= dc.option.season) continue;
      c.option = { ...dc.option };
    }
    optionNotes(state);
    state.people.v = 5;
  }
  if (state.people.v === 5) {
    // One-time change for saves made before version 6 (second chance in talks, base.js). Anyone still cooling off after failed talks
    // had been given the long wait at once. It now counts as a first failure: the wait is RETRY_DAYS from the day the talks ended,
    // or is over today if that day has passed, and one more attempt is open.
    for (const x of [...Object.values(state.drivers), ...Object.values(state.staff)]) {
      if (x.talk || !x.cool) continue;
      if (x.cool <= state.date) { delete x.cool; continue; }
      const on = S.addDays(x.cool, -B.COOL_DAYS), until = S.addDays(on, B.RETRY_DAYS);
      x.cool = until > state.date ? until : state.date;
      x.talk = { n: 1, on, y: state.season, note: 1 };
    }
    state.people.v = 6;
  }
  if (state.people.v === 6) { update14(state); state.people.v = 7; }
  if (state.people.v === 7) { ST.update15(state); state.people.v = 8; }      // chief executives and team principals (staff.js)
  if (state.people.v === 8) { update16(state); state.people.v = 9; }         // Adrian Newey's figures (staff.js)
  careerSteps(state);
  // Update 13: a save made before driver ties gets the real ones (ties.js), once. Nobody moves.
  if (!state.people.ties) TI.initTies(state, { migrate: true });
  syncTitles(state);
  ST.bondNote(state);       // Update 10: a career that already has Hamilton hears about Bonnington on load, once
}
// Per-career instructions. A step is for one career only (state.meta.id), runs once when that career is loaded, after the
// migrations, makes no random draws and is flagged in state.people.steps[key] with the game date it ran on (or 'skipped' when the
// career was no longer in the state the step is written for), so a second load changes nothing. No other career is touched.
//
//   career            key           what it does
//   fm3b3ymuv2v2ii    u15-newey     The owner of this career asked to be chief executive with Adrian Newey as team principal
//                                   (Update 15). While he still runs Aston Martin: state.manager.post becomes 'ceo' and Newey
//                                   returns as team principal under his real title, on a normal contract to the end of 2029 (not
//                                   a final seasons deal: the final seasons rule applies when he retires later). Pay is the
//                                   staff scale for his technical post, $7.6M a year, an estimate. Nothing is charged today and
//                                   nobody else moves. If the player had already brought him back as technical director, he
//                                   moves across to team principal and keeps the seasons and pay agreed; technical director is
//                                   then open. One inbox note.
export const CAREER_STEPS = [
  { career: 'fm3b3ymuv2v2ii', key: 'u15-newey', run: neweyPrincipal },
];
function careerSteps(state) {
  const id = state.meta && state.meta.id; if (!id || !state.people) return;
  for (const step of CAREER_STEPS) {
    if (step.career !== id) continue;
    const done = state.people.steps || (state.people.steps = {});
    if (done[step.key]) continue;
    done[step.key] = step.run(state) ? state.date : 'skipped';
  }
}
function neweyPrincipal(state) {
  if (state.teamId !== 'astonmartin') return false;
  const r = ST.installPrincipal(state, 'adrian-newey', { end: 2029 });
  if (!r.ok) return false;
  const pay = `${S.fmtMoney(r.salary)} a year (an estimate)`, td = state.staff['enrico-cardile'];
  const open = r.kind === 'moved' ? ` The post of technical director is open: ${td && td.st === 'free' && !td.next ? 'Enrico Cardile is a free agent and can be signed again' : 'appoint one'} on the Staff screen.` : '';
  S.inbox(state, { from: 'Board', cat: 'people', title: 'You are chief executive. Adrian Newey is team principal.', link: { screen: 'staff', params: { tab: 'team' } },
    body: `You run the business and still decide on drivers, staff, money and the car. Newey leads the race team and the design office under contract to the end of ${r.end} at ${pay}, and you can take the role back on the Staff screen.${open}` });
  return true;
}
// Update 16: the ratings of ST.update16 and, when that person leads the player's technical office, one note that says what he adds.
function update16(state) {
  const ids = ST.update16(state), e = ST.techLeadFigures(state, state.teamId);
  if (!e || !e.gift || !ids.includes(e.id)) return;
  const p = state.staff[e.id], f = Object.fromEntries(e.figs.map((x) => [x.key, Math.abs(x.pct)]));
  S.inbox(state, { from: 'Technical office', cat: 'people', title: `${p.name}: what he adds to the car`, link: { screen: 'staff', params: { tab: 'team' } },
    body: `${p.name} is rated ${Math.round(p.rating.overall)} as ${ST.ROLE_NAME[p.role].toLowerCase()} (an estimate). Against the same team without him, design work takes ${f.time}% less time, a project finds ${f.gain}% more, an upgrade fails ${f.fail}% less often and reliability work is ${f.rel}% better. The Staff and Development screens show it.` });
}
// One-time changes for saves made before version 7 (Update 14). No random draws, nobody moves, no contract changes.
//   Marc Hynes       rated 85 overall as sporting director, wherever he works: his three skills rise by what the overall lacks
//   Lewis Hamilton   age takes nothing from him before the 2032 season is over (drivers.js AGELESS). What it has already taken comes
//                    back: every number and his potential are lifted to at least the values the career started with. Only ageing
//                    and the small winter swing ever lower a driver's rating, so nothing else is undone. An announced retirement
//                    is withdrawn, and if he had retired he is a free agent again.
//   a note           the player hears once that people who stop can be asked for one or two final seasons
function update14(state) {
  const h = state.staff['marc-hynes'];
  if (h && h.rating && h.rating.overall < 85) {
    const up = 85 - h.rating.overall;
    for (const k of SKILLS[h.role] || []) if (h.rating[k] != null) h.rating[k] = Math.min(99, Math.round((h.rating[k] + up) * 10) / 10);
    h.rating.overall = 85;
  }
  const d = state.drivers.hamilton, first = DR.AGELESS.hamilton, lines = [];
  if (d && (state.season < first || (state.season === first && state.phase !== 'offseason'))) {
    const src = DR.startRating('hamilton');
    if (d.role === 'retired') { DR.unretire(state, d); delete d.retired; lines.push('Lewis Hamilton has come out of retirement and is a free agent.'); }
    if (d.retiring && state.season < first) { delete d.retiring; if (d.team === state.teamId) lines.push(`Lewis Hamilton has withdrawn his retirement. His contract still ends with the ${state.season} season.`); }
    if (src) {
      for (const k of Object.keys(src.rating)) if (d.rating[k] == null || d.rating[k] < src.rating[k]) d.rating[k] = src.rating[k];
      if ((d.potential || 0) < src.potential) d.potential = src.potential;
    }
  }
  if (!B.CAREER_2025) return;
  const mine = (state.teams[state.teamId] || {}).drivers || [];
  const stopping = mine.map((id) => DR.D(state, id)).filter((x) => x && x.retiring).map((x) => DR.fullName(x));
  const post = Object.values(state.staff).filter((p) => p.st === 'retired' && ST.staffComebackInfo(state, p.id).ok).sort((a, b) => ST.staffComebackInfo(state, b.id).overall - ST.staffComebackInfo(state, a.id).overall)[0];
  if (stopping.length) lines.push(`${stopping.join(' and ')} ${stopping.length === 1 ? 'has' : 'have'} announced ${stopping.length === 1 ? 'his' : 'their'} retirement: ask on the Drivers screen, under Market and Retired.`);
  if (post) lines.push(`Retired staff are on the Staff screen under Retired. ${post.name} is among them.`);
  S.inbox(state, { from: 'Driver management', cat: 'people', title: 'Final seasons', link: { screen: 'drivers', params: { tab: 'market', kind: 'retired' } },
    body: ['A driver or member of staff who stops can now be asked for one or two final seasons with you. They always say yes.', ...lines].join(' ') });
}
// Tells the player about a driver whose option year is open (see drivers.js optionOpen). Called once at new game and once for older saves.
export function optionNotes(state) {
  for (const d of Object.values(state.drivers)) {
    if (!DR.optionOpen(state, d) || d.team === state.teamId) continue;
    const y = d.contract.option.season, team = DR.teamLabel(state, d.team);
    S.inbox(state, { from: 'Driver management', cat: 'people', title: `${DR.fullName(d)} holds an option for ${y}`, link: { screen: 'drivers', params: { tab: 'market' } },
      body: `${DR.fullName(d)}'s contract with ${team} runs to the end of ${d.contract.end}, and ${y} is his own choice. He is open to an offer from you: agree terms during ${state.season} and he races for you from ${y} with no release fee. If you do not sign him he stays at ${team} for ${y}. No other team can take him before then.` });
  }
  ST.bondNote(state);       // a career that starts with Hamilton in the car (Ferrari in 2026)
}
function paySalaries(state) {
  for (const teamId of Object.keys(state.teams)) {
    const dr = Math.round(DR.driverSalaries(state, teamId) / 12), st = Math.round(ST.staffSalaries(state, teamId) / 12);
    if (dr) S.charge(state, teamId, dr, { cat: 'drivers', label: 'Driver salaries', capped: false, force: true });
    if (st) S.charge(state, teamId, st, { cat: 'staff', label: 'Senior staff salaries', capped: false, force: true });
  }
}
function contractReminder(state) {
  const p = state.people;
  if (state.phase !== 'season' || p.reminded === state.season || S.seasonProgress(state) < 0.4) return;
  p.reminded = state.season;
  const t = state.teams[state.teamId], Y = state.season, lines = [];
  for (const id of [...(t.drivers || []), t.reserve]) { const d = id && DR.D(state, id); if (d && !d.next && d.contract && d.contract.end <= Y) lines.push(`${DR.fullName(d)}, ${d.role === 'race' ? 'race driver' : 'reserve driver'}`); }
  for (const s of ST.expiringStaff(state, state.teamId)) if (!s.next) lines.push(`${s.name}, ${ST.ROLE_NAME[s.role].toLowerCase()}`);
  if (!lines.length) return;
  S.inbox(state, { from: 'Team manager', cat: 'people', decision: true, title: `Contracts ending after ${Y}`, body: `These contracts end with the season: ${lines.join('; ')}. Rival teams are already talking to drivers for ${Y + 1}. Renew the people you want to keep or line up replacements.`, link: { screen: 'drivers', params: {} } });
}
// One inbox note on the day someone the player failed with is ready for the second attempt. Nothing is sent when he can no longer be
// approached (signed elsewhere, retiring, no longer interested).
function talkNotes(state) {
  const due = (x) => x.talk && x.talk.note && !B.talksBlocked(state, x);
  const body = (x, name, last) => `Talks with ${name} broke down on ${S.fmtDate(x.talk.on)}. You can sit down once more. If these talks fail too, ${last} will not listen again for six weeks.`;
  for (const d of Object.values(state.drivers)) {
    if (!due(d)) continue;
    delete d.talk.note;
    if (d.role === 'retired' || !d.talk.n) continue;
    const mine = d.team === state.teamId, seat = mine ? (d.role === 'race' ? 'race' : 'reserve') : null;
    const open = (s) => MK.dealType(state, d.id, s).ok && MK.driverInterest(state, d.id, state.teamId, s).willing;
    if (!(mine ? MK.dealType(state, d.id, seat).ok : open('race') || open('reserve'))) continue;
    S.inbox(state, { from: 'Driver management', cat: 'people', title: `${d.last} will talk again`, body: body(d, DR.fullName(d), d.last), link: { screen: 'drivers', params: mine ? {} : { tab: 'market' } } });
  }
  for (const p of Object.values(state.staff)) {
    if (!due(p)) continue;
    delete p.talk.note;
    if (p.st === 'retired' || !p.talk.n) continue;
    const mine = p.team === state.teamId;
    if (!ST.staffDealType(state, p.id).ok || !(mine || ST.staffInterest(state, p.id, state.teamId).willing)) continue;
    const last = p.name.split(' ').slice(-1)[0];
    S.inbox(state, { from: 'Human resources', cat: 'people', title: `${last} will talk again`, body: body(p, p.name, last), link: { screen: 'staff', params: mine ? {} : { tab: 'market' } } });
  }
}
function onDay(state) {
  if (!state.drivers) return;
  if (S.dayOf(state.date) === 1) paySalaries(state);
  talkNotes(state);
  ST.staffDay(state);
  ST.bondNote(state);
  AC.scoutingDay(state);
  MV.offersDay(state);
  if (S.weekday(state.date) === 1) { MV.aiMovesStep(state); MK.aiMarketStep(state); ST.aiStaffApproach(state); contractReminder(state); }
  TI.syncTies(state);
}
function onRoundEnd(state, rec) {
  if (!state.drivers) return;
  DR.driversRoundEnd(state, rec);
  ST.staffRoundEnd(state);
  AC.rookieRoundEnd(state, rec);
}
function onSeasonEnd(state) {
  if (!state.drivers) return;
  syncTitles(state);
  AC.rookieSeasonEnd(state);
  AC.juniorSeason(state);
  MK.seasonMood(state);
  DR.driversWinter(state);
  MK.retirements(state);
}
function onNewSeason(state) {
  if (!state.drivers) return;
  MK.finishRetirements(state);
  MK.applyNewSeason(state);
  ST.staffNewSeason(state);
  AC.academiesNewSeason(state);
  AC.ladderNewSeason(state);
  AC.intake(state);
  TI.syncTies(state);
}
function onTeamChange(state, fromTeamId, toTeamId) {
  ST.staffTeamChange(state, fromTeamId, toTeamId);
  // scouting knowledge and open programmes belong to the old job
  for (const d of Object.values(state.drivers)) { delete d.sk; delete d.skDue; delete d.prog; delete d.cool; delete d.talk; }
  // failed talks were with the old team
  for (const p of Object.values(state.staff)) { delete p.cool; delete p.talk; }
  if (state.people) delete state.people.offers;   // an approach for one of the old team's drivers is the old team's business
  if (state.people) delete state.people.bond;   // the Bonnington note belongs to the old job; the new team gets its own
  ST.bondNote(state);                           // and the old team's note leaves the inbox today, not on the next load
}

// Routine decisions for the player's own team, the way rival teams make them. Used by headless career runs and tests, never by the game.
export function autoManage(state) {
  if (!state.drivers || !state.teams[state.teamId]) return;
  MV.autoOffers(state);
  MK.autoDrivers(state, state.teamId);
  ST.autoStaff(state, state.teamId);
  AC.autoAcademy(state);
}

export default { id: 'people', init, onDay, onRoundEnd, onSeasonEnd, onNewSeason, migrate, onTeamChange, onTeamAdded: EN.onTeamAdded };
void age;
