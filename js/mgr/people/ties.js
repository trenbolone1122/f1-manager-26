// People department: driver ties (Update 13, fm_people_dept). Pure logic.
//
// A tie is a team's claim on a driver who came through its programme or is under its control. It lives in the save:
//   state.people.ties[driverId] = { team, kind: 'academy'|'graduate'|'loan'|'maker', since, until?, at: 'home'|'away'|'free', race?, host?, hostEnd? }
// 'academy', 'graduate' and 'loan' give the tied team the right to call the driver up (market.js, moves.js); 'maker' (a car maker that
// partners the team) is a preference only. A career gets the real ties below on day one and by migration; after that the game keeps
// them itself: every academy member is tied to his academy, and a tie follows the driver when he is placed at another team.
//
// A tie ends (syncTies, once a day):
//   1. after the season in `until`;
//   2. when the tied team (or its sister team) lets him go: he was with it and is now without a team;
//   3. when he leaves a race seat at the tied team or its sister team for a race seat outside the family;
//   4. when he is 25 or older and agrees a new race contract outside the family (a new team, or a longer deal where he is);
//   5. when he joins another team's academy (the new academy takes the tie) or retires.
import { S, DRIVERS, age, clamp, roundMoney, teamAppeal, teamLabel, isPlayerTeam, seasonLeft, nextSeason } from './base.js';
import { D, fullName, buyoutFor, standardTerms } from './drivers.js';

