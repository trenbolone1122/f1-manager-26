// Car development (fm_car_dept): the technical office. Where the lap time is against the best car and the car ahead, item by
// item with the lever for each (update 13); the parts and the chassis; the design projects with their timelines; the aero testing
// allowance; next year's programme with the outlook for next year's car; and the countdown to the next rules reset.
import { h, ui, registerScreen, fmtMoney, fmtDate, teamInfo, ordinal, mount } from '../kit.js';
import * as C from '../../mgr/car.js';
import * as S from '../../mgr/services.js';
import { circuitById } from '../../circuits/index.js';
import { fitChip } from '../parts.js';

const CSS = `
.development-root { display: flex; flex-direction: column; gap: var(--s-4); min-width: 0; }
.development-cq { container-type: inline-size; }
.development-nw { white-space: nowrap; }
.development-root .stat-value, .development-dialog .stat-value, .development-root .card-sub { white-space: nowrap; }
.development-stats { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-4) var(--s-5); }
.development-cols { display: flex; flex-direction: column; gap: var(--s-4); min-width: 0; }
.development-col { display: contents; }
.development-o1 { order: 1; } .development-o2 { order: 2; } .development-o3 { order: 3; } .development-o4 { order: 4; } .development-o5 { order: 5; }
@container content (min-width: 560px) { .development-stats { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
@container content (min-width: 680px) {
  .development-cols { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); align-items: start; }
  .development-full { grid-column: 1 / -1; }
}
@container content (min-width: 940px) {
  .development-cols { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); align-items: start; }
  .development-col { display: flex; flex-direction: column; gap: var(--s-4); min-width: 0; }
  .development-full { grid-column: auto; }
}
@container content (min-width: 760px) { .development-stats { grid-template-columns: repeat(6, minmax(0, 1fr)); gap: var(--s-3) 12px; } .development-stats .stat-value { font-size: 26px; } .development-stats .stat-sub { font-size: 12px; line-height: 1.3; } }
@container content (min-width: 1020px) { .development-stats { gap: var(--s-4); } .development-stats .stat-value { font-size: 30px; } .development-stats .stat-sub { font-size: 13px; } }
html[data-short] .development-stats { gap: 8px 16px; } html[data-short] .development-stats .stat-value { font-size: 22px; }
html[data-short] .development-stats .stat-label { font-size: 11px; letter-spacing: 0.06em; white-space: nowrap; } html[data-short] .development-stats .stat-sub { display: none; }
html[data-short] .development-statcard .card-body { padding-top: 10px; padding-bottom: 10px; }
@container content (min-width: 400px) { html[data-short] .development-stats { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
@container content (min-width: 600px) { html[data-short] .development-stats { grid-template-columns: repeat(6, auto); justify-content: space-between; } }
.development-attrs { display: grid; grid-template-columns: max-content minmax(48px, 1fr) max-content max-content; gap: 14px 12px; align-items: center; }
.development-attr { display: contents; }
.development-attr b { font-weight: 600; white-space: nowrap; }
.development-attr strong { font-family: var(--num); font-size: 20px; font-weight: 700; text-align: right; font-variant-numeric: tabular-nums; }
.development-attr em { font-style: normal; font-family: var(--num); font-size: 13px; color: var(--c-muted); text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.development-track { position: relative; height: 10px; background: rgba(255, 255, 255, 0.09); border-radius: 2px; min-width: 0; }
.development-track i { position: absolute; left: 0; top: 0; bottom: 0; background: var(--team-r); border-radius: 2px; }
.development-track b { position: absolute; top: -4px; bottom: -4px; width: 2px; margin-left: -1px; background: rgba(255, 255, 255, 0.55); }
.development-track b.best { background: #fff; }
.development-track.sm { height: 6px; } .development-track.sm b { top: -3px; bottom: -3px; }
.development-legend { display: flex; flex-wrap: wrap; gap: 6px 18px; font-size: 12px; color: var(--c-muted); }
.development-legend span { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
.development-legend i { display: inline-block; width: 14px; height: 6px; background: var(--team-r); border-radius: 1px; }
.development-legend i.avg { width: 2px; height: 12px; background: rgba(255, 255, 255, 0.55); } .development-legend i.best { width: 2px; height: 12px; background: #fff; }
.development-list { display: flex; flex-direction: column; }
.development-part { display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: 'name btn' 'stats stats'; gap: 12px 16px; align-items: start; padding: 14px 0; border-top: 1px solid var(--c-line); }
.development-part:first-child { border-top: 0; padding-top: 2px; } .development-part:last-child { padding-bottom: 0; }
.development-part-name { grid-area: name; display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.development-part-name b { font-family: var(--font-display); font-size: 18px; font-weight: 700; letter-spacing: 0.03em; text-transform: uppercase; display: flex; align-items: center; gap: 6px 8px; flex-wrap: wrap; }
.development-part-name small { font-size: 13px; color: var(--c-muted); line-height: 1.35; }
.development-part-btn { grid-area: btn; width: 122px; } .development-part-btn .btn { width: 100%; }
.development-mk { font-family: var(--num); font-size: 12px; font-weight: 700; padding: 1px 6px; border: 1px solid var(--c-line-2); border-radius: 3px; color: var(--c-text-2); letter-spacing: 0.04em; white-space: nowrap; }
.development-pstats { grid-area: stats; display: grid; grid-template-columns: 78px minmax(40px, 1fr) max-content 30px; gap: 7px 10px; align-items: center; min-width: 0; font-size: 13px; color: var(--c-text-2); }
.development-pstat { display: contents; }
.development-pstat span { white-space: nowrap; }
.development-pstat strong { font-family: var(--num); font-size: 15px; color: #fff; text-align: right; font-variant-numeric: tabular-nums; }
.development-pstat em { font-style: normal; font-family: var(--num); font-size: 12px; color: var(--c-muted); text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
@container (max-width: 419px) { .development-part { grid-template-areas: 'name btn' 'blurb blurb' 'stats stats'; align-items: center; row-gap: 10px; } .development-part-name { display: contents; } .development-part-name b { grid-area: name; } .development-part-name small { grid-area: blurb; } }
@container (min-width: 640px) { .development-part { grid-template-columns: minmax(170px, 1fr) minmax(0, 1.5fr) auto; grid-template-areas: 'name stats btn'; align-items: center; gap: 12px 20px; } }
.development-projs { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr)); gap: 12px; }
.development-proj { display: flex; flex-direction: column; gap: 8px; padding: 12px 14px; background: var(--c-panel-2); border: 1px solid var(--c-line); border-radius: 6px; min-width: 0; }
.development-proj-head { display: flex; align-items: center; justify-content: space-between; gap: 6px 10px; flex-wrap: wrap; }
.development-proj-head b { font-family: var(--font-display); font-size: 17px; font-weight: 700; letter-spacing: 0.03em; text-transform: uppercase; line-height: 1.15; }
.development-proj-meta { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 12px; font-size: 13px; color: var(--c-muted); }
.development-proj-meta strong { color: #fff; font-weight: 600; }
.development-proj-foot { margin-top: auto; }
.development-stages { display: flex; justify-content: space-between; gap: 8px; font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--c-muted); font-family: var(--font-display); font-weight: 600; white-space: nowrap; }
.development-bars { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 230px), 1fr)); gap: 12px 24px; }
.development-log { display: grid; grid-template-columns: minmax(0, 1fr) max-content max-content; font-size: 14px; }
.development-log > div { display: contents; }
.development-log > div > * { padding: 8px 0 8px 16px; border-top: 1px solid var(--c-line); white-space: nowrap; font-family: var(--num); font-variant-numeric: tabular-nums; text-align: right; color: var(--c-text-2); }
.development-log > div > :first-child { padding-left: 0; text-align: left; white-space: normal; font-family: var(--font-body); color: #fff; font-weight: 600; }
.development-log > div > :first-child small { display: block; font-size: 12px; font-weight: 400; color: var(--c-muted); }
.development-log > .development-log-head > * { border-top: 0; padding-top: 0; font-family: var(--font-display); font-size: 12px; font-weight: 600; letter-spacing: 0.1em; text-transform: uppercase; color: var(--c-muted); }
.development-regs { display: flex; align-items: center; gap: 16px; }
.development-regs .development-year { font-family: var(--num); font-size: 44px; font-weight: 700; line-height: 1; }
.development-regs-txt { display: flex; flex-direction: column; gap: 2px; min-width: 0; } .development-regs-txt span { font-size: 13px; color: var(--c-muted); }
.development-cycle-wrap { display: flex; flex-direction: column; gap: 6px; }
.development-cycle { display: flex; gap: 3px; }
.development-cycle i { flex: 1 1 0; height: 6px; border-radius: 1px; background: rgba(255, 255, 255, 0.12); }
.development-cycle i.done { background: var(--team-r); } .development-cycle i.reset { background: #fff; }
.development-cycle-lab { display: flex; justify-content: space-between; font-size: 12px; color: var(--c-muted); font-family: var(--num); }
.development-hint { font-size: 13px; color: var(--c-muted); line-height: 1.4; }
.development-next-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: 'name btn' 'chips chips'; gap: 8px 16px; align-items: center; padding: 12px 0; border-top: 1px solid var(--c-line); }
.development-next-row:first-child { border-top: 0; padding-top: 2px; } .development-next-row:last-child { padding-bottom: 0; }
.development-next-row b { grid-area: name; font-family: var(--font-display); font-size: 17px; font-weight: 700; letter-spacing: 0.03em; text-transform: uppercase; }
.development-next-btn { grid-area: btn; }
.development-chips { grid-area: chips; display: flex; flex-wrap: wrap; gap: 6px 14px; font-size: 13px; color: var(--c-text-2); }
.development-chips span { white-space: nowrap; }
.development-chips strong { font-family: var(--num); color: var(--c-pos); font-size: 15px; margin-left: 4px; }
@container (min-width: 560px) { .development-next-row { grid-template-columns: minmax(150px, 1fr) minmax(0, 2fr) auto; grid-template-areas: 'name chips btn'; gap: 12px 20px; } }
.development-dialog { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; }
.development-dialog > div { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.development-dialog > .development-actions { flex-direction: row; }
@container content (min-width: 620px) { .development-dialog { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 24px; } .development-dialog > .development-fcwrap { position: sticky; top: 0; align-self: start; } }
.development-dialog .seg-block .seg-opt { padding-left: 6px; padding-right: 6px; }
.development-fc { background: var(--c-panel); border: 1px solid var(--c-line); border-radius: 8px; padding: 16px; }
.development-fc-top { display: grid; grid-template-columns: repeat(auto-fit, minmax(118px, 1fr)); gap: 12px 16px; }
.development-gains { display: grid; grid-template-columns: max-content minmax(40px, 1fr) max-content; gap: 8px 10px; align-items: center; font-size: 13px; }
.development-gain { display: contents; }
.development-gain span { white-space: nowrap; }
.development-gain strong { font-family: var(--num); font-size: 17px; color: var(--c-pos); font-variant-numeric: tabular-nums; }
.development-gain small { color: var(--c-muted); font-size: 12px; margin-left: 6px; }
.development-range { position: relative; height: 8px; background: rgba(255, 255, 255, 0.09); border-radius: 2px; }
.development-range i { position: absolute; top: 0; bottom: 0; background: color-mix(in srgb, var(--c-pos) 45%, transparent); border-radius: 2px; }
.development-range b { position: absolute; top: -3px; bottom: -3px; width: 2px; margin-left: -1px; background: var(--c-pos); }
.development-trows { display: flex; flex-direction: column; }
.development-trow { display: grid; grid-template-columns: minmax(0, 1fr) 58px 58px; grid-template-areas: 'name best ahead' 'text btn btn'; gap: 6px 10px; align-items: center; padding: 10px 0; border-top: 1px solid var(--c-line); }
.development-trow.one { grid-template-columns: minmax(0, 1fr) 126px; grid-template-areas: 'name best' 'text btn'; }
.development-trow.head { padding: 0 0 6px; border-top: 0; grid-template-areas: 'name best ahead'; } .development-trow.one.head { grid-template-areas: 'name best'; }
.development-trow.sum { grid-template-areas: 'name best ahead'; } .development-trow.one.sum { grid-template-areas: 'name best'; }
.development-trow.sub { grid-template-areas: 'name best ahead'; border-top: 0; padding-top: 0; } .development-trow.one.sub { grid-template-areas: 'name best'; }
.development-trow.rel { grid-template-columns: minmax(0, 1fr) 126px; grid-template-areas: 'name rank' 'text btn'; border-top: 2px solid var(--c-line-2); margin-top: 2px; padding-bottom: 0; }
.development-tname { grid-area: name; display: flex; align-items: baseline; flex-wrap: wrap; gap: 2px 8px; min-width: 0; }
.development-tname b { font-family: var(--font-display); font-size: 16px; font-weight: 700; letter-spacing: 0.03em; text-transform: uppercase; line-height: 1.15; }
.development-tname em, .development-trank { font-style: normal; font-family: var(--num); font-size: 12px; color: var(--c-muted); white-space: nowrap; font-variant-numeric: tabular-nums; }
.development-trank { grid-area: rank; text-align: right; }
.development-trow.rel .development-tname em { display: none; }
.development-tnum { font-family: var(--num); font-size: 16px; font-weight: 700; text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; color: #fff; }
.development-tnum.best { grid-area: best; } .development-tnum.ahead { grid-area: ahead; }
.development-tnum.zero { color: var(--c-muted); font-weight: 400; } .development-tnum.gain { color: var(--c-pos); }
.development-thead { font-family: var(--font-display); font-size: 11px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: var(--c-muted); text-align: right; white-space: nowrap; }
.development-thead.best { grid-area: best; } .development-thead.ahead { grid-area: ahead; } .development-thead.name { grid-area: name; text-align: left; }
.development-trow.sum .development-tname b { font-size: 14px; } .development-trow.sub .development-tname b { font-family: var(--font-body); font-size: 13px; font-weight: 400; letter-spacing: 0; text-transform: none; color: var(--c-muted); }
.development-trow.sub .development-tnum { font-size: 13px; font-weight: 400; color: var(--c-muted); }
.development-ttext { grid-area: text; font-size: 12.5px; line-height: 1.35; color: var(--c-muted); min-width: 0; }
.development-ttext strong { color: var(--c-text-2); font-weight: 600; } .development-ttext strong.large, .development-ttext strong.good { color: var(--c-pos); } .development-ttext strong.warn { color: var(--c-warn); }
.development-tbtn { grid-area: btn; display: flex; flex-direction: column; gap: 6px; align-items: stretch; min-width: 0; } .development-tbtn .btn { width: 100%; white-space: nowrap; padding-left: 8px; padding-right: 8px; }
@container (min-width: 500px) {
  .development-trow { grid-template-columns: minmax(0, 1fr) 62px 62px 136px; grid-template-areas: 'name best ahead btn' 'text text text btn'; gap: 4px 12px; }
  .development-trow.one { grid-template-columns: minmax(0, 1fr) 62px 136px; grid-template-areas: 'name best btn' 'text text btn'; }
  .development-trow.head { grid-template-areas: 'name best ahead .'; } .development-trow.one.head { grid-template-areas: 'name best .'; }
  .development-trow.sum, .development-trow.sub { grid-template-areas: 'name best ahead .'; } .development-trow.one.sum, .development-trow.one.sub { grid-template-areas: 'name best .'; }
  .development-trow.rel { grid-template-columns: minmax(0, 1fr) 136px; grid-template-areas: 'name btn' 'text btn'; } .development-trow.rel .development-trank { display: none; }
  .development-trow.rel .development-tname em { display: inline; }
}
.development-levers { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 18px; padding: 10px 12px; margin-bottom: 4px; background: rgba(255, 255, 255, 0.04); border: 1px solid var(--c-line); border-radius: 6px; font-size: 13px; color: var(--c-text-2); }
.development-levers > b { flex: 1 1 100%; font-family: var(--font-display); font-size: 11px; font-weight: 600; letter-spacing: 0.1em; text-transform: uppercase; color: var(--c-muted); }
.development-levers > span { white-space: nowrap; } .development-levers i { font-style: normal; font-family: var(--num); font-variant-numeric: tabular-nums; color: var(--c-muted); margin-right: 6px; }
.development-levers strong { font-family: var(--num); font-variant-numeric: tabular-nums; color: var(--c-pos); font-weight: 700; margin-left: 6px; } .development-levers strong.gap { color: #fff; }
.development-short { color: var(--c-warn); font-weight: 600; }
.development-what small { display: block; font-family: var(--num); font-size: 11px; font-weight: 400; color: var(--c-muted); }
.development-what.two { grid-template-columns: minmax(0, 1fr) max-content max-content max-content; }
.development-part-btn.multi { display: flex; flex-direction: column; gap: 6px; }
.development-opts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 250px), 1fr)); gap: 12px; }
.development-opt { display: flex; flex-direction: column; gap: 8px; padding: 12px 14px; background: var(--c-panel); border: 1px solid var(--c-line); border-radius: 8px; min-width: 0; }
.development-opt.on { border-color: var(--team-r); }
.development-opt-head { display: flex; align-items: center; justify-content: space-between; gap: 6px 10px; flex-wrap: wrap; }
.development-opt-head b { font-family: var(--font-display); font-size: 19px; font-weight: 700; letter-spacing: 0.03em; text-transform: uppercase; line-height: 1.1; }
.development-opt p { margin: 0; font-size: 13px; line-height: 1.4; color: var(--c-text-2); }
.development-opt .btn { margin-top: auto; }
.development-chead { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 20px; }
.development-chead-note { flex: 1 1 240px; min-width: 0; font-size: 13px; line-height: 1.4; color: var(--c-muted); } .development-chead-note strong { color: var(--c-text-2); font-weight: 600; } .development-chead-note strong.large, .development-chead-note strong.good { color: var(--c-pos); }
.development-chead .development-year { font-family: var(--num); font-size: 40px; font-weight: 700; line-height: 1; }
.development-single { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.development-look { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; }
.development-look-big { font-family: var(--num); font-size: 34px; font-weight: 700; line-height: 1; white-space: nowrap; }
.development-what { display: grid; grid-template-columns: minmax(0, 1fr) max-content max-content; font-size: 14px; }
.development-what > div { display: contents; }
.development-what > div > * { padding: 8px 0 8px 14px; border-top: 1px solid var(--c-line); white-space: nowrap; font-family: var(--num); font-variant-numeric: tabular-nums; text-align: right; color: var(--c-text-2); }
.development-what > div > :first-child { padding-left: 0; text-align: left; white-space: normal; font-family: var(--font-body); color: #fff; }
.development-what > div > :last-child, .development-what.two > div > :nth-child(3) { color: #fff; font-weight: 700; }
.development-what > div > :first-child small { font-family: var(--font-body); font-size: 12px; }
.development-what > div.is-main > * { background: rgba(255, 255, 255, 0.04); } .development-what > div.is-main > :first-child { padding-left: 8px; } .development-what > div.is-main > :last-child { padding-right: 8px; }
.development-what > .development-what-head > * { border-top: 0; padding-top: 0; font-family: var(--font-display); font-size: 12px; font-weight: 600; letter-spacing: 0.1em; text-transform: uppercase; color: var(--c-muted); }
.development-actions { position: sticky; bottom: -16px; display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 8px; margin: 4px 0 -16px; padding: 12px 0 16px; background: var(--c-panel-2); border-top: 1px solid var(--c-line); grid-column: 1 / -1; }
.development-why { flex: 1 1 220px; min-width: 0; align-self: center; } .development-why ~ .btn { flex: 0 0 auto; align-self: center; } .development-why .note { margin: 0; }
@container content (max-width: 619px) { .development-actions .btn { flex: 1 1 auto; } }
.development-fitlists { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 230px), 1fr)); gap: 16px 28px; }
.development-fitlist { display: flex; flex-direction: column; min-width: 0; }
.development-fitlist > b { font-family: var(--font-display); font-size: 12px; font-weight: 600; letter-spacing: 0.1em; text-transform: uppercase; color: var(--c-muted); padding-bottom: 4px; }
.development-fititem { display: grid; grid-template-columns: minmax(0, 1fr) max-content; gap: 0 12px; align-items: baseline; padding: 8px 0; border-top: 1px solid var(--c-line); }
.development-fititem > span { display: flex; align-items: center; gap: 8px; min-width: 0; font-weight: 600; }
.development-fititem > strong, .development-fitnum { font-family: var(--num); font-size: 16px; font-weight: 700; font-variant-numeric: tabular-nums; white-space: nowrap; }
.development-fititem > small { grid-column: 1 / -1; font-size: 12.5px; color: var(--c-muted); line-height: 1.35; }
.development-fitnum.up, .development-fititem > strong.up { color: var(--c-pos); } .development-fitnum.dn, .development-fititem > strong.dn { color: var(--c-neg); } .development-fitnum.nil { color: var(--c-muted); font-weight: 400; }
.development-fitrows { display: flex; flex-direction: column; }
.development-fitrow { display: grid; grid-template-columns: 24px minmax(0, 1fr) max-content; grid-template-areas: 'rd name fit' '. cause cause' '. res res'; gap: 6px 10px; align-items: center; padding: 12px 0; border-top: 1px solid var(--c-line); }
.development-fitrow.head { display: none; }
.development-fitrow.on { background: rgba(255, 255, 255, 0.05); box-shadow: inset 3px 0 0 var(--team-r); margin: 0 -10px; padding-left: 10px; padding-right: 10px; }
.development-fitrd { grid-area: rd; font-family: var(--num); font-size: 13px; color: var(--c-muted); font-variant-numeric: tabular-nums; }
.development-fitname { grid-area: name; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.development-fitname b { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-weight: 600; }
.development-fitname small { font-size: 12.5px; color: var(--c-muted); line-height: 1.3; }
.development-fitfit { grid-area: fit; display: grid; grid-template-columns: max-content 50px; gap: 2px 10px; align-items: center; justify-items: end; }
.development-fitfit small { grid-column: 1 / -1; font-size: 12px; color: var(--c-muted); white-space: nowrap; font-family: var(--num); }
.development-fitcause { grid-area: cause; display: grid; grid-template-columns: max-content minmax(40px, 1fr) 44px; gap: 4px 10px; align-items: center; font-size: 12.5px; color: var(--c-text-2); min-width: 0; }
.development-fitcause span { white-space: nowrap; } .development-fitcause em { font-style: normal; font-family: var(--num); font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap; color: var(--c-text-2); }
.development-div { position: relative; height: 6px; background: rgba(255, 255, 255, 0.09); border-radius: 2px; min-width: 0; }
.development-div::after { content: ''; position: absolute; left: 50%; top: -3px; bottom: -3px; width: 1px; background: rgba(255, 255, 255, 0.45); }
.development-div i { position: absolute; top: 0; bottom: 0; border-radius: 2px; } .development-div i.up { left: 50%; background: var(--c-pos); } .development-div i.dn { right: 50%; background: var(--c-neg); }
.development-fitres { grid-area: res; display: flex; flex-direction: column; gap: 2px; min-width: 0; font-size: 13px; color: var(--c-text-2); line-height: 1.35; }
.development-fitres b { font-weight: 600; color: #fff; display: flex; flex-wrap: wrap; gap: 0 12px; } .development-fitres b span { white-space: nowrap; } .development-fitres small { font-size: 12.5px; color: var(--c-muted); } .development-fitres small strong { font-family: var(--num); font-weight: 700; color: var(--c-text-2); } .development-fitres small strong.up { color: var(--c-pos); } .development-fitres small strong.dn { color: var(--c-neg); }
.development-fitres.todo { color: var(--c-muted); }
@container (min-width: 520px) { .development-fitrow { grid-template-columns: 24px minmax(0, 1fr) minmax(0, 1fr); grid-template-areas: 'rd name fit' '. cause res'; gap: 8px 24px; } .development-fitres { align-self: start; } }
@container (min-width: 900px) {
  .development-fitrow { grid-template-columns: 24px minmax(140px, 1fr) 160px minmax(220px, 1.3fr) minmax(200px, 1.1fr); grid-template-areas: 'rd name fit cause res'; gap: 6px 20px; } .development-fitres { align-self: center; }
  .development-fitrow.head { display: grid; padding: 0 0 6px; border-top: 0; font-family: var(--font-display); font-size: 11px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: var(--c-muted); }
  .development-fitrow.head > :nth-child(3) { text-align: right; }
}
.development-fitnext { display: flex; flex-wrap: wrap; gap: 8px; }
.development-fitnext > span { display: inline-flex; align-items: center; gap: 6px; padding: 4px 8px; border: 1px solid var(--c-line); border-radius: 4px; font-size: 13px; white-space: nowrap; }
.development-fitnext > span strong { font-family: var(--num); font-variant-numeric: tabular-nums; }
.development-fitnext > span strong.up { color: var(--c-pos); } .development-fitnext > span strong.dn { color: var(--c-neg); } .development-fitnext > span strong.nil { color: var(--c-muted); font-weight: 400; }
.development-lead { display: grid; grid-template-columns: minmax(0, 1fr) max-content; font-size: 14px; }
.development-lead > div { display: contents; }
.development-lead > div > * { padding: 8px 0; border-top: 1px solid var(--c-line); }
.development-lead > div:first-child > * { border-top: 0; padding-top: 0; }
.development-lead > div > span { color: var(--c-text-2); padding-right: 14px; }
.development-lead > div > strong { font-family: var(--num); font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap; color: var(--c-pos); }
.development-lead > div > strong.dn { color: var(--c-neg); }
.development-fitnotes { display: flex; flex-direction: column; gap: 6px; font-size: 13px; line-height: 1.4; color: var(--c-text-2); }
.development-fitnotes p { margin: 0; } .development-fitnotes b { color: #fff; font-weight: 600; } .development-fitnotes strong { font-family: var(--num); color: var(--c-pos); font-weight: 700; }
`;
function style() { if (!document.getElementById('development-style')) document.head.append(h('style', { id: 'development-style' }, CSS)); }

