// People department, Update 14: one or two final seasons (fm_people_dept). Pure logic.
//
// The player can ask any driver who is stopping, or has stopped, to drive for his team for one or two more seasons. The driver
// always says yes; what limits it is what limits any signing: a seat to put him in, the severance of whoever makes way, the one
// reserve place. Rival teams never do this.
//
//   stay     a race driver of the player's team who has announced his retirement races on from next season (an extension)
//   join     a rival's driver who has announced his retirement joins the player from next season
//   return   a retired driver comes back, like signing a free agent: at once during a season, from next season in the winter
//   extend   a driver on a one-season final contract with the player adds the second season, on the same terms
//
// Pay is fixed: what the team would offer anyone of his rating and age (drivers.js standardTerms). A retired driver's numbers
// stood still while he was away; he loses a point of everything for each full season out, four at most, once (applyRust).
// The contract is final: d.final is its last season and d.finalFrom its first. Until then he cannot retire (drivers.js mustStay),
// rival teams leave him alone, and ordinary talks are closed. When it ends he retires for good: a driver who has d.final and is
// retired cannot be asked again. Two seasons is the most, however they are agreed.
import { S, nextSeason, isPlayerTeam, weekendLive, teamLabel, roundMoney, age } from './base.js';
import { D, fullName, standardTerms, defaultBonus, severanceFor, unretire, rustFor, applyRust, bumpMorale } from './drivers.js';
import { seatOptions, seatPlan, reserveBooking, changeLock, place, cancelNext } from './market.js';

export const FINAL_MAX = 2;
const count = (n) => `${n} ${n === 1 ? 'season' : 'seasons'}`;
const playerHas = (state, d) => d.team === state.teamId || !!(d.next && d.next.team === state.teamId);
// The driver signed for next season who needs the seat this one would keep or take.
function incomingRival(state, d, seat) {
  const teamId = state.teamId;
  if (seat === 'reserve') return Object.values(state.drivers).find((x) => x.id !== d.id && x.next && x.next.team === teamId && x.next.seat === 'reserve') || null;
  const plan = seatPlan(state, teamId), inc = plan.incoming.filter((x) => x.id !== d.id);
  const forHis = inc.find((x) => x.next.replaces === d.id);
  if (forHis) return forHis;
  return inc.length && plan.staying.filter((x) => x.id !== d.id).length + inc.length >= 2 ? inc[0] : null;
}

/** Which kind of comeback is open for this driver today, or null when he is not that kind of driver. */
function kindOf(state, d) {
  const own = d.team === state.teamId;
  if (d.role === 'retired') return d.final != null ? null : 'return';
  if (d.final != null) {
    if (playerHas(state, d)) return d.final - d.finalFrom + 1 < FINAL_MAX && d.final >= state.season ? 'extend' : null;
    if (d.retiring && d.next == null) return 'join';
    return d.role === 'free' && !d.next ? 'return' : null;                 // released during his final seasons: the rest of them is still open
  }
  if (d.retiring && !d.next) return own ? 'stay' : 'join';
  return null;
}

/**
 * What a comeback would look like, for the dialog. Nothing changes.
 * -> { ok, reason, kind, id, name, last, start: 'now'|'next', first, years: [1, 2], rust, overall, age,
 *      seats: { race:    { ok, reason, salary, pick: boolean (the player must choose who makes way), options, auto: driverId|null },
 *               reserve: { ok, reason, salary, pick, options, out: driverId|null (the reserve who loses the role) } },
 *      options rows: a driver of the team { id, name, leaving, severance, canReserve } as in seatOptions, or a signing for next
 *      season that can be cancelled { id, name, incoming: true, cost, salary, end }
 *      extend: { salary, end, seat } }
 */
