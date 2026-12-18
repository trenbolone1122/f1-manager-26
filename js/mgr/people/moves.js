// People department: call-ups, the sister team swap and approaches for the player's drivers (Update 13, fm_people_dept). Pure logic.
// The rival teams' winter decisions are in market.js (candidates, aiSign); this file holds what the player does with a tie,
// what happens to his drivers, and the two things a rival does during a season: fill a real vacancy with a tied driver, and the
// Red Bull swap.
import { S, age, teamAppeal, teamLabel, teamStandard, isPlayerTeam, weekendLive, nextSeason, hash01 } from './base.js';
import { D, fullName, bumpMorale, seatRace, buyoutFor } from './drivers.js';
import { TIES, PARENT, SISTER, tieOf, callRight, callUpFee, callUpTerms, callUpWilling, mkt, noteMove, underContract, extended, offers, offerFor } from './ties.js';
import { place, fillSeat, seatOptions, seatPlan, rankStatus, replaceable } from './market.js';

const SWAP_TO = 0.7;                          // Red Bull may swap a driver with Racing Bulls from the day the market opens until this share of the season
const SWAP_SHARE = 0.45, SWAP_GAP = 2.5;       // the Red Bull driver has at most this share of his team mate's points; the Racing Bulls driver is rated within this of him
const NOTICE_DAYS = 7;                         // a rival takes a driver from the player in mid-season only this long before a race
export const MARKET_OPENS = 0.35;              // share of the season after which next year's deals are made
export const marketOpen = (state) => state.phase === 'offseason' || (state.phase === 'season' && S.seasonProgress(state) >= MARKET_OPENS);
const marketRound = (state) => Math.ceil(MARKET_OPENS * (state.calendar || []).length);
const daysToRace = (state) => { const r = (state.calendar || [])[state.round || 0]; return r && r.date ? S.daysBetween(state.date, r.date) : 99; };
// The race seat of a team that has nobody in it, a stand-in, or the reserve who stepped up when it fell empty this season: its index, or -1.
const covers = (state, d) => !!(d && d.contract && (d.contract.standIn || d.contract.cover === state.season));
export function vacancy(state, teamId) {
  const t = state.teams[teamId]; if (!t) return -1;
  for (let i = 0; i < 2; i++) { const d = t.drivers[i] && D(state, t.drivers[i]); if (!d || covers(state, d)) return i; }
  return -1;
}
// What becomes of the driver who covered the seat: a stand-in's deal ends, the reserve who stepped up goes back to his role
// (unless the team has taken another reserve since, then he is released).
const coverFate = (state, teamId, s) => (!s ? null : s.contract.standIn ? 'release' : state.teams[teamId].reserve ? 'release' : 'reserve');
function seatNow(state, d, terms, cover) {
  const then = coverFate(state, terms.team, cover);
  place(state, d, terms, cover ? cover.id : null, then || 'release');
  if (cover && cover.contract) delete cover.contract.cover;
}

