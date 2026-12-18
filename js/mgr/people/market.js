// People department: the driver market (fm_people_dept). Pure logic.
// Negotiation for the player, hiring, firing, swapping, and the rival teams' silly season and winter line-up changes.
import { MOVES_2027, GRID_2027 } from '../../data/season.js';
import { S, STREAM, clamp, roundMoney, age, teamAppeal, teamLabel, marketSalary, reserveSalary, ambition, teamStandard, perk, weekendLive, nextSeason, isPlayerTeam, hash01, carPace,
  talksWait, talksNext, talksLine, talksFail, talksHold, talksMemory, talksSecond, talksClear } from './base.js';
import { PLAYER_PULL } from '../../data/world.js';
import { D, fullName, teammateOf, inF1, optionOpen, makeContract, defaultBonus, severanceFor, buyoutFor, academyBuyout, seatRace, seatReserve, seatAcademy, detach, retire, standardTerms, bumpMorale, assignNumber, mustStay, finalCancelled } from './drivers.js';
import { makeJunior } from './gen.js';
import { PARENT, tieOf, callRight, tieBonus, sellTie, callUpFee, callUpWilling, mkt, noteMove, underContract, extended, MAX_CONTRACT_MOVES, offerFor, pushOffer } from './ties.js';

export const ENTRY_WORKS_PULL = 6;      // Update 16: what a maker's own team adds to a driver's interest in a twelfth team
const PRO = new Set(['IndyCar', 'WEC', 'Formula E', 'Super Formula', 'IMSA', 'other']);
const TALK_ROUNDS = 3;

// ---------- how a driver sees an offer ----------
// Expected wins and podiums per season in that team's car, for valuing bonuses.
function expResults(state, teamId) {
  const p = carPace(state, teamId);
  const wins = p >= 97 ? 6 : p >= 93 ? 3 : p >= 89 ? 1 : p >= 82 ? 0.2 : 0.03;
  return { wins, podiums: Math.min(14, wins * 2.6 + (p >= 80 ? 0.5 : 0.05)) };
}
const bonusValue = (state, teamId, win, podium) => { const e = expResults(state, teamId); return 0.6 * (e.wins * (win || 0) + e.podiums * (podium || 0)); };

// 0..100 and the reasons. Below 35 he will not talk.
// opts (Update 16, the builder of a twelfth team asks before the team exists): appeal = the appeal to use instead of the team's own,
// player = answer as if the player ran that team, works = it races as a maker's own team, asFree = he is out of contract by the
// time the seat starts, so he answers as a free agent and not as another team's driver.
export function driverInterest(state, driverId, teamId, seat = 'race', opts = null) {
  const d = D(state, driverId); const out = { score: 0, willing: false, reasons: [] };
  if (!d || d.role === 'retired') return out;
  const add = (label, value) => { value = Math.round(value); if (value) out.reasons.push({ label, value }); return value; };
  const o = opts || {}, role = o.asFree ? 'free' : d.role, mine = o.player != null ? !!o.player : isPlayerTeam(state, teamId);
  const a = age(state, d), ov = d.rating.overall, appeal = typeof o.appeal === 'number' ? o.appeal : teamAppeal(state, teamId), own = !o.asFree && d.team === teamId;
  let s = 50;
  if (seat === 'race') {
    const gap = appeal - ambition(ov);
    s += add(gap >= 0 ? 'A team that matches his ambition' : 'Wants a more competitive team', clamp(gap * 0.5, -28, 22));
    if (own && role === 'race') {
      s += add(d.morale >= 60 ? 'Happy where he is' : 'Unsettled', clamp((d.morale - 58) * 0.7, -25, 22));
    } else if (role === 'race') {
      const cur = teamAppeal(state, d.team);
      s += add(appeal >= cur ? 'A step up from his current team' : 'A step down from his current team', clamp((appeal - cur) * 0.7, -40, 30));
      s += add('Loyal to his current team', -clamp((d.morale - 40) * 0.35, 0, 18));
      if (d.contract && d.contract.end > state.season && !(optionOpen(state, d) && mine)) s += add('Under contract beyond this season', -8);
      if (optionOpen(state, d) && !mine) s += add(`Would use his option to stay at ${teamLabel(state, d.team)}`, -45);
    } else if (role === 'reserve' || role === 'academy') {
      s += add('A race seat', own ? 40 : 28);
      if (!own && role === 'academy') s += add('Tied to another academy', -10);
    } else {
      s += add(o.asFree && d.role === 'race' ? 'Out of contract and wants a seat' : 'Wants to race in Formula 1', a <= 24 ? 34 : 28);
      if (PRO.has(d.series) && a >= 26 && !(d.stats.starts > 0)) s += add(`Settled in ${d.series}`, -clamp((a - 24) * 7, 0, 50));
    }
  } else {
    if (role === 'race' && !own) s += add('Will not give up a race seat', -70);
    else if (role === 'race' && own) s += add('Does not want to step down', -45);
    else {
      if (ov >= 84 && a < 36) s += add('Wants a race seat, not a reserve role', -clamp((ov - 82) * 5, 8, 40));
      if (a >= 38) s += add('Near the end of his career', -clamp((a - 37) * 8, 0, 40));
      s += add('A way back to the grid', role === 'free' ? 16 : 0);
      if (role === 'free' && PRO.has(d.series)) s += add(`Races in ${d.series}`, d.series === 'IndyCar' || d.series === 'IMSA' ? -45 : (d.stats.starts || 0) > 0 ? -8 : -22);
      s += add(appeal >= 60 ? 'A leading team' : 'A smaller team', clamp((appeal - 50) * 0.3, -10, 15));
      if (role === 'reserve' && !own) s += add('Already a reserve elsewhere', -12);
      if (role === 'academy' && !own) s += add('Tied to another academy', -15);
      if (role === 'academy' && own) s += add('Promotion from the academy', 30);
    }
  }
  { const tie = seat === 'race' && !own ? tieOf(state, d.id) : null; if (tie && tie.team === teamId) s += add(tie.kind === 'maker' ? 'Backed by the team\'s partner' : 'Came through the team\'s programme', tie.kind === 'maker' ? 8 : 15); }
  if (o.works && seat === 'race') s += add('A maker\'s own team', ENTRY_WORKS_PULL);
  if (mine) { const k = perk(state, 'driverTalks', 'driverAppeal'); if (k !== 1) s += add('Your reputation with drivers', (k - 1) * 100); }
  // A driver who is drawn to the player's team (world.js PLAYER_PULL): always ready to talk about a race seat, most of all while his option is open.
  const pull = seat === 'race' && !own && mine && !d.retiring ? PLAYER_PULL[d.id] : null;
  if (pull) {
    const open = optionOpen(state, d);
    s += add(open ? `Holds an option for ${d.contract.option.season} and wants to hear your offer` : 'Open to joining your team', Math.max(pull.add, (open ? pull.optionMin : pull.min) - s));
  }
  out.score = Math.round(clamp(s, 0, 100)); out.willing = out.score >= 35;
  return out;
}

// What he asks for and the least he takes (salary per year at his preferred length and equal status, standard bonuses).
export function driverDemand(state, driverId, teamId, seat = 'race', opts = null) {
  const d = D(state, driverId); const a = age(state, d), ov = d.rating.overall;
  const o = opts || {}, role = o.asFree ? 'free' : d.role, mine = o.player != null ? !!o.player : isPlayerTeam(state, teamId);
  const interest = driverInterest(state, driverId, teamId, seat, opts).score;
  const own = !o.asFree && d.team === teamId;
  let fair = seat === 'race' ? marketSalary(ov, { titles: d.stats.titles, years: a }) : reserveSalary(ov);
  if (seat === 'race' && d.role !== 'race' && (d.stats.starts || 0) < 25) fair *= 0.8;          // an unproven driver takes less for the chance
  let m = clamp(1.3 - interest / 170, 0.82, 1.2);
  // A driver using his option to join the player's team asks for no premium to leave a bigger team, and accepts a little less than he earns.
  const opt = seat === 'race' && !own && mine && optionOpen(state, d);
  if (seat === 'race' && role === 'race' && !own && !opt) m += Math.max(0, teamAppeal(state, d.team) - teamAppeal(state, teamId)) / 100 * 0.7;
  let floor = fair * m * (0.94 + 0.08 * hash01(`floor|${d.id}|${state.season}|${(state.rng && state.rng.seed) || 0}`));
  if (opt) floor = Math.min(floor, d.contract.salary * 0.95);
  if (seat === 'race' && role === 'race' && d.contract) floor = Math.max(floor, d.contract.salary * (own ? 0.85 : opt ? 0.8 : 0.95));
  if (own && role === 'race') floor *= clamp(1 + (55 - (d.morale || 60)) / 220, 0.92, 1.2);
  const years = seat === 'reserve' ? [1, 2] : a >= 36 ? [1, 2] : a <= 23 ? [2, 4] : [2, 4];
  return { fair: roundMoney(fair), floor, ask: roundMoney(floor * 1.22), years, interest };
}

function mateAfter(state, d, teamId, replaces) {
  const t = state.teams[teamId]; if (!t) return null;
  const others = t.drivers.filter((x) => x && x !== d.id && x !== replaces);
  // a driver already signed for next year takes precedence
  const inc = Object.values(state.drivers).find((x) => x.next && x.next.team === teamId && x.next.seat === 'race' && x.id !== d.id && !t.drivers.includes(x.id));
  const id = others.length === 1 ? others[0] : others.sort((a, b) => D(state, b).rating.overall - D(state, a).rating.overall)[0];
  return inc || (id ? D(state, id) : null);
}

