// Drivers (fm_people_dept): the race line-up and the reserve, the driver market with negotiation, and every team's seats.
// Also exports the pieces the Staff and Academy screens share: the negotiation dialog, the driver profile and small formatters.
import { h, ui, registerScreen, fmtMoney, fmtDate, teamInfo } from '../kit.js';
import * as P from '../../mgr/people.js';
import * as S from '../../mgr/services.js';

// ---------------------------------------------------------------------------------------------------------------------
// Styles (scoped to this department's screens)
// ---------------------------------------------------------------------------------------------------------------------
const CSS = `
/* Laid out by the room there really is, never by the window: "content" is the shell's container (the page column, or a dialog),
   "pcard" is one person card. content: under 600 px narrow, 600 to 899 medium, 900 and up wide. */
.people-nb { white-space: nowrap; }
.people-act { display: inline-flex; gap: 6px; vertical-align: middle; }
.tbl .people-act { padding: 5px 0; }
.drivers-cards { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; align-items: stretch; }
.drivers-card { container: pcard / inline-size; position: relative; display: flex; flex-direction: column; min-width: 0; background: var(--c-panel); border: 1px solid var(--c-line); border-radius: var(--r-lg); overflow: hidden; }
.drivers-hero { position: relative; display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 14px; align-items: center; padding: 18px 16px 16px 20px; border-bottom: 1px solid var(--c-line); overflow: hidden;
  background: linear-gradient(115deg, color-mix(in srgb, var(--tc) 30%, transparent), color-mix(in srgb, var(--tc) 6%, transparent) 58%, transparent 80%); }
.drivers-hero::before { content: ''; position: absolute; left: 0; top: 0; bottom: 0; width: 4px; background: var(--tc); }
.drivers-hero[role=button], .driver-profile-link { cursor: pointer; }
.driver-profile-link { border: 0; background: none; color: inherit; font: inherit; letter-spacing: inherit; text-align: inherit; text-transform: inherit; padding: 0; max-width: 100%; overflow-wrap: anywhere; }
.drivers-hero[role=button]:hover .drivers-last, .driver-profile-link:hover { text-decoration: underline; text-underline-offset: 3px; }
.drivers-hero[role=button]:focus-visible, .driver-profile-link:focus-visible { outline: 2px solid var(--c-info); outline-offset: -2px; }
.drivers-record { display: grid; grid-template-columns: repeat(auto-fit, minmax(62px, 1fr)); gap: 5px; }
.drivers-record > div { display: flex; flex-direction: column; gap: 2px; background: rgba(255,255,255,.045); border-radius: var(--r-md); padding: 8px; }
.drivers-record b { font-family: var(--num); font-size: 21px; font-variant-numeric: tabular-nums; }
.drivers-record small, .drivers-history small { color: var(--c-muted); font-size: 12px; }
.drivers-history { display: grid; gap: 7px; font-size: 13px; color: var(--c-text-2); }
.drivers-history > div { display: flex; flex-wrap: wrap; gap: 2px 8px; align-items: baseline; justify-content: space-between; }
.drivers-history > div > b { font-variant-numeric: tabular-nums; }
.drivers-history summary { cursor: pointer; font-weight: 600; }
.drivers-history[open] summary { margin-bottom: 8px; }
.drivers-slot > .driver-profile-link { align-self: flex-start; font-weight: 600; }
.drivers-slot > .btn { align-self: flex-start; }
.drivers-num { position: absolute; right: 64px; bottom: -26px; font-family: var(--font-display); font-style: italic; font-weight: 800; font-size: 118px; line-height: 1; color: #fff; opacity: 0.07; pointer-events: none; user-select: none; }
.drivers-hero > .avatar { grid-column: 1; grid-row: 1; box-shadow: 0 0 0 2px var(--tc), 0 6px 18px rgba(0, 0, 0, 0.45); background: #20202b; }
.drivers-id { grid-column: 2; grid-row: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.drivers-id .pill { align-self: flex-start; margin-bottom: 4px; max-width: 100%; }
.drivers-first { font-size: 14px; color: var(--c-text-2); line-height: 1.15; overflow-wrap: anywhere; }
.drivers-last { font-family: var(--font-display); font-size: clamp(22px, 7.2cqi, 30px); font-weight: 700; line-height: 1; letter-spacing: 0.01em; text-transform: uppercase; overflow-wrap: anywhere; }
.drivers-meta { display: flex; align-items: center; gap: 3px 10px; flex-wrap: wrap; margin-top: 6px; font-size: 13px; color: var(--c-text-2); }
.drivers-meta > * { white-space: nowrap; flex: none; }
.drivers-meta b { font-family: var(--num); font-size: 15px; color: #fff; font-variant-numeric: tabular-nums; }
.drivers-ovr { grid-column: 3; grid-row: 1; display: flex; flex-direction: column; align-items: center; gap: 4px; }
.drivers-ovr small { font-size: 11px; letter-spacing: 0.1em; text-transform: uppercase; color: var(--c-muted); font-family: var(--font-display); font-weight: 600; white-space: nowrap; }
.drivers-body { display: flex; flex-direction: column; gap: 16px; padding: 16px; flex: 1 1 auto; min-width: 0; }
.drivers-body > * { min-width: 0; }
.drivers-attrs { display: grid; grid-template-columns: minmax(0, 1fr); gap: 7px; }
.drivers-attr { display: grid; grid-template-columns: minmax(0, 92px) minmax(32px, 1fr) 30px; align-items: center; gap: 10px; font-size: 13px; color: var(--c-text-2); }
.drivers-attr > span:first-child { white-space: nowrap; }
.drivers-attr i { display: block; height: 6px; border-radius: 2px; background: rgba(255, 255, 255, 0.09); overflow: hidden; }
.drivers-attr i b { display: block; height: 100%; background: var(--tc-r, var(--team-r)); border-radius: 2px; }
.drivers-attr span:last-child { font-family: var(--num); font-size: 16px; font-weight: 600; color: #fff; text-align: right; font-variant-numeric: tabular-nums; }
.drivers-block { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.drivers-block > .section-title { display: flex; align-items: baseline; justify-content: space-between; gap: 4px 8px; flex-wrap: wrap; }
.drivers-block > .section-title em { font-style: normal; font-family: var(--font-body); font-size: 13px; letter-spacing: 0; text-transform: none; font-weight: 600; color: #fff; white-space: nowrap; }
.drivers-factors { display: flex; flex-direction: column; gap: 3px; font-size: 13px; color: var(--c-text-2); }
.drivers-factors div { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; }
.drivers-factors div span { min-width: 0; }
.drivers-factors b { font-family: var(--num); font-size: 15px; font-variant-numeric: tabular-nums; white-space: nowrap; flex: none; }
.drivers-career { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
.drivers-career div { display: flex; flex-direction: column; padding: 8px 10px; border-radius: var(--r-md); background: rgba(255, 255, 255, 0.04); min-width: 0; }
.drivers-career b { font-family: var(--num); font-size: 22px; line-height: 1.1; font-variant-numeric: tabular-nums; }
.drivers-career small { font-size: 11px; color: var(--c-muted); letter-spacing: 0.08em; text-transform: uppercase; font-family: var(--font-display); font-weight: 600; white-space: nowrap; }
.drivers-foot { display: flex; flex-wrap: wrap; gap: 8px; padding: 12px 16px; border-top: 1px solid var(--c-line); background: rgba(255, 255, 255, 0.02); }
.drivers-foot .btn { flex: 1 1 auto; min-width: 0; max-width: 100%; }
.drivers-est { font-size: 11px; color: var(--c-muted); margin-left: 6px; font-weight: 400; }
.drivers-empty-seat { display: flex; flex-direction: column; align-items: flex-start; justify-content: center; gap: 12px; padding: 28px 20px; border: 1px dashed var(--c-line-2); border-radius: var(--r-lg); min-height: 220px; min-width: 0; }
.drivers-empty-seat h3 { font-family: var(--font-display); font-size: 24px; text-transform: uppercase; letter-spacing: 0.02em; }
.drivers-empty-seat .btn { max-width: 100%; }
.drivers-issues { display: flex; flex-direction: column; gap: 8px; }
.drivers-issue { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px; padding: 10px 14px; border-radius: var(--r-md); background: rgba(255, 194, 51, 0.09); border-left: 3px solid var(--c-warn); font-size: 14px; }
.drivers-issue > span { flex: 1 1 240px; min-width: 0; }
.drivers-issue.is-bad { background: rgba(255, 82, 71, 0.1); border-left-color: var(--c-neg); }
.drivers-issue.is-info { background: rgba(90, 169, 255, 0.08); border-left-color: var(--c-info); }
.drivers-plan { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.drivers-slot { display: flex; flex-direction: column; gap: 6px; padding: 12px 14px; border-radius: var(--r-md); background: rgba(255, 255, 255, 0.04); min-width: 0; }
.drivers-slot.is-open { background: transparent; border: 1px dashed var(--c-line-2); }
.drivers-slot > small { font-family: var(--font-display); font-size: 12px; font-weight: 600; letter-spacing: 0.12em; text-transform: uppercase; color: var(--c-muted); }
.drivers-slot > b { font-size: 16px; overflow-wrap: anywhere; }
.drivers-slot > span { font-size: 13px; color: var(--c-text-2); }
.drivers-filters { display: grid; grid-template-columns: auto minmax(160px, 1.4fr) minmax(140px, 1fr) minmax(120px, 0.8fr) auto; gap: 12px; align-items: end; margin-bottom: 14px; }
.drivers-filters > *, .staff-filters > *, .academy-filters > * { min-width: 0; }
.drivers-filters .toggle-text b, .staff-filters .toggle-text b, .academy-filters .toggle-text b { white-space: nowrap; }
.drivers-head { min-width: 0; }
.drivers-head .person-name { font-size: 22px; text-transform: uppercase; color: #fff; }
.drivers-who { display: inline-flex; align-items: center; gap: 10px; min-width: 0; }
.drivers-range { font-family: var(--num); font-size: 15px; font-weight: 600; font-variant-numeric: tabular-nums; color: var(--c-text-2); white-space: nowrap; }
.drivers-who .avatar-txt { color: #fff; }
.drivers-range.is-lg { font-size: 22px; color: #fff; line-height: 40px; }
.drivers-range::before { content: '~'; opacity: 0.5; margin-right: 1px; }
.drivers-int { display: inline-flex; align-items: center; gap: 8px; min-width: 86px; }
.drivers-int i { flex: 1 1 auto; height: 5px; border-radius: 2px; background: rgba(255, 255, 255, 0.1); overflow: hidden; min-width: 40px; }
.drivers-int i b { display: block; height: 100%; border-radius: 2px; }
.drivers-int span { font-family: var(--num); font-size: 15px; font-weight: 600; width: 22px; text-align: right; font-variant-numeric: tabular-nums; }
.drivers-why { display: inline-block; width: 128px; max-width: 100%; white-space: normal; font-size: 12px; line-height: 1.25; color: var(--c-muted); vertical-align: middle; text-wrap: balance; }
.drivers-ask { display: inline-flex; flex-direction: column; align-items: flex-end; line-height: 1.15; white-space: nowrap; }
.drivers-ask.is-left { align-items: flex-start; }
.drivers-ask small { font-family: var(--font-body); font-size: 11px; font-weight: 400; color: var(--c-muted); }
.drivers-seat { display: inline-flex; flex-direction: column; line-height: 1.2; min-width: 0; }
.drivers-seat small { font-size: 12px; color: var(--c-muted); }
.drivers-seat .tone-warn, .drivers-seat .tone-neg, .drivers-seat .tone-pos { font-size: 12px; }
.hide-people-lg { display: table-cell; }
.tbl .drivers-who .drv-name small, .tbl .academy-who .drv-name small { white-space: normal; max-width: 230px; text-wrap: balance; }
.drivers-talk { display: grid; grid-template-columns: minmax(0, 0.85fr) minmax(0, 1.15fr); gap: 24px; }
.drivers-talk-side { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.drivers-talk-main { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.drivers-meter { display: flex; flex-direction: column; gap: 8px; padding: 12px 14px; border-radius: var(--r-md); background: rgba(255, 255, 255, 0.04); }
.drivers-meter-top { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; }
.drivers-meter-top b { font-family: var(--num); font-size: 28px; line-height: 1; font-variant-numeric: tabular-nums; }
.drivers-position { display: flex; flex-direction: column; gap: 2px; padding: 12px 14px; border-radius: var(--r-md); border: 1px solid var(--c-line-2); }
.drivers-position b { font-family: var(--num); font-size: 26px; line-height: 1.1; color: #fff; white-space: nowrap; }
.drivers-position span { font-size: 13px; color: var(--c-text-2); }
.drivers-log { display: flex; flex-direction: column; gap: 6px; font-size: 14px; }
.drivers-log p { padding: 8px 12px; border-radius: var(--r-md); background: rgba(255, 255, 255, 0.05); }
.drivers-log p.is-you { background: transparent; border: 1px solid var(--c-line); color: var(--c-text-2); }
.drivers-two { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 170px), 1fr)); gap: 14px; }
.drivers-total { font-size: 13px; color: var(--c-text-2); }
.drivers-total b { color: #fff; white-space: nowrap; }
.drivers-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.drivers-ending { display: flex; flex-direction: column; gap: 10px; }
.drivers-why.is-wait { color: var(--c-warn); }
.drivers-actions .btn { max-width: 100%; }
.drivers-pick { display: flex; flex-direction: column; gap: 8px; }
.drivers-opt { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; padding: 10px 14px; border-radius: var(--r-md); border: 1px solid var(--c-line-2); background: transparent; color: inherit; text-align: left; cursor: pointer; min-height: 48px; }
.drivers-opt > span:first-child { min-width: 0; }
.drivers-opt .rating { flex: none; }
.drivers-opt.on { border-color: #fff; background: rgba(255, 255, 255, 0.07); }
.drivers-opt small { display: block; font-size: 12px; color: var(--c-muted); }
.drivers-results { display: flex; flex-wrap: wrap; gap: 6px; }
.drivers-results span { padding: 3px 8px; border-radius: 3px; background: rgba(255, 255, 255, 0.06); font-size: 13px; white-space: nowrap; }
.drivers-results span b { font-family: var(--num); font-size: 15px; }
.drivers-sl { display: flex; flex-direction: column; gap: 4px; }
.drivers-mlist { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 272px), 1fr)); gap: 8px; align-items: stretch; }
.drivers-mrow { display: flex; flex-direction: column; gap: 10px; padding: 12px; background: var(--c-panel); border: 1px solid var(--c-line); border-radius: var(--r-md); cursor: pointer; min-width: 0; }
.drivers-mrow-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-width: 0; }
.drivers-mrow-top > :first-child { min-width: 0; flex: 1 1 auto; }
.drivers-mrow-top > :last-child:not(:first-child) { flex: none; }
.drivers-mrow .drv-name b, .drivers-mrow .drv-name small, .drivers-mrow .staff-name small { white-space: normal; overflow: visible; max-width: none; }
.drivers-mrow-meta { display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: 13px; color: var(--c-text-2); }
.drivers-mrow-meta > span { white-space: nowrap; max-width: 100%; }
.drivers-mrow-meta > span.is-long { white-space: normal; min-width: 0; }
.drivers-mrow-meta b { color: #fff; font-weight: 600; }
.drivers-mrow-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-height: 44px; margin-top: auto; }
.drivers-mrow-foot > :first-child { flex: none; }
.drivers-more { grid-column: 1 / -1; display: flex; justify-content: center; padding: 6px 0; }
.drivers-mrow-foot .drivers-why { width: auto; max-width: 62%; text-align: right; font-size: 13px; }
/* Update 13: an approach for one of your drivers, and the drivers you hold a claim on */
.drivers-offers { display: flex; flex-direction: column; gap: 12px; }
.drivers-offer { display: grid; grid-template-columns: minmax(0, 0.9fr) minmax(0, 1.1fr); gap: 14px 28px; align-items: start; padding: 16px 18px; border: 1px solid var(--c-line-2); border-left: 4px solid var(--tc); border-radius: var(--r-lg); min-width: 0;
  background: linear-gradient(115deg, color-mix(in srgb, var(--tc) 18%, transparent), transparent 62%), var(--c-panel); }
.drivers-offer > * { min-width: 0; }
.drivers-offer-head { display: flex; flex-direction: column; gap: 8px; }
.drivers-offer-head > small { font-family: var(--font-display); font-size: 12px; font-weight: 600; letter-spacing: 0.12em; text-transform: uppercase; color: var(--c-muted); }
.drivers-offer-head > b { font-family: var(--font-display); font-size: 24px; font-weight: 700; line-height: 1.08; text-transform: uppercase; letter-spacing: 0.01em; overflow-wrap: anywhere; text-wrap: balance; }
.drivers-offer-head > span { font-size: 13px; color: var(--c-text-2); }
.drivers-offer > .drivers-actions { grid-column: 1 / -1; }
.drivers-tied-fee { font-size: 13px; color: var(--c-text-2); white-space: nowrap; }
.drivers-tied-fee b { font-family: var(--num); font-size: 16px; color: #fff; font-variant-numeric: tabular-nums; }
.drivers-ties { display: flex; flex-direction: column; gap: 2px; padding-top: 8px; margin-top: -8px; border-top: 1px solid var(--c-line); }
.drivers-ties > span { color: var(--c-muted); font-size: 14px; }
.drivers-ties > p { margin: 0; font-weight: 600; text-align: left; color: var(--c-text); line-height: 1.35; }
.drivers-ties-top { border-top: 0; margin-top: 0; padding: 0 0 8px; border-bottom: 1px solid var(--c-line); margin-bottom: -8px; }
.drivers-claim { font-size: 13px; line-height: 1.35; color: var(--c-text-2); padding: 8px 10px; border-radius: var(--r-md); background: rgba(90, 169, 255, 0.08); border-left: 3px solid var(--c-info); }
.drivers-callup { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.drivers-callup > * { min-width: 0; }

/* one person card, by its own width */
@container pcard (min-width: 520px) {
  .drivers-body { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px 28px; align-items: start; }
  .drivers-foot .btn { flex: 0 1 auto; min-width: 150px; }
}
@container pcard (max-width: 359px) {
  .drivers-hero { grid-template-columns: auto minmax(0, 1fr); gap: 8px 12px; padding: 16px 14px 14px 18px; }
  .drivers-hero > .avatar { width: 64px !important; height: 64px !important; font-size: 26px !important; }
  .drivers-id { grid-row: 1 / span 2; align-self: center; }
  .drivers-ovr { grid-column: 1; grid-row: 2; }
  .drivers-ovr small { display: none; }
  .drivers-ovr .rating { min-width: 46px; height: 32px; font-size: 21px; }
  .drivers-last { font-size: clamp(22px, 8.4cqi, 28px); }
  .drivers-num { right: 10px; font-size: 96px; bottom: -20px; }
  .drivers-career { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .drivers-body { padding: 14px; }
  .drivers-foot { padding: 12px 14px; }
}
/* the page column or the dialog */
@container content (max-width: 1039px) { .hide-people-lg { display: none; } }
@container content (max-width: 899px) {
  .drivers-cards { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .drivers-cards > :nth-child(3):last-child { grid-column: 1 / -1; }
  .drivers-filters { grid-template-columns: repeat(6, minmax(0, 1fr)); }
  .drivers-filters > :nth-child(-n + 2) { grid-column: span 3; }
  .drivers-filters > :nth-child(n + 3) { grid-column: span 2; }
}
@container content (max-width: 679px) {
  .drivers-talk { grid-template-columns: minmax(0, 1fr); gap: 16px; }
  .drivers-offer { grid-template-columns: minmax(0, 1fr); }
}
@container content (max-width: 599px) {
  .drivers-cards, .drivers-plan { grid-template-columns: minmax(0, 1fr); }
  .drivers-cards > :nth-child(3):last-child { grid-column: auto; }
  .drivers-filters { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .drivers-filters > :nth-child(-n + 2), .drivers-filters > :nth-child(5) { grid-column: 1 / -1; }
  .drivers-filters > :nth-child(n + 3):not(:nth-child(5)) { grid-column: auto; }
  .drivers-seat { white-space: normal; } .drivers-seat b, .drivers-seat small { overflow-wrap: anywhere; } .drivers-seat small > span { white-space: nowrap; }
}
@container content (max-width: 359px) {
  .drivers-paddock .tbadge-name { display: none; }
  .drivers-paddock .tbl th, .drivers-paddock .tbl td { padding-left: 6px; padding-right: 6px; }
}
`;
export function peopleStyles() {
  if (typeof document === 'undefined' || document.getElementById('drivers-style')) return;
  document.head.append(h('style', { id: 'drivers-style' }, CSS));
}