export function comebackInfo(state, id, { start: requested } = {}) {
  const d = D(state, id), teamId = state.teamId, t = state.teams[teamId];
  if (!d || !t) return { ok: false, reason: 'Unknown driver.' };
  const base = { id, name: fullName(d), last: d.last, age: age(state, d) };
  const no = (reason) => ({ ok: false, reason, ...base });
  if (d.role === 'retired' && d.final != null) return no('He has had his final seasons and stays retired.');
  if (d.next && d.next.team !== teamId) return no(`Has signed for ${teamLabel(state, d.next.team)} for ${nextSeason(state)}.`);
  const kind = kindOf(state, d);
  if (!kind) {
    if (d.final != null && playerHas(state, d)) return no(d.final - d.finalFrom + 1 >= FINAL_MAX ? 'Two final seasons is the most. He retires when this contract ends.' : 'His final contract has ended.');
    if (d.next && d.next.team === teamId) return no(`Already signed for ${nextSeason(state)}.`);
    return no('He has not retired.');
  }
  if (kind === 'extend') {
    const c = d.next && d.next.team === teamId ? d.next : d.contract;
    const rival = d.next ? null : incomingRival(state, d, c.seat);
    if (rival) return no(`${fullName(rival)} is signed for his seat in ${nextSeason(state)}. Cancel that deal first.`);
    return { ok: true, kind, ...base, start: 'next', first: d.final + 1, years: [1], rust: 0, overall: d.rating.overall, seats: {}, extend: { salary: c.salary, end: d.final + 1, seat: c.seat } };
  }
  // A returning driver can agree a winter start without displacing anyone right now.
  const start = kind === 'return' && !changeLock(state) && requested !== 'next' ? 'now' : 'next';
  if (requested && requested !== start) return no(changeLock(state) || 'This agreement starts next season.');
  const first = start === 'now' ? state.season : nextSeason(state);
  const last = d.finalFrom != null ? d.finalFrom + FINAL_MAX - 1 : first + FINAL_MAX - 1;
  const years = [1, 2].filter((y) => first + y - 1 <= last);
  if (!years.length) return no('He has had his final seasons.');
  const rust = rustFor(d, first), overall = Math.round((d.rating.overall - rust) * 10) / 10;
  const seats = {};
  // A deal already agreed for next season can make way too: cancelling it costs what cancelNext charges.
  const signing = (x) => ({ id: x.id, name: fullName(x), incoming: true, leaving: false, canReserve: false, severance: 0, cost: Math.round(x.next.salary * 0.5), salary: x.next.salary, end: x.next.end });
  const resIn = start === 'next' ? incomingRival(state, d, 'reserve') : null;
  // race seat
  {
    const salary = standardTerms(state, d, teamId, 'race', overall).salary;
    let ok = true, reason = null, options = [], pick = false, auto = null;
    if (start === 'now') {
      if (weekendLive(state)) { ok = false; reason = 'Line-up changes wait until the race weekend is over.'; }
      else if (!t.drivers.includes(null)) { pick = true; options = seatOptions(state, { team: teamId, id, start }); }
    } else {
      // next season: a seat that falls empty anyway, else a driver who would stay makes way or a signing is cancelled
      const plan = seatPlan(state, teamId), inc = plan.incoming.filter((x) => x.id !== id), spoken = new Set(inc.map((x) => x.next.replaces).filter(Boolean));
      const all = seatOptions(state, { team: teamId, id, start }).filter((x) => !spoken.has(x.id));
      // A renewed incumbent is not an open seat. A comeback can explicitly cancel
      // his extension if that alone frees his seat, just like an incoming signing.
      if (kind !== 'stay') {
        for (const x of plan.staying) if (x.next && (x.contract?.end <= state.season || x.finalWas?.retiring)) {
          all.push({ ...signing(x), slot: t.drivers.indexOf(x.id) });
        }
        all.sort((a, b) => a.slot - b.slot);
      }
      const successor = kind === 'stay' && plan.bookings[t.drivers.indexOf(id)];
      if (successor) { pick = true; options = [...all, signing(successor)]; }
      else if (kind === 'return' && requested === 'next') { pick = true; options = all; }
      else if (2 - plan.staying.filter((x) => x.id !== id).length - inc.length >= 1) auto = kind === 'stay' ? null : (all.find((x) => x.leaving) || {}).id || null;
      else { pick = true; options = [...all.filter((x) => !x.leaving), ...inc.map(signing)]; }
    }
    if (pick && !options.length) { ok = false; pick = false; reason = `Both race seats are promised for ${first}.`; }
    seats.race = { ok, reason, salary, options, pick, auto };
  }
  // reserve
  if (kind !== 'stay') {
    const salary = standardTerms(state, d, teamId, 'reserve', overall).salary;
    const cur = t.reserve && t.reserve !== id ? D(state, t.reserve) : null;
    const out = cur && (start === 'now' || (!cur.next && cur.contract && cur.contract.end > state.season)) ? cur.id : null;
    const booked = start === 'next' ? !resIn && reserveBooking(state, teamId) : cur?.next;
    seats.reserve = { ok: !booked, reason: booked ? 'A deal already affects the reserve seat. Check the next line-up.' : null, salary, out, pick: !!resIn, options: resIn ? [signing(resIn)] : [] };
  }
  if (!Object.values(seats).some((x) => x.ok)) return { ok: false, reason: seats.race.reason || 'No seat is open.', kind, ...base, start, first, years, rust, overall, seats };
  return { ok: true, kind, ...base, start, first, years, rust, overall, seats };
}