// ---------- the player's side of a call-up ----------
// Everything the Call up dialog states. opts.start picks between the choices in `starts` when there is more than one:
//   'next'  he joins for next season and sees this one out where he is
//   'now'   he takes the empty race seat (or the stand-in's) today
//   'swap'  Red Bull only, once a season: he comes up today and one of the two race drivers goes to Racing Bulls
export function callUpInfo(state, driverId, teamId = state.teamId, opts = {}) {
  const d = D(state, driverId), t = state.teams[teamId], tie = d ? tieOf(state, d.id) : null;
  const out = { ok: false, driver: driverId, team: teamId, tie, right: null, starts: [] };
  const no = (reason) => ({ ...out, reason });
  if (!d || !t) return no('Unknown driver.');
  const right = callRight(state, d, teamId); out.right = right; out.from = d.team;
  if (!right) return no(tie && tie.team === teamId && tie.kind === 'maker' ? 'A partner tie gives no right to call him up. Talk to him as you would to any driver.' : !d.team ? 'He is a free agent. Open talks with him.' : 'You have no claim on him.');
  if (d.retiring) return no('Retires at the end of the season.');
  if (d.next && !extended(d)) return no(d.next.team === teamId ? `Already signed for you for ${nextSeason(state)}.` : `Has signed for ${teamLabel(state, d.next.team)} for ${nextSeason(state)}.`);
  if (!d.sl) return no('No super licence yet.');
  if (weekendLive(state)) return no('Line-up changes wait until the race weekend is over.');
  const vac = vacancy(state, teamId), running = state.phase === 'season' || state.phase === 'preseason';
  const starts = [];
  if (running && vac >= 0) starts.push('now');
  if (marketOpen(state)) starts.push('next');
  if (right === 'sister' && d.role === 'race' && state.phase === 'season' && vac < 0 && !mkt(state).swap) starts.push('swap');
  out.starts = starts;
  if (!starts.length) return no(right === 'sister' && mkt(state).swap ? 'Red Bull and Racing Bulls have already swapped drivers this season.'
    : `Next year's deals open after round ${marketRound(state)}. Before that a call-up needs an empty race seat.`);
  const start = starts.includes(opts.start) ? opts.start : starts[0];
  const swap = start === 'swap';
  const fee = swap ? 0 : callUpFee(state, d, teamId, start);
  const terms = swap ? { team: teamId, seat: 'race', salary: d.contract.salary, end: d.contract.end, years: Math.max(1, d.contract.end - state.season + 1), status: 0 } : callUpTerms(state, d, teamId, start);
  const res = { ...out, start, fee, terms, first: start === 'next' ? nextSeason(state) : state.season };
  if (!swap && !callUpWilling(state, d, teamId, terms.salary)) return { ...res, reason: `${d.last} will not leave a quicker car for the same money.` };
  if (fee && !S.canAfford(state, teamId, fee)) return { ...res, reason: `You cannot afford the ${S.fmtMoney(fee)} call-up fee.` };
  // who makes way
  if (start === 'now') { const s = t.drivers[vac] && D(state, t.drivers[vac]); res.seat = { idx: vac, standIn: s ? s.id : null, then: coverFate(state, teamId, s) }; res.options = []; }
  else {
    res.options = seatOptions(state, { team: teamId, id: driverId, start: swap ? 'now' : 'next' }).map((o) => ({ ...o, canSister: right === 'sister' && d.role === 'race' && !o.leaving,
      ...(swap ? { severance: 0, canReserve: false, leaving: false } : {}) }));
    res.needsChoice = swap || !res.options.some((o) => o.leaving);
  }
  // what the other team is left with
  res.standIn = d.role === 'race' && start === 'now' ? standInOf(state, d.team, d.id) : null;
  res.ok = true;
  return res;
}
function standInOf(state, teamId, exceptId) {
  const t = state.teams[teamId], r = t && t.reserve && D(state, t.reserve);
  return r && r.sl && !r.next && r.id !== exceptId ? r.id : null;
}

// opts = { start, replaces: driverId, then: 'reserve' | 'release' | 'sister' }
export function callUp(state, driverId, opts = {}) {
  const teamId = state.teamId, info = callUpInfo(state, driverId, teamId, opts);
  if (!info.ok) return { ok: false, reason: info.reason };
  const d = D(state, driverId), from = d.team, t = state.teams[teamId], fee = info.fee, label = `Call-up fee, ${fullName(d)}`;
  const pay = () => { if (!fee) return true; if (!S.charge(state, teamId, fee, { cat: 'drivers', label, capped: false })) return false; if (state.teams[from]) S.income(state, from, fee, { cat: 'transfers', label }); return true; };
  if (info.start === 'swap') {
    const down = info.options.find((o) => o.id === opts.replaces); if (!down) return { ok: false, reason: 'Choose which driver goes to Racing Bulls.' };
    return swapSister(state, driverId, down.id);
  }
  const terms = { team: teamId, seat: 'race', salary: info.terms.salary, end: info.terms.end, status: info.terms.status };
  if (info.start === 'now') {
    if (!pay()) return { ok: false, reason: `You cannot afford the ${S.fmtMoney(fee)} call-up fee.` };
    const tf = state.teams[from], idx = d.role === 'race' ? tf.drivers.indexOf(d.id) : -1;
    d.next = null;                                                                          // an extension where he was ends with the move
    seatNow(state, d, terms, info.seat.standIn ? D(state, info.seat.standIn) : null);
    const replacement = idx >= 0 ? fillSeat(state, from, idx) : null;
    rankStatus(state, teamId);
    S.log(state, `${teamLabel(state, teamId)} call up ${fullName(d)} from ${teamLabel(state, from)}`);
    return { ok: true, start: 'now', fee, terms, replacement };
  }
  let replaces = null, then = null;
  const pick = opts.replaces ? info.options.find((o) => o.id === opts.replaces) : info.options.find((o) => o.leaving);
  if (!pick) return { ok: false, reason: 'Choose which driver makes way.' };
  if (!pick.leaving && opts.then === 'reserve' && !pick.canReserve) return { ok: false, reason: 'The reserve seat is already promised.' };
  replaces = pick.id;
  if (!pick.leaving) then = opts.then === 'sister' && pick.canSister ? 'sister' : opts.then === 'reserve' ? 'reserve' : 'release';
  if (!pay()) return { ok: false, reason: `You cannot afford the ${S.fmtMoney(fee)} call-up fee.` };
  if (underContract(state, d)) noteMove(state, d, teamId);
  if (then === 'sister') {
    // the driver who makes way takes the seat that opens at the sister team, on his own contract
    const o = D(state, replaces), c = o.contract;
    o.next = { team: from, seat: 'race', salary: c.salary, end: Math.max(c.end, nextSeason(state)), status: 0, win: c.win, podium: c.podium };
    bumpMorale(o, -10); then = null;
    S.log(state, `${fullName(o)} will race for ${teamLabel(state, from)} in ${nextSeason(state)}`);
  }
  d.next = { ...terms, replaces, slot: pick.slot, ...(then ? { then } : {}), callup: true };
  bumpMorale(d, 6);
  S.log(state, `${teamLabel(state, teamId)} call up ${fullName(d)} from ${teamLabel(state, from)} for ${nextSeason(state)}`);
  void t;
  return { ok: true, start: 'next', fee, terms };
}

