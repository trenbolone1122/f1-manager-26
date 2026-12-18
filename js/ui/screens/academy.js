// Academy (fm_people_dept): the juniors under agreement, their racing programmes and super licence progress,
// the mandatory rookie practice outings, and scouting across every series.
import { h, ui, registerScreen, fmtMoney, fmtDate, teamInfo, asset } from '../kit.js';
import * as P from '../../mgr/people.js';
import { peopleStyles, abilityCell, driverProfile, profileLink, promoteDialog, signJuniorFlow, resultsRow, moraleWord, moraleTone, whereText, put, isNarrow, mobileList, nb, onLayoutFlip } from './drivers.js';

const CSS = `
.academy-hero { position: relative; border-radius: var(--r-lg); overflow: hidden; border: 1px solid var(--c-line); min-height: 208px; display: flex; align-items: flex-end; background: #101016; }
.academy-hero img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: 50% 62%; }
.academy-hero::after { content: ''; position: absolute; inset: 0; background: linear-gradient(90deg, rgba(8, 8, 12, 0.94) 0%, rgba(8, 8, 12, 0.78) 42%, rgba(8, 8, 12, 0.2) 100%), linear-gradient(0deg, rgba(8, 8, 12, 0.85), transparent 55%); }
.academy-hero-in { position: relative; z-index: 1; display: flex; flex-direction: column; gap: 18px; padding: 22px 24px; width: 100%; min-width: 0; }
.academy-hero h2 { font-family: var(--font-display); font-size: 30px; font-weight: 700; text-transform: uppercase; line-height: 1; }
.academy-hero p { font-size: 14px; color: var(--c-text-2); max-width: 520px; margin-top: 6px; }
.academy-figs { display: grid; grid-template-columns: repeat(4, minmax(0, 190px)); gap: 14px 22px; }
.academy-fig { min-width: 0; }
.academy-fig small { display: block; font-family: var(--font-display); font-size: 12px; font-weight: 600; letter-spacing: 0.12em; text-transform: uppercase; color: var(--c-text-2); }
.academy-fig b { font-family: var(--num); font-size: 30px; line-height: 1.1; font-variant-numeric: tabular-nums; white-space: nowrap; }
.academy-fig b i { font-style: normal; font-size: 18px; color: var(--c-text-2); font-weight: 500; }
.academy-fig span { display: block; font-size: 12px; color: var(--c-text-2); }
.academy-cards { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
.academy-card { container: pcard / inline-size; display: flex; flex-direction: column; min-width: 0; background: var(--c-panel); border: 1px solid var(--c-line); border-radius: var(--r-lg); overflow: hidden; }
.academy-top { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 12px 14px; align-items: center; padding: 16px; border-bottom: 1px solid var(--c-line); background: linear-gradient(115deg, color-mix(in srgb, var(--team) 20%, transparent), transparent 62%); }
.academy-top > div { min-width: 0; }
.academy-top h3 { font-family: var(--font-display); font-size: 24px; font-weight: 700; text-transform: uppercase; line-height: 1; overflow-wrap: anywhere; }
.academy-top h3 span { display: block; font-family: var(--font-body); font-size: 14px; font-weight: 400; text-transform: none; color: var(--c-text-2); line-height: 1.2; margin-bottom: 2px; }
.academy-top p { display: flex; align-items: center; gap: 4px 8px; flex-wrap: wrap; font-size: 13px; color: var(--c-text-2); margin-top: 6px; }
.academy-top { cursor: pointer; grid-template-columns: auto minmax(0, 1fr) auto auto; }
.academy-chev:focus-visible { outline: 2px solid var(--c-info); outline-offset: -2px; }
.academy-chev { display: flex; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 50%; color: var(--c-text-2); background: rgba(255, 255, 255, 0.06); transition: transform 0.16s ease; }
.academy-card:not(.is-closed) .academy-chev { transform: rotate(180deg); }
.academy-top:hover .academy-chev { color: #fff; background: rgba(255, 255, 255, 0.12); }
.academy-chev { cursor: pointer; padding: 0; border: 0; }
/* a closed card is one row of the list: who he is, where he races, his licence and what the scouts think */
.academy-card.is-closed .academy-top { padding: 10px 14px; border-bottom: 0; gap: 4px 12px; }
.academy-card.is-closed .academy-top h3 { font-size: 20px; }
.academy-card.is-closed .academy-top h3 span { display: inline; font-size: 14px; margin: 0 6px 0 0; }
.academy-card.is-closed .academy-top p { margin-top: 4px; gap: 2px 12px; }
.academy-card.is-closed .academy-rate { gap: 10px; }
.academy-card.is-closed .academy-rate small { font-size: 10px; }
.academy-card.is-closed .academy-rate .drivers-range { line-height: 26px; }
.academy-cards.is-list { grid-template-columns: minmax(0, 1fr); gap: 8px; }
.academy-listbar { display: flex; align-items: center; justify-content: space-between; gap: 8px 16px; flex-wrap: wrap; }
.academy-listbar p { font-size: 13px; color: var(--c-text-2); min-width: 0; flex: 1 1 220px; }
.academy-rate { display: flex; gap: 12px; }
.academy-rate div { display: flex; flex-direction: column; align-items: center; gap: 4px; }
.academy-rate small { font-family: var(--font-display); font-size: 11px; font-weight: 600; letter-spacing: 0.1em; text-transform: uppercase; color: var(--c-muted); white-space: nowrap; }
.academy-body { display: flex; flex-direction: column; gap: 16px; padding: 16px; flex: 1 1 auto; min-width: 0; }
.academy-col { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.academy-now { display: flex; align-items: baseline; justify-content: space-between; gap: 2px 12px; flex-wrap: wrap; }
.academy-now b { font-family: var(--font-display); font-size: 20px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.02em; }
.academy-now span { font-size: 13px; color: var(--c-text-2); }
.academy-sl { display: flex; flex-direction: column; gap: 6px; }
.academy-sl-top { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; }
.academy-sl-top b { font-family: var(--num); font-size: 20px; white-space: nowrap; font-variant-numeric: tabular-nums; }
.academy-sl small { font-size: 12px; color: var(--c-muted); }
.academy-prog { display: flex; flex-direction: column; gap: 6px; }
.academy-prog small { font-size: 12px; color: var(--c-muted); }
.academy-foot { display: flex; flex-wrap: wrap; gap: 8px; padding: 12px 16px; border-top: 1px solid var(--c-line); background: rgba(255, 255, 255, 0.02); }
.academy-foot .btn { flex: 1 1 auto; min-width: 0; }
.academy-rookie { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr); gap: 24px; align-items: center; }
.academy-pips { display: flex; gap: 6px; margin: 8px 0 6px; }
.academy-pips i { flex: 1 1 0; height: 8px; border-radius: 2px; background: rgba(255, 255, 255, 0.1); max-width: 72px; }
.academy-pips i.on { background: var(--c-pos); }
.academy-pips i.plan { background: repeating-linear-gradient(135deg, var(--c-info) 0 4px, transparent 4px 8px); }
.academy-rookie h3 { font-family: var(--num); font-size: 30px; line-height: 1; white-space: nowrap; }
.academy-rookie h3 span { font-size: 16px; color: var(--c-text-2); font-family: var(--font-body); margin-left: 6px; }
.academy-book { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.academy-book-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 12px; border-radius: var(--r-md); background: rgba(255, 255, 255, 0.04); font-size: 14px; }
.academy-book-row > span { min-width: 0; }
.academy-book-row small { display: block; font-size: 12px; color: var(--c-muted); }
.academy-filters { display: grid; grid-template-columns: minmax(150px, 1.3fr) repeat(3, minmax(120px, 1fr)) auto; gap: 12px; align-items: end; margin-bottom: 14px; }
.academy-filters .toggle { padding-bottom: 6px; }
.academy-know { display: inline-flex; gap: 3px; vertical-align: middle; }
.academy-know i { width: 6px; height: 6px; border-radius: 50%; background: rgba(255, 255, 255, 0.16); }
.academy-know i.on { background: var(--c-info); }
.academy-acts { display: inline-flex; gap: 6px; justify-content: flex-end; align-items: center; vertical-align: middle; }
.tbl .academy-acts { padding: 5px 0; }
.academy-tie { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; white-space: nowrap; }
.academy-more { display: flex; justify-content: center; margin-top: 14px; }
/* one junior card, by its own width */
@container pcard (min-width: 640px) {
  .academy-body { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px 28px; align-items: start; }
  .academy-foot .btn { flex: 0 1 auto; min-width: 150px; }
}
@container pcard (max-width: 459px) {
  .academy-top { grid-template-columns: auto minmax(0, 1fr) auto; }
  .academy-rate { grid-column: 1 / -1; justify-content: flex-start; gap: 16px; }
  .academy-rate div { flex-direction: row; align-items: center; gap: 8px; }
  .academy-top h3 { font-size: 22px; }
  .academy-chev { grid-column: 3; grid-row: 1; }
  .academy-card.is-closed .academy-top { grid-template-columns: auto minmax(0, 1fr) auto auto; padding: 10px 12px; gap: 4px 10px; }
  .academy-card.is-closed .academy-top > div:not(.academy-rate) { display: contents; }
  .academy-card.is-closed .academy-top > .avatar { grid-column: 1; grid-row: 1 / span 2; align-self: start; }
  .academy-card.is-closed .academy-top h3 { grid-column: 2; grid-row: 1; align-self: center; font-size: 19px; }
  .academy-card.is-closed .academy-top h3 span { display: block; font-size: 13px; margin: 0 0 1px; }
  .academy-card.is-closed .academy-top p { grid-column: 2 / -1; grid-row: 2; margin-top: 0; gap: 2px 10px; }
  .academy-card.is-closed .academy-rate { grid-column: 3; grid-row: 1; gap: 8px; align-self: center; }
  .academy-card.is-closed .academy-rate div { flex-direction: column; align-items: center; gap: 3px; }
  .academy-card.is-closed .academy-chev { grid-column: 4; grid-row: 1; align-self: center; }
}
/* the page column */
@container content (max-width: 899px) {
  .academy-cards { grid-template-columns: minmax(0, 1fr); }
  .academy-filters { grid-template-columns: repeat(6, minmax(0, 1fr)); }
  .academy-filters > :nth-child(-n + 2) { grid-column: span 3; }
  .academy-filters > :nth-child(n + 3) { grid-column: span 2; }
}
@container content (max-width: 759px) {
  .academy-rookie { grid-template-columns: minmax(0, 1fr); gap: 16px; }
}
@container content (max-width: 639px) {
  .academy-figs { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .academy-hero::after { background: linear-gradient(0deg, rgba(8, 8, 12, 0.96) 0%, rgba(8, 8, 12, 0.82) 60%, rgba(8, 8, 12, 0.45) 100%); }
  .academy-hero-in { padding: 18px 16px; }
}
@container content (max-width: 599px) {
  .academy-filters { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .academy-filters > :first-child { grid-column: 1 / -1; }
  .academy-filters > :nth-child(n + 2) { grid-column: auto; }
  .academy-hero h2 { font-size: 26px; }
}
@container content (max-width: 359px) {
  .academy-filters > :nth-child(n + 4) { grid-column: 1 / -1; }
}
`;
function styles() {
  peopleStyles();
  if (typeof document === 'undefined' || document.getElementById('academy-style')) return;
  document.head.append(h('style', { id: 'academy-style' }, CSS));
}
const safe = (fn, fb = null) => { try { const v = fn(); return v == null ? fb : v; } catch (e) { return fb; } };
const SERIES_LABEL = { none: 'No seat', other: 'Other series' };
const LEVEL_SHORT = { front: 'front-running', mid: 'midfield', budget: 'budget' };
const seriesName = (s) => SERIES_LABEL[s] || s;
let regionNames = null;
function country(cc) {
  const code = String(cc || '').slice(0, 2).toUpperCase();
  try { regionNames = regionNames || new Intl.DisplayNames(['en'], { type: 'region' }); return regionNames.of(code) || code; } catch (e) { return code; }
}