// The real ties on 28 November 2026 (docs/driver-ties.md, compiled by fm_people_researcher; every row has its source there too).
// until: null = live, a year = ended. Kinds as researched: loan, academy, graduate, reserve, management, manufacturer, customer.
export const TIES = [
  { driver: 'bearman', team: 'ferrari', kind: 'loan', since: 2022, until: null, source: 'https://www.crash.net/f1/news/1110925/1/ollie-bearman-opens-about-unnerving-haas-renewal-and-ferrari-f1-dream' },
  { driver: 'camara', team: 'ferrari', kind: 'academy', since: 2022, until: null, source: 'https://www.ferrari.com/en-EN/media-centre/articles/rafael-camara-to-join-haas-f1-team-in-2027' },
  { driver: 'lawson', team: 'redbull', kind: 'loan', since: 2019, until: null, source: 'https://www.formula1.com/en/latest/article/lawson-and-lindblad-to-remain-at-racing-bulls-for-2027-as-team-confirm-unchanged-line-up.1vwKafZKAx8zw2Tb4B8fPx' },
  { driver: 'lindblad', team: 'redbull', kind: 'loan', since: 2021, until: null, source: 'https://www.redbull.com/us-en/athlete/arvid-lindblad' },
  { driver: 'colapinto', team: 'williams', kind: 'loan', since: 2025, until: null, source: 'https://www.espn.in/f1/story/_/id/49740685/franco-colapinto-signs-new-contract-stay-alpine-2027-formula-1' },
  { driver: 'ocon', team: 'mercedes', kind: 'management', since: 2015, until: null, source: 'https://www.motorsportweek.com/2026/11/07/toto-wolff-fred-vasseur-esteban-ocon-claim/' },
  { driver: 'hirakawa', team: 'haas', kind: 'manufacturer', since: 2025, until: null, source: 'https://www.haasf1team.com/partners/toyota-gazoo-racing' },
  { driver: 'tsunoda', team: 'astonmartin', kind: 'manufacturer', since: null, until: null, source: 'https://www.motorsport.com/f1/news/yuki-tsunoda-sign-2026-honda-contract-red-bull-ford-role/10789702/' },
  { driver: 'vesti', team: 'alpine', kind: 'customer', since: 2026, until: 2026, source: 'https://www.formula1.com/en/latest/article/aron-leaves-alpine-as-vesti-doubles-up-in-reserve-role-for-enstone-squad.78ZKSJQKTokE51DkFvRY2B' },
  { driver: 'verstappen', team: 'redbull', kind: 'graduate', since: 2014, until: null, source: 'https://en.wikipedia.org/wiki/Max_Verstappen' },
  { driver: 'hadjar', team: 'redbull', kind: 'graduate', since: 2022, until: null, source: 'https://en.wikipedia.org/wiki/Isack_Hadjar' },
  { driver: 'russell', team: 'mercedes', kind: 'graduate', since: 2017, until: null, source: 'https://en.wikipedia.org/wiki/George_Russell_(racing_driver)' },
  { driver: 'antonelli', team: 'mercedes', kind: 'graduate', since: 2019, until: null, source: 'https://en.wikipedia.org/wiki/Kimi_Antonelli' },
  { driver: 'leclerc', team: 'ferrari', kind: 'graduate', since: 2016, until: null, source: 'https://en.wikipedia.org/wiki/Ferrari_Driver_Academy' },
  { driver: 'norris', team: 'mclaren', kind: 'graduate', since: 2017, until: null, source: 'https://en.wikipedia.org/wiki/Lando_Norris' },
  { driver: 'tsunoda', team: 'redbull', kind: 'reserve', since: 2019, until: 2026, source: 'https://www.redbullracing.com/int-en/nikola-tsolov-reserve-driver-2027' },
  { driver: 'albon', team: 'redbull', kind: 'graduate', since: 2019, until: 2022, source: 'https://www.the-race.com/formula-1/albon-independent-from-red-bull-under-new-williams-deal/' },
  { driver: 'sainz', team: 'redbull', kind: 'graduate', since: 2010, until: 2018, source: 'https://www.motorsport.com/f1/news/strange-to-be-on-loan-like-a-footballer-sainz-1020926/1399343/' },
  { driver: 'gasly', team: 'redbull', kind: 'graduate', since: 2014, until: 2022, source: 'https://www.gpblog.com/en/news/that-s-how-much-million-alpine-paid-to-loosen-gasly-from-red-bull.html' },
  { driver: 'piastri', team: 'alpine', kind: 'academy', since: 2020, until: 2022, source: 'https://www.fia.com/news/decision-contract-recognition-board-02092022' },
  { driver: 'bortoleto', team: 'mclaren', kind: 'academy', since: 2023, until: 2024, source: 'https://www.planetf1.com/news/mclaren-statement-gabriel-bortoleto-contract-release-sauber-audi' },
  { driver: 'colapinto', team: 'williams', kind: 'academy', since: 2023, until: 2024, source: 'https://en.wikipedia.org/wiki/Franco_Colapinto' },
  { driver: 'bottas', team: 'mercedes', kind: 'reserve', since: 2025, until: 2025, source: 'https://en.wikipedia.org/wiki/Valtteri_Bottas' },
  { driver: 'perez', team: 'ferrari', kind: 'academy', since: 2010, until: 2012, source: 'https://en.wikipedia.org/wiki/Sergio_P%C3%A9rez' },
  { driver: 'doohan', team: 'alpine', kind: 'academy', since: 2022, until: 2025, source: 'https://www.the-independent.com/f1/jack-doohan-haas-f1-drivers-2026-season-b2912838.html' },
  { driver: 'aron', team: 'alpine', kind: 'reserve', since: 2025, until: 2026, source: 'https://www.formula1.com/en/latest/article/aron-leaves-alpine-as-vesti-doubles-up-in-reserve-role-for-enstone-squad.78ZKSJQKTokE51DkFvRY2B' },
  { driver: 'drugovich', team: 'astonmartin', kind: 'reserve', since: 2022, until: 2025, source: 'https://www.reuters.com/sports/formula1/aston-martin-f1-reserve-drugovich-joins-andretti-formula-e-team-2025-09-24/' },
  { driver: 'dunne', team: 'mclaren', kind: 'academy', since: null, until: 2025, source: 'https://www.bbc.com/sport/formula1/articles/c99jn828vpeo' },
  { driver: 'zhou', team: 'ferrari', kind: 'reserve', since: 2025, until: 2025, source: 'https://scuderiafans.com/who-are-the-f1-reserve-drivers-for-2026-ferrari-red-bull-and-cadillac-confirm-key-roles/' },
  { driver: 'palou', team: 'mclaren', kind: 'reserve', since: 2023, until: 2023, source: 'https://apnews.com/8ad1dc70d9a48f5cbfc1aa3f9d7c0afd' },
  { driver: 'giovinazzi', team: 'ferrari', kind: 'reserve', since: 2017, until: null, source: 'https://www.formula1.com/en/latest/article/who-are-the-reserve-drivers-for-each-f1-team-in-2026.Ce8YvwuVJGLkVNgERX21U' },
  { driver: 'beganovic', team: 'ferrari', kind: 'academy', since: 2020, until: null, source: 'https://www.ferrari.com/en-EN/fda/articles/dino-beganovic-dams-f2-2026' },
  { driver: 'vesti', team: 'mercedes', kind: 'reserve', since: 2024, until: null, source: 'https://www.formula1.com/en/latest/article/vesti-extremely-excited-to-be-confirmed-as-mercedes-third-driver-in-2026.1q5AA1zbPICreufDAmhkJx' },
  { driver: 'pourchaire', team: 'mercedes', kind: 'reserve', since: 2026, until: null, source: 'https://www.formula1.com/en/latest/article/2023-f2-champion-pourchaire-joins-mercedes-as-development-driver.1WxFPvuePjNwWnRs7td1jY' },
  { driver: 'durksen', team: 'mercedes', kind: 'reserve', since: 2026, until: null, source: 'https://www.fiaformula2.com/en/latest/article/theo-pourchaire-joins-mercedes-formula-1-team-as-a-development-driver.1zoHZ74YTRB6JpbQ2BHmEe' },
  { driver: 'fornaroli', team: 'mclaren', kind: 'reserve', since: 2025, until: null, source: 'https://www.mclaren.com/racing/team/leonardo-fornaroli/' },
  { driver: 'oward', team: 'mclaren', kind: 'reserve', since: 2024, until: null, source: 'https://www.mclaren.com/racing/formula-1/2026/reserve-drivers-and-driver-development-programme-line-up/' },
  { driver: 'verschoor', team: 'mclaren', kind: 'academy', since: 2025, until: null, source: 'https://www.mclaren.com/racing/formula-1/2025/mclaren-racing-driver-development-programme-additions/' },
  { driver: 'tsolov', team: 'redbull', kind: 'academy', since: 2025, until: null, source: 'https://www.redbullracing.com/int-en/nikola-tsolov-reserve-driver-2027' },
  { driver: 'iwasa', team: 'redbull', kind: 'reserve', since: 2021, until: null, source: 'https://www.formula1.com/en/latest/article/who-are-the-reserve-drivers-for-each-f1-team-in-2026.Ce8YvwuVJGLkVNgERX21U' },
  { driver: 'dunne', team: 'alpine', kind: 'academy', since: 2026, until: null, source: 'https://www.alpinef1.com/news/dunne-joins-alpine-academy' },
  { driver: 'maini', team: 'alpine', kind: 'reserve', since: 2025, until: null, source: 'https://www.alpinef1.com/drivers/kush-maini' },
  { driver: 'crawford', team: 'astonmartin', kind: 'reserve', since: 2024, until: null, source: 'https://www.formula1.com/en/latest/article/aston-martin-confirm-jak-crawford-as-third-driver-for-2026.6lKQ2RLV6ZCzWARgTrZQML' },
  { driver: 'vandoorne', team: 'astonmartin', kind: 'reserve', since: null, until: null, source: 'https://www.motorsport.com/f1/news/aston-martin-retains-stoffel-vandoorne-as-simulator-test-and-reserve-driver-for-2026/10793200/' },
  { driver: 'browning', team: 'williams', kind: 'reserve', since: 2023, until: null, source: 'https://www.formula1.com/en/latest/article/williams-confirm-browning-as-reserve-driver-for-2026-f1-season.6qyk1ZpS8qVgkXMkPQc4Ue' },
  { driver: 'martins', team: 'williams', kind: 'reserve', since: 2026, until: null, source: 'https://www.formula1.com/en/latest/article/williams-confirm-f2-race-winner-martins-as-test-and-development-driver-for.2XVoPJ94H8rU17UlIIxpfZ' },
  { driver: 'doohan', team: 'haas', kind: 'reserve', since: 2026, until: null, source: 'https://www.formula1.com/en/latest/article/former-alpine-driver-doohan-joins-haas-as-reserve-for-2026-f1-campaign.5ww858LJJmD7tixdIjgo8K' },
  { driver: 'miyata', team: 'haas', kind: 'manufacturer', since: null, until: null, source: 'https://formulascout.com/miyata-moves-to-hitech-for-third-year-in-f2-as-toyota-closens-haas-ties/136645' },
  { driver: 'herta', team: 'cadillac', kind: 'reserve', since: 2026, until: null, source: 'https://www.motorsport.com/f1/news/colton-herta-qualifies-for-f1-superlicence-as-valtteri-bottas-remains-bullish-on-2027-seat/10872177/' },
  { driver: 'zhou', team: 'cadillac', kind: 'reserve', since: 2026, until: null, source: 'https://www.formula1.com/en/latest/article/who-are-the-reserve-drivers-for-each-f1-team-in-2026.Ce8YvwuVJGLkVNgERX21U' },
  { driver: 'fittipaldi', team: 'cadillac', kind: 'reserve', since: 2025, until: null, source: 'https://www.formula1.com/en/latest/article/pietro-fittipaldi-joins-cadillac-as-development-driver.7d1SDf5nW9TVeY0ZPPNEce' },
];
// How a researched kind counts in the game. Reserve, management and customer links carry no claim on the driver.
const GAME_KIND = { loan: 'loan', academy: 'academy', graduate: 'graduate', manufacturer: 'maker' };
const RECALL = new Set(['loan', 'academy', 'graduate']);
export const TIE_END_AGE = 25;

