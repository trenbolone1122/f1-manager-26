// Livery (fm_commercial_dept): one large stage (the live 3D car and helmet, and the drawings of the driver, the team wear and the
// garage) beside the list of positions in five groups. Picking a group or a position turns the stage to it. Every change repaints
// the stage, and the same look races on track. The layout follows the space the screen has (a container query on its own root).
import { retryImport } from '../../retry-import.js';
import { h, ui, registerScreen, fmtMoney, mount, hasLogo as hasLogoFile, asset } from '../kit.js';
import * as C from '../../mgr/commercial.js';
import { driverById } from '../../data/season.js';
import * as LS from '../../livery-slots.js';

let ART = null; retryImport('../../data/brand-assets.js', import.meta.url).then((m) => { ART = m; }).catch(() => { /* text names instead */ });
let KIT = null; const kitReady = retryImport('../../kit2d.js', import.meta.url).then((m) => { KIT = m; return m; }).catch(() => null);

const CSS = `
.livery-wrap { height: 100%; min-height: 0; container: livery / size; }
.livery { position: relative; height: 100%; min-height: 0; display: grid; grid-template-columns: minmax(0, 1fr) clamp(340px, 40%, 540px); }
.livery-stage { min-width: 0; min-height: 0; display: flex; flex-direction: column; container: liverystage / inline-size; }
.livery-hero { position: relative; flex: 1 1 auto; min-height: 0; overflow: hidden; touch-action: none; cursor: grab; user-select: none; -webkit-user-select: none; }
.livery-hero:active, .livery-hero.is-drag { cursor: grabbing; }
.livery-hero.slot-hover:not(.is-drag) { cursor: pointer; }
.livery-hero:focus-visible { outline: 2px solid rgba(255, 255, 255, 0.52); outline-offset: -2px; }
.livery-reticle { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; overflow: hidden; }
.livery-reticle-tip { position: absolute; left: 0; top: 0; pointer-events: none; padding: 4px 8px; border-radius: 5px; background: rgba(9, 10, 14, 0.90); border: 1px solid rgba(255, 255, 255, 0.24); color: #fff; font-family: var(--font-display); font-size: 11.5px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; white-space: nowrap; box-shadow: 0 4px 14px rgba(0, 0, 0, 0.48); transform: translate(-50%, calc(-100% - 10px)); will-change: transform; }
.livery-reticle-tip[hidden] { display: none; }
.livery-hero-top { position: absolute; left: 0; right: 0; top: 0; padding: 14px 16px 30px; display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 6px 12px; background: linear-gradient(180deg, rgba(8, 9, 12, 0.86) 0%, rgba(8, 9, 12, 0.5) 60%, rgba(8, 9, 12, 0) 100%); pointer-events: none; }
.livery-title { flex: 1 1 200px; min-width: 0; cursor: default; }
.livery-title span { display: block; font-family: var(--font-display); font-size: 12px; font-weight: 600; letter-spacing: 0.14em; text-transform: uppercase; color: var(--team-r); white-space: nowrap; }
.livery-title h1 { font-family: var(--font-display); font-size: clamp(16px, 4.4cqw, 26px); font-weight: 700; line-height: 1.08; letter-spacing: 0.01em; text-transform: uppercase; color: #fff; text-wrap: balance; overflow-wrap: anywhere; }
.livery-status { flex: none; }
.livery-hero-foot { position: absolute; left: 16px; right: 16px; bottom: 10px; display: flex; align-items: center; justify-content: space-between; gap: 12px; pointer-events: none; color: var(--c-muted); font-size: 13px; }
.livery-hero-foot b { color: #fff; font-weight: 600; }
.livery-hero-foot span { white-space: nowrap; }
.livery-flat { position: absolute; inset: 0; background: radial-gradient(120% 100% at 50% 30%, #1b1c26 0%, #0c0c12 70%); padding: calc(var(--livery-top, 56px) + 6px) 14px 36px; cursor: default; }
.livery-flat canvas { width: 100%; height: 100%; display: block; }
.livery-flat canvas { cursor: pointer; }
.livery-off { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; padding: calc(var(--livery-top, 56px) + 8px) 16px 16px; cursor: default; background: radial-gradient(120% 100% at 50% 30%, #1b1c26 0%, #0c0c12 70%); }
.livery-off p { max-width: 40ch; padding: 10px 14px; background: rgba(12, 12, 18, 0.86); border: 1px solid var(--c-line); border-radius: 8px; color: var(--c-text-2); font-size: 14px; line-height: 1.4; }
.livery-bar { flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; padding: 8px 12px; background: #0e0e14; border-top: 1px solid var(--c-line); }
.livery-sw { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 3px; padding: 3px; background: #08090c; border: 1px solid var(--c-line-2); border-radius: 8px; min-width: 0; }
.livery-sw button { min-width: 0; min-height: 40px; padding: 0 4px; border-radius: 5px; font-family: var(--font-display); font-size: clamp(11px, 3.5cqw, 13.5px); font-weight: 700; letter-spacing: 0.05em; text-transform: uppercase; color: var(--c-text-2); white-space: nowrap; transition: background 120ms ease, color 120ms ease; }
.livery-sw button:hover:not(.on) { color: #fff; background: rgba(255, 255, 255, 0.06); }
.livery-sw button.on { background: #fff; color: #0b0b0f; }
.livery-sw-main { flex: 1 1 280px; }
.livery-sub { flex: 1 1 auto; min-width: min-content; max-width: 100%; min-height: 48px; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.livery-sub .livery-sw { flex: 0 1 auto; }
.livery-sub .livery-sw button { min-width: clamp(40px, 13cqw, 58px); }
.livery-sub .livery-sw-detail { grid-auto-columns: auto; }
.livery-sub .livery-sw-detail button { min-width: 0; padding: 0 clamp(3px, 1.4cqw, 11px); }
.livery-sub p { flex: 1 1 auto; min-width: 0; color: var(--c-muted); font-size: 13px; line-height: 1.3; }
.livery-panel { min-width: 0; min-height: 0; display: flex; flex-direction: column; background: var(--c-panel); border-left: 1px solid var(--c-line); }
.livery-tabs { flex: none; min-width: 0; padding: 6px 8px 0; border-bottom: 1px solid var(--c-line-2); }
.livery-tabs .tabs { border-bottom: 0; }
.livery-body { flex: 1 1 auto; min-height: 0; overflow-y: auto; overflow-x: hidden; padding: 14px 14px calc(40px + env(safe-area-inset-bottom, 0px)); display: flex; flex-direction: column; gap: 10px; -webkit-overflow-scrolling: touch; }
.livery-body > * { flex: none; }
.livery-group { border: 1px solid var(--c-line); border-radius: 8px; background: var(--c-panel-2); overflow: hidden; }
.livery-group.open { border-color: var(--c-line-2); }
.livery-ghead { width: 100%; min-height: 56px; display: flex; align-items: center; gap: 10px; padding: 8px 12px 8px 14px; text-align: left; transition: background 120ms ease; }
.livery-ghead:hover { background: rgba(255, 255, 255, 0.045); }
.livery-ghead-name { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 1px; line-height: 1.25; }
.livery-ghead-name b { font-family: var(--font-display); font-size: 15px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #fff; }
.livery-ghead-name small { color: var(--c-muted); font-size: 12px; }
.livery-ghead-count { flex: none; display: flex; flex-direction: column; align-items: flex-end; line-height: 1.25; font-size: 13px; color: var(--c-text-2); font-variant-numeric: tabular-nums; white-space: nowrap; }
.livery-ghead-count em { font-style: normal; font-size: 12px; color: var(--c-pos); }
.livery-ghead-count em.none { color: var(--c-muted); }
.livery-ghead > svg { flex: none; color: var(--c-muted); transition: transform 160ms ease; }
.livery-group.open .livery-ghead > svg { transform: rotate(90deg); }
.livery-group.open .livery-ghead { box-shadow: inset 0 -1px 0 var(--c-line); }
.livery-group .livery-slot:first-child { border-top: 0; }
.livery-mark { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 10px; padding: 9px 12px 9px 14px; border-top: 1px solid var(--c-line); background: #0e0e14; color: var(--c-text-2); font-size: 12.5px; line-height: 1.4; }
.livery-mark > svg { flex: none; color: var(--c-muted); }
.livery-mark p { flex: 1 1 120px; min-width: 0; }
.livery-slot-name small.only { color: var(--c-text-2); }
.livery-mark .livery-plate { width: 80px; height: 32px; }
.livery-board { display: grid; grid-template-columns: repeat(auto-fill, minmax(88px, 1fr)); gap: 6px; }
.livery-board .livery-plate { width: 100%; height: 38px; }
.livery-bd-head { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; margin-top: 2px; }
.livery-bd-head small { color: var(--c-muted); font-size: 12.5px; white-space: nowrap; }
.livery-bd-name { min-width: 0; padding: 0; border-radius: 7px; border: 1px solid transparent; background: none; }
.livery-bd-name.lent { opacity: 0.62; }
.livery-bd-name:hover { opacity: 1; border-color: var(--c-line-2); }
.livery-bd-name.on { opacity: 1; border-color: #fff; }
.livery-bd-empty { color: var(--c-muted); }
.livery-bd-sel { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; padding: 10px 12px; border: 1px solid var(--c-line-2); border-radius: 8px; background: #14151c; }
.livery-bd-sel .livery-plate { flex: none; width: 96px; height: 38px; }
.livery-bd-sel p { flex: 1 1 200px; min-width: 0; }
.livery-bd-sel small { flex: 1 1 100%; color: var(--c-muted); font-size: 12.5px; }
@container liverystage (max-width: 600px) {
  .livery-sw-main { grid-auto-flow: row; grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .livery-sw-main button { min-height: 40px; }
}
.livery-plate { flex: none; width: 92px; height: 36px; display: inline-flex; align-items: center; justify-content: center; padding: 0 8px; background: #0c0c12; border: 1px solid var(--c-line); border-radius: 6px; overflow: hidden; }
.livery-plate .logo { max-width: 100%; display: inline-flex; }
.livery-plate .logo-img { max-width: 100% !important; max-height: 100%; object-fit: contain; object-position: center; }
.livery-plate .logo-text { font-size: 11.5px !important; max-width: 76px; overflow: hidden; white-space: normal; text-align: center; line-height: 1.08; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow-wrap: anywhere; }
.livery-plate-empty { background: transparent; border-style: dashed; border-color: var(--c-line-2); color: #6f6f80; font-size: 12px; }
.livery-slot { width: 100%; min-height: 52px; display: flex; align-items: center; gap: 10px; padding: 7px 10px 7px 14px; text-align: left; border-top: 1px solid var(--c-line); transition: background 120ms ease; }
.livery-slot:hover { background: rgba(255, 255, 255, 0.045); }
.livery-slot.on { background: rgba(255, 255, 255, 0.07); box-shadow: inset 3px 0 0 var(--team-r); }
.livery-slot.dim { opacity: 0.42; }
.livery-slot.can .livery-slot-name b::after { content: ''; display: inline-block; width: 7px; height: 7px; margin-left: 7px; border-radius: 50%; background: var(--c-pos); vertical-align: 1px; }
.livery-slot-name { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; line-height: 1.25; }
.livery-slot-name b { color: #fff; font-size: 14px; font-weight: 600; }
.livery-slot-name small { color: var(--c-muted); font-size: 12px; overflow-wrap: anywhere; }
.livery-slot-name small i { font-style: normal; white-space: nowrap; }
.livery-slot-flag { flex: none; width: 18px; display: inline-flex; justify-content: center; color: #77778a; }
.livery-slotrow { display: flex; align-items: center; gap: 4px; padding-right: 10px; border-top: 1px solid var(--c-line); }
.livery-slotrow > .livery-slot { flex: 1 1 auto; width: auto; min-width: 0; border-top: 0; padding-right: 6px; }
.livery-slotrow > .btn { flex: none; white-space: nowrap; }
.livery-slotrow.on { background: rgba(255, 255, 255, 0.07); box-shadow: inset 3px 0 0 var(--team-r); }
.livery-slotrow.on > .livery-slot.on { background: none; box-shadow: none; }
.livery-slot-name small.free { color: var(--c-pos); }
.livery-plate-open { border-color: rgba(60, 200, 120, 0.6); color: var(--c-pos); }
.livery-openbar { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border: 1px solid rgba(60, 200, 120, 0.45); border-radius: 8px; background: rgba(60, 200, 120, 0.06); }
.livery-openbar-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px 10px; }
.livery-openbar-head p { flex: 1 1 180px; min-width: 0; color: var(--c-text-2); font-size: 13px; line-height: 1.35; }
.livery-openbar-head p b { display: block; color: #fff; font-size: 14px; }
.livery-areas { display: flex; flex-wrap: wrap; gap: 6px; }
.livery-area { min-height: 40px; display: inline-flex; align-items: center; gap: 7px; padding: 0 12px; border: 1px solid var(--c-line-2); border-radius: 20px; color: var(--c-text-2); font-size: 13px; white-space: nowrap; transition: border-color 120ms ease, color 120ms ease; }
.livery-area:hover { border-color: #fff; color: #fff; }
.livery-area b { color: var(--c-pos); font-weight: 700; font-variant-numeric: tabular-nums; }
.livery-fill { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px 12px; }
.livery-fill p { flex: 1 1 170px; min-width: 0; }
.livery-pick h5 { font-family: var(--font-display); font-size: 12px; font-weight: 600; letter-spacing: 0.12em; text-transform: uppercase; color: var(--c-muted); }
.livery-pick { padding: 12px; border-top: 1px solid var(--c-line); background: #0e0e14; display: flex; flex-direction: column; gap: 10px; }
.livery-pick p { color: var(--c-text-2); font-size: 13px; line-height: 1.45; }
.livery-pick p b { color: #fff; font-weight: 600; }
.livery-tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(104px, 1fr)); gap: 8px; }
.livery-tile { min-width: 0; display: flex; flex-direction: column; align-items: stretch; gap: 5px; padding: 6px; border: 1px solid var(--c-line); border-radius: 8px; background: var(--c-panel-2); text-align: center; transition: border-color 120ms ease, background 120ms ease; }
.livery-tile:hover { border-color: rgba(255, 255, 255, 0.4); }
.livery-tile.on { border-color: #fff; background: rgba(255, 255, 255, 0.08); }
.livery-tile .livery-plate { width: 100%; height: 40px; border: 0; }
.livery-tile b { color: #fff; font-size: 12px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.livery-tile small { color: var(--c-muted); font-size: 11px; line-height: 1.25; margin-top: -3px; }
.livery-tile small i { font-style: normal; white-space: nowrap; }
.livery-pick-row { display: flex; align-items: center; justify-content: space-between; gap: 6px 10px; flex-wrap: wrap; }
.livery-link { min-height: 40px; display: inline-flex; align-items: center; color: var(--c-text-2); font-size: 13px; text-decoration: underline; text-underline-offset: 3px; text-align: left; }
.livery-link:hover { color: #fff; }
.livery-why { display: flex; flex-direction: column; gap: 6px; }
.livery-why li { color: var(--c-muted); font-size: 12px; line-height: 1.4; list-style: none; }
.livery-why li b { color: var(--c-text-2); font-weight: 600; }
.livery-placing { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px; padding: 10px 12px; border: 1px solid var(--team-r); border-radius: 8px; background: rgba(255, 255, 255, 0.04); }
.livery-placing p { flex: 1 1 160px; min-width: 0; color: var(--c-text-2); font-size: 13px; line-height: 1.35; }
.livery-placing p b { display: block; color: #fff; font-size: 14px; }
.livery-wait { display: flex; flex-direction: column; gap: 8px; }
.livery-wait-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px 10px; }
.livery-wait-head p { flex: 1 1 200px; min-width: 0; }
.livery-wait-head p { color: var(--c-text-2); font-size: 13px; }
.livery-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.livery-chip { display: inline-flex; align-items: center; gap: 8px; height: 44px; padding: 0 2px; border: 1px solid var(--c-line); border-radius: 8px; background: var(--c-panel-2); color: var(--c-text-2); font-size: 12px; transition: border-color 120ms ease; }
.livery-chip:hover { border-color: rgba(255, 255, 255, 0.4); color: #fff; }
.livery-chip.owed { border-color: rgba(255, 194, 51, 0.55); }
.livery-chip .livery-plate { width: 80px; height: 38px; border: 0; }
.livery-chip > span:not(.livery-plate) { padding-right: 8px; }
.livery-chip-more { padding: 0 12px; }
.livery-designs { display: flex; flex-direction: column; gap: 8px; }
.livery-design { display: flex; align-items: center; gap: 12px; padding: 10px 12px; border: 1px solid var(--c-line); border-radius: 8px; background: var(--c-panel-2); text-align: left; transition: border-color 120ms ease; }
.livery-design:hover:not(:disabled) { border-color: rgba(255, 255, 255, 0.4); }
.livery-design.on { border-color: #fff; background: rgba(255, 255, 255, 0.07); }
.livery-design:disabled { opacity: 0.5; }
.livery-design i { flex: none; width: 54px; height: 30px; border-radius: 4px; border: 1px solid rgba(255, 255, 255, 0.18); }
.livery-design i.car { width: 80px; height: 32px; border: 0; border-radius: 0; background: center / contain no-repeat; }
.livery-design i:not(.car) { margin: 0 13px; }
.livery-design span { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; line-height: 1.3; }
.livery-design b { color: #fff; font-size: 14px; font-weight: 600; }
.livery-design small { color: var(--c-muted); font-size: 12px; }
.livery-colors { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.livery-color { position: relative; display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.livery-color span { font-family: var(--font-display); font-size: 12px; font-weight: 600; letter-spacing: 0.12em; text-transform: uppercase; color: var(--c-muted); }
.livery-color input { width: 100%; height: 46px; padding: 0; border: 1px solid var(--c-line-2); border-radius: 6px; background: none; cursor: pointer; appearance: none; -webkit-appearance: none; }
.livery-color input::-webkit-color-swatch-wrapper { padding: 3px; }
.livery-color input::-webkit-color-swatch { border: 0; border-radius: 3px; }
.livery-color input::-moz-color-swatch { border: 0; border-radius: 3px; }
.livery-color input:disabled { opacity: 0.5; cursor: default; }
.livery-color code { font-family: var(--num); font-size: 13px; color: var(--c-text-2); }
.livery-swatches { display: flex; flex-wrap: wrap; gap: 6px; }
.livery-swatch { width: 40px; height: 40px; border-radius: 50%; border: 2px solid rgba(255, 255, 255, 0.16); }
.livery-swatch:hover:not(:disabled) { border-color: #fff; }
.livery-swatch:disabled { opacity: 0.5; }
.livery-name-now { display: flex; align-items: center; gap: 14px; padding: 14px; border: 1px solid var(--c-line); border-radius: 8px; background: var(--c-panel-2); }
.livery-name-now > .tbadge { flex: none; }
.livery-name-now > div { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.livery-name-now > div > span { font-family: var(--font-display); font-size: 12px; font-weight: 600; letter-spacing: 0.12em; text-transform: uppercase; color: var(--c-muted); }
.livery-name-now b { font-family: var(--font-display); font-size: 22px; font-weight: 700; line-height: 1.15; text-transform: uppercase; color: #fff; }
.livery-name-now small { color: var(--c-text-2); font-size: 13px; }
.livery-lock { display: flex; gap: 12px; padding: 14px; border: 1px solid var(--c-line); border-radius: 8px; color: var(--c-text-2); font-size: 14px; line-height: 1.45; }
.livery-lock svg { flex: none; margin-top: 2px; color: var(--c-muted); }
.livery-lock b { display: block; color: #fff; margin-bottom: 2px; }
.livery-form { display: flex; flex-direction: column; gap: 12px; }
.livery-form-err { color: #ff7a71; font-size: 13px; min-height: 18px; }
.livery-sugg { display: flex; flex-wrap: wrap; gap: 6px; }
.livery-sugg button { min-height: 40px; padding: 6px 14px; border: 1px solid var(--c-line-2); border-radius: 20px; color: var(--c-text-2); font-size: 13px; text-align: left; }
.livery-sugg button:hover { border-color: #fff; color: #fff; }
.livery-text { color: var(--c-text-2); font-size: 14px; line-height: 1.5; }
.livery-text b { color: #fff; font-weight: 600; }
@container livery (max-width: 760px) {
  .livery { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
}
@container livery (max-height: 400px) {
  .livery-title { flex-basis: 100px; }
  .livery-title h1 { display: none; }
  .livery-hero-top { padding: 8px 12px 18px; }
  .livery-hero-foot { display: none; }
  .livery-flat { padding: calc(var(--livery-top, 30px) + 4px) 10px 8px; }
  .livery-off { padding: calc(var(--livery-top, 30px) + 6px) 12px 10px; }
  .livery-bar { padding: 6px 8px; gap: 4px 8px; }
  .livery-sub { min-height: 46px; }
  .livery-body { padding: 10px 10px calc(28px + env(safe-area-inset-bottom, 0px)); }
}
@container livery (orientation: portrait) {
  .livery { grid-template-columns: minmax(0, 1fr); grid-template-rows: clamp(260px, 50%, 560px) minmax(0, 1fr); }
  .livery-panel { border-left: 0; border-top: 1px solid var(--c-line); }
  .livery-hero-foot { display: none; }
}
@container livery (orientation: portrait) and (max-width: 560px) {
  .livery-hero-top { padding: 10px 12px 22px; }
  .livery-flat { padding: calc(var(--livery-top, 50px) + 4px) 10px 8px; }
  .livery-bar { padding: 6px 10px 8px; }
  .livery-body { padding: 12px 12px calc(32px + env(safe-area-inset-bottom, 0px)); }
  .livery-tiles { grid-template-columns: repeat(auto-fill, minmax(92px, 1fr)); gap: 6px; }
}
@container livery (orientation: landscape) and (max-width: 540px) {
  .livery-tabs { padding: 6px 4px 0; }
  .livery-tabs .tab { padding: 0 8px; font-size: 14px; letter-spacing: 0.06em; }
  .livery-body { padding-left: 8px; padding-right: 8px; }
  .livery-slot { gap: 8px; padding-left: 10px; padding-right: 8px; }
  .livery-slot > .livery-plate { width: 72px; padding: 0 6px; }
  .livery-ghead { padding-left: 10px; padding-right: 8px; }
}
.livery.stacked { grid-template-rows: clamp(150px, 42%, 240px) minmax(0, 1fr); }
.livery.stacked .livery-title { flex-basis: 100px; }
.livery.stacked .livery-title h1 { display: none; }
.livery.stacked .livery-flat { padding: calc(var(--livery-top, 28px) + 4px) 10px 6px; }
.livery.stacked .livery-panel { display: block; overflow-y: auto; overflow-x: hidden; -webkit-overflow-scrolling: touch; overscroll-behavior: contain; }
.livery.stacked .livery-bar { border-top: 0; border-bottom: 1px solid var(--c-line); }
.livery.stacked .livery-sub.solo { display: none; }
.livery.stacked .livery-body { overflow: visible; gap: 8px; }
@container liverystage (max-width: 420px) {
  .livery-hero-foot { display: none; }
  .livery-sw button { letter-spacing: 0.02em; }
}
`;
function style() { if (!document.getElementById('livery-css')) document.head.append(h('style', { id: 'livery-css' }, CSS)); }