// ---------- talks (the player's side) ----------
// What kind of deal is possible with this driver today.
export function dealType(state, driverId, seat = 'race', start = null) {
  const d = D(state, driverId), teamId = state.teamId;
  if (!d || d.role === 'retired') return { ok: false, reason: 'Retired.' };
  if (d.retiring) return { ok: false, reason: 'Retires at the end of the season.' };
  if (d.final != null) return { ok: false, reason: `On a final contract to ${d.final}.` };          // Update 14: only comeback.js deals with him
  if (d.next && d.next.team !== teamId) return { ok: false, reason: `Has signed for ${teamLabel(state, d.next.team)} for ${nextSeason(state)}.` };
  const own = d.team === teamId;
  if (own && d.next && d.next.team === teamId) return { ok: false, reason: `Already signed for ${nextSeason(state)}.` };
  if (!own && d.next && d.next.team === teamId) return { ok: false, reason: `Has signed for you for ${nextSeason(state)}.` };
  if (seat === 'race' && !d.sl) return { ok: false, reason: 'No super licence yet.' };
  if (seat === 'reserve' && age(state, d) < 18) return { ok: false, reason: 'A reserve driver must be 18.' };
  if (!['race', 'reserve'].includes(seat) || (start && !['now', 'next'].includes(start))) return { ok: false, reason: 'Choose a valid seat and start date.' };
  const wait = talksWait(state, d, d.last);
  if (wait) return { ok: false, reason: wait.line, wait };
  const renew = own && d.role === seat;
  if (own && d.role === 'race' && !renew) return { ok: false, reason: 'Use the reserve swap on the line-up screen.' };
  const locked = changeLock(state);
  start = start || (renew || locked || (!own && d.team) ? 'next' : 'now');
  if (start === 'now' && (locked || renew)) return { ok: false, reason: locked || 'An extension starts next season.' };
  if (start === 'next' && (renew || seat === 'reserve')) {
    const booked = seat === 'race' ? seatPlan(state, teamId).bookings[state.teams[teamId].drivers.indexOf(driverId)] : reserveBooking(state, teamId);
    if (booked) return { ok: false, reason: `${fullName(booked)} is already signed for this seat in ${nextSeason(state)}. Cancel that deal first.` };
  }
  if (own || !d.team) return { ok: true, mode: renew ? 'renew' : own ? 'promote' : 'sign', start, fee: 0 };
  const right = seat === 'race' ? callRight(state, d, teamId) : null;
  // An option or expiring contract only frees the driver at the end of the year.
  const fee = right ? callUpFee(state, d, teamId, start) : start === 'now'
    ? Math.max(buyoutFor(state, driverId), d.contract?.release || 0, severanceFor(state, driverId)) : buyoutFor(state, driverId);
  return { ok: true, mode: 'sign', start, fee, from: d.team, ...(right ? { right } : {}) };
}

export function changeLock(state) {
  if (state.phase === 'offseason') return 'The season is over. New contracts start next season.';
  return weekendLive(state) ? 'Line-up changes wait until the race weekend is over.' : null;
}

export function openDriverTalks(state, driverId, { seat = 'race', start = null } = {}) {
  const d = D(state, driverId), teamId = state.teamId;
  const type = dealType(state, driverId, seat, start);
  if (!type.ok) return { ok: false, reason: type.reason };
  const interest = driverInterest(state, driverId, teamId, seat);
  if (!interest.willing) { const worst = interest.reasons.slice().sort((a, b) => a.value - b.value)[0]; return { ok: false, reason: worst ? `${worst.label}.` : 'Not interested.', interest }; }
  const dm = driverDemand(state, driverId, teamId, seat);
  const mate = seat === 'race' ? mateAfter(state, d, teamId, null) : null;
  const wantsLead = seat === 'race' && d.rating.overall >= 90;
  // Second chance (base.js): he remembers where earlier talks about this deal ended. His minimum is the one he had then and he opens
  // at his last position, so coming back is neither cheaper nor dearer than staying at the table.
  const key = talkKey(d, seat), mem = talksMemory(state, d, key), second = talksSecond(state, d);
  const talks = { ok: true, kind: 'driver', id: driverId, team: teamId, seat, mode: type.mode, start: type.start, fee: type.fee || 0, from: type.from || null, right: type.right || null,
    round: 0, max: TALK_ROUNDS, status: 'open', interest: interest.score, reasons: interest.reasons,
    ask: mem ? { ...mem.ask } : { salary: dm.ask, years: seat === 'reserve' ? 1 : dm.years[0] + (age(state, d) < 34 ? 1 : 0), status: wantsLead ? 1 : 0, ...bonusFor(dm.ask, seat) },
    fair: dm.fair, years: dm.years, _floor: mem ? mem.floor : dm.floor, _key: key, mate: mate ? mate.id : null, agreed: null, last: null };
  if (mem) { talks._over = mem.over; if (mem.hold) talks._hold = mem.hold; }
  if (second) talks.attempt = 2;
  const held = mem && mem.hold ? `${d.last} stands by the terms you agreed last time and will not take less.` : null;
  talks.note = second ? (held ? `Second and last attempt. ${held}` : mem ? `Second and last attempt. ${d.last} remembers where the talks ended.` : 'Second and last attempt.') : held;
  return talks;
}
const talkKey = (d, seat) => `${seat}|${d.team || 'free'}`;
const bonusFor = (salary, seat) => (seat === 'race' ? defaultBonus(salary) : { win: 0, podium: 0 });

// Salary he needs for this exact package (length, status, bonuses).
function required(state, talks, offer) {
  const d = D(state, talks.id); let req = talks._floor;
  const [lo, hi] = talks.years;
  if (offer.years < lo) req *= 1 + 0.05 * (lo - offer.years);
  if (offer.years > hi) req *= 1 + 0.06 * (offer.years - hi);
  if (talks.seat === 'race') {
    const mate = talks.mate ? D(state, talks.mate) : null;
    const better = !mate || d.rating.overall >= mate.rating.overall + 1;
    if (offer.status === 1) req *= 0.95;
    if (offer.status === 2) req *= better ? 1.2 : 1.07;
    const std = defaultBonus(talks._floor);
    req += bonusValue(state, talks.team, std.win, std.podium) - bonusValue(state, talks.team, offer.win, offer.podium);
  }
  return Math.max(talks.seat === 'race' ? 250e3 : 100e3, req) * (talks._hold || 1);
}
const samePackage = (a, b) => !!a && !!b && a.years === b.years && (a.status || 0) === (b.status || 0) && (a.win || 0) === (b.win || 0) && (a.podium || 0) === (b.podium || 0);

// offer = { salary, years, status: 1|2|0, win, podium }
export function proposeDriver(state, talks, offer) {
  const d = D(state, talks.id);
  if (!d || talks.status === 'walked') return { status: 'walked', reason: 'Talks are over.' };
  const still = dealType(state, talks.id, talks.seat);
  if (!still.ok) { talks.status = 'walked'; return { status: 'walked', reason: still.reason }; }
  offer = { salary: Math.max(0, Math.round(offer.salary)), years: clamp(Math.round(offer.years || 1), 1, 5), status: talks.seat === 'race' ? (offer.status === 1 || offer.status === 2 ? offer.status : 0) : 0,
    win: talks.seat === 'race' ? Math.max(0, Math.round(offer.win || 0)) : 0, podium: talks.seat === 'race' ? Math.max(0, Math.round(offer.podium || 0)) : 0 };
  if (talks.seat === 'race' && offer.status === 2 && d.rating.overall >= 92) {
    talks.round++; talks.last = offer;
    if (talks.round >= talks.max) return walk(state, talks, `${d.last} will not sign as a number two driver.`);
    return { status: 'rejected', reason: `${d.last} will not sign as a number two driver.` };
  }
  const req = required(state, talks, offer);
  talks.last = offer;
  // he never refuses the terms he has stated himself
  if (offer.salary >= req || (samePackage(offer, talks.ask) && offer.salary >= talks.ask.salary)) { talks.status = 'accepted'; talks.agreed = offer; return { status: 'accepted', reason: `${d.last} accepts.` }; }
  talks.round++;
  const low = offer.salary < req * 0.7;
  if (low) talks.round = Math.min(talks.max, talks.round + 1);
  if (talks.round >= talks.max) return walk(state, talks, low ? `${d.last} ends the talks. The offer was too far from his value.` : `${d.last} ends the talks. You could not agree terms.`);
  // counter: his package, the salary moving from his ask towards his minimum as the rounds go
  const [lo, hi] = talks.years;
  const c = { years: clamp(offer.years, lo, hi), status: offer.status, win: offer.win, podium: offer.podium };
  const mate = talks.mate ? D(state, talks.mate) : null;
  if (talks.seat === 'race' && c.status === 2 && (!mate || d.rating.overall >= mate.rating.overall + 1)) c.status = 0;
  const need = required(state, talks, c);
  const step = [0.75, 0.35, 0.1][talks.round - 1] == null ? 0.1 : [0.75, 0.35, 0.1][talks.round - 1];
  let k = Math.max(1.005, 1 + 0.22 * step);
  if (talks._over != null) k = Math.min(k, Math.max(1, talks._over));      // second attempt: never above where he stood when the talks ended
  c.salary = roundMoney(need * k);
  if (samePackage(c, talks.ask)) c.salary = Math.min(c.salary, talks.ask.salary);
  talks.ask = c;
  const last = talks.round === talks.max - 1;
  return { status: 'counter', counter: c, reason: low ? `That is well short. ${d.last} asks for ${S.fmtMoney(c.salary)} a year.${last ? ' This is his final position.' : ''}` : `${d.last} comes back at ${S.fmtMoney(c.salary)} a year for ${c.years} ${c.years === 1 ? 'season' : 'seasons'}.${last ? ' This is his final position.' : ''}` };
}
function walk(state, talks, reason) {
  const d = D(state, talks.id);
  talks.status = 'walked';
  const f = talksFail(state, d, d.last, memoryOf(state, talks));
  talks.wait = f.line;
  if (d.team === talks.team) bumpMorale(d, -4);
  return { status: 'walked', reason, wait: f.line, fails: f.n };
}
// What he takes away from these talks: his minimum, his last stated position and how far above his need it was.
function memoryOf(state, talks) {
  const need = required(state, talks, talks.ask);
  return { key: talks._key, floor: talks._floor, ask: { ...talks.ask }, over: need > 0 ? Math.max(1, talks.ask.salary / need) : 1, ...(talks._hold ? { hold: talks._hold } : {}) };
}
/**
 * The player leaves the table. Call it whenever the dialog closes; it is safe to call twice.
 *   no offer made yet            nothing happens
 *   offers made, no agreement    failed talks: { failed: true, n, until, line } (first failure RETRY_DAYS, second COOL_DAYS)
 *   terms agreed, not signed     no wait, but he holds the player to those terms: { held: true }
 * { dry: true } reports what would happen and changes nothing.
 */