let tab = 'drivers';
// The driver cards open and close. Up to four they start open, as they always were; from five the academy is a list
// (a level 5 academy holds 16) and a driver opens when the player picks him. His own choice is kept while the game is open.
const LIST_FROM = 5;
const opened = new Map();
const isOpen = (id, count) => (opened.has(id) ? opened.get(id) : count < LIST_FROM);
const sc = { series: '', maxAge: 0, cc: '', q: '', unattached: false, shown: 40 };
let lastParams = '';

// ---------------------------------------------------------------------------------------------------------------------
function juniorCard(ctx, id, count = 1) {
  const { state } = ctx; const d = P.D(state, id), i = P.driverInfo(state, id), v = P.academyView(state, id), sl = v.licence;
  const opts = P.programmeOptions(state, id), cur = v.next;
  const seriesList = P.programmeSeries(state, id);
  const unavailable = new Map();
  for (const { series, reason } of seriesList) if (reason) unavailable.set(reason, [...(unavailable.get(reason) || []), series]);
  const key = (o) => `${o.series}|${o.level}`;
  const live = P.seatsOpen(state);
  const progNote = h('small');
  // The recommended step is named under the select: an option label has one line and is cut short on a phone.
  const rec = opts.find((o) => o.recommended && o.level === 'mid');
  const isRec = !!(rec && cur && key(cur) === key(rec));
  const recNote = !rec ? '' : isRec ? (cur.chosen || live ? ' This is the recommended seat.' : '') : ` The recommended seat is ${rec.series}, ${LEVEL_SHORT[rec.level]}, ${fmtMoney(rec.cost)}.`;
  const paintNote = () => { progNote.textContent = (!cur ? 'No funded seat. Choose a programme to keep him racing.' : live ? `Changes this season's seat. Any difference in cost is settled at once.` : `${fmtMoney(cur.cost)} is paid on 1 January ${v.nextSeason}.${cur.chosen ? '' : isRec ? ' This is the recommended seat and the default if you choose nothing.' : ' This is the default if you choose nothing.'}`) + recNote; };
  paintNote();
  const select = opts.length ? ui.select({ label: `${v.nextSeason} programme`, value: cur && opts.some((o) => key(o) === key(cur)) ? key(cur) : '', options: [
    ...(cur && opts.some((o) => key(o) === key(cur)) ? [] : [{ value: '', label: 'Choose a seat' }]),
    ...seriesList.flatMap((s) => s.reason ? [{ value: s.series, label: `${s.series}: ${s.reason}`, disabled: true }]
      : opts.filter((o) => o.series === s.series).map((o) => ({ value: key(o), label: `${o.series}, ${LEVEL_SHORT[o.level]}, ${fmtMoney(o.cost)}` })))],
    onChange: (val) => { if (!val) return; const [series, level] = val.split('|'); const r = P.setProgramme(state, id, { series, level });
      if (!r.ok) { ctx.toast(r.reason, 'neg'); ctx.refresh(); return; }
      ctx.toast(`${d.last}: ${series}, ${P.LEVEL_NAME[level].toLowerCase()}${r.due ? ` for ${v.nextSeason}` : ''}.`, 'pos'); ctx.changed(); ctx.refresh(); } }) : null;
  const rk = P.rookieOutings(state, state.teamId), plan = P.rookiePlan(state);
  const act = [];
  const race = P.dealType(state, id, 'race'), reserve = P.dealType(state, id, 'reserve');
  if (d.role === 'academy') act.push(ui.btn('Make reserve', { disabled: !reserve.ok, title: reserve.reason, onClick: () => promoteDialog(ctx, id, 'reserve') }));
  act.push(ui.btn('Race seat', { disabled: !race.ok, title: v.canRace ? race.reason : `A race seat needs a super licence: ${sl.points} of ${sl.need} points so far.`, onClick: () => promoteDialog(ctx, id, 'race') }));
  if (d.role === 'academy') act.push(ui.btn('Release', { kind: 'danger', disabled: d.next?.team === state.teamId, title: d.next?.team === state.teamId ? 'Cancel the promotion in Drivers first.' : null, onClick: () => ctx.ask({ title: `Release ${P.fullName(d)}`, danger: true, yes: 'Release', text: 'He leaves your academy and is free to join another. Nothing is owed on an academy agreement, and money already paid for his season is not returned.' })
    .then((yes) => { if (!yes) return; const r = P.releaseJunior(state, id); if (!r.ok) ctx.toast(r.reason, 'neg'); else { ctx.toast(`${d.last} has left the academy.`, 'info'); ctx.changed(); ctx.refresh(); } }) }));

  const card = h('article.academy-card', { dataset: { driver: id } });
  const flip = () => { opened.set(id, !isOpen(id, count)); paint(); };
  const seat = v.series ? [seriesName(v.series), v.level ? LEVEL_SHORT[v.level] : null].filter(Boolean).join(', ') : 'Not racing';
  const top = (open) => h('div.academy-top', { onClick: flip },
    ui.avatar(i.name, i.helmet.base, { size: open ? 60 : 44, photo: i.photo }),
    h('div', { style: { minWidth: 0 } }, h('h3', profileLink(ctx, id, [h('span', i.first), i.last])),
      h('p', nb(ui.flag(i.cc, { size: 13 }), ` Age ${v.age}`), d.role === 'reserve' ? ui.pill(open ? 'Reserve driver' : 'Reserve', 'team') : null,
        open ? null : [nb(seat), nb(sl.held ? 'Licence held' : `Licence ${sl.points}/${sl.need}`)])),
    h('div.academy-rate', h('div', abilityCell(v.view.overall, { size: open ? 'lg' : 'md' }), h('small', 'Ability')), h('div', abilityCell(v.view.potential, { size: open ? 'lg' : 'md' }), h('small', 'Potential'))),
    h('button.academy-chev', { type: 'button', 'aria-expanded': String(open), 'aria-label': `${P.fullName(d)}, ${open ? 'hide the detail' : 'show the detail'}` }, ui.icon('chevron-down', { size: 16 })));
  const detail = () => [
    h('div.academy-body', h('div.academy-col',
      h('div.academy-now', h('b', v.series ? seriesName(v.series) : 'Not racing'),
        h('span', v.series ? [v.seriesTeam, v.level ? P.LEVEL_NAME[v.level].toLowerCase() : null, v.years ? `year ${v.years}` : null].filter(Boolean).join(', ') : 'No seat this season')),
      v.results.length ? resultsRow(v.results) : h('p.muted', { style: { fontSize: '13px' } }, 'No season results yet.'),
      h('div.academy-sl',
        h('div.academy-sl-top', h('span.section-title', 'Super licence'), sl.held ? ui.pill('Held', 'pos') : h('b', `${sl.points}`, h('span.muted', { style: { fontSize: '13px', fontFamily: 'var(--font-body)', fontWeight: 400 } }, ` of ${sl.need} points`))),
        ui.bar({ value: Math.min(sl.points, sl.need), max: sl.need, marker: sl.held ? undefined : 25, tone: sl.held ? 'pos' : sl.points >= 25 ? 'warn' : undefined, color: sl.held || sl.points >= 25 ? null : '#c9ccd6' }),
        h('small', sl.held ? 'He can race in Formula 1.' : `Last three seasons: ${sl.byYear.join(', ')}. ${sl.practice ? 'Cleared for first practice.' : !sl.ageOk ? 'Too young for first practice, which needs 18.' : 'First practice needs 25 points or a Formula 2 seat.'}`))),
      h('div.academy-col', select ? h('div.academy-prog', select, progNote,
        unavailable.size ? h('small', Array.from(unavailable, ([reason, names]) => `${names.join(', ')}: ${reason}`).join(' ')) : null) : null,
      d.next ? ui.note(`${state.season + 1}: ${teamInfo(d.next.team).short}, ${d.next.seat === 'race' ? 'race seat' : 'reserve'} to ${d.next.end}. See Drivers for the line-up.`, 'info') : null,
      ui.kv([
        ['Morale', h('span', { class: moraleTone(v.morale) ? `tone-${moraleTone(v.morale)}` : null }, `${moraleWord(v.morale)}, ${Math.round(v.morale)}`)],
        ['Practice outings', `${v.fp1} this season${plan && plan.id === id ? `, booked for round ${plan.round}${plan.car ? ` in ${P.D(state, plan.car).last}'s car` : ''}` : ''}`],
        ['Agreement', d.role === 'reserve' ? `Reserve, ${fmtMoney(d.contract.salary)} a year to ${d.contract.end}` : `To the end of ${v.contractEnd}`],
      ], { dense: true }))),
    h('div.academy-foot.actions.actions-stretch', act, rk.eligible.includes(id) && !(plan && plan.id === id) && state.phase !== 'offseason' ? ui.btn('Book first practice', { kind: 'ghost', onClick: () => book(ctx, id) }) : null)];
  const paint = () => { const open = isOpen(id, count); card.classList.toggle('is-closed', !open); put(card, top(open), open ? detail() : null); };
  paint();
  return card;
}
function book(ctx, id) {
  const { state } = ctx; const d = P.D(state, id), t = state.teams[state.teamId];
  const probe = P.rookieBooking(state, id);
  if (!probe.ok) { ctx.toast(probe.reason, 'warn'); return; }
  const go = (car) => { const r = P.planRookieOuting(state, id, { car });
    if (!r.ok) { ctx.toast(r.reason, 'warn'); return; }
    ctx.toast(`${d.last} drives ${P.D(state, r.car).last}'s car in practice at round ${r.round}${r.name ? `, the ${r.name}` : ''}.`, 'pos'); ctx.changed(); ctx.refresh(); };
  ctx.modal({ kicker: `Round ${probe.round}${probe.name ? ` · ${probe.name}` : ''}`, title: `Whose car does ${d.last} drive`,
    body: h('p', `${P.fullName(d)} takes one car for the practice session. The race driver who sits out is back for qualifying, but he learns less about the track that weekend.`),
    actions: [{ label: 'Cancel', kind: 'ghost' }, ...t.drivers.filter(Boolean).map((c) => ({ label: `${P.D(state, c).last}'s car`, kind: c === probe.car ? 'primary' : 'secondary', onClick: () => go(c) }))] });
}