// ---------------------------------------------------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------------------------------------------------
export const STATUS_NAME = { 1: 'Lead driver', 0: 'Equal status', 2: 'Number two' };
export const seasons = (n) => `${n} ${n === 1 ? 'season' : 'seasons'}`;
export const moraleWord = (m) => (m >= 82 ? 'Delighted' : m >= 66 ? 'Happy' : m >= 50 ? 'Settled' : m >= 36 ? 'Unhappy' : 'Wants out');
export const moraleTone = (m) => (m >= 66 ? 'pos' : m >= 50 ? null : m >= 36 ? 'warn' : 'neg');
const intColor = (v) => (v >= 60 ? 'var(--c-pos)' : v >= 35 ? 'var(--c-warn)' : 'var(--c-neg)');
const signed = (v) => (v > 0 ? `+${v}` : `${v}`);
const safe = (fn, fb = null) => { try { const v = fn(); return v == null ? fb : v; } catch (e) { return fb; } };
const teamColor = (teamId) => (teamId ? teamInfo(teamId).color : '#5a5a6a');
/** Replaces a node's children; arrays are flattened and empty values dropped. */
export function put(node, ...kids) { node.replaceChildren(...kids.flat(4).filter((k) => k != null && k !== false)); return node; }
const reserveFate = (state, res) => `${P.fullName(res)} loses the reserve role. ${res.acad || (res.series && P.age(state, res) <= 23 && (res.stats.starts || 0) <= 2) ? 'He goes back to the academy.' : P.severanceFor(state, res.id) ? `He is released with ${fmtMoney(P.severanceFor(state, res.id))} severance.` : 'He is released.'}`;

/** Text that must stay on one line: a number with its unit, an age, a date. */
export const nb = (...kids) => h('span.people-nb', kids);
/** The width of the shell's content container, the same figure the "content" container queries see. */
export const contentWidth = () => { const m = typeof document !== 'undefined' ? document.querySelector('.main') : null; return m && m.clientWidth ? m.clientWidth : typeof innerWidth === 'number' ? innerWidth : 1280; };
/** Under this much room a market table gives way to a list of cards. */
export const isNarrow = () => contentWidth() < 720;
/** Redraws a market when the content area crosses from table to list or back (a rotated phone, a resized window). */
export function onLayoutFlip(box, draw) {
  if (typeof ResizeObserver !== 'function') return;
  let was = isNarrow();
  new ResizeObserver(() => { const now = isNarrow(); if (now !== was && box.isConnected) { was = now; draw(); } }).observe(box);
}
const rangeText = (r) => (r[0] === r[1] ? `${r[0]}` : `${r[0]}-${r[1]}`);
/** A phone-sized list in place of a wide table: who and the headline figure, a line of facts, then the action. */
export function mobileList(rows, { empty, onRow, who, right, meta, foot }) {
  if (!rows.length) return ui.empty({ title: empty });
  const row = (r) => h('div.drivers-mrow', { onClick: (e) => { if (onRow && !e.target.closest('button')) onRow(r); } },
    h('div.drivers-mrow-top', who(r), right ? right(r) : null), h('div.drivers-mrow-meta', meta(r)), foot ? h('div.drivers-mrow-foot', foot(r)) : null);
  const list = h('div.drivers-mlist'); let n = 0;
  const more = () => { const old = list.querySelector('.drivers-more'); if (old) old.remove(); const next = rows.slice(n, n + 25); n += next.length; list.append(...next.map(row));
    if (n < rows.length) list.append(h('div.drivers-more', ui.btn(`Show ${Math.min(25, rows.length - n)} more`, { onClick: more }))); };
  more();
  return list;
}
/** Where a driver is today, in a few words. */
export function whereText(state, d) {
  if (!d) return '';
  if (d.role === 'race') return `${teamInfo(d.team).short}, race driver`;
  if (d.role === 'reserve') return `${teamInfo(d.team).short}, reserve`;
  if (d.role === 'academy') return `${teamInfo(d.team).short} academy${d.series ? ', ' + d.series : ''}`;
  if (d.role === 'retired') return 'Retired';
  if (d.series && d.series !== 'other') return d.seriesTeam ? `${d.series}, ${d.seriesTeam}` : d.series;
  if (d.seriesTeam) return d.seriesTeam;
  return 'Free agent';
}
/** A rating the scouts know exactly, or the range they can vouch for. */
export function abilityCell(range, { size = 'sm' } = {}) {
  if (!range) return ui.rating(null, { size });
  return range[0] === range[1] ? ui.rating(range[0], { size }) : h('span.drivers-range', { class: size === 'lg' && 'is-lg', title: 'Scouting estimate. A report narrows the range.' }, `${range[0]}-${range[1]}`);
}
export function interestCell(score) {
  return h('span.drivers-int', { title: `Interest ${score} of 100. Talks need 35.` }, h('i', h('b', { style: { width: score + '%', background: intColor(score) } })), h('span', score));
}
/** Portrait, name and a line of context: the head of a dialog. */
export function personHead({ name, sub, color, photo = null, cc = null, rating = null, size = 60 }) {
  return ui.person({ name, sub, cc, color: color || '#3a3a4a', photo, size, cls: 'drivers-head',
    rating: rating == null ? null : Array.isArray(rating) ? abilityCell(rating, { size: 'lg' }) : ui.rating(rating, { size: 'lg' }) });
}
export function driverHead(state, id, sub = null) {
  const i = P.driverInfo(state, id), d = P.D(state, id), v = P.scoutView(state, id);
  return personHead({ name: i.name, sub: sub || `${i.age}, ${whereText(state, d)}`, color: d.team ? teamColor(d.team) : i.helmet.base, photo: i.photo, cc: i.cc, rating: v ? v.overall : i.rating.overall });
}
function interestBlock(talks, label) {
  const rs = talks.reasons.slice().sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
  return h('div.drivers-meter',
    h('div.drivers-meter-top', h('span.section-title', label || 'Interest in your team'), h('b', { style: { color: intColor(talks.interest) } }, talks.interest)),
    ui.bar({ value: talks.interest, max: 100, marker: 35, tone: talks.interest >= 60 ? 'pos' : 'warn' }),
    h('div.drivers-factors', rs.map((r) => h('div', h('span', r.label), h('b', { class: r.value > 0 ? 'tone-pos' : 'tone-neg' }, signed(r.value))))));
}
function termsText(o, withStatus) {
  const bits = [seasons(o.years)];
  if (withStatus) bits.push(STATUS_NAME[o.status || 0].toLowerCase());
  if (o.win || o.podium) bits.push(`${fmtMoney(o.win || 0)} a win, ${fmtMoney(o.podium || 0)} a podium`);
  return bits.join(', ');
}

