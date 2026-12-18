// Partners (fm_commercial_dept): the sponsor portfolio, the income it brings by tier and by year, the market of real brands,
// renewals, and the term sheet on which a deal is negotiated.
import { retryImport } from '../../retry-import.js';
import { h, ui, registerScreen, fmtMoney, fmtDate, mount, clamp, hasLogo as hasLogoFile, asset, ordinal } from '../kit.js';
import * as C from '../../mgr/commercial.js';

const ART = await retryImport('../../data/brand-assets.js', import.meta.url).catch(() => null);

const CSS = `
.sponsors-plate { flex: none; width: 112px; height: 40px; display: inline-flex; align-items: center; justify-content: center; padding: 0 10px; background: #0c0c12; border: 1px solid var(--c-line); border-radius: 6px; overflow: hidden; }
.sponsors-plate .logo-img { object-position: center; }
.sponsors-plate .logo-text { font-size: 12px !important; max-width: 92px; overflow: hidden; white-space: normal; text-align: center; line-height: 1.08; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow-wrap: anywhere; }
.sponsors-plate-sm { width: 84px; height: 32px; padding: 0 8px; }
.sponsors-plate-lg { width: 168px; height: 64px; padding: 0 16px; }
.sponsors-brand { display: flex; align-items: center; gap: 12px; min-width: 0; }
.sponsors-brand > div { display: flex; flex-direction: column; min-width: 0; line-height: 1.25; }
.sponsors-brand b { font-weight: 600; overflow-wrap: break-word; }
.sponsors-brand small { color: var(--c-muted); font-size: 12.5px; overflow-wrap: break-word; max-width: 240px; }
.sponsors .tbl td { height: 54px; padding-top: 6px; padding-bottom: 6px; }
.sponsors .tbl .sponsors-brand b, .sponsors .tbl .sponsors-brand small { white-space: normal; }
.sponsors-term { display: flex; flex-direction: column; line-height: 1.2; }
.sponsors-term small { color: var(--c-muted); font-size: 12px; font-family: var(--font-body); }
.sponsors-term small.end { color: var(--c-warn); }
.sponsors-sat { display: flex; align-items: center; gap: 8px; min-width: 84px; }
.sponsors-sat .bar { flex: 1 1 auto; }
.sponsors-sat b { font-family: var(--num); font-size: 15px; width: 24px; text-align: right; }
.sponsors-place { display: block; color: var(--c-text-2); font-size: 13px; white-space: normal; min-width: 130px; max-width: 210px; line-height: 1.25; }
.sponsors-legend { display: flex; flex-direction: column; margin-top: 12px; }
.sponsors-legend > div { display: flex; align-items: center; gap: 10px; padding: 7px 0; border-bottom: 1px solid var(--c-line); }
.sponsors-legend > div:last-child { border-bottom: 0; }
.sponsors-legend i { width: 10px; height: 10px; border-radius: 2px; flex: none; }
.sponsors-legend span { flex: 1 1 auto; color: var(--c-text-2); font-size: 14px; }
.sponsors-legend small { color: var(--c-muted); font-size: 13px; }
.sponsors-legend b { font-family: var(--num); font-size: 16px; }
.sponsors-yeargrid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr); gap: 20px; align-items: start; }
.sponsors-years { display: flex; flex-direction: column; }
.sponsors-year i { white-space: nowrap; }
.sponsors-year { display: grid; grid-template-columns: 52px minmax(0, 1fr) auto; gap: 10px; align-items: baseline; padding: 9px 0; border-top: 1px solid var(--c-line); }
.sponsors-year:first-child { border-top: 0; padding-top: 0; }
.sponsors-year > b { font-family: var(--num); font-size: 16px; }
.sponsors-year p { color: var(--c-text-2); font-size: 13px; line-height: 1.35; }
.sponsors-year p i { font-style: normal; color: var(--c-muted); }
.sponsors-year span { font-family: var(--num); font-size: 15px; color: var(--c-warn); white-space: nowrap; }
.sponsors-year span.none { color: var(--c-muted); }
.sponsors-filters { display: flex; align-items: flex-end; gap: 12px; flex-wrap: wrap; }
.sponsors-filters .field { flex: 0 1 220px; }
.sponsors-filters .sponsors-search { flex: 1 1 200px; }
.sponsors-int { display: flex; align-items: center; gap: 8px; min-width: 110px; }
.sponsors-int .bar { flex: 1 1 auto; }
.sponsors-int b { font-family: var(--num); font-size: 15px; width: 24px; text-align: right; }
.sponsors-why { white-space: normal; color: var(--c-text-2); font-size: 13px; line-height: 1.3; max-width: 300px; }
.sponsors-why.blocked { color: var(--c-muted); }
.sponsors-est { display: flex; flex-direction: column; align-items: flex-end; line-height: 1.2; }
.sponsors-est small { font-family: var(--font-body); font-size: 12px; color: var(--c-muted); }
.sponsors-rows { display: flex; flex-direction: column; }
.sponsors-row { display: grid; grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr) auto; gap: 16px; align-items: center; padding: 14px 16px; border-top: 1px solid var(--c-line); }
.sponsors-row:first-child { border-top: 0; }
.sponsors-row-mid { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.sponsors-row-mid p { color: var(--c-text-2); font-size: 14px; }
.sponsors-row-act { display: flex; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
.sponsors-more { display: flex; justify-content: center; padding: 12px; border-top: 1px solid var(--c-line); }

/* term sheet */
.sponsors-ts { display: grid; grid-template-columns: minmax(0, 1.08fr) minmax(0, 0.92fr); gap: 24px; align-items: start; }
.sponsors-ts-form, .sponsors-ts-read { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.sponsors-ts-head { display: flex; align-items: center; gap: 14px; }
.sponsors-ts-head > div { display: flex; flex-direction: column; min-width: 0; }
.sponsors-ts-head b { color: #fff; font-size: 16px; }
.sponsors-ts-head small { color: var(--c-muted); font-size: 13px; }
.sponsors-ts-fee { display: grid; grid-template-columns: 44px minmax(0, 1fr) 44px; gap: 2px 8px; align-items: center; }
.sponsors-ts-fee .slider { display: contents; }
.sponsors-ts-fee .slider-head { grid-column: 1 / -1; grid-row: 1; flex-wrap: nowrap; align-items: baseline; }
.sponsors-ts-fee .slider-input { grid-column: 2; grid-row: 2; }
.sponsors-ts-fee .btn { grid-row: 2; width: 44px; height: 36px; padding: 0; margin-bottom: 0; }
.sponsors-ts-fee .btn:first-child { grid-column: 1; }
.sponsors-ts-fee .btn:last-child { grid-column: 3; }
.sponsors-ts-fee .slider-value { font-size: 26px; line-height: 1.1; color: #fff; }
.sponsors-ts-two { display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr); gap: 14px; align-items: start; }
.sponsors-ts-starts { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.sponsors-ts-note { color: var(--c-text-2); font-size: 13px; line-height: 1.35; }
.sponsors-ts-slots { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 168px), 1fr)); gap: 6px; }
.sponsors-slot { display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 5px 10px; text-align: left; background: #0e0e14; border: 1px solid var(--c-line-2); border-radius: 6px; color: var(--c-text-2); min-width: 0; }
.sponsors-slot:not(.on):hover:not(:disabled) { border-color: rgba(255, 255, 255, 0.34); color: #fff; }
.sponsors-slot.on:hover { background: #e9e9ee; }
.sponsors-soldout { display: flex; flex-direction: column; gap: 10px; padding: 12px 14px; border: 1px solid rgba(245, 180, 60, 0.4); background: rgba(245, 180, 60, 0.07); border-radius: 8px; }
.sponsors-soldout p { margin: 0; color: var(--c-text-2); font-size: 13.5px; line-height: 1.45; }
.sponsors-soldout .row { display: flex; flex-wrap: wrap; gap: 8px; }
.sponsors-slot:disabled { opacity: 0.42; cursor: not-allowed; }
.sponsors-slot.on { background: #fff; border-color: #fff; color: #0b0b0f; }
.sponsors-slot i { flex: none; width: 16px; height: 16px; border-radius: 4px; border: 1.5px solid currentColor; display: inline-flex; align-items: center; justify-content: center; opacity: 0.7; }
.sponsors-slot.on i { background: #0b0b0f; border-color: #0b0b0f; color: #fff; opacity: 1; }
.sponsors-slot span { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; line-height: 1.2; font-size: 13.5px; font-weight: 600; }
.sponsors-slot small { font-weight: 400; font-size: 11.5px; opacity: 0.75; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sponsors-slot em { flex: none; font-style: normal; font-family: var(--num); font-size: 13px; opacity: 0.8; }
.sponsors-vis-f { margin-bottom: 12px; }
.sponsors-vis { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 148px), 1fr)); gap: 6px; }
.sponsors-vis button { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; min-height: 52px; padding: 7px 10px; text-align: left; background: #0e0e14; border: 1px solid var(--c-line-2); border-radius: 6px; color: var(--c-text-2); min-width: 0; }
.sponsors-vis button:hover:not(:disabled):not(.on) { border-color: rgba(255, 255, 255, 0.34); color: #fff; }
.sponsors-vis button:disabled { opacity: 0.42; cursor: not-allowed; }
.sponsors-vis button.on { background: #fff; border-color: #fff; color: #0b0b0f; }
.sponsors-vis b { font-size: 13px; font-weight: 600; line-height: 1.15; }
.sponsors-vis small { font-size: 11.5px; line-height: 1.25; opacity: 0.78; }
.sponsors-vis em { font-style: normal; font-family: var(--num); font-size: 15px; line-height: 1.1; margin-top: auto; padding-top: 3px; }
.sponsors-vis button { min-height: 76px; }
.sponsors-slot.takes small { opacity: 1; font-weight: 600; white-space: normal; }
.sponsors-ts-group button { font: inherit; letter-spacing: 0; text-transform: none; font-family: var(--font-body); font-size: 12.5px; font-weight: 600; color: var(--c-text-2); text-decoration: underline; text-underline-offset: 3px; min-height: 40px; min-width: 40px; padding: 0 4px; }
.sponsors-ts-group button:hover { color: #fff; }
.sponsors-ts-group > div { display: flex; align-items: center; gap: 12px; }
.sponsors-limits { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
@container content (min-width: 1040px) { .sponsors-limits { grid-template-columns: repeat(6, minmax(0, 1fr)); } }
@container content (max-width: 520px) { .sponsors-limits { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
.sponsors-limit { min-width: 0; display: flex; flex-direction: column; gap: 4px; padding: 10px 12px; border: 1px solid var(--c-line); border-radius: 8px; background: var(--c-panel-2); }
.sponsors-limit > span { font-family: var(--font-display); font-size: 12px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: var(--c-text-2); line-height: 1.2; }
.sponsors-limit > b { font-family: var(--num); font-size: 20px; color: #fff; line-height: 1.1; }
.sponsors-limit > b i { font-style: normal; font-family: var(--font-body); font-size: 12.5px; font-weight: 400; color: var(--c-muted); }
.sponsors-limit > small { color: var(--c-muted); font-size: 12px; line-height: 1.3; }
.sponsors-limit > small.more { color: var(--c-text-2); }
.sponsors-limit.full > b { color: var(--c-warn); }
.sponsors-limits + .sponsors-ts-note { margin-top: 10px; }
.sponsors-lvl-note { display: block; margin-top: 6px; color: var(--c-text-2); font-size: 12.5px; line-height: 1.35; }
.sponsors-ts-group { grid-column: 1 / -1; display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 6px; font-family: var(--font-display); font-size: 11px; font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase; color: var(--c-muted); }
.sponsors-ts-group:first-child { margin-top: 0; }
.sponsors-ts-group i { font-style: normal; font-family: var(--num); letter-spacing: 0; text-transform: none; font-size: 12px; font-weight: 500; }
.sponsors-brand small.sponsors-sub-n { display: none; }
.sponsors-brand small.sponsors-sub-talk { display: none; white-space: normal; color: var(--c-warn); line-height: 1.3; margin-top: 2px; }
.sponsors-nw { white-space: nowrap; }
.sponsors-sub-val { white-space: nowrap; }
.sponsors-bits span { white-space: pre; display: inline-block; }
.sponsors > .page > .page-head > :first-child, .sponsors .page-head > :first-child { flex: 1 1 260px; min-width: 0; }
.sponsors-lvl { display: inline-flex; flex-direction: column; align-items: flex-start; gap: 3px; }
.sponsors-lvl small { color: var(--c-muted); font-size: 12px; white-space: nowrap; }
.sponsors-cls { display: flex; flex-direction: column; line-height: 1.2; white-space: nowrap; font-size: 13.5px; color: var(--c-text-2); }
.sponsors-cls small { color: var(--c-muted); font-size: 12px; }
.sponsors-place small { display: block; color: var(--c-muted); font-size: 12px; }
.sponsors-place .owed { color: var(--c-warn); }
.sponsors-ts-label { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
.sponsors-ts-label small { color: var(--c-muted); font-size: 13px; }
.sponsors-link { color: var(--c-text-2); font-size: 13px; font-weight: 600; text-decoration: underline; text-underline-offset: 3px; align-self: flex-start; min-height: 40px; display: inline-flex; align-items: center; }
.sponsors-link:hover { color: #fff; }
.sponsors-ts-bonus { display: flex; flex-direction: column; gap: 10px; padding: 12px; background: #0e0e14; border: 1px solid var(--c-line); border-radius: 8px; }
.sponsors-ts-champ { display: grid; grid-template-columns: minmax(0, 1fr) 132px; gap: 12px; align-items: end; }
.sponsors-verdict { display: flex; flex-direction: column; gap: 10px; padding: 14px; border-radius: 8px; background: #0e0e14; border: 1px solid var(--c-line-2); border-left: 3px solid var(--c-muted); }
.sponsors-verdict.v-low { border-left-color: var(--c-info); } .sponsors-verdict.v-fair { border-left-color: var(--c-pos); }
.sponsors-verdict.v-stretch { border-left-color: var(--c-warn); } .sponsors-verdict.v-high { border-left-color: var(--c-neg); }
.sponsors-verdict h4 { font-family: var(--font-display); font-size: 17px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: #fff; line-height: 1.15; }
.sponsors-verdict p { font-size: 13.5px; color: var(--c-text-2); line-height: 1.35; }
.sponsors-band { position: relative; height: 34px; margin-top: 2px; }
.sponsors-band-track { position: absolute; left: 0; right: 0; top: 6px; height: 8px; border-radius: 4px; background: rgba(255, 255, 255, 0.09); }
.sponsors-band-zone { position: absolute; top: 6px; height: 8px; border-radius: 4px; background: rgba(43, 214, 90, 0.5); }
.sponsors-band-mark { position: absolute; top: 0; width: 3px; height: 20px; margin-left: -1.5px; border-radius: 2px; background: #fff; box-shadow: 0 0 0 2px #0e0e14; transition: left 120ms ease; }
.sponsors-band-ends { position: absolute; left: 0; right: 0; bottom: 0; display: flex; justify-content: space-between; font-family: var(--num); font-size: 12px; color: var(--c-muted); }
.sponsors-band-ends b { color: #9be7b1; font-weight: 600; }
.sponsors-levers { display: flex; flex-direction: column; gap: 8px; }
.sponsors-levers li { display: flex; gap: 9px; font-size: 13.5px; line-height: 1.35; color: var(--c-text-2); }
.sponsors-levers .ico { flex: none; margin-top: 2px; }
.sponsors-levers .good .ico { color: var(--c-pos); } .sponsors-levers .bad .ico { color: var(--c-neg); } .sponsors-levers .flat .ico { color: var(--c-muted); }
.sponsors-log { display: flex; flex-direction: column; gap: 6px; }
.sponsors-log li { display: grid; grid-template-columns: 58px minmax(0, 1fr); gap: 8px; font-size: 13px; line-height: 1.35; color: var(--c-text-2); }
.sponsors-log li b { font-family: var(--font-display); font-size: 11px; letter-spacing: 0.1em; text-transform: uppercase; color: var(--c-muted); padding-top: 2px; }
.sponsors-log li.team b { color: var(--team-r); }
.sponsors-counter { display: flex; flex-direction: column; gap: 10px; padding: 14px; border-radius: 8px; background: color-mix(in srgb, var(--c-warn) 9%, #0e0e14); border: 1px solid color-mix(in srgb, var(--c-warn) 35%, transparent); }
.sponsors-counter h4 { font-family: var(--font-display); font-size: 13px; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase; color: #ffcf5c; }
.sponsors-counter p { font-size: 14px; color: #fff; line-height: 1.4; }
.sponsors-counter .row { flex-wrap: wrap; gap: 8px; }
.sponsors-sheet-body { overflow: hidden !important; padding: 0 !important; }
.sponsors-sheet { display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; padding-top: 10px; }
.sponsors-sheet-scroll { flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; padding: var(--s-4) var(--s-5); border-top: 1px solid var(--c-line); }
.sponsors-sheet-foot { flex: none; }
html[data-short] .sponsors-sheet-scroll { padding-top: 10px; padding-bottom: 10px; }
html[data-short] .sponsors-sheet { padding-top: 6px; }
html[data-short] .sponsors-ts-foot { padding-top: 8px; padding-bottom: 10px; }
html[data-short] .sponsors-ts-foot .row { flex: 1 1 auto; justify-content: flex-end; }
html[data-short] .sponsors-ts-foot .row .btn-primary { flex: 0 1 auto; }
.sponsors-ts-foot { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding: 12px var(--s-5) 16px; background: var(--c-panel-2); border-top: 1px solid var(--c-line-2); border-radius: 0 0 var(--r-lg) var(--r-lg); }
.sponsors-ts-foot-info { display: flex; align-items: center; gap: 10px; min-width: 0; color: var(--c-text-2); font-size: 13.5px; }
.sponsors-ts-foot-info b { font-family: var(--num); font-size: 20px; color: #fff; }
.sponsors-ts-foot .row { gap: 8px; }
.sponsors-ts-foot-issue { flex: 1 0 100%; display: flex; align-items: flex-start; gap: 8px; color: #ff8d8d; font-size: 13px; line-height: 1.35; }
.sponsors-ts-foot-issue[hidden] { display: none; }
.sponsors-ts-foot-issue svg { flex: none; margin-top: 1px; }
.sponsors-link.tight { min-height: 0; }
.sponsors-agreed { display: flex; flex-direction: column; gap: 14px; }
.sponsors-detail-head { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; }
.sponsors-detail-head p { color: var(--c-text-2); font-size: 14px; max-width: 46ch; }
.sponsors-open { display: grid; grid-template-columns: repeat(auto-fit, minmax(168px, 1fr)); gap: 8px; }
.sponsors-open-a { min-width: 0; display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; border: 1px solid var(--c-line); border-radius: 8px; background: var(--c-panel-2); }
.sponsors-open-a header { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.sponsors-open-a header span { font-family: var(--font-display); font-size: 13px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #fff; line-height: 1.2; min-width: 0; overflow-wrap: break-word; }
.sponsors-open-a header b { flex: none; color: var(--c-pos); font-size: 13px; font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
.sponsors-open-a small { flex: 1 1 auto; color: var(--c-text-2); font-size: 12.5px; line-height: 1.35; }
.sponsors-open-a .btn { align-self: stretch; }
.sponsors-open-a:only-child { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 2px 14px; }
.sponsors-open-a:only-child header, .sponsors-open-a:only-child small { grid-column: 1; }
.sponsors-open-a:only-child .btn { grid-column: 2; grid-row: 1 / span 2; align-self: center; }
.sponsors-stuck { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 14px; }
.sponsors-open + .sponsors-stuck { margin-top: 10px; }
.sponsors-stuck p { flex: 1 1 220px; min-width: 0; color: var(--c-text-2); font-size: 13.5px; line-height: 1.4; }
.sponsors-stuck p b { color: #fff; }
.sponsors-want { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 14px; padding: 10px 14px; border: 1px solid rgba(43, 214, 90, 0.45); border-radius: 8px; background: rgba(43, 214, 90, 0.06); }
.sponsors-want p { flex: 1 1 240px; min-width: 0; color: var(--c-text-2); font-size: 13.5px; line-height: 1.4; }
.sponsors-want p b { display: block; color: #fff; font-size: 14.5px; }
.sponsors-brand small.sponsors-wish { align-self: flex-start; margin: 2px 0 1px; padding: 1px 7px; border: 1px solid rgba(255, 190, 60, 0.55); border-radius: 999px; color: var(--c-warn); font-size: 11.5px; font-weight: 600; line-height: 1.5; white-space: nowrap; }
.sponsors-notitle { font-size: 13px; line-height: 1.4; }
.sponsors-title-foot { padding: 10px 16px 14px; border-top: 1px solid var(--c-line); color: var(--c-muted); font-size: 13px; line-height: 1.45; }
.sponsors-bid-tools { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; padding: 0 16px 12px; }
.sponsors-bid-tools > p { color: var(--c-text-2); font-size: 13px; }
.sponsors-bid { display: grid; grid-template-columns: minmax(190px,1.3fr) minmax(115px,.66fr) minmax(104px,.6fr) minmax(152px,1fr) 112px; gap: 16px; padding: 12px 16px; border-top: 1px solid var(--c-line); align-items: center; }
.sponsors-bid > div { min-width: 0; }
.sponsors-bid > div:not(.sponsors-brand) { display: grid; gap: 3px; line-height: 1.25; }
.sponsors-bid .sponsors-brand { gap: 10px; }
.sponsors-bid small { font-size: 12px; color: var(--c-muted); }
.sponsors-bid small.pos { color: var(--c-pos); }
.sponsors-bid small.neg { color: var(--c-neg); }
.sponsors-bid small.pending { color: var(--c-warn); }
.sponsors-bid strong { font: 600 18px/1.1 var(--num); }
.sponsors-bid-label { color: var(--c-muted); font-size: 12px; font-weight: 600; padding-top: 9px; padding-bottom: 9px; }
.sponsors-bid-holder { background: color-mix(in srgb, var(--team-r) 7%, transparent); }
@container content (max-width: 950px) {
  .sponsors-bid { grid-template-columns: minmax(185px,1.4fr) 1fr 1fr auto; gap: 10px; }
  .sponsors-bid > .sponsors-bid-pack { grid-column: 1/-1; grid-row: 2; }
  .sponsors-bid > div.sponsors-bid-pack { display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; }
  .sponsors-bid-label > .sponsors-bid-pack { display: none; }
}
@container content (max-width: 650px) {
  .sponsors-bid { grid-template-columns: minmax(0,1fr) auto; padding: 12px; }
  .sponsors-bid-label { display: none; }
  .sponsors-bid > .sponsors-brand { grid-column: 1/-1; }
  .sponsors-bid > .sponsors-bid-pack { grid-row: auto; }
  .sponsors-bid > button { grid-column: 1/-1; }
}
.sponsors-talks { display: flex; flex-direction: column; }
.sponsors-talk { display: flex; align-items: center; gap: 14px; padding: 12px 16px; border-top: 1px solid var(--c-line); }
.sponsors-talk:first-child { border-top: 0; }
.sponsors-talk p { flex: 1 1 auto; min-width: 0; color: var(--c-text-2); font-size: 14px; }
.sponsors-talk p b { color: #fff; }
.sponsors-signed { flex-wrap: wrap; }
.sponsors-signed p { flex: 1 1 220px; line-height: 1.45; }
.sponsors-signed p b { display: block; }
.sponsors-signed .row { flex-wrap: wrap; }
.sponsors-ts .seg-opt.on:hover, .sponsors .seg-opt.on:hover { color: #0b0b0f; }
@container content (max-width: 1099px) {
  .sponsors-mt th:nth-child(2) { width: 120px !important; }
  .sponsors-int { min-width: 92px; }
}
@container content (max-width: 899px) {
  .sponsors-brand small.sponsors-sub-talk { display: block; }
  .sponsors .tbl .sponsors-plate { width: 104px; height: 38px; padding: 0 8px; }
  .sponsors .tbl .sponsors-plate .logo { max-width: 100%; }
  .sponsors .tbl .sponsors-plate .logo-img { max-width: 100% !important; max-height: 100%; object-fit: contain; }
  .sponsors-int { min-width: 84px; }
  .sponsors .tbl th { width: auto !important; }
}
@container content (max-width: 759px) {
  .sponsors-brand small.sponsors-sub-w { display: none; }
  .sponsors-brand small.sponsors-sub-n { display: block; }
  .sponsors-brand small.end { color: var(--c-warn); }
  .sponsors-brand small.wrap { white-space: normal; }
  .sponsors .tbl .sponsors-brand small { max-width: 210px; }
  .sponsors-pt th:nth-child(2), .sponsors-pt td:nth-child(2), .sponsors-pt th:nth-child(4), .sponsors-pt td:nth-child(4) { display: none; }
  .sponsors-mt th:nth-child(3), .sponsors-mt td:nth-child(3) { display: none; }
  .sponsors-pt td.grow, .sponsors-mt td.grow { width: 100%; }

  .sponsors-ts { grid-template-columns: minmax(0, 1fr); gap: 18px; }
  .sponsors-yeargrid { grid-template-columns: minmax(0, 1fr); }
  .sponsors-row { grid-template-columns: minmax(0, 1fr); gap: 10px; }
  .sponsors-row-act { justify-content: flex-start; }
  .sponsors-talk { flex-wrap: wrap; }
}
@container content (min-width: 600px) and (max-width: 759px) {
  .sponsors-mt th:nth-child(2), .sponsors-mt td:nth-child(2) { display: none; }
}
@container content (max-width: 599px) {
  .sponsors-open { grid-template-columns: 1fr; }
  .sponsors-open-a { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 2px 12px; }
  .sponsors-open-a header, .sponsors-open-a small { grid-column: 1; }
  .sponsors-open-a header span { white-space: normal; }
  .sponsors-open-a .btn { grid-column: 2; grid-row: 1 / span 2; align-self: center; }
  .sponsors-plate { width: 88px; height: 36px; padding: 0 8px; }
  .sponsors-plate-lg { width: 132px; height: 56px; padding: 0 12px; }
  .sponsors-plate .logo { max-width: 100%; }
  .sponsors-plate .logo-img { max-width: 100% !important; max-height: 100%; object-fit: contain; }
  .sponsors-brand { gap: 10px; }
  .sponsors-brand > div { max-width: calc(100cqw - 210px); }
  .sponsors .tbl .sponsors-plate { width: 72px; padding: 0 6px; }
  .sponsors .tbl .sponsors-plate .logo-text { font-size: 11px !important; }
  .sponsors-brand.mk > div { max-width: calc(100cqw - 272px); }
  .sponsors-brand.mk small, .sponsors-rows .sponsors-brand small { white-space: normal; }
  .sponsors-brand small { max-width: 100%; }
  .sponsors .tbl .sponsors-brand b { white-space: normal; overflow-wrap: anywhere; }
  .sponsors .tbl .sponsors-brand small { white-space: normal; }
  .sponsors-sub-val { display: block; }
  .sponsors .tbl th { width: auto !important; }
  .sponsors-int { min-width: 0; }
  .sponsors-int .bar { display: none; }
  .sponsors-ts-head > div { min-width: 0; }
  .sponsors-filters .field { flex: 1 1 100%; }
  .sponsors-ts-foot-info > span:not(.pill) { display: none; }
  .sponsors-ts-foot { gap: 8px; padding-top: 10px; padding-bottom: 12px; }
  .sponsors-ts-foot .row { flex: 1 1 100%; }
  .sponsors-ts-foot .row .btn-primary { flex: 1 1 auto; }
  .sponsors-ts-champ { grid-template-columns: minmax(0, 1fr) 112px; }
}
@container content (max-width: 439px) {
  .sponsors-ts-two { grid-template-columns: minmax(0, 1fr); }
  .sponsors-vis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .sponsors-limits { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@container content (max-width: 335px) {
  .sponsors .tbl .sponsors-brand { flex-direction: column; align-items: flex-start; gap: 5px; }
  .sponsors .tbl .sponsors-brand > div { max-width: none; }
  .sponsors .tbl .sponsors-plate { width: 84px; height: 30px; }
  .sponsors .tbl td { padding-top: 9px; padding-bottom: 9px; }
}
@container content (max-width: 359px) {
  .sponsors-ts-form > :nth-child(2) .seg { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
`;
function style() { if (!document.getElementById('sponsors-css')) document.head.append(h('style', { id: 'sponsors-css' }, CSS)); }