// Red Bull owns both teams and decides both line-ups: the parent can take any race driver of the sister team.
export const SISTER = { redbull: 'racingbulls', racingbulls: 'redbull' };
export const PARENT = { racingbulls: 'redbull' };
export const sisterOf = (teamId) => SISTER[teamId] || null;
export const family = (a, b) => !!a && !!b && (a === b || SISTER[a] === b);

const store = (state) => { if (!state.people) state.people = {}; if (!state.people.ties) state.people.ties = {}; return state.people.ties; };
const live = (state, t) => !!t && !(t.until != null && state.season > t.until);
export const tieOf = (state, driverId) => { const t = state.people && state.people.ties && state.people.ties[driverId]; return live(state, t) ? t : null; };
const where = (d, t) => (!d.team ? 'free' : family(t.team, d.team) ? 'home' : 'away');
const sinceOf = (driverId, teamId) => { const r = TIES.find((x) => x.driver === driverId && x.team === teamId && x.until == null); return r ? r.since : null; };

// Day one of a career, and once for a save made before Update 13 (migrate = true). Nobody moves.
// A save may be seasons old: a real tie is restored only for a driver who is still where the 2026 data has him, with the tied
// family, or without a race seat. Someone who has changed race teams since then left on terms the save does not record.
export function initTies(state, { migrate = false } = {}) {
  const ties = store(state);
  for (const r of TIES) {
    const kind = GAME_KIND[r.kind], d = D(state, r.driver);
    if (!kind || r.until != null || !d || d.role === 'retired' || !state.teams[r.team] || ties[r.driver]) continue;
    if (migrate && d.role === 'race' && !family(r.team, d.team)) {
      const b = DRIVERS.find((x) => x.id === r.driver), was = b && (b.role === 'reserve' ? null : b.team);
      const placed = d.team === was || (r.driver === 'camara' && d.team === 'haas');      // Camara's Haas seat is the 2027 placement
      if (!placed || age(state, d) >= TIE_END_AGE + 3) continue;
    }
    ties[r.driver] = { team: r.team, kind, since: r.since, ...(r.until != null ? { until: r.until } : {}) };
  }
  syncTies(state, { first: true });
}