// ---------- Red Bull and Racing Bulls ----------
// The two drivers change places today, each on his own contract. Once a season.
export function swapSister(state, upId, downId) {
  const up = D(state, upId), down = D(state, downId);
  if (!up || !down || up.role !== 'race' || down.role !== 'race' || PARENT[up.team] !== down.team) return { ok: false, reason: 'Only Red Bull and Racing Bulls race drivers can be swapped.' };
  if (weekendLive(state)) return { ok: false, reason: 'Line-up changes wait until the race weekend is over.' };
  if (mkt(state).swap) return { ok: false, reason: 'Red Bull and Racing Bulls have already swapped drivers this season.' };
  const A = down.team, B = up.team, tA = state.teams[A], tB = state.teams[B], ia = tA.drivers.indexOf(down.id), ib = tB.drivers.indexOf(up.id);
  const cu = { ...up.contract, team: A }, cd = { ...down.contract, team: B };
  tA.drivers[ia] = null; tB.drivers[ib] = null; up.team = null; down.team = null;
  seatRace(state, up, A, ia, cu); seatRace(state, down, B, ib, cd);
  if (up.next && up.next.team === B) up.next = null;
  if (down.next && down.next.team === A) down.next = null;
  rankStatus(state, A); rankStatus(state, B);
  bumpMorale(up, 10); bumpMorale(down, -15);
  mkt(state).swap = true;
  S.log(state, `${teamLabel(state, A)} promote ${fullName(up)} and send ${fullName(down)} to ${teamLabel(state, B)}`, 'The two drivers change places with immediate effect.');
  if (isPlayerTeam(state, B)) S.inbox(state, { from: 'Driver management', cat: 'people', decision: true, title: `${teamLabel(state, A)} take ${fullName(up)}`, link: { screen: 'drivers', params: {} },
    body: `${teamLabel(state, A)} have moved ${fullName(up)} to their own car with immediate effect. ${fullName(down)} joins you in exchange and brings his contract to ${down.contract.end} with him. No fee is paid inside the Red Bull group.` });
  return { ok: true, start: 'swap', fee: 0 };
}
// A rival Red Bull demotes a driver who is being clearly beaten when Racing Bulls has a better one. Rare, and once a season at most.
function aiSwap(state) {
  const A = 'redbull', B = SISTER[A], tA = state.teams[A], tB = state.teams[B];
  if (!tA || !tB || isPlayerTeam(state, A) || state.phase !== 'season' || mkt(state).swap) return;
  const p = S.seasonProgress(state); if (p < MARKET_OPENS || p > SWAP_TO) return;
  const [x, y] = tA.drivers.map((id) => D(state, id)); if (!x || !y) return;
  const pts = (d) => ((state.standings && state.standings.drivers && state.standings.drivers[d.id]) || {}).points || 0;
  const down = pts(x) <= pts(y) ? x : y, mate = down === x ? y : x;
  if (down.contract.standIn || down.next || down.retiring || pts(down) > SWAP_SHARE * pts(mate) || pts(mate) < 40) return;
  const ups = tB.drivers.map((id) => D(state, id)).filter((d) => d && !d.contract.standIn && !d.retiring && !(d.next && d.next.team !== A) && d.rating.overall >= down.rating.overall - SWAP_GAP)
    .sort((a, b) => b.rating.overall - a.rating.overall);
  if (!ups.length) return;
  if (isPlayerTeam(state, B) && daysToRace(state) < NOTICE_DAYS) return;
  if (hash01(`swap|${state.season}|${(state.rng && state.rng.seed) || 0}`) > 0.5) { mkt(state).swap = 'no'; return; }
  swapSister(state, ups[0].id, down.id);
}
// A rival with an empty race seat (or a stand-in in it) during a season takes a tied driver who is good enough for it.
function aiVacancies(state) {
  if (state.phase !== 'season' && state.phase !== 'preseason') return;
  for (const teamId of Object.keys(state.teams)) {
    if (isPlayerTeam(state, teamId)) continue;
    const vac = vacancy(state, teamId); if (vac < 0) continue;
    const t = state.teams[teamId], std = teamStandard(teamAppeal(state, teamId)), s = t.drivers[vac] && D(state, t.drivers[vac]);
    const c = Object.values(state.drivers).filter((d) => d.sl && !d.next && !d.retiring && (d.role === 'race' || d.role === 'reserve') && callRight(state, d, teamId)
      && !(d.contract && d.contract.standIn) && d.rating.overall >= std - 5 && (!s || d.rating.overall >= s.rating.overall + 1) && age(state, d) < 39
      && callUpWilling(state, d, teamId, callUpTerms(state, d, teamId, 'now').salary) && !(isPlayerTeam(state, d.team) && daysToRace(state) < NOTICE_DAYS)
      && S.canAfford(state, teamId, callUpFee(state, d, teamId, 'now')))
      .sort((a, b) => b.rating.overall - a.rating.overall)[0];
    if (!c) continue;
    const from = c.team, mine = isPlayerTeam(state, from), fee = callUpFee(state, c, teamId, 'now'), tm = callUpTerms(state, c, teamId, 'now'), label = `Call-up fee, ${fullName(c)}`;
    if (fee) { S.charge(state, teamId, fee, { cat: 'drivers', label, capped: false, force: true }); S.income(state, from, fee, { cat: 'transfers', label }); }
    const idx = c.role === 'race' ? state.teams[from].drivers.indexOf(c.id) : -1;
    seatNow(state, c, { team: teamId, seat: 'race', salary: tm.salary, end: tm.end, status: 0 }, s || null);
    rankStatus(state, teamId);
    S.log(state, `${teamLabel(state, teamId)} call up ${fullName(c)} from ${teamLabel(state, from)}`, 'He takes the empty race seat with immediate effect.');
    if (mine) S.inbox(state, { from: 'Driver management', cat: 'people', decision: true, title: `${teamLabel(state, teamId)} call up ${fullName(c)}`, link: { screen: 'drivers', params: {} },
      body: `${teamLabel(state, teamId)} have an empty race seat and have used their claim on ${fullName(c)}. He leaves today.${fee ? ` You receive ${S.fmtMoney(fee)} for the rest of his contract.` : ''} The next race is ${daysToRace(state)} days away.` });
    if (idx >= 0) { fillSeat(state, from, idx); if (!mine) rankStatus(state, from); }
    return;                                                                  // one a week is plenty
  }
}
// Mondays, from the people department's day hook.
export function aiMovesStep(state) {
  if (!state.drivers || weekendLive(state)) return;
  aiVacancies(state);
  aiSwap(state);
}