/**
 * The negotiation dialog, for drivers and staff alike.
 * negotiate(ctx, talks, { kicker, title, name, head, facts: [[k, v]], withStatus, withBonus, maxYears, propose(offer) -> result, finish(api) -> node, end({ dry }) -> result })
 * finish builds the last step once terms are agreed (who makes way, when he starts) and calls api.close() when signed.
 * end is P.endDriverTalks or P.endStaffTalks. Talks that have started end through the buttons only (no close cross, Escape or backdrop),
 * because leaving the table after an offer counts as failed talks; the player is told what it costs before he confirms.
 */
export function negotiate(ctx, talks, o) {
  peopleStyles();
  const ask0 = talks.ask.salary;
  const step = ask0 >= 8e6 ? 250e3 : ask0 >= 3e6 ? 100e3 : ask0 >= 1e6 ? 50e3 : 25e3;
  const snap = (v) => Math.max(step, Math.round(v / step) * step);
  const lo = snap(ask0 * 0.5), hi = snap(ask0 * 1.3);
  const offer = { ...talks.ask, salary: snap(ask0 * 0.85) };
  const log = [];
  const body = h('div.drivers-talk');
  let close = () => {};
  let ending = null;                       // what ending now would cost, while the player is asked to confirm
  const api = { close: () => close(), talks };
  const who = o.name || (o.neutral ? 'They' : 'He');
  const leave = () => {
    const r = o.end ? o.end({ dry: true }) : null; if (!r || !r.failed) { close(); return; }
    ending = r; draw();
    const el = body.querySelector('.drivers-ending'); if (el && el.scrollIntoView) el.scrollIntoView({ block: 'center' });      // the warning and its two buttons stay in view
  };

  function form() {
    const ask = talks.ask;
    const total = h('p.drivers-total');
    const paint = () => { const sum = offer.salary * offer.years + (talks.fee || 0); put(total, 'Commitment ', h('b', fmtMoney(sum)), ` over ${seasons(offer.years)}${talks.fee ? `, release fee of ${fmtMoney(talks.fee)} included` : ''}.`); };
    paint();
    const years = []; for (let y = 1; y <= (o.maxYears || 5); y++) years.push({ value: y, label: String(y) });
    const bonusMax = (v) => Math.max(200e3, Math.ceil((v * 3) / 100e3) * 100e3);
    return h('div.drivers-talk-main',
      talks.note && !log.length ? ui.note(talks.note, 'info') : null,
      h('div.drivers-position', h('span.section-title', `${o.neutral ? 'Their' : 'His'} position, round ${Math.min(talks.round + 1, talks.max)} of ${talks.max}`), h('b', `${fmtMoney(ask.salary)} a year`), h('span', termsText(ask, o.withStatus))),
      o.startControl ? o.startControl(paint) : null,
      log.length ? h('div.drivers-log', log.slice(-2).map((l) => h('p', { class: l.you && 'is-you' }, l.text))) : null,
      ui.slider({ label: 'Salary a year', min: lo, max: hi, step, value: Math.min(hi, Math.max(lo, offer.salary)), format: (v) => fmtMoney(v), onInput: (v) => { offer.salary = v; paint(); } }),
      ui.segmented({ label: 'Seasons', block: true, options: years, value: offer.years, onChange: (v) => { offer.years = v; paint(); } }),
      o.withStatus ? ui.segmented({ label: 'Status in the team', block: true, options: [{ value: 1, label: 'Lead' }, { value: 0, label: 'Equal' }, { value: 2, label: 'Number two' }], value: offer.status || 0, onChange: (v) => { offer.status = v; } }) : null,
      o.withBonus ? h('div.drivers-two',
        ui.slider({ label: 'Win bonus', min: 0, max: bonusMax(ask.win || 100e3), step: 25e3, value: offer.win || 0, format: (v) => fmtMoney(v), onInput: (v) => { offer.win = v; } }),
        ui.slider({ label: 'Podium bonus', min: 0, max: bonusMax(ask.podium || 50e3), step: 25e3, value: offer.podium || 0, format: (v) => fmtMoney(v), onInput: (v) => { offer.podium = v; } })) : null,
      total,
      ending ? h('div.drivers-ending',
        ui.note(ending.n >= 2 ? `End the talks now and they have broken down twice. ${who} will listen again after ${fmtDate(S.addDays(ending.until, -1))}.` : `End the talks now and they have broken down. You can come back once more after ${fmtDate(S.addDays(ending.until, -1))}.`, 'warn'),
        h('div.drivers-actions.actions', ui.btn('End talks', { kind: 'danger', onClick: () => close() }), ui.btn('Keep talking', { onClick: () => { ending = null; draw(); } })))
      : h('div.drivers-actions.actions',
        ui.btn('Make offer', { kind: 'primary', onClick: () => send({ ...offer }) }),
        ui.btn(`Accept ${fmtMoney(ask.salary)}`, { onClick: () => send({ ...ask }), title: 'Agree to these terms as they stand' }),
        talks.last ? ui.btn('End talks', { kind: 'ghost', onClick: leave }) : ui.btn('Not now', { kind: 'ghost', title: 'No offer has been made. Leaving costs nothing.', onClick: leave })));
  }
  function send(terms) {
    const r = o.propose(terms);
    ending = null;
    log.push({ you: true, text: `You offer ${fmtMoney(terms.salary)} a year, ${termsText(terms, o.withStatus)}.` });
    log.push({ text: r.reason });
    if (r.status === 'walked') ctx.changed();
    draw();
  }
  function draw() {
    const side = h('div.drivers-talk-side', o.head, interestBlock(talks, o.interestLabel), o.facts && o.facts.length ? ui.kv(o.facts) : null);
    let main;
    if (talks.status === 'accepted') main = h('div.drivers-talk-main', ui.note(`Agreed: ${fmtMoney(talks.agreed.salary)} a year, ${termsText(talks.agreed, o.withStatus)}.`, 'pos'), o.finish(api),
      o.end ? h('p.muted', { style: { fontSize: '13px' } }, `If you do not sign now, ${who === 'He' ? 'he' : who === 'They' ? 'they' : who} will stand by these terms and will not take less later.`) : null);
    else if (talks.status === 'walked') main = h('div.drivers-talk-main', log.length ? h('div.drivers-log', log.slice(-2).map((l) => h('p', { class: l.you && 'is-you' }, l.text))) : null,
      ui.note(talks.wait || 'The talks are over.', 'warn'), h('div.drivers-actions.actions', ui.btn('Close', { onClick: () => close() })));
    else main = form();
    put(body, side, main);
  }
  draw();
  // every way out passes through here: leaving after an offer is recorded as failed talks, agreed terms left unsigned are held
  const settle = () => { const r = o.end ? o.end() : null; if (r && (r.failed || r.held)) ctx.changed(); ctx.refresh(); };
  close = ctx.modal({ kicker: o.kicker, title: o.title, body, wide: true, dismiss: false, onClose: settle });
  return close;
}

/** Pick which race driver makes way, and what happens to him. Returns { node, value() }. */
function makeWay(state, opts, incoming, { swap = false, onChange = null, start = 'now' } = {}) {
  const t = state.teams[state.teamId], sis = P.sisterOf(state.teamId), sisName = sis ? teamInfo(sis).short : '';
  let pick = (opts.find((x) => x.leaving && P.D(state, x.id)?.retiring) || opts.find((x) => x.leaving) || opts.slice().sort((a, b) => P.D(state, a.id).rating.overall - P.D(state, b.id).rating.overall)[0] || {}).id || null;
  let then = 'reserve';
  const fate = (cur) => (then === 'reserve' && cur.canReserve === false ? 'release' : then);
  const node = h('div.drivers-pick');
  const draw = () => {
    const cur = opts.find((x) => x.id === pick);
    const res = t.reserve && t.reserve !== incoming ? P.D(state, t.reserve) : null;
    put(node,
      h('span.section-title', swap ? `Who goes to ${sisName}` : 'Who makes way'),
      opts.map((x) => { const d = P.D(state, x.id); return h('button.drivers-opt', { type: 'button', class: x.id === pick && 'on', 'aria-pressed': String(x.id === pick), onClick: () => { pick = x.id; draw(); if (onChange) onChange(); } },
        h('span', h('b', x.slot != null ? `Seat ${x.slot + 1} · ${x.name}` : x.name), h('small', x.incoming ? `Signed for ${state.season + 1}. Cancelling costs ${fmtMoney(x.cost)}` : x.leaving ? `${d.retiring ? 'Retires' : 'Leaves'} after ${state.season}. No severance.` : `Contract to ${d.contract.end}, ${fmtMoney(d.contract.salary)} a year`)), ui.rating(d.rating.overall, { size: 'sm' })); }),
      cur && !cur.leaving && !cur.incoming && !swap ? ui.segmented({ label: `What happens to ${P.D(state, cur.id).last}`, block: true, value: fate(cur), onChange: (v) => { then = v; draw(); if (onChange) onChange(); },
        options: [cur.canReserve === false ? null : { value: 'reserve', label: 'Reserve', sub: 'Keeps his contract' },
          cur.canSister ? { value: 'sister', label: sisName, sub: 'Takes the seat there' } : null,
          { value: 'release', label: 'Release', sub: cur.severance ? `${fmtMoney(cur.severance)} severance` : 'Nothing owed' }].filter(Boolean) }) : null,
      cur && !cur.leaving && !cur.incoming && !swap && fate(cur) === 'reserve' && res ? h('p.muted', { style: { fontSize: '13px' } }, start === 'next' ? `${P.fullName(res)} stays in the reserve role until the end of ${state.season}.` : reserveFate(state, res)) : null);
  };
  draw();
  return { node, value: () => { const cur = opts.find((x) => x.id === pick); return { replaces: pick, then: swap ? 'sister' : cur ? fate(cur) : then }; } };
}

function contractStart(state, start, onChange) {
  const reason = P.changeLock(state);
  return ui.segmented({ label: 'Contract starts', value: start, block: true, options: [
    { value: 'now', label: 'Now', sub: `${state.season} season`, disabled: !!reason, title: reason },
    { value: 'next', label: 'Next season', sub: `1 January ${state.season + 1}` },
  ], onChange });
}

// Both negotiations and fixed-price promotions use this same handover preview.
function handoverPicker(state, id, seat, initial, changed = null) {
  const node = h('div.stack'), t = state.teams[state.teamId], d = P.D(state, id);
  let start = initial, way, valid;
  const draw = () => {
    const type = P.dealType(state, id, seat, start);
    const next = start === 'next', reason = P.changeLock(state);
    const options = seat === 'race' && type.ok ? P.seatOptions(state, { team: state.teamId, id, start }) : [];
    way = options.length ? makeWay(state, options, id, { start }) : null;
    valid = type.ok && (seat === 'reserve' || !!way);
    const res = seat === 'reserve' && t.reserve && P.D(state, t.reserve);
    put(node,
      contractStart(state, start, (v) => { start = v; draw(); }),
      reason ? ui.note(reason, 'info') : null,
      !valid ? ui.note(type.reason || 'Both seats are promised. Cancel a deal in the next line-up to free a seat.', 'warn') : null,
      valid && next ? ui.note(`The current line-up and contracts stay in place through ${state.season}. ${d.last} takes over in ${state.season + 1}.`, 'info') : null,
      way?.node, valid && res ? h('p.muted', next ? `Takes over from ${P.fullName(res)} next season.` : reserveFate(state, res)) : null,
      valid && type.fee ? h('p.muted', `${fmtMoney(type.fee)} ${type.right ? 'call-up' : 'release'} fee to ${teamInfo(type.from).short}, payable on signature.`) : null);
    if (changed) changed(type, valid, start);
  };
  draw();
  return { node, valid: () => valid, value: () => ({ start, ...(way ? way.value() : {}) }) };
}