/**
 * Agrees the comeback. opts = { years: 1|2, seat: 'race'|'reserve', replaces: driverId (one of the options), then: 'reserve'|'release' }.
 * -> { ok, reason, kind, start, terms, rust, cost (paid to cancel a signing) }
 */
export function comebackDriver(state, id, opts = {}) {
  const info = comebackInfo(state, id, opts); if (!info.ok) return { ok: false, reason: info.reason };
  const d = D(state, id), teamId = state.teamId, t = state.teams[teamId];
  if (info.kind === 'extend') return extendComeback(state, id);
  const years = info.years.includes(opts.years) ? opts.years : null;
  if (!years) return { ok: false, reason: info.years.length === 1 ? `Only ${count(info.years[0])} is open.` : 'Choose one season or two.' };
  const seat = info.kind === 'stay' ? 'race' : opts.seat === 'reserve' ? 'reserve' : 'race';
  const s = info.seats[seat]; if (!s || !s.ok) return { ok: false, reason: (s && s.reason) || 'That seat is not open.' };
  const end = info.first + years - 1;
  const status = info.kind === 'stay' && d.contract ? d.contract.status || 0 : 0;
  const terms = { team: teamId, seat, salary: s.salary, end, status, ...(seat === 'race' ? defaultBonus(s.salary) : { win: 0, podium: 0 }) };
  // who makes way
  let replaces = null, then = null, cost = 0, repoint = null;
  const pick = s.pick ? s.options.find((x) => x.id === opts.replaces) : null;
  if (s.pick && !pick) return { ok: false, reason: seat === 'race' ? 'Choose who makes way.' : 'Choose what happens to the reserve already signed.' };
  if (pick && pick.incoming) {
    const r = cancelNext(state, pick.id); if (!r.ok) return { ok: false, reason: r.reason };
    cost = r.cost;
    if (seat === 'race' && info.kind !== 'stay') {
      replaces = pick.slot != null ? t.drivers[pick.slot] : seatOptions(state, { team: teamId, id, start: info.start }).find((x) => x.leaving)?.id || null;
    }
  } else if (pick) {
    then = pick.leaving ? null : (opts.then === 'reserve' && pick.canReserve !== false ? 'reserve' : 'release');
    if (info.start === 'now' && then === 'release') { const sev = severanceFor(state, pick.id); if (!S.canAfford(state, teamId, sev)) return { ok: false, reason: `You cannot afford the ${S.fmtMoney(sev)} severance.` }; }
    // staying on: the driver signed for his seat takes the seat of the one who makes way instead
    if (info.kind === 'stay') repoint = seatPlan(state, teamId).bookings[t.drivers.indexOf(id)];
    else replaces = pick.id;
  } else if (seat === 'race' && s.auto) replaces = s.auto;
  if (repoint) { repoint.next.replaces = pick.id; repoint.next.slot = pick.slot; repoint.next.then = then; }
  const was = d.role === 'retired' ? { retired: d.retired == null ? state.season : d.retired } : d.retiring ? { retiring: true } : (d.finalWas || {});
  const firstTime = d.final == null;
  // from here on it happens
  const rust = applyRust(d, info.rust);
  unretire(state, d);
  delete d.retiring; delete d.farewell;
  if (firstTime) { d.finalFrom = info.first; d.finalWas = was; }
  d.final = end;
  if (info.start === 'next') {
    d.next = { ...terms, ...(replaces ? { replaces, slot: t.drivers.indexOf(replaces), then } : {}) };
    bumpMorale(d, 8);
    S.log(state, info.kind === 'stay' ? `${fullName(d)} puts off his retirement and races on with ${teamLabel(state, teamId)} to ${end}`
      : `${fullName(d)} ${info.kind === 'return' ? 'comes out of retirement to' : 'puts off his retirement to'} ${seat === 'race' ? 'race for' : 'be reserve driver at'} ${teamLabel(state, teamId)} in ${info.first}`);
  } else {
    place(state, d, terms, replaces, then);
    delete d.finalWas;
    S.log(state, `${fullName(d)} comes out of retirement ${seat === 'race' ? 'to race for' : 'as reserve driver of'} ${teamLabel(state, teamId)}`);
  }
  return { ok: true, kind: info.kind, start: info.start, terms, rust, cost };
}