const TIER_TONE = { title: 'light', principal: 'team', partner: 'info', supplier: 'neutral' };
const TIER_COLOR = { title: '#f2f2f5', principal: 'var(--team-r)', partner: '#5aa9ff', supplier: '#8a8a99' };
const TIER_PLURAL = { title: 'Title partner', principal: 'Principal partners', partner: 'Official partners', supplier: 'Suppliers' };
const STANCE_TONE = { keen: 'pos', open: 'info', reluctant: 'warn', leaving: 'neg' };
const STANCE_LABEL = { keen: 'Keen to extend', open: 'Open to renew', reluctant: 'Wants more', leaving: 'Leaving' };
const TIER_SHORT = { title: 'Title', principal: 'Principal', partner: 'Official', supplier: 'Supplier' };
const listText = (a) => (a.length <= 1 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);
const ORD = ['', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th', '11th', '12th'];
const clone = (o) => JSON.parse(JSON.stringify(o));
const safe = (fn, fb = null) => { try { const v = fn(); return v == null ? fb : v; } catch (e) { return fb; } };
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** Fees are paid at the start of each month, so a deal signed today is paid from next month on. */
const monthsLeft = (st) => 12 - (+String(st.date).slice(5, 7) || 12);
/** Fees for the months of this season before a founded team was entered: they arrive with its next monthly payment (update 12). */
const owedFees = (st, season) => { const a = st.commercial && st.commercial.arrears && st.commercial.arrears[st.teamId]; return a && a.season === season ? a.amount || 0 : 0; };
/** Lower-cases the first word of a reason so it can follow a colon, unless it opens with a name. */
const lowerLead = (t) => (/^(The|A|Your|Home|Shared|Good|Bruised|Strong|Hospitality|Results|Already|Settled|Most|Happy|Unhappy|Wants)\b/.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) : t);
const feeStep = (v) => (v >= 20e6 ? 250e3 : v >= 5e6 ? 100e3 : v >= 1e6 ? 50e3 : 10e3);
/** The fee a sheet opens at for a package: the low end of our estimate of the brand's limit, so the fee, the band and the verdict agree. */
const openFee = (lo) => { const fs = feeStep(lo); return Math.max(fs, Math.ceil(lo / fs - 1e-9) * fs); };
const span = (a, b) => (a === b ? `${a}` : `${a} to ${b}`);