/** Opens talks with a driver for a race or reserve seat and runs the dialog through to the signature. */
export function driverTalks(ctx, id, seat = 'race') {
  const { state } = ctx; const d = P.D(state, id);
  const talks = P.openDriverTalks(state, id, { seat });
  if (!talks.ok) { ctx.toast(`${d.last}: ${talks.reason}`, 'warn'); return; }
  const next = state.season + 1, renew = talks.mode === 'renew';
  const startLabel = h('span', talks.start === 'next' ? `${next} season` : 'At once');
  const feeLabel = h('span', talks.fee ? fmtMoney(talks.fee) : 'None');
  const facts = [
    ['Role', seat === 'race' ? 'Race driver' : 'Reserve driver'],
    ['Starts', startLabel],
    d.contract ? ['Current deal', `${fmtMoney(d.contract.salary)} to ${d.contract.end}`] : ['Current deal', 'None'],
    !renew && P.optionOpen(state, d) ? [`${d.contract.option.season} option`, 'No release fee next season'] : null,
    talks.from ? [`${talks.right ? 'Call-up fee' : 'Release fee'} to ${teamInfo(talks.from).short}`, feeLabel] : null,
    !renew && claimText(state, id) ? ['Claim', claimText(state, id)] : null,
    ['Market value', `${fmtMoney(talks.fair)} a year`],
  ].filter(Boolean);
  const setStart = (type, start) => {
    startLabel.textContent = start === 'next' ? `${next} season` : 'At once';
    feeLabel.textContent = type.fee ? fmtMoney(type.fee) : 'None';
    talks.start = start; talks.fee = type.fee || 0;
  };
  negotiate(ctx, talks, {
    kicker: renew ? 'Contract renewal' : seat === 'race' ? 'Race seat' : 'Reserve seat', title: renew ? `Extend ${d.last}` : `Talks with ${P.fullName(d)}`,
    head: driverHead(state, id), facts, withStatus: seat === 'race', withBonus: seat === 'race', maxYears: seat === 'race' ? 5 : 3,
    name: d.last, propose: (offer) => P.proposeDriver(state, talks, offer), end: (opt) => P.endDriverTalks(state, talks, opt),
    startControl: renew ? null : (paint) => contractStart(state, talks.start, (start) => {
      setStart(P.dealType(state, id, seat, start), start);
      paint();
    }),
    finish(api) {
      const sign = () => {
        const r = P.signDriver(state, talks, way ? way.value() : {});
        if (!r.ok) { ctx.toast(r.reason, 'neg'); return; }
        ctx.toast(renew ? `${d.last} extends to ${r.terms.end}.` : r.start === 'next' ? `${d.last} joins for ${next}.` : `${d.last} has signed.`, 'pos');
        ctx.changed(); api.close();
      };
      const confirm = ui.btn(renew ? 'Sign the extension' : `Sign ${d.last}`, { kind: 'primary', icon: 'check', onClick: sign });
      const way = renew ? null : handoverPicker(state, id, seat, talks.start, (type, valid, start) => {
        setStart(type, start);
        confirm.disabled = !valid;
      });
      return h('div.stack', way?.node, h('div.drivers-actions.actions', confirm, ui.btn('Not now', { kind: 'ghost', onClick: () => api.close() })));
    },
  });
}

/** Promotes one of the player's own reserve or academy drivers on the fixed terms of his agreement. */
export function promoteDialog(ctx, id, seat) {
  peopleStyles();
  const { state } = ctx; const d = P.D(state, id);
  const type = P.dealType(state, id, seat);
  if (!type.ok) { ctx.toast(type.reason, 'warn'); return; }
  const terms = P.promotionTerms(state, id, seat);
  const start = seat === 'race' && state.teams[state.teamId].drivers.some((x) => P.D(state, x)?.retiring) ? 'next' : type.start;
  const way = handoverPicker(state, id, seat, start);
  const body = h('div.stack', driverHead(state, id),
    ui.kv([['Salary', `${fmtMoney(terms.salary)} a year`], ['Length', seasons(terms.years)], ['Status', seat === 'reserve' ? 'Reserve driver' : STATUS_NAME[terms.status]]]),
    way.node);
  ctx.modal({ kicker: 'Promotion', title: seat === 'reserve' ? `Make ${d.last} your reserve driver` : `Give ${d.last} a race seat`, body, actions: [{ label: 'Cancel', kind: 'ghost' },
    { label: 'Promote', kind: 'primary', onClick: () => {
      if (!way.valid()) return false;
      const r = P.promoteDriver(state, id, seat, way.value());
      if (!r.ok) { ctx.toast(r.reason, 'neg'); return false; }
      ctx.toast(`${d.last} takes the ${seat} seat ${r.start === 'next' ? 'in ' + (state.season + 1) : 'now'}.`, 'pos');
      ctx.changed(); ctx.refresh(); return true;
    } }] });
}

const COMEBACK_LABEL = { stay: 'Ask to race on', join: 'Ask to race on', return: 'Bring back', extend: 'Add a season' };
/** The label of the comeback action for this driver, or null when he is not stopping, retired or on a final contract. */
export function comebackLabel(state, id) {
  const d = P.D(state, id); if (!d || !(d.role === 'retired' || d.retiring || d.final != null)) return null;
  const info = P.comebackInfo(state, id);
  return { label: COMEBACK_LABEL[info.kind] || (d.role === 'retired' ? 'Bring back' : 'Ask to race on'), ok: info.ok, reason: info.ok ? null : info.reason, kind: info.kind || null };
}
/** Update 15. The manager agrees that his driver retires: nothing is paid, and the game stops asking. -> true when recorded */
export function letRetireNow(ctx, id) {
  const { state } = ctx; const d = P.D(state, id), r = P.letRetire(state, id);
  if (!r.ok) { ctx.toast(r.reason, 'neg'); return false; }
  ctx.toast(`${d.last} retires after ${state.season}.`, 'info'); ctx.changed(); ctx.refresh(); return true;
}
/** One or two final seasons for a driver who is stopping or has stopped (Update 14): length, seat, who makes way, the cost. */
export function comebackDialog(ctx, id) {
  peopleStyles();
  const { state } = ctx; const d = P.D(state, id); if (!d) return;
  let info = P.comebackInfo(state, id);
  if (info.kind === 'return' && info.start === 'next') info = P.comebackInfo(state, id, { start: 'next' });
  if (!info.ok) { ctx.toast(`${d.last}: ${info.reason}`, 'warn'); return; }
  const done = (r, text) => { if (!r.ok) { ctx.toast(r.reason, 'neg'); return false; } ctx.toast(text, 'pos'); ctx.changed(); ctx.refresh(); return true; };
  // his own driver who has announced that he stops: letting him go is the other answer, and neither is pushed
  const choice = P.canLetRetire(state, id).ok;
  if (info.kind === 'extend') {
    const e = info.extend;
    ctx.modal({ kicker: 'Final contract', title: `One more season for ${d.last}`,
      body: h('div.stack', driverHead(state, id),
        ui.kv([['Role', e.seat === 'race' ? 'Race driver' : 'Reserve driver'], ['Salary', `${fmtMoney(e.salary)} a year, as now`], ['Runs to', `End of ${e.end}`], ['Added cost', fmtMoney(e.salary)]]),
        h('p.muted', { style: { fontSize: '13px' } }, `This is his second and last final season. He retires for good after ${e.end}.`)),
      actions: [{ label: 'Cancel', kind: 'ghost' }, choice ? { label: 'Let him retire', onClick: () => letRetireNow(ctx, id) } : null,
        { label: 'Add the season', kind: choice ? 'secondary' : 'primary', onClick: () => done(P.extendComeback(state, id), `${d.last} stays to the end of ${e.end}.`) }].filter(Boolean) });
    return;
  }
  const seatsOpen = ['race', 'reserve'].filter((k) => info.seats[k]);
  let years = info.years[0], seat = seatsOpen.find((k) => info.seats[k].ok) || seatsOpen[0];
  let ways = {};
  const box = h('div.stack'), sum = h('div.stack');
  const way = () => { const s = info.seats[seat]; if (!s.pick) return null; if (!ways[seat]) ways[seat] = makeWay(state, s.options, id, { onChange: total, start: info.start }); return ways[seat]; };
  function total() {
    const s = info.seats[seat], w = way(), v = w ? w.value() : {}, o = w ? s.options.find((x) => x.id === v.replaces) : null;
    const extra = !o ? 0 : o.incoming ? o.cost : v.then === 'release' ? o.severance || 0 : 0;
    const pay = s.salary * years, end = info.first + years - 1;
    const res = seat === 'reserve' && s.out ? P.D(state, s.out) : null;
    put(sum,
      ui.kv([
        ['Salary', `${fmtMoney(s.salary)} a year`],
        ['Runs', years === 1 ? `${info.first} season` : `${info.first} and ${end}`],
        ['Starts', info.start === 'next' ? `${info.first} season` : 'At once'],
        info.rust ? ['Rating on return', `${Math.round(info.overall)}, ${info.rust} lower after ${seasons(info.first - (d.retired == null ? info.first : d.retired) - 1)} away`] : null,
        extra ? [o.incoming ? `Cancel ${P.D(state, o.id).last}` : `Severance, ${P.D(state, o.id).last}`, fmtMoney(extra)] : null,
        ['Total cost', h('b', extra ? `${fmtMoney(pay + extra)}` : fmtMoney(pay))],
      ].filter(Boolean)),
      res ? h('p.muted', { style: { fontSize: '13px' } }, info.start === 'next' ? `He takes over from ${P.fullName(res)} at the end of the season.` : reserveFate(state, res)) : null,
      !s.ok && s.reason ? ui.note(s.reason, 'warn') : null,
      h('p.muted', { style: { fontSize: '13px' } }, `${years === 1 ? `A final season. You can add a second one during ${info.first}.` : 'Two final seasons is the most.'} He retires for good when the contract ends.`));
  }
  const draw = () => {
    const w = way();
    put(box, driverHead(state, id, d.role === 'retired' ? `${info.age}, retired${d.retired ? ` after ${d.retired}` : ''}` : null),
      info.kind === 'return' ? contractStart(state, info.start, (start) => {
        const changed = P.comebackInfo(state, id, { start });
        if (!changed.ok) { ctx.toast(changed.reason, 'warn'); draw(); return; }
        info = changed; ways = {};
        if (!info.years.includes(years)) years = info.years[0];
        draw();
      }) : null,
      info.years.length > 1 ? ui.segmented({ label: 'Length', block: true, value: years, onChange: (v) => { years = +v; draw(); },
        options: info.years.map((y) => ({ value: y, label: seasons(y), sub: `To the end of ${info.first + y - 1}` })) }) : null,
      seatsOpen.length > 1 ? ui.segmented({ label: 'Seat', block: true, value: seat, onChange: (v) => { seat = v; draw(); },
        options: seatsOpen.map((k) => ({ value: k, label: k === 'race' ? 'Race seat' : 'Reserve', sub: `${fmtMoney(info.seats[k].salary)} a year` })) }) : null,
      w ? w.node : null, sum);
    total();
  };
  draw();
  ctx.modal({ kicker: 'Final seasons', title: info.kind === 'return' ? `Bring back ${d.last}` : `Ask ${d.last} to race on`, body: box, actions: [{ label: 'Cancel', kind: 'ghost' },
    choice ? { label: 'Let him retire', onClick: () => letRetireNow(ctx, id) } : null,
    { label: info.kind === 'return' ? `Sign ${d.last}` : choice ? 'Race on' : 'Agree', kind: choice ? 'secondary' : 'primary', onClick: () => {
      const s = info.seats[seat]; if (!s.ok) { ctx.toast(s.reason || 'That seat is not open.', 'warn'); return false; }
      const w = way();
      return done(P.comebackDriver(state, id, { years, seat, start: info.start, ...(w ? w.value() : {}) }),
        info.kind === 'stay' ? `${d.last} races on to the end of ${info.first + years - 1}.` : info.start === 'next' ? `${d.last} joins for ${info.first}.` : `${d.last} is back.`);
    } }].filter(Boolean) });
}