export function endDriverTalks(state, talks, { dry = false } = {}) {
  const d = talks && talks.ok ? D(state, talks.id) : null;
  if (!d) return { failed: false };
  if (talks.status === 'accepted' && talks.agreed) {
    if (!dry) {
      const base = required(state, { ...talks, _hold: 1 }, talks.agreed);
      talksHold(state, d, { key: talks._key, floor: talks._floor, ask: { ...talks.agreed }, over: 1, hold: Math.max(talks._hold || 1, base > 0 ? talks.agreed.salary / base : 1) });
      talks.status = 'left';
    }
    return { failed: false, held: true };
  }
  if (talks.status !== 'open' || !talks.last) return { failed: false };
  if (dry) { const nx = talksNext(state, d); return { failed: true, n: nx.n, until: nx.cool, line: talksLine(nx.n, nx.cool, d.last) }; }
  talks.status = 'walked';
  const f = talksFail(state, d, d.last, memoryOf(state, talks));
  talks.wait = f.line;
  return { failed: true, n: f.n, until: f.cool, line: f.line };
}
/** { n, until, line } while this driver will not talk to the player after failed talks, else null. */
export const driverTalksWait = (state, id) => { const d = D(state, id); return d ? talksWait(state, d, d.last) : null; };

// A future demotion is a commitment to the single reserve seat too.
export function reserveBooking(state, teamId) {
  const move = Object.values(state.drivers).find((d) => d.next?.team === teamId && (d.next.seat === 'reserve' || d.next.then === 'reserve'));
  if (!move) return null;
  return move.next.seat === 'reserve' ? move : D(state, move.next.replaces);
}

const winterCost = (state, d) => d.contract && !d.contract.standIn
  ? Math.round(d.contract.salary * 0.5 * Math.max(0, d.contract.end - state.season)) : 0;
const returnsToAcademy = (state, d) => d.acad || (d.series && age(state, d) <= 23 && (d.stats.starts || 0) <= 2);

// Who can make way for a new race driver, and what it costs.
export function seatOptions(state, talks) {
  const t = state.teams[talks.team]; const out = [];
  const next = talks.start === 'next';
  const { bookings } = seatPlan(state, talks.team);
  const reserveTaken = next ? reserveBooking(state, talks.team) : t.reserve && t.reserve !== talks.id && D(state, t.reserve)?.next;
  for (const [slot, id] of t.drivers.entries()) {
    const o = D(state, id); if (!o || o.id === talks.id) continue;
    if (bookings[slot] || o.next?.team === talks.team) continue;
    const leaving = next && !stays(state, o, talks.team);
    const sev = leaving ? 0 : next ? winterCost(state, o) : severanceFor(state, id);
    out.push({ id, slot, name: fullName(o), leaving, severance: sev, canReserve: !leaving && !reserveTaken });
  }
  return out;
}

// Recheck the exact choice at signature, before money or any contract changes hands.
function handover(state, request, opts, fee = 0) {
  const { team, id, start, seat, mode } = request, t = state.teams[team];
  if (mode === 'renew') return { ok: true, move: {} };
  const move = {};
  let due = fee;
  if (seat === 'race') {
    const choices = seatOptions(state, request);
    const pick = opts.replaces ? choices.find((x) => x.id === opts.replaces) : start === 'next' && choices.find((x) => x.leaving);
    if (!pick) return { ok: false, reason: opts.replaces || !choices.length ? 'That race seat is already promised. Check the next line-up and cancel the existing agreement first.' : 'Choose which driver makes way.' };
    if (!pick.leaving && opts.then === 'reserve' && !pick.canReserve) return { ok: false, reason: 'The reserve seat is already promised.' };
    move.replaces = pick.id; move.slot = pick.slot;
    move.then = pick.leaving ? null : opts.then === 'reserve' ? 'reserve' : 'release';
    if (start === 'now' && move.then === 'release') due += pick.severance;
  }
  if (start === 'now' && (seat === 'reserve' || move.then === 'reserve') && t.reserve && t.reserve !== id) {
    const old = D(state, t.reserve);
    if (old?.next) return { ok: false, reason: 'A next-season deal affects your reserve. Check the next line-up first.' };
    if (old && !returnsToAcademy(state, old)) due += severanceFor(state, old.id);
  }
  if (due && !S.canAfford(state, team, due)) return { ok: false, reason: `You cannot afford the ${S.fmtMoney(due)} in fees and severance due today.` };
  return { ok: true, move };
}

// Completes an accepted deal. opts = { replaces: driverId, then: 'reserve'|'release' } for a race seat when both seats are taken.
export function signDriver(state, talks, opts = {}) {
  const d = D(state, talks.id), teamId = talks.team;
  if (!d || teamId !== state.teamId || talks.status !== 'accepted' || !talks.agreed) return { ok: false, reason: 'No agreed terms.' };
  const start = opts.start || talks.start;
  const still = dealType(state, talks.id, talks.seat, start);
  if (!still.ok) return { ok: false, reason: still.reason };
  if (still.mode !== talks.mode || (still.from || null) !== talks.from) return { ok: false, reason: 'His contract changed. Open new talks.' };
  const o = talks.agreed, fee = still.fee || 0;
  const first = start === 'next' ? nextSeason(state) : state.season;
  const terms = { team: teamId, seat: talks.seat, salary: o.salary, end: first + o.years - 1, status: o.status, win: o.win, podium: o.podium };
  const check = handover(state, { ...talks, start }, opts, fee);
  if (!check.ok) return check;
  const { move } = check;
  if (fee) {
    if (!S.charge(state, teamId, fee, { cat: 'drivers', label: `Release fee, ${fullName(d)}`, capped: false })) return { ok: false, reason: `You cannot afford the ${S.fmtMoney(fee)} release fee.` };
    if (still.from && state.teams[still.from]) S.income(state, still.from, fee, { cat: 'transfers', label: `Release fee, ${fullName(d)}` });
    if (!still.right) sellTie(state, d.id, still.from);            // a release fee paid to the team he is tied to ends that tie
  }
  if (d.team !== teamId && underContract(state, d)) noteMove(state, d, teamId);
  if (start === 'next') {
    d.next = { ...terms, ...move };
    if (talks.mode === 'renew') bumpMorale(d, 6);
    S.log(state, talks.mode === 'renew' ? `${fullName(d)} extends with ${teamLabel(state, teamId)} to ${terms.end}` : `${fullName(d)} will ${talks.seat === 'race' ? 'race for' : 'join'} ${teamLabel(state, teamId)} in ${first}`);
  } else {
    const vacated = still.from && d.role === 'race' ? state.teams[still.from].drivers.indexOf(d.id) : -1;
    place(state, d, terms, move.replaces, move.then);
    if (vacated >= 0) fillSeat(state, still.from, vacated);
    S.log(state, `${fullName(d)} ${talks.seat === 'race' ? 'takes a race seat at' : 'joins'} ${teamLabel(state, teamId)}${talks.seat === 'reserve' ? ' as reserve driver' : ''}`);
  }
  talks.status = 'signed'; talks.start = start; talks.fee = fee;
  talksClear(d);
  return { ok: true, start, terms, fee };
}