function rookieCard(ctx) {
  const { state } = ctx; const r = P.rookieOutings(state, state.teamId), plan = P.rookiePlan(state);
  const pips = []; for (let k = 0; k < r.required; k++) pips.push(h('i', { class: k < r.done ? 'on' : plan && k === r.done ? 'plan' : null }));
  const names = (r.raceRookies || []).map((id) => P.D(state, id).last);
  const rows = r.eligible.map((id) => { const d = P.D(state, id), n = (r.by.find((x) => x.id === id) || {}).n || 0, booked = plan && plan.id === id;
    return h('div.academy-book-row', h('span', h('b', profileLink(ctx, id)), h('small', `${whereText(state, d)}. ${n} ${n === 1 ? 'outing' : 'outings'} this season.`)),
      booked ? ui.btn('Cancel booking', { size: 'sm', kind: 'ghost', onClick: () => { P.planRookieOuting(state, null); ctx.changed(); ctx.refresh(); } })
        : ui.btn('Book', { size: 'sm', disabled: state.phase === 'offseason', title: state.phase === 'offseason' ? 'The season is over.' : null, onClick: () => book(ctx, id) })); });
  return ui.card({ title: 'Rookie practice outings', sub: `Every team must run a rookie in ${r.required} first practice sessions a season` },
    h('div.academy-rookie',
      h('div', h('h3', `${Math.min(r.done, r.required)}`, h('span', `of ${r.required} run`)), h('div.academy-pips', pips),
        h('p.muted', { style: { fontSize: '13px' } },
          plan ? `${P.fullName(P.D(state, plan.id))} is booked for round ${plan.round}${plan.name ? `, the ${plan.name}` : ''}. ` : '',
          names.length ? `${names.join(' and ')} ${names.length === 1 ? 'counts' : 'count'} as a rookie in a race seat, which covers ${2 * names.length} of them. ` : '',
          r.remaining ? `Each one missed costs a ${fmtMoney(P.ROOKIE_FINE)} fine at the end of the season.` : 'The obligation is met for this season.')),
      rows.length ? h('div.academy-book', rows) : ui.empty({ title: 'Nobody is cleared to drive', text: 'A rookie needs to be 18 with 25 super licence points or a Formula 2 seat. Sign one, or move a junior up the ladder.' })));
}