// ---------- approaches for the player's drivers ----------
// What the offer card states: what they pay, what his release fee is, what matching costs.
export function offerInfo(state, driverId) {
  const o = offerFor(state, driverId), d = o && D(state, o.driver); if (!o || !d || !d.contract) return null;
  const match = Math.max(o.salary, Math.round(d.contract.salary * 1.1 / 50e3) * 50e3);
  return { ...o, name: fullName(d), teamName: teamLabel(state, o.team), season: nextSeason(state), now: d.contract.salary, match, matchCost: match - d.contract.salary, contractEnd: d.contract.end,
    daysLeft: Math.max(0, S.daysBetween(state.date, o.until)) };
}
const dropOffer = (state, o) => { state.people.offers = offers(state).filter((x) => x !== o); if (!state.people.offers.length) delete state.people.offers; };
// choice: 'accept' (he leaves after the season and you are paid), 'refuse' (he stays and takes it badly), 'match' (he stays on better pay).
export function answerOffer(state, driverId, choice) {
  const o = offerFor(state, driverId), d = o && D(state, o.driver);
  if (!o || !d) return { ok: false, reason: 'The offer is no longer on the table.' };
  if (!isPlayerTeam(state, d.team) || d.next || !d.contract) { dropOffer(state, o); return { ok: false, reason: 'The offer is no longer on the table.' }; }
  if (choice === 'accept') {
    const label = `Release fee, ${fullName(d)}`;
    S.charge(state, o.team, o.fee, { cat: 'drivers', label, capped: false, force: true }); S.income(state, d.team, o.fee, { cat: 'transfers', label });
    if (underContract(state, d)) noteMove(state, d, o.team);
    d.next = { team: o.team, seat: 'race', salary: o.salary, end: o.end, status: 0 };
    S.log(state, `${fullName(d)} signs for ${teamLabel(state, o.team)} for ${nextSeason(state)}`);
    dropOffer(state, o);
    return { ok: true, choice, fee: o.fee };
  }
  mkt(state).no[d.id] = true;
  if (choice === 'match') {
    const info = offerInfo(state, driverId);
    d.contract.salary = info.match; bumpMorale(d, 3);
    dropOffer(state, o);
    return { ok: true, choice, salary: info.match, cost: info.matchCost };
  }
  bumpMorale(d, -12);
  dropOffer(state, o);
  return { ok: true, choice: 'refuse' };
}
// Daily: an offer nobody answered counts as refused; one that no longer makes sense is withdrawn.
export function offersDay(state) {
  for (const o of offers(state).slice()) {
    const d = D(state, o.driver);
    if (!d || !isPlayerTeam(state, d.team) || d.next || d.retiring || !state.teams[o.team] || seatPlan(state, o.team).open <= 0) { dropOffer(state, o); continue; }
    if (state.date > o.until) {
      answerOffer(state, o.driver, 'refuse');
      S.inbox(state, { from: 'Driver management', cat: 'people', title: `${teamLabel(state, o.team)} withdraw their offer for ${fullName(d)}`, body: `You did not answer by ${S.fmtDate(o.until)}. ${fullName(d)} stays, and he is not pleased that the door closed without a word.` });
    }
  }
}
// The same decision made the way a rival would (headless careers and tests only): sell when the seat can be filled sensibly.
export function autoOffers(state) {
  for (const o of offers(state).slice()) { const d = D(state, o.driver); if (d) answerOffer(state, o.driver, replaceable(state, d.team, d) ? 'accept' : 'refuse'); }
}