/** A brand's logo on a dark plate of fixed size, so a column of very different logos still lines up. */
// Thin striped letters in mid blue fade on the near-black plate at this size: these brands show their own reversed artwork there.
const REVERSED_ON_PLATE = new Set(['ibm']);
function reversed(el, brand, e) {
  const im = el.querySelector('img'); if (!im) return el;
  im.decoding = 'sync'; im.loading = 'eager'; // paint the logo with its row, not a frame later
  if (e && e.white && REVERSED_ON_PLATE.has(brand)) im.src = asset(e.white);
  return el;
}
function plate(brand, size = '') {
  const e = ART && ART.BRAND_LOGO ? ART.BRAND_LOGO[ART.brandId ? ART.brandId(brand) : brand] : null; const asp = (e && e.aspect) || 4;
  const k = size === 'lg' ? 1.6 : size === 'sm' ? 0.78 : 1; const tall = asp < 1.5 ? 30 : asp < 2.6 ? 26 : asp < 4 ? 22 : 18;
  return h('span.sponsors-plate', { class: size && `sponsors-plate-${size}` }, reversed(ui.logo(brand, { h: Math.round(tall * k), maxW: Math.round(90 * k), on: '#0c0c12' }), brand, e));
}
/** The brand's name next to its plate. A brand without a logo file already shows its name on the plate. */
const nameTag = (brand) => (hasLogoFile(brand) ? h('b', C.brandName(brand)) : null);
/** Keeps a number with its unit on one line: "5 years", "$20.3M a year". */
const nb = (t) => String(t).replace(/(\$?\d[\d.,]*[MK]?%?) (a year|years?|seasons?|more)\b/g, (m, n, u) => `${n}\u00a0${u.replace(' ', '\u00a0')}`);
const tierPill = (d) => (d.owner ? ui.pill('Owner', 'neutral') : ui.pill(TIER_SHORT[d.tier], TIER_TONE[d.tier]));
const satTone = (s) => (s >= 65 ? 'pos' : s >= 40 ? 'warn' : 'neg');
const slotLabels = (ids) => ids.map((id) => C.slotById[id].label);
const termDates = (d) => `${d.signedOn && d.signedOn.slice(0, 4) === String(d.start) ? fmtDate(d.signedOn) : '1 Jan ' + d.start} to 31 Dec ${d.end}`;
const layoutStatus = (d, year) => d.start > year ? `From ${d.start}` : d.end < year ? `Not on the ${year} layout` : null;
// visibility classes: what the partner gets, and the share of an on car fee it pays
const VIS_SHORT = { car: 'On car', wear: 'Wear', paddock: 'Garage', associate: 'Board' };
const pct = (x) => `${Math.round(x * 100)}%`;
const pricePct = (vis) => pct(C.VIS_PRICE[vis]);
/** The price point of a deal or an offer: its class, and for a name on the partner board the row it is in. */
const pointPct = (x) => pct(C.pricePoint(x));
const GROUP_SHORT = { car: 'Car', helmet: 'Helmet', suit: 'Driver', teamwear: 'Team wear', garage: 'Garage', pitwall: 'Pit wall', paddock: 'Paddock' };
const ROW_NAME = { top: 'headline row', row: 'standard row' };
/** The class of a deal or an offer in words, with the row for a name on the partner board. */
const classText = (x, brand) => { const v = x.id ? C.visOf(x) : C.visOfOffer(x); const r = C.boardOf({ ...x, brand: x.brand || brand });
  return v === 'associate' ? (r ? `Partner board, ${ROW_NAME[r]}` : 'Rights only, no listing') : C.VIS_LABEL[v]; };
/** Where a partner without a position is seen. */
const boardText = (d) => (C.restriction(d.brand) === 'nicotine' ? 'Team channels only' : C.boardOf(d) ? `Board, ${ROW_NAME[C.boardOf(d)]}` : 'Rights only');

/** Only link to marks already visible on this team's car, kit or board. A future renewal may share the current brand. */
export function signedPlacement(st, dealId) {
  const deal = (st.teams[st.teamId].sponsors || []).find(d => d.id === dealId);
  if (!deal) return null;
  const year = C.layoutSeason(st);
  const active = C.isActive(deal, year);
  const lv = active ? C.teamVisual(st, st.teamId).livery : null;
  const slots = lv ? C.SLOT_IDS.filter(id => lv.slots[id] === deal.brand) : [];
  const slot = slots.find(id => C.slotGroup(id) === 'car') || slots[0];
  const onboard = slots.find(id => C.SLOT_VIEW[id] === 'onboard' && id !== 'cockpitFront');
  const row = lv && C.BOARD_ROWS.find(r => lv.boardRows[r].includes(deal.brand));
  return { deal, year, active, slots, slot, onboard, row };
}

// view state kept across refreshes
let tab = 'portfolio'; let filter = 'open'; let sector = 'all'; let query = ''; let limit = 30;
// The open position the market is filtered to: { slot } for one position, { area } for an area ('all' for every open position), or null.
let want = null; let jump = false;