// Above the list: how many there are and one button that opens or closes them all.
function listBar(ctx, ids) {
  const any = ids.some((id) => isOpen(id, ids.length)), juniors = ids.filter((id) => P.D(ctx.state, id).role !== 'reserve').length;
  return h('div.academy-listbar',
    h('p', `${juniors} ${juniors === 1 ? 'junior' : 'juniors'}${ids.length > juniors ? ' and your reserve driver' : ''}. Select a name for the profile or expand a row to manage the programme.`),
    ui.btn(any ? 'Close all' : 'Open all', { size: 'sm', kind: 'ghost', onClick: () => { for (const id of ids) opened.set(id, !any); ctx.refresh(); } }));
}

function driversTab(ctx) {
  const { state } = ctx; const ids = P.academyMembers(state, state.teamId);
  const issues = P.lineupIssues(state).filter((x) => x.screen === 'academy');
  return h('div.stack.stack-lg',
    issues.length ? h('div.drivers-issues', issues.map((x) => h('div.drivers-issue', { class: `is-${x.level}` }, h('span', x.text)))) : null,
    ids.length >= LIST_FROM ? listBar(ctx, ids) : null,
    ids.length ? h('div.academy-cards', { class: ids.length >= LIST_FROM && 'is-list' }, ids.map((id) => juniorCard(ctx, id, ids.length)))
      : ui.empty({ title: 'No juniors under agreement', text: 'Scout the junior series and sign the drivers you believe in. You fund their racing and get first call on them for a Formula 1 seat.',
        action: ui.btn('Go to scouting', { kind: 'primary', onClick: () => { tab = 'scouting'; ctx.refresh(); } }) }),
    rookieCard(ctx));
}