// Puts a driver into a seat right now and deals with whoever was there.
export function place(state, d, terms, replaces, then, slot = null, winter = false) {
  const teamId = terms.team, t = state.teams[teamId];
  const contract = makeContract(state, d, terms);
  if (terms.seat === 'reserve') {
    const old = t.reserve && t.reserve !== d.id ? D(state, t.reserve) : null;
    if (old) dropReserve(state, old, winter);
    seatReserve(state, d, teamId, contract); bumpMorale(d, 8);
    return;
  }
  let idx = slot ?? t.drivers.indexOf(replaces); if (idx < 0) idx = t.drivers.indexOf(null);
  if (idx < 0) idx = t.drivers.indexOf(d.id);
  if (idx < 0) { const ids = t.drivers.slice().sort((a, b) => D(state, a).rating.overall - D(state, b).rating.overall); idx = t.drivers.indexOf(ids[0]); replaces = ids[0]; then = then || 'release'; }
  const out = replaces && replaces !== d.id ? D(state, replaces) : null;
  const wasReserve = t.reserve === d.id;
  if (out) {
    if (then === 'reserve') {
      const old = t.reserve && t.reserve !== d.id ? D(state, t.reserve) : null;
      if (old) dropReserve(state, old, winter);
      const c = { ...out.contract, seat: 'reserve', status: 0, win: 0, podium: 0 };
      t.drivers[idx] = null; out.team = null;                         // free the slot without losing his contract
      seatReserveKeep(state, out, teamId, c); bumpMorale(out, -18);
    } else {
      const sev = winter ? winterCost({ season: state.season - 1 }, out) : out.contract && out.contract.end >= state.season ? severanceFor(state, out.id) : 0;
      if (sev) S.charge(state, teamId, sev, { cat: 'severance', label: `Severance, ${fullName(out)}`, capped: false, force: true });
      detach(state, out); out.morale = 45;
    }
  }
  if (wasReserve && t.reserve === d.id) t.reserve = null;
  seatRace(state, d, teamId, idx, contract); bumpMorale(d, 10);
  setStatus(state, teamId, d, terms.status);
}
function seatReserveKeep(state, d, teamId, contract) { const t = state.teams[teamId]; t.reserve = d.id; d.team = teamId; d.role = 'reserve'; d.contract = contract; }
// The reserve who loses his place: an academy member goes back to the academy, anyone else is released (with what his contract owes him).
function dropReserve(state, old, winter = false) {
  const teamId = old.team, t = state.teams[teamId];
  if (returnsToAcademy(state, old)) { seatAcademy(state, old, teamId, Math.max(state.season + 1, (old.contract && old.contract.end) || 0)); return; }
  const sev = winter ? winterCost({ season: state.season - 1 }, old) : severanceFor(state, old.id);
  if (sev) S.charge(state, teamId, sev, { cat: 'severance', label: `Severance, ${fullName(old)}`, capped: false, force: true });
  detach(state, old);
}
// Status 1 for one driver means 2 for the other; equal means equal for both.
function setStatus(state, teamId, d, status) {
  const mate = teammateOf(state, d); d.contract.status = status;
  if (mate && mate.contract) mate.contract.status = status === 1 ? 2 : status === 2 ? 1 : 0;
}
export function rankStatus(state, teamId) {
  const [a, b] = state.teams[teamId].drivers.map((id) => D(state, id)); if (!a || !b) return;
  const gap = a.rating.overall - b.rating.overall;
  a.contract.status = gap >= 3 ? 1 : gap <= -3 ? 2 : 0; b.contract.status = gap >= 3 ? 2 : gap <= -3 ? 1 : 0;
}

// Fixed-terms promotion of the team's own reserve or academy driver (the academy contract gives the team this option).
export function promotionTerms(state, driverId, seat) {
  const d = D(state, driverId); const st = standardTerms(state, d, d.team || state.teamId, seat);
  return { salary: seat === 'race' ? roundMoney(st.salary * 0.8) : st.salary, years: seat === 'race' ? 2 : 1, status: seat === 'race' ? 2 : 0 };
}
export function promoteDriver(state, driverId, seat, opts = {}) {
  const d = D(state, driverId), teamId = d && d.team, t = teamId && state.teams[teamId];
  if (!t || teamId !== state.teamId || (d.role !== 'academy' && d.role !== 'reserve')) return { ok: false, reason: 'Not one of your reserve or academy drivers.' };
  if (seat === 'reserve' && d.role === 'reserve') return { ok: false, reason: 'Already the reserve driver.' };
  const type = dealType(state, driverId, seat, opts.start);
  if (!type.ok) return type;
  const p = promotionTerms(state, driverId, seat);
  const next = type.start === 'next';
  const first = next ? nextSeason(state) : state.season;
  const terms = { team: teamId, seat, salary: p.salary, end: first + p.years - 1, status: p.status, ...bonusFor(p.salary, seat) };
  const check = handover(state, { team: teamId, id: driverId, seat, start: type.start }, opts);
  if (!check.ok) return check;
  const { move } = check;
  if (next) { d.next = { ...terms, ...move }; S.log(state, `${fullName(d)} will ${seat === 'race' ? 'race for' : 'be reserve driver at'} ${teamLabel(state, teamId)} in ${first}`); }
  else { place(state, d, terms, move.replaces, move.then); S.log(state, `${fullName(d)} is promoted to ${seat === 'race' ? 'a race seat' : 'reserve driver'} at ${teamLabel(state, teamId)}`); }
  return { ok: true, start: next ? 'next' : 'now', terms };
}

// Cancels a deal the player agreed for next season (a renewal or a signing). The driver is owed half the first year.
export function cancelNext(state, driverId) {
  const d = D(state, driverId); if (!d || !d.next || d.next.team !== state.teamId) return { ok: false, reason: 'Nothing to cancel.' };
  const cost = d.next.seat === 'academy' ? 0 : Math.round(d.next.salary * 0.5);
  if (!S.charge(state, state.teamId, cost, { cat: 'severance', label: `Cancelled contract, ${fullName(d)}`, capped: false })) return { ok: false, reason: `You cannot afford the ${S.fmtMoney(cost)} it costs to cancel.` };
  d.next = null; bumpMorale(d, -12);
  finalCancelled(state, d);            // a comeback that had not begun: he retires after all
  return { ok: true, cost };
}

// ---------- firing and swapping ----------
export function releaseDriver(state, driverId) {
  const d = D(state, driverId), teamId = d && d.team, t = teamId && state.teams[teamId];
  if (!t) return { ok: false, reason: 'He is not under contract.' };
  if (d.next?.team === teamId || (d.role === 'race' && seatPlan(state, teamId).bookings[t.drivers.indexOf(driverId)])) return { ok: false, reason: 'Cancel the next-season deal before releasing him.' };
  if (weekendLive(state) && d.role === 'race') return { ok: false, reason: 'Line-up changes wait until the race weekend is over.' };
  const cost = d.role === 'academy' ? 0 : severanceFor(state, driverId);
  if (cost && !S.charge(state, teamId, cost, { cat: 'severance', label: `Severance, ${fullName(d)}`, capped: false })) return { ok: false, reason: `You cannot afford the ${S.fmtMoney(cost)} severance.` };
  const idx = t.drivers.indexOf(d.id), role = d.role;
  detach(state, d); d.morale = 45;
  let replacement = null;
  if (idx >= 0) replacement = fillSeat(state, teamId, idx, new Set([driverId]));
  S.log(state, `${teamLabel(state, teamId)} ${role === 'academy' ? 'release' : 'part company with'} ${fullName(d)}`);
  return { ok: true, cost, replacement };
}
// Who would step in if this race driver left today (for the confirmation text).
export function standInFor(state, teamId, exceptId) {
  const t = state.teams[teamId]; const r = t.reserve && D(state, t.reserve);
  if (r && r.sl && !r.next && r.id !== exceptId) return { id: r.id, from: 'reserve' };
  const c = freeAgents(state).filter((x) => x.id !== exceptId)[0];
  return c ? { id: c.id, from: 'free' } : null;
}
const freeAgents = (state) => Object.values(state.drivers).filter((x) => x.role === 'free' && x.sl && !x.next && age(state, x) >= 18).sort((a, b) => b.rating.overall - a.rating.overall);

// Never leaves a race seat empty: the reserve steps up, else the best free agent comes in on a stand-in deal, else a newcomer.
export function fillSeat(state, teamId, idx, excluded = null) {
  const t = state.teams[teamId];
  const r = t.reserve && D(state, t.reserve);
  let d, how;
  if (r && r.sl && !r.next && !excluded?.has(r.id)) {
    d = r; how = 'reserve';
    const salary = Math.max(r.contract.salary, roundMoney(marketSalary(r.rating.overall) * 0.5));
    const c = makeContract(state, r, { team: teamId, seat: 'race', salary, end: Math.max(r.contract.end, state.season), status: 2 });
    c.cover = state.season;                                    // Update 13: he covers a seat that fell empty this season (moves.js vacancy)
    t.reserve = null; seatRace(state, r, teamId, idx, c);
  } else {
    d = freeAgents(state).find((x) => !excluded?.has(x.id)) || makeJunior(state, { ready: true }); how = 'free';
    const salary = roundMoney(Math.max(400e3, marketSalary(d.rating.overall) * 0.5));
    const c = makeContract(state, d, { team: teamId, seat: 'race', salary, end: state.season, status: 2 }); c.standIn = true; c.release = 0;
    seatRace(state, d, teamId, idx, c);
  }
  bumpMorale(d, 8);
  if (isPlayerTeam(state, teamId)) {
    S.inbox(state, { from: 'Sporting director', cat: 'people', decision: true, title: `${fullName(d)} takes the empty race seat`,
      body: how === 'reserve' ? `Your reserve driver ${fullName(d)} steps up to the race seat. You have no reserve driver now. Choose a permanent line-up on the Drivers screen.`
        : `${fullName(d)} comes in on a stand-in deal to the end of the season so that both cars can race. Choose a permanent driver on the Drivers screen.`, link: { screen: 'drivers', params: {} } });
  }
  return d.id;
}

// Race driver and reserve change places. Contracts and pay stay as they are.
export function swapDrivers(state, teamId, raceDriverId) {
  const t = state.teams[teamId]; const a = D(state, raceDriverId), b = t.reserve && D(state, t.reserve);
  const idx = t.drivers.indexOf(raceDriverId);
  if (!a || idx < 0) return { ok: false, reason: 'Not one of your race drivers.' };
  if (!b) return { ok: false, reason: 'You have no reserve driver.' };
  if (!b.sl) return { ok: false, reason: `${fullName(b)} has no super licence.` };
  if (a.next || b.next || seatPlan(state, teamId).bookings[idx]) return { ok: false, reason: 'A next-season deal affects this swap. Check the next line-up first.' };
  const locked = changeLock(state); if (locked) return { ok: false, reason: locked };
  t.drivers[idx] = b.id; t.reserve = a.id;
  a.role = 'reserve'; b.role = 'race';
  a.contract = { ...a.contract, seat: 'reserve' }; b.contract = { ...b.contract, seat: 'race', ...(b.contract.win ? {} : defaultBonus(b.contract.salary)) };
  if (b.num == null) assignNumber(state, b);
  bumpMorale(a, -18); bumpMorale(b, 12);
  S.log(state, `${fullName(b)} replaces ${fullName(a)} in the ${teamLabel(state, teamId)} race line-up`);
  return { ok: true };
}