const TIER_SHORT = { title: 'Title', principal: 'Principal', partner: 'Official', supplier: 'Supplier' };
const CLS_LABEL = { prime: 'Prime', major: 'Major', minor: 'Minor', trim: 'Trim', board: 'Board' };
const CLS_ORDER = ['prime', 'major', 'minor', 'trim', 'board'];
// the groups of positions, and the partner board, are also the things the stage can show
const MAIN_LABEL = { car: 'Car', helmet: 'Helmet', suit: 'Driver', teamwear: 'Team', garage: 'Garage', pitwall: 'Pit wall', paddock: 'Paddock', board: 'Board' };
// Close-ups are contextual. The normal angle controls remain available and remember the full-car view.
const CAR_DETAIL = {
  frontWing: 'car-wing', frontWingFlap: 'car-wing', cockpitFront: 'car-deck',
  sidepodTop: 'car-shoulder', sidepodShoulder: 'car-shoulder', sidepodLower: 'car-shoulder', sidepodInlet: 'car-shoulder',
};
const editorView = id => id === 'frontWing' || id === 'cockpitFront' ? 'top' : (LS.SLOT_VIEW || {})[id];
const positionLabel = slot => slot.id === 'sidepodTop' ? 'Sidepod top, rear' : slot.label;
// the drawing each of the garage and paddock views shows
const SCENE = { garage: 'garage', pitwall: 'pitwall', paddock: 'paddock', board: 'board' };
const ROW_NAME = { top: 'headline row', row: 'standard row' };
const ROW_SLOT = { top: 'boardTop', row: 'boardRow' };
const pct = (x) => `${Math.round(x * 100)}%`;
const ANGLES = {
  car: [['car', 'Front'], ['side', 'Side'], ['top', 'Top'], ['rear', 'Rear'], ['onboard', 'On board']],   // update 16: the view from the camera above the driver's head
  helmet: [['helmet-front', 'Front'], ['helmet-side', 'Side'], ['helmet-top', 'Top'], ['helmet-rear', 'Rear']],
  suit: [['driver-front', 'Front'], ['driver-back', 'Back'], ['driver-torso', 'Torso'], ['driver-legs', 'Legs']],
};
// Suit positions that are best seen in one of the two close-ups of the front (collar to hips, hips to boots).
const SUIT_CLOSE = {
  suitChest: 'driver-torso', suitChestLower: 'driver-torso', suitAbdomen: 'driver-torso', suitSide: 'driver-torso', suitBelt: 'driver-torso',
  suitHip: 'driver-legs', suitLeg: 'driver-legs', suitKnee: 'driver-legs', suitShin: 'driver-legs', boots: 'driver-legs',
};
const CAPTION = { teamwear: 'Team kit and the pit crew.', garage: 'The garage, seen from the pit lane.', pitwall: 'The pit wall stand and the pit board.', paddock: 'Media backdrop, transporter and hospitality.', board: 'The partner board on the back wall of the garage.' };
const PAINTS = ['#D40000', '#FF8000', '#FFD400', '#00A651', '#00D2BE', '#0F6FD0', '#11205E', '#5B2A86', '#F08CB7', '#FFFFFF', '#AEB0B2', '#15161A'];
const safe = (fn, fb = null) => { try { const v = fn(); return v == null ? fb : v; } catch (e) { return fb; } };
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const listText = (a) => (a.length <= 1 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);
const pricePct = (vis) => `${Math.round(C.VIS_PRICE[vis] * 100)}%`;