// ---------------------------------------------------------------------------------------------------------------------
function scoutingTab(ctx) {
  const { state } = ctx; const box = h('div');
  const all = P.scoutList(state, {});
  const ccs = [...new Set(all.map((r) => P.D(state, r.id).cc))].map((cc) => ({ value: cc, label: country(cc) })).sort((a, b) => a.label.localeCompare(b.label));
  const present = new Set(all.map((r) => r.series || 'none'));
  const seriesOpts = [...Object.keys(P.SERIES).sort((a, b) => (P.SERIES[b].tier || 0) - (P.SERIES[a].tier || 0)), 'none'].filter((s) => present.has(s)).map((s) => ({ value: s, label: seriesName(s) }));
  const draw = () => {
    const rows = P.scoutList(state, { series: sc.series || null, maxAge: sc.maxAge || null, cc: sc.cc || null, q: sc.q.trim(), unattached: sc.unattached }).map((r) => ({ ...r, d: P.D(state, r.id) }));
    const out = P.scoutsOut(state), slots = P.scoutSlots(state);
    const shown = rows.slice(0, sc.shown);
    const scoutBtn = (r) => {
      if (r.d.skDue) return h('span.muted', { style: { fontSize: '13px', whiteSpace: 'nowrap' } }, `Report ${fmtDate(r.d.skDue)}`);
      if (r.view.exact || r.view.level >= 3) return null;
      return ui.btn('Scout', { size: 'sm', disabled: out >= slots, title: out >= slots ? 'All your scouts are out.' : `Send a scout for ${P.SCOUT_DAYS} days, ${fmtMoney(P.SCOUT_COST)}`, onClick: () => {
        const x = P.scoutDriver(state, r.id); if (!x.ok) { ctx.toast(x.reason, 'warn'); return; }
        ctx.toast(`Report on ${r.d.last} due ${fmtDate(x.due)}.`, 'info'); ctx.changed(); ctx.refresh(); } });
    };
    const cap = P.academyCapacity(state, state.teamId), held = ((state.teams[state.teamId] || {}).academy || []).length;
    put(box,
      held >= cap ? h('div', { style: { marginBottom: '10px' } }, ui.note(`Your academy is full, ${held} of ${cap} places. Release or promote a junior before you sign another.`, 'warn')) : null,
      h('p.muted', { style: { fontSize: '13px', marginBottom: '8px' } }, `${rows.length} ${rows.length === 1 ? 'driver' : 'drivers'}. ${out} of ${slots} ${slots === 1 ? 'scout' : 'scouts'} out. A report takes ${P.SCOUT_DAYS} days, costs ${fmtMoney(P.SCOUT_COST)} and narrows the ranges.`),
      isNarrow() ? mobileList(rows, { empty: 'No driver matches these filters.', onRow: (r) => driverProfile(ctx, r.id),
        who: (r) => h('span.drivers-who', ui.driver(r.id, { size: 36, sub: [r.series ? seriesName(r.series) : 'No seat', r.d.seriesTeam].filter(Boolean).join(', ') })),
        right: (r) => h('span.academy-rate', h('div', abilityCell(r.view.overall, { size: 'md' }), h('small', 'Ability')), h('div', abilityCell(r.view.potential, { size: 'md' }), h('small', 'Potential'))),
        meta: (r) => [h('span', ui.flag(r.d.cc, { size: 12 }), ` Age ${r.age}`), h('span', 'Licence ', h('b', r.sl.held ? 'held' : `${r.sl.points}/${r.sl.need}`)), h('span', r.team ? `Tied to ${teamInfo(r.team).short}` : 'No team ties'), r.last ? h('span', h('b', `P${r.last.p}`), ` ${r.last.s} ${r.last.y}`) : null],
        foot: (r) => [h('span.academy-know', { title: `${r.view.level} of 3 scouting reports` }, [0, 1, 2].map((k) => h('i', { class: k < r.view.level ? 'on' : null }))),
          h('span.academy-acts', scoutBtn(r), r.deal.ok ? ui.btn(`Sign ${fmtMoney(r.deal.fee)}`, { size: 'sm', kind: 'primary', onClick: () => signJuniorFlow(ctx, r.id) }) : null)] })
      : ui.table({ rows: shown, sortBy: 'pot', empty: 'No driver matches these filters.', onRow: (r) => driverProfile(ctx, r.id), columns: [
        { key: 'name', label: 'Driver', sort: (r) => r.d.last, sortFirst: 'asc', render: (r) => h('span.drivers-who', ui.flag(r.d.cc, { size: 13 }), ui.driver(r.id, { size: 30, sub: [r.series ? seriesName(r.series) : 'No seat', r.d.seriesTeam].filter(Boolean).join(', ') })) },
        { key: 'age', label: 'Age', num: true, sort: true, width: 52 },
        { key: 'ov', label: 'Ability', sort: (r) => (r.view.overall[0] + r.view.overall[1]) / 2, width: 84, render: (r) => abilityCell(r.view.overall) },
        { key: 'pot', label: 'Potential', sort: (r) => r.mid, width: 92, render: (r) => abilityCell(r.view.potential) },
        { key: 'know', label: 'Known', hide: 'md', width: 64, sort: (r) => r.view.level, render: (r) => h('span.academy-know', { title: `${r.view.level} of 3 scouting reports` }, [0, 1, 2].map((k) => h('i', { class: k < r.view.level ? 'on' : null }))) },
        !rows.some((r) => r.last) ? null : { key: 'last', label: 'Last season', hide: 'people-lg', sort: (r) => (r.last ? r.last.p : 99), render: (r) => (r.last ? h('span', h('b', `P${r.last.p}`), ` ${r.last.s}`) : h('span.muted', 'None')) },
        { key: 'sl', label: 'Licence', hide: 'md', num: true, sort: (r) => (r.sl.held ? 99 : r.sl.points), render: (r) => (r.sl.held ? ui.pill('Held', 'pos') : `${r.sl.points}/${r.sl.need}`) },
        { key: 'tie', label: 'Tied to', hide: 'md', sort: (r) => r.team || 'zz', render: (r) => (r.team ? h('span.academy-tie', ui.teamBadge(r.team, { size: 'sm', name: 'short' })) : h('span.muted', 'Nobody')) },
        { key: 'go', label: '', width: 170, align: 'right', render: (r) => h('span.academy-acts', scoutBtn(r),
          r.deal.ok ? ui.btn(`Sign ${fmtMoney(r.deal.fee)}`, { size: 'sm', kind: 'primary', onClick: () => signJuniorFlow(ctx, r.id) }) : null) },
      ].filter(Boolean) }),
      !isNarrow() && rows.length > shown.length ? h('div.academy-more', ui.btn(`Show ${Math.min(40, rows.length - shown.length)} more`, { onClick: () => { sc.shown += 40; draw(); } })) : null);
  };
  draw();
  onLayoutFlip(box, draw);
  const re = (fn) => (v) => { fn(v); sc.shown = 40; draw(); };
  return h('div',
    h('div.academy-filters',
      ui.input({ label: 'Search', placeholder: 'Driver name', value: sc.q, onInput: re((v) => { sc.q = v; }) }),
      ui.select({ label: 'Series', value: sc.series, onChange: re((v) => { sc.series = v; }), options: [{ value: '', label: 'All series' }, ...seriesOpts] }),
      ui.select({ label: 'Age', value: sc.maxAge, onChange: re((v) => { sc.maxAge = +v; }), options: [{ value: 0, label: 'Any age' }, { value: 16, label: '16 or younger' }, { value: 18, label: '18 or younger' }, { value: 21, label: '21 or younger' }, { value: 25, label: '25 or younger' }] }),
      ui.select({ label: 'Nationality', value: sc.cc, onChange: re((v) => { sc.cc = v; }), options: [{ value: '', label: 'Any nationality' }, ...ccs] }),
      ui.toggle({ label: 'No team ties', value: sc.unattached, onChange: re((v) => { sc.unattached = v; }) })),
    box);
}