// ---------- the market list for the player ----------
// filter: { seat: 'race'|'reserve' }. Every driver who could in principle be signed, with how he sees the team.
export function driverMarket(state, { seat = 'race' } = {}) {
  const teamId = state.teamId; const out = [];
  for (const d of Object.values(state.drivers)) {
    if (d.role === 'retired' || d.team === teamId) continue;
    if (d.role === 'academy' && !d.sl && seat === 'race') continue;
    if (!d.sl && age(state, d) < 18) continue;
    if (d.role === 'free' && !d.sl && seat === 'race') continue;
    if (seat === 'reserve' && d.role === 'race') continue;
    const type = dealType(state, d.id, seat);
    const interest = driverInterest(state, d.id, teamId, seat);
    const dm = driverDemand(state, d.id, teamId, seat);
    const opt = seat === 'race' && optionOpen(state, d);
    const mem = talksMemory(state, d, talkKey(d, seat));
    out.push({ id: d.id, kind: d.role === 'free' ? 'free' : (d.contract && d.contract.end <= state.season) || opt ? 'expiring' : 'contracted', role: d.role, team: d.team, ...(opt ? { option: d.contract.option.season } : {}),
      overall: d.rating.overall, age: age(state, d), interest: interest.score, willing: interest.willing && type.ok, blocker: type.ok ? (interest.willing ? null : (interest.reasons.slice().sort((a, b) => a.value - b.value)[0] || {}).label || 'Not interested') : type.reason,
      ask: mem ? mem.ask.salary : dm.ask, ...(type.wait ? { wait: type.wait } : {}), fee: type.ok ? type.fee || 0 : buyoutFor(state, d.id), start: type.ok ? type.start : null, end: d.contract ? d.contract.end : null, salary: d.contract ? d.contract.salary : 0 });
  }
  return out.sort((a, b) => b.overall - a.overall);
}

// ---------- rival teams ----------
const aiTeams = (state) => Object.keys(state.teams).filter((id) => !isPlayerTeam(state, id)).sort((a, b) => teamAppeal(state, b) - teamAppeal(state, a) || (a < b ? -1 : 1));
const stays = (state, d, teamId) => !d.retiring && (d.next ? d.next.team === teamId && d.next.seat === 'race' : d.contract && d.contract.end > state.season);
// Next year's race seats of a team as things stand: who is secured, how many seats are open.
export function seatPlan(state, teamId) {
  const t = state.teams[teamId];
  const incoming = Object.values(state.drivers).filter((d) => d.next && d.next.team === teamId && d.next.seat === 'race' && !t.drivers.includes(d.id));
  const current = t.drivers.map((id) => D(state, id));
  const bookings = [null, null];
  // Older saves identify only the outgoing driver. Unassigned rival deals go to an opening.
  for (const d of incoming) {
    const slot = d.next.slot ?? t.drivers.indexOf(d.next.replaces);
    if ((slot === 0 || slot === 1) && !bookings[slot]) bookings[slot] = d;
  }
  for (const d of incoming) if (!bookings.includes(d)) {
    const slot = current.findIndex((o, i) => !bookings[i] && (!o || !stays(state, o, teamId)));
    if (slot >= 0) bookings[slot] = d;
  }
  const staying = current.filter((d, i) => d && !bookings[i] && stays(state, d, teamId));
  const expiring = current.filter((d, i) => d && !bookings[i] && !d.next && !d.retiring && d.contract && d.contract.end <= state.season);
  return { staying, incoming, bookings, expiring, open: Math.max(0, 2 - staying.length - incoming.length) };
}
// How long a rival team commits to a race driver (Update 13). Not everybody gets the same two years: a driver well above the
// team's standard is tied down for three, veterans go year by year, a new signing gets at least two, and renewals vary (one year
// for a driver the team has doubts about, as often as not).
// Contracts therefore run out in different winters and the market moves a little every year instead of a lot every other year.
export function aiYears(state, d, teamId, base) {
  const a = age(state, d);
  if (a >= 36 || a <= 23) return base;
  const rel = d.rating.overall - teamStandard(teamAppeal(state, teamId)), h = hash01(`len|${d.id}|${nextSeason(state)}`);
  if (rel >= 4 && a <= 31) return h < 0.5 ? 3 : 2;
  if (a >= 33) return h < 0.5 ? 1 : 2;
  // a new signing gets two seasons to settle (nobody changes teams every winter); only a renewal can be for a single year
  if (!(d.team === teamId && d.role === 'race')) return h > 0.85 ? 3 : 2;
  if (rel < -1) return h < 0.5 ? 1 : 2;
  return h < 0.3 ? 1 : h > 0.85 ? 3 : 2;
}
export function aiTerms(state, d, teamId, seat) {
  const st = standardTerms(state, d, teamId, seat); const first = nextSeason(state);
  const years = seat === 'race' ? aiYears(state, d, teamId, st.years) : st.years;
  return { team: teamId, seat, salary: st.salary, end: first + years - 1, status: 0, ...bonusFor(st.salary, seat) };
}
const candScore = (state, d, teamId) => {
  const a = age(state, d);
  return d.rating.overall + (a < 26 ? (d.potential - d.rating.overall) * 0.3 : 0) - Math.max(0, a - 33) * 1.1 + (d.team === teamId ? 2.5 : 0) + tieBonus(state, d, teamId) + 2 * S.rand(state, STREAM);
};
// Would his own team keep him? Good enough for the team's standing, not at the end of his career, not at war with the team.
function wanted(state, d) {
  if (!d.team || d.retiring) return false;
  const a = age(state, d), ov = d.rating.overall;
  return ov >= teamStandard(teamAppeal(state, d.team)) - 3 && !(a >= 40 && ov < 86) && !(a >= 37 && ov < 80) && (d.morale == null || d.morale >= 30) && !(d.contract && d.contract.standIn);
}
export const teamWouldKeep = (state, d) => wanted(state, d);   // entry.js: the team he drives for has first call on him
// Update 13, silly season. A driver under contract beyond this season moves for one of three reasons only:
//   call-up   the team holds a tie that carries the right, or is the parent of his sister team (ties.js): he is good enough for it and
//             says yes; the team that loses him gets the call-up fee
//   approach  a clearly bigger team (appeal APPROACH_GAP above his own) with an open seat pays his release fee. He must be at its
//             standard, his team must be able to replace him sensibly, and the team asks in some winters only (APPROACH_CHANCE)
//   wants out a driver who has asked to leave (exitRequests) goes for 60 percent of the fee to any better team
// Never more than MAX_CONTRACT_MOVES such moves a winter, one per buying team, and no chain: a team that has lost or bought a driver
// this way does not buy another, and no team loses two.
export const APPROACH_GAP = 15, APPROACH_CHANCE = 0.5, LOW_GAP = 22;
// Someone the team could put in the seat without falling apart: its own reserve or a free agent near the driver it loses.
export function replaceable(state, teamId, d) {
  const need = Math.min(d.rating.overall - 4, teamStandard(teamAppeal(state, teamId)) - 2);
  const t = state.teams[teamId], r = t && t.reserve && D(state, t.reserve);
  if (r && r.sl && r.rating.overall >= need) return true;
  return freeAgents(state).some((x) => x.rating.overall >= need && age(state, x) < 38);
}
// Drivers a rival team could sign for a race seat next year. final = the last pass before the season (nobody under contract moves).
function candidates(state, teamId, { final = false } = {}) {
  const appeal = teamAppeal(state, teamId), std = teamStandard(appeal), out = [];
  const late = state.phase === 'offseason' || S.seasonProgress(state) >= 0.6;
  const M = mkt(state);
  for (const d of Object.values(state.drivers)) {
    if (d.role === 'retired' || d.retiring || d.final != null || !d.sl || age(state, d) < 18) continue;      // final: rival teams do not sign a driver on his final seasons
    // signed for next year: out of reach, except that an extension where he is does not stop the team that holds his tie
    if (d.next && !(extended(d) && d.team !== teamId && !final && callRight(state, d, teamId))) continue;
    if (d.role === 'race' && d.team === teamId) continue;
    if (optionOpen(state, d) && !isPlayerTeam(state, teamId)) continue;                    // his option keeps him where he is unless the player signs him
    if (age(state, d) >= 39 && d.team !== teamId && !final) continue;                      // nobody builds a team around a newcomer of 39
    const right = d.team && d.team !== teamId ? callRight(state, d, teamId) : null;
    // the team that holds his tie has a seat open and he is good enough for it: nobody else signs him until that seat is settled
    if (!right && !final && d.team && d.team !== teamId) { const cl = claimant(state, d); if (cl && cl !== teamId && cl !== d.team) continue; }
    let fee = 0, kind = null, ask = false;
    if (d.role === 'free') { /* available */ }
    else if (d.team === teamId) { /* own reserve or junior */ }
    else if (d.role === 'race') {
      const exp = (d.contract.end <= state.season && !extended(d)) || !!d.contract.standIn;
      const mine = isPlayerTeam(state, d.team);
      if (exp) {
        if (final || (mine && !late)) continue;
        // his own team has first call: he only moves for a clear step up, when they do not want him, or to the team he is tied to
        if (!right && !mine && wanted(state, d) && !(appeal >= teamAppeal(state, d.team) + 15 && d.rating.overall >= std - 7)) continue;
      }
      else {
        if (final || M.moves >= MAX_CONTRACT_MOVES || M.no[d.id] || offerFor(state, d.id)) continue;
        if (right) {
          if (d.rating.overall < std - 5 || !callUpWilling(state, d, teamId, aiTerms(state, d, teamId, 'race').salary)) continue;
          fee = callUpFee(state, d, teamId, 'next'); kind = 'callup';
        } else {
          const wantsOut = d.wantsOut === state.season;
          if (M.bought[teamId] || M.sold[teamId] || M.sold[d.team]) continue;
          if (appeal < teamAppeal(state, d.team) + (wantsOut ? 5 : APPROACH_GAP) || d.rating.overall < std - (wantsOut ? 2 : 0)) continue;
          if (!wantsOut && hash01(`approach|${d.id}|${teamId}|${state.season}`) > APPROACH_CHANCE) continue;
          const clause = buyoutFor(state, d.id);
          // the player's driver: the full release fee is his contract and takes him (an unsettled driver only, as before);
          // anything less is an offer the player answers
          if (mine) { if (d.morale < 40) fee = clause; else { fee = roundMoney(clause * (wantsOut ? 0.6 : 0.75)); ask = true; } }
          else { fee = wantsOut ? roundMoney(clause * 0.6) : clause; if (!replaceable(state, d.team, d)) continue; }
          kind = 'buy';
        }
        if (fee && !S.canAfford(state, teamId, fee)) continue;
      }
    } else {
      // someone else's reserve or junior: only when his own team has no seat for him, or when this team holds his tie
      if (right) fee = callUpFee(state, d, teamId, 'next');
      else {
        if (isPlayerTeam(state, d.team)) { if (d.contract && d.contract.end > state.season) continue; }
        else if (seatPlan(state, d.team).open > 0 && !final) continue;
        // a rival academy places a junior it has no seat for and keeps its tie to him; the player's junior is bought and the tie ends
        if (d.role === 'academy' && isPlayerTeam(state, d.team)) { fee = academyBuyout(state, d); kind = 'release'; }
      }
    }
    if (kind !== 'callup' && driverInterest(state, d.id, teamId, 'race').score < 40 && !(final && d.role !== 'race')) continue;
    // a driver who has to be bought out of a contract must be clearly better than what is free
    out.push({ d, fee, kind, ask, score: candScore(state, d, teamId) - (kind === 'buy' ? 3 : 0) });
  }
  return out.sort((a, b) => b.score - a.score);
}
// Once a season, when the market opens: drivers under contract who have had enough ask to leave.
function exitRequests(state) {
  if (!state.people) state.people = {};
  if (state.people.outSeason === state.season) return;
  state.people.outSeason = state.season;
  for (const d of Object.values(state.drivers)) {
    if (!underContract(state, d) || d.next || d.retiring || d.final != null || optionOpen(state, d)) continue;
    const ov = d.rating.overall, mate = teammateOf(state, d);
    const car = (d.low || 0) >= 2 && ambition(ov) - teamAppeal(state, d.team) >= LOW_GAP;
    const second = d.contract.status === 2 && mate && ov > mate.rating.overall + 1.5 && (d.morale == null ? 65 : d.morale) < 45;
    if (!car && !second) continue;
    d.wantsOut = state.season;
    const why = car ? 'He has spent two seasons in a car well below his level.' : 'He is number two to a slower team mate and has had enough.';
    S.log(state, `${fullName(d)} has asked to leave ${teamLabel(state, d.team)}`, why);
    if (isPlayerTeam(state, d.team)) S.inbox(state, { from: 'Driver management', cat: 'people', title: `${fullName(d)} has asked to leave`,
      body: `${why} He is under contract to ${d.contract.end}, so nothing changes unless a bigger team makes an offer. If one does, the decision is yours.`, link: { screen: 'drivers', params: {} } });
  }
}
// End of a season: how long each race driver has been in a car well below his level.
export function seasonMood(state) {
  for (const d of Object.values(state.drivers)) {
    if (d.role === 'race' && d.team && ambition(d.rating.overall) - teamAppeal(state, d.team) >= LOW_GAP) d.low = (d.low || 0) + 1; else delete d.low;
    if (d.wantsOut && d.wantsOut <= state.season) delete d.wantsOut;
  }
}
const real2027 = (state) => state.season === 2026;
const preferred2027 = (state, teamId) => (real2027(state) ? (GRID_2027.teams[teamId] || []) : []);