/** Who can take a driver away from the team he is with, in a sentence. Null when nobody can (or when it is the player himself). */
export function claimText(state, id, { mine = false } = {}) {
  const c = safe(() => P.claimOn(state, id)); if (!c || c.signed || c.team === state.teamId) return null;
  const team = teamInfo(c.team).short;
  if (c.fee) return `${team} can call him up for ${c.season}, release fee ${fmtMoney(c.fee)}.`;
  if (c.right === 'sister' || P.sisterOf(c.team) === (P.D(state, id) || {}).team) return `${team} can call him up for ${c.season}. No fee is paid inside the Red Bull group.`;
  return `${team} can call him up for ${c.season}. No fee is due, because his contract ${mine ? 'with you ' : ''}ends with the season.`;
}

/** Calls up a driver the player holds a claim on. Fee, terms and the effect on both teams are on screen before he confirms. */
export function callUpDialog(ctx, id) {
  peopleStyles();
  const { state } = ctx; const d = P.D(state, id); if (!d) return;
  const Y = state.season, from = d.team, fromName = from ? teamInfo(from).short : '';
  const tie = safe(() => P.tieText(state, id));
  let start = null, way = null, wayFor = null, close = () => {};
  const body = h('div.drivers-callup');
  const draw = () => {
    const info = P.callUpInfo(state, id, state.teamId, { start });
    start = info.start || null;
    const swap = start === 'swap', now = start === 'now', family = info.right === 'sister' || P.sisterOf(state.teamId) === from;
    if (info.options && info.options.length) { if (wayFor !== start) { way = makeWay(state, info.options, id, { swap, start }); wayFor = start; } } else { way = null; wayFor = null; }
    const startOpts = (info.starts || []).map((v) => (v === 'now' ? { value: 'now', label: 'Now', sub: 'Takes the empty seat' } : v === 'next' ? { value: 'next', label: `${Y + 1} season`, sub: 'Sees this one out' } : { value: 'swap', label: 'Swap now', sub: 'For one of your drivers' }));
    const sIn = info.seat && info.seat.standIn ? P.D(state, info.seat.standIn) : null, cover = info.standIn ? P.D(state, info.standIn) : null;
    const effect = !info.terms ? null
      : swap ? `${P.fullName(d)} and the driver you pick change places today, each on his own contract. No fee is paid inside the Red Bull group. One swap a season.`
        : now ? `He takes ${sIn ? `over from ${P.fullName(sIn)}, ${sIn.contract.standIn ? 'whose stand-in deal ends' : info.seat.then === 'reserve' ? 'who goes back to the reserve role' : 'who is released'}` : 'the empty seat'} today.${d.role === 'race' ? ` ${fromName} ${cover ? `put ${P.fullName(cover)} in his car` : 'bring in a stand-in'} for the next race${info.fee ? ` and receive ${fmtMoney(info.fee)}` : ''}.` : info.fee ? ` ${fromName} receive ${fmtMoney(info.fee)}.` : ''}`
          : `${d.role === 'race' ? `${fromName} keep him until the end of ${Y}` : `He stays with ${fromName} until the end of ${Y}`}${info.fee ? ` and receive ${fmtMoney(info.fee)} today` : family ? '. No fee is paid inside the Red Bull group' : '. No fee is due, because his contract ends with the season'}.${d.role === 'race' ? ` Their seat goes on the market for ${Y + 1}.` : ''}`;
    const go = () => {
      const r = P.callUp(state, id, { start, ...(way ? way.value() : {}) });
      if (!r.ok) { ctx.toast(r.reason, 'neg'); return; }
      ctx.toast(swap ? `${d.last} is in your car.` : now ? `${d.last} has joined the team.` : `${d.last} joins for ${Y + 1}.`, 'pos');
      ctx.changed(); close(); ctx.refresh();
    };
    put(body,
      driverHead(state, id),
      startOpts.length > 1 ? ui.segmented({ label: 'When', block: true, options: startOpts, value: start, onChange: (v) => { start = v; draw(); } }) : null,
      h('div.drivers-ties.drivers-ties-top', h('span', 'Your claim'), h('p', info.right === 'sister' ? `${fromName} is your sister team` : tie ? tie.text : 'Tied to your team')),
      ui.kv([
        info.terms ? ['Starts', swap || now ? 'At once' : `${Y + 1} season`] : null,
        info.terms ? [`Call-up fee to ${fromName}`, info.fee ? fmtMoney(info.fee) : 'None'] : null,
        info.terms ? ['Salary', nb(`${fmtMoney(info.terms.salary)} a year`)] : null,
        info.terms ? ['Contract', swap ? nb(`His own, to ${info.terms.end}`) : nb(`${seasons(info.terms.years)}, to ${info.terms.end}`)] : null,
      ].filter(Boolean)),
      info.ok && way ? way.node : null,
      info.ok && effect ? ui.note(effect, 'info') : null,
      info.ok ? null : ui.note(info.reason, 'warn'),
      h('div.drivers-actions.actions',
        ui.btn(swap ? 'Swap drivers' : info.fee ? `Call up, pay ${fmtMoney(info.fee)}` : 'Call up', { kind: 'primary', icon: 'check', disabled: !info.ok, title: info.ok ? null : info.reason, onClick: go }),
        ui.btn('Cancel', { kind: 'ghost', onClick: () => close() })));
  };
  draw();
  close = ctx.modal({ kicker: 'Call-up', title: `Call up ${P.fullName(d)}`, body });
}

/** Answers a rival's approach for one of the player's drivers, with the effect of each choice stated first. */
function answerOffer(ctx, o, choice) {
  const { state } = ctx; const d = P.D(state, o.driver), Y = state.season;
  const text = choice === 'accept' ? `${o.teamName} pay ${fmtMoney(o.fee)} today. ${P.fullName(d)} sees out ${Y} with you and joins them for ${o.season}. His seat is open for ${o.season}.`
    : choice === 'match' ? `His salary rises from ${fmtMoney(o.now)} to ${fmtMoney(o.match)} a year for the rest of his contract to ${o.contractEnd}. He stays, and ${o.teamName} do not come back this year.`
      : `${P.fullName(d)} stays on his current terms. He wanted the move and takes it badly: his morale falls by 12. ${o.teamName} do not come back this year.`;
  ctx.ask({ title: choice === 'accept' ? `Sell ${d.last} to ${o.teamName}` : choice === 'match' ? `Match the offer for ${d.last}` : `Refuse ${o.teamName}`, danger: choice === 'refuse',
    yes: choice === 'accept' ? `Accept ${fmtMoney(o.fee)}` : choice === 'match' ? `Pay ${fmtMoney(o.match)} a year` : 'Refuse', text })
    .then((yes) => {
      if (!yes) return;
      const r = P.answerOffer(state, o.driver, choice);
      if (!r.ok) ctx.toast(r.reason, 'neg');
      else ctx.toast(choice === 'accept' ? `${d.last} joins ${o.teamName} for ${o.season}.` : choice === 'match' ? `${d.last} stays on ${fmtMoney(r.salary)} a year.` : `${d.last} stays.`, choice === 'refuse' ? 'info' : 'pos');
      ctx.changed(); ctx.refresh();
    });
}
function offerCard(ctx, o) {
  const d = P.D(ctx.state, o.driver);
  return h('article.drivers-offer', { style: { '--tc': teamColor(o.team) }, dataset: { offer: o.driver } },
    h('div.drivers-offer-head',
      h('small', `Approach, answer by ${fmtDate(o.until)}`),
      h('b', `${o.teamName} want ${d.last} for ${o.season}`),
      h('span', `His release fee is ${fmtMoney(o.clause)}. They offer less, so he leaves only if you agree.`)),
    ui.kv([
      ['They pay you', fmtMoney(o.fee)],
      ['His deal with you', nb(`${fmtMoney(o.now)} a year to ${o.contractEnd}`)],
      ['Their offer to him', nb(`${fmtMoney(o.salary)} a year to ${o.end}`)],
      ['To keep him happy', nb(`Match at ${fmtMoney(o.match)} a year`)],
    ], { dense: true }),
    h('div.drivers-actions.actions',
      ui.btn(`Accept ${fmtMoney(o.fee)}`, { kind: 'primary', onClick: () => answerOffer(ctx, o, 'accept') }),
      ui.btn('Match his terms', { onClick: () => answerOffer(ctx, o, 'match') }),
      ui.btn('Refuse', { kind: 'danger', onClick: () => answerOffer(ctx, o, 'refuse') })));
}
/** Drivers at other teams that the player's team holds a tie to. */
function tiedCard(ctx) {
  const { state } = ctx; const rows = safe(() => P.tiedDrivers(state, state.teamId), []);
  if (!rows.length) return null;
  const list = mobileList(rows.map((r) => ({ ...r, d: P.D(state, r.id), tie: safe(() => P.tieText(state, r.id)) })), {
    empty: '', onRow: (r) => driverProfile(ctx, r.id),
    who: (r) => h('span.drivers-who', ui.driver(r.id, { size: 36, sub: whereText(state, r.d) })), right: (r) => abilityCell(P.scoutView(state, r.id).overall, { size: 'md' }),
    meta: (r) => [h('span', ui.flag(r.d.cc, { size: 12 }), ` Age ${P.age(state, r.d)}`),
      h('span.is-long', r.kind === 'sister' ? `${teamInfo(r.team).short} is your sister team` : r.tie ? r.tie.text : 'Tied to your team'),
      r.d.contract && r.d.team ? h('span', 'Contract to ', h('b', r.d.next && r.d.next.team === r.d.team ? Math.max(r.d.contract.end, r.d.next.end || 0) : r.d.contract.end)) : null],
    foot: (r) => (!r.right ? [h('span.drivers-tied-fee', 'Partner tie'), h('span.drivers-why', 'No call-up right. Talk to him as to any driver.')]
      : r.d.next && r.d.next.team === state.teamId ? [h('span.drivers-tied-fee', 'Called up'), ui.pill(`Joins you in ${state.season + 1}`, 'pos')]
        : r.info.terms ? [h('span.drivers-tied-fee', 'Fee ', h('b', r.info.fee ? fmtMoney(r.info.fee) : 'none')),
          ui.btn('Call up', { size: 'sm', kind: r.info.ok ? 'primary' : 'secondary', onClick: () => callUpDialog(ctx, r.id) })]
          : [h('span.drivers-tied-fee', 'Call-up right'), h('span.drivers-why', r.info.reason || 'Not available now.')]) });
  const claims = rows.some((r) => r.right);
  return ui.card({ title: 'Tied to your team', sub: claims ? 'Drivers elsewhere that you hold a claim on. A call-up costs less than a release fee and his team cannot refuse it.'
    : 'Drivers elsewhere who are backed by one of your partners. That makes them easier to talk to, and nothing more.' }, list);
}

export function profileLink(ctx, id, children) {
  peopleStyles();
  const d = P.D(ctx.state, id);
  if (!d) return children || null;
  return h('button.driver-profile-link', { type: 'button', 'aria-label': `${P.fullName(d)}, driver profile`, title: 'View race stats and affiliations',
    onKeydown: (e) => e.stopPropagation(), onClick: (e) => { e.stopPropagation(); driverProfile(ctx, id); } }, children || P.fullName(d));
}

function recordPanel(state, d) {
  const { career: all, current: s, races, history } = P.driverRecord(state, d.id);
  const numbers = (items) => h('div.drivers-record', items.map(([label, value]) => h('div', h('b', value ?? 0), h('small', label))));
  return [
    h('div.drivers-block', h('span.section-title', 'Formula 1 career'),
      numbers([['Starts', all.starts], ['Wins', all.wins], ['Podiums', all.podiums], ['Poles', all.poles], ['Titles', all.titles]])),
    h('div.drivers-block', h('span.section-title', `${state.season} season`, s.position ? h('em', `P${s.position} · ${s.points} pts`) : null),
      !races.length && !s.starts && !s.points && !s.poles ? h('small.muted', 'No Grand Prix starts this season.') :
      numbers([['Starts', s.starts], ['Wins', s.wins], ['Podiums', s.podiums], ['Poles', s.poles], ['Best', s.best ? `P${s.best}` : '-'], ['DNFs', s.dnfs], ['Fastest laps', s.fastest], ['Points', s.points]])),
    races.length ? h('details.drivers-history', h('summary', `Grand Prix results (${races.length})`),
      races.map((r) => h('div', h('span', `R${r.round} · ${r.name || 'Grand Prix'}`), h('b', `${r.grid ? 'P' + r.grid + ' to ' : ''}${r.status === 'FIN' ? 'P' + r.position : r.status} · ${r.points} pts`)))) : null,
    history.length ? h('details.drivers-history', h('summary', 'Previous championships'),
      history.map((r) => h('div', h('span', `${r.season} · P${r.position}`), h('b', `${r.points} pts · ${r.wins} ${r.wins === 1 ? 'win' : 'wins'}`)))) : null,
  ];
}