registerScreen({
  id: 'sponsors', title: 'Partners', group: 'commercial', order: 1, icon: 'handshake',
  badge: (state) => {
    try {
      const talks = Object.values((state.commercial && state.commercial.talks) || {}).filter((t) => t.status === 'accepted').length;
      const due = state.phase === 'offseason' ? C.renewals(state, state.teamId).filter((d) => C.renewalOutlook(state, d).stance !== 'leaving').length : 0;
      return talks + due || null;
    } catch (e) { return null; }
  },
  render(root, ctx) {
    style();
    const st = ctx.state; if (!st) return;
    const teamId = st.teamId; const season = st.season;
    if (ctx.params.tab) { tab = ctx.params.tab; delete ctx.params.tab; }
    // open positions: counted by area here, and the market can be narrowed to the brands that would sign for one
    const op = safe(() => C.openPositions(st, teamId), null);
    const showMarketFor = (w) => { want = w; tab = 'market'; filter = 'open'; sector = 'all'; query = ''; limit = 30; jump = true; };
    if (ctx.params.slot || ctx.params.area) {
      const sl = ctx.params.slot; const ar = ctx.params.area; delete ctx.params.slot; delete ctx.params.area;
      showMarketFor(sl && C.slotById[sl] ? { slot: sl } : { area: C.SLOT_GROUPS.some((g) => g.id === ar) ? ar : 'all' });
    }
    /** The open positions the market is narrowed to, best first. Empty once they are filled: the filter then lets go. */
    const wantSlots = () => (!want || !op ? [] : want.slot ? (op.slots[want.slot] && op.slots[want.slot].state === 'open' ? [want.slot] : [])
      : op.areas.filter((a) => want.area === 'all' || a.id === want.area).flatMap((a) => a.slots));
    if (want && !wantSlots().length) want = null;
    const port = safe(() => C.portfolio(st, teamId), []);
    const fc = safe(() => C.forecast(st, teamId, 5), []);
    const now = fc[0] || { total: 0, byTier: {}, count: 0, expiring: [] }; const next = fc[1] || null;
    const ren = safe(() => C.renewals(st, teamId), []);
    const talks = Object.values((st.commercial && st.commercial.talks) || {}).filter((t) => t.teamId === teamId && (t.status === 'open' || t.status === 'accepted'));
    const placed = Object.fromEntries(safe(() => C.placements(st, teamId), []).map((p) => [p.brand, p]));
    const fin = st.teams[teamId].finance || {};
    // January and February of the first season were paid before the career began (finance.season.pre): they count as received
    const pre = (((fin.season || {}).pre || {}).income || {}).sponsors || 0;
    const paid = pre + (fin.ledger || []).filter((e) => e.cat === 'sponsors' && String(e.date).slice(0, 4) === String(season)).reduce((a, e) => a + e.amount, 0);
    // one row per brand: a renewal or a new agreement that follows the running deal is shown on the same line
    const nextOf = new Map(); const folded = new Set();
    for (const d of port) {
      if (d.owner || !C.isActive(d, season)) continue;
      const nx = port.filter((x) => x !== d && x.brand === d.brand && !x.owner && x.start > season).sort((a, b) => a.start - b.start)[0];
      if (nx) { nextOf.set(d.id, nx); folded.add(nx.id); }
    }
    const lastYear = (d) => d.end;
    const layoutYear = C.layoutSeason(st);
    // the title place for next season (update 16): who holds it, and which partners want it or can be offered it
    const ti = safe(() => C.titleInterest(st, teamId), null); const titleOpen = !!(ti && ti.open);
    const titleRow = (brand) => (titleOpen ? ti.list.find((x) => x.brand === brand) || null : null);
    const stepLive = (brand) => { const t = C.talksWith(st, brand); return !!(t && t.step && (t.status === 'open' || t.status === 'accepted')); };
    const nextText = (d) => { const nx = nextOf.get(d.id); return nx ? `Signed ${span(nx.start, nx.end)} · ${fmtMoney(C.feeIn(nx, nx.start))}${nx.tier !== d.tier ? ` as ${nx.source === 'engine' ? 'works' : TIER_SHORT[nx.tier].toLowerCase()} partner` : ''}` : null; };
    const open = (brand, opts) => termSheet(ctx, brand, opts);

    // ------------------------------------------------------------------ summary
    const signed = ctx.params.signed && signedPlacement(st, ctx.params.signed);
    delete ctx.params.signed;
    function receipt() {
      if (!signed) return null;
      const { deal, year, active, slots, slot, onboard, row } = signed;
      const where = !active ? `The ${year} layout is unchanged. This deal starts in ${deal.start}.`
        : slot ? `${plural(slots.length, 'position')} on the ${year} layout, including ${C.slotById[slot].label.toLowerCase()}.`
        : row ? `Listed on the ${year} partner board, ${ROW_NAME[row]}.` : boardText(deal);
      return ui.card({ pad: false }, h('div.sponsors-talk.sponsors-signed', { role: 'status' },
        plate(deal.brand), h('p', h('b', `${C.brandName(deal.brand)} signed · ${C.TIER_LABEL[deal.tier]}`),
          `${fmtMoney(deal.value)} a year, ${span(deal.start, deal.end)}. ${where}`),
        h('div.row',
          onboard && onboard !== slot ? ui.btn('On board', { kind: 'secondary', onClick: () => ctx.nav('livery', { slot: onboard }) }) : null,
          slot ? ui.btn('View livery', { kind: 'primary', icon: 'palette', onClick: () => ctx.nav('livery', { slot }) })
            : row ? ui.btn('View board', { kind: 'primary', onClick: () => ctx.nav('livery', { group: 'board' }) }) : null)));
    }
    const titleDeal = port.find((d) => d.tier === 'title' && !d.owner && C.isActive(d, season));
    const endValue = now.expiring.reduce((a, e) => a + e.value, 0);
    const inSeason = !(st.phase === 'offseason' || !monthsLeft(st)); const toCome = inSeason ? Math.round(now.total * monthsLeft(st) / 12) + owedFees(st, season) : 0; const payable = paid + toCome;
    const summary = ui.card({},
      h('div.stats-row',
        ui.stat({ label: `Partner fees ${season}`, value: fmtMoney(inSeason ? payable : now.total), sub: !inSeason ? `Paid monthly. ${fmtMoney(paid)} received` : `Paid monthly. ${fmtMoney(paid)} received, ${fmtMoney(toCome)} to come.${Math.abs(now.total - payable) >= 50e3 ? ` Contracts add up to ${fmtMoney(now.total)} for a full year.` : ''}`, size: 'lg' }),
        ui.stat({ label: `Contracted for ${season + 1}`, value: fmtMoney(next ? next.total : 0), sub: next ? `${plural(next.count, 'deal')} already signed` : null, tone: next && next.total < now.total * 0.8 ? 'warn' : null }),
        ui.stat({ label: 'Partners', value: now.count, sub: titleDeal ? `Title partner ${C.brandName(titleDeal.brand)}` : 'No title partner' }),
        ui.stat({ label: `Ending after ${season}`, value: now.expiring.length, sub: now.expiring.length ? `${fmtMoney(endValue)} a year at stake` : 'Nothing to renew', tone: now.expiring.length ? 'warn' : null })));

    const talksCard = talks.length ? ui.card({ title: 'Talks in progress', pad: false },
      h('div.sponsors-talks', talks.map((t) => {
        const pos = t.status === 'accepted' ? t.agreed : t.counter || t.ask;
        return h('div.sponsors-talk', plate(t.brand, 'sm'),
          h('p', h('b', C.brandName(t.brand)), t.status === 'accepted' ? ` has agreed ${fmtMoney(pos.value)} a year for ${plural(pos.years, 'year')}. The deal is ready to sign.` : ` is at ${fmtMoney(pos.value)} a year. ${plural(t.max - t.round, 'proposal')} left.`),
          ui.btn(t.status === 'accepted' ? 'Review and sign' : 'Resume', { kind: t.status === 'accepted' ? 'primary' : 'secondary', size: 'sm', onClick: () => open(t.brand) }));
      }))) : null;

    // ------------------------------------------------------------------ open positions, by area, each with the tap that fills one
    const stuck = op ? op.waiting.filter((w) => !w.fits.length && !w.owed) : [];
    const openAreas = op ? op.areas.filter((a) => a.open) : [];
    const bd = op && op.board ? op.board : null; const boardFreeN = bd ? bd.top.free + bd.row.free : 0;
    /** One tap puts a waiting partner in an open position. While the season runs that cannot be undone, so it is asked first. */
    async function placeNow(a) {
      const nm = C.brandName(a.place.brand); const label = C.slotById[a.place.slot].label.toLowerCase();
      if (!op.layoutOpen) {
        const yes = await ctx.ask({ title: `Place ${nm}`, text: `${nm} goes on the ${label}. The layout is fixed while the season runs: the logo cannot be moved or taken off until after the last race.`, yes: `Place ${nm}`, no: 'Not now' });
        if (!yes) return;
      }
      const r = C.assignSlot(st, a.place.slot, a.place.brand);
      if (!r.ok) { ctx.toast(r.reason, 'warn'); return; }
      ctx.changed(); ctx.toast(`${nm} is on the ${label}.`, 'pos'); ctx.refresh();
    }
    const openCard = openAreas.length || stuck.length || boardFreeN ? ui.card({
      title: 'Open positions', sub: op.total ? `${plural(op.total, 'position')} on the ${op.season} car, kit, garage and pit wall ${op.total === 1 ? 'has' : 'have'} no partner. A new partner pays for one.` : `Every position is taken for ${op.season}.`,
      actions: ui.btn('Placement', { kind: 'ghost', size: 'sm', iconRight: 'chevron-right', onClick: () => ctx.nav('livery', { tab: 'place' }) }) },
    openAreas.length || boardFreeN ? h('div.sponsors-open', openAreas.map((a) => h('div.sponsors-open-a', { 'data-area': a.id },
      h('header', h('span', a.label), h('b', `${a.open} open`)),
      h('small', a.place ? `${C.brandName(a.place.brand)} is waiting for a position. The ${C.slotById[a.place.slot].label.toLowerCase()} fits it.` : a.market ? `${plural(a.market, 'brand')} would sign for one. ${C.VIS_LABEL[a.vis]}, ${pricePct(a.vis)} price point.` : 'A current partner can add its logo.'),
      a.place ? ui.btn(C.brandName(a.place.brand).length <= 12 ? `Place ${C.brandName(a.place.brand)}` : 'Place it', { kind: 'primary', size: 'sm', onClick: () => placeNow(a) })
        : a.market ? ui.btn('Find a partner', { kind: 'secondary', size: 'sm', onClick: () => { showMarketFor({ area: a.id }); ctx.refresh(); } })
        : ui.btn('Choose a partner', { kind: 'secondary', size: 'sm', onClick: () => ctx.nav('livery', { group: a.id }) }))),
    boardFreeN ? h('div.sponsors-open-a', { 'data-area': 'board' },
      h('header', h('span', 'Partner board'), h('b', `${boardFreeN} free`)),
      h('small', `${bd.top.free} of ${bd.top.places} places free in the headline row (${pct(C.BOARD.top.price)} price point) and ${bd.row.free} of ${bd.row.places} free in the standard row (${pct(C.BOARD.row.price)}), in ${op.season}.`),
      ui.btn('See the board', { kind: 'secondary', size: 'sm', onClick: () => ctx.nav('livery', { tab: 'place', group: 'board' }) })) : null) : null,
    stuck.slice(0, 3).map((w) => h('div.sponsors-stuck', plate(w.brand, 'sm'),
      h('p', h('b', C.brandName(w.brand)), ` pays for a position and has none, and every position it could take is filled. ${op.layoutOpen ? 'Move a logo to make room for it.' : 'Logos can move after the last race.'}`),
      op.layoutOpen ? ui.btn('Make room', { kind: 'secondary', size: 'sm', onClick: () => ctx.nav('livery', { brand: w.brand }) }) : null))) : null;

    // ------------------------------------------------------------------ levels and their limits, this season and the next
    const lim = safe(() => C.levelLimits(st, teamId, season), []); const limNext = safe(() => C.levelLimits(st, teamId, season + 1), []);
    const boardOnly = (tier, y) => port.filter((d) => d.tier === tier && !d.owner && C.isActive(d, y) && C.isAssociate(d)).length;
    const boardOnlyAll = C.TIERS.reduce((n, t) => n + boardOnly(t, season), 0);
    const limitsCard = lim.length ? ui.card({ title: 'Levels and places', sub: `How many partners with a position each level can hold, how many places each board row has, and how many are taken in ${season}.` },
      h('div.sponsors-limits', lim.map((l, i) => { const n = limNext[i] || l; const bo = l.tier ? boardOnly(l.tier, season) : 0; return h('div.sponsors-limit', { class: l.taken >= l.limit && 'full', 'data-level': l.id },
        h('span', l.row ? `Board, ${ROW_NAME[l.row]}` : l.label), h('b', `${l.taken} of ${l.limit}`, h('i', ` taken in ${season}`)),
        bo ? h('small.more', `${bo} more on the board only`) : null,
        h('small', `${n.taken} of ${n.limit} taken for ${season + 1}`)); })),
      h('p.sponsors-ts-note', `${boardOnlyAll ? `A level counts the partners that hold a position. ${plural(boardOnlyAll, 'partner')} with a board place only ${boardOnlyAll === 1 ? 'counts' : 'count'} in the board rows. ` : ''}A renewal never counts against the limit of its own level, so a principal partner can always renew as one. The principal limit is ${C.TIER_CAPACITY.principal}, or one more than you have signed if that is higher.`)) : null;

    // ------------------------------------------------------------------ portfolio
    function dealDetail(d) {
      const info = safe(() => C.dealInfo(teamId, d.brand)); const when = layoutStatus(d, layoutYear);
      const p = (!when && placed[d.brand]) || { slots: [], exposure: 0, entitled: 0 };
      const nx = nextOf.get(d.id) || null;
      const b = C.brandById[d.brand] || {}; const bo = d.bonus || {}; const cons = Object.entries(bo.constructors || {}); const vis = C.visOf(d);
      const bonusText = [bo.win ? `${fmtMoney(bo.win)} a win` : null, bo.podium ? `${fmtMoney(bo.podium)} a podium` : null, bo.points ? `${fmtMoney(bo.points)} a points finish` : null,
        cons.length ? cons.map(([k, v]) => `${fmtMoney(v)} for ${ORD[k]}`).join(', ') + ' in the championship' : null].filter(Boolean);
      const fee = C.feeIn(d, Math.max(d.start, season));
      const cost = d.owner ? 0 : safe(() => C.terminationCost(st, d.id), 0);
      const out = d.end === season && !d.owner && !nx ? safe(() => C.renewalOutlook(st, d)) : null;
      // the title for next season: this partner wants it, can be offered it, or cannot take it (and why)
      const tOf = titleOpen && !d.owner && d.tier !== 'title' && !nx && C.isActive(d, season) ? safe(() => C.titleOffer(st, d.brand, teamId), null) : null; const tRow = titleRow(d.brand);
      const titleBox = !tOf ? null : tOf.ok
        ? h('div.sponsors-want', h('p', h('b', tRow && tRow.wants ? `Wants the title for ${ti.season}` : `Title partner for ${ti.season}`),
          `${tRow ? `${C.brandName(d.brand)} would open near ${fmtMoney(tRow.opens)} a year. ` : ''}${d.end >= ti.season ? `Its deal to ${d.end} would end with ${ti.season - 1} at no fee.` : 'Its positions would come free.'}`),
        ui.btn(stepLive(d.brand) ? 'Resume talks' : 'Offer the title', { kind: 'secondary', size: 'sm', onClick: () => { close(); setTimeout(() => open(d.brand, { title: true }), 180); } }))
        : h('p.muted.sponsors-notitle', `Title for ${ti.season}: ${tOf.reason}`);
      const close = ctx.modal({
        kicker: d.owner ? 'Owner' : C.TIER_LABEL[d.tier], title: C.brandName(d.brand), wide: false,
        body: [
          h('div.sponsors-detail-head', plate(d.brand, 'lg'), h('p', (info && info.role) || (b.sector ? C.sectorName(b.sector) : ''), b.basis && !info ? `. ${b.basis}` : '')),
          ui.kv([
            d.owner ? ['Role', "The team's own branding, not a paid partnership"] : ['Annual fee', h('b.num', fmtMoney(fee) + (d.esc ? `, rising ${d.esc}% a year` : ''))],
            ['Term', d.owner ? span(d.start, d.end) : termDates(d)],
            d.signedOn ? ['Signed', fmtDate(d.signedOn)] : null,
            nx ? [`From ${nx.start}`, `${fmtMoney(C.feeIn(nx, nx.start))} a year${nx.tier !== d.tier ? ` as ${nx.source === 'engine' ? 'works partner' : C.TIER_LABEL[nx.tier].toLowerCase()}` : ''}, ${span(nx.start, nx.end)}. Already signed.`] : null,
            !d.owner ? ['Performance bonuses', bonusText.length ? bonusText.join(' · ') : 'None'] : null,
            d.naming ? ['Naming rights', 'Yes, the brand is part of the team name'] : null,
            d.exclusive ? ['Exclusivity', `${C.sectorName(d.exclusive)} is closed to other brands`] : null,
            !d.owner ? ['Visibility class', `${classText(d)}${d.signed === 'real' || d.rate === 'real' ? '' : `, ${pointPct(d)} of an on car fee`}`] : null,
            ['Guaranteed by contract', (d.slots || []).length ? slotLabels(d.slots).join(', ') + (C.boardOf(d) ? `, and a place in the ${ROW_NAME[C.boardOf(d)]} of the partner board` : '') : vis === 'associate' && !d.owner ? (C.boardOf(d) ? `A place in the ${ROW_NAME[C.boardOf(d)]} of the partner board` : 'No position and no listing') : 'No fixed position'],
            [`${layoutYear} placement`, when || (p.slots.length ? slotLabels(p.slots).join(', ') : p.row ? `Board, ${ROW_NAME[p.row]}` : vis === 'associate' ? boardText(d) : 'No logo placed')],
            !d.owner ? ['Satisfaction', h('b', { class: `tone-${satTone(d.satisfaction)}` }, `${Math.round(d.satisfaction)} of 100`)] : null,
          ].filter(Boolean)),
          !d.owner && vis !== 'associate' && p.exposure < p.entitled ? ui.note(`${C.brandName(d.brand)} is getting less exposure than its deal is worth. Give it a position on the Livery screen or its satisfaction will fall.`, 'warn') : null,
          !d.owner && vis !== 'associate' && !p.slots.length && p.exposure >= p.entitled && C.isActive(d, C.layoutSeason(st)) ? ui.note(`${C.brandName(d.brand)} pays for a position and has no logo placed. Its deal names no position, so any open one its level may hold will do.`, 'warn') : null,
          !when && !d.owner && vis === 'associate' && C.boardOf(d) && C.restriction(d.brand) !== 'nicotine' ? ui.note(`${C.brandName(d.brand)} has a place on the partner board and no position of its own. At renewal you can offer it a new position and the fee will follow.`, 'info') : null,
          out ? ui.note(out.text, STANCE_TONE[out.stance] === 'neg' ? 'neg' : STANCE_TONE[out.stance] === 'warn' ? 'warn' : 'info') : null,
          titleBox,
          info && info.reported ? h('p.muted', { style: { fontSize: '13px' } }, `Reported: ${info.reported}`) : d.est && d.signed === 'real' ? h('p.muted', { style: { fontSize: '13px' } }, 'The fee is an estimate. The real terms are not public.') : null,
        ],
        actions: [
          !d.owner ? { label: 'End the deal', kind: 'ghost', onClick: () => { endDeal(d, cost); } } : null,
          !when && (d.owner || vis !== 'associate') ? { label: 'Placement', kind: 'secondary', icon: 'palette', onClick: () => { ctx.nav('livery', { brand: d.brand }); } } : null,
          out && out.stance !== 'leaving' ? { label: 'Renew', kind: 'primary', onClick: () => { setTimeout(() => open(d.brand), 180); } } : { label: 'Close', kind: 'primary' },
        ].filter(Boolean),
      });
      return close;
    }
    async function endDeal(d, cost) {
      const name = C.brandName(d.brand);
      const yes = await ctx.ask({ title: `End the ${name} deal`, text: `Cancel the contract for ${termDates(d)}? ${name} receives ${fmtMoney(cost)} in compensation and will not talk to the team for some time. Any other signed term is unchanged.`, yes: `Pay ${fmtMoney(cost)} and end it`, no: 'Keep the deal', danger: true });
      if (!yes) return;
      const r = C.terminate(st, d.id);
      if (r == null) { ctx.toast('The team cannot cover the compensation right now.', 'neg'); return; }
      ctx.toast(`${name} deal ended. ${fmtMoney(r)} paid.`, 'info'); ctx.changed(); ctx.refresh();
    }

    function portfolioTab() {
      const rows = port.filter((d) => !folded.has(d.id));
      const table = ui.table({
        cls: 'sponsors-pt', rows, onRow: dealDetail, empty: 'The team has no partners. Open the market to sign the first one.',
        columns: [
          { key: 'brand', label: 'Partner', sort: (d) => C.brandName(d.brand), sortFirst: 'asc', render: (d) => { const info = safe(() => C.dealInfo(teamId, d.brand)); const b = C.brandById[d.brand] || {}; const wish = !d.owner && C.isActive(d, season) && (titleRow(d.brand) || {}).wants; return h('div.sponsors-brand', plate(d.brand), h('div', nameTag(d.brand), wish ? h('small.sponsors-wish', 'Wants the title') : null, h('small.sponsors-sub-w', (info && info.role) || (b.sector ? C.sectorName(b.sector) : '')), h('small.sponsors-sub-n', { class: [lastYear(d) === season && 'end', nextOf.has(d.id) && 'wrap'] }, d.owner ? 'Owner' : `${TIER_SHORT[d.tier]} · ${VIS_SHORT[C.visOf(d)]} · ${d.start > season ? `from ${d.start}` : lastYear(d) === season ? (d.leaving ? 'leaving' : `ends ${season}`) : `to ${lastYear(d)}`}${nextOf.has(d.id) ? ` · ${nextText(d)}` : ''}`))); } },
          { key: 'tier', label: 'Level and class', hide: 'sm', sort: (d) => -C.tierRank(d.tier) * 10 - (d.owner ? 10 : C.VIS.indexOf(C.visOf(d))), render: (d) => h('span.sponsors-lvl', tierPill(d), d.owner ? null : h('small', `${C.visOf(d) === 'associate' ? boardText(d) : C.VIS_LABEL[C.visOf(d)]}${d.signed === 'real' || d.rate === 'real' ? '' : ` · ${pointPct(d)}`}`)) },
          { key: 'value', label: 'A year', num: true, sort: (d) => (d.owner ? -1 : C.feeIn(d, Math.max(d.start, season))), render: (d) => (d.owner ? h('span.muted', '') : fmtMoney(C.feeIn(d, Math.max(d.start, season)))) },
          { key: 'end', label: 'Term', num: true, hide: 'sm', sort: (d) => lastYear(d), render: (d) => h('span.sponsors-term', span(d.start, lastYear(d)), nextOf.has(d.id) ? h('small', nextText(d)) : d.start > season ? h('small', `Starts ${d.start}`) : d.end === season ? h('small.end', d.leaving ? 'Leaving' : 'Ends this season') : h('small', `${plural(d.end - season, 'season')} after this`)) },
          { key: 'place', label: `Placement ${layoutYear}`, hide: 'md', render: (d) => {
            const active = C.isActive(d, layoutYear) ? d : nextOf.get(d.id) || d;
            const when = layoutStatus(active, layoutYear), p = placed[d.brand];
            return h('span.sponsors-place', when ? h('span.muted', when) : p && p.slots.length ? slotLabels(p.slots).slice(0, 2).join(', ') + (p.slots.length > 2 ? ` +${p.slots.length - 2}` : '') : active.owner ? '' : C.visOf(active) === 'associate' ? h('span.muted', boardText(active)) : h('span.owed', 'No logo placed'));
          } },
          { key: 'satisfaction', label: 'Satisfaction', hide: 'sm', sort: (d) => (d.owner ? -1 : d.satisfaction), width: 150, render: (d) => (d.owner ? '' : h('div.sponsors-sat', ui.bar({ value: d.satisfaction, tone: satTone(d.satisfaction), height: 6 }), h('b', Math.round(d.satisfaction)))) },
        ],
      });
      const tiers = C.TIERS.map((t) => ({ t, v: now.byTier[t] || 0, n: port.filter((d) => d.tier === t && !d.owner && C.isActive(d, season)).length }));
      const byTier = ui.card({ title: 'Income by level', sub: `${season} contracted fees, paid monthly. ${fmtMoney(paid)} received so far.` },
        ui.bar({ max: Math.max(1, now.total), height: 12, segments: tiers.map((x) => ({ value: x.v, color: TIER_COLOR[x.t], label: TIER_PLURAL[x.t] })) }),
        h('div.sponsors-legend', tiers.map((x) => h('div', h('i', { style: { background: TIER_COLOR[x.t] } }), h('span', TIER_PLURAL[x.t], ' ', h('small', x.n ? `${x.n}` : 'none')), h('b', fmtMoney(x.v))))));
      const byYear = ui.card({ title: 'Income by year', sub: 'Signed deals only. What ends, and when.' },
        h('div.sponsors-yeargrid', ui.chart.columns({ height: 190, format: (v) => fmtMoney(v), items: fc.map((y) => ({ label: String(y.season), value: y.total, color: y.season === season ? 'var(--team-r)' : 'rgba(255,255,255,0.28)' })) }),
        h('div.sponsors-years', fc.slice(0, 4).map((y) => {
          const sum = y.expiring.reduce((a, e) => a + e.value, 0); const names = y.expiring.slice(0, 4).map((e) => C.brandName(e.brand));
          return h('div.sponsors-year', h('b', y.season), h('p', y.expiring.length ? ['Ends: ', names.join(', '), y.expiring.length > 4 ? h('i', ` and ${y.expiring.length - 4} more`) : null] : h('i', 'No deal ends')), h('span', { class: !sum && 'none' }, sum ? `${fmtMoney(sum)} a year` : ''));
        }))));
      return h('div.stack',
        ui.card({ title: 'Portfolio', sub: `${plural(now.count, 'partner')} this season. Select one for its terms.`, pad: false, actions: ui.btn('Find partners', { kind: 'primary', size: 'sm', icon: 'plus', onClick: () => { tab = 'market'; want = null; ctx.refresh(); } }) }, table),
        ui.grid({ cols: '1-2' }, byTier, byYear));
    }

    // ------------------------------------------------------------------ market
    function marketTab() {
      const slots = wantSlots();
      const all = want ? safe(() => C.marketFor(st, teamId, slots), []) : safe(() => C.prospects(st, teamId), []);
      const posLabel = (id) => C.slotById[id].label.toLowerCase();
      const wantText = !want ? '' : slots.length === 1 ? `Brands for the ${posLabel(slots[0])}`
        : want.area === 'all' ? `Brands for the ${slots.length} open positions` : `Brands for the ${slots.length} open ${GROUP_SHORT[want.area].toLowerCase()} positions`;
      const sectors = [...new Set(all.map((p) => p.sector))].map((id) => ({ value: id, label: C.sectorName(id) })).sort((a, b) => a.label.localeCompare(b.label));
      const openCount = all.filter((p) => p.open).length;
      const search = ui.input({ label: 'Search', value: query, placeholder: 'Brand name', onInput: (v) => { query = v; limit = 30; redraw(); } });
      search.classList.add('sponsors-search');
      const holder = h('div');
      function redraw() {
        const qq = query.trim().toLowerCase();
        const l2 = all.filter((p) => (want || filter === 'open' ? p.open : true) && (sector === 'all' || p.sector === sector) && (!qq || C.brandName(p.brand).toLowerCase().includes(qq)));
        mount(holder, tableOf(l2.slice(0, limit)), l2.length > limit ? h('div.sponsors-more', ui.btn(`Show ${Math.min(30, l2.length - limit)} more of ${l2.length}`, { kind: 'ghost', onClick: () => { limit += 30; redraw(); } })) : null);
      }
      /* Where failed talks stand, under the brand name wherever the commercial team column does not fit. */
      function talkLine(p) {
        const ts = C.talkState(st, p.brand);
        if (ts.waiting && !p.open) { const m = /^(.*?)(\d{1,2} [A-Z][a-z]{2} \d{4})$/.exec(C.waitText(p.brand, ts)); return h('small.sponsors-sub-talk', m ? [m[1], h('span.sponsors-nw', `${m[2]}.`)] : `${C.waitText(p.brand, ts)}.`); }
        if (ts.retry && p.open) return h('small.sponsors-sub-talk', `Second and last attempt. ${C.brandName(p.brand)} remembers where the talks ended.`);
        return null;
      }
      function tableOf(rows) {
        return ui.table({
          cls: 'sponsors-mt', rows, onRow: (p) => { if (p.open) open(p.brand, { slot: p.slot }); else ctx.toast(`${p.hard[0] || p.blockers[0]}.`, 'warn'); },
          empty: want ? 'No brand matches. Try another sector, or all brands.' : filter === 'open' ? 'No brand matches. Try all brands, or another sector.' : 'No brand matches.',
          columns: [
            { key: 'brand', label: 'Brand', sort: (p) => C.brandName(p.brand), sortFirst: 'asc', render: (p) => h('div.sponsors-brand.mk', plate(p.brand), h('div', h('b', C.brandName(p.brand)), h('small.sponsors-sub-w', C.sectorName(p.sector), p.withTeam ? ` · with ${(st.teams[p.withTeam] || {}).short || p.withTeam}${p.until ? ` to ${p.until}` : ''}` : ''), h('small.sponsors-sub-n', p.open ? [`${TIER_SHORT[p.tier || p.maxTier]}${p.vis ? ' · ' + VIS_SHORT[p.vis] : ''}${p.slot ? ' · ' + C.slotById[p.slot].label : ''}`, h('span.hide-lg.sponsors-sub-val', `Up to ${fmtMoney(p.estValue[1])}`)] : p.withTeam ? `With ${(st.teams[p.withTeam] || {}).short || p.withTeam}${p.until ? ` to ${p.until}` : ''}` : C.sectorName(p.sector)), talkLine(p))) },
            { key: 'interest', label: 'Interest', sort: true, width: 150, render: (p) => h('div.sponsors-int', ui.bar({ value: p.interest, tone: p.interest >= 60 ? 'pos' : p.interest >= 35 ? 'warn' : 'neg', height: 6 }), h('b', Math.round(p.interest))) },
            { key: 'maxTier', label: 'Opens as', hide: 'sm', sort: (p) => -C.tierRank(p.tier || p.maxTier) * 10 - (p.vis ? C.VIS.indexOf(p.vis) : 9), render: (p) => h('span.sponsors-lvl', ui.pill(TIER_SHORT[(p.open && p.tier) || p.maxTier], TIER_TONE[(p.open && p.tier) || p.maxTier]), p.vis && p.open ? h('small', `${p.slot ? C.slotById[p.slot].label : p.vis === 'associate' ? (p.board === 'top' ? 'Board, headline row' : p.board === 'row' ? 'Board, standard row' : 'Rights only') : C.VIS_LABEL[p.vis]} · ${pct(C.visPrice(p.vis, p.board))}`) : null) },
            { key: 'est', label: 'Worth a year', num: true, hide: 'sm', sort: (p) => p.estValue[1], render: (p) => h('span.sponsors-est', `${fmtMoney(p.estValue[0])} to ${fmtMoney(p.estValue[1])}`) },
            { key: 'why', label: want ? 'Position' : 'Commercial team', hide: 'md', render: (p) => (p.slot
              ? h('span.sponsors-why', `Would take the ${posLabel(p.slot)}${p.start > season ? ` from ${p.start}` : ''}${p.slots.length > 1 ? `, with ${plural(p.slots.length - 1, 'more position')}` : ''}.`)
              : p.open
              ? h('span.sponsors-why', p.blockers[0] ? `${p.blockers[0]}.` : p.reasons[0] ? `${p.reasons[0].text}.` : 'No special ties to the team.')
              : h('span.sponsors-why.blocked', `${p.hard[0] || p.blockers[0]}.`)) },
            { key: 'act', label: '', render: (p) => { const t = C.talksWith(st, p.brand); const live = t && (t.status === 'open' || t.status === 'accepted'); return p.open ? ui.btn(live ? 'Resume' : 'Talk', { kind: live ? 'primary' : 'secondary', size: 'sm', onClick: () => open(p.brand, { slot: p.slot }) }) : h('span.muted', { title: p.hard[0] || '' }, ui.icon('lock', { size: 16 })); } },
          ],
        });
      }
      redraw();
      return h('div.stack',
        want ? h('div.sponsors-want', h('p', h('b', wantText), `${plural(all.length, 'brand')} would sign for ${slots.length === 1 ? 'that position' : 'one of them'} alone. It is the only position on the term sheet when you open talks.`),
          ui.btn('All brands', { kind: 'secondary', size: 'sm', icon: 'x', onClick: () => { want = null; ctx.refresh(); } })) : null,
        h('div.sponsors-filters',
          want ? null : ui.segmented({ label: 'Show', value: filter, options: [{ value: 'open', label: `Open (${openCount})` }, { value: 'all', label: `All (${all.length})` }], onChange: (v) => { filter = v; limit = 30; redraw(); } }),
          ui.select({ label: 'Sector', value: sector, options: [{ value: 'all', label: 'All sectors' }, ...sectors], onChange: (v) => { sector = v; limit = 30; redraw(); } }),
          search),
        ui.card({ pad: false, title: 'Brands', sub: want ? 'Real companies. Interest and value are for this team, for the open position alone.' : 'Real companies. Interest and value are for this team, this season, for the package the brand would open with.' }, holder));
    }

    // ------------------------------------------------------------------ renewals
    /** One comparable term sheet per brand. Only live title negotiations replace the opening bid. */
    function titleCard() {
      if (!titleOpen) {
        const signed = C.titleSeat(st, teamId).next;
        if (!signed || signed.start <= season) return null;
        const rights = [...(signed.naming ? ['Naming rights'] : []), ...slotLabels(signed.slots || [])];
        return ui.card({ title: `Title partner confirmed · ${signed.start}`, sub: termDates(signed), pad: false },
          h('div.sponsors-row',
            h('div.sponsors-brand', plate(signed.brand), h('div', h('b', C.brandName(signed.brand)), h('small', `${fmtMoney(C.feeIn(signed, signed.start))} a year`))),
            h('div.sponsors-row-mid', h('p', rights.join(' · ') || 'No fixed positions')),
            h('div.sponsors-row-act', ui.btn('View contract', { size: 'sm', onClick: () => dealDetail(signed) }))));
      }
      const S = ti.season, inc = ti.incumbent;
      const existing = inc && inc.offer ? [inc, ...ti.list] : ti.list;
      const market = C.titleMarket(st, teamId);
      const list = [...existing, ...market].map(x => {
        const t = C.talksWith(st, x.brand);
        const pos = t && (t.status === 'accepted' ? t.agreed : t.status === 'open' ? t.counter || t.ask : null);
        const live = pos && pos.tier === 'title' && pos.start === S;
        const other = pos && !live && (t.status === 'accepted' || t.round);
        return { x, offer: live ? pos : x.offer, live, other, agreed: live && t.status === 'accepted' };
      }).sort((a, b) => b.offer.value - a.offer.value || b.x.interest - a.x.interest);
      const prior = inc ? `${C.brandName(inc.brand)} pays ${fmtMoney(inc.today)} a year until 31 Dec ${season}. ` : '';
      const status = !inc || inc.offer ? '' : inc.next ? `Its next contract is already signed. ` : inc.leaving ? 'It will not renew. ' : 'It is not offering title terms. ';
      if (!list.length) return ui.card({ title: `Title partner for ${S}`, sub: prior + status + 'No title proposals are available right now. Check again after the next race.' });
      const shortlist = new Set([
        ...list.filter(r => r.x.deal && r.x !== inc).slice(0, 2),
        ...list.filter(r => !r.x.deal).slice(0, 3),
      ]);
      const holder = h('div');
      let show = 'best', count = 8;
      function bid({ x, offer, live, agreed, other }) {
        const delta = inc ? offer.value - inc.today : null;
        const type = x === inc ? 'Current title partner' : x.deal ? C.TIER_LABEL[x.tier] : 'New bidder';
        const positions = slotLabels(offer.slots);
        return h('div.sponsors-bid', { class: x === inc && 'sponsors-bid-holder' },
          h('div.sponsors-brand', plate(x.brand, 'sm'), h('div', h('b', C.brandName(x.brand)), h('small', type),
            x.deal && x !== inc ? h('small', `${fmtMoney(x.today)} now · to ${x.deal.end}`) : !x.deal ? h('small', `Interest ${Math.round(x.interest)}/100`) : null)),
          h('div', h('strong', fmtMoney(offer.value)), h('small', { class: delta > 0 ? 'pos' : delta < 0 ? 'neg' : '' },
            !inc ? 'per year' : !delta ? 'Same as today' : `${delta > 0 ? '+' : '-'}${fmtMoney(Math.abs(delta))} vs title`)),
          h('div', h('b', span(S, S + offer.years - 1)), h('small', { class: agreed && 'pending' },
            agreed ? 'Agreed, not signed' : live ? 'In talks' : plural(offer.years, 'season'))),
          h('div.sponsors-bid-pack', h('span', offer.naming ? 'Naming rights' : 'No naming rights'),
            h('small', { title: positions.join(', ') }, positions.slice(0, 2).join(', ') + (positions.length > 2 ? ` +${positions.length - 2}` : ''))),
          ui.btn(agreed ? 'Review & sign' : live || other ? 'Resume talks' : 'Negotiate', {
            size: 'sm', kind: agreed ? 'primary' : 'secondary', onClick: () => open(x.brand, { title: !other }),
          }));
      }
      function draw() {
        const rows = show === 'best'
          ? list.filter(r => r.live || r.x === inc || shortlist.has(r))
          : list.filter(r => show === 'all' || (show === 'team' ? r.x.deal : !r.x.deal));
        mount(holder,
          h('div.sponsors-bid.sponsors-bid-label', h('span', 'Partner'), h('span', 'Annual fee'), h('span', 'Term'), h('span.sponsors-bid-pack', 'Rights & positions'), h('span', '')),
          rows.slice(0, count).map(bid),
          rows.length > count ? h('div.sponsors-more', ui.btn('Show more offers', { size: 'sm', kind: 'ghost', onClick: () => { count += 8; draw(); } })) : null);
      }
      draw();
      return ui.card({ title: `Compare title offers · ${S}`, pad: false,
        sub: prior + status + `Sign by 31 Dec ${season}. Only one title partner can sign for ${S}.` },
        h('div.sponsors-bid-tools',
          ui.segmented({ label: 'Compare', value: show, options: [
            { value: 'best', label: 'Shortlist' },
            existing.length ? { value: 'team', label: `Partners (${existing.length})` } : null,
            market.length ? { value: 'new', label: `New (${market.length})` } : null,
            { value: 'all', label: 'All' },
          ].filter(Boolean), onChange: (v) => { show = v; count = 8; draw(); } }),
          h('p', `Highest annual fee first · starts 1 Jan ${S}`)),
        holder,
        h('p.sponsors-title-foot', 'A promotion replaces that partner’s current deal at year-end. Opening fees vary with results and the market. Review the full placement package before signing.'));
    }
    function renewalsTab() {
      const later = port.filter((d) => d.start > season);
      const rows = ren.map((d) => {
        const out = C.renewalOutlook(st, d); const t = C.talksWith(st, d.brand); const live = t && (t.status === 'open' || t.status === 'accepted');
        const agreed = live && t.status === 'accepted';
        return h('div.sponsors-row',
          h('div.sponsors-brand', plate(d.brand), h('div', h('b', C.brandName(d.brand)), h('small.sponsors-bits', h('span', `${C.TIER_LABEL[d.tier]} · `), h('span', `${fmtMoney(C.feeIn(d, season))} a year · `), h('span', `since ${d.start}`)))),
          h('div.sponsors-row-mid', h('div.row', ui.pill(agreed ? 'Agreed, not signed' : STANCE_LABEL[out.stance], agreed ? 'warn' : STANCE_TONE[out.stance]), h('div.sponsors-sat', { style: { flex: '1 1 auto', maxWidth: '180px' } }, ui.bar({ value: d.satisfaction, tone: satTone(d.satisfaction), height: 6 }), h('b', Math.round(d.satisfaction)))), h('p', agreed ? `${fmtMoney(t.agreed.value)} a year from ${t.agreed.start}. Sign to confirm.` : out.text)),
          h('div.sponsors-row-act', out.stance === 'leaving' ? ui.btn('Find a replacement', { kind: 'secondary', size: 'sm', onClick: () => { tab = 'market'; want = null; sector = (C.brandById[d.brand] || {}).sector || 'all'; filter = 'open'; ctx.refresh(); } }) : ui.btn(agreed ? 'Review and sign' : live ? 'Resume talks' : 'Renew', { kind: live ? 'primary' : 'secondary', size: 'sm', onClick: () => open(d.brand) })));
      });
      return h('div.stack',
        titleCard(),
        ui.card({ title: `Deals ending 31 Dec ${season}`, sub: ren.length ? `${plural(ren.length, 'deal')} worth ${fmtMoney(ren.reduce((a, d) => a + C.feeIn(d, season), 0))} a year. Unsigned deals expire, even after agreeing terms.` : null, pad: false },
          ren.length ? h('div.sponsors-rows', rows) : ui.empty({ title: 'No renewals outstanding.', text: 'All current contracts are covered for next season.' })),
        later.length ? ui.card({ title: 'Signed for later seasons', pad: false }, h('div.sponsors-rows', later.map((d) => h('div.sponsors-row',
          h('div.sponsors-brand', plate(d.brand), h('div', h('b', C.brandName(d.brand)), h('small', C.TIER_LABEL[d.tier]))),
          h('div.sponsors-row-mid', h('p', `${fmtMoney(C.feeIn(d, d.start))} a year, ${termDates(d)}${d.naming ? ', with naming rights' : ''}.`)),
          h('div.sponsors-row-act', ui.btn('Details', { kind: 'ghost', size: 'sm', onClick: () => dealDetail(d) })))))) : null);
    }

    const due = ren.filter((d) => safe(() => C.renewalOutlook(st, d).stance) !== 'leaving').length;
    const tabsEl = ui.tabs({
      active: tab, onChange: (id) => { tab = id; },
      tabs: [
        { id: 'portfolio', label: 'Portfolio', render: portfolioTab },
        { id: 'market', label: 'Market', render: marketTab },
        { id: 'renewals', label: 'Renewals', badge: due || null, render: renewalsTab },
      ],
    });
    root.append(h('div.sponsors', ui.page({ kicker: `${season} season`, title: 'Partners',
      sub: ren.length ? `Sign renewals by 31 Dec ${season}. Contracts never renew automatically.` : 'Manage contracts, placements and partner income.',
      actions: h('div.row',
        titleOpen ? ui.btn('Compare title offers', { kind: 'primary', onClick: () => { tab = 'renewals'; jump = true; ctx.refresh(); } }) : null,
        ui.btn('Livery and placement', { kind: 'secondary', icon: 'palette', onClick: () => ctx.nav('livery', { tab: 'place', slot: signed && signed.slot }) })) }, receipt(), summary, tabsEl, talksCard, openCard, limitsCard)));
    // arriving for an open position: bring the market into view, below the summary
    if (jump) { jump = false; setTimeout(() => { try { tabsEl.scrollIntoView({ block: 'start' }); } catch (e) { /* stays at the top */ } }, 30); }

    if (ctx.params.brand) { const b = ctx.params.brand; const row = ctx.params.board; delete ctx.params.brand; delete ctx.params.board; setTimeout(() => open(b, row ? { board: row } : undefined), 60); }
  },
});