// Thin striped letters in mid blue fade on the near-black plate at this size: these brands show their own reversed artwork there.
const REVERSED_ON_PLATE = new Set(['ibm']);
function reversed(el, brand, e) {
  const im = el.querySelector('img'); if (!im) return el;
  im.decoding = 'sync'; im.loading = 'eager'; // plates sit in a scrolling panel: paint the logo with the row, not a frame later
  if (e && e.white && REVERSED_ON_PLATE.has(brand)) im.src = asset(e.white);
  return el;
}
/** A brand's logo on a dark plate of fixed size, so a column of very different logos still lines up. */
function plate(brand, empty = 'Empty') {
  if (!brand) return h('span.livery-plate.livery-plate-empty', empty);
  const e = ART && ART.BRAND_LOGO ? ART.BRAND_LOGO[ART.brandId ? ART.brandId(brand) : brand] : null; const asp = (e && e.aspect) || 4;
  const tall = asp < 1.5 ? 28 : asp < 2.6 ? 24 : asp < 4 ? 20 : 16;
  return h('span.livery-plate', reversed(ui.logo(brand, { h: tall, maxW: 76, on: '#0c0c12' }), brand, e));
}

// Preserve an editor while moving between screens, never its selection or market counts across careers or teams.
const editors = new WeakMap();
function editorFor(team) {
  if (!editors.has(team)) editors.set(team, {
    view: { tab: 'place', sel: null, placing: null, main: 'car', open: 'car', ang: { car: 'car', helmet: 'helmet-front', suit: 'driver-front' }, drv: 0, why: false, more: false, extra: false, name: null },
    openMemo: { key: '', val: null },
  });
  return editors.get(team);
}