// Keeps the ties in step with where the drivers are. first = no tie ends on this pass (it only records where everybody is).
export function syncTies(state, { first = false } = {}) {
  if (!state.drivers) return;
  const ties = store(state);
  const end = (d, why) => {
    const t = ties[d.id]; delete ties[d.id];
    if (!first && t && isPlayerTeam(state, t.team) && why) S.inbox(state, { from: 'Driver management', cat: 'people', title: `Your claim on ${fullName(d)} has ended`, body: why, link: { screen: 'drivers', params: {} } });
  };
  for (const id of Object.keys(ties)) { const d = state.drivers[id]; if (!d || d.role === 'retired') delete ties[id]; }
  for (const d of Object.values(state.drivers)) {
    if (d.role === 'retired') continue;
    let t = ties[d.id];
    // an academy member (also one who is the team's reserve) is tied to that academy
    const acad = d.role === 'academy' || (d.role === 'reserve' && d.acad) ? d.team : null;
    if (acad && (!t || !family(t.team, acad))) t = ties[d.id] = { team: acad, kind: 'academy', since: first ? sinceOf(d.id, acad) : state.season };
    if (!t) continue;
    if (!live(state, t)) { end(d, null); continue; }
    const now = where(d, t), racing = d.role === 'race', c = d.contract;
    if (t.sold) {
      if (now !== 'home') { end(d, null); continue; }                         // the sale itself was reported when it was agreed
      if (!d.next) delete t.sold;                                             // the deal fell through
    }
    if (t.at !== undefined && !first) {
      // released, or his contract ran out: the tied team let him go (its own act, reported where it happened)
      if (now === 'free' && t.at === 'home') { end(d, null); continue; }
      if (now === 'away' && racing && t.at === 'home' && t.race) { end(d, null); continue; }
      if (now === 'away' && racing && (t.host !== d.team || (c && c.end > (t.hostEnd || 0))) && age(state, d) >= TIE_END_AGE) {
        end(d, `${fullName(d)} has agreed a new contract with ${teamLabel(state, d.team)} at ${age(state, d)}. A tie ends when a driver of ${TIE_END_AGE} or older commits to another team.`); continue;
      }
    }
    if (now === 'home' && racing && d.team === t.team && t.kind === 'academy') t.kind = 'graduate';
    t.at = now;
    if (now === 'home' && racing) t.race = true; else delete t.race;
    if (now === 'away' && racing && c) { t.host = d.team; t.hostEnd = c.end; } else if (now !== 'away') { delete t.host; delete t.hostEnd; }
  }
}