/** Adds the second and last season to a one-season final contract with the player. Same pay. -> { ok, reason, kind: 'extend', terms } */
export function extendComeback(state, id) {
  const info = comebackInfo(state, id); if (!info.ok) return { ok: false, reason: info.reason };
  if (info.kind !== 'extend') return { ok: false, reason: 'He is not on a final contract with you.' };
  const d = D(state, id), c = d.next && d.next.team === state.teamId ? d.next : d.contract;
  c.end = info.extend.end; d.final = info.extend.end; delete d.retiring; delete d.farewell;
  bumpMorale(d, 4);
  S.log(state, `${fullName(d)} adds a last season with ${teamLabel(state, state.teamId)}, to ${d.final}`);
  return { ok: true, kind: 'extend', start: 'next', terms: { ...c }, rust: 0 };
}

/**
 * Everyone a comeback is open for, or closed for with a reason: retired drivers, drivers who have announced their retirement and
 * the player's own drivers on a final contract. Best first.
 * -> [{ id, kind, ok, reason, overall, age, role, team, retired, salary, own, years, start, first, rust }]
 */
export function comebackMarket(state) {
  const out = [], teamId = state.teamId;
  for (const d of Object.values(state.drivers)) {
    const fin = d.final != null;
    if (!(d.role === 'retired' || d.retiring || (fin && (playerHas(state, d) || d.role === 'free')))) continue;
    if (d.role === 'retired' && !(d.stats.starts > 0) && d.team !== teamId && !(d.retired >= state.season - 1)) continue;      // never raced in Formula 1 and long gone
    const info = comebackInfo(state, d.id);
    const seat = info.seats && (info.seats.race || info.seats.reserve);
    out.push({ id: d.id, kind: info.kind || (d.role === 'retired' ? 'done' : 'final'), ok: info.ok, reason: info.ok ? null : info.reason, overall: info.overall == null ? d.rating.overall : info.overall,
      age: age(state, d), role: d.role, team: d.team, retired: d.role === 'retired' ? d.retired : null, final: fin ? d.final : null, own: playerHas(state, d),
      salary: info.extend ? info.extend.salary : seat ? seat.salary : roundMoney(standardTerms(state, d, teamId, 'race').salary), years: info.years || [], start: info.start || null, first: info.first || null, rust: info.rust || 0 });
  }
  return out.sort((a, b) => (b.own ? 1 : 0) - (a.own ? 1 : 0) || b.overall - a.overall);
}
void isPlayerTeam;

// ---------- let him retire (Update 15) ----------
// A driver of the player's team who has announced that he stops needs no answer: he retires if nothing is done. The manager can
// say so, which costs nothing and ends every prompt about him: d.farewell = the season of that decision. It is cleared when he
// retires, when he is asked to race on after all, and by "Change" on his card.
/** True when the manager has agreed that this driver of his team retires after the season. */
export const retireAgreed = (state, d) => !!(d && d.retiring && d.farewell != null && d.team === state.teamId);
/** -> { ok, reason }: can the manager record that he lets this driver retire? */
export function canLetRetire(state, id) {
  const d = D(state, id);
  if (!d || d.team !== state.teamId || !(d.role === 'race' || d.role === 'reserve')) return { ok: false, reason: 'He is not one of your drivers.' };
  if (!d.retiring) return { ok: false, reason: 'He has not announced his retirement.' };
  if (d.next) return { ok: false, reason: `He has a deal for ${state.season + 1}.` };
  if (d.farewell != null) return { ok: false, reason: 'Already agreed.' };
  return { ok: true };
}
/** Records the decision. Nothing is paid and nothing else changes: he retires at the end of the season as he would anyway. */
export function letRetire(state, id) {
  const can = canLetRetire(state, id); if (!can.ok) return can;
  D(state, id).farewell = state.season;
  return { ok: true };
}
/** Takes the decision back, so both choices are open again. */
export function undoLetRetire(state, id) {
  const d = D(state, id); if (!d || d.farewell == null) return { ok: false, reason: 'Nothing was agreed.' };
  delete d.farewell;
  return { ok: true };
}