registerScreen({
  id: 'livery', title: 'Livery', group: 'commercial', order: 2, icon: 'palette',
  render(root, ctx) {
    style();
    const st = ctx.state; const teamId = st.teamId;
    const { view, openMemo } = editorFor(st.teams[teamId]);
    const naming = ctx.params.tab === 'name';
    if (ctx.params.tab) { view.tab = ctx.params.tab === 'name' ? 'name' : ctx.params.tab === 'paint' ? 'paint' : 'place'; delete ctx.params.tab; }
    if (ctx.params.brand) {
      const b = ctx.params.brand; delete ctx.params.brand;
      const d = C.dealOf(st, teamId, b, C.layoutSeason(st));
      if (d && (d.owner || !C.isAssociate(d))) {
        view.placing = b; view.tab = 'place'; view.sel = null;
        const held = C.slotsOf(st, teamId, b)[0];
        view.seek = !held;
        if (held) {
          view.open = C.slotGroup(held); view.main = view.open;
          const angle = editorView(held);
          if (ANGLES[view.main]?.some(([k]) => k === angle)) view.ang[view.main] = angle;
        }
      }
    }
    if (view.placing && !C.dealOf(st, teamId, view.placing, C.layoutSeason(st))) view.placing = null;
    const arrive = !!(ctx.params.group || ctx.params.slot);
    if (arrive) {
      const sl = ctx.params.slot && C.slotById[ctx.params.slot] ? ctx.params.slot : null; const g = sl ? C.slotGroup(sl) : ctx.params.group;
      delete ctx.params.group; delete ctx.params.slot;
      if (g === 'board' || C.SLOT_GROUPS.some((x) => x.id === g)) {
        view.tab = naming ? 'name' : 'place'; view.placing = null; view.seek = false; view.name = null;
        view.open = g; view.main = g; view.sel = g === 'board' ? null : sl;
      }
      // a position that is best seen from one angle (the on board positions of update 16) arrives at that angle
      const best = sl && editorView(sl);
      if (best && ANGLES[g] && ANGLES[g].some(([k]) => k === best)) view.ang[g] = best;
    }
    const has3d = !!ctx.showroom.available;
    const detailView = () => has3d && view.tab === 'place' && view.main === 'car' && CAR_DETAIL[view.sel];
    let focus = !!detailView();
    const raceDrivers = () => (st.teams[teamId].drivers || []).slice(0, 2);
    if (view.drv >= raceDrivers().length) view.drv = 0;
    if (!has3d && view.main === 'car') { view.main = 'suit'; view.open = 'suit'; }

    const visual = () => C.teamVisual(st, teamId);
    const driverId = () => raceDrivers()[view.drv] || raceDrivers()[0];
    const driverOf = (id) => { const d = (st.drivers && st.drivers[id]) || {}; const real = driverById[id] || {}; return { ...real, ...d, id, helmet: d.helmet || real.helmet }; };
    const driverInfo = () => driverOf(driverId());
    const driverTag = (id) => { const d = driverOf(id); return d.code || String(d.last || d.name || id).slice(0, 3).toUpperCase(); };
    const marks = () => safe(() => C.personalMarks(st, teamId), []);
    const season = () => C.layoutSeason(st);
    const open = () => C.layoutOpen(st);
    // one entry per brand: a brand with two contracts (a partner deal and a works agreement) shows once, at its higher level
    const myDeals = () => {
      const seen = new Set();
      return safe(() => C.portfolio(st, teamId), []).filter((d) => C.isActive(d, season())).filter((d) => !seen.has(d.brand) && seen.add(d.brand));
    };
    const levelOf = (d) => (d.owner ? 'owner' : d.source === 'engine' ? (d.naming ? 'works partner with naming rights' : 'engine partner') : d.tier === 'supplier' ? 'supplier' : `${TIER_SHORT[d.tier].toLowerCase()} partner`);
    const slotName = (id) => positionLabel(C.slotById[id]).toLowerCase();
    /** Open positions and what fills each. The market count is reused until a deal, a placement, talks or the date change. */
    function openInfo() {
      const t = st.teams[teamId]; const c = st.commercial || {};
      const key = [st.meta && st.meta.id, (st.rng && st.rng.seed) || 0, teamId, st.date, st.phase, (t.livery && t.livery.rev) || 0, (t.sponsors || []).length,
        (t.sponsors || []).reduce((a, d) => a + d.end + (d.leaving ? 1 : 0), 0), Object.keys(c.talks || {}).length, Object.keys(st.brands || {}).length].join('|');
      if (openMemo.key !== key) { openMemo.key = key; openMemo.val = safe(() => C.openPositions(st, teamId), null); }
      return openMemo.val;
    }
    const toMarket = (params) => ctx.nav('sponsors', { tab: 'market', ...params });
    const placeLabel = (brand) => { const n = C.brandName(brand); return n.length <= 12 ? `Place ${n}` : 'Place it'; };
    /** Places a logo and says who lost the position, and what that leaves them with. While the season runs a placement cannot be undone, so it is asked first. */
    async function placeIn(slotId, brandId) {
      const prev = C.slotMap(st, teamId)[slotId].brand; const name = C.brandName(brandId);
      if (!open() && prev !== brandId) {
        const yes = await ctx.ask({ title: `Place ${name}`, text: `${name} goes on the ${slotName(slotId)}. The layout is fixed while the season runs: the logo cannot be moved or taken off until after the last race.`, yes: placeLabel(brandId), no: 'Not now' });
        if (!yes) return false;
      }
      const res = C.assignSlot(st, slotId, brandId);
      if (!res.ok || !prev || prev === brandId) return after(res, res.ok ? `${name} is on the ${slotName(slotId)}.` : null);
      const left = safe(() => C.placements(st, teamId), []).find((p) => p.brand === prev);
      const gone = !C.dealOf(st, teamId, prev, season());
      let tail = '';
      if (gone) tail = '';
      else if (!left || !left.slots.length) tail = ` ${C.brandName(prev)} has no position now.`;
      else if (left.exposure < left.entitled) tail = ` ${C.brandName(prev)} now has ${left.exposure}% exposure and its deal is worth ${left.entitled}%.`;
      else tail = ` ${C.brandName(prev)} keeps the ${listText(left.slots.map(slotName))}.`;
      repaint(); drawBody(); ctx.changed();
      ctx.toast(`${name} takes the ${slotName(slotId)}.${tail}`, tail && !/keeps/.test(tail) ? 'warn' : 'pos');
      return true;
    }
    async function autoPlaceNow() {
      if (!open()) {
        /* in season a placement cannot be undone: say what goes where first, worked out on a copy of the career */
        const plan = safe(() => C.autoPlaceReport(JSON.parse(JSON.stringify(st)), teamId), null);
        const list = plan && plan.changed ? plan.placed.filter((p) => p.slot) : [];
        if (list.length) {
          const what = list.length <= 3 ? listText(list.map((p) => `${C.brandName(p.brand)} on the ${slotName(p.slot)}`)) : `${plural(list.length, 'logo')}`;
          const yes = await ctx.ask({ title: 'Auto place', text: `${list.length <= 3 ? `This puts ${what}.` : `This places ${what} on open positions.`} The layout is fixed while the season runs: ${list.length === 1 ? 'the logo' : 'a logo'} cannot be moved or taken off until after the last race.`, yes: 'Place', no: 'Not now' });
          if (!yes) return;
        }
      }
      const r = C.autoPlaceReport(st, teamId);
      if (!r.changed) { ctx.toast('No free position suits the partners still waiting. Move a logo by hand to make room.', 'info'); return; }
      const over = r.placed.filter((p) => p.replaced).length; const n = r.placed.length;
      const names = r.placed.map((p) => C.brandName(p.brand)); const who = n <= 3 ? listText(names) : `${names.slice(0, 2).join(', ')} and ${n - 2} more`;
      after({ ok: true }, `${plural(n, 'logo')} placed: ${who}.${over ? ` ${over === n ? (n === 1 ? 'It takes' : 'They take') : `${over} of them take`} the ${over === 1 ? 'position of a partner that leaves' : 'positions of partners that leave'} after ${st.season}.` : ''}${r.waiting ? ` ${plural(r.waiting, 'partner still has', 'partners still have')} no position.` : ''}`);
    }

    // ---------------------------------------------------------------- stage: the live car, helmet and driver, or a drawing
    let fitKey = '';
    const SVG_NS = 'http://www.w3.org/2000/svg';
    const title = h('div.livery-title'); const status = h('div.livery-status');
    const flatCanvas = h('canvas'); const flat = h('div.livery-flat', { hidden: true }, flatCanvas);
    const off = h('div.livery-off', { hidden: true }, h('p', 'The live car needs 3D graphics, which are off on this device. Placements still apply to the car on track.'));
    const reticleSvg = document.createElementNS(SVG_NS, 'svg');
    reticleSvg.setAttribute('class', 'livery-reticle');
    reticleSvg.setAttribute('aria-hidden', 'true');
    const reticleTip = h('div.livery-reticle-tip', { hidden: true });
    const foot = h('div.livery-hero-foot');
    const hero = h('div.livery-hero', { tabIndex: 0, 'aria-label': 'Interactive 3D livery stage. Drag or use arrow keys to turn, plus and minus to zoom, click a position to pick.' }, off, flat, reticleSvg, reticleTip, h('div.livery-hero-top', title, status), foot);
    const bar = h('div.livery-bar');

    const helmet2d = () => !has3d && !!(KIT && KIT.renderHelmet);
    /** True when the stage shows a drawing instead of the 3D scene. */
    const isFlat = () => (view.main === 'suit' && !has3d) || view.main === 'teamwear' || !!SCENE[view.main] || (view.main === 'helmet' && helmet2d());
    const isOff = () => !has3d && (view.main === 'car' || (view.main === 'helmet' && !helmet2d()));
    /** A wide stage has room for the front and the back of the driver side by side (2D fallback only). */
    const driverBoth = () => !has3d && !!(KIT && KIT.renderDriver) && hero.clientWidth > hero.clientHeight * 1.45;

    let hoveredSlot = null;
    let draggingHero = false;
    let lastReticleMarkup = '';
    let frameSubInst = null;
    let frameSubOff = null;

    function expandQuad(pts, pad) {
      let cx = 0, cy = 0;
      for (let i = 0; i < 4; i++) { cx += pts[i][0]; cy += pts[i][1]; }
      cx *= 0.25; cy *= 0.25;
      const out = new Array(4);
      for (let i = 0; i < 4; i++) {
        const dx = pts[i][0] - cx, dy = pts[i][1] - cy;
        const len = Math.hypot(dx, dy) || 1;
        out[i] = [pts[i][0] + (dx / len) * pad, pts[i][1] + (dy / len) * pad];
      }
      return out;
    }

    function cornerBracketsPath(q) {
      let d = '';
      for (let i = 0; i < 4; i++) {
        const cur = q[i], prev = q[(i + 3) & 3], next = q[(i + 1) & 3];
        const l1 = Math.hypot(prev[0] - cur[0], prev[1] - cur[1]) || 1;
        const l2 = Math.hypot(next[0] - cur[0], next[1] - cur[1]) || 1;
        const t1 = Math.min(0.30, 11 / l1), t2 = Math.min(0.30, 11 / l2);
        const ax = cur[0] + (prev[0] - cur[0]) * t1, ay = cur[1] + (prev[1] - cur[1]) * t1;
        const bx = cur[0] + (next[0] - cur[0]) * t2, by = cur[1] + (next[1] - cur[1]) * t2;
        d += `M${ax.toFixed(1)},${ay.toFixed(1)}L${cur[0].toFixed(1)},${cur[1].toFixed(1)}L${bx.toFixed(1)},${by.toFixed(1)}`;
      }
      return d;
    }

    function quadSvg(anchor, mode) {
      const q = expandQuad(anchor.corners, mode === 'sel' ? 4 : 3);
      const ptsStr = q.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
      const op = Math.max(0, Math.min(1, anchor.alpha == null ? 1 : anchor.alpha)).toFixed(3);
      if (mode === 'sel') {
        const br = cornerBracketsPath(q);
        return `<g opacity="${op}" data-slot="${anchor.id}" data-mode="sel">`
          + `<polygon points="${ptsStr}" fill="rgba(255,255,255,0.11)" stroke="rgba(6,8,12,0.85)" stroke-width="3.4" stroke-linejoin="round"/>`
          + `<polygon points="${ptsStr}" fill="none" stroke="rgba(255,255,255,0.88)" stroke-width="1.35" stroke-linejoin="round"/>`
          + `<path d="${br}" fill="none" stroke="rgba(6,8,12,0.90)" stroke-width="4.6" stroke-linecap="round" stroke-linejoin="round"/>`
          + `<path d="${br}" fill="none" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`
          + '</g>';
      }
      return `<g opacity="${op}" data-slot="${anchor.id}" data-mode="hover">`
        + `<polygon points="${ptsStr}" fill="rgba(255,255,255,0.09)" stroke="rgba(6,8,12,0.78)" stroke-width="2.8" stroke-linejoin="round"/>`
        + `<polygon points="${ptsStr}" fill="none" stroke="rgba(255,255,255,0.80)" stroke-width="1.25" stroke-dasharray="4 3" stroke-linejoin="round"/>`
        + '</g>';
    }

    function syncReticle() {
      const inst = ctx.showroom.instance;
      const active = has3d && !isFlat() && !isOff() && view.main === 'suit' && view.tab === 'place' && inst && typeof inst.projectSlot === 'function';
      if (!active) {
        if (lastReticleMarkup) { reticleSvg.innerHTML = ''; lastReticleMarkup = ''; }
        delete reticleSvg.dataset.selected;
        delete reticleSvg.dataset.selectedVisible;
        delete reticleSvg.dataset.hover;
        reticleTip.hidden = true;
        hero.classList.remove('slot-hover');
        return;
      }
      const selId = view.sel && C.slotById[view.sel] && C.slotGroup(view.sel) === 'suit' ? view.sel : null;
      const hovId = !draggingHero && hoveredSlot && C.slotById[hoveredSlot] && C.slotGroup(hoveredSlot) === 'suit' ? hoveredSlot : null;
      const parts = [];
      let selVisible = 0;
      if (hovId && hovId !== selId) {
        const hList = safe(() => inst.projectSlot(hovId), []) || [];
        for (let i = 0; i < hList.length; i++) parts.push(quadSvg(hList[i], 'hover'));
      }
      if (selId) {
        const sList = safe(() => inst.projectSlot(selId), []) || [];
        selVisible = sList.length;
        for (let i = 0; i < sList.length; i++) parts.push(quadSvg(sList[i], 'sel'));
        reticleSvg.dataset.selected = selId;
        reticleSvg.dataset.selectedVisible = String(selVisible);
      } else {
        delete reticleSvg.dataset.selected;
        delete reticleSvg.dataset.selectedVisible;
      }
      const markup = parts.join('');
      if (markup !== lastReticleMarkup) {
        reticleSvg.innerHTML = markup;
        lastReticleMarkup = markup;
      }
      if (hovId) {
        const hList = safe(() => inst.projectSlot(hovId), []) || [];
        if (hList.length) {
          let best = hList[0];
          for (let i = 1; i < hList.length; i++) if (hList[i].depth < best.depth) best = hList[i];
          const w = hero.clientWidth || 320, hh = hero.clientHeight || 320;
          const tx = Math.max(58, Math.min(w - 58, best.cx));
          const ty = Math.max(66, Math.min(hh - 18, best.y));
          reticleTip.textContent = C.slotById[hovId].label;
          reticleTip.style.transform = `translate(${tx.toFixed(1)}px, ${ty.toFixed(1)}px) translate(-50%, calc(-100% - 10px))`;
          reticleTip.hidden = false;
          reticleSvg.dataset.hover = hovId;
          hero.classList.add('slot-hover');
        } else {
          reticleTip.hidden = true;
          delete reticleSvg.dataset.hover;
          hero.classList.remove('slot-hover');
        }
      } else {
        reticleTip.hidden = true;
        delete reticleSvg.dataset.hover;
        hero.classList.remove('slot-hover');
      }
    }

    function setHover(slotId) {
      if (slotId === hoveredSlot) return;
      hoveredSlot = slotId || null;
      syncReticle();
    }

    function ensureFrameSub() {
      const inst = ctx.showroom.instance;
      if (!inst || inst === frameSubInst || typeof inst.onFrame !== 'function') return;
      if (frameSubOff) { frameSubOff(); frameSubOff = null; }
      frameSubInst = inst;
      frameSubOff = inst.onFrame(syncReticle);
      syncReticle();
    }

    function show3d(forceGlide = false) {
      if (!has3d) return;
      const v = view.main === 'helmet' ? view.ang.helmet : view.main === 'suit' ? view.ang.suit : (focus && detailView()) || view.ang.car;
      ctx.showroom.show({ team: visual(), teamId, driverId: driverId(), driver: driverInfo(), view: v, forceGlide });
      ensureFrameSub();
    }
    function paintFlat() {
      if (!KIT || !isFlat()) return;
      const tv = visual(); const d = driverInfo();
      const highlight = view.tab !== 'place' ? undefined : view.main === 'board' ? (view.name && view.name.row ? ROW_SLOT[view.name.row] : undefined) : view.sel && C.slotGroup(view.sel) === view.main ? view.sel : undefined;
      const run = (fn) => { try { const r = fn(); if (r && r.catch) r.catch(() => { /* a logo failed to load: the drawing stays without it */ }); } catch (e) { /* drawing is best effort */ } };
      if (view.main === 'suit') {
        if (KIT.renderDriver) run(() => KIT.renderDriver(flatCanvas, tv, d, { view: view.ang.suit === 'driver-torso' ? 'torso' : view.ang.suit === 'driver-legs' ? 'legs' : driverBoth() ? 'both' : view.ang.suit === 'driver-back' ? 'back' : 'front', highlight }));
        else run(() => KIT.renderSuit(flatCanvas, tv, d));
      } else if (view.main === 'teamwear') run(() => (KIT.renderTeamWear || KIT.renderKit)(flatCanvas, tv, { highlight }));
      else if (SCENE[view.main]) run(() => (KIT.renderGarage || KIT.renderKit)(flatCanvas, tv, { highlight, scene: SCENE[view.main] }));
      else if (view.main === 'helmet') run(() => KIT.renderHelmet(flatCanvas, tv, d, { view: view.ang.helmet.replace('helmet-', ''), highlight }));
    }
    function drawHero() {
      const nm = C.teamName(st, teamId);
      mount(title, h('span', `${season()} livery`), h('h1', nm.name));
      mount(status, open() ? ui.pill('Open for changes', 'pos') : ui.pill('Season running', 'warn'));
      const slot = view.sel ? C.slotById[view.sel] : null; const named = view.main === 'board' && view.name ? C.brandName(view.name.brand) : null;
      mount(foot, h('span', has3d && !isFlat() ? 'Drag to turn. Click a position to pick. Scroll to zoom.' : ''), named ? h('span', 'Selected: ', h('b', named)) : slot ? h('span', 'Selected: ', h('b', positionLabel(slot))) : null);
      const sw = (cls, label, opts, value, onPick, allowSame = false) => h(`div.livery-sw${cls}`, { role: 'group', 'aria-label': label }, opts.map(([v, text]) => h('button', { type: 'button', class: v === value && 'on', 'aria-pressed': v === value ? 'true' : 'false', onClick: () => { if (allowSame || v !== value) onPick(v); } }, text)));
      // a wide stage in 2D fallback shows the front and the back of the driver side by side; live 3D keeps all 4 angle presets
      const flatDriverBoth = !has3d && view.main === 'suit' && driverBoth();
      const detail = detailView();
      const angles = detail ? [...ANGLES.car, [detail, 'Detail']] : view.main !== 'suit' ? ANGLES[view.main] : (!has3d && !(KIT && KIT.renderDriver)) ? null
        : flatDriverBoth ? [['driver-front', 'Full'], ...ANGLES.suit.slice(2)] : ANGLES.suit;
      const angle = focus && detail ? detail : flatDriverBoth && view.ang.suit === 'driver-back' ? 'driver-front' : view.ang[view.main];
      const pickAngle = v => {
        focus = v === detail;
        if (!focus) view.ang[view.main] = v;
        applyView(true);
      };
      const drivers = (view.main === 'helmet' || view.main === 'suit') && raceDrivers().length > 1 ? raceDrivers() : null;
      mount(bar,
        sw('.livery-sw-main', 'Show', [...C.SLOT_GROUPS.map((g) => [g.id, MAIN_LABEL[g.id]]), ['board', MAIN_LABEL.board]], view.main, (v) => setMain(v, true)),
        h('div.livery-sub', { class: !angles && !drivers && 'solo' },
          angles ? sw(detail ? '.livery-sw-detail' : '', 'Angle', angles, angle, pickAngle, has3d && !isFlat())
            : h('p', view.main === 'suit' ? 'Suit, gloves and boots.' : CAPTION[view.main] || ''),
          drivers ? sw('', 'Driver', drivers.map((id, i) => [i, driverTag(id)]), view.drv, (i) => { view.drv = i; applyView(); }) : null));
    }
    /** Shows the scene or the drawing for the current view. */
    function applyView(forceGlide = false) {
      flat.hidden = !isFlat(); off.hidden = !isOff();
      if (isFlat() || view.main !== 'suit') hoveredSlot = null;
      drawHero();
      if (isFlat()) paintFlat(); else show3d(forceGlide);
      fit();
      syncReticle();
    }
    /** Switches the stage to one of the groups or to the partner board, and opens it in the list. */
    function setMain(id, andList) {
      view.main = id;
      if (andList && view.tab === 'place' && view.open !== id) { view.open = id; view.sel = null; drawBody(); toGroup(); }
      applyView();
    }
    /** Repaint everything that shows the livery after a change. */
    function repaint() { show3d(); paintFlat(); drawHero(); syncReticle(); }
    /** Turns the stage to where a position is best seen. */
    function camFor(slotId, forceGlide = false) {
      const g = C.slotGroup(slotId); const v = (g === 'suit' && (has3d || (KIT && KIT.renderDriver)) && SUIT_CLOSE[slotId]) || editorView(slotId);
      view.main = g;
      focus = !!detailView();
      if (ANGLES[g] && v && ANGLES[g].some(([k]) => k === v)) view.ang[g] = v;
      // a driver's personal mark hides the team's logo in that position: show the driver it applies to
      if (g === 'helmet' || g === 'suit') {
        const mine = (id) => marks().some((m) => m.driver === id && m.slot === slotId);
        if (mine(driverId())) { const i = raceDrivers().findIndex((id) => !mine(id)); if (i >= 0) view.drv = i; }
      }
      applyView(forceGlide);
    }

    // ---------------------------------------------------------------- panel
    const body = h('div.livery-body');
    let stacked = false;
    /** The box that scrolls the list: the list itself, or the whole panel on a short upright phone. */
    const sc = () => (stacked ? panel : body);
    // a tap on a position in the drawing selects it in the list
    flatCanvas.addEventListener('click', (e) => {
      if (!KIT || !KIT.kitSpots || view.tab !== 'place') return;
      const r = flatCanvas.getBoundingClientRect(); const x = e.clientX - r.left; const y = e.clientY - r.top;
      const hit = KIT.kitSpots(flatCanvas).filter((q) => C.slotById[q.id] && x >= q.x - 5 && x <= q.x + q.w + 5 && y >= q.y - 5 && y <= q.y + q.h + 5).sort((a, b) => a.w * a.h - b.w * b.h)[0];
      if (!hit) return;
      if (C.slotById[hit.id].cls === 'board') {   // a place on the partner board: show whose name it is
        if (view.placing) return;
        const row = hit.id === 'boardTop' ? 'top' : 'row';
        view.name = hit.brand ? { brand: hit.brand, row } : null; view.sel = null; view.open = 'board';
        if (view.main !== 'board') setMain('board', false); else { drawHero(); paintFlat(); }
        drawBody(); toGroup(); return;
      }
      if (hit.id === view.sel) return;
      const g = C.slotGroup(hit.id); if (view.open !== g) { view.open = g; drawBody(); }
      const find = () => [...body.querySelectorAll('.livery-slot')].find((el) => el.dataset.slot === hit.id);
      const row = find(); if (!row) return;
      row.click();
      requestAnimationFrame(() => { const el = find(); if (!el) return; const a = el.getBoundingClientRect(); const b = sc().getBoundingClientRect(); if (a.top < b.top || a.bottom > b.bottom) sc().scrollTop += a.top - b.top - 8; });
    });
    const tabsBox = h('div.livery-tabs');
    const panel = h('div.livery-panel', tabsBox, body);
    function drawTabs() {
      mount(tabsBox, ui.tabs({ tabs: [{ id: 'place', label: 'Placement' }, { id: 'paint', label: 'Paint' }, { id: 'name', label: 'Team name' }], active: view.tab, onChange: (id) => { view.tab = id; drawBody(true); syncReticle(); } }));
    }
    function drawBody(top) {
      if (focus && !detailView()) { focus = false; applyView(true); }
      const box = sc(); const y = top ? (stacked ? Math.min(box.scrollTop, tabsBox.offsetTop) : 0) : box.scrollTop;
      mount(body, view.tab === 'paint' ? paintTab() : view.tab === 'name' ? nameTab() : placeTab());
      box.scrollTop = y;
    }
    /** Brings the open group's heading to the top of the list. */
    function toGroup() {
      const el = body.querySelector('.livery-group.open'); if (!el) return;
      const box = sc(); const top = el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
      if (top < box.scrollTop || top > box.scrollTop + box.clientHeight * 0.5) box.scrollTop = Math.max(0, top - 8);
    }
    /** Scrolls the selected position into view (arriving from another screen with a position named). */
    function toSel() {
      const el = body.querySelector('.livery-slot.on'); if (!el) return toGroup();
      const box = sc(); const top = el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
      if (top < box.scrollTop || top + el.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = Math.max(0, top - Math.round(box.clientHeight * 0.3));
    }
    function after(res, okText) {
      if (res && res.ok === false) { ctx.toast(res.reason || 'That is not possible.', 'warn'); return false; }
      repaint(); drawBody(); ctx.changed();
      if (okText) ctx.toast(okText, 'pos');
      return true;
    }

    // ------------------------------------------------ placement
    function placeTab() {
      const map = C.slotMap(st, teamId); const all = myDeals();
      // associates have no position of their own: they are on the partner board and never in the pickers
      const deals = all.filter((d) => d.owner || !C.isAssociate(d));
      const byBrand = Object.fromEntries(deals.map((d) => [d.brand, d]));
      const place = safe(() => C.placements(st, teamId), []).filter((p) => byBrand[p.brand] && !byBrand[p.brand].owner);
      const waiting = place.filter((p) => p.exposure < p.entitled || !p.slots.length)
        .sort((a, b) => (b.entitled - b.exposure) - (a.entitled - a.exposure) || C.tierRank(byBrand[a.brand].tier) - C.tierRank(byBrand[b.brand].tier) || byBrand[b.brand].value - byBrand[a.brand].value);
      const owed = waiting.filter((p) => p.exposure < p.entitled);
      const placing = view.placing ? byBrand[view.placing] : null;
      // a partner with no position yet, sent here to be placed: open the first area that has a position it can take
      if (view.seek) {
        view.seek = false;
        const g = placing ? C.SLOT_GROUPS.find((x) => C.SLOTS.some((sl) => C.slotGroup(sl.id) === x.id && sl.cls !== 'board' && map[sl.id].brand !== placing.brand && !blockFor(sl.id, map[sl.id], placing))) : null;
        if (g) { view.open = g.id; if (view.main !== g.id) { view.main = g.id; setTimeout(() => safe(() => applyView(), null), 0); } }
      }
      const personal = marks();
      const out = [];
      const op = openInfo() || { total: 0, areas: [], slots: {}, waiting: [] };
      const areaOf = Object.fromEntries(op.areas.map((a) => [a.id, a]));
      // a waiting partner can be placed at once only where an open position suits it
      const canAuto = !op.areas.length || op.waiting.some((w) => w.fits.length) || waiting.some((p) => p.exposure < p.entitled);

      if (!open()) out.push(ui.note(op.total ? 'Open positions can be filled now. The full layout opens after the last race.' : 'The layout is fixed while the season runs. It opens after the last race.', 'info'));

      if (placing) {
        const held = C.slotsOf(st, teamId, placing.brand);
        out.push(h('div.livery-placing', plate(placing.brand),
          h('p', h('b', `Placing ${C.brandName(placing.brand)}`), held.length ? `Now on the ${listText(held.map((id) => C.slotById[id].label.toLowerCase()))}. Pick another position.` : 'Pick a position marked with a green dot.'),
          ui.btn('Done', { kind: 'secondary', size: 'sm', onClick: () => { view.placing = null; drawBody(); } })));
      } else if (waiting.length) {
        out.push(h('div.livery-wait',
          h('div.livery-wait-head',
            h('p', owed.length ? `${plural(owed.length, 'partner has', 'partners have')} less exposure than ${owed.length === 1 ? 'its deal is' : 'their deals are'} worth.`
              : !canAuto ? `${waiting.length === 1 ? `${C.brandName(waiting[0].brand)} has` : `${waiting.length} partners have`} no position, and every position ${waiting.length === 1 ? 'it' : 'they'} could take is filled. ${open() ? `Tap ${waiting.length === 1 ? 'it' : 'one'}, then a position with a green dot, to move a logo out and give ${waiting.length === 1 ? 'it' : 'the partner'} that place.` : 'Logos can move after the last race.'}`
                : `${waiting.length === 1 ? `${C.brandName(waiting[0].brand)} pays` : `${waiting.length} partners pay`} for a position and ${waiting.length === 1 ? 'has' : 'have'} no logo placed. ${op.waiting.some((w) => w.fits.length) ? `Auto place gives ${waiting.length === 1 ? 'it' : 'each'} an open position, or tap ${waiting.length === 1 ? 'it' : 'one'} to choose.` : `Tap ${waiting.length === 1 ? 'it' : 'one'} to choose a position.`}`),
            !canAuto ? null : ui.btn('Auto place', { kind: 'secondary', size: 'sm', icon: 'zap', title: open() && season() > st.season ? `Gives partners without a logo the empty positions and those of partners that leave after ${st.season}, largest deals first.` : 'Fills empty positions with partners that have none, largest deals first.', onClick: autoPlaceNow })),
          h('div.livery-chips', (view.more ? waiting : waiting.slice(0, waiting.length > 8 ? 7 : 8)).map((p) => h('button.livery-chip', { type: 'button', class: p.exposure < p.entitled && 'owed', title: `${C.brandName(p.brand)}, ${levelOf(byBrand[p.brand])}. ${p.exposure < p.entitled ? `Its deal is worth ${p.entitled}% exposure, it has ${p.exposure}%.` : 'No logo placed.'}`, 'aria-label': `Place ${C.brandName(p.brand)}`, onClick: () => { view.placing = p.brand; view.sel = null; drawBody(); } },
            plate(p.brand), p.exposure < p.entitled ? h('span', `${p.exposure} of ${p.entitled}%`) : null)),
            waiting.length > 8 ? h('button.livery-chip.livery-chip-more', { type: 'button', onClick: () => { view.more = !view.more; drawBody(); } }, view.more ? 'Show fewer' : `${waiting.length - 7} more`) : null)));
      }

      if (!placing && op.total) {
        out.push(h('div.livery-openbar',
          h('div.livery-openbar-head',
            h('p', h('b', `${plural(op.total, 'open position')} for ${season()}`), op.waiting.some((w) => w.fits.length) ? 'A partner is waiting for one. The rest can be sold on the market.' : 'Sell one to a new partner, or give it to a partner you have.'),
            ui.btn('Find partners', { kind: 'primary', size: 'sm', icon: 'handshake', onClick: () => toMarket({ area: 'all' }) })),
          h('div.livery-areas', op.areas.filter((a) => a.open).map((a) => h('button.livery-area', { type: 'button', 'data-area': a.id, 'aria-label': `${a.label}: ${a.open} open`, onClick: () => { view.sel = null; view.open = a.id; drawBody(); toGroup(); setMain(a.id, false); } }, MAIN_LABEL[a.id], h('b', a.open))))));
      }

      for (const g of C.SLOT_GROUPS) {
        // most valuable first: class, then exposure, then the order the positions were added in
        const slots = C.SLOTS.filter((s) => C.slotGroup(s.id) === g.id).map((s, i) => [s, i]).sort((x, y) => CLS_ORDER.indexOf(x[0].cls) - CLS_ORDER.indexOf(y[0].cls) || y[0].exposure - x[0].exposure || x[1] - y[1]).map((x) => x[0]);
        const isBoard = (s) => s.cls === 'board';
        const used = slots.filter((s) => map[s.id].brand);
        const isOpen = view.open === g.id;
        const canGo = placing ? slots.filter((s) => !isBoard(s) && map[s.id].brand !== placing.brand && !blockFor(s.id, map[s.id], placing)).length : 0;
        const rows = [];
        if (isOpen) for (const s of slots) {
          const info = map[s.id]; const on = view.sel === s.id;
          const mine = personal.filter((m) => m.slot === s.id);
          const only = mine.some((m) => m.seat === 'race') ? raceDrivers().filter((id) => !mine.some((m) => m.driver === id)).map((id) => driverOf(id).last || driverTag(id)) : [];
          const tags = [CLS_LABEL[s.cls], `${s.exposure}% exposure`, s.vis === 'tv' ? 'TV' : 'Paddock'];
          let cls = null; let sub = null;
          if (placing) {
            const why = info.brand === placing.brand ? 'here' : blockFor(s.id, info, placing);
            if (why === 'here') sub = `${C.brandName(placing.brand)} is here`;
            else if (why) { cls = 'dim'; sub = why; } else cls = 'can';
          } else if (info.leaving) sub = `${C.brandName(info.brand)} leaves after ${st.season}`;
          // what the position needs, in words, and the one tap that does it
          const row = !isBoard(s) && !placing ? op.slots[s.id] : null; const vac = row && row.state !== 'filled' ? row : null;
          const act = vac && vac.state === 'open' && vac.action !== 'extra' && !(on && vac.action === 'market')   // the open picker carries the same button
            ? (vac.action === 'place' ? ui.btn(placeLabel(vac.place[0]), { kind: 'primary', size: 'sm', title: `Put ${C.brandName(vac.place[0])} on the ${slotName(s.id)}`, onClick: () => { view.sel = s.id; camFor(s.id); placeIn(s.id, vac.place[0]); } })
              : ui.btn('Find a partner', { kind: 'secondary', size: 'sm', title: `Brands that would sign for the ${slotName(s.id)}`, onClick: () => toMarket({ slot: s.id }) })) : null;
          const btn = h('button.livery-slot', { type: 'button', 'data-slot': s.id, class: [on && 'on', cls], 'aria-expanded': on ? 'true' : 'false', title: placing && cls === 'dim' ? sub : null, onClick: () => pickSlot(s.id, info) },
            h('span.livery-slot-name', h('b', positionLabel(s)), h('small', { class: vac && vac.state === 'open' && 'free' }, vac ? vac.text : sub || tags.map((t, i) => [i ? ' · ' : null, h('i', t)])), only.length && !sub ? h('small.only', `Applies to ${listText(only)} only`) : null),
            act ? null : vac && !info.brand ? h('span.livery-plate.livery-plate-empty', { class: vac.state === 'open' && 'livery-plate-open' }, vac.state === 'open' ? 'Open' : vac.state === 'held' ? 'Held' : 'Empty') : plate(info.brand),
            act ? null : h('span.livery-slot-flag', info.locked ? ui.icon('lock', { size: 14 }) : null));
          rows.push(act ? h('div.livery-slotrow', { class: on && 'on' }, btn, act) : btn);
          for (const m of mine) rows.push(h('div.livery-mark', ui.icon('lock', { size: 14 }), h('p', `Locked for ${m.name}. ${C.brandName(m.brand)} is a personal partner and stays on this helmet at every team.${m.seat === 'reserve' ? ' The team position applies to both race drivers.' : ''}`), plate(m.brand)));
          if (on && !placing) rows.push(picker(s, info, deals, vac));
        }
        out.push(h('div.livery-group', { class: isOpen && 'open' },
          h('button.livery-ghead', { type: 'button', 'aria-expanded': isOpen ? 'true' : 'false', onClick: () => { view.sel = null; if (isOpen) { view.open = null; drawBody(); } else { view.open = g.id; drawBody(); toGroup(); setMain(g.id, false); } } },
            h('span.livery-ghead-name', h('b', g.label), h('small', `${C.VIS_LABEL[g.vis]} · ${pricePct(g.vis)} price point`)),
            h('span.livery-ghead-count', h('span', `${used.length} of ${slots.length}`), placing ? h('em', { class: !canGo && 'none' }, canGo ? `${canGo} can take it` : 'none can take it')
              : areaOf[g.id] && (areaOf[g.id].open || areaOf[g.id].held) ? h('em', { class: !areaOf[g.id].open && 'none' }, [areaOf[g.id].open ? `${areaOf[g.id].open} open` : null, areaOf[g.id].held ? `${areaOf[g.id].held} held` : null].filter(Boolean).join(' · ')) : null),
            ui.icon('chevron-right', { size: 16 })),
          rows));
      }
      const bd = safe(() => C.boardRows(st, teamId), null);
      if (bd) {
        const isOpen = view.open === 'board'; const sold = op.board ? op.board.top.sold + op.board.row.sold : bd.top.filter((x) => x.paid).length + bd.row.filter((x) => x.paid).length;
        const places = bd.places.top + bd.places.row; const free = bd.free.top + bd.free.row;
        out.push(h('div.livery-group', { class: isOpen && 'open', 'data-group': 'board' },
          h('button.livery-ghead', { type: 'button', 'aria-expanded': isOpen ? 'true' : 'false', onClick: () => { view.sel = null; if (isOpen) { view.open = null; drawBody(); } else { view.open = 'board'; drawBody(); toGroup(); setMain('board', false); } } },
            h('span.livery-ghead-name', h('b', 'Partner board'), h('small', `Headline row ${pct(C.BOARD.top.price)} · standard row ${pct(C.BOARD.row.price)} price point`)),
            h('span.livery-ghead-count', h('span', `${Math.max(sold, bd.top.length + bd.row.length)} of ${places} places taken`), placing ? h('em.none', 'no position') : free ? h('em', `${free} for sale`) : null),
            ui.icon('chevron-right', { size: 16 })),
          isOpen ? boardPanel(bd, op.board, all, !!placing) : null));
      }
      return out;
    }
    /** The partner board on the back wall of the garage: a headline row and a standard row. A partner pays for a place in a row. Nothing is assigned by hand. */
    function boardPanel(bd, count, deals, busy) {
      const box = h('div.livery-pick.livery-bd');
      const dealOf = (brand) => deals.find((d) => d.brand === brand) || null;
      const sel = view.name && [...bd.top, ...bd.row].some((x) => x.brand === view.name.brand) ? view.name : null;
      const rowBox = (row) => {
        const list = bd[row]; const c = count ? count[row] : { sold: list.filter((x) => x.paid).length, free: bd.free[row], places: bd.places[row] };
        return [h('div.livery-bd-head', h('h5', row === 'top' ? 'Headline row' : 'Standard row'), h('small', `${c.sold} of ${c.places} sold · ${pct(C.BOARD[row].price)} price point`)),
          list.length ? h('div.livery-board', list.map((x) => h('button.livery-bd-name', { type: 'button', 'data-brand': x.brand, class: [sel && sel.brand === x.brand && 'on', !x.paid && 'lent'], 'aria-pressed': sel && sel.brand === x.brand ? 'true' : 'false',
            title: `${C.brandName(x.brand)}${x.paid ? '' : row === 'top' ? ', in a spare place' : ''}`, onClick: () => { view.name = sel && sel.brand === x.brand ? null : { brand: x.brand, row }; drawHero(); paintFlat(); drawBody(); } }, plate(x.brand))))
            : h('p.livery-bd-empty', row === 'top' ? 'No name in the headline row yet.' : 'No name in the standard row yet.')];
      };
      const lent = bd.top.filter((x) => !x.paid).length;
      const waits = [...bd.top, ...bd.row].filter((x) => { const d = dealOf(x.brand); return !x.paid && d && !C.boardOf(d); }).map((x) => C.brandName(x.brand));
      const waitText = !waits.length ? '' : waits.length === 1 ? ` ${waits[0]} is named here while it waits for a position. It has not bought a place.` : ` ${waits.length} partners are named here while they wait for a position. They have not bought a place.`;
      box.append(h('p', `${bd.places.top} large places along the top and ${bd.places.row} below. A partner pays for a place in a row. Nothing here is placed by hand.${lent ? ` ${plural(lent, 'spare headline place shows', 'spare headline places show')} ${lent === 1 ? 'a name' : 'names'} from below until ${lent === 1 ? 'it is' : 'they are'} sold.` : ''}${waitText}`));
      box.append(...rowBox('top').flat(), ...rowBox('row').flat());
      if (sel && !busy) {
        const d = dealOf(sel.brand); const nm = C.brandName(sel.brand); const own = d ? C.boardOf(d) : null; const x = bd[sel.row].find((y) => y.brand === sel.brand);
        const ends = d && d.end === st.season && !d.leaving && !deals.some((y) => y.brand === d.brand && y.start > d.end) && !safe(() => C.portfolio(st, teamId), []).some((y) => y.brand === d.brand && y.start > d.end);
        const what = !d ? '' : C.isAssociate(d) ? (own === 'top' ? 'It pays for a place in the headline row.' : sel.row === 'top' && !x.paid ? 'It pays for a place in the standard row and is shown in the headline row while a place there is unsold.' : 'It pays for a place in the standard row.')
          : x && x.paid ? `It has a position of its own and pays for a place in the ${ROW_NAME[own || sel.row]} as well.` : 'It pays for a position and has no logo placed. It is named here until it has one.';
        box.append(h('div.livery-bd-sel', plate(sel.brand),
          h('p', h('b', nm), d ? `, ${levelOf(d)}, ${fmtMoney(C.feeIn(d, season()))} a year until the end of ${d.end}. ${what}` : '.'),
          d && !C.isAssociate(d) && !(x && x.paid) ? ui.btn(placeLabel(sel.brand), { kind: 'primary', size: 'sm', onClick: () => { view.placing = sel.brand; view.sel = null; view.seek = true; drawBody(); } })
            : ends && own !== 'top' && bd.free.top > 0 ? ui.btn('Offer the headline row', { kind: 'primary', size: 'sm', title: `Open the renewal term sheet for ${nm} with the headline row on it`, onClick: () => ctx.nav('sponsors', { tab: 'renewals', brand: sel.brand, board: 'top' }) })
            : ends ? ui.btn('Renew', { kind: 'secondary', size: 'sm', onClick: () => ctx.nav('sponsors', { tab: 'renewals', brand: sel.brand }) })
            : d ? h('small', `The row can change when the deal is renewed, in ${d.end}.`) : null));
      }
      if (!busy) box.append(h('div.livery-fill',
        h('p', h('b', `${bd.free.top} headline and ${bd.free.row} standard places are for sale. `), 'Any brand on the market can take one: choose the row on its term sheet.'),
        ui.btn('Find partners', { kind: 'secondary', size: 'sm', icon: 'handshake', onClick: () => toMarket({}) })));
      return box;
    }
    /** Why the partner being placed cannot go into this slot, or null. */
    function blockFor(slotId, info, deal) {
      if (info.brand && info.owner) return "The team's own branding";
      if (info.brand && info.locked) return `Guaranteed to ${C.brandName(info.brand)}`;
      if (info.brand && !open()) return 'Fixed until the off-season';
      const why = C.slotRule(st, teamId, slotId, deal);
      return why ? shortRule(why) : null;
    }
    const shortRule = (why) => (/reserved for/.test(why) ? `Reserved for ${why.split('reserved for ')[1].replace(/\.$/, '')}` : /already holds/.test(why) ? 'Has all the positions its level allows' : why.replace(/\.$/, ''));
    function pickSlot(slotId, info, keepCam = false) {
      if (view.placing) {
        if (info.brand === view.placing || C.slotById[slotId].cls === 'board') return;
        view.sel = slotId;
        if (!keepCam) camFor(slotId, true); else { drawHero(); syncReticle(); }
        placeIn(slotId, view.placing);
        return;
      }
      view.sel = (!keepCam && view.sel === slotId) ? null : slotId; view.why = false; view.extra = false;
      if (view.sel) {
        if (!keepCam) camFor(slotId, true); else { drawHero(); syncReticle(); }
      } else { drawHero(); paintFlat(); syncReticle(); }
      drawBody();
    }
    function picker(slot, info, deals, vac) {
      const box = h('div.livery-pick');
      const cur = info.brand ? C.brandName(info.brand) : null;
      if (info.brand && info.owner) { box.append(h('p', h('b', cur), " is the team's own branding and stays on the car.")); return box; }
      if (info.brand && info.locked) {
        const d = deals.find((x) => x.brand === info.brand);
        box.append(h('p', 'The contract guarantees this position to ', h('b', cur), d ? ` until the end of ${d.end}.` : '.', ' It can move when the deal is renegotiated.'));
        return box;
      }
      if (info.brand && !open()) { box.append(h('p', h('b', cur), ' holds this position for the season. Positions can be reassigned in the off-season.')); return box; }
      const can = []; const cannot = {};
      for (const d of deals) {
        const why = C.slotRule(st, teamId, slot.id, d);
        if (!why || d.brand === info.brand) can.push(d); else { const k = shortRule(why); (cannot[k] = cannot[k] || []).push(C.brandName(d.brand)); }
      }
      can.sort((a, b) => (b.brand === info.brand) - (a.brand === info.brand) || C.tierRank(a.tier) - C.tierRank(b.tier) || b.value - a.value);
      const tiles = (list) => h('div.livery-tiles', list.map((d) => {
        const n = C.slotsOf(st, teamId, d.brand).length;
        return h('button.livery-tile', { type: 'button', 'data-brand': d.brand, class: d.brand === info.brand && 'on', title: `${C.brandName(d.brand)}, ${fmtMoney(d.value)} a year`, onClick: () => { if (d.brand === info.brand) return; placeIn(slot.id, d.brand); } },
          plate(d.brand), hasLogoFile(d.brand) ? h('b', C.brandName(d.brand)) : null, h('small', h('i', d.owner ? 'Owner' : d.source === 'engine' ? 'Works' : TIER_SHORT[d.tier]), ' · ', h('i', n ? plural(n, 'position') : 'not placed')));
      }));
      if (vac) {
        // an empty position: who is waiting for one, who would sign for it, and the partners that could add a logo
        if (vac.leaving) box.append(h('p', h('b', cur), ` leaves after ${st.season}. The position is free for ${season()}.`));
        if (vac.state === 'held') box.append(h('p', h('b', C.brandName(vac.heldFor.brand)), ` takes this position in ${vac.heldFor.from}. Its contract guarantees it, so it is not for sale.`));
        if (vac.state === 'closed') box.append(h('p', `${vac.text.replace(/^.* leaves after \d+\. /, '')}.`));
        const first = can.filter((d) => vac.place.includes(d.brand)); const rest = can.filter((d) => !vac.place.includes(d.brand) && d.brand !== info.brand);
        if (first.length) box.append(h('h5', 'Waiting for a position'), tiles(first));
        if (vac.state === 'open' && vac.market) {
          box.append(h('div.livery-fill',
            h('p', h('b', plural(vac.market, 'brand')), ` on the market would sign for this position. Its class is ${C.VIS_LABEL[C.slotVis(slot.id)]}, priced at ${pricePct(C.slotVis(slot.id))} of an on car deal.`),
            ui.btn('Find a partner', { kind: first.length ? 'secondary' : 'primary', size: 'sm', icon: 'handshake', onClick: () => toMarket({ slot: slot.id }) })));
        }
        if (rest.length) {
          const solo = !first.length && !(vac.state === 'open' && vac.market);
          if (!solo) box.append(h('button.livery-link', { type: 'button', 'aria-expanded': view.extra ? 'true' : 'false', onClick: () => { view.extra = !view.extra; drawBody(); } }, view.extra ? 'Hide current partners' : vac.state === 'held' ? `Use it until ${vac.heldFor.from}` : 'Or give it to a current partner'));
          if (solo || view.extra) box.append(h('p', vac.state === 'held' ? `A current partner can have its logo here until the end of ${vac.heldFor.from - 1}.` : 'An extra logo for a partner you already have. It adds to that partner\'s exposure, not to your income.'), tiles(rest));
        }
      } else if (!can.length) box.append(h('p', 'No current partner can take this position. ', slot.cls === 'prime' ? 'It is reserved for title and principal partners.' : ''));
      else {
        box.append(h('p', info.brand ? ['Now ', h('b', cur), '. Pick the partner that takes this position.'] : 'Pick the partner that takes this position.'));
        box.append(tiles(can));
      }
      const others = Object.entries(cannot); const count = others.reduce((a, [, v]) => a + v.length, 0);
      box.append(h('div.livery-pick-row',
        count ? h('button.livery-link', { type: 'button', onClick: () => { view.why = !view.why; drawBody(); } }, view.why ? 'Hide the others' : `Why ${plural(count, 'other partner')} cannot go here`) : h('span'),
        info.brand ? ui.btn('Leave empty', { kind: 'ghost', size: 'sm', icon: 'x', onClick: () => after(C.assignSlot(st, slot.id, null)) }) : null));
      if (view.why && count) box.append(h('ul.livery-why', others.map(([k, names]) => h('li', h('b', `${k}: `), listText(names), '.'))));
      return box;
    }

    // ------------------------------------------------ paint
    function paintTab() {
      const tv = visual(); const lv = tv.livery || {}; const can = open();
      // a look the team carries (Gucci Racing at Alpine) is the design by default; the 2026 car stays on the list under its own name
      const look = safe(() => C.lookOf(tv), null); const paint = safe(() => C.paintOf(tv), lv.design || 'real');
      const lk = look && look.livery ? { base: look.livery.base, secondary: look.livery.secondary, accent: look.livery.accent } : null;
      const real = { base: lv.base || tv.color || '#333640', secondary: lv.secondary || tv.color2 || '#FFFFFF', accent: lv.accent || '#111111' };
      const lookOn = !!lk && paint === 'look';
      const cur = lv.colors || (lookOn ? { ...lk } : real);
      const design = lookOn ? look.id : paint === 'look' ? 'real' : paint;
      const list = safe(() => C.designs(st, teamId), []);
      const sub = { real: look ? `The ${tv.short} car of 2026` : 'The car as it races in 2026', heritage: 'One colour over the top, a second along the flanks', stealth: 'Bare carbon with team colour details',
        split: 'Main colour in front, the second colour from the cockpit back', stripe: 'Main colour with a broad stripe in the second colour', fade: 'Main colour running out into the second colour', band: 'Main colour with a band in the second colour at the waist' };
      const own = lv.colors || real;       // what the 2026 car and the generic designs are painted in
      const grad = { real: `linear-gradient(100deg, ${own.base} 0 62%, ${own.secondary} 62% 84%, ${own.accent} 84%)`, heritage: `linear-gradient(170deg, ${own.base} 0 54%, ${own.secondary} 54%)`, stealth: `linear-gradient(100deg, #15161a 0 78%, ${own.base} 78%)` };
      // the generic designs show the car itself in the colours on it now, when the drawing is there
      const thumb = (id) => { try { return id !== 'real' && !(look && id === look.id) && typeof LS.designThumb === 'function' ? LS.designThumb(id, own) : null; } catch (e) { return null; } };
      const swatch = (d) => { const t = thumb(d.id); return t ? h('i.car', { style: { backgroundImage: `url("${t}")` } }) : h('i', { style: { background: grad[d.id] || cur.base } }); };
      if (look && lk) { sub[look.id] = `The ${look.label} car, with the team's new identity`; grad[look.id] = `linear-gradient(100deg, ${lk.base} 0 62%, ${lk.secondary} 62% 84%, ${lk.accent} 84%)`; }
      let timer = null;
      const sendColors = (next) => { clearTimeout(timer); timer = setTimeout(() => { const r = C.setColors(st, next); if (r.ok) { repaint(); ctx.changed(); } else ctx.toast(r.reason, 'warn'); }, 140); };
      const picker = (key, label) => {
        const code = h('code', String(cur[key]).toUpperCase());
        const inp = h('input', { type: 'color', value: String(cur[key]).toLowerCase(), disabled: !can, 'aria-label': label });
        inp.addEventListener('input', () => { cur[key] = inp.value.toUpperCase(); code.textContent = cur[key]; sendColors({ ...cur }); });
        inp.addEventListener('change', () => { setTimeout(() => drawBody(), 200); });
        return h('label.livery-color', h('span', label), inp, code);
      };
      return [
        can ? null : ui.note('The car is homologated for the season. Paint and design open again in the off-season.', 'info'),
        ui.section('Design', h('div.livery-designs', list.map((d) => h('button.livery-design', { type: 'button', class: d.id === design && 'on', disabled: !can, 'aria-pressed': d.id === design ? 'true' : 'false', onClick: () => { if (d.id !== design) after(C.setDesign(st, d.id)); } },
          swatch(d), h('span', h('b', d.label), d.sub || sub[d.id] ? h('small', d.sub || sub[d.id]) : null), d.id === design ? ui.icon('check', { size: 16 }) : null)))),
        ui.section('Colours', h('div.livery-colors', picker('base', 'Main'), picker('secondary', 'Second'), picker('accent', 'Accent'))),
        ui.section('Quick main colour', h('div.livery-swatches', PAINTS.map((c) => h('button.livery-swatch', { type: 'button', disabled: !can, style: { background: c }, title: c, 'aria-label': `Main colour ${c}`, onClick: () => after(C.setColors(st, { ...cur, base: c })) })))),
        h('div.livery-pick-row',
          h('p.livery-text', lv.colors ? 'Custom colours are on the car, the suits and the kit.' : lookOn ? `The car wears the ${look.label} colours.` : tv.custom ? 'The car wears the colours the team was founded with.' : 'The car wears its real 2026 colours.'),
          lv.colors ? ui.btn(look && paint === 'look' ? `${look.label} colours` : tv.custom ? 'Founding colours' : 'Real colours', { kind: 'secondary', size: 'sm', icon: 'refresh-cw', disabled: !can, onClick: () => after(C.setColors(st, null)) }) : null),
        h('p.livery-text', 'Logos switch between their colour, white and dark versions to stay readable on the paint under them.'),
      ];
    }

    // ------------------------------------------------ team name
    function nameTab() {
      const nm = C.teamName(st, teamId); const can = C.canRename(st);
      const pending = st.commercial && st.commercial.pendingName;
      const out = [h('div.livery-name-now', ui.teamLogo(teamId, { size: 'lg' }), h('div', h('span', 'Races as'), h('b', nm.name), h('small', `Short name: ${nm.short}`)))];
      if (pending) {
        out.push(h('div.livery-placing', ui.icon('clock', { size: 18 }),
          h('p', h('b', pending.name), `Entered for ${pending.season}. The name changes when that season starts.`),
          ui.btn('Withdraw', { kind: 'secondary', size: 'sm', onClick: () => { C.cancelPendingName(st); drawBody(); ctx.changed(); ctx.toast('The new name is withdrawn.', 'info'); } })));
      }
      if (!can.ok) {
        out.push(h('div.livery-lock', ui.icon('lock', { size: 18 }), h('div', h('b', 'Naming rights are not sold'), can.reason)));
        out.push(h('p.livery-text', 'A title partner pays for its name in the team name. Car makers that come in as works engine partners bring naming rights too.'));
        // with a title partner in place the title position is not for sale: the way to the name is its next agreement, or a works engine deal
        out.push(h('div.livery-pick-row', can.deal ? ui.btn(`${C.brandName(can.deal.brand)} agreement`, { kind: 'secondary', icon: 'handshake', onClick: () => ctx.nav('sponsors', { tab: 'portfolio' }) })
          : ui.btn('Find a title partner', { kind: 'primary', icon: 'handshake', onClick: () => ctx.nav('sponsors', { tab: 'market' }) }), ui.btn('Engine partners', { kind: 'ghost', iconRight: 'chevron-right', onClick: () => ctx.nav('engine') })));
        return out;
      }
      const brand = C.brandName(can.deal.brand);
      const fee = safe(() => C.feeIn(can.deal, can.season), can.deal.value);
      out.push(h('div.livery-placing', plate(can.deal.brand),
        h('p', h('b', `${brand} holds the naming rights`), can.deal.source === 'engine' ? `Works manufacturer partner until ${can.deal.end}.` : `Title partner at ${fmtMoney(fee)} a year until ${can.deal.end}.${can.must.length > 1 ? ` ${can.must[1]} is in the name as works manufacturer.` : ''}`)));
      const form = { name: (pending && pending.name) || nm.name, short: (pending && pending.short) || nm.short };
      const err = h('div.livery-form-err', { role: 'alert' });
      const nameIn = ui.input({ label: 'Full team name', value: form.name, maxlength: 48, onInput: (v) => { form.name = v; err.textContent = ''; }, onEnter: () => submit() });
      const shortIn = ui.input({ label: 'Short name', value: form.short, maxlength: 16, hint: 'Used in tables and timing.', onInput: (v) => { form.short = v; err.textContent = ''; }, onEnter: () => submit() });
      async function submit() {
        const name = String(form.name || '').replace(/\s+/g, ' ').trim();
        if (name === nm.name && String(form.short || '').trim() === nm.short) { err.textContent = 'That is the current name.'; return; }
        const bad = safe(() => C.checkTeamName(st, { name, short: form.short }), null);
        if (bad) { err.textContent = bad; return; }
        const yes = await ctx.ask({ title: 'Rename the team', text: can.when === 'now' ? `The team will race as ${name} from now on.` : `The team will race as ${name} from ${can.season}. Until then the entry stays as it is.`, yes: 'Rename', no: 'Cancel' });
        if (!yes) return;
        const r = C.renameTeam(st, { name, short: form.short });
        if (!r.ok) { err.textContent = r.reason; return; }
        ctx.changed(); repaint(); drawBody(true);
        ctx.toast(r.effective === 'now' ? `The team now races as ${name}.` : `${name} is entered for ${r.season}.`, 'pos');
      }
      out.push(h('div.livery-form',
        h('p.livery-text', can.when === 'now' ? 'A new name applies at once.' : `The entry list is fixed while the season runs. A new name applies from ${can.season}.`, ` It must carry ${listText(can.must)}.`),
        can.suggestions.length ? h('div.livery-sugg', can.suggestions.map((s) => h('button', { type: 'button', onClick: () => { form.name = s; nameIn.input.value = s; err.textContent = ''; } }, s))) : null,
        nameIn, shortIn, err,
        h('div.livery-pick-row', h('span'), ui.btn(can.when === 'now' ? 'Rename the team' : `Enter the name for ${can.season}`, { kind: 'primary', icon: 'pencil', onClick: () => submit() }))));
      return out;
    }

    // ---------------------------------------------------------------- mount and keep the 3D canvas inside the hero
    const stage = h('div.livery-stage', hero, bar); const frame = h('div.livery', stage, panel); const wrap = h('div.livery-wrap', frame);
    root.append(wrap);
    /** On a short upright phone the stage keeps its place and the switches scroll with the list, so both get room. */
    function arrange() {
      const w = wrap.clientWidth; const hh = wrap.clientHeight; if (!w || !hh) return;
      const on = hh >= w && hh <= 560;
      if (on === stacked) return;
      stacked = on; frame.classList.toggle('stacked', on);
      if (on) panel.insertBefore(bar, tabsBox); else stage.append(bar);
    }
    arrange();
    drawTabs(); drawBody(true);
    if (arrive && view.tab === 'place') setTimeout(() => { if (alive) (view.sel ? toSel() : toGroup()); }, 80);
    // Direct arrivals need the same angle, detail and personal-helmet override as a click on the position.
    if (arrive && view.sel && has3d) camFor(view.sel);
    else { show3d(); applyView(); }
    let alive = true;
    kitReady.then(() => { if (alive) { applyView(); if (ART) drawBody(); } });

    const shade = document.getElementById('stage-shade'); const shadeWas = shade ? shade.style.display : '';
    if (shade) shade.style.display = 'none';
    function fit() {
      ensureFrameSub();
      const cv = document.getElementById('showroom'); if (!cv) return;
      const r = hero.getBoundingClientRect(); if (r.width < 2 || r.height < 2) return;
      const key = [r.left, r.top, r.width, r.height].map(Math.round).join(',');
      if (key === fitKey && cv.dataset.fit === key) return;
      fitKey = key; cv.dataset.fit = key;
      Object.assign(cv.style, { left: `${Math.round(r.left)}px`, top: `${Math.round(r.top)}px`, width: `${Math.round(r.width)}px`, height: `${Math.round(r.height)}px`, right: 'auto', bottom: 'auto' });
      const inst = ctx.showroom.instance; if (inst && inst.resize) safe(() => inst.resize());
      syncReticle();
    }
    fit();
    let wearKey = '';
    const onResize = () => {
      arrange(); fit();
      // drawings start under the title block, however many lines the team name takes
      const hr = hero.getBoundingClientRect(); const tb = Math.round(Math.max(title.getBoundingClientRect().bottom, status.getBoundingClientRect().bottom) - hr.top);
      if (tb > 0 && tb < hr.height * 0.5) hero.style.setProperty('--livery-top', `${tb}px`);
      const k = `${hero.clientWidth}x${hero.clientHeight}x${tb}`;
      if (k !== wearKey) { wearKey = k; drawHero(); paintFlat(); syncReticle(); }
    };
    onResize();
    window.addEventListener('resize', onResize);
    const poll = setInterval(onResize, 250);

    // drag, pinch, hover, keyboard, click-to-pick and wheel on the hero reach the 3D canvas, which sits behind the app
    const canvas = () => document.getElementById('showroom');
    let tap = null;
    const heroPointers = new Set();
    const selectPickedSlot = (slotId) => {
      if (!slotId || !C.slotById[slotId]) return;
      if (!view.placing && slotId === view.sel) return;
      const g = C.slotGroup(slotId);
      if (view.open !== g) { view.open = g; drawBody(); }
      const info = C.slotMap(st, teamId)[slotId];
      if (!info) return;
      if (view.main === 'suit' && g === 'suit' && has3d && !isFlat()) {
        pickSlot(slotId, info, true);
      } else {
        const find = () => [...body.querySelectorAll('.livery-slot')].find((el) => el.dataset.slot === slotId);
        const row = find(); if (!row) return;
        row.click();
      }
      requestAnimationFrame(() => {
        const el = [...body.querySelectorAll('.livery-slot')].find((x) => x.dataset.slot === slotId);
        if (!el) return;
        const a = el.getBoundingClientRect(); const b = sc().getBoundingClientRect();
        if (a.top < b.top || a.bottom > b.bottom) sc().scrollTop += a.top - b.top - 8;
      });
    };
    const pass = (type) => (e) => {
      if (e.target.closest('.livery-flat, .livery-off')) return;
      ensureFrameSub();
      if (type === 'pointerdown') {
        heroPointers.add(e.pointerId);
        if (heroPointers.size === 1) {
          tap = { x: e.clientX, y: e.clientY, id: e.pointerId };
          if (e.isTrusted) { try { hero.setPointerCapture(e.pointerId); } catch (err) { /* not capturable */ } }
        } else {
          tap = null;
          draggingHero = true;
          hero.classList.add('is-drag');
          setHover(null);
        }
      } else if (type === 'pointermove') {
        if (heroPointers.size >= 1) {
          if (tap && (tap.id == null || e.pointerId === tap.id) && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > 6) {
            tap = null;
            draggingHero = true;
            hero.classList.add('is-drag');
            setHover(null);
          }
        } else if (view.main === 'suit' && !isFlat() && !isOff() && view.tab === 'place' && e.pointerType !== 'touch') {
          const inst = ctx.showroom.instance;
          const hit = inst && typeof inst.pick === 'function' ? safe(() => inst.pick(e.clientX, e.clientY), null) : null;
          setHover(hit && hit.slotId && C.slotById[hit.slotId] && C.slotGroup(hit.slotId) === 'suit' ? hit.slotId : null);
        } else if (hoveredSlot) {
          setHover(null);
        }
      } else if (type === 'pointerleave') {
        if (!draggingHero && hoveredSlot) setHover(null);
        return;
      } else if (type === 'pointercancel') {
        heroPointers.delete(e.pointerId);
        tap = null;
        if (heroPointers.size === 0) { draggingHero = false; hero.classList.remove('is-drag'); }
      } else if (type === 'pointerup') {
        heroPointers.delete(e.pointerId);
        if (tap && (tap.id == null || e.pointerId === tap.id)) {
          const t = tap; tap = null;
          if (Math.hypot(e.clientX - t.x, e.clientY - t.y) <= 6 && !isFlat() && !isOff() && view.tab === 'place') {
            const inst = ctx.showroom.instance;
            const hit = inst && typeof inst.pick === 'function' ? safe(() => inst.pick(e.clientX, e.clientY), null) : null;
            if (hit && hit.slotId && C.slotById[hit.slotId]) selectPickedSlot(hit.slotId);
          }
        }
        if (heroPointers.size === 0) {
          draggingHero = false;
          hero.classList.remove('is-drag');
        }
      } else if (type === 'wheel') {
        if (!isFlat() && !isOff()) e.preventDefault();
      }
      const cv = canvas(); if (!cv) return;
      if (type === 'wheel') cv.dispatchEvent(new WheelEvent('wheel', { deltaY: e.deltaY, clientX: e.clientX, clientY: e.clientY }));
      else cv.dispatchEvent(new PointerEvent(type, { clientX: e.clientX, clientY: e.clientY, pointerId: e.pointerId, pointerType: e.pointerType, isPrimary: e.isPrimary }));
    };
    const handlers = { pointerdown: pass('pointerdown'), pointermove: pass('pointermove'), pointerup: pass('pointerup'), pointercancel: pass('pointercancel'), pointerleave: pass('pointerleave') };
    for (const [k, fn] of Object.entries(handlers)) hero.addEventListener(k, fn, { passive: true });
    const onHeroWheel = pass('wheel');
    hero.addEventListener('wheel', onHeroWheel, { passive: false });

    const onKeyDown = (e) => {
      if (!alive || !has3d || isFlat() || isOff()) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const ae = document.activeElement;
      if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT' || ae.isContentEditable)) return;
      const inst = ctx.showroom.instance;
      if (!inst || typeof inst.nudge !== 'function') return;
      if (e.key === 'Escape' && focus) { e.preventDefault(); focus = false; applyView(true); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); inst.nudge({ dAz: -12 }); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); inst.nudge({ dAz: 12 }); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); inst.nudge({ dEl: 6 }); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); inst.nudge({ dEl: -6 }); }
      else if (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd') { e.preventDefault(); inst.nudge({ zoomFactor: 0.88 }); }
      else if (e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract') { e.preventDefault(); inst.nudge({ zoomFactor: 1.14 }); }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      alive = false; clearInterval(poll); window.removeEventListener('resize', onResize); window.removeEventListener('keydown', onKeyDown);
      if (frameSubOff) { frameSubOff(); frameSubOff = null; frameSubInst = null; }
      if (shade) shade.style.display = shadeWas;
      const cv = canvas();
      if (cv) { for (const p of ['left', 'top', 'width', 'height', 'right', 'bottom']) cv.style[p] = ''; delete cv.dataset.fit; const inst = ctx.showroom.instance; if (inst && inst.resize) safe(() => inst.resize()); }
    };
  },
});