// A release fee has been paid to the team he is tied to (or its sister): the tie ends on the day he leaves it.
export function sellTie(state, driverId, fromTeam) {
  const t = tieOf(state, driverId);
  if (t && fromTeam && family(t.team, fromTeam)) t.sold = true;
}

// ---------- the right to call a driver up ----------
// 'tie' = the team holds a tie that carries the right; 'sister' = the parent taking a race driver of its sister team. null = no right.
export function callRight(state, d, teamId) {
  if (!d || !d.team || d.team === teamId || d.role === 'retired' || d.role === 'academy') return null;
  if (PARENT[d.team] === teamId && d.role === 'race' && state.teams[teamId]) return 'sister';
  const t = tieOf(state, d.id);
  return t && RECALL.has(t.kind) && t.team === teamId ? 'tie' : null;
}
// How strongly a team prefers him over an outsider of the same rating (rating points).
export function tieBonus(state, d, teamId) {
  if (!d || d.team === teamId) return 0;
  const t = tieOf(state, d.id);
  if (t && t.team === teamId) return RECALL.has(t.kind) ? 4 : 2;
  return PARENT[d.team] === teamId && d.role === 'race' ? 2 : 0;
}
// The fee the team that loses him receives. start = 'next' (he sees out the season) or 'now'.
// Half of the salary he is still owed beyond the day he leaves plus a fixed sum by rating, never more than half the normal release fee.
// Nothing inside the Red Bull family, for a stand-in, or when his contract ends with the season anyway.
// An extension he has agreed with the team he is at counts as his contract: it does not put him out of reach of the team
// that holds his tie, it only makes him dearer.
export const extended = (d) => !!(d && d.next && d.team && d.next.team === d.team && d.next.seat === d.role);
export function callUpFee(state, d, teamId, start = 'next') {
  const c = d && d.contract; if (!c || c.standIn || c.seat === 'academy' || family(d.team, teamId)) return 0;
  const end = extended(d) ? Math.max(c.end, d.next.end || 0) : c.end;
  const owed = Math.max(0, end - state.season) + (start === 'now' ? seasonLeft(state) : 0);
  if (owed <= 0) return 0;
  let fee = 0.5 * c.salary * owed + clamp(0.5e6 + (d.rating.overall - 75) * 0.25e6, 0.5e6, 5e6);
  const full = buyoutFor(state, d.id);
  if (full > 0) fee = Math.min(fee, 0.5 * full);
  return roundMoney(fee);
}
// The terms a call-up comes with: the going rate at the tied team, never less than he earns now.
export function callUpTerms(state, d, teamId, start = 'next') {
  const st = standardTerms(state, d, teamId, 'race'), first = start === 'now' ? state.season : nextSeason(state);
  const salary = roundMoney(Math.max(st.salary, d.role === 'race' && d.contract ? d.contract.salary : 0));
  return { team: teamId, seat: 'race', salary, years: st.years, end: first + st.years - 1, status: 0 };
}
// He says yes unless the tied team is clearly a worse place than where he races now and pays no better.
export function callUpWilling(state, d, teamId, salary) {
  if (!d || d.role !== 'race' || !d.contract || family(d.team, teamId)) return true;
  return !(teamAppeal(state, teamId) <= teamAppeal(state, d.team) - 10 && salary <= d.contract.salary * 1.05);
}