function affiliationPanel(state, d) {
  const list = P.driverAffiliations(state, d.id);
  const labels = { academy: 'academy', graduate: 'programme graduate', loan: 'loan', reserve: 'reserve programme', manufacturer: 'manufacturer partner', management: 'management', customer: 'customer-team link' };
  const period = (r) => {
    if (r.current) return r.since ? `Current · since ${r.since}` : 'Current';
    if (r.until) return r.since && r.since !== r.until ? `${r.since} to ${r.until}` : r.since ? String(r.until) : `Until ${r.until}`;
    return r.since ? `Recorded from ${r.since}` : 'On record';
  };
  return h('div.drivers-block', h('span.section-title', 'Programmes & affiliations'),
    h('div.drivers-history',
      d.series && d.role !== 'race' ? h('div', h('b', [d.series === 'other' ? 'Other series' : d.series, d.seriesTeam].filter(Boolean).join(' · ')), h('small', `${state.season} programme`)) : null,
      list.length ? list.map((r) => h('div', h('span', `${teamInfo(r.team).short} ${labels[r.kind] || r.kind}`), h('small', { class: r.current && 'tone-pos' }, period(r)))) : h('small', 'No academy or team links on record.')));
}

/** Everything known about one driver, with the ways to approach him. */
export function driverProfile(ctx, id) {
  peopleStyles();
  const { state } = ctx; const d = P.D(state, id); if (!d) return;
  const i = P.driverInfo(state, id), v = P.scoutView(state, id), sl = P.superLicence(state, id), mine = d.team === state.teamId;
  const race = P.driverInterest(state, id, state.teamId, 'race'), res = P.driverInterest(state, id, state.teamId, 'reserve');
  const raceDeal = P.dealType(state, id, 'race'), resDeal = P.dealType(state, id, 'reserve'), jr = P.juniorDeal(state, id);
  const claim = claimText(state, id, { mine }), right = !mine && safe(() => P.callRight(state, d, state.teamId));
  const cu = right ? safe(() => P.callUpInfo(state, id)) : null, cuOpen = !!(cu && cu.terms);
  const exact = v.overall[0] === v.overall[1];
  const cb = comebackLabel(state, id);      // retired, retiring or on a final contract: one action, and he always says yes
  const agreed = P.retireAgreed(state, d), choice = P.canLetRetire(state, id).ok;      // Update 15: his own retiring driver may simply be let go
  const body = h('div.drivers-talk',
    h('div.drivers-talk-side', driverHead(state, id),
      exact ? attrBars(i.rating, teamColor(d.team)) : ui.note(`Your scouts put his ability between ${v.overall[0]} and ${v.overall[1]}. Send a scout from the Academy screen to learn more.`, 'info'),
      ui.kv([
        ['Potential', v.potential[0] === v.potential[1] ? `${v.potential[0]}` : `${v.potential[0]} to ${v.potential[1]}`],
        d.born ? ['Born', `${d.born.length > 4 ? fmtDate(d.born) : d.born} (${i.age})`] : null,
        d.contract ? ['Contract', d.contract.salary > 0 ? h('span', nb(`${fmtMoney(d.contract.salary)} a year`), ' ', nb(`to ${d.contract.end}${d.contract.est ? ' (estimate)' : ''}`)) : nb(`${d.role === 'academy' ? 'Academy agreement' : 'Agreement'} to ${d.contract.end}`)] : ['Contract', 'None'],
        d.next ? [`${state.season + 1}`, `${teamInfo(d.next.team).short} · ${d.next.seat === 'race' ? 'Race seat' : 'Reserve'} to ${d.next.end}`] : null,
        P.optionOpen(state, d) ? [`${d.contract.option.season} option`, d.team === state.teamId ? 'His choice, he means to stay' : 'His choice, no release fee'] : null,
        ['Super licence', sl.held ? 'Held' : d.role === 'retired' && (d.stats.starts || 0) > 0 ? 'Renewed on return' : `${sl.points} of ${sl.need} points`],
      ].filter(Boolean)),
      claim ? h('p.drivers-claim', claim) : null),
    h('div.drivers-talk-main',
      recordPanel(state, d), affiliationPanel(state, d),
      (d.res || []).length ? h('div.drivers-block', h('span.section-title', 'Other championships'), resultsRow(d.res)) : null,
      mine || cb ? null : h('div.drivers-block', h('span.section-title', h('span', 'A race seat with you'), h('em', { style: { color: intColor(race.score) } }, `Interest ${race.score}`)),
        h('div.drivers-factors', race.reasons.map((r) => h('div', h('span', r.label), h('b', { class: r.value > 0 ? 'tone-pos' : 'tone-neg' }, signed(r.value)))))),
      !mine && (raceDeal.wait || resDeal.wait) ? ui.note((raceDeal.wait || resDeal.wait).line, 'warn') : null,
      right && !cuOpen && cu && cu.reason && !(raceDeal.wait || resDeal.wait) ? ui.note(`You hold a claim on him. ${cu.reason}`, 'info') : null,
      agreed ? ui.note(`Retires after ${state.season}. Agreed.`, 'info')
        : cb ? ui.note(cb.ok ? (choice ? (cb.kind === 'extend' ? `His final contract ends after ${state.season}. Let him retire, or add one last season.` : 'He has announced his retirement. Let him retire, or ask him for one or two final seasons.')
          : cb.kind === 'extend' ? `His final contract runs to ${d.final}. You can add one last season.` : `${d.role === 'retired' ? 'He has retired' : 'He has announced his retirement'}. He will drive one or two final seasons for you if you ask.`) : cb.reason, cb.ok ? 'info' : 'warn') : null));
  // the actions sit in the footer of the sheet, so they are in view however long the profile is; the main one is last (right)
  const go = (fn) => (shut) => { shut(); fn(); return false; };
  const actions = agreed ? [{ label: 'Change', kind: 'ghost', title: 'Open the choice again.', onClick: go(() => { const r = P.undoLetRetire(state, id); if (r.ok) { ctx.changed(); ctx.refresh(); } driverProfile(ctx, id); }) }]
    : cb ? [choice ? { label: 'Let him retire', onClick: go(() => letRetireNow(ctx, id)) } : null,
      { label: cb.label, kind: choice ? 'secondary' : 'primary', disabled: !cb.ok, title: cb.reason, onClick: go(() => comebackDialog(ctx, id)) }].filter(Boolean) : mine ? [
      d.role === 'academy' && resDeal.ok ? { label: 'Make reserve', onClick: go(() => promoteDialog(ctx, id, 'reserve')) } : null,
      d.role !== 'race' ? { label: 'Race seat', kind: 'primary', disabled: !raceDeal.ok, title: raceDeal.reason, onClick: go(() => promoteDialog(ctx, id, 'race')) } : null,
    ].filter(Boolean) : [
    jr.ok ? { label: `Sign to academy, ${fmtMoney(jr.fee)}`, onClick: go(() => signJuniorFlow(ctx, id)) } : null,
    d.role !== 'race' ? { label: 'Reserve talks', disabled: !resDeal.ok || !res.willing, title: !resDeal.ok ? resDeal.reason : !res.willing ? 'He is not interested in a reserve role with you.' : null, onClick: go(() => driverTalks(ctx, id, 'reserve')) } : null,
    { label: 'Race seat talks', kind: right ? 'secondary' : 'primary', disabled: !raceDeal.ok || !race.willing, title: !raceDeal.ok ? raceDeal.reason : !race.willing ? 'He is not interested in a race seat with you.' : null, onClick: go(() => driverTalks(ctx, id, 'race')) },
    right ? { label: 'Call up', kind: 'primary', disabled: !cuOpen, title: cuOpen ? null : (cu && cu.reason) || null, onClick: go(() => callUpDialog(ctx, id)) } : null,
  ].filter(Boolean);
  ctx.modal({ kicker: d.role === 'retired' ? 'Retired' : d.team ? teamInfo(d.team).short : 'Free agent', title: 'Driver profile', body, wide: true, actions });
}
/** Confirms and completes an academy signing. */
export function signJuniorFlow(ctx, id) {
  const { state } = ctx; const d = P.D(state, id), deal = P.juniorDeal(state, id);
  if (!deal.ok) { ctx.toast(deal.reason, 'warn'); return; }
  const prog = P.programmeFor(state, { ...d, role: 'academy', team: state.teamId });
  // The fee is paid on the day, outside the cost cap: without the cash the button is off and the dialog says why.
  const can = S.chargeCheck(state, state.teamId, deal.fee, { capped: false }).ok;
  ctx.modal({ title: `Sign ${P.fullName(d)} to your academy`,
    body: [h('p', `${deal.kind === 'buyout' ? `${teamInfo(deal.from).name} release him for ${fmtMoney(deal.fee)}.` : `The signing fee is ${fmtMoney(deal.fee)}.`} The agreement runs to ${state.season + 2} and gives you first call on him for a Formula 1 seat.${prog ? ` You fund his racing, about ${fmtMoney(prog.cost)} for a season in ${prog.series}.` : ''}`),
      can ? null : ui.note(`You cannot afford the ${fmtMoney(deal.fee)} fee today. You have ${fmtMoney(Math.max(0, state.teams[state.teamId].finance.cash))}.`, 'warn')],
    actions: [{ label: 'Cancel', kind: 'ghost' }, { label: `Sign for ${fmtMoney(deal.fee)}`, kind: 'primary', disabled: !can, title: can ? null : 'Not enough cash for the fee.',
      onClick: () => { const r = P.signJunior(state, id); if (!r.ok) { ctx.toast(r.reason, 'neg'); return; } ctx.toast(`${d.last} joins your academy.`, 'pos'); ctx.changed(); ctx.refresh(); } }] });
}

export function attrBars(r, color) {
  const rows = [['Pace', r.pace], ['Racecraft', r.racecraft], ['Consistency', r.consistency], ['Tyre care', r.tyre], ['Wet weather', r.wet]];
  return h('div.drivers-attrs', { style: { '--tc-r': color || null } }, rows.map(([k, v]) => h('div.drivers-attr', h('span', k), h('i', h('b', { style: { width: Math.max(0, Math.min(100, (v - 40) / 0.6)) + '%' } })), h('span', Math.round(v)))));
}
function career(s) {
  return h('div.drivers-career', [['Starts', s.starts], ['Wins', s.wins], ['Podiums', s.podiums], ['Titles', s.titles]].map(([k, v]) => h('div', h('b', v || 0), h('small', k))));
}
export function resultsRow(res) {
  return h('div.drivers-results', (res || []).map((r) => h('span', `${r.y} ${r.s} `, h('b', `P${r.p}`))));
}

// ---------------------------------------------------------------------------------------------------------------------
// The screen
// ---------------------------------------------------------------------------------------------------------------------
let tab = 'lineup';
const mk = { seat: 'race', q: '', kind: 'all', maxAge: 0, willing: false };
let lastParams = '';

function nextNote(state, d) {
  const Y = state.season, c = d.contract;
  if (c && c.standIn) return ui.pill('Stand-in deal', 'warn');
  if (d.retiring) {
    if (P.retireAgreed(state, d)) return ui.pill(`Retires after ${Y}. Agreed.`, 'neutral');
    return ui.pill('Retires after this season', d.role === 'race' && safe(() => P.seatPlan(state, d.team).open, 0) > 0 ? 'warn' : 'info');
  }
  if (d.final != null && !(d.next && d.next.team !== d.team)) return ui.pill(`Final contract to ${d.final}`, 'info');
  if (d.next && d.next.team !== d.team) return ui.pill(`Joins ${teamInfo(d.next.team).short} in ${Y + 1}`, 'neg');
  if (d.next && d.next.seat !== c.seat) return ui.pill(`${d.next.seat === 'race' ? 'Race seat' : 'Reserve'} in ${Y + 1}`, 'info');
  if (d.next) return ui.pill(`Extended to ${d.next.end}`, 'pos');
  if (d.wantsOut === Y) return ui.pill('Has asked to leave', 'warn');
  if (c && c.end <= Y) return ui.pill(`Out of contract after ${Y}`, 'warn');
  return null;
}