function announce(state, d, teamId, text) {
  S.log(state, text);
  if (isPlayerTeam(state, d.team) && d.team !== teamId) {
    S.inbox(state, { from: 'Driver management', cat: 'people', title: `${fullName(d)} is leaving`, body: `${fullName(d)} has agreed to join ${teamLabel(state, teamId)} for ${nextSeason(state)}. He sees out the season with you.`, link: { screen: 'drivers', params: {} } });
  }
}
function aiSign(state, teamId, c) {
  const d = c.d, own = d.team === teamId, from = d.team, mine = isPlayerTeam(state, from) && !own;
  const terms = aiTerms(state, d, teamId, 'race'), Y = nextSeason(state);
  // less than the release fee for one of the player's drivers: the player answers (moves.js answerOffer)
  if (c.ask) { pushOffer(state, d, teamId, { fee: c.fee, salary: terms.salary, end: terms.end }); return; }
  const callup = c.kind === 'callup', label = `${callup ? 'Call-up fee' : 'Release fee'}, ${fullName(d)}`;
  if (c.fee) { S.charge(state, teamId, c.fee, { cat: 'drivers', label, capped: false, force: true }); if (from && state.teams[from]) S.income(state, from, c.fee, { cat: 'transfers', label }); }
  if (!own && underContract(state, d)) noteMove(state, d, teamId);
  if (c.fee && !callup) sellTie(state, d.id, from);
  if (mine && callup) {
    S.inbox(state, { from: 'Driver management', cat: 'people', decision: true, title: `${teamLabel(state, teamId)} call up ${fullName(d)} for ${Y}`, link: { screen: 'drivers', params: { tab: 'market' } },
      body: `${teamLabel(state, teamId)} have used their claim on ${fullName(d)}. He races for them from ${Y} and sees out the season with you. ${c.fee ? `You receive ${S.fmtMoney(c.fee)} for the rest of his contract.` : PARENT[from] === teamId ? 'No fee is paid inside the Red Bull group.' : 'His contract with you ends with the season, so no fee is due.'} His seat is open for ${Y}.` });
  } else if (mine && c.fee) {
    S.inbox(state, { from: 'Driver management', cat: 'people', title: `${teamLabel(state, teamId)} trigger the release clause of ${fullName(d)}`, body: `${teamLabel(state, teamId)} have paid ${S.fmtMoney(c.fee)} to release ${fullName(d)} from his contract. He joins them for ${Y}.` });
  }
  d.next = { ...terms, ...(callup ? { callup: true } : {}) };
  const text = own ? `${teamLabel(state, teamId)} promote ${fullName(d)} to a race seat for ${Y}`
    : callup ? `${teamLabel(state, teamId)} call up ${fullName(d)} from ${teamLabel(state, from)} for ${Y}` : `${fullName(d)} signs for ${teamLabel(state, teamId)} for ${Y}`;
  if (mine && (callup || c.fee)) S.log(state, text); else announce(state, d, teamId, text);
}
function aiRenew(state, d, teamId) {
  d.next = aiTerms(state, d, teamId, 'race');
  S.log(state, `${fullName(d)} extends with ${teamLabel(state, teamId)} to ${d.next.end}`);
}
// The team that could call this driver up for next year and has a seat to fill: his own team waits for its decision before it
// offers him an extension (until mid-December, when everybody settles).
function claimant(state, d) {
  if (state.phase === 'offseason' && state.date.slice(5) >= '12-10') return null;
  const t = tieOf(state, d.id), teamId = t && callRight(state, d, t.team) ? t.team : PARENT[d.team] && callRight(state, d, PARENT[d.team]) ? PARENT[d.team] : null;
  if (!teamId || isPlayerTeam(state, teamId)) return null;
  return seatPlan(state, teamId).open > 0 && d.rating.overall >= teamStandard(teamAppeal(state, teamId)) - 5 ? teamId : null;
}
// One decision for one rival team: renew an expiring driver or sign someone for an open seat.
function aiAct(state, teamId, { force = false, renewOnly = false } = {}) {
  const plan = seatPlan(state, teamId); if (plan.open <= 0) return false;
  if (((state.people && state.people.offers) || []).some((o) => o.team === teamId)) return false;      // waiting for the player's answer
  const appeal = teamAppeal(state, teamId), std = teamStandard(appeal), pref = preferred2027(state, teamId);
  const cands = candidates(state, teamId);
  // the confirmed 2027 grid comes first
  if (pref.length) {
    for (const id of pref) {
      const d = D(state, id); if (!d || d.next || d.role === 'retired') continue;
      if (plan.expiring.includes(d)) { aiRenew(state, d, teamId); return true; }
      const c = cands.find((x) => x.d.id === id) || (d.team === teamId && d.role !== 'race' ? { d, fee: 0 } : null);
      if (c) { aiSign(state, teamId, c); return true; }
    }
  }
  // renewals: a driver the team rates stays unless someone clearly better is there for the taking; one it has doubts about stays only if nobody better is
  const pool = renewOnly ? cands.filter((c) => c.d.rating.overall >= std + 2) : cands;
  const best = pool[0];
  for (const d of plan.expiring.slice().sort((a, b) => b.rating.overall - a.rating.overall)) {
    if (real2027(state) && pref.length && !pref.includes(d.id) && pref.every((id) => { const p = D(state, id); return p && (!p.next || p.next.team === teamId); })) continue;   // lost his seat in the real 2027 grid
    const ov = d.rating.overall, keep = wanted(state, d);
    if (renewOnly && !keep) continue;
    if (!force && claimant(state, d)) continue;
    const old = age(state, d) >= 40 && ov < 86;
    if (!keep && old && !force) continue;
    if (!best || best.score <= ov + (keep ? 2.5 : 0.5)) { aiRenew(state, d, teamId); return true; }
  }
  if (renewOnly && !(best && best.score >= std)) return false;
  if (best && (force || best.score >= std - 7)) { aiSign(state, teamId, best); return true; }
  // nobody better around: keep the best of the expiring drivers after all
  if (force && plan.expiring.length) { aiRenew(state, plan.expiring.sort((a, b) => b.rating.overall - a.rating.overall)[0], teamId); return true; }
  return false;
}