// ---------- this year's market (how much has moved) ----------
// state.people.mkt = { y, moves, sold: { teamId }, bought: { teamId }, no: { driverId }, swap }
export const MAX_CONTRACT_MOVES = 3;
export function mkt(state) {
  if (!state.people) state.people = {};
  let m = state.people.mkt;
  if (!m || m.y !== state.season) m = state.people.mkt = { y: state.season, moves: 0, sold: {}, bought: {}, no: {} };
  return m;
}
// A driver under contract beyond this season has agreed to join another team.
export function noteMove(state, d, toTeam) {
  const m = mkt(state); m.moves++;
  if (d.team) m.sold[d.team] = (m.sold[d.team] || 0) + 1;
  m.bought[toTeam] = (m.bought[toTeam] || 0) + 1;
}
export const underContract = (state, d) => !!(d && d.role === 'race' && d.team && d.contract && !d.contract.standIn && (d.contract.end > state.season || (extended(d) && d.next.seat === 'race')));

// ---------- approaches for the player's drivers ----------
// state.people.offers = [{ id, driver, team, fee, salary, end, clause, made, until }]
export const OFFER_DAYS = 10;
export const offers = (state) => (state.people && state.people.offers) || [];
export const offerFor = (state, driverId) => offers(state).find((o) => o.driver === driverId) || null;
export function pushOffer(state, d, teamId, { fee, salary, end }) {
  if (!state.people.offers) state.people.offers = [];
  const o = { id: `o${state.season}-${d.id}-${teamId}`, driver: d.id, team: teamId, fee, salary, end, clause: buyoutFor(state, d.id), made: state.date, until: S.addDays(state.date, OFFER_DAYS) };
  state.people.offers.push(o);
  S.inbox(state, { from: 'Driver management', cat: 'people', decision: true, title: `${teamLabel(state, teamId)} want ${fullName(d)}`,
    body: `${teamLabel(state, teamId)} offer ${S.fmtMoney(fee)} to release ${fullName(d)} from his contract for ${nextSeason(state)}. His release fee is ${S.fmtMoney(o.clause)}, so the choice is yours: accept, refuse, or match the ${S.fmtMoney(salary)} a year they offer him. Answer on the Drivers screen by ${S.fmtDate(o.until)}.`,
    link: { screen: 'drivers', params: {} } });
  return o;
}