function driverCard(ctx, id, slot) {
  const { state } = ctx; const d = P.D(state, id), i = P.driverInfo(state, id), t = state.teams[state.teamId], c = d.contract;
  const color = teamColor(state.teamId), race = d.role === 'race';
  const mb = P.moraleBreakdown(state, id), factors = mb.factors.slice().sort((a, b) => Math.abs(b.value) - Math.abs(a.value)).slice(0, 3);
  const pts = safe(() => (state.standings.drivers[id] || {}).points, 0), pos = S.roundsDone(state) > 0 ? safe(() => S.driversPos(state, id)) : null;
  const eng = race ? safe(() => P.staffInfo(state, P.engineerOf(state, id))) : null;
  const renew = P.dealType(state, id, race ? 'race' : 'reserve');
  const live = !!(state.weekend && (state.weekend.sessions || []).some((s) => s.status === 'done') && state.phase === 'season');
  const booking = race && P.seatPlan(state, state.teamId).bookings[slot];
  const releaseLock = d.next?.team === state.teamId || booking ? 'Cancel the next-season deal first.' : race && live ? P.changeLock(state) : null;
  const cb = comebackLabel(state, id);
  const act = [];
  if (d.next && d.next.team === state.teamId) {
    act.push(ui.btn(d.next.seat === c.seat ? 'Cancel extension' : 'Cancel move', { kind: 'ghost', onClick: () => ctx.ask({ title: `Cancel the ${state.season + 1} deal with ${d.last}`, danger: true, yes: 'Cancel the deal',
      text: `He is owed ${fmtMoney(Math.round(d.next.salary * 0.5))}, half of the first year, and will not take it well.` }).then((yes) => { if (!yes) return; const r = P.cancelNext(state, id); if (!r.ok) ctx.toast(r.reason, 'neg'); else { ctx.changed(); ctx.refresh(); } }) }));
  } else if (P.retireAgreed(state, d)) {
    // decided: he goes, and the card stays quiet. The choice can be opened again until the season rolls over.
    act.push(ui.btn('Change', { kind: 'ghost', title: 'Open the choice again.', onClick: () => { const r = P.undoLetRetire(state, id); if (!r.ok) ctx.toast(r.reason, 'neg'); else { ctx.changed(); ctx.refresh(); } } }));
  } else if (cb) {
    // two equal answers for a driver who has announced that he stops: neither is the highlighted one
    act.push(ui.btn(cb.label, { kind: 'secondary', disabled: !cb.ok, title: cb.reason, onClick: () => comebackDialog(ctx, id) }));
    if (P.canLetRetire(state, id).ok) act.push(ui.btn('Let him retire', { kind: 'secondary', onClick: () => letRetireNow(ctx, id) }));
  }
  else act.push(ui.btn(c.standIn ? 'Offer a contract' : 'Renew', { kind: c.end <= state.season && !d.retiring ? 'primary' : 'secondary', disabled: !renew.ok, title: renew.ok ? null : renew.reason, onClick: () => driverTalks(ctx, id, race ? 'race' : 'reserve') }));
  if (race) {
    const r = t.reserve && P.D(state, t.reserve);
    const lock = !r ? 'You have no reserve driver.' : !r.sl ? `${r.last} has no super licence.` : booking || d.next || r.next ? 'A next-season deal affects this swap.' : P.changeLock(state);
    act.push(ui.btn('Swap with reserve', { disabled: !!lock, title: lock,
      onClick: () => ctx.ask({ title: `Put ${r.last} in the car`, yes: 'Swap', text: `${P.fullName(r)} takes the race seat and ${P.fullName(d)} becomes the reserve. Contracts and pay stay as they are. ${d.last} will be unhappy about it.` })
        .then((yes) => { if (!yes) return; const x = P.swapDrivers(state, state.teamId, id); if (!x.ok) ctx.toast(x.reason, 'neg'); else { ctx.toast(`${r.last} is in the race seat.`, 'pos'); ctx.changed(); ctx.refresh(); } }) }));
  } else {
    const promotion = P.dealType(state, id, 'race');
    act.push(ui.btn('Give him a race seat', { disabled: !promotion.ok, title: promotion.reason, onClick: () => promoteDialog(ctx, id, 'race') }));
  }
  act.push(ui.btn('Release', { kind: 'danger', disabled: !!releaseLock, title: releaseLock, onClick: () => {
    const sev = P.severanceFor(state, id), st = race ? P.standInFor(state, state.teamId, id) : null, sd = st && P.D(state, st.id);
    ctx.ask({ title: `Release ${P.fullName(d)}`, danger: true, yes: sev ? `Release, pay ${fmtMoney(sev)}` : 'Release',
      text: `${sev ? `His contract entitles him to ${fmtMoney(sev)} in severance.` : 'Nothing is owed on his contract.'}${race && sd ? ` ${P.fullName(sd)} ${st.from === 'reserve' ? 'steps up from the reserve role' : 'comes in on a stand-in deal'} so that both cars race.` : ''}` })
      .then((yes) => { if (!yes) return; const x = P.releaseDriver(state, id); if (!x.ok) ctx.toast(x.reason, 'neg'); else { ctx.toast(`${d.last} has left the team.`, 'info'); ctx.changed(); ctx.refresh(); } });
  } }));

  return h('article.drivers-card', { style: { '--tc': color }, dataset: { driver: id } },
    h('div.drivers-hero', { role: 'button', tabIndex: 0, title: 'View race stats and affiliations', 'aria-label': `${i.name}, driver profile`, onClick: () => driverProfile(ctx, id),
      onKeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); driverProfile(ctx, id); } } },
      i.num != null ? h('span.drivers-num', i.num) : null,
      ui.avatar(i.name, color, { size: 84, photo: i.photo }),
      h('div.drivers-id',
        ui.pill(race ? (c.standIn ? 'Stand-in' : STATUS_NAME[c.status || 0]) : 'Reserve driver', race && c.status === 1 ? 'team' : 'neutral'),
        h('span.drivers-first', i.first), h('span.drivers-last', i.last),
        h('div.drivers-meta', h('span', ui.flag(i.cc, { size: 14 }), ` Age ${i.age}`), race && i.num != null ? h('span', 'Car ', h('b', i.num)) : null, pos && race ? h('span', h('b', `P${pos}`), `, ${pts} pts`) : null,
          !race && d.series ? h('span', d.series) : null, i.potential > d.rating.overall + 0.9 ? h('span', 'Potential ', h('b', Math.round(i.potential))) : null)),
      h('div.drivers-ovr', ui.rating(i.rating.overall, { size: 'lg' }), h('small', 'Overall'))),
    h('div.drivers-body',
      attrBars(i.rating, null),
      h('div.drivers-block',
        h('span.section-title', h('span', 'Morale'), h('em', { class: moraleTone(i.morale) ? `tone-${moraleTone(i.morale)}` : null }, `${moraleWord(i.morale)}, ${i.morale}`)),
        ui.bar({ value: i.morale, max: 100, tone: moraleTone(i.morale) || undefined, color: moraleTone(i.morale) ? null : '#c9ccd6' }),
        factors.length ? h('div.drivers-factors', factors.map((f) => h('div', h('span', f.label), h('b', { class: f.value > 0 ? 'tone-pos' : 'tone-neg' }, signed(f.value))))) : null),
      h('div.drivers-block',
        h('span.section-title', h('span', 'Contract'), nextNote(state, d)),
        ui.kv([
          ['Salary', nb(`${fmtMoney(c.salary)} a year`, c.est ? h('span.drivers-est', { title: 'Estimate from public reporting' }, 'est.') : null)],
          ['Runs to', nb(`End of ${c.end}`)],
          race ? ['Bonuses', c.win || c.podium ? h('span', nb(`${fmtMoney(c.win || 0)} win,`), ' ', nb(`${fmtMoney(c.podium || 0)} podium`)) : 'None'] : null,
          race && c.release ? ['Release fee', fmtMoney(Math.min(c.release, 120e6))] : null,
          eng ? ['Race engineer', eng.name] : null,
          !race ? ['Practice outings', nb(`${d.fp1 || 0} this season`)] : null,
          !race ? ['Super licence', d.sl ? 'Held' : nb(`${P.superLicence(state, id).points} of ${P.SL_NEED} points`)] : null,
        ].filter(Boolean), { dense: true }),
        renew.wait ? ui.note(renew.wait.line, 'warn') : null,
        claimText(state, id, { mine: true }) ? h('p.drivers-claim', claimText(state, id, { mine: true })) : null),
      (i.stats.starts || 0) > 0 ? career(i.stats) : null),
    h('div.drivers-foot.actions.actions-stretch', act));
}

function emptySeat(ctx, title, text, label, params) {
  return h('div.drivers-empty-seat', h('h3', title), h('p.muted', text), ui.btn(label, { kind: 'primary', onClick: () => { Object.assign(mk, params); tab = 'market'; ctx.refresh(); } }));
}

function lineupTab(ctx) {
  const { state } = ctx; const t = state.teams[state.teamId], Y = state.season;
  const issues = P.lineupIssues(state).filter((x) => x.screen === 'drivers' || x.screen === 'academy');
  const plan = P.seatPlan(state, state.teamId);
  const cancel = (d) => ui.btn('Cancel move', { kind: 'ghost', size: 'sm', onClick: async () => {
    const yes = await ctx.ask({ title: `Cancel the ${Y + 1} deal with ${d.last}`, danger: true, yes: 'Cancel the deal',
      text: `He is owed ${fmtMoney(Math.round(d.next.salary * 0.5))}, half of the first year. His current contract stays in place.` });
    if (!yes) return;
    const r = P.cancelNext(state, d.id);
    if (!r.ok) { ctx.toast(r.reason, 'neg'); return; }
    ctx.changed(); ctx.refresh();
  } });
  const slots = t.drivers.map((id, index) => {
    const current = P.D(state, id), d = plan.bookings[index];
    const title = h('small', `Race seat ${index + 1}`);
    if (d) return h('div.drivers-slot', title, profileLink(ctx, d.id),
      h('span', `${current ? 'Replaces ' + current.last + ' · ' : ''}Signed to ${d.next.end}`), cancel(d));
    if (current && plan.staying.includes(current)) return h('div.drivers-slot', title, profileLink(ctx, id), h('span', `Under contract to ${current.next?.end || current.contract.end}`));
    return h('div.drivers-slot.is-open', title, h('b', 'Open'), h('span', current ? `${current.last} ${current.retiring ? 'retires' : current.next ? 'leaves' : 'is out of contract'} after ${Y}.` : 'Sign a driver before the new season.'));
  });
  const res = t.reserve && P.D(state, t.reserve);
  const resNext = P.reserveBooking(state, state.teamId);
  const resKeeps = res && !plan.incoming.includes(res) && (res.next ? res.next.team === state.teamId && res.next.seat === 'reserve' : res.contract.end > Y);
  slots.push(resNext ? h('div.drivers-slot', h('small', 'Reserve'), profileLink(ctx, resNext.id), h('span', `Signed to ${resNext.next?.end || resNext.contract.end}`), resNext.next?.seat === 'reserve' && resNext !== res ? cancel(resNext) : null)
    : resKeeps ? h('div.drivers-slot', h('small', 'Reserve'), profileLink(ctx, res.id), h('span', `Under contract to ${res.next ? res.next.end : res.contract.end}`))
      : h('div.drivers-slot.is-open', h('small', 'Reserve'), h('b', 'Open'), h('span', res && !res.next ? `${P.fullName(res)} is out of contract after ${Y}.` : 'No reserve driver signed.')));

  const offers = ((state.people && state.people.offers) || []).map((o) => safe(() => P.offerInfo(state, o.driver))).filter(Boolean);
  return h('div.stack.stack-lg',
    offers.length ? h('div.drivers-offers', offers.map((o) => offerCard(ctx, o))) : null,
    issues.length ? h('div.drivers-issues', issues.map((x) => h('div.drivers-issue', { class: `is-${x.level}` }, h('span', x.text),
      x.screen === 'academy' ? ui.btn('Academy', { size: 'sm', onClick: () => ctx.nav('academy', x.params || {}) }) : x.params && x.params.tab === 'market' ? ui.btn('Find a driver', { size: 'sm', onClick: () => { tab = 'market'; if (x.params.seat) mk.seat = x.params.seat; ctx.refresh(); } }) : null))) : null,
    h('div.drivers-cards',
      t.drivers.map((id, k) => (id ? driverCard(ctx, id, k) : emptySeat(ctx, 'Empty race seat', 'Both cars must race. Sign a driver.', 'Find a driver', { seat: 'race' }))),
      t.reserve ? driverCard(ctx, t.reserve, 2) : emptySeat(ctx, 'No reserve driver', 'A reserve covers illness and injury, and a young one can run your rookie practice outings.', 'Find a reserve', { seat: 'reserve' })),
    ui.card({ title: `${Y + 1} line-up`, sub: plan.open ? `${plan.open} race ${plan.open === 1 ? 'seat' : 'seats'} still to fill` : 'Both race seats are settled' }, h('div.drivers-plan', slots)),
    tiedCard(ctx));
}