// Weekly during the second half of the season and the off-season.
export function aiMarketStep(state) {
  const off = state.phase === 'offseason';
  if (!off && (state.phase !== 'season' || S.seasonProgress(state) < 0.35)) return;
  // the real announcement dates of 2026
  if (real2027(state)) for (const m of MOVES_2027) {
    if (!m.to || !m.announced || state.date < m.announced || isPlayerTeam(state, m.to)) continue;
    const d = D(state, m.driver); if (!d || d.next || d.role === 'retired' || (d.team !== m.to && d.role !== 'free')) continue;
    if (seatPlan(state, m.to).open > 0) aiSign(state, m.to, { d, fee: 0 });
  }
  retirementAnnouncements(state);
  exitRequests(state);
  // first the teams secure the drivers they want to keep; the open market follows from the last third of the season
  const early = !off && S.seasonProgress(state) < 0.6;
  for (const teamId of aiTeams(state)) {
    if (seatPlan(state, teamId).open <= 0) continue;
    if (S.rand(state, STREAM) < (off ? 0.6 : early ? 0.3 : 0.25)) aiAct(state, teamId, { renewOnly: early });
  }
}

// ---------- season rollover ----------
// Older saves named only the incumbent. Resolve those before retirement or a move clears his seat.
function resolveBookedSlots(state) {
  for (const d of Object.values(state.drivers)) {
    const n = d.next;
    if (n?.seat === 'race' && n.replaces && n.slot == null) {
      const idx = state.teams[n.team]?.drivers.indexOf(n.replaces);
      if (idx >= 0) n.slot = idx;
    }
  }
}
// Called from onNewSeason (state.season is the new year). Contracts that ended last year lapse, agreed moves take effect, every seat is filled.
export function applyNewSeason(state) {
  const Y = state.season, all = Object.values(state.drivers);
  resolveBookedSlots(state);
  // an option for this year has been used one way or the other
  for (const d of all) if (d.contract && d.contract.option && d.contract.option.season <= Y) delete d.contract.option;
  // 1. everyone whose deal ended and who has nothing agreed leaves his seat; movers leave their old seat
  for (const d of all) {
    if (d.role === 'retired' || !d.contract) continue;
    const c = d.contract;
    if (d.next) { if (!(d.next.team === d.team && d.next.seat === c.seat)) pendingDetach(state, d); continue; }
    if (c.end < Y) { if (d.role === 'academy') { c.end = Y; continue; } detachKeep(state, d); }
  }
  // 2. agreed deals
  const priority = (d) => d.next.seat !== 'race' ? 2 : d.next.slot != null ? 0 : 1;
  const movers = all.filter((d) => d.next).sort((a, b) => priority(a) - priority(b) || b.rating.overall - a.rating.overall);
  const assigned = new Set();
  // A stand-in for the other car must not undo a signed reserve deal, demotion or release.
  const excluded = new Set();
  for (const d of movers) {
    const n = d.next; d.next = null;
    const t = state.teams[n.team]; if (!t) continue;
    if (n.team === state.teamId) {
      if (n.seat === 'reserve') excluded.add(d.id);
      if (n.replaces) excluded.add(n.replaces);
    }
    const terms = { team: n.team, seat: n.seat, salary: n.salary, end: Math.max(n.end, Y), status: n.status || 0, win: n.win, podium: n.podium };
    if (d.team === n.team && d.contract && d.contract.seat === n.seat) { d.contract = makeContract(state, d, terms); continue; }
    if (n.seat === 'academy') { seatAcademy(state, d, n.team, terms.end); continue; }
    if (n.seat === 'reserve') { const old = t.reserve && t.reserve !== d.id ? D(state, t.reserve) : null; if (old) dropReserve(state, old, true); seatReserve(state, d, n.team, makeContract(state, d, terms)); if (n.academy) d.acad = true; continue; }
    let idx = n.slot === 0 || n.slot === 1 ? n.slot : t.drivers.indexOf(null);
    if (idx >= 0 && assigned.has(t.drivers[idx])) idx = t.drivers.indexOf(null);
    if (idx < 0) {
      const replaceable = t.drivers.filter((id) => !assigned.has(id)).sort((a, b) => D(state, a).rating.overall - D(state, b).rating.overall);
      idx = t.drivers.indexOf(replaceable[0]);
      if (idx < 0) continue;
    }
    place(state, d, terms, t.drivers[idx], n.then || 'release', idx, true);
    assigned.add(d.id);
  }
  // 3. open seats at rival teams, best teams first; then the player's (stand-in and a decision)
  for (let pass = 0; pass < 3; pass++) {
    for (const teamId of aiTeams(state)) {
      const t = state.teams[teamId];
      for (let idx = 0; idx < 2; idx++) {
        if (t.drivers[idx]) continue;
        const c = candidates(state, teamId, { final: true })[0];
        if (!c) { fillSeat(state, teamId, idx); continue; }
        const d = c.d; const st = standardTerms(state, d, teamId, 'race');
        if (c.fee && d.team && state.teams[d.team]) { S.charge(state, teamId, c.fee, { cat: 'drivers', label: `Release fee, ${fullName(d)}`, capped: false, force: true }); S.income(state, d.team, c.fee, { cat: 'transfers', label: `Release fee, ${fullName(d)}` }); if (c.kind !== 'callup') sellTie(state, d.id, d.team); }
        const own = d.team === teamId;
        if (t.reserve === d.id) t.reserve = null;
        seatRace(state, d, teamId, idx, makeContract(state, d, { team: teamId, seat: 'race', salary: st.salary, end: Y + st.years - 1, status: 0 }));
        S.log(state, own ? `${teamLabel(state, teamId)} promote ${fullName(d)} to a race seat` : `${fullName(d)} signs for ${teamLabel(state, teamId)}`);
      }
    }
  }
  const pt = state.teams[state.teamId];
  if (pt) for (let idx = 0; idx < 2; idx++) if (!pt.drivers[idx]) fillSeat(state, state.teamId, idx, excluded);
  // 4. reserves of rival teams
  for (const teamId of aiTeams(state)) { if (!state.teams[teamId].reserve) aiReserve(state, teamId); rankStatus(state, teamId); }
  // 5. housekeeping for the new year
  for (const d of Object.values(state.drivers)) {
    if (d.role === 'retired') continue;
    d.fp1 = 0; delete d.fp1Team; talksClear(d);
    d.rookie = (d.stats.starts || 0) <= 2;
    if (d.role === 'free') d.idle = (d.idle || 0) + (d.series ? 0 : 1); else delete d.idle;
    if (!d.contract && d.role !== 'free') { d.role = 'free'; d.team = null; }
  }
  championNumber(state);
}
// Leaves the seat but keeps team.drivers slots as null until the fill pass.
function detachKeep(state, d) {
  const wasPlayer = isPlayerTeam(state, d.team), role = d.role, teamId = d.team;
  detach(state, d);
  if (wasPlayer && role !== 'academy') S.inbox(state, { from: 'Driver management', cat: 'people', title: `${fullName(d)} has left the team`, body: `His contract ended with the ${state.season - 1} season and was not renewed.`, link: { screen: 'drivers', params: {} } });
  void teamId;
}
function pendingDetach(state, d) {
  const n = d.next;
  if (n.seat === 'reserve' && d.role === 'academy' && d.team === n.team) n.academy = true;
  detach(state, d); d.next = n;
}

function aiReserve(state, teamId) {
  const t = state.teams[teamId], Y = state.season;
  // Nobody clearly quicker than the team's slower race driver settles for the reserve role.
  const slow = Math.min(...t.drivers.map((id) => (D(state, id) ? D(state, id).rating.overall : 99)));
  const pool = Object.values(state.drivers).filter((d) => d.role !== 'retired' && !d.next && age(state, d) >= 18 && ((d.role === 'academy' && d.team === teamId && d.rating.overall >= 66) || (d.role === 'free' && d.sl && d.rating.overall >= 70 && d.rating.overall <= slow + 1)))
    .map((d) => ({ d, score: d.rating.overall - Math.max(0, age(state, d) - 34) * 1.5 + (d.team === teamId ? 8 : 0) + (d.sl ? 3 : 0) + (driverInterest(state, d.id, teamId, 'reserve').score - 50) * 0.15 + 2 * S.rand(state, STREAM) }))
    .sort((a, b) => b.score - a.score);
  const c = pool[0]; if (!c) return;
  seatReserve(state, c.d, teamId, makeContract(state, c.d, { team: teamId, seat: 'reserve', salary: roundMoney(reserveSalary(c.d.rating.overall)), end: Y, status: 0 }));
  void t;
}