registerScreen({
  id: 'academy', title: 'Academy', group: 'people', order: 3,
  badge: (state) => safe(() => P.issueCount(state, 'academy'), 0) || null,
  render(root, ctx) {
    styles();
    const { state } = ctx; const t = state && state.teams && state.teams[state.teamId];
    if (!t || !state.drivers) { root.append(ui.page({ title: 'Academy' }, ui.empty({ title: 'No academy yet.' }))); return; }
    const key = JSON.stringify(ctx.params || {});
    let open = null;
    if (key !== lastParams) { lastParams = key; const p = ctx.params || {}; if (p.tab) tab = p.tab; if (p.series) sc.series = p.series; if (p.driver && P.D(state, p.driver)) { open = p.driver; if (P.D(state, p.driver).team !== state.teamId) tab = 'scouting'; } }
    const cap = P.academyCapacity(state, state.teamId), used = (t.academy || []).length, slots = P.scoutSlots(state), rk = P.rookieOutings(state, state.teamId);
    const fig = (label, value, of, sub) => h('div.academy-fig', h('small', label), h('b', value, of != null ? h('i', ` / ${of}`) : null), h('span', sub));
    root.append(ui.page({ kicker: `${state.season} season`, title: 'Academy', sub: 'Find the next generation, fund their racing and bring them through to Formula 1.' },
      h('div.academy-hero', h('img', { src: asset('./assets/img/facilities/academy.jpg'), alt: '' }),
        h('div.academy-hero-in',
          h('div', h('h2', `${teamInfo(state.teamId).short} driver academy`), h('p', `A level ${slots} facility. Better facilities hold more juniors, send out more scouts and judge talent more accurately.`)),
          h('div.academy-figs',
            fig('Places', `${used}`, cap, used >= cap ? 'Full' : `${cap - used} free`),
            fig(`${P.programmeSeason(state)} racing budget`, fmtMoney(P.academyBudget(state, state.teamId)), null, 'Outside the cost cap'),
            fig('Scouts out', `${P.scoutsOut(state)}`, slots, `${fmtMoney(P.SCOUT_COST)} a report`),
            fig('Rookie outings', `${Math.min(rk.done, rk.required)}`, rk.required, rk.remaining ? `${rk.remaining} still to run` : 'Obligation met')))),
      ui.tabs({ active: tab, onChange: (id) => { tab = id; }, tabs: [
        { id: 'drivers', label: 'Your drivers', badge: P.academyMembers(state, state.teamId).length || null, render: () => driversTab(ctx) },
        { id: 'scouting', label: 'Scouting', render: () => scoutingTab(ctx) }] })));
    if (open) setTimeout(() => driverProfile(ctx, open), 0);
  },
});