function marketTab(ctx) {
  const { state } = ctx;
  const box = h('div');
  const retired = () => {
    const q = mk.q.trim().toLowerCase(), Y = state.season;
    const rows = P.comebackMarket(state).map((r) => ({ ...r, d: P.D(state, r.id) })).filter((r) => (!mk.maxAge || r.age <= mk.maxAge) && (!q || `${r.d.first} ${r.d.last}`.toLowerCase().includes(q)));
    const status = (r) => (r.role === 'retired' ? (r.retired ? `Retired after ${r.retired}` : 'Retired')
      : r.final != null && !r.d.retiring ? `${r.team ? teamInfo(r.team).short + ', f' : 'F'}inal contract to ${r.final}`
        : `${r.team ? teamInfo(r.team).short + ', r' : 'R'}etires after ${Y}${P.retireAgreed(state, r.d) ? '. Agreed.' : ''}`);
    const go = (r) => (r.ok ? h('span.people-act', ui.btn(COMEBACK_LABEL[r.kind], { size: 'sm', kind: 'primary', onClick: () => comebackDialog(ctx, r.id) })) : h('span.drivers-why', { title: r.reason }, r.reason));
    const rating = (r, size) => h('span.drivers-ask.is-left', ui.rating(r.overall, { size }), r.rust ? h('small', `${r.rust} lower after time away`) : null);
    put(box,
      h('p.muted', { style: { fontSize: '13px', marginBottom: '8px' } }, `${rows.length} ${rows.length === 1 ? 'driver' : 'drivers'}. Anyone who is stopping or has stopped will drive one or two final seasons for you. Pay is fixed.`),
      isNarrow() ? mobileList(rows, { empty: 'Nobody has retired or announced it.', onRow: (r) => driverProfile(ctx, r.id),
        who: (r) => h('span.drivers-who', ui.driver(r.id, { size: 36, sub: status(r) })), right: (r) => ui.rating(r.overall, { size: 'md' }),
        meta: (r) => [h('span', ui.flag(r.d.cc, { size: 12 }), ` Age ${r.age}`), h('span', 'Pay ', h('b', fmtMoney(r.salary)), ' a year'), r.rust ? h('span', `${r.rust} lower after time away`) : null, (r.d.stats.starts || 0) ? h('span', `${r.d.stats.starts} starts`) : null].filter(Boolean),
        foot: (r) => [h('span'), go(r)] })
      : ui.table({ rows, empty: 'Nobody has retired or announced it.', onRow: (r) => driverProfile(ctx, r.id), columns: [
        { key: 'name', label: 'Driver', sort: (r) => r.d.last, sortFirst: 'asc', render: (r) => h('span.drivers-who', ui.flag(r.d.cc, { size: 13 }), ui.driver(r.id, { size: 30, sub: status(r) })) },
        { key: 'age', label: 'Age', num: true, sort: true, width: 56 },
        { key: 'overall', label: 'Ability', sort: true, width: 120, render: (r) => rating(r, 'sm') },
        { key: 'starts', label: 'Starts', num: true, hide: 'md', sort: (r) => r.d.stats.starts || 0, render: (r) => `${r.d.stats.starts || 0}` },
        { key: 'salary', label: 'Pay a year', num: true, sort: true, render: (r) => fmtMoney(r.salary) },
        { key: 'go', label: '', width: 148, render: go },
      ] }));
  };
  const list = () => {
    if (mk.kind === 'retired') { retired(); return; }
    const back = P.comebackMarket(state).filter((r) => r.ok && !P.retireAgreed(state, P.D(state, r.id))).length;
    const q = mk.q.trim().toLowerCase();
    const rows = P.driverMarket(state, { seat: mk.seat }).filter((r) => {
      const d = P.D(state, r.id);
      if (mk.kind !== 'all' && r.kind !== mk.kind) return false;
      if (mk.maxAge && r.age > mk.maxAge) return false;
      if (mk.willing && !r.willing) return false;
      if (q && !`${d.first} ${d.last}`.toLowerCase().includes(q)) return false;
      return true;
    }).map((r) => ({ ...r, d: P.D(state, r.id), view: P.scoutView(state, r.id) }));
    const go = (r) => (r.willing ? h('span.people-act', ui.btn('Open talks', { size: 'sm', kind: 'primary', onClick: () => driverTalks(ctx, r.id, mk.seat) })) : h('span.drivers-why', { class: r.wait && 'is-wait', title: r.blocker }, r.blocker));
    put(box,
      back ? h('div.drivers-issue.is-info', { style: { marginBottom: '10px' } }, h('span', `${back} retired or retiring ${back === 1 ? 'driver' : 'drivers'} can be asked for one or two final seasons.`),
        ui.btn('Show retired', { size: 'sm', onClick: () => { mk.kind = 'retired'; ctx.refresh(); } })) : null,
      h('p.muted', { style: { fontSize: '13px', marginBottom: '8px' } }, `${rows.length} ${rows.length === 1 ? 'driver' : 'drivers'}. Interest of 35 or more means he will talk. Ranges are scouting estimates.`),
      isNarrow() ? mobileList(rows.slice().sort((a, b) => b.view.overall[0] + b.view.overall[1] - a.view.overall[0] - a.view.overall[1]), { empty: 'No driver matches these filters.', onRow: (r) => driverProfile(ctx, r.id),
        who: (r) => h('span.drivers-who', ui.driver(r.id, { size: 36, sub: whereText(state, r.d) })), right: (r) => abilityCell(r.view.overall, { size: 'md' }),
        meta: (r) => [h('span', ui.flag(r.d.cc, { size: 12 }), ` Age ${r.age}`), h('span', 'Potential ', h('b', rangeText(r.view.potential))), h('span', r.kind === 'free' ? 'Available' : r.option ? `Driver option ${r.option}, no fee` : `Contract to ${r.end}`), h('span', 'Asks ', h('b', fmtMoney(r.ask)), r.fee ? ` + ${fmtMoney(r.fee)} fee` : '')],
        foot: (r) => [interestCell(r.interest), go(r)] })
      : ui.table({ rows, sortBy: 'overall', empty: 'No driver matches these filters.', onRow: (r) => driverProfile(ctx, r.id), columns: [
        { key: 'name', label: 'Driver', sort: (r) => r.d.last, sortFirst: 'asc', render: (r) => h('span.drivers-who', ui.flag(r.d.cc, { size: 13 }), ui.driver(r.id, { size: 30, sub: r.option ? `${whereText(state, r.d)}, ${r.option} option` : whereText(state, r.d) })) },
        { key: 'age', label: 'Age', num: true, sort: true, width: 56 },
        { key: 'overall', label: 'Ability', sort: (r) => (r.view.overall[0] + r.view.overall[1]) / 2, width: 84, render: (r) => abilityCell(r.view.overall) },
        { key: 'pot', label: 'Potential', sort: (r) => (r.view.potential[0] + r.view.potential[1]) / 2, width: 92, render: (r) => abilityCell(r.view.potential) },
        { key: 'end', label: 'Contract', hide: 'md', sort: (r) => r.end || 0, render: (r) => (r.kind === 'free' ? ui.pill('Available', 'pos') : r.option ? h('span', `To ${r.end}`, h('span.tone-pos', ` option ${r.option}`)) : h('span', `To ${r.end}`, r.kind === 'expiring' ? h('span.tone-warn', ' ends') : null)) },
        { key: 'ask', label: 'Asks', num: true, sort: true, render: (r) => h('span.drivers-ask', fmtMoney(r.ask), r.fee ? h('small', `+ ${fmtMoney(r.fee)} fee`) : null) },
        { key: 'interest', label: 'Interest', sort: true, hide: 'people-lg', width: 112, render: (r) => interestCell(r.interest) },
        { key: 'go', label: '', width: 136, render: go },
      ] }));
  };
  // the seat and the interest filter mean nothing for people who have stopped (the dialog asks for the seat), so they step aside there
  const seatPick = ui.segmented({ label: 'Seat', value: mk.seat, options: [{ value: 'race', label: 'Race seat' }, { value: 'reserve', label: 'Reserve' }], onChange: (v) => { mk.seat = v; draw(); } });
  const talkPick = ui.toggle({ label: 'Will talk', value: mk.willing, onChange: (v) => { mk.willing = v; draw(); } });
  const draw = () => { const off = mk.kind === 'retired'; seatPick.style.display = off ? 'none' : ''; talkPick.style.display = off ? 'none' : ''; list(); };
  draw();
  onLayoutFlip(box, list);
  return h('div',
    h('div.drivers-filters',
      seatPick,
      ui.input({ label: 'Search', placeholder: 'Driver name', value: mk.q, onInput: (v) => { mk.q = v; draw(); } }),
      ui.select({ label: 'Availability', value: mk.kind, onChange: (v) => { mk.kind = v; draw(); }, options: [{ value: 'all', label: 'Everyone' }, { value: 'free', label: 'Available now' }, { value: 'expiring', label: 'Contract ending' }, { value: 'contracted', label: 'Under contract' }, { value: 'retired', label: 'Retired or retiring' }] }),
      ui.select({ label: 'Age', value: mk.maxAge, onChange: (v) => { mk.maxAge = +v; draw(); }, options: [{ value: 0, label: 'Any age' }, { value: 21, label: '21 or younger' }, { value: 25, label: '25 or younger' }, { value: 30, label: '30 or younger' }] }),
      talkPick),
    box);
}

function paddockTab(ctx) {
  const { state } = ctx; const Y = state.season;
  const seat = (id) => {
    const d = id && P.D(state, id); if (!d) return h('span.muted', 'Vacant');
    const c = d.contract || {};
    const note = d.retiring ? h('span.tone-warn', 'retires') : d.next && d.next.team !== d.team ? h('span.tone-neg', `to ${teamInfo(d.next.team).short}`) : d.next ? h('span.tone-pos', `to ${d.next.end}`) : c.end <= Y ? h('span.tone-warn', `ends ${c.end}`) : P.optionOpen(state, d) ? h('span', `to ${c.end}`, h('span.tone-pos', ', his option')) : `to ${c.end}`;
    return profileLink(ctx, id, h('span.drivers-seat', h('b', d.last), h('small', `${P.age(state, d)}, ${Math.round(d.rating.overall)}, `, note)));
  };
  const rows = Object.keys(state.teams).map((id) => ({ id, t: state.teams[id], pos: safe(() => S.constructorsPos(state, id), 99), plan: P.seatPlan(state, id) })).sort((a, b) => a.pos - b.pos);
  return h('div.stack',
    h('p.muted', { style: { fontSize: '13px' } }, 'Age, overall rating and contract for every race seat. Seats open up as contracts end and rivals make their moves from mid-season.'),
    h('div', ui.btn('Who leads each team', { size: 'sm', iconRight: 'arrow-right', onClick: () => ctx.nav('staff', { tab: 'all' }) })),
    h('div.drivers-paddock', ui.table({ rows, rowClass: (r) => r.id === state.teamId && 'is-player', columns: [
      { key: 'team', label: 'Team', render: (r) => h('span', { title: teamInfo(r.id).name, 'aria-label': teamInfo(r.id).name }, ui.teamBadge(r.id, { size: 'sm', name: 'short' })) },
      { key: 'd1', label: 'Race driver', render: (r) => seat(r.t.drivers[0]) },
      { key: 'd2', label: 'Race driver', render: (r) => seat(r.t.drivers[1]) },
      { key: 'res', label: 'Reserve', hide: 'sm', render: (r) => seat(r.t.reserve) },
      { key: 'open', label: `${Y + 1}`, hide: 'sm', render: (r) => (r.plan.open ? ui.pill(`${r.plan.open} open`, 'warn') : ui.pill('Settled', 'neutral')) },
    ] })));
}

registerScreen({
  id: 'drivers', title: 'Drivers', group: 'people', order: 1,
  badge: (state) => safe(() => P.issueCount(state, 'drivers'), 0) || null,
  render(root, ctx) {
    peopleStyles();
    const { state } = ctx; if (!state || !state.drivers) { root.append(ui.page({ title: 'Drivers' }, ui.empty({ title: 'No drivers yet.' }))); return; }
    const key = JSON.stringify(ctx.params || {});
    if (key !== lastParams) { lastParams = key; const p = ctx.params || {}; if (p.tab) tab = p.tab; if (p.seat) mk.seat = p.seat; if (p.kind) mk.kind = p.kind;
      if (p.back && P.D(state, p.back)) setTimeout(() => comebackDialog(ctx, p.back), 0); }
    const plan = P.seatPlan(state, state.teamId), appeal = Math.round(P.teamAppeal(state, state.teamId));
    root.append(ui.page({ kicker: `${state.season} season`, title: 'Drivers', sub: 'Select a driver for race stats and affiliations. Sign replacements now or for next season.' },
      h('div.stats-row',
        ui.stat({ label: 'Driver pay', value: fmtMoney(P.driverSalaries(state, state.teamId)), sub: 'a year, outside the cost cap' }),
        ui.stat({ label: 'Appeal to drivers', value: `${appeal}`, sub: appeal >= 70 ? 'A seat the best want' : appeal >= 45 ? 'A solid midfield seat' : 'A hard sell to proven drivers' }),
        ui.stat({ label: `${state.season + 1} race seats`, value: plan.open ? `${plan.open} open` : 'Settled', tone: plan.open ? 'warn' : null, sub: plan.open ? 'Renew or sign before the winter' : 'Both drivers under contract' })),
      ui.tabs({ active: tab, onChange: (id) => { tab = id; }, tabs: [
        { id: 'lineup', label: 'Line-up', render: () => lineupTab(ctx) },
        { id: 'market', label: 'Market', render: () => marketTab(ctx) },
        { id: 'paddock', label: 'All teams', render: () => paddockTab(ctx) }] })));
  },
});