// ---------- what the screens show ----------
// Drivers elsewhere that this team has a tie to, plus (for Red Bull) the sister team's race drivers.
export function tiedDrivers(state, teamId = state.teamId) {
  const out = [];
  for (const d of Object.values(state.drivers)) {
    if (d.role === 'retired' || d.team === teamId) continue;
    const tie = tieOf(state, d.id), mine = tie && tie.team === teamId, sister = PARENT[d.team] === teamId && d.role === 'race';
    if (!mine && !sister) continue;
    out.push({ id: d.id, kind: mine ? tie.kind : 'sister', since: mine ? tie.since : null, team: d.team, role: d.role, overall: d.rating.overall, right: callRight(state, d, teamId), info: callUpInfo(state, d.id, teamId) });
  }
  return out.sort((a, b) => (b.right ? 1 : 0) - (a.right ? 1 : 0) || b.overall - a.overall);
}
// Who can take this driver from the team he is with: { team, right, fee, season } or null.
export function claimOn(state, driverId) {
  const d = D(state, driverId); if (!d || !d.team || d.role === 'retired' || d.role === 'academy') return null;
  const tie = tieOf(state, d.id);
  const team = tie && callRight(state, d, tie.team) ? tie.team : PARENT[d.team] && callRight(state, d, PARENT[d.team]) ? PARENT[d.team] : null;
  if (!team) return null;
  return { team, right: callRight(state, d, team), kind: tie && tie.team === team ? tie.kind : 'sister', since: tie && tie.team === team ? tie.since : null,
    fee: callUpFee(state, d, team, 'next'), season: nextSeason(state), signed: !!d.next && !extended(d) };
}
// The tie of a driver in words, for his profile: { team, kind, since, text } or null.
export function tieText(state, driverId) {
  const d = D(state, driverId), tie = d ? tieOf(state, d.id) : null; if (!tie || !state.teams[tie.team]) return null;
  const team = teamLabel(state, tie.team), since = tie.since ? ` since ${tie.since}` : '';
  const text = tie.kind === 'maker' ? `Backed by a partner of ${team}${since}`
    : d.team === tie.team ? (d.role === 'race' ? `Came through the ${team} programme${tie.since ? `, joined ${tie.since}` : ''}` : `${team} academy driver${since}`)
      : d.role === 'race' ? `${team} programme${since}, placed at ${teamLabel(state, d.team)}` : `Tied to ${team}${since}`;
  return { team: tie.team, kind: tie.kind, since: tie.since || null, text };
}
void TIES; void buyoutFor;