// ---------------------------------------------------------------------------------------------------------------------
// The term sheet: one dialog per brand. The talks record lives in the save, so the dialog can be closed and reopened.
// ---------------------------------------------------------------------------------------------------------------------
function termSheet(ctx, brandId, opts = {}) {
  const st = ctx.state; const teamId = st.teamId; const name = C.brandName(brandId); const b = C.brandById[brandId] || {};
  const talks = C.openTalks(st, brandId, opts.title ? { title: true } : undefined);
  if (!talks || talks.status === 'blocked') { ctx.toast((talks && talks.reason) || `${name} is not open to talks.`, 'warn'); return; }
  ctx.changed();
  let offer = clone(talks.status === 'accepted' ? talks.agreed : talks.counter || talks.ask);
  const showAll = new Set(); let showBonus = !!(offer.bonus.win || offer.bonus.podium || offer.bonus.points || Object.keys(offer.bonus.constructors).length);
  let champPos = +Object.keys(offer.bonus.constructors).sort((x, y) => y - x)[0] || 0; let champVal = champPos ? offer.bonus.constructors[champPos] : 0;
  let message = talks.reason && talks.status === 'open' && !talks.counter ? { tone: 'warn', text: talks.reason } : null;
  /* The second and last attempt: say so on the sheet until the first proposal is on the table. */
  if (!message && talks.attempt === 2 && talks.status === 'open' && talks.round === 0) message = { tone: 'warn', text: `Second and last attempt. ${name} remembers where the talks ended.` };
  /* A current partner stepping up to the title: say what happens to the deal it has. */
  if (!message && talks.step && talks.status === 'open' && talks.round === 0 && talks.ask) {
    const S = talks.ask.start; const lvl = C.TIER_LABEL[talks.step.from].toLowerCase();
    message = { tone: 'info', text: talks.step.runs >= S ? `${name} would be title partner from ${S}. Its ${lvl} deal, signed to ${talks.step.runs}, ends with ${S - 1} at no fee. The positions it holds that are not on this sheet come free.`
      : `${name} would be title partner from ${S}, when its ${lvl} deal ends. The positions it holds that are not on this sheet come free.` };
  }
  let dirty = false;
  const scroller = h('div.sponsors-sheet-scroll'); const footHost = h('div.sponsors-sheet-foot'); const body = h('div.sponsors-sheet', scroller, footHost); let close = () => {};
  /* The terms scroll in their own box and the action bar sits under it, so nothing is ever drawn beneath the bar. */
  const sheet = (content, foot) => { mount(scroller, content); mount(footHost, foot); };
  const map = safe(() => C.slotMap(st, teamId), {});

  const setChamp = () => { const c = {}; if (champPos && champVal > 0) for (let p = 1; p <= champPos; p++) c[p] = champVal; offer.bonus.constructors = c; };
  const capBonus = () => {
    const v = offer.value, L = C.BONUS_LIMIT;
    offer.bonus.win = Math.min(offer.bonus.win, Math.floor(v * L.win)); offer.bonus.podium = Math.min(offer.bonus.podium, Math.floor(v * L.podium)); offer.bonus.points = Math.min(offer.bonus.points, Math.floor(v * L.points));
    champVal = Math.min(champVal, Math.floor(v * L.constructors)); setChamp();
  };
  const read = () => C.assess(st, talks, offer);
  let forSlot = null; let forAdds = false;
  /* Opened for an open position: that position alone is on the sheet, at the level that fits it, and the fee is set for it. More is added by hand. */
  if (opts.slot && C.slotById[opts.slot] && talks.status === 'open' && !talks.counter && talks.round === 0 && !offer.slots.includes(opts.slot)) {
    const pk = safe(() => C.packageWith(st, teamId, brandId, opts.slot), null); const label = C.slotById[opts.slot].label.toLowerCase();
    if (pk) {
      forSlot = label;
      offer = { ...offer, tier: pk.tier, start: pk.start, years: pk.years, slots: [opts.slot], board: null, naming: pk.tier === 'title' && !!offer.naming };
      const r = read(); offer.value = openFee(r.band[0]);
      /* the position on top of everything the brand asked for: its own opening fee is the least the sheet asks */
      const own = talks.ask; forAdds = !!(own && own.tier === offer.tier && own.slots.length && own.slots.every((id) => offer.slots.includes(id)));
      if (forAdds && own.value > offer.value) offer.value = own.value;
      capBonus();
      const v = C.visOfOffer(offer);
      dirty = true; message = { tone: 'info', text: `Only the ${label} is on the sheet, at ${C.TIER_LABEL[offer.tier].toLowerCase()} level. The fee is set for ${v === 'car' ? 'a position on the car' : v === 'wear' ? 'a position on driver and team wear' : 'a garage and paddock position'}. Tick more positions to sell more.` };
    } else if (!message) message = { tone: 'warn', text: `${name} cannot be promised the ${label}. These are the terms it has in mind.` };
  }
  /* Opened to offer a row of the partner board (from the board panel on the Livery screen): the row is on the sheet and the fee is set for it. */
  if ((opts.board === 'top' || opts.board === 'row') && talks.status === 'open' && !talks.counter && talks.round === 0 && C.tierRank(offer.tier) >= 2 && C.restriction(brandId) !== 'nicotine'
    && !(C.visOfOffer(offer) === 'associate' && offer.board === opts.board)) {
    const r0 = read();
    if (r0.places && r0.places[opts.board] > 0) {
      offer = { ...offer, slots: [], board: opts.board };
      const r = read(); offer.value = openFee(r.band[0]); capBonus();
      dirty = true; message = { tone: 'info', text: `A place in the ${ROW_NAME[opts.board]} of the partner board is on the sheet. The fee is set for it.` };
    } else if (!message) message = { tone: 'warn', text: `Every place in the ${ROW_NAME[opts.board]} is sold. These are the terms ${name} has in mind.` };
  }
  /** Keeps the package legal for the chosen level and start year. */
  function fitSlots() {
    const free = C.freeSlots(st, teamId, brandId, offer.tier, offer.start, offer.start + (offer.years || 1) - 1);
    offer.slots = offer.slots.filter((id) => free.includes(id)).slice(0, C.TIER_MAX_SLOTS[offer.tier]);
    if (offer.tier === 'title' && !offer.slots.some((id) => C.slotById[id].cls === 'prime')) { const p = free.find((id) => C.slotById[id].cls === 'prime'); if (p) offer.slots.unshift(p); }
    if ((offer.tier === 'principal' || offer.tier === 'title') && !offer.slots.length && free.length) { const clean = safe(() => C.cleanSlots(st, teamId, brandId, offer.tier, offer.start, offer.start + (offer.years || 1) - 1), []); const hold = C.SLOT_HOLD || new Set(), pick = (l) => l.find((id) => !hold.has(id)); offer.slots.push(pick(clean) || pick(free) || free[0]); }
    if (offer.tier !== 'title') offer.naming = false;
    if (!offer.slots.length && !offer.board && C.tierRank(offer.tier) >= 2 && C.restriction(brandId) !== 'nicotine') offer.board = 'row';
  }
  /** One line under the Starts control that says why a year cannot be chosen. */
  function startNote(a) {
    const room = (a.room && a.room[offer.tier]) || {};
    const full = a.starts.filter((y) => room[y] === false);
    if (!full.length) return null;
    const years = full.join(' and ');
    return h('small.sponsors-ts-note', offer.tier === 'title' ? `The title position is taken in ${years}.` : `No room for another ${offer.tier} deal in ${years}.`);
  }

  /** Moves the start to a year with room at the chosen level, when the chosen year has none. */
  function fitStart() {
    const a = read(); const room = (a.room && a.room[offer.tier]) || {};
    if (room[offer.start] === false) { const y = a.starts.find((s) => room[s]); if (y != null) offer.start = y; }
  }

  function draw() {
    if (talks.status === 'accepted') return drawAgreed();
    if (talks.status !== 'open') return drawClosed();
    let a = read();
    const left = talks.max - talks.round;
    const feeMax = Math.max(a.band[1] * 1.6, offer.value * 1.15, 1e6); const step = a.band[1] >= 20e6 ? 100e3 : a.band[1] >= 5e6 ? 50e3 : 10e3;
    const maxR = Math.ceil(feeMax / step) * step;

    // ---- right: the live read
    const readBox = h('div.sponsors-ts-read');
    const footInfo = h('div.sponsors-ts-foot-info'); const footIssue = h('div.sponsors-ts-foot-issue', { hidden: true });
    const proposeBtn = ui.btn(left === 1 ? 'Final proposal' : 'Propose', { kind: 'primary', icon: 'arrow-right', onClick: propose });
    function paintRead() {
      a = read();
      const V = { low: ['Below what it would pay', `Our read is that ${name} accepts this at once. There may be more on the table.`], fair: ['A fair price', `Our read is that ${name} accepts terms like these.`],
        stretch: ['At the top of our estimate', `${name} may come back with a lower number.`], high: ['Above our estimate', `Expect a counter. A number far beyond its limit ends the talks.`] }[a.verdict];
      const pct = (v) => clamp((v / maxR) * 100, 0, 100);
      const yearly = []; for (let y = 0; y < a.offer.years; y++) yearly.push(Math.round(a.offer.value * Math.pow(1 + a.offer.esc / 100, y)));
      mount(readBox,
        h('div.sponsors-verdict', { class: `v-${a.verdict}` }, h('h4', V[0]), h('p', V[1]),
          h('div.sponsors-band', h('div.sponsors-band-track'), h('div.sponsors-band-zone', { style: { left: pct(a.band[0]) + '%', width: Math.max(1, pct(a.band[1]) - pct(a.band[0])) + '%' } }), h('div.sponsors-band-mark', { style: { left: pct(a.offer.value) + '%' } }),
            h('div.sponsors-band-ends', h('span', '$0'), h('b', `Our estimate of its limit: ${fmtMoney(a.band[0])} to ${fmtMoney(a.band[1])}`), h('span', fmtMoney(maxR))))),
        a.issues.filter((t) => !/^No principal position/.test(t)).slice(0, 2).map((t) => ui.note(t, 'neg')),
        message ? ui.note(message.text, message.tone) : null,
        a.note ? ui.note(a.note, 'info') : null,
        takesNote(),
        counterBox(),
        basisBox(a.basis),
        ui.kv([
          ['Visibility class', h('span', classText(a.offer, brandId), h('span.muted', ` · ${Math.round(a.price * 100)}% price point`))],
          a.keep && !a.basis ? ['Pays today', `${fmtMoney(a.keep.fee)} a year`] : null,
          ['Contract value', h('b.num', `${fmtMoney(a.total)} over ${plural(a.offer.years, 'year')}`)],
          a.offer.esc ? ['Fee by year', yearly.map((v) => fmtMoney(v)).join(' · ')] : null,
          a.bonusExpected ? ['Bonuses we expect', `${fmtMoney(a.bonusExpected)} a year`] : null,
          ['Servicing cost', `${fmtMoney(Math.round(a.offer.value * a.servicing))} a year (${+(a.servicing * 100).toFixed(1)}% of the fee)`],
          ['Runs', span(a.offer.start, a.offer.start + a.offer.years - 1)],
          a.offer.start === st.season && monthsLeft(st) < 12 ? [`Paid in ${st.season}`, `${fmtMoney(Math.round(a.offer.value * monthsLeft(st) / 12))}, monthly from ${MONTH_NAMES[12 - monthsLeft(st)]}`] : null,
        ].filter(Boolean), { dense: true }),
        ui.section('What moves the price', h('ul.sponsors-levers', a.levers.map((l) => h('li', { class: l.tone }, ui.icon(l.tone === 'good' ? 'trending-up' : l.tone === 'bad' ? 'trending-down' : 'minus', { size: 16 }), h('span', l.text))))),
        talks.log.length > 1 ? ui.section('So far', h('ul.sponsors-log', talks.log.map((e) => h('li', { class: e.by }, h('b', e.by === 'team' ? 'You' : name.split(' ')[0]), h('span', e.text))))) : null);
      const shown = a.issues.filter((t) => !/^No principal position/.test(t));
      mount(footIssue, shown.length ? [ui.icon('circle-alert', { size: 16 }), h('span', shown[0])] : null); footIssue.hidden = !shown.length;
      mount(footInfo, h('b', fmtMoney(a.offer.value)), ui.pill({ low: 'Low', fair: 'Fair', stretch: 'Stretch', high: 'High' }[a.verdict], { low: 'info', fair: 'pos', stretch: 'warn', high: 'neg' }[a.verdict]), h('span', left === 1 ? 'Last proposal' : `Proposal ${talks.round + 1} of ${talks.max}`));
      proposeBtn.disabled = a.issues.length > 0;
    }
    /** Where the number comes from (update 16): what it pays today, the fee index, the team's form, the brand's ceiling. */
    function basisBox(bs) {
      if (!bs) return null;
      const chg = (x) => { const d = (x - 1) * 100; return Math.abs(d) < 0.05 ? 'No change' : `${d > 0 ? '+' : '-'}${+Math.abs(d).toFixed(1)}%`; };
      const f = safe(() => C.teamForm(st, teamId), null);
      const seen = f ? [f.prev, f.last, f.now].filter(Boolean).map((x) => `${x === f.now ? 'now ' : ''}${ordinal(x.pos)}`).join(', ') : '';
      const since = bs.kind === 'renewal' ? bs.from : 2026;
      const formRow = ['Team form', h('span', h('b.num', chg(bs.form)), h('span.muted', ` since ${since}${seen ? ` · ${seen}` : ''}`))];
      const growthRow = ['Market growth', h('span', h('b.num', chg(bs.growth)), h('span.muted', ` since ${since} · estimate`))];
      const ceilRow = ['Brand ceiling', h('span', `${fmtMoney(bs.ceiling)} a year`, h('span.muted', bs.by === 'ceiling' ? ' · this holds it back' : ' · estimate'))];
      const rows = bs.kind === 'renewal' ? [
        ['Pays today', `${fmtMoney(bs.today)} a year`],
        growthRow,
        formRow,
        Math.abs(bs.mood - 1) > 0.005 ? ['Partnership', h('span', h('b.num', chg(bs.mood)), h('span.muted', bs.mood > 1 ? ' · a delighted partner' : ' · it is not satisfied'))] : null,
        Math.abs(bs.pkg - 1) > 0.005 ? ['This package', h('span', h('b.num', chg(bs.pkg)), h('span.muted', ' · against the one it has'))] : null,
        bs.by === 'market' ? ['Open market', h('span.muted', 'Pays more than that for this package')] : null,
        ceilRow,
      ] : [
        bs.step ? ['Pays today', h('span', `${fmtMoney(bs.step.today)} a year`, h('span.muted', ` · as ${C.TIER_LABEL[bs.step.tier].toLowerCase()}`))] : null,
        ['Going rate here', h('span', h('b.num', `${fmtMoney(bs.fair)} a year`), h('span.muted', ` · ${bs.to}, estimate`))],
        ['Includes growth', growthRow[1]],
        ['Includes form', formRow[1]],
        ceilRow,
      ];
      return h('div.sponsors-basis', ui.section('Where the number comes from', ui.kv(rows.filter(Boolean), { dense: true })));
    }
    /** Positions on the sheet that carry another partner's logo: say whose logo moves before the offer is sent. */
    function takesNote() {
      const taken = offer.slots.filter((id) => map[id] && map[id].brand && map[id].brand !== brandId && !map[id].leaving);
      if (!taken.length) return null;
      const who = [...new Set(taken.map((id) => C.brandName(map[id].brand)))];
      const one = who.length === 1; const mark = safe(() => C.personalMarks(st, teamId), []).find((m) => taken.includes(m.slot));
      return ui.note(`${name} would take the ${listText(slotLabels(taken)).toLowerCase()} from ${offer.start}. ${listText(who)} ${one ? 'has its' : 'have their'} logo there beyond ${one ? 'its contract' : 'their contracts'}: ${one ? 'its deal and fee stay' : 'their deals and fees stay'}, the logo comes off, and ${one ? 'it is' : 'they are'} less satisfied if that leaves ${one ? 'it' : 'them'} under what the contract guarantees.${mark ? ` ${mark.name} keeps ${C.brandName(mark.brand)} on his own helmet.` : ''}`, 'warn');
    }
    function counterBox() {
      const pos = talks.counter || talks.ask; if (!pos) return null;
      const row = C.boardOf({ ...pos, brand: brandId });
      const terms = `${fmtMoney(pos.value)} a year for ${plural(pos.years, 'year')} ${pos.start > st.season ? `from ${pos.start} ` : ''}as ${C.TIER_LABEL[pos.tier].toLowerCase()}${pos.slots.length ? `, with the ${listText(slotLabels(pos.slots)).toLowerCase()}${row ? ` and a place in the ${ROW_NAME[row]} of the partner board` : ''}` : C.visOfOffer(pos) === 'associate' ? (row ? `, in the ${ROW_NAME[row]} of the partner board` : ', without a position') : ''}${pos.naming ? ' and naming rights' : ''}.`;
      const said = talks.counter ? [...talks.log].reverse().find((e) => e.by === 'brand') : null;
      if (!dirty) return h('div.sponsors-counter', h('h4', talks.counter ? `Counter from ${name}` : `Opening terms from ${name}`), said ? h('p', nb(said.text)) : null,
        h('p', nb(said ? `On the table: ${terms}` : `These are the terms on the sheet: ${terms} Propose them unchanged to review and sign, or change them to ask for more.`)));
      /* the sheet was opened to sell an open position: the brand's own first idea is shown for reference only, so one tap cannot sell something else */
      if (forSlot && !talks.counter) return h('div.sponsors-counter', h('h4', `What ${name} had in mind`), h('p', nb(terms)),
        h('p', nb(forAdds ? `This sheet adds the ${forSlot}. Propose it below, or switch to their terms.` : `This sheet offers the ${forSlot} instead. Propose it below, or switch to their terms.`)),
        h('div.row.row-wrap', ui.btn('Use their terms instead', { kind: 'ghost', size: 'sm', onClick: () => { offer = clone(pos); forSlot = null; syncChamp(); dirty = false; message = null; draw(); } })));
      return h('div.sponsors-counter', h('h4', talks.counter ? `Counter from ${name}` : `Opening terms from ${name}`), said ? h('p', nb(said.text)) : null,
        h('p', nb(said ? `On the table: ${terms}` : terms)),
        h('div.row.row-wrap', ui.btn('Accept these terms', { kind: 'light', size: 'sm', onClick: () => { offer = clone(pos); syncChamp(); dirty = false; propose(); } }), ui.btn('Start from these', { kind: 'ghost', size: 'sm', onClick: () => { offer = clone(pos); syncChamp(); dirty = false; draw(); } })));
    }
    const touched = () => { dirty = true; message = null; paintRead(); };

    // ---- left: the offer
    const fee = ui.slider({ label: 'Annual fee', min: step, max: maxR, step, value: clamp(offer.value, step, maxR), format: (v) => fmtMoney(v), onInput: (v) => { offer.value = v; capBonus(); paintBonus(); touched(); } });
    const nudge = (d) => { offer.value = clamp(Math.round((offer.value + d * step) / step) * step, step, maxR); fee.set(offer.value); capBonus(); paintBonus(); touched(); };
    const limOf = (t) => (a.limits || []).find((l) => l.tier === t) || null;
    const tiers = C.TIERS.map((t) => (a.only && t !== a.only.tier ? { value: t, label: TIER_SHORT[t], disabled: true, title: `${name} has a deal to ${a.only.runs}. Only the title is on the table` }
      : { value: t, label: TIER_SHORT[t], disabled: C.tierRank(t) < C.tierRank(a.maxTier) && t !== offer.tier, title: C.tierRank(t) < C.tierRank(a.maxTier) ? `${name} will not go above ${C.TIER_LABEL[a.maxTier].toLowerCase()} here` : null }));
    /** One line under the Level control: how many places the chosen level has, how many are taken, and why a level is closed. */
    function levelNote() {
      if (a.only) return h('small.sponsors-lvl-note', `${name} has a deal to ${a.only.runs}. Only the title is on the table before it ends.`);
      const l = limOf(offer.tier); if (!l) return null;
      const tl = limOf('title'); const why = offer.tier !== 'title' && C.tierRank(a.maxTier) > 0 && tl && tl.taken >= tl.limit ? tl.why : null;
      const cap = C.tierRank(a.maxTier) > 0 ? ` ${name} will not go above ${C.TIER_LABEL[a.maxTier].toLowerCase()} here.` : '';
      const br = !offer.slots.length && offer.board ? limOf(C.BOARD[offer.board].slot) : null;
      if (br) return h('small.sponsors-lvl-note', `A board place only: ${name} is ${/^[aeio]/i.test(C.TIER_LABEL[offer.tier]) ? 'an' : 'a'} ${C.TIER_LABEL[offer.tier].toLowerCase()} by level and counts in the ${ROW_NAME[offer.board]} of the board, ${br.taken} of ${br.limit} taken for ${offer.start}.${cap}`);
      return h('small.sponsors-lvl-note', `${TIER_PLURAL[offer.tier]} with a position: ${l.taken} of ${l.limit} taken for ${offer.start}.${l.why ? ` ${l.why}` : ''}${why ? ` ${why}` : ''}${cap}`);
    }
    const slotsBox = h('div'); const choiceBox = h('div'); const bonusBox = h('div');
    /** Re-prices the sheet after a change of class: the fee moves to just under our estimate of the brand's limit for the new package. */
    const reprice = () => { const r = read(); offer.value = openFee(r.band[0]); capBonus(); dirty = true; message = null; draw(); };
    /** One tap puts a choice on the sheet: a position nobody holds, the positions the partner has today, or a row of the partner board. */
    function pickChoice(c) {
      const lo0 = a.band[0]; const v0 = offer.value;
      offer.slots = c.slots.slice(0, C.TIER_MAX_SLOTS[offer.tier]); offer.board = c.board || null; forSlot = null;
      /* the fee follows the package: it keeps its place against our estimate, so a better package shows what it is worth at once */
      const r = read(); const fs = feeStep(r.band[0]); const least = openFee(r.band[0]);
      offer.value = lo0 > 0 ? Math.max(least, Math.floor((v0 * r.band[0]) / lo0 / fs) * fs) : least;
      capBonus(); dirty = true; message = null; draw();
    }
    function paintSlots() {
      const free = a.free; const clean = new Set(a.clean || free); const max = C.TIER_MAX_SLOTS[offer.tier]; const cur = C.visOfOffer(offer);
      const needs = offer.tier === 'principal' || offer.tier === 'title'; const nic = C.restriction(brandId) === 'nicotine';
      const row = C.boardOf({ ...offer, brand: brandId });
      const choices = (a.choices || []);
      const strip = choices.length ? h('div.field.sponsors-vis-f',
        h('div.sponsors-ts-label', h('span.field-label', `What ${name} gets`), h('small', 'Estimated limit for each')),
        h('div.sponsors-vis', { role: 'group', 'aria-label': 'Choices' }, choices.map((c) => h('button', { type: 'button', class: c.current && 'on', disabled: !c.free && !c.current, 'aria-pressed': c.current ? 'true' : 'false', 'data-choice': c.id,
          title: c.why || null, onClick: () => { if (!c.current) pickChoice(c); } },
        h('b', c.kind === 'top' ? 'Board, headline row' : c.kind === 'row' ? 'Board, standard row' : c.label), h('small', c.free ? c.sub : c.why), c.free ? h('em', `Up to ${fmtMoney(c.band[1])}`) : null))),
        h('span.field-hint', cur === 'associate' ? (row ? `${name} gets a place in the ${ROW_NAME[row]} of the partner board and no position of its own. Cheap to sign and to look after.` : `${name} gets no position and is named on team channels only.`)
          : 'One tap puts a choice on the sheet. The most visible position in the package sets the price point.')) : null;
      const cell = (id) => {
        const s = C.slotById[id]; const on = offer.slots.includes(id); const holder = map[id] && map[id].brand && map[id].brand !== brandId && !map[id].leaving ? map[id].brand : null;
        return h('button.sponsors-slot', { type: 'button', class: [on && 'on', on && holder && 'takes'], disabled: !on && offer.slots.length >= max, 'aria-pressed': on ? 'true' : 'false', 'data-slot': id,
          onClick: () => { const before = C.visOfOffer(offer); offer.slots = on ? offer.slots.filter((x) => x !== id) : [...offer.slots, id]; forSlot = null;
            if (!offer.slots.length && !needs && !nic && !offer.board) offer.board = 'row';
            if (C.visOfOffer(offer) !== before) { if (needs && !offer.slots.length) fitSlots(); reprice(); } else { paintSlots(); touched(); } } },
        h('i', on ? ui.icon('check', { size: 12 }) : null), h('span', s.label, h('small', on && holder ? `${C.brandName(holder)} moves off it` : `${GROUP_SHORT[C.slotGroup(id)]} · ${s.vis === 'tv' ? 'TV' : 'Paddock'}${holder ? ` · now ${C.brandName(holder)}` : ''}`)), h('em', { title: 'Share of the exposure a car offers' }, `${s.exposure}%`));
      };
      // positions nobody else has a claim on come first; a class folds to its best few until it is opened
      const order = (ids) => [...ids.filter((id) => clean.has(id)), ...ids.filter((id) => !clean.has(id))];
      const groups = ['car', 'wear', 'paddock'].map((v) => {
        const of = order(free.filter((id) => C.slotVis(id) === v)); const mine = offer.slots.filter((id) => C.slotVis(id) === v && !of.includes(id));
        const few = v === 'car' ? 6 : 4;
        const shown = showAll.has(v) ? of : [...new Set([...of.filter((id) => offer.slots.includes(id)), ...of.slice(0, few)])].sort((x, y) => of.indexOf(x) - of.indexOf(y));
        return { v, of, list: [...mine, ...shown], more: of.length > few, n: of.filter((id) => clean.has(id)).length };
      }).filter((g) => g.list.length);
      const count = groups.reduce((n, g) => n + g.list.length, 0);
      const addOn = !nic && offer.slots.length && C.tierRank(offer.tier) >= 1 && offer.tier !== 'title' ? ui.segmented({ label: 'Also on the partner board', block: true, value: offer.board || 'none',
        options: [{ value: 'none', label: 'No' }, ...C.BOARD_ROWS.slice().reverse().map((r) => ({ value: r, label: `${r === 'top' ? 'Headline' : 'Standard'} +${pct(C.BOARD[r].addOn)}`, disabled: !(a.places && a.places[r] > 0) && offer.board !== r,
          title: a.places && a.places[r] > 0 ? `${a.places[r]} of ${C.BOARD[r].places} places free for ${span(offer.start, offer.start + offer.years - 1)}` : `Every place in the ${ROW_NAME[r]} is sold for ${span(offer.start, offer.start + offer.years - 1)}` }))],
        onChange: (v) => { offer.board = v === 'none' ? null : v; reprice(); } }) : null;
      mount(choiceBox, strip);
      mount(slotsBox, h('div.field',
        h('div.sponsors-ts-label', h('span.field-label', 'Guaranteed placements'), h('small', `${offer.slots.length} of ${max}`)),
        count ? h('div.sponsors-ts-slots', groups.map((g) => [h('div.sponsors-ts-group', h('span', C.VIS_LABEL[g.v]), h('div', h('i', `${pricePct(g.v)} · ${g.n} free of any claim`),
          g.more ? h('button', { type: 'button', 'data-more': g.v, onClick: () => { if (showAll.has(g.v)) showAll.delete(g.v); else showAll.add(g.v); paintSlots(); } }, showAll.has(g.v) ? 'Fewer' : `All ${g.of.length}`) : null)), g.list.map(cell)])) : soldOut()),
        addOn);
    }
    /** The car has nothing left to promise at this level in the chosen year: say so and offer the ways out. */
    function soldOut() {
      const needs = offer.tier === 'principal' || offer.tier === 'title';
      if (!needs) return h('p.muted', `No position is free to guarantee in ${offer.start}. ${name} can join ${C.restriction(brandId) === 'nicotine' ? 'without one' : 'with a place on the partner board'}.`);
      const later = a.starts.find((y) => y !== offer.start && C.freeSlots(st, teamId, brandId, offer.tier, y).length > 0);
      const revalue = () => { fitSlots(); reprice(); };
      return h('div.sponsors-soldout',
        h('p', `Every ${offer.tier} position is taken for ${offer.start}${st.phase === 'season' && offer.start === st.season ? ', and the layout is fixed while the season runs' : ''}. ${later ? `${name} can start in ${later}, when the layout opens again, or join now as an official partner.` : `${name} can join as an official partner.`}`),
        h('div.row',
          later ? ui.btn(`Start in ${later}`, { kind: 'light', size: 'sm', onClick: () => { offer.start = later; revalue(); } }) : null,
          ui.btn('Offer official level', { kind: later ? 'secondary' : 'light', size: 'sm', onClick: () => { offer.tier = 'partner'; revalue(); } })));
    }
    function paintBonus() {
      const v = offer.value, L = C.BONUS_LIMIT; const st5 = (cap) => Math.max(1e3, Math.round(cap / 40 / 1e3) * 1e3);
      const row = (key, label, cap) => ui.slider({ label, min: 0, max: Math.max(st5(cap), Math.floor(cap / st5(cap)) * st5(cap)), step: st5(cap), value: Math.min(offer.bonus[key], cap), format: (x) => (x ? fmtMoney(x) : 'None'), onInput: (x) => { offer.bonus[key] = x; touched(); } });
      const capC = v * L.constructors; const stC = st5(capC);
      mount(bonusBox, !showBonus
        ? h('button.sponsors-link', { type: 'button', onClick: () => { showBonus = true; paintBonus(); } }, 'Add performance bonuses')
        : h('div.sponsors-ts-bonus',
          h('div.sponsors-ts-label', h('span.field-label', 'Performance bonuses'), h('button.sponsors-link.tight', { type: 'button', onClick: () => { showBonus = false; offer.bonus = { win: 0, podium: 0, points: 0, constructors: {} }; champPos = 0; champVal = 0; paintBonus(); touched(); } }, 'Remove')),
          row('win', 'Per race win', v * L.win), row('podium', 'Per podium', v * L.podium), row('points', 'Per points finish', v * L.points),
          h('div.sponsors-ts-champ',
            ui.slider({ label: 'Championship bonus', min: 0, max: Math.max(stC, Math.floor(capC / stC) * stC), step: stC, value: Math.min(champVal, capC), format: (x) => (x ? fmtMoney(x) : 'None'), onInput: (x) => { champVal = x; if (x && !champPos) { champPos = Math.max(1, Math.round(a.expectedPos) - 1); paintBonus(); } setChamp(); touched(); } }),
            ui.select({ label: 'For finishing', value: champPos || Math.max(1, Math.round(a.expectedPos) - 1), options: ORD.slice(1, 11).map((o, i) => ({ value: i + 1, label: i ? `${o} or better` : '1st' })), onChange: (p) => { champPos = +p; setChamp(); touched(); } })),
          h('span.field-hint', `Bonuses come on top of the fee. ${name} prices them in and pays a little less up front. The team is expected to finish around ${ORD[Math.round(a.expectedPos)]}.`)));
    }
    const form = h('div.sponsors-ts-form',
      h('div.sponsors-ts-head', plate(brandId, 'lg'), h('div', h('b', b.sector ? C.sectorName(b.sector) : name), h('small', `Interest ${Math.round(a.interest)} of 100${talks.kind === 'renewal' ? ' · renewal' : ''}`), a.reasons[0] ? h('small', `${a.reasons[0].d > 0 ? 'In your favour' : 'Against you'}: ${lowerLead(a.reasons[0].text)}.`) : null)),
      h('div', ui.segmented({ label: 'Level', block: true, value: offer.tier, options: tiers, onChange: (t) => { offer.tier = t; if (C.tierRank(t) <= 1) offer.board = offer.slots.length ? offer.board : null; fitStart(); fitSlots(); const r = read(); offer.value = openFee(r.band[0]); capBonus(); dirty = true; message = null; draw(); } }), levelNote()),
      choiceBox,
      h('div.sponsors-ts-fee', ui.btn('', { kind: 'secondary', icon: 'minus', title: 'Lower the fee', onClick: () => nudge(-1) }), fee, ui.btn('', { kind: 'secondary', icon: 'plus', title: 'Raise the fee', onClick: () => nudge(1) })),
      h('div.sponsors-ts-two',
        ui.segmented({ label: 'Term in years', block: true, value: offer.years, options: [1, 2, 3, 4, 5].map((y) => ({ value: y, label: String(y) })), onChange: (y) => { offer.years = y; touched(); paintSlots(); } }),
        a.starts.length > 1 ? h('div.sponsors-ts-starts', ui.segmented({ label: 'Starts', block: true, value: offer.start, options: a.starts.map((y) => { const full = a.room && a.room[offer.tier] && a.room[offer.tier][y] === false; return { value: y, label: String(y), disabled: full && y !== offer.start, title: full ? (offer.tier === 'title' ? `The title position is taken in ${y}` : `No room for another ${offer.tier} deal in ${y}`) : null }; }), onChange: (y) => { offer.start = y; fitSlots(); dirty = true; message = null; draw(); } }), startNote(a)) : ui.segmented({ label: 'Starts', block: true, value: offer.start, options: [{ value: offer.start, label: String(offer.start) }] })),
      ui.slider({ label: 'Yearly increase', min: 0, max: 10, step: 0.5, value: offer.esc, format: (v) => (v ? `${v}%` : 'Flat fee'), onInput: (v) => { offer.esc = v; touched(); } }),
      slotsBox,
      offer.tier === 'title' ? ui.toggle({ label: 'Naming rights', hint: `${name} becomes part of the team name, and you choose the new name once the deal is signed.${a.namingFloor ? ` The name costs ${fmtMoney(a.namingFloor)} a year or more at this team.` : ''}`, value: offer.naming, onChange: (v) => { offer.naming = v; if (v && a.namingFloor && offer.value < a.namingFloor) { offer.value = clamp(Math.ceil(a.namingFloor / step) * step, step, maxR); fee.set(offer.value); capBonus(); paintBonus(); } touched(); } }) : null,
      ui.toggle({ label: 'Sector exclusivity', hint: `No other ${b.sector ? C.sectorName(b.sector).toLowerCase() : 'sector'} brand joins while the deal runs.`, value: offer.exclusive, onChange: (v) => { offer.exclusive = v; touched(); } }),
      bonusBox);
    for (const el of form.querySelectorAll('.btn')) if (!el.textContent) el.setAttribute('aria-label', el.title || '');
    paintSlots(); paintBonus(); paintRead();
    sheet(h('div.sponsors-ts', form, readBox),
      h('div.sponsors-ts-foot', footIssue, footInfo, h('div.row', ui.btn(talks.round > 0 ? 'Walk away' : 'Not now', { kind: 'ghost', onClick: walk }), proposeBtn)));
  }
  function syncChamp() { champPos = +Object.keys(offer.bonus.constructors).sort((x, y) => y - x)[0] || 0; champVal = champPos ? offer.bonus.constructors[champPos] : 0; }

  function propose() {
    setChamp();
    const r = C.propose(st, talks, offer);
    ctx.changed();
    if (r.invalid) { message = { tone: 'neg', text: r.reason }; draw(); return; }
    if (r.status === 'counter') { message = null; dirty = true; draw(); scroller.scrollTop = 0; return; }
    message = null; draw();
    scroller.scrollTop = 0;
  }
  async function walk() {
    if (talks.status === 'accepted' || (talks.status === 'open' && talks.round > 0)) {
      const last = talks.attempt === 2 || C.talkState(st, brandId).fails >= 1;
      const yes = await ctx.ask({ title: 'Walk away', text: last ? `This was the second and last attempt. ${name} will take it as a no and will not sit down with the team again for a month.` : `${name} will take that as a no. You can come back once more after ${C.RETRY_DAYS} days, and ${name} will remember where the talks ended.`, yes: 'End the talks', no: 'Keep talking', danger: true });
      if (!yes) return;
    }
    const out = C.closeTalks(st, talks); ctx.changed(); close();
    if (out && out.failed && out.next) ctx.toast(out.next, 'warn');
  }

  function termsOf(o) {
    const cons = Object.keys(o.bonus.constructors).sort((x, y) => y - x)[0];
    const bonus = [o.bonus.win ? `${fmtMoney(o.bonus.win)} a win` : null, o.bonus.podium ? `${fmtMoney(o.bonus.podium)} a podium` : null, o.bonus.points ? `${fmtMoney(o.bonus.points)} a points finish` : null, cons ? `${fmtMoney(o.bonus.constructors[cons])} for ${ORD[cons]}${+cons > 1 ? ' or better' : ''} in the championship` : null].filter(Boolean);
    let total = 0; for (let y = 0; y < o.years; y++) total += Math.round(o.value * Math.pow(1 + o.esc / 100, y));
    return ui.kv([
      ['Level', C.TIER_LABEL[o.tier]],
      ['Visibility class', `${classText(o, brandId)}, ${pointPct({ ...o, brand: brandId })} price point`],
      ['Annual fee', h('b.num', fmtMoney(o.value) + (o.esc ? `, rising ${o.esc}% a year` : ''))],
      ['Term', termDates({ start: o.start, end: o.start + o.years - 1, signedOn: st.date })],
      ['Contract value', fmtMoney(total)],
      ['Guaranteed placements', o.slots.length ? slotLabels(o.slots).join(', ') : C.visOfOffer(o) === 'associate' ? (C.restriction(brandId) === 'nicotine' ? 'None. Named on team channels' : `A place in the ${ROW_NAME[C.boardOf({ ...o, brand: brandId }) || 'row']} of the partner board`) : 'None'],
      o.slots.length && C.boardOf({ ...o, brand: brandId }) ? ['Partner board', `A place in the ${ROW_NAME[C.boardOf({ ...o, brand: brandId })]}`] : null,
      ['Performance bonuses', bonus.length ? bonus.join(' · ') : 'None'],
      o.naming ? ['Naming rights', 'Included'] : null,
      o.exclusive ? ['Sector exclusivity', 'Included'] : null,
      ['Servicing cost', `${fmtMoney(Math.round(o.value * C.servicingRate({ ...o, brand: brandId })))} a year`],
    ].filter(Boolean));
  }
  function drawAgreed() {
    const o = talks.agreed; const taken = o.slots.filter((id) => map[id] && map[id].brand && map[id].brand !== brandId);
    sheet(h('div.sponsors-agreed',
      h('div.sponsors-ts-head', plate(brandId, 'lg'), h('div', h('b', 'Terms agreed, not signed'), h('small', 'Sign the deal to confirm these terms.'))),
      termsOf(o),
      taken.length && o.start <= C.layoutSeason(st) ? ui.note(`${name} takes over the ${listText(slotLabels(taken)).toLowerCase()} from ${listText([...new Set(taken.map((id) => C.brandName(map[id].brand)))])}. Give the displaced partners a new position on the Livery screen.`, 'warn') : null,
      o.start > st.season ? ui.note(`The deal starts in ${o.start}. The first payment arrives in January ${o.start}.`, 'info') : null),
    h('div.sponsors-ts-foot', h('div.sponsors-ts-foot-info', h('b', fmtMoney(o.value)), ui.pill('Agreed', 'pos')),
      h('div.row', ui.btn('Walk away', { kind: 'ghost', onClick: walk }), ui.btn('Sign the deal', { kind: 'primary', icon: 'check', onClick: signNow }))));
  }
  function drawClosed() {
    sheet(h('div.sponsors-agreed',
      h('div.sponsors-ts-head', plate(brandId, 'lg'), h('div', h('b', 'Talks over'), h('small', b.sector ? C.sectorName(b.sector) : ''))),
      ui.note(talks.reason || `${name} has left the table.`, 'neg'),
      talks.next ? ui.note(talks.next, talks.attempt === 2 ? 'neg' : 'info') : null,
      talks.log.length ? h('ul.sponsors-log', talks.log.map((e) => h('li', { class: e.by }, h('b', e.by === 'team' ? 'You' : name.split(' ')[0]), h('span', e.text)))) : null),
    h('div.sponsors-ts-foot', h('div.sponsors-ts-foot-info'), h('div.row', ui.btn('Close', { kind: 'primary', onClick: () => { close(); } }))));
  }
  let signedId = null;
  async function signNow() {
    if (signedId) return;
    const deal = C.sign(st, talks);
    if (!deal) { message = { tone: 'neg', text: talks.reason || 'The deal could not be signed.' }; ctx.changed(); draw(); return; }
    signedId = deal.id;
    // The brand has left the market. Reopen the signed book at the top, not an empty, scrolled search.
    query = ''; filter = 'open'; sector = 'all'; want = null; limit = 30;
    ctx.changed(); close();
    ctx.toast(`${name} signed: ${fmtMoney(deal.value)} a year, ${span(deal.start, deal.end)}.`, 'pos');
    const can = deal.naming ? safe(() => C.canRename(st)) : null;
    if (can && can.ok && C.isActive(deal, can.season)) {
      const go = await ctx.ask({ title: 'Naming rights', text: `The deal lets ${name} into the team name${can.when === 'now' ? '' : ` from ${can.season}`}. ${can.suggestions[0] ? `One option is ${can.suggestions[0]}.` : ''}`, yes: 'Choose the name', no: 'Later' });
      if (go) ctx.nav('livery', { tab: 'name', slot: signedPlacement(st, deal.id)?.slot });
    }
  }

  close = ctx.modal({ kicker: talks.step ? 'Title partner term sheet' : talks.kind === 'renewal' ? 'Renewal term sheet' : 'Term sheet', title: name, wide: true, body,
    onClose: () => { if (signedId) ctx.nav('sponsors', { tab: 'portfolio', signed: signedId }); else ctx.refresh(); } });
  if (body.parentElement) body.parentElement.classList.add('sponsors-sheet-body');
  draw();
  setTimeout(() => { const f = body.querySelector('.sponsors-ts-foot .btn-primary'); if (f && !f.disabled) { try { f.focus({ preventScroll: true }); } catch (e) { /* not focusable */ } } }, 60);
}