// The champion may carry number 1; the previous holder goes back to his own number.
function championNumber(state) {
  const h = (state.history || [])[(state.history || []).length - 1];
  const champ = h && h.champions && (h.champions.driver || h.champions.drivers);
  const id = champ && (typeof champ === 'string' ? champ : champ.id);
  for (const d of Object.values(state.drivers)) {
    if (d.num === 1 && d.id !== id) { d.num = null; d.num = d.num0 || null; if (d.num == null || Object.values(state.drivers).some((o) => o !== d && o.num === d.num && inF1(o))) assignNumber(state, d); }
  }
  const c = id && D(state, id);
  if (c && c.role === 'race' && c.id !== 'hamilton' && c.num !== 1) { c.num0 = c.num0 || c.num; c.num = 1; }
}

// ---------- retirements ----------
// Race drivers near the end decide when the driver market opens, before anyone offers them another year. They see out the season.
const raceRetireChance = (a, ov) => (a >= 45 ? 1 : a >= 42 ? 0.75 : a >= 40 ? (ov < 86 ? 0.7 : 0.3) : a >= 37 ? (ov < 80 ? 0.5 : 0.08) : a >= 35 && ov < 78 ? 0.25 : 0);
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const careerLine = (d) => `${count(d.stats.starts, 'start', 'starts')}, ${count(d.stats.wins || 0, 'win', 'wins')}, ${count(d.stats.titles || 0, 'title', 'titles')}.`;
export function retirementAnnouncements(state) {
  if (!state.people) state.people = {};
  if (state.people.retSeason === state.season) return;
  state.people.retSeason = state.season;
  for (const d of Object.values(state.drivers)) {
    if (d.role !== 'race' || d.next || d.retiring || !d.contract) continue;
    if (d.final != null && d.final <= state.season) { lastSeason(state, d); continue; }      // Update 14: the final contract runs out, no draw
    if (d.contract.end > state.season || mustStay(state, d)) continue;
    const a = age(state, d) + 1;                                           // his age next season
    if (S.rand(state, STREAM) >= raceRetireChance(a, d.rating.overall)) continue;
    d.retiring = true;
    S.log(state, `${fullName(d)} will retire from Formula 1 at the end of the season`, d.stats.starts ? careerLine(d) : '');
    if (isPlayerTeam(state, d.team)) S.inbox(state, { from: 'Driver management', cat: 'people', decision: true, title: `${fullName(d)} will retire`, body: `${fullName(d)} has decided to stop at the end of the season. You can ask him to race on for one or two final seasons. Otherwise you need a replacement for ${nextSeason(state)}.`, link: { screen: 'drivers', params: { tab: 'market', kind: 'retired', back: d.id } } });
  }
}
// Update 14: a race driver's final contract (comeback.js) is in its last season. He stops for good at the rollover unless the
// player adds the second season.
function lastSeason(state, d) {
  d.retiring = true; d.contract.end = Math.min(d.contract.end, state.season);
  S.log(state, `${fullName(d)} will retire for good at the end of the season`, d.stats.starts ? careerLine(d) : '');
  if (!isPlayerTeam(state, d.team)) return;
  const more = d.final - d.finalFrom < 1;
  S.inbox(state, { from: 'Driver management', cat: 'people', decision: true, title: `${fullName(d)} will retire`, link: { screen: 'drivers', params: { tab: 'market', kind: 'retired', back: d.id } },
    body: `His final contract ends with the ${state.season} season. ${more ? `You can ask him for one more season, his last. Otherwise you need a replacement for ${nextSeason(state)}.` : `He has had his two final seasons. You need a replacement for ${nextSeason(state)}.`}` });
}
// End of season: everyone else whose career is over.
export function retirements(state) {
  for (const d of Object.values(state.drivers)) {
    if (d.role === 'retired' || d.next || d.retiring) continue;
    if (mustStay(state, d)) continue;                                      // Update 14: Hamilton before 2032, anyone on a final contract that still runs
    if (d.final != null) {                                                 // the final contract is over
      if (d.role === 'race') { lastSeason(state, d); continue; }
      if (isPlayerTeam(state, d.team)) S.inbox(state, { from: 'Driver management', cat: 'people', title: `${fullName(d)} retires`, body: `His final contract has ended and he stops for good.${d.role === 'reserve' ? ` You need a reserve driver for ${nextSeason(state)}.` : ''}`, link: { screen: 'drivers', params: { tab: 'market', seat: 'reserve' } } });
      S.log(state, `${fullName(d)} retires for good`, d.stats.starts ? careerLine(d) : '');
      retire(state, d); continue;
    }
    if (d.role !== 'race' && d.res && d.res[0] && d.res[0].y === state.season && d.res[0].p === 1) continue;      // nobody stops the day he wins a championship
    const a = age(state, d) + 1, ov = d.rating.overall, expiring = !d.contract || d.contract.end <= state.season;
    let p = 0;
    if (d.role === 'race') p = a >= 47 && expiring ? 1 : 0;
    else if (d.role === 'reserve' && expiring) p = a >= 40 ? 0.8 : a >= 36 ? 0.3 : 0;
    else if (d.role === 'free') {
      if (d.series && LADDERISH.has(d.series)) p = a >= 26 ? 1 : a >= 23 && ov < 70 ? 0.7 : a >= 21 && ov < 62 ? 0.5 : 0;
      else if (d.series) p = a >= 43 ? 1 : a >= 38 ? 0.35 : a >= 30 && ov < 74 ? 0.5 : a >= 27 && ov < 70 ? 0.6 : 0;      // a professional career outside Formula 1
      else p = a >= 42 ? 1 : a >= 36 ? 0.55 : a >= 32 && ov < 76 ? 0.4 : (d.idle || 0) >= 3 && ov < 78 ? 0.5 : !d.sl && (a >= 25 || (d.idle || 0) >= 2) ? 0.7 : 0;
    }
    if (!p || S.rand(state, STREAM) >= p) continue;
    const big = (d.stats.starts || 0) >= 50, mine = isPlayerTeam(state, d.team);
    if (d.role === 'race' || big) S.log(state, `${fullName(d)} ${d.role === 'race' || d.role === 'reserve' ? 'retires from Formula 1' : 'retires from racing'}`, d.stats.starts ? careerLine(d) : '');
    if (isPlayerTeam(state, d.team)) S.inbox(state, { from: 'Driver management', cat: 'people', decision: d.role === 'race', title: `${fullName(d)} retires`, body: `${fullName(d)} has decided to stop. You can ask him back for one or two final seasons. Otherwise you need a replacement for ${nextSeason(state)}.`, link: { screen: 'drivers', params: { tab: 'market', kind: 'retired', back: d.id } } });
    if (d.role === 'race') { d.retiring = true; d.contract.end = Math.min(d.contract.end, state.season); continue; }      // removed at rollover
    if ((d.stats.starts || 0) === 0 && !mine) { detach(state, d); delete state.drivers[d.id]; } else retire(state, d);      // the player's own driver is kept, so he can be asked back
  }
  // The game follows a limited number of drivers in each professional series: when one is crowded the oldest and weakest drop out of view.
  for (const [series, cap] of Object.entries(PRO_CAP)) {
    const inSeries = Object.values(state.drivers).filter((d) => d.series === series && d.role !== 'retired' && d.role !== 'race');
    const loose = inSeries.filter((d) => d.role === 'free' && !d.next).sort((x, y) => (x.rating.overall - Math.max(0, age(state, x) - 29) * 1.5) - (y.rating.overall - Math.max(0, age(state, y) - 29) * 1.5));
    for (let i = 0; inSeries.length - i > cap && i < loose.length; i++) {
      const d = loose[i];
      if ((d.stats.starts || 0) === 0) { detach(state, d); delete state.drivers[d.id]; } else { delete d.series; delete d.seriesTeam; delete d.level; delete d.yrs; }
    }
  }
}
const PRO_CAP = { 'Super Formula': 18, IndyCar: 22, 'Formula E': 20, WEC: 22, IMSA: 14, other: 24 };
const LADDERISH = new Set(['F2', 'F3', 'FRECA', 'GB3', 'Eurocup-3', 'F4', 'Karting']);
// At rollover: drivers who announced their retirement leave the grid for good.
export function finishRetirements(state) {
  resolveBookedSlots(state);
  for (const d of Object.values(state.drivers)) if (d.retiring) { delete d.retiring; const t = d.team && state.teams[d.team]; const idx = t ? t.drivers.indexOf(d.id) : -1; retire(state, d); d.retired = state.season - 1; if (t && idx >= 0) t.drivers[idx] = null; }
}

// ---------- the same routine decisions for the player's team (headless careers and tests only) ----------
export function autoDrivers(state, teamId = state.teamId) {
  const t = state.teams[teamId]; if (!t) return;
  const off = state.phase === 'offseason';
  if (off || (state.phase === 'season' && S.seasonProgress(state) >= 0.35)) {
    const force = off && state.date.slice(5) >= '12-14';
    for (let i = 0; i < 2 && seatPlan(state, teamId).open > 0; i++) if (!aiAct(state, teamId, { force })) break;
  }
  if (!t.reserve && !weekendLive(state)) aiReserve(state, teamId);
  const r = t.reserve && D(state, t.reserve);
  if (off && r && !r.next && r.contract && r.contract.end <= state.season && age(state, r) < 36) r.next = { ...aiTerms(state, r, teamId, 'reserve'), end: nextSeason(state) };
}