const ATTR_LABEL = { pace: 'Overall pace', aero: 'Downforce', power: 'Straight line', tyreWear: 'Tyre care', reliability: 'Reliability' };
const f1 = (v) => (Math.round(v * 10) / 10).toFixed(1);
const plus = (v, d = 1) => `${v >= 0 ? '+' : ''}${v.toFixed(d)}`;
const num = (n) => Number(n).toLocaleString('en-US');
const dy = (n) => `${n} ${n === 1 ? 'day' : 'days'}`;
const scale = (v, lo = 40, hi = 100) => Math.max(0, Math.min(100, ((v - lo) / (hi - lo)) * 100));
const track = (value, avg, best, sm = false) => h('div.development-track', { class: sm && 'sm', title: `Yours ${f1(value)}, grid average ${f1(avg)}, best ${f1(best)}` },
  h('i', { style: { width: scale(value) + '%' } }), h('b', { style: { left: scale(avg) + '%' } }), h('b.best', { style: { left: scale(best) + '%' } }));
const nw = (...c) => h('span.development-nw', c);
// A number stays with its unit: "0.03 s", "84 days", "98 wind tunnel runs" never break after the number.
const NB = /(\d) (?=[A-Za-z])/g;
const nb = (s) => String(s == null ? '' : s).replace(NB, '$1\u00a0');
const nbsp = (node) => {
  if (!node || typeof document === 'undefined' || !document.createTreeWalker) return node;
  const w = document.createTreeWalker(node, 4); let t;      // 4: text nodes
  while ((t = w.nextNode())) { const v = t.nodeValue; if (v && v.length > 2) { const r = v.replace(NB, '$1\u00a0'); if (r !== v) t.nodeValue = r; } }
  return node;
};
const secs = (v) => `${Math.abs(v).toFixed(2)} s`;
// A lap time gap the way a timing screen shows it: plus is time lost to the other car on this item, minus (green) is time in hand.
const tnum = (v, area) => h('span.development-tnum', { class: [area, Math.abs(v) < 0.005 ? 'zero' : v < 0 ? 'gain' : null].filter(Boolean).join(' ') }, Math.abs(v) < 0.005 ? '0.00' : `${v < 0 ? '-' : '+'}${Math.abs(v).toFixed(2)}`);
const TIER_TONE = { large: 'pos', good: 'pos', normal: 'info', small: 'info' };      // a low return at the front of the grid is not a warning
// "High return (1.3x): 9.0 behind the best floor on the grid." -> the verdict in colour, the reason after it.
const tierText = (text, tier) => { const i = String(text || '').indexOf(':'); return i < 0 ? [text] : [h('strong', { class: tier }, text.slice(0, i + 1)), text.slice(i + 1)]; };
const listOf = (names) => { const a = names.map((x, i) => (i ? x.toLowerCase() : x)); return a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}` : a[0] || ''; };
const places = (o) => (o.lo === o.hi ? ordinal(o.lo) : `${ordinal(o.lo)} to ${ordinal(o.hi)}`);
const legend = () => h('div.development-legend', h('span', h('i'), 'Your car'), h('span', h('i.avg'), 'Grid average'), h('span', h('i.best'), 'Best on the grid'));

let tab = 'car'; let seenParams = null; let fitCircuit = null; let fitScroll = false;      // fitCircuit: the circuit a Track fit chip was opened from

registerScreen({
  id: 'development', title: 'Development', group: 'car', order: 1, icon: 'wrench',
  badge: (state) => { try { const n = state.teams[state.teamId].car.projects.length; return n || null; } catch (e) { return null; } },
  render(root, ctx) {
    style();
    const st = ctx.state; if (!st) return;
    const id = st.teamId; const team = teamInfo(id);
    const when = (iso) => fmtDate(iso, { short: String(iso).slice(0, 4) === String(st.date).slice(0, 4) });      // the year shows when it is not this one
    if (ctx.params && ctx.params !== seenParams) { seenParams = ctx.params; if (ctx.params.tab) tab = ['next', 'grid', 'fit'].includes(ctx.params.tab) ? ctx.params.tab : 'car'; if (ctx.params.circuit) { tab = 'fit'; fitCircuit = String(ctx.params.circuit); fitScroll = true; } }
    let ov; try { ov = C.devOverview(st, id); } catch (e) { ov = null; }
    if (!ov) { root.append(ui.page({ title: 'Development' }, ui.empty({ title: 'The technical office has no car to work on yet.', icon: 'wrench' }))); return; }
    const done = () => { ctx.changed(); ctx.refresh(); };
    const rank = ov.car.attrs[0].rank; const fastest = ov.order[0];
    const budget = (() => { try { return S.devBudgetLeft(st, id); } catch (e) { return ov.capRoom; } })();
    const seasonOver = st.phase === 'offseason';
    const nextUp = ov.projects.slice().sort((x, y) => x.daysLeft - y.daysLeft)[0] || null;

    // ---------- track fit and technical leadership (update 16) ----------
    const cname = (cid) => (circuitById[cid] && circuitById[cid].short) || cid;
    const placeList = (rows) => { const a = rows.map((r) => cname(r.circuit)); return a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}` : a[0] || ''; };
    const sec2 = (v) => { const d = Math.abs(v) < 0.0995 ? 3 : 2; const z = Math.abs(v) < 0.5 / 10 ** d; return z ? (0).toFixed(d) : `${v < 0 ? '-' : ''}${Math.abs(v).toFixed(d)}`; };   // small gains to the thousandth
    const secRange = (rows) => { const lo = Math.min(...rows.map((r) => r.sec)), hi = Math.max(...rows.map((r) => r.sec)); return sec2(lo) === sec2(hi) ? `about ${sec2(lo)} s a lap` : `${sec2(lo)} to ${sec2(hi)} s a lap`; };
    // Seconds a lap against the car's own average: plus (green) is faster here, minus (red) is slower.
    const fnum = (v, tag = 'span.development-fitnum') => h(tag, { class: Math.abs(v) < 0.005 ? 'nil' : v > 0 ? 'up' : 'dn' }, Math.abs(v) < 0.005 ? '0.00' : `${v > 0 ? '+' : '-'}${Math.abs(v).toFixed(2)}`);
    const divBar = (v, max) => h('div.development-div', Math.abs(v) < 0.0005 ? null : h('i', { class: v > 0 ? 'up' : 'dn', style: { width: Math.min(50, (Math.abs(v) / max) * 50) + '%' } }));
    const lead = (() => { try { return C.techImpact(st, id); } catch (e) { return null; } })();

    // ---------- new project dialog ----------
    function openProject(preset = {}) {
      const spec = { kind: 'upgrade', part: 'floor', focus: null, intensity: 'normal', testing: 'standard', ...preset };
      if (!preset.kind && seasonOver) spec.kind = 'research';
      {   // open on something the office can start today
        const cand = preset.part ? [preset.part] : [spec.part, ...C.PARTS.map((p) => p.id)];
        pick: for (const testing of ['standard', 'light']) for (const part of cand) {
          const P0 = C.partById[part]; if (!P0 || (spec.kind !== 'reliability' && P0.fixed)) continue;
          const f0 = C.forecast(st, id, { ...spec, part, testing, focus: spec.kind !== 'reliability' ? P0.focus[0].id : null });
          if (f0.ok) { spec.part = part; spec.testing = testing; break pick; }
        }
      }
      const body = h('div.development-dialog'); let close = () => {};
      // The forecast column stays in view while the options scroll. When it is taller than the room the dialog has, it is let up by the difference so its last rows can still be reached.
      const fit = () => {
        const sc = body.closest('.modal-body'); const fc = body.querySelector('.development-fcwrap'); const ac = body.querySelector('.development-actions');
        if (!sc || !fc) return;
        fc.style.top = Math.min(0, sc.clientHeight - (ac ? ac.offsetHeight : 0) - 24 - fc.offsetHeight) + 'px';
      };
      const draw = () => {
        const parts = C.PARTS.filter((p) => spec.kind === 'reliability' || !p.fixed);
        if (!parts.some((p) => p.id === spec.part)) spec.part = parts[0].id;
        const P = C.partById[spec.part];
        if (spec.kind !== 'reliability' && !(P.focus || []).some((x) => x.id === spec.focus)) spec.focus = P.focus[0].id;
        const f = C.forecast(st, id, spec); const tested = !!f.atr;
        const set = (k) => (v) => { spec[k] = v; draw(); };
        const left = h('div',
          ui.segmented({ label: 'Type of work', block: true, value: spec.kind, onChange: set('kind'), options: ['upgrade', 'research', 'reliability'].map((k) => ({ value: k, label: k === 'research' ? `${st.season + 1} car` : C.KINDS[k].label })) }),
          h('p.development-hint', spec.kind === 'research' ? `Design work banked for the ${ov.next.name}. Nothing to build now, and half as much again found for the same effort.` : C.KINDS[spec.kind].text),
          ui.select({ label: 'Part', value: spec.part, onChange: set('part'), options: parts.map((p) => ({ value: p.id, label: p.name })) }),
          h('p.development-hint', P.blurb),
          spec.kind !== 'reliability' ? ui.segmented({ label: 'Focus', block: true, value: spec.focus, onChange: set('focus'), options: P.focus.map((x) => ({ value: x.id, label: x.label })) }) : null,
          ui.segmented({ label: 'Pace of work', block: true, value: spec.intensity, onChange: set('intensity'), options: Object.values(C.INTENSITY).map((x) => ({ value: x.id, label: x.label })) }),
          h('p.development-hint', C.INTENSITY[spec.intensity].text),
          tested ? ui.segmented({ label: 'Aero testing', block: true, value: spec.testing, onChange: set('testing'), options: Object.values(C.TESTING).map((x) => ({ value: x.id, label: x.label })) }) : null,
          tested ? h('p.development-hint', f.atr.short ? [h('span.development-short', f.atr.short), ' Lighter testing needs less.']
            : `Uses ${num(f.atr.runs)} of the ${num(f.atr.runsLeft)} wind tunnel runs and ${num(f.atr.cfd)} of the ${num(f.atr.cfdLeft)} CFD items left in this period. More testing finds more and makes the forecast safer.`)
            : spec.kind !== 'reliability' ? h('p.development-hint', 'Mechanical work. It needs no wind tunnel time.') : null);
        const gains = Object.values(f.gains || {}); const top = Math.max(0.5, ...gains.map((g) => g.hi)) * 1.08;
        const pf = (() => { try { return f.car ? C.projectFit(st, id, spec, { f }) : null; } catch (e) { return null; } })();      // what it does circuit by circuit (update 16)
        const right = h('div.development-fcwrap',
          h('div.development-fc.stack',
            f.returnsText ? ui.note(tierText(f.returnsText, f.returnsTier), TIER_TONE[f.returnsTier] || 'info') : null,
            h('div.development-fc-top',
              ui.stat({ label: 'Cost', value: fmtMoney(f.cost || 0), sub: f.buildCost ? [nw(`Design ${fmtMoney(f.designCost)},`), ' ', nw(`build ${fmtMoney(f.buildCost)}`)] : 'Design only', size: 'sm' }),
              ui.stat({ label: 'Time', value: dy(f.days || 0), sub: f.buildDays ? `${f.designDays} design, ${f.buildDays} build` : `${dy(f.designDays || 0)} of design`, size: 'sm' })),
            ui.section('Expected gain', h('div.development-gains', gains.map((g) => h('div.development-gain', h('span', g.label),
              h('div.development-range', h('i', { style: { left: (g.lo / top) * 100 + '%', width: ((g.hi - g.lo) / top) * 100 + '%' } }), h('b', { style: { left: (g.exp / top) * 100 + '%' } })),
              h('span', h('strong', plus(g.exp)), h('small', `${f1(g.lo)} to ${f1(g.hi)}`)))))),
            ui.kv([
              spec.kind !== 'reliability' ? ['On the car', [nw(`${plus(f.car.pace, 2)} pace,`), ' ', nw(`about ${f.lapGain.exp.toFixed(2)} s a lap`)]] : ['On the car', nw(`${plus(f.car.reliability, 2)} reliability`)],
              ['Delivery', nw(f.when)],
              spec.kind !== 'reliability' ? ['Risk', [nw(`${Math.round(f.failChance * 100)}% chance`), ' ', nw('it does not work')]] : null,
              ['Budget left after', nw(fmtMoney(Math.max(0, budget - (f.cost || 0))))],
            ], { dense: true }),
            pf ? ui.section('By circuit', h('div.development-fitnotes',
              h('p', pf.balance.text),
              pf.same ? h('p', `Worth about ${sec2(pf.mean)} s a lap at every circuit.`)
                : h('p', h('b', 'Helps most'), ` at ${placeList(pf.best)}: ${secRange(pf.best)}. `, h('b', 'Least'), ` at ${placeList(pf.least)}: ${secRange(pf.least)}.`),
              pf.coming ? h('p', pf.coming) : null,
              pf.advice ? h('p', h('b', pf.advice)) : null,
              h('p.development-hint', pf.note))) : null,
            lead && lead.gift && lead.summary && spec.kind !== 'research' ? h('p.development-hint', `${lead.name} is in these figures: ${lead.summary.charAt(0).toLowerCase()}${lead.summary.slice(1)} Estimate against the same team without him.`) : null,
            spec.kind !== 'reliability' && f.gap != null ? h('p.development-hint', f.gap < 0.05 ? 'Nobody has a better one to learn from: every step here is new ground, so it is the hardest and dearest lap time there is. The return is against a standard project (1x).' : `The return is against a standard project (1x): from ${C.rateText(C.RETURNS.front)} for the best part on the grid up to ${C.rateText(C.RETURNS.max)} far behind it, where the work is cheaper too. What the best cars already do can be seen and copied.${f.fatigue > 0 ? ' Each further step on the same part in one season finds less.' : ''}`) : null));
        const actions = h('div.development-actions',
          !f.ok ? h('div.development-why', ui.note((f.reasons || []).join(' ') || 'This project cannot start now.', 'neg')) : null,
          ui.btn('Close', { kind: f.ok ? 'ghost' : 'secondary', onClick: () => close() }),
          !f.ok ? null : ui.btn(`Start for ${fmtMoney(f.cost)}`, { kind: 'primary', icon: 'play', onClick: () => {
            const r = C.startProject(st, id, spec);
            if (!r.ok) { ctx.toast(nb(r.reason) || 'The project could not start.', 'neg'); draw(); return; }
            close(); ctx.toast(nb(`${P.name} project started. ${spec.kind === 'research' ? 'Banked in' : 'Ready in'} ${dy(r.forecast.days)}.`), 'pos'); done();
          } }));
        mount(body, left, right, actions); nbsp(body); fit();
      };
      draw();
      close = ctx.modal({ kicker: `${team.short} technical office`, title: 'New project', body, wide: true });
      fit(); if (typeof ResizeObserver === 'function') { const sc = body.closest('.modal-body'); if (sc) new ResizeObserver(fit).observe(sc); }
    }

    async function cancel(p) {
      const yes = await ctx.ask({ title: p.kind === 'bspec' ? 'Cancel the B specification' : p.kind === 'chassis' ? `Cancel the ${p.name}` : `Cancel the ${p.name.toLowerCase()} project`, text: `${fmtMoney(p.refund)} comes back to the budget and the cost cap. The work done so far is lost${p.testing ? ' and the wind tunnel time is not returned' : ''}.`, yes: 'Cancel project', no: 'Keep it', danger: true });
      if (!yes) return;
      const r = C.cancelProject(st, id, p.id);
      ctx.toast(r.ok ? `Project cancelled. ${fmtMoney(r.refund || 0)} returned.` : nb(r.reason) || 'Could not cancel.', r.ok ? 'info' : 'neg'); done();
    }

    // ---------- the chassis: next year's programme and the B specification ----------
    const ch = ov.chassis; const tb = ov.time;
    const chassisHead = () => h('div.development-chead', h('span.development-year', f1(ch.rating)),
      h('div.development-regs-txt', h('b', `${ordinal(ch.rank)} of ${ch.of} chassis`), h('span', ch.rank === 1 ? 'The best chassis on the grid' : `${f1(ch.gap)} behind ${teamInfo(ch.best).short}, about ${secs(ch.sec)} a lap`)),
      h('div.development-chead-note', tierText(ch.info.text, ch.info.tier)));
    // One basis for every place range on this screen: the choice with the projects already running and nothing else, and the same
    // choice with the rest of the development budget spent the way a rival would.
    const lookOf = (c) => { try { return { only: C.nextCarOutlook(st, id, c ? { chassis: c } : {}), spent: C.nextCarOutlook(st, id, c ? { rest: 'typical', chassis: c } : { rest: 'typical' }) }; } catch (e) { return null; } };
    const lookCell = (o) => [places(o), h('small', o.gapSec < 0.005 ? 'fastest' : `${secs(o.gapSec)} off`)];
    const riskOf = (o) => (o.id === 'carry' || !o.failChance ? null : `${Math.round(o.failChance * 100)}% fail`);
    const optCard = (o, { on, pill, look, action }) => h('div.development-opt', { class: on && 'on' },
      h('div.development-opt-head', h('b', o.label), pill || null),
      ui.kv([
        ['Cost', nw(o.cost ? fmtMoney(o.cost) : 'Nothing')],
        ['Expected', o.lapGain.exp > 0 ? [nw(`${o.lapGain.exp.toFixed(2)} s a lap`), ' ', nw(`(${o.lapGain.lo.toFixed(2)} to ${o.lapGain.hi.toFixed(2)})`)] : nw('No gain')],
        o.days ? ['Time', nw(o.buildDays ? `${o.designDays} days design, ${o.buildDays} build` : `${dy(o.days)}, one design team`)] : null,
        o.failChance ? ['Risk', nw(`${Math.round(o.failChance * 100)}% it does not work`)] : null,
        o.atr ? ['Wind tunnel', [nw(`${num(o.atr.runs)} runs,`), ' ', nw(`${num(o.atr.cfd)} CFD items`)]] : null,
        o.car && o.car.reliability < 0 ? ['Reliability', nw(`${o.car.reliability.toFixed(1)} until the parts settle`)] : null,
        look ? [`${st.season + 1} car, this only`, nw(`${places(look.only)}, ${secs(look.only.gapSec)} off`)] : null,
        look ? ['Budget spent well', nw(`${places(look.spent)}, ${secs(look.spent.gapSec)} off`)] : null,
      ], { dense: true }),
      h('p.development-hint', `${o.text} ${o.risk}`),
      action || null);
    function openChassis() {
      const body = h('div.development-single'); let close = () => {};
      const n = ch.next; const prj = n.project ? ov.projects.find((x) => x.id === n.project) : null;
      const start = (o) => { const r = C.startProject(st, id, { kind: 'chassis', focus: o.id }); if (!r.ok) { ctx.toast(nb(r.reason) || 'The programme could not start.', 'neg'); return; } close(); ctx.toast(nb(`${n.name} chassis: ${o.label.toLowerCase()} started. Ready in ${dy(r.forecast.days)}.`), 'pos'); done(); };
      const can = n.state === 'open' ? n.options.filter((o) => o.id !== 'carry' && o.ok) : [];
      mount(body,
        chassisHead(),
        h('div.development-opts', n.options.map((o) => {
          const mine = n.choice === o.id; const running = mine && n.state === 'running'; const built = mine && n.state === 'done';
          return optCard(o, { on: mine, look: n.state === 'open' ? lookOf(o.id) : mine ? lookOf() : null,
            pill: running ? ui.pill('In design', 'info') : built ? ui.pill(`In the ${n.name}`, 'pos') : mine ? ui.pill('As it stands', 'light') : null,
            action: running && prj ? ui.btn(`Cancel, ${dy(prj.daysLeft)} left`, { kind: 'ghost', size: 'sm', icon: 'x', onClick: () => { close(); cancel(prj); } })
              : o.id === 'carry' || n.state !== 'open' || o.ok ? null
              : ui.note((o.reasons || []).join(' ') || 'This cannot start now.', 'neg') });
        })),
        h('p.development-hint', `One decision a season. ${ch.keep}${ov.regs.seasonsLeft === 1 ? ` New rules arrive in ${ov.regs.next}: a chassis carried over loses ground, a new concept is built for them.` : ''} "This only" counts the choice with the projects already running. "Budget spent well" adds the rest of the development budget, spent the way a rival would.`),
        h('div.development-actions', ui.btn('Close', { kind: 'ghost', onClick: () => close() }),
          can.map((o) => ui.btn(`${o.label} ${fmtMoney(o.cost)}`, { kind: 'primary', icon: 'play', onClick: () => start(o) }))));
      nbsp(body);
      close = ctx.modal({ kicker: `${team.short} technical office`, title: `${n.name} chassis`, body, wide: true });
    }
    function openBspec() {
      const body = h('div.development-single'); let close = () => {};
      const b = ch.bspec; const f = b.forecast; const prj = b.project ? ov.projects.find((x) => x.id === b.project) : null;
      const start = () => { const r = C.startProject(st, id, { kind: 'bspec' }); if (!r.ok) { ctx.toast(nb(r.reason) || 'The package could not start.', 'neg'); return; } close(); ctx.toast(nb(`B specification started. On the car in ${dy(r.forecast.days)}.`), 'pos'); done(); };
      mount(body,
        chassisHead(),
        h('div.development-opts', optCard(f, { on: b.state !== 'open',
          pill: b.state === 'running' ? ui.pill(prj && prj.stage !== 'design' ? 'In build' : 'In design', 'info') : b.state === 'done' ? ui.pill('On the car', 'pos') : null,
          action: b.state === 'running' && prj ? (prj.stage === 'design' ? ui.btn(`Cancel, ${dy(prj.daysLeft)} left`, { kind: 'ghost', size: 'sm', icon: 'x', onClick: () => { close(); cancel(prj); } }) : null)
            : b.state === 'done' ? ui.note('This season\'s B specification has been fitted. The next one can start next season.', 'info')
            : f.ok ? null
            : ui.note((f.reasons || []).join(' ') || 'This cannot start now.', 'neg') })),
        h('p.development-hint', 'A major package for this car: the one way to move the chassis during a season. It is dear, it ties up a design team and a large share of the wind tunnel for months, and it can be done once a season.'),
        h('div.development-actions', ui.btn('Close', { kind: 'ghost', onClick: () => close() }),
          b.state === 'open' && f.ok ? ui.btn(`Start for ${fmtMoney(f.cost)}`, { kind: 'primary', icon: 'play', onClick: start }) : null));
      nbsp(body);
      close = ctx.modal({ kicker: `${team.short} technical office`, title: 'B specification', body, wide: true });
    }

    // ---------- cards ----------
    // a founded team before its first season (update 12): its first car is an estimate against this year's cars
    const firstCar = (() => { const en = st.teams[id] && st.teams[id].car && st.teams[id].car.entry; return en && en.season > st.season ? en.season : null; })();
    const carCard = () => ui.card({ title: ov.car.name, sub: firstCar ? `First car, for ${firstCar}. Estimate against the ${st.season} grid` : rank === 1 ? 'Fastest on the grid' : `${ov.car.gapSec.toFixed(2)} s a lap behind ${teamInfo(fastest.id).short}`, cls: 'development-o4' },
      h('div.development-attrs', ov.car.attrs.map((a) => h('div.development-attr', h('b', ATTR_LABEL[a.key]), track(a.value, a.avg, a.best),
        h('strong', f1(a.value)), h('em', ordinal(a.rank))))),
      legend());

    // Where the lap time is: every row is a part of the car, the rows add up to the gap, and each has its lever and price.
    const timeCard = () => {
      const lead = tb.rank === 1; const one = lead || !tb.ahead; const cls = one ? '.one' : '';
      const val = (r) => (lead ? r.toItemBest : r.toBest);
      const leverBtn = (r) => {
        const L = r.lever;
        if (L.kind === 'rerate') return null;
        if (L.kind === 'engine') return ui.btn('Engine deal', { size: 'sm', onClick: () => ctx.nav('engine') });
        if (L.kind === 'chassis') return [
          ui.btn(L.next.state === 'open' ? `${L.season} chassis` : L.next.state === 'running' ? 'In design' : `${L.season} chosen`, { size: 'sm', onClick: openChassis }),
          ui.btn(L.bspec.state === 'open' ? (L.bspec.ok ? `B spec ${fmtMoney(L.bspec.cost)}` : 'B spec') : L.bspec.state === 'running' ? 'B spec in work' : 'B spec fitted', { size: 'sm', onClick: openBspec })];
        return ui.btn(`${L.kind === 'research' ? 'Research' : 'Upgrade'} ${fmtMoney(L.cost)}`, { size: 'sm', onClick: () => openProject({ kind: L.kind, part: L.part, focus: L.focus }) });
      };
      const leverText = (r) => {
        const L = r.lever;
        if (L.kind === 'rerate') return [h('strong', 'Lands after this round.'), ` The second half of the power unit correction${Math.abs(L.sec) >= 0.005 ? `, ${secs(Math.abs(L.sec))} a lap ${L.sec > 0 ? 'in our favour' : 'against us'}` : ''}. Every car gets its own, so the gaps here move once more and this row goes.`];
        if (L.kind === 'engine') { const e = C.engineOf(st, id); return [h('strong', { class: r.toItemBest < 0.005 ? 'good' : null }, r.toItemBest < 0.005 ? 'The best unit on the grid.' : `${secs(r.toItemBest)} behind the best unit.`), ` ${e.name}, ${L.works ? 'works' : 'customer'} supply${L.end ? ` to ${L.end}` : ''}${L.next ? `, then ${(C.engineList(st).find((x) => x.id === L.next) || {}).name || 'a new supplier'}` : ''}. Makers develop their units over the winter.`]; }
        if (L.kind === 'chassis') {
          const n = ch.next; const prj = n.project ? ov.projects.find((x) => x.id === n.project) : null; const bp = ch.bspec.project ? ov.projects.find((x) => x.id === ch.bspec.project) : null;
          const label = n.choice === 'concept' ? 'New concept' : 'Evolution';
          const nextTxt = n.state === 'running' ? ` ${label} for ${L.season} in design${prj ? `, ${dy(prj.daysLeft)} left` : ''}.` : n.state === 'done' ? ` ${label} banked for ${L.season}.` : ` For ${L.season}: evolution about ${L.next.sec.toFixed(2)} s for ${fmtMoney(L.next.cost)}, new concept about ${L.next.concept.sec.toFixed(2)} s for ${fmtMoney(L.next.concept.cost)}.`;
          const bOpen = L.bspec.state === 'open' && !seasonOver ? ` B specification this season: about ${L.bspec.sec.toFixed(2)} s for ${fmtMoney(L.bspec.cost)}.` : '';
          const bTxt = L.bspec.state === 'running' ? ` B specification in work${bp ? `, ${dy(bp.daysLeft)} left` : ''}.` : L.bspec.state === 'done' ? ' B specification fitted this season.' : bOpen;
          return [...tierText(L.text, L.tier), nextTxt, bTxt];
        }
        return [...tierText(L.text, L.tier), ` About ${L.sec.toFixed(2)} s in ${dy(L.days)}${L.running ? ', one in work' : ''}.`];
      };
      const R = tb.reliability;
      // "How do I make this car a lot faster?": the levers by the lap time each is expected to buy, largest first.
      const leverName = (v) => (v.id === 'chassis' ? `${v.season} chassis${v.state === 'running' ? `, ${v.focus === 'concept' ? 'new concept' : 'evolution'} in design` : v.state === 'done' ? `, ${v.focus === 'concept' ? 'new concept' : 'evolution'} banked` : v.focus === 'concept' ? ', new concept' : ', evolution'}`
        : v.id === 'bspec' ? `B specification${v.state === 'running' ? ' in work' : ''}` : v.id === 'parts' ? `Rest of the ${st.season} budget on parts` : 'Power unit');
      const levers = firstCar || !ov.levers || !ov.levers.length ? null : h('div.development-levers', h('b', 'Biggest levers, expected seconds a lap'),
        ov.levers.map((v, i) => h('span', h('i', `${i + 1}`), leverName(v),
          v.id === 'unit' ? h('strong.gap', v.state === 'best' ? 'the best racing' : `${secs(v.sec)} behind the best`) : h('strong', `about ${secs(v.sec)}`))));
      return ui.card({ title: 'Where the time is', sub: firstCar ? `Estimate against the ${st.season} grid` : lead ? 'Fastest car. Each part against the best of its kind' : `${secs(tb.toBest)} a lap to ${teamInfo(tb.best).short}${tb.ahead && tb.ahead !== tb.best ? `, ${secs(tb.toAhead)} to ${teamInfo(tb.ahead).short}` : ''}`, cls: 'development-cq development-o1 development-full' },
        levers,
        h('div.development-trows',
          h(`div.development-trow.head${cls}`, h('span.development-thead.name', 'Seconds a lap'), h('span.development-thead.best', lead ? 'To best' : 'To 1st'), one ? null : h('span.development-thead.ahead', `To ${ordinal(tb.rank - 1)}`)),
          tb.rows.map((r) => h(`div.development-trow${cls}`,
            h('div.development-tname', h('b', r.name), r.itemRank ? h('em', r.lever.kind === 'engine' ? `${ordinal(r.itemRank)} of ${tb.of} cars` : `${ordinal(r.itemRank)} of ${tb.of}`) : null,
              r.lever.kind === 'engine' && r.lever.maker ? h('em', `(${C.engineOf(st, id).name}: ${ordinal(r.lever.maker.rank)} of ${r.lever.maker.of} makers)`) : null),
            tnum(val(r), 'best'), one ? null : tnum(r.toAhead, 'ahead'),
            h('div.development-ttext', leverText(r)), h('div.development-tbtn', leverBtn(r)))),
          lead ? null : h(`div.development-trow.sum${cls}`, h('div.development-tname', h('b', 'The whole car')), tnum(tb.toBest, 'best'), one ? null : tnum(tb.toAhead, 'ahead')),
          lead ? null : h(`div.development-trow.sub${cls}`, h('div.development-tname', h('b', 'Of which tyre use')), tnum(tb.tyre.toBest, 'best'), one ? null : tnum(tb.tyre.toAhead, 'ahead')),
          h('div.development-trow.rel',
            h('div.development-tname', h('b', 'Reliability'), h('em', `${ordinal(R.rank)} of ${R.of}`)), h('span.development-trank', `${ordinal(R.rank)} of ${R.of}`),
            h('div.development-ttext', h('strong', { class: R.rank > R.of / 2 ? 'warn' : null }, `About ${R.dnf.toFixed(1)} retirements a season`), ` across both cars, against ${R.bestDnf.toFixed(1)} for the most reliable car. Not lap time, so it is outside the sum.${R.lever ? ` ${R.lever.name} work saves about ${R.lever.dnf.toFixed(1)}.` : ''}`),
            h('div.development-tbtn', R.lever ? ui.btn(`Fix ${fmtMoney(R.lever.cost)}`, { size: 'sm', onClick: () => openProject({ kind: 'reliability', part: R.lever.part }) }) : null))));
    };

    const cgrid = C.chassisGrid(st); const cAvg = Object.values(cgrid.by).reduce((a, x) => a + x.rating, 0) / Math.max(1, Object.keys(cgrid.by).length);
    const partsCard = () => ui.card({ title: 'Parts', sub: `Rating and place among the ${ov.order.length} cars`, cls: 'development-cq development-o3 development-full' },
      h('div.development-list', ov.parts.map((p) => {
        const busy = ov.projects.filter((x) => x.part === p.id);
        const pills = busy.map((x) => ui.pill(x.kind === 'research' || x.kind === 'chassis' ? `${st.season + 1}` : x.kind === 'bspec' ? 'B spec' : x.stage === 'design' ? 'In design' : x.stage === 'build' ? 'In build' : 'Ready', x.stage === 'design' ? 'info' : 'warn'));
        const stat = (label, value, avg, best, rk) => h('div.development-pstat', h('span', label), track(value, avg, best, true), h('strong', f1(value)), h('em', ordinal(rk)));
        if (p.fixed) return h('div.development-part',      // the chassis: a rating like any part, moved by next year's programme or a B specification
          h('div.development-part-name', h('b', p.name, pills), h('small', `${p.blurb} ${ch.info.text}`)),
          h('div.development-pstats', stat('Rating', ch.rating, cAvg, 95, ch.rank), p.stats.map((x) => stat(x.label, x.value, x.avg, x.best, x.rank))),
          h('div.development-part-btn.multi',
            ui.btn(`${st.season + 1} chassis`, { size: 'sm', onClick: openChassis }),
            ui.btn('B spec', { size: 'sm', onClick: openBspec }),
            ui.btn('Reliability', { size: 'sm', kind: 'ghost', icon: 'shield', onClick: () => openProject({ kind: 'reliability', part: p.id }) })));
        return h('div.development-part',
          h('div.development-part-name', h('b', p.name, h('span.development-mk', `MK${p.mk}`), pills), h('small', p.blurb)),
          h('div.development-pstats', p.stats.map((x) => stat(x.label, x.value, x.avg, x.best, x.rank))),
          h('div.development-part-btn', ui.btn('Develop', { size: 'sm', icon: 'plus', onClick: () => openProject({ part: p.id, kind: seasonOver ? 'research' : 'upgrade' }) })));
      })));

    const projectRow = (p) => {
      const tone = p.stage === 'design' ? 'info' : p.stage === 'build' ? 'warn' : 'pos';
      const cz = p.kind === 'chassis' || p.kind === 'bspec'; const next = p.kind === 'research' || p.kind === 'chassis';
      const keys = Object.keys(p.exp || {}); const exp = cz ? nw(`about ${Number(p.lapGain || 0).toFixed(2)} s a lap`) : keys.map((s, i) => [i ? ' ' : null, nw(`${C.STATS[s].label} ${plus(p.exp[s])}${i < keys.length - 1 ? ',' : ''}`)]);
      return h('div.development-proj',
        h('div.development-proj-head', h('b', p.kind === 'bspec' ? 'B specification' : p.kind === 'chassis' ? p.name : `${p.name}${p.kind === 'research' ? `, ${st.season + 1} car` : p.kind === 'reliability' ? ' reliability' : ' upgrade'}`), ui.pill(p.stage === 'design' ? 'Design' : p.stage === 'build' ? 'Manufacturing' : 'Ready to fit', tone)),
        ui.bar({ max: 1, height: 8, marker: p.bdays ? p.designShare : null, segments: [{ value: Math.min(p.progress, p.designShare), color: 'var(--team-r)', label: 'Design' }, { value: Math.max(0, p.progress - p.designShare), color: 'var(--c-warn)', label: 'Manufacturing' }] }),
        p.bdays ? h('div.development-stages', h('span', `Design ${p.days} d`), h('span', `Build ${p.bdays} d`)) : h('div.development-stages', h('span', `Design ${p.days} d`), h('span', 'No build')),
        h('div.development-proj-meta',
          h('span', p.daysLeft > 0 ? [nw(h('strong', dy(p.daysLeft)), ' left,'), ' ', nw(`${next ? 'banked' : 'ready'} ${when(p.ready)}`)] : h('strong', 'Fitted after the weekend')),
          h('span', nw('Forecast'), ' ', exp)),
        h('div.development-proj-meta.development-proj-foot', h('span', cz ? p.focusLabel : `${p.focusLabel} focus, ${C.INTENSITY[p.intensity] ? C.INTENSITY[p.intensity].label.toLowerCase() : 'standard'} pace`),
          p.stage === 'fit' ? null : ui.btn('Cancel', { kind: 'ghost', size: 'sm', icon: 'x', onClick: () => cancel(p) })));
    };
    const projectsCard = (list, title = 'Projects') => ui.card({ title, sub: `${ov.slots.used} of ${ov.slots.total} teams busy${ov.slots.used ? `: ${ov.slots.thisCar} on this car, ${ov.slots.nextCar} on the ${st.season + 1} car` : ''}`, cls: 'development-o2', actions: ui.btn('New', { size: 'sm', kind: 'primary', icon: 'plus', onClick: () => openProject(title === 'Projects' ? {} : { kind: 'research' }) }) },
      list.length ? h('div.development-projs', list.map(projectRow)) : ui.empty({ icon: 'wrench', title: 'Nothing in the design office', text: title === 'Projects' ? 'Pick a part and start an upgrade. Each design team runs one project at a time.' : st.phase === 'preseason' ? `Work on the ${ov.next.name} opens once the season is under way.` : `No research running. Bank design work for the ${ov.next.name} from the list.` }));

    const atrCard = () => {
      const a = ov.atr;
      return ui.card({ title: 'Aero testing', sub: `Period ${a.period} of ${a.periods}`, cls: 'development-o4' },
        h('div.development-bars',
          ui.bar({ value: a.runsLeft, max: a.runs, label: 'Wind tunnel runs', right: `${num(a.runsLeft)} of ${num(a.runs)} left` }),
          ui.bar({ value: a.cfdLeft, max: a.cfd, label: 'CFD items', right: `${num(a.cfdLeft)} of ${num(a.cfd)} left` })),
        ui.kv([['Allowance', nw(`${a.pct}% of the baseline`)], ['Resets', nw(`${when(S.addDays(a.end, 1))} (${dy(a.daysLeft)})`)]], { dense: true }),
        h('p.development-hint', `${a.basis} The lower a team finishes, the more testing it gets.`));
    };

    const regsCard = (full = false) => {
      const r = ov.regs; const span = Math.max(1, r.next - r.last); const cells = [];
      for (let y = r.last; y <= r.next; y++) cells.push(h('i', { class: y === r.next ? 'reset' : y <= st.season ? 'done' : null, title: String(y) }));
      return ui.card({ title: 'Rules reset', sub: r.label, tone: r.seasonsLeft <= 1 ? 'team' : null, cls: `development-o5${full ? ' development-full' : ''}` },
        h('div.development-regs', h('span.development-year', r.next), h('div.development-regs-txt', h('b', r.seasonsLeft <= 0 ? 'In force now' : r.seasonsLeft === 1 ? 'Next season' : `In ${r.seasonsLeft} seasons`), h('span.muted', `Last reset ${r.last}`))),
        span <= 8 ? h('div.development-cycle-wrap', h('div.development-cycle', cells), h('div.development-cycle-lab', h('span', r.last), h('span', r.next))) : null,
        h('p.development-hint', r.text));
    };

    const logCard = () => ui.card({ title: 'Fitted this season', cls: 'development-o5' },
      ov.log.length ? h('div.development-log',
        h('div.development-log-head', h('span', 'Part'), h('span', 'Forecast'), h('span', 'Result')),
        ov.log.map((r) => { const unit = r.kind === 'reliability' ? 'rel.' : 'pace';
          return h('div', h('span', r.kind === 'bspec' ? 'B specification' : `${C.partById[r.part].name}${r.kind === 'reliability' ? ' (reliability)' : ` Mk${r.mk}`}`, h('small', fmtDate(r.date, { short: true }))),
            h('span', `${plus(r.exp, 2)} ${unit}`),
            h('span', { class: r.act >= r.exp * 0.85 ? 'tone-pos' : r.act < r.exp * 0.4 ? 'tone-neg' : 'tone-warn' }, `${plus(r.act, 2)} ${unit}`)); }))
        : h('p.development-hint', 'No upgrades fitted yet.'));

    const isNext = (p) => p.kind === 'research' || p.kind === 'chassis';
    const thisCar = () => h('div.development-cols',
      h('div.development-col', timeCard(), partsCard()),
      h('div.development-col', projectsCard(ov.projects.filter((p) => !isNext(p))), leadCard(), carCard(), atrCard(), logCard()));

    // Where next year's car is expected to stand, and what each choice open today does to that.
    const outlookCard = () => {
      const n = ov.next; let base = null; const rows = [];
      const open = ch.next.state === 'open' && !seasonOver && st.phase === 'season';
      // undecided: the chassis is carried over unless a row says otherwise, in both columns
      base = lookOf(open ? 'carry' : null);
      if (!base) return null;
      const chosen = ch.next.options.find((o) => o.id === ch.next.choice);
      rows.push({ label: seasonOver ? 'The car as it will be built' : open ? 'Chassis carried over' : `As it stands${chosen && chosen.id !== 'carry' ? `, ${chosen.label.toLowerCase()} ${ch.next.state === 'running' ? 'in design' : 'banked'}` : ''}`, sub: open ? [nw('no gain,'), ' ', nw('no risk')] : null, cost: '', o: base });
      if (!seasonOver && st.phase === 'season') {
        if (open) for (const o of ch.next.options) if (o.id !== 'carry') rows.push({ label: o.id === 'evolution' ? 'Chassis evolution' : 'New chassis concept', sub: [nw(`about ${o.lapGain.exp.toFixed(2)} s,`), ' ', nw(riskOf(o) || 'no risk')], cost: fmtMoney(o.cost), o: lookOf(o.id) });
        let rv = null; try { rv = C.researchValue(st, id); } catch (e) { rv = null; }
        if (rv && rv.cost > 0) rows.push({ label: `${listOf(rv.parts)} research now`, sub: `about ${rv.sec.toFixed(2)} s`, cost: fmtMoney(rv.cost), o: { only: C.nextCarOutlook(st, id, open ? { extra: rv.pace, chassis: 'carry' } : { extra: rv.pace }), spent: null } });
      }
      const best = rows.filter((r) => r.o && r.o.spent).sort((a, b) => a.o.spent.gapSec - b.o.spent.gapSec)[0] || rows[0];
      const head = seasonOver ? base.only : best.o.spent;
      const where = head.gapSec < 0.005 ? 'the fastest car' : `about ${secs(head.gapSec)} a lap off the best car`;
      return ui.card({ title: `${n.name} outlook`, sub: `Place on pace among the ${head.of} cars at the first race of ${n.season}`, tone: 'team', cls: 'development-cq development-o1 development-full' },
        h('div.development-look', h('span.development-look-big', places(head)),
          h('div.development-regs-txt', h('b', `${n.season} car: most likely ${ordinal(head.expected)}, ${where}`), h('span', `${seasonOver ? '' : `With ${open && best !== rows[0] ? `${best.label.charAt(0).toLowerCase()}${best.label.slice(1)} and ` : ''}the rest of the budget spent well. `}The ${ov.car.name} is ${ordinal(head.nowRank)} today.`))),
        h(`div.development-what${seasonOver ? '' : '.two'}`, h('div.development-what-head', h('span', 'If you choose'), h('span', 'Cost'), h('span', seasonOver ? `${n.season} car` : 'This only'), seasonOver ? null : h('span', 'Budget spent well')),
          rows.map((r) => h('div', h('span', r.label, r.sub ? h('small', r.sub) : null), h('span', r.cost), h('span', lookCell(r.o.only)), seasonOver ? null : h('span', r.o.spent ? lookCell(r.o.spent) : '')))),
        h('p.development-hint', `${seasonOver ? '' : `"This only" is the choice with the projects already running and nothing more. "Budget spent well" adds the rest of this year's development budget (${fmtMoney(Math.max(0, budget))}), spent the way a rival would. `}The range covers about nine winters in ten. Rivals are counted with the work they have banked, the budget they have left and next year's power units as they look today.${head.reset ? ` The ${n.season} rules shuffle the order, so the range is wide.` : ''}`));
    };
    const nextYear = () => {
      const res = ov.projects.filter(isNext); const n = ov.next;
      const opens = st.phase === 'preseason'; const cn = ch.next; const cprj = cn.project ? ov.projects.find((x) => x.id === cn.project) : null;
      const chosen = cn.options.find((o) => o.id === cn.choice) || cn.options[0];
      return h('div.development-cols',
          h('div.development-col',
            firstCar ? null : outlookCard(),
            ui.card({ title: `${n.name} programme`, sub: opens ? 'Research opens once the season has started' : `The ${n.season} car`, cls: 'development-cq development-o3 development-full' },
              h('div.development-list',
                h('div.development-next-row', h('b', 'Chassis'),
                  h('div.development-chips', cn.state === 'running' ? h('span', `${chosen.label} in design`, cprj ? h('strong', `${dy(cprj.daysLeft)} left`) : null)
                    : cn.state === 'done' ? h('span', `${chosen.label} built in`, n.chassis ? h('strong', `${plus((n.chassis.concept || 0) * C.LAP_PCT_PER_PACE * 0.9, 2)} s`) : null)
                    : h('span.muted', firstCar ? 'The entry chassis unless you decide' : seasonOver ? 'Carried over unless you decide' : `Carried over unless you decide. Rated ${f1(ch.rating)}, ${ordinal(ch.rank)} of ${ch.of}`)),
                  h('div.development-next-btn', ui.btn(cn.state === 'open' ? 'Decide' : 'View', { size: 'sm', icon: cn.state === 'open' ? 'plus' : null, disabled: opens, title: opens ? 'Opens once the season has started.' : null, onClick: openChassis }))),
                n.parts.map((p) => {
                const gains = ['aero', 'power', 'tyre'].filter((s) => p[s] > 0);
                return h('div.development-next-row', h('b', p.name),
                  h('div.development-chips', gains.length ? gains.map((s) => h('span', C.STATS[s].label, h('strong', plus(p[s])))) : h('span.muted', 'Nothing banked yet')),
                  h('div.development-next-btn', ui.btn('Research', { size: 'sm', icon: 'plus', disabled: opens, title: opens ? 'Opens once the season has started.' : null, onClick: () => openProject({ kind: 'research', part: p.id }) })));
              }))),
            h('div.development-o5.development-full', ui.note(opens ? `Work on the ${n.name} opens once the season has started.` : `Every design team working on the ${n.name} is one that is not improving this car. Banked work carries over in full, even through a rules reset.`, 'info'))),
          h('div.development-col',
            ui.card({ title: 'Banked so far', cls: 'development-o4' }, h('div.stats-row',
              ui.stat({ label: 'Pace carried over', value: plus(n.pace, 2), tone: n.pace > 0 ? 'pos' : null, sub: `on top of the ${ov.car.name}` }),
              ui.stat({ label: 'Projects done', value: n.parts.reduce((a, p) => a + (p.n || 0), 0), sub: `${res.length} in progress` }))),
            projectsCard(res, 'Research'), regsCard(true)));
    };

    const grid = () => {
      const perf = C.gridPerf(st); const rows = ov.order.map((o, i) => ({ pos: i + 1, team: o.id, ...perf[o.id], chassis: cgrid.by[o.id] ? cgrid.by[o.id].rating : 0 }));
      const col = (key, label, hide) => ({ key, label, num: true, sort: true, hide, render: (r) => ui.rating(r[key], { size: 'sm' }) });
      return h('div.development-cols',
          h('div.development-col', ui.card({ title: 'Car ratings', sub: 'Engineering estimate from timing data', pad: false, cls: 'development-o1 development-full' },
            ui.table({ rowClass: (r) => (r.team === id ? 'is-player' : null), sortBy: 'pace', columns: [
              { key: 'team', label: 'Team', render: (r) => ui.teamBadge(r.team, { name: 'short', size: 'sm' }) },
              col('pace', 'Pace'), col('aero', 'Aero'), col('power', 'Power', 'sm'), col('chassis', 'Chassis', 'sm'), col('tyreWear', 'Tyres', 'sm'), col('reliability', 'Rel.'),
            ], rows }))),
          h('div.development-col',
            ui.card({ title: 'Gap to the fastest car', sub: 'Seconds a lap on a 90 second lap', cls: 'development-o2' },
              ui.chart.bars({ format: (v) => (v ? `+${v.toFixed(2)}` : 'Fastest'), items: ov.order.map((o) => ({ label: teamInfo(o.id).short, value: Math.round((fastest.pace - o.pace) * C.LAP_PCT_PER_PACE * 0.9 * 100) / 100, color: teamInfo(o.id).color })) })),
            regsCard()));
    };

    // What the head of the technical office adds, against the same team without that person.
    const leadCard = () => (!lead || !lead.rows.length ? null : ui.card({ title: 'Technical leadership', sub: lead.name, cls: 'development-o2' },
      h('div.development-lead', lead.rows.map((r) => h('div', h('span', r.label), h('strong', { class: r.good ? null : 'dn' }, r.text)))),
      h('p.development-hint', `${lead.title ? `${lead.title}. ` : ''}${lead.example ? `${lead.example} ` : ''}Estimate against the same team without ${lead.name}. Projects already running keep the figures they started with.`)));

    // Track fit: the car's character, every circuit of the calendar against the car's own average, and the rounds already run.
    const fitTab = () => {
      let v = null; try { v = C.fitView(st, id); } catch (e) { v = null; }
      if (!v) return ui.empty({ icon: 'gauge', title: 'No track fit yet', text: 'The technical office needs a car and a calendar to compare.' });
      const ch = v.character; const cm = v.coming;
      const max = Math.max(0.03, ...v.rounds.flatMap((r) => r.fit.parts.map((x) => Math.abs(x.sec))));
      const charCard = ui.card({ title: ch.kind, sub: 'Your car against the grid average', cls: 'development-o1' },
        h('div.development-attrs', ch.rows.map((a) => h('div.development-attr', h('b', a.label), track(a.value, a.avg, a.best), h('strong', f1(a.value)), h('em', `${plus(a.diff)}, ${ordinal(a.rank)}`)))),
        legend(),
        h('p.development-hint', `${ch.detail} A straight-line car gains on long straights and gives time away in slow corners. A car that is hard on its tyres loses most where the tyres are worked hardest.`));
      const item = (r) => h('div.development-fititem', h('span', ui.flag(r.cc, { size: 14 }), cname(r.circuit)), fnum(r.fit.delta, 'strong'),
        h('small', `${r.fit.reason}. Round ${r.round}${r.status === 'run' ? ', already run' : r.status === 'now' ? ', this weekend' : ''}, ${ordinal(r.fit.rank)} car there.`));
      const bwCard = ui.card({ title: 'Best and worst circuits', sub: v.flat ? 'No circuit stands out' : `${secs(v.spread)} a lap between the two ends`, cls: 'development-cq development-o3 development-full' },
        v.flat ? h('p.development-hint', 'No circuit is more than 0.01 s a lap from your average: the car sits close to the average car in balance and tyre care.')
          : h('div.development-fitlists', h('div.development-fitlist', h('b', 'Best three'), v.best.map(item)), h('div.development-fitlist', h('b', 'Worst three'), v.worst.map(item))));
      const comingCard = !cm.n ? null : ui.card({ title: cm.left > cm.n ? `Next ${cm.n} rounds` : cm.n === 1 ? 'Last round' : `Last ${cm.n} rounds`,
        sub: Math.abs(cm.sec) < 0.005 ? 'Level with your average' : `${secs(cm.sec)} a lap ${cm.sec > 0 ? 'better' : 'worse'} than your average`, cls: 'development-o2',
        actions: ui.btn('New project', { size: 'sm', kind: 'primary', icon: 'plus', onClick: () => openProject({}) }) },
        h('p', { style: { margin: 0 } }, cm.text),
        h('div.development-fitnext', v.rounds.filter((r) => cm.rounds.includes(r.round)).map((r) => h('span', { title: `${r.fit.reason}. ${r.fit.deltaText}` }, ui.flag(r.cc, { size: 13 }), cname(r.circuit), fnum(r.fit.delta, 'strong')))),
        cm.advice ? h('p.development-hint', cm.advice) : null);
      const pos = (rows) => rows.map((x) => (x.out ? 'RET' : `P${x.pos}`)).join(', ');
      const resCell = (r) => {
        if (r.status === 'now') return h('div.development-fitres', h('span', ui.pill('This weekend', 'team')));
        if (r.status !== 'run') return h('div.development-fitres.todo', h('span', v.next && r.round === v.next.round ? ui.pill('Next race', 'info') : 'To come'));
        const a = r.actual; if (!a || (!a.quali.length && !a.race.length)) return h('div.development-fitres.todo', h('span', 'Run, no result kept'));
        const cars = [a.qualiRank ? `${ordinal(a.qualiRank)} car in qualifying` : null, a.raceRank ? `${ordinal(a.raceRank)} in the race` : null].filter(Boolean).join(', ');
        return h('div.development-fitres',
          h('b', a.quali.length ? h('span', `Grid ${pos(a.quali)}`) : null, a.race.length ? h('span', `Race ${pos(a.race)}`) : null),
          cars ? h('small', `${cars}.`) : null,
          a.form != null ? h('small', 'Form that weekend ', h('strong', { class: Math.abs(a.form) < 0.005 ? null : a.form > 0 ? 'up' : 'dn' }, `${a.form > 0 ? '+' : a.form < -0.005 ? '-' : ''}${Math.abs(a.form).toFixed(2)} s`)) : null);
      };
      const row = (r) => h('div.development-fitrow', { class: r.circuit === fitCircuit ? 'on' : null, dataset: { circuit: r.circuit, status: r.status } },
        h('span.development-fitrd', String(r.round).padStart(2, '0')),
        h('div.development-fitname', h('b', ui.flag(r.cc, { size: 14 }), h('span', cname(r.circuit))), h('small', r.traits.map((t) => t.label).join(', '))),
        h('div.development-fitfit', fitChip(r.fit), fnum(r.fit.delta), h('small', `${ordinal(r.fit.rank)} car of ${r.fit.of} expected`)),
        h('div.development-fitcause', r.fit.parts.map((x) => [h('span', x.label), divBar(x.sec, max), h('em', Math.abs(x.sec) < 0.005 ? '0.00' : `${x.sec > 0 ? '+' : '-'}${Math.abs(x.sec).toFixed(2)}`)])),
        resCell(r));
      const calCard = ui.card({ title: 'Every circuit', sub: 'Against your own average, plus is faster', cls: 'development-cq development-o4 development-full' },
        h('div.development-fitrows',
          h('div.development-fitrow.head', h('span', 'Rd'), h('span', 'Circuit'), h('span', 'Fit, s a lap'), h('span', 'Why'), h('span', 'Result')),
          v.rounds.map(row)),
        h('p.development-hint', `${v.note} Form is the part of a weekend that belonged to the car, set-up and how it took to the track, against the other cars that weekend. It is known only once a round has been run, and the fit shown for those rounds is for the car as it is today.`));
      const out = h('div.development-cols', h('div.development-col', calCard), h('div.development-col', charCard, comingCard, bwCard));
      if (fitCircuit && fitScroll) { fitScroll = false; const el = out.querySelector('.development-fitrow.on'); if (el && typeof requestAnimationFrame === 'function') requestAnimationFrame(() => { try { el.scrollIntoView({ block: 'center' }); } catch (e) { /* not laid out */ } }); }
      return out;
    };

    root.append(ui.page({
      kicker: 'Technical office', title: `${team.short} ${ov.car.name}`,
      sub: firstCar ? `First car, for ${firstCar}. Estimated ${ov.car.gapSec.toFixed(2)} s a lap behind ${teamInfo(fastest.id).short}.` : rank === 1 ? 'The fastest car on the grid.' : `${ordinal(rank)} fastest car, ${ov.car.gapSec.toFixed(2)} s a lap behind ${teamInfo(fastest.id).short}.`,
      actions: [ui.btn('New project', { kind: 'primary', icon: 'plus', onClick: () => openProject(tab === 'next' ? { kind: 'research' } : {}) })],
    },
      h('div.development-root',
        ui.card({ cls: 'development-statcard' }, h('div.development-stats',
          ui.stat({ label: 'Pace rank', value: ordinal(rank), sub: `of ${ov.order.length} cars` }),
          ui.stat({ label: 'Design teams', value: `${ov.slots.used} / ${ov.slots.total}`, sub: ov.slots.used >= ov.slots.total ? 'all busy' : `${ov.slots.total - ov.slots.used} free` }),
          ui.stat({ label: 'Next delivery', value: nextUp ? (nextUp.daysLeft > 0 ? dy(nextUp.daysLeft) : 'Ready') : 'None', sub: nextUp ? `${nextUp.name}, ${when(nextUp.ready)}` : 'no project running' }),
          ui.stat({ label: 'Wind tunnel', value: num(ov.atr.runsLeft), sub: `of ${num(ov.atr.runs)} runs left` }),
          ui.stat({ label: 'Budget left', value: fmtMoney(budget), sub: `${fmtMoney(ov.spent)} committed`, tone: budget < 2e6 ? 'warn' : null }),
          ui.stat({ label: 'Rules reset', value: ov.regs.next, sub: ov.regs.seasonsLeft <= 0 ? 'in force now' : ov.regs.seasonsLeft === 1 ? 'next season' : `in ${ov.regs.seasonsLeft} seasons`, tone: ov.regs.seasonsLeft === 1 ? 'warn' : null }))),
        ui.tabs({ active: tab, onChange: (t) => { tab = t; if (t !== 'fit') fitCircuit = null; }, tabs: [
          { id: 'car', label: 'This car', badge: ov.projects.filter((p) => !isNext(p)).length, render: () => nbsp(thisCar()) },
          { id: 'fit', label: 'Track fit', render: () => nbsp(fitTab()) },
          { id: 'next', label: `${st.season + 1} car`, badge: ov.projects.filter(isNext).length, render: () => nbsp(nextYear()) },
          { id: 'grid', label: 'The grid', render: () => nbsp(grid()) },
        ] }))));
    nbsp(root);
  },
});
