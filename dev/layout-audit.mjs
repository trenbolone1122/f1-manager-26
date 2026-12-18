#!/usr/bin/env node
// F1 Manager 26 layout audit (fm_phone_tester). See CONTRACT.md, "Update 3 (28 Nov)", section Audit.
//
// Walks every screen, every tab inside it, the main dialogs and each race HUD mode at the reference sizes, saves a
// screenshot of each state and looks for layout defects in the live DOM:
//   HSCROLL      the page (or the main column) scrolls sideways
//   CUT          text or a control cut by a clipping ancestor or by the viewport, with no way to scroll it into view
//   UNREACHABLE  text or a control that sits wholly outside its scrolling box or the viewport and cannot be scrolled to
//   ESCAPE       text or a control hanging outside the card, pill or button that holds it
//   OVERLAP      text or controls that are not parent and child drawn on top of each other
//   COVERED      text or a control under a fixed or sticky bar with no scroll position that clears it
//   TRUNC-NAME   an ellipsis on a primary name (team, driver, staff, partner, part)
//   CLIPTEXT     a label clipped without an ellipsis
//   WRAP-NUM     a number wrapped away from its unit or label, or a short value broken over two lines
//   BROKEN-WORD  a word broken in the middle
//   SQUEEZED     text wrapped into a column a few letters wide
//   TOUCH        a touch target under 40 px (touch sizes only)
//   TRUNC        any other ellipsis (information only, never fails the audit)
//
// The save server is never reached: every request to it is answered inside the browser run, so no career is created,
// changed or removed by the audit.
//
// usage (from the project folder, one browser at a time):
//   flock -w 900 /tmp/fm-dom.lock timeout 240 node dev/layout-audit.mjs --sizes 869x554 --group mgr
//   node dev/layout-audit.mjs --report                 rebuild dev/layout-audit-report.md from what is on disk
// options:
//   --sizes 869x554,375x812 | all      reference sizes to run (default: all 21)
//   --group mgr,mid,dlg,race1,race2 | all    mgr: every screen and tab on day one of an Aston Martin career (the user's case)
//                                      mid: every screen and tab in the mid-season fixture, plus title, new career, season end
//                                      dlg: the main dialogs; race1: practice and qualifying HUD; race2: sprint and race HUD, with
//                                      strategy editor, box picker, pause, menu and results
//   --only <regexp>                    only states whose name matches
//   --gl                               run with the 3D view (hold a GL lock); default is ?nogl=1
//   --base <url>                       default http://localhost:8801/index.html
//   --queue <file>                     a JSON file { todo: ['869x554:mgr', ...] }: runs the jobs that fit the budget and rewrites the file
//   --budget <seconds>                 stop starting new states after this long (default 215) and say what is left
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const OUT = path.join(ROOT, 'dev/shots/audit');
const REPORT = path.join(ROOT, 'dev/layout-audit-report.md');

export const SIZES = ['320x568', '375x667', '375x812', '430x932', '568x320', '667x375', '740x360', '812x375', '932x430', '768x1024', '820x1180', '869x554', '900x600', '960x540', '1024x768', '1087x689', '1180x820', '1280x720', '1280x800', '1440x900', '1920x1080'];
const isTouch = (w, h) => w <= 1180; // phones and tablets; from 1280 wide the audit assumes a mouse

const SCREENS = ['hub', 'inbox', 'weekend', 'calendar', 'standings', 'records', 'development', 'facilities', 'engine', 'drivers', 'staff', 'academy', 'sponsors', 'livery', 'finance', 'board', 'saves', 'settings', 'about'];
const OWNER_OF = {
  hub: 'fm_shell_builder', inbox: 'fm_shell_builder', weekend: 'fm_shell_builder', calendar: 'fm_shell_builder', standings: 'fm_shell_builder', records: 'fm_shell_builder',
  finance: 'fm_shell_builder', board: 'fm_shell_builder', saves: 'fm_shell_builder', settings: 'fm_shell_builder', about: 'fm_shell_builder', title: 'fm_shell_builder',
  newgame: 'fm_shell_builder', seasonend: 'fm_shell_builder',
  development: 'fm_car_dept', facilities: 'fm_car_dept', engine: 'fm_car_dept',
  drivers: 'fm_people_dept', staff: 'fm_people_dept', academy: 'fm_people_dept',
  sponsors: 'fm_commercial_dept', livery: 'fm_commercial_dept',
  race: 'fm_race_hud_builder',
};
const OWNERS = ['fm_shell_builder', 'fm_people_dept', 'fm_car_dept', 'fm_commercial_dept', 'fm_race_hud_builder', 'fm_graphics_engineer'];
const FAIL = new Set(['HSCROLL', 'CUT', 'UNREACHABLE', 'ESCAPE', 'OVERLAP', 'COVERED', 'TRUNC-NAME', 'CLIPTEXT', 'WRAP-NUM', 'BROKEN-WORD', 'SQUEEZED', 'TOUCH']);

// ---------------------------------------------------------------------------------------------------------------------
// In-page part. Installed once per page as window.__la.
// ---------------------------------------------------------------------------------------------------------------------
function installAudit() {
  if (window.__la) return;
  const LAYERISH = /(^|[\s_-])(modal|sheet|dialog|drawer|popover|menu|overlay|backdrop|toast|tip|tooltip|dropdown|rc-pm|rc-modal|rc-boxpick|rc-strat|rc-results|rc-pause|rc-sheet|rc-brief)/i;
  const CTL = 'button, a[href], input, select, textarea, [role=button], [role=tab], [role=switch], [role=checkbox], [role=radio], [role=slider], [role=link], [role=menuitem], label.toggle, .btn, .badge, .chip, .pill, .tag, .seg, .seg-opt, .rating, .tbadge, .tchip, .tab, .tab-badge, .nav-badge, .rc-seg, .rc-ty, .rc-wxchip';
  const TAPPABLE = 'button, a[href], input, select, textarea, [role=button], [role=tab], [role=switch], [role=checkbox], [role=radio], [role=link], [role=menuitem], label.toggle, .seg-opt, .tab, summary';
  const CHROME = '.topbar, .rail, .tabbar, .sheet, .drawer, .rail-nav';
  const UNITS = new Set(['days', 'day', 'd', 'laps', 'lap', 'pts', 'pt', 'points', 'point', 'left', 'yrs', 'yr', 'years', 'year', 'races', 'race', 'runs', 'run', 'items', 'item', 'm', 'k', 'bn', 'km/h', 'kph', 'km', 's', 'sec', 'secs', 'min', 'mins', 'h', 'hrs', '%', 'wks', 'weeks', 'week', 'months', 'month', 'stops', 'stop', 'wins', 'win', 'poles', 'pole', 'podiums', 'podium', 'seasons', 'season', 'titles', 'title', 'cars', 'tokens', 'hours', 'kg', 'hp', 'kw', '°c', 'mm', 'a']);
  const NUMISH = /^[([]?[+\-−–~]?[$€£]?\d[\d.,:]*(st|nd|rd|th|[a-zA-Z%°]{0,2})[)\].,;:]?$/;
  let names = null, scrollers = [], steps = [];

  const alpha = (c) => { if (!c || c === 'transparent') return 0; const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return 1; const p = m[1].split(/[,\/\s]+/).filter(Boolean); return p.length >= 4 ? parseFloat(p[3]) : 1; };
  const cls = (el) => (typeof el.className === 'string' ? el.className : (el.className && el.className.baseVal) || '').trim().split(/\s+/).filter(Boolean);
  const short = (el) => { const c = cls(el).filter((x) => !/^(on|active|is-|has-|tone-|locked|open|sel|cur)/.test(x)).slice(0, 2); return el.tagName.toLowerCase() + (c.length ? '.' + c.join('.') : ''); };
  const desc = (el) => { // a short path that stays the same from size to size
    const parts = [short(el)]; let p = el.parentElement, n = 0;
    while (p && p !== document.body && n < 2) { if (cls(p).length) { parts.unshift(short(p)); n++; } p = p.parentElement; }
    return parts.join(' > ');
  };
  const textOf = (el) => ((el.innerText || el.textContent || el.getAttribute('aria-label') || el.getAttribute('title') || '') + '').replace(/\s+/g, ' ').trim().slice(0, 60);

  function collectNames() {
    const set = new Set(); const st = window.__game && window.__game.state; if (!st) return set;
    const seen = new Set(); let budget = 60000;
    const walk = (o, d) => {
      if (!o || typeof o !== 'object' || seen.has(o) || d > 7 || budget-- < 0) return; seen.add(o);
      if (Array.isArray(o)) { for (const x of o) walk(x, d + 1); return; }
      for (const k of Object.keys(o)) { const v = o[k]; if (typeof v === 'string') { if (/^(name|short|shortName|fullName|full|team|teamName|title|label)$/.test(k) && v.length >= 3 && v.length <= 48 && !/[.!?]$/.test(v)) set.add(v.toLowerCase()); } else walk(v, d + 1); }
    };
    try { walk(st, 0); } catch (e) { /* names stay partial */ }
    return set;
  }

  function scan(opt) {
    const touch = !!opt.touch; const vw = innerWidth, vh = innerHeight; const out = []; const keys = new Set();
    unmark();
    if (!names || opt.fresh) names = collectNames();
    const info = new Map();
    const I = (el) => { let i = info.get(el); if (!i) { i = { cs: getComputedStyle(el), r: el.getBoundingClientRect() }; info.set(el, i); } return i; };
    const shown = (el) => {
      const i = I(el); if (i.shown !== undefined) return i.shown;
      const cs = i.cs; let v = cs.display !== 'none' && cs.visibility !== 'hidden' && +cs.opacity > 0.05 && !el.hasAttribute('inert') && el.getAttribute('aria-hidden') !== 'true';
      if (v && el.parentElement && el !== document.body) v = shown(el.parentElement);
      return (i.shown = v);
    };
    const faint = (el) => { if (alpha(I(el).cs.color) <= 0.2) return true; let o = 1; for (let p = el; p && p !== document.body; p = p.parentElement) o *= +I(p).cs.opacity; return o <= 0.25; };
    const zoneOf = (el) => (el.closest('.rc-root') ? 'race' : el.closest('.modal, .modal-back, [role=dialog]') ? 'dialog' : el.closest(CHROME) ? 'chrome' : 'main');
    const add = (t, el, extra = {}) => {
      const r = extra.rect || I(el).r; const f = { t, sel: desc(el), txt: extra.txt != null ? extra.txt : textOf(el), zone: zoneOf(el), r: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] };
      if (extra.o) f.o = extra.o; if (extra.d) f.d = extra.d;
      f.key = [t, f.sel, f.txt.replace(/\d+/g, '#'), extra.k || f.o || ''].join('|');
      if (keys.has(f.key)) return; keys.add(f.key); out.push(f);
    };
    const de = document.documentElement;
    const docScrollY = !/hidden|clip/.test(I(de).cs.overflowY) && !/hidden|clip/.test(I(document.body).cs.overflowY) && de.scrollHeight > vh + 1;
    const docCan = { t: docScrollY && scrollY > 0.5, b: docScrollY && scrollY + vh < de.scrollHeight - 1, l: false, r: false };
    const padBox = (A) => { const r = I(A).r, cs = I(A).cs; const l = r.left + parseFloat(cs.borderLeftWidth), t = r.top + parseFloat(cs.borderTopWidth); return { l, t, r: l + A.clientWidth, b: t + A.clientHeight }; };
    // The visible window of an element: the tightest clip on each side, who sets it, and whether scrolling can move past it.
    // a box replaces the current limit when it is tighter, or when it ties with the bare viewport (so a full-height scroller counts as the limit)
    const tighter = (gain, cur) => gain > 1 || (cur.who == null && gain > -1);
    const limits = (el) => {
      const i = I(el); if (i.lim) return i.lim;
      const lim = { l: { v: 0, who: null, can: docCan.l }, r: { v: vw, who: null, can: docCan.r }, t: { v: 0, who: null, can: docCan.t }, b: { v: vh, who: null, can: docCan.b } };
      let abs = I(el).cs.position === 'absolute', p = el.parentElement;
      if (I(el).cs.position !== 'fixed') for (; p && p !== document.body && p !== de; p = p.parentElement) {
        const cs = I(p).cs; const positioned = cs.position !== 'static' || cs.transform !== 'none';
        if (abs && !positioned) continue; // an absolute box is not clipped by ancestors between it and its containing block
        abs = cs.position === 'absolute';
        const ox = cs.overflowX, oy = cs.overflowY;
        if (ox !== 'visible' || oy !== 'visible') {
          const b = padBox(p);
          if (ox !== 'visible') { const sc = /auto|scroll/.test(ox); if (tighter(b.l - lim.l.v, lim.l)) lim.l = { v: Math.max(b.l, lim.l.v), who: p, can: sc && p.scrollLeft > 0.5 }; if (tighter(lim.r.v - b.r, lim.r)) lim.r = { v: Math.min(b.r, lim.r.v), who: p, can: sc && p.scrollLeft + p.clientWidth < p.scrollWidth - 1 }; }
          if (oy !== 'visible') { const sc = /auto|scroll/.test(oy); if (tighter(b.t - lim.t.v, lim.t)) lim.t = { v: Math.max(b.t, lim.t.v), who: p, can: sc && p.scrollTop > 0.5 }; if (tighter(lim.b.v - b.b, lim.b)) lim.b = { v: Math.min(b.b, lim.b.v), who: p, can: sc && p.scrollTop + p.clientHeight < p.scrollHeight - 1 }; }
        }
        if (cs.position === 'fixed') break;
      }
      return (i.lim = lim);
    };
    const parked = (el, stop) => { // off-canvas or switched-off branches are not defects
      for (let p = el; p && p !== stop && p !== document.body; p = p.parentElement) {
        const cs = I(p).cs; if (cs.pointerEvents === 'none' && p !== el) return true;
        if (cs.transform && cs.transform !== 'none') { const m = cs.transform.match(/matrix\(([^)]+)\)/); if (m) { const a = m[1].split(',').map(Number); if (Math.abs(a[4]) > 40 || Math.abs(a[5]) > 40) return true; } }
      }
      return false;
    };
    const who = (A) => (A ? desc(A) : 'the viewport');

    // ---- truncation with an ellipsis ----
    const truncated = new Set();
    for (const el of document.body.querySelectorAll('*')) {
      if (!shown(el)) continue; const cs = I(el).cs, r = I(el).r; if (r.width < 4 || r.height < 4) continue;
      const one = cs.textOverflow === 'ellipsis' && /hidden|clip/.test(cs.overflowX) && el.scrollWidth > el.clientWidth + 1;
      const many = cs.webkitLineClamp && cs.webkitLineClamp !== 'none' && el.scrollHeight > el.clientHeight + 2;
      if (!one && !many) continue; truncated.add(el);
      const full = (el.textContent || '').replace(/\s+/g, ' ').trim(); const low = full.toLowerCase();
      const primary = names.has(low) || /(^|[\s_-])(name|title|team|driver|partner)([\s_-]|$)/i.test(cls(el).join(' ')) || /^H[1-4]$/.test(el.tagName) || [...names].some((n) => n.length >= 6 && low.includes(n) && low.length <= n.length + 14);
      add(primary ? 'TRUNC-NAME' : 'TRUNC', el, { txt: full.slice(0, 60), d: many ? 'line clamp' : `needs ${el.scrollWidth}px, has ${el.clientWidth}px` });
    }

    // ---- atoms: text lines and controls ----
    const atoms = [];
    const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    const lineRects = (node, a, b) => {
      if (a == null) range.selectNodeContents(node); else { range.setStart(node, a); range.setEnd(node, b); }
      const lines = [];
      for (const r of range.getClientRects()) { if (r.width < 1 || r.height < 1) continue; const cy = r.top + r.height / 2; const L = lines.find((x) => cy > x.top && cy < x.bottom); if (L) { L.left = Math.min(L.left, r.left); L.right = Math.max(L.right, r.right); L.top = Math.min(L.top, r.top); L.bottom = Math.max(L.bottom, r.bottom); } else lines.push({ left: r.left, right: r.right, top: r.top, bottom: r.bottom }); }
      for (const L of lines) { L.width = L.right - L.left; L.height = L.bottom - L.top; }
      return lines;
    };
    for (let n = tw.nextNode(); n; n = tw.nextNode()) {
      const s = n.nodeValue; if (!s || !s.trim()) continue; const el = n.parentElement; if (!el || el.closest('svg, select, option, script, style, noscript, [data-la]')) continue;
      if (!shown(el)) continue; const lines = lineRects(n); if (!lines.length) continue;
      if (lines.every((L) => L.width <= 2 || L.height <= 2)) continue; // visually hidden text
      const er = I(el).r; if (er.width <= 2 || er.height <= 2) continue;
      if (faint(el)) continue; // a watermark, not content
      atoms.push({ kind: 'text', el, node: n, lines, text: s.replace(/\s+/g, ' ').trim() });
    }
    for (const el of document.body.querySelectorAll(CTL)) {
      if (el.closest('[data-la]') || !shown(el)) continue; const r = I(el).r; if (r.width < 3 || r.height < 3) continue;
      atoms.push({ kind: 'ctl', el, lines: [r], text: textOf(el) });
    }

    // ---- per atom: clipping, escape, cover ----
    const related = (a, b) => a === b || a.contains(b) || b.contains(a);
    const paintedAt = (T, x, y) => {
      { let o = 1; for (let p = T; p && p !== document.body; p = p.parentElement) o *= +I(p).cs.opacity; if (o <= 0.05) return false; } // an invisible hit area (opacity 0) covers nothing
      const r = I(T).r; if (x < r.left || x > r.right || y < r.top || y > r.bottom) return false; // a pseudo-element hit
      if (T.closest('svg') && T.tagName.toLowerCase() !== 'svg') return true;
      if (/^(IMG|CANVAS|VIDEO|INPUT|SELECT|TEXTAREA)$/.test(T.tagName)) return true;
      const cs = I(T).cs; if (alpha(cs.backgroundColor) > 0.08 || cs.backgroundImage !== 'none') return true;
      for (const c of T.childNodes) if (c.nodeType === 3 && c.nodeValue.trim()) for (const L of lineRects(c)) if (x >= L.left && x <= L.right && y >= L.top + 0.24 * L.height && y <= L.bottom - 0.14 * L.height) return true;
      return false;
    };
    const branch = (T, el) => { // what kind of thing sits on top: the part of T's ancestry that el does not share
      const b = { fixed: false, sticky: false, layer: false, top: T };
      for (let p = T; p && !p.contains(el); p = p.parentElement) {
        const cs = I(p).cs; b.top = p;
        if (cs.position === 'fixed') b.fixed = true; if (cs.position === 'sticky') b.sticky = true;
        if (LAYERISH.test(cls(p).join(' ')) || p.getAttribute('role') === 'dialog' || p.getAttribute('aria-modal') === 'true') b.layer = true;
        if (/fixed|absolute/.test(cs.position)) { const r = I(p).r; if (r.width * r.height >= 0.5 * vw * vh) b.layer = true; }
      }
      return b;
    };
    const yScroller = (el, holds) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const cs = I(p).cs; if (/auto|scroll/.test(cs.overflowY) && p.scrollHeight > p.clientHeight + 8 && (!holds || p.contains(holds))) return p; } return docScrollY ? de : null; };
    const xMoved = (el) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const cs = I(p).cs; if (/auto|scroll/.test(cs.overflowX) && p.scrollWidth > p.clientWidth + 1 && p.scrollLeft > 0.5) return true; } return false; };
    const stuck = (el) => { const i = I(el); if (i.stuck !== undefined) return i.stuck; let r = null; for (let p = el; p && p !== document.body; p = p.parentElement) { if (/sticky|fixed/.test(I(p).cs.position)) { r = p; break; } } return (i.stuck = r); };
    const layerOf = (el) => { for (let p = el; p && p !== document.body; p = p.parentElement) { const cs = I(p).cs; if (cs.position === 'fixed' || LAYERISH.test(cls(p).join(' ')) || p.getAttribute('role') === 'dialog') return p; } return document.body; };

    const checkAtom = (a, add) => {
      const el = a.el; const lim = limits(el);
      if (a.kind === 'text') { // include the element's own overflow for text
        const cs = I(el).cs; if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') {
          const b = padBox(el); const l2 = { l: { ...lim.l }, r: { ...lim.r }, t: { ...lim.t }, b: { ...lim.b } };
          if (cs.overflowX !== 'visible') { const sc = /auto|scroll/.test(cs.overflowX); if (b.l > l2.l.v + 1) l2.l = { v: b.l, who: el, can: sc && el.scrollLeft > 0.5 }; if (b.r < l2.r.v - 1) l2.r = { v: b.r, who: el, can: sc && el.scrollLeft + el.clientWidth < el.scrollWidth - 1 }; }
          if (cs.overflowY !== 'visible') { const sc = /auto|scroll/.test(cs.overflowY); if (b.t > l2.t.v + 1) l2.t = { v: b.t, who: el, can: sc && el.scrollTop > 0.5 }; if (b.b < l2.b.v - 1) l2.b = { v: b.b, who: el, can: sc && el.scrollTop + el.clientHeight < el.scrollHeight - 1 }; }
          a.lim = l2;
        }
      }
      const L = a.lim || lim; a.vis = []; a.state = 'ok';
      const tolX = a.kind === 'text' ? 1.5 : 2, tolY = a.kind === 'text' ? 3.5 : 2;
      let anyVisible = false;
      for (const R of a.lines) {
        const vl = Math.max(R.left, L.l.v), vr = Math.min(R.right, L.r.v), vt = Math.max(R.top, L.t.v), vb = Math.min(R.bottom, L.b.v);
        if (vr - vl <= 0.5 || vb - vt <= 0.5) { // nothing of this line shows
          const side = R.left >= L.r.v - 0.5 ? 'r' : R.right <= L.l.v + 0.5 ? 'l' : R.top >= L.b.v - 0.5 ? 'b' : 't'; const S = L[side];
          if (S.can) continue; // reachable by scrolling
          if (truncated.has(S.who) || (S.who && [...truncated].some((t) => t.contains(el)))) continue;
          const far = side === 'b' ? R.top - S.v : side === 't' ? S.v - R.bottom : side === 'r' ? R.left - S.v : S.v - R.right;
          if (far > 900 || parked(el, S.who)) continue;
          if (!S.who) { // outside the viewport with no scroll: only a defect when its layer is on screen
            const lay = layerOf(el); const lr = lay === document.body ? { left: 0, top: 0, right: vw, bottom: vh } : I(lay).r; if (lr.right <= 0 || lr.left >= vw || lr.bottom <= 0 || lr.top >= vh) continue;
            add('UNREACHABLE', el, { txt: a.text, rect: R, d: `wholly past the ${{ l: 'left', r: 'right', t: 'top', b: 'bottom' }[side]} of the viewport, nothing scrolls there`, k: 'vp' });
          } else {
            const cs = I(S.who).cs; const scroller = /auto|scroll/.test(side === 'l' || side === 'r' ? cs.overflowX : cs.overflowY); const br = I(S.who).r;
            const big = (side === 'l' || side === 'r') ? br.width >= 0.6 * vw : br.height >= 0.6 * vh;
            if (scroller || big) add('UNREACHABLE', el, { txt: a.text, rect: R, d: `wholly past the ${{ l: 'left', r: 'right', t: 'top', b: 'bottom' }[side]} edge of ${who(S.who)}${scroller ? ', which cannot scroll further' : ' (overflow hidden)'}`, k: who(S.who) });
          }
          continue;
        }
        anyVisible = true; a.vis.push({ left: vl, right: vr, top: vt, bottom: vb, width: vr - vl, height: vb - vt });
        const tY = a.kind === 'text' ? Math.max(tolY, 0.3 * R.height) : tolY; // a text box is taller than its ink
        for (const [side, cut, tol] of [['l', L.l.v - R.left, tolX], ['r', R.right - L.r.v, tolX], ['t', L.t.v - R.top, tY], ['b', R.bottom - L.b.v, tY * 0.8]]) {
          const S = L[side]; if (cut <= tol || S.can) continue;
          if (S.who && (truncated.has(S.who) || [...truncated].some((t) => t === S.who || (t.contains(el) && S.who.contains(t))))) continue; // an ellipsis, reported as TRUNC
          if (parked(el, S.who)) continue;
          const sideName = { l: 'left', r: 'right', t: 'top', b: 'bottom' }[side];
          const selfClip = a.kind === 'text' && S.who && (S.who === el || S.who.contains(el)) && (side === 'l' || side === 'r') && I(S.who).r.width < 0.6 * vw;
          add(selfClip ? 'CLIPTEXT' : 'CUT', el, { txt: a.text, rect: R, d: `${Math.round(cut)}px cut at the ${sideName} by ${who(S.who)}`, k: sideName + who(S.who) });
        }
      }
      if (!anyVisible) { a.state = 'hidden'; return; }

      // escape from the painted box that holds it
      {
        let p = a.kind === 'text' ? el : el.parentElement, positioned = false, box = null;
        for (; p && p !== document.body; p = p.parentElement) {
          const cs = I(p).cs; if (/absolute|fixed/.test(cs.position) && p !== el) positioned = true; if (/absolute|fixed/.test(cs.position) && p === el && a.kind === 'ctl') positioned = true;
          const bordered = ['Top', 'Right', 'Bottom', 'Left'].filter((s) => parseFloat(cs[`border${s}Width`]) > 0 && alpha(cs[`border${s}Color`]) > 0.1).length >= 3;
          if (bordered || alpha(cs.backgroundColor) > 0.08 || cs.backgroundImage !== 'none') { box = p; break; }
        }
        if (a.kind === 'ctl' && /absolute|fixed/.test(I(el).cs.position)) positioned = true;
        if (box && !positioned && cls(box).join(' ') !== '' ) {
          const br = I(box).r;
          for (const R of a.vis) { // only the part that shows: what a scroller or an ellipsis hides is not an escape
            const tv = a.kind === 'text' ? Math.max(5, 0.3 * R.height) : 3;
            if (/absolute/.test(I(el).cs.position) && (R.left >= br.right - 1 || R.right <= br.left + 1 || R.top >= br.bottom - 1 || R.bottom <= br.top + 1)) continue; // a label placed beside the box on purpose (a tick under a bar)
            const over = [['left', br.left - R.left], ['right', R.right - br.right], ['top', br.top - R.top], ['bottom', R.bottom - br.bottom]].filter((x) => x[1] > (x[0] === 'top' || x[0] === 'bottom' ? tv : 3));
            if (over.length && br.width > 8 && br.height > 8) { add('ESCAPE', el, { txt: a.text, rect: R, d: `${over.map((x) => Math.round(x[1]) + 'px past the ' + x[0]).join(', ')} of ${desc(box)}`, k: desc(box) }); break; }
          }
        }
      }

      // what is drawn on top of it
      if (I(el).cs.pointerEvents === 'none') return;
      const pts = [];
      for (const V of a.vis) {
        if (V.width < 6 || V.height < (a.kind === 'text' ? 0.7 * (a.lines[0].height || 12) : 6)) continue; // a sliver at a scroll edge
        const cy = (V.top + V.bottom) / 2, cx = (V.left + V.right) / 2, ix = Math.min(4, V.width / 4), iy = Math.min(4, V.height / 4);
        if (a.kind === 'text') pts.push([V.left + ix, cy], [cx, cy], [V.right - ix, cy]); else pts.push([cx, cy], [V.left + ix, V.top + iy], [V.right - ix, V.top + iy], [V.left + ix, V.bottom - iy], [V.right - ix, V.bottom - iy]);
      }
      let layerHits = 0, checked = 0;
      for (const [x, y] of pts) {
        if (x < 0 || y < 0 || x >= vw || y >= vh) continue; checked++;
        let cover = null;
        for (const T of document.elementsFromPoint(x, y)) { if (T.closest('[data-la]')) continue; if (related(T, el)) break; if (paintedAt(T, x, y)) { cover = T; break; } }
        if (!cover) continue;
        const b = branch(cover, el);
        if (b.layer) { layerHits++; continue; }
        if (b.fixed || b.sticky) {
          if (b.sticky && xMoved(el)) continue;
          const S = yScroller(el, b.sticky ? b.top : null); let can = false; // the scroller that moves the content against the bar
          if (S) { const sr = S === de ? { top: 0, bottom: vh } : I(S).r; const up = (I(b.top).r.top + I(b.top).r.bottom) / 2 < (sr.top + sr.bottom) / 2; const top = S === de ? scrollY : S.scrollTop, max = S.scrollHeight - (S === de ? vh : S.clientHeight); can = up ? top > 0.5 : top < max - 1; }
          if (!can) add('COVERED', el, { txt: a.text, o: desc(b.top) + (textOf(b.top) ? ` "${textOf(b.top).slice(0, 30)}"` : ''), d: 'under a fixed or sticky element, and scrolling cannot clear it', rect: a.vis[0] });
          continue;
        }
        const pair = [desc(el) + a.text.slice(0, 20), desc(cover) + textOf(cover).slice(0, 20)].sort().join('<>');
        add('OVERLAP', el, { txt: a.text, o: desc(cover) + (textOf(cover) ? ` "${textOf(cover).slice(0, 30)}"` : ''), d: 'drawn under it', rect: a.vis[0], k: pair }); a.pairs = (a.pairs || new Set()).add(cover);
      }
      if (checked && layerHits === checked) a.state = 'behind';
      else if (layerHits) a.state = 'partly';
    };
    // what sits wholly behind a dialog, sheet or menu is not judged
    for (const a of atoms) { const pend = []; checkAtom(a, (...x) => pend.push(x)); if (a.state !== 'behind') for (const x of pend) add(...x); }

    // ---- pairs: text over text, text over controls, controls over controls ----
    const live = atoms.filter((a) => a.state === 'ok' && a.vis && a.vis.length); for (const a of live) a.layer = layerOf(a.el);
    const ink = (a, V) => (a.kind === 'text' ? { left: V.left, right: V.right, top: V.top + 0.24 * V.height, bottom: V.bottom - 0.14 * V.height, width: V.width, height: V.height * 0.62 } : V); // letters fill only the middle of a text box
    const flat = []; for (const a of live) for (const V of a.vis) { if (V.width < 6 || V.height < (a.kind === 'text' ? 0.7 * (a.lines[0].height || 12) : 6)) continue; flat.push({ a, V: ink(a, V) }); } flat.sort((p, q) => p.V.top - q.V.top);
    for (let i = 0; i < flat.length; i++) {
      const p = flat[i];
      for (let j = i + 1; j < flat.length; j++) {
        const q = flat[j]; if (q.V.top >= p.V.bottom - 2.5) break;
        if (p.a === q.a || p.a.layer !== q.a.layer || related(p.a.el, q.a.el)) continue;
        if (stuck(p.a.el) !== stuck(q.a.el)) continue; // content scrolling under a sticky bar is judged by COVERED, at the ends of the scroll
        const ix = Math.min(p.V.right, q.V.right) - Math.max(p.V.left, q.V.left), iy = Math.min(p.V.bottom, q.V.bottom) - Math.max(p.V.top, q.V.top);
        if (ix < 4 || iy < 2.5) continue;
        if (p.a.kind === 'text' && q.a.kind === 'text' && p.a.el === q.a.el) continue;
        // a control with nothing painted (a wrapper link, a stretched hit area) hides nothing
        const hollow = (a) => { if (a.kind !== 'ctl') return false; const cs = I(a.el).cs; return alpha(cs.backgroundColor) <= 0.08 && cs.backgroundImage === 'none' && !(parseFloat(cs.borderTopWidth) > 0 && alpha(cs.borderTopColor) > 0.1); };
        if (hollow(p.a) || hollow(q.a)) continue;
        const [x, y] = p.a.kind === 'ctl' && q.a.kind === 'text' ? [q, p] : [p, q];
        const pair = [desc(x.a.el) + x.a.text.slice(0, 20), desc(y.a.el) + y.a.text.slice(0, 20)].sort().join('<>');
        add('OVERLAP', x.a.el, { txt: x.a.text, o: desc(y.a.el) + (y.a.text ? ` "${y.a.text.slice(0, 30)}"` : ''), d: `${Math.round(ix)}x${Math.round(iy)}px shared`, rect: x.V, k: pair });
      }
    }

    // ---- wrapping ----
    // a short value: at most four words, 22 characters, starting or ending with a number ("Age 50", "15 days", "$22.4M in 2027")
    const valueish = (t) => { if (t.length > 22 || t.length < 3 || !/[A-Za-z%$€£]/.test(t)) return false; const w = t.split(' '); if (/[,;:]$/.test(w[0])) return false; /* "6th, sporting director" is a phrase, not a value */ return w.length >= 2 && w.length <= 4 && (NUMISH.test(w[0]) || NUMISH.test(w[w.length - 1])); };
    const blockOf = (el) => { let p = el; while (p && p !== document.body && /^inline/.test(I(p).cs.display)) p = p.parentElement; return p; };
    const byBlock = new Map();
    for (const a of atoms) {
      if (a.kind !== 'text' || a.state === 'hidden' || a.state === 'behind') continue;
      const B = blockOf(a.el); if (!byBlock.has(B)) byBlock.set(B, []); byBlock.get(B).push(a);
      if (a.lines.length < 2) continue;
      const toks = []; const re = /\S+/g; let m; const raw = a.node.nodeValue; while ((m = re.exec(raw))) toks.push({ s: m[0], a: m.index, b: m.index + m[0].length });
      if (toks.length > 40) continue;
      let prev = null, flagged = false;
      for (const t of toks) {
        const ls = lineRects(a.node, t.a, t.b); if (!ls.length) continue; t.top = ls[0].top; t.h = ls[0].height;
        if (ls.length > 1 && t.s.length >= 3 && !/[-\/–—]/.test(t.s) && !flagged) { add('BROKEN-WORD', a.el, { txt: a.text, d: `"${t.s}" is broken over ${ls.length} lines` }); flagged = true; }
        if (prev && Math.abs(t.top - prev.top) > prev.h * 0.6) {
          const pn = NUMISH.test(prev.s), tn = NUMISH.test(t.s), unit = UNITS.has(t.s.toLowerCase().replace(/[).,;:]+$/, '')), lab = /^[A-Za-z]{1,6}\.?$/.test(prev.s);
          const yearInProse = /^(19|20)\d\d$/.test(prev.s) && toks.length > 6;
          if ((pn && unit && !yearInProse) || (tn && lab && toks.length <= 3 && !/^(for|in|of|to|at|by|on|from|and|the|a|an|or|vs|per)$/i.test(prev.s))) add(toks.length > 8 ? 'PROSE-NUM' : 'WRAP-NUM', a.el, { txt: a.text, d: `line break between "${prev.s}" and "${t.s}"` }); // in a sentence it is a note, not a failure
        }
        prev = t;
      }
      if (a.lines.length >= 4 && a.text.length <= 70 && a.text.length / a.lines.length <= 7) add('SQUEEZED', a.el, { txt: a.text, d: `${a.lines.length} lines for ${a.text.length} characters` });
    }
    for (const [B, list] of byBlock) {
      const full = (B.textContent || '').replace(/\s+/g, ' ').trim(); if (!valueish(full)) continue;
      if ([...B.children].some((c) => !/^inline/.test(I(c).cs.display) && shown(c))) continue;
      const lines = []; for (const a of list) for (const R of a.lines) { const cy = (R.top + R.bottom) / 2; if (!lines.some((y) => Math.abs(y - cy) < R.height * 0.6)) lines.push(cy); }
      if (lines.length > 1) add('WRAP-NUM', B, { txt: full, d: `a short value on ${lines.length} lines` });
    }
    for (const el of document.body.querySelectorAll('*')) { // label and value as wrapped flex items
      if (!shown(el)) continue; const cs = I(el).cs; if (!/flex/.test(cs.display) || cs.flexWrap === 'nowrap' || /column/.test(cs.flexDirection)) continue;
      const kids = [...el.children].filter((c) => shown(c) && I(c).r.width > 0); if (kids.length < 2 || kids.length > 3) continue;
      const full = kids.map((k) => (k.textContent || '').replace(/\s+/g, ' ').trim()).join(' '); if (!valueish(full)) continue;
      if (kids.some((c) => c.children.length > 1)) continue;
      const a = I(kids[0]).r, b = I(kids[kids.length - 1]).r; if (b.top >= a.bottom - 1 && limits(el) && el.closest('[data-la]') == null) add('WRAP-NUM', el, { txt: full, d: 'label and value wrapped onto separate lines' });
    }

    // ---- touch targets ----
    if (touch) {
      const pseudo = (el, which) => { const cs = getComputedStyle(el, which); if (!cs || cs.content === 'none' || cs.content === 'normal' || cs.position !== 'absolute') return null; const w = parseFloat(cs.width), h = parseFloat(cs.height); return isFinite(w) && isFinite(h) ? { w, h } : null; };
      const seen = new Set(); const tcount = new Map();
      const check = (el) => {
        if (seen.has(el) || !shown(el) || el.closest('[data-la]')) return; seen.add(el);
        if (el.disabled || el.getAttribute('aria-disabled') === 'true' || I(el).cs.pointerEvents === 'none') return;
        if (el.matches('input[type=range], input[type=hidden]')) return;
        if (el.matches('button.rc-row')) return; // ruling from /root: timing tower rows are exempt, the driver panels are the primary control
        if (el.matches('input, select, textarea') && el.closest('label') && el.closest('label') !== el) return; // the label is the target
        if (el.tagName === 'A' && I(el).cs.display === 'inline' && el.parentElement && (el.parentElement.textContent || '').trim().length > (el.textContent || '').trim().length + 8) return; // a link inside a sentence
        const r = I(el).r; if (r.width < 2 || r.height < 2) return; let w = r.width, h = r.height;
        for (const ps of ['::before', '::after']) { const p = pseudo(el, ps); if (p) { w = Math.max(w, p.w); h = Math.max(h, p.h); } }
        const L = limits(el); if (r.right <= L.l.v || r.left >= L.r.v) return; // parked
        if (w >= 39.5 && h >= 39.5) return;
        if (el.tagName === 'A' && !/\bbtn\b/.test(el.className) && h >= 39.5 && w >= 24 && (el.textContent || '').trim().length > 0) return; // a text link as tall as a touch target, its width is the word
        const cx = Math.max(r.left, L.l.v) / 2 + Math.min(r.right, L.r.v) / 2, cy = Math.max(r.top, L.t.v) / 2 + Math.min(r.bottom, L.b.v) / 2;
        if (cx >= 0 && cy >= 0 && cx < vw && cy < vh && Math.min(r.bottom, L.b.v) > Math.max(r.top, L.t.v)) { const T = document.elementFromPoint(cx, cy); if (T && !related(T, el) && branch(T, el).layer) return; } // behind a dialog
        const n = (tcount.get(desc(el)) || 0) + 1; tcount.set(desc(el), n); if (n > 1) { const f = out.find((x) => x.t === 'TOUCH' && x.sel === desc(el)); if (f) f.d = f.d.replace(/( \(\d+ of them\))?$/, ` (${n} of them)`); return; }
        add('TOUCH', el, { d: `${Math.round(w)}x${Math.round(h)}px`, k: 'touch' });
      };
      for (const el of document.body.querySelectorAll(TAPPABLE)) check(el);
      for (const el of document.body.querySelectorAll('tr, li, .row-click, .card-click, [data-id], [data-a], [data-t], [data-c], [data-x]')) { if (shown(el) && I(el).cs.cursor === 'pointer' && !(el.parentElement && I(el.parentElement).cs.cursor === 'pointer')) check(el); }
    }

    // ---- sideways scroll of the page ----
    if (de.scrollWidth > vw + 1) {
      let worst = null, wr = vw; for (const a of atoms) { const r = a.lines[0]; if (r.right > wr + 1 && r.left < de.scrollWidth) { const L = limits(a.el); if (L.r.who == null) { wr = r.right; worst = a; } } }
      add('HSCROLL', worst ? worst.el : document.body, { txt: worst ? worst.text : '', d: `the page is ${de.scrollWidth}px wide in a ${vw}px viewport`, k: 'doc' });
    }
    for (const el of document.querySelectorAll('.main, .rc-root, .modal-body')) { if (shown(el) && /auto|scroll/.test(I(el).cs.overflowX) && el.scrollWidth > el.clientWidth + 1) add('HSCROLL', el, { txt: '', d: `${desc(el)} scrolls sideways: content ${el.scrollWidth}px, box ${el.clientWidth}px`, k: 'main' }); }

    // drop what sits behind a dialog or sheet
    const top = topLayer();
    return out.filter((f) => true).map((f) => f);
  }

  function topLayer() { return null; }

  // ---- scrolling plan: every scroll position worth a pass ----
  function plan() {
    scrollers = []; steps = [{ i: -1 }];
    const vw = innerWidth, vh = innerHeight; const de = document.documentElement;
    const list = [];
    for (const el of document.body.querySelectorAll('*')) {
      const cs = getComputedStyle(el); if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      const y = /auto|scroll/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 8 && el.clientHeight > 40, x = /auto|scroll/.test(cs.overflowX) && el.scrollWidth > el.clientWidth + 8 && el.clientWidth > 40;
      if (!x && !y) continue; const r = el.getBoundingClientRect(); if (r.width < 20 || r.height < 20 || r.right <= 0 || r.left >= vw || r.top >= vh || r.bottom <= 0) continue;
      const mid = document.elementFromPoint(Math.min(vw - 1, Math.max(0, (Math.max(0, r.left) + Math.min(vw, r.right)) / 2)), Math.min(vh - 1, Math.max(0, (Math.max(0, r.top) + Math.min(vh, r.bottom)) / 2)));
      if (mid && !(el.contains(mid) || mid.contains(el))) continue; // behind something
      list.push({ el, x, y, area: r.width * r.height });
    }
    if (de.scrollHeight > vh + 8) list.push({ el: de, x: false, y: true, area: vw * vh });
    list.sort((a, b) => b.area - a.area);
    for (const s of list.slice(0, 10)) {
      const i = scrollers.push(s.el) - 1;
      if (s.y) { const max = s.el.scrollHeight - s.el.clientHeight; const big = s.area > 0.3 * vw * vh; const n = big ? Math.min(7, Math.ceil(max / (s.el.clientHeight * 0.8))) : 1; for (let k = 1; k <= n; k++) steps.push({ i, top: Math.round(max * k / n) }); }
      if (s.x) steps.push({ i, left: s.el.scrollWidth - s.el.clientWidth });
    }
    return steps.length;
  }
  function go(k) {
    for (const el of scrollers) { el.scrollTop = 0; el.scrollLeft = 0; }
    const s = steps[k]; if (!s || s.i < 0) return; const el = scrollers[s.i];
    for (let p = el.parentElement; p; p = p.parentElement) { /* bring a nested scroller into view */ }
    if (el !== document.documentElement && el.scrollIntoView) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (s.top != null) el.scrollTop = s.top; if (s.left != null) el.scrollLeft = s.left;
  }

  function mark(list) {
    unmark(); const host = document.createElement('div'); host.setAttribute('data-la', '1'); host.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
    const col = { OVERLAP: '#ff2bd6', COVERED: '#ff2bd6', CUT: '#ffd400', UNREACHABLE: '#ffd400', CLIPTEXT: '#ffd400', ESCAPE: '#ff7a00', 'TRUNC-NAME': '#00e5ff', TRUNC: '#00e5ff', 'WRAP-NUM': '#7dff5a', 'PROSE-NUM': '#7dff5a', 'BROKEN-WORD': '#7dff5a', SQUEEZED: '#7dff5a', TOUCH: '#ffffff', HSCROLL: '#ff3b30' };
    for (const f of list) {
      const [x, y, w, h] = f.r; const c = col[f.t] || '#fff'; const b = document.createElement('div');
      b.style.cssText = `position:absolute;left:${x - 2}px;top:${y - 2}px;width:${w + 4}px;height:${h + 4}px;outline:2px ${f.t === 'TOUCH' ? 'dashed' : 'solid'} ${c};outline-offset:0;`;
      const t = document.createElement('div'); t.textContent = f.t; t.style.cssText = `position:absolute;left:0;top:-11px;font:700 9px/10px monospace;background:${c};color:#000;padding:0 2px;white-space:nowrap;`;
      b.append(t); host.append(b);
    }
    document.body.append(host);
  }
  function unmark() { for (const n of document.querySelectorAll('[data-la]')) n.remove(); }

  window.__la = { scan, plan, go, mark, unmark };
}

// ---------------------------------------------------------------------------------------------------------------------
// Node part
// ---------------------------------------------------------------------------------------------------------------------
function args() {
  const a = process.argv.slice(2); const o = { sizes: 'all', group: 'all', only: null, gl: false, report: false, base: 'http://localhost:8801/index.html', budget: 215, probe: false };
  for (let i = 0; i < a.length; i++) { const k = a[i].replace(/^--/, ''); if (k === 'gl' || k === 'report' || k === 'probe') o[k] = true; else o[k] = a[++i]; }
  o.sizes = o.sizes === 'all' ? SIZES : String(o.sizes).split(','); o.group = o.group === 'all' ? ['mgr', 'mid', 'dlg', 'race1', 'race2'] : String(o.group).replace(/\brace\b/, 'race1,race2').split(',');
  o.only = o.only ? new RegExp(o.only) : null; o.budget = +o.budget; return o;
}
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 28) || 'x';
const rel = (p) => path.relative(ROOT, p);

async function runSize(browser, size, o) {
  const [W, H] = size.split('x').map(Number); const touch = isTouch(W, H); const dir = path.join(OUT, size); fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'findings.json'); const store = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { size, touch, states: {} };
  store.touch = touch; const t0 = Date.now(); const left = [];
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: W * H < 420000 ? 2 : 1, isMobile: touch, hasTouch: touch, reducedMotion: 'reduce' });
  const page = await ctx.newPage(); const errs = [];
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message.slice(0, 200)));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push(m.text().slice(0, 200)); });
  // The save server is answered here. Nothing the audit does reaches the real one.
  let lastSave = null;
  await page.route(/^https?:\/\/(localhost|127\.0\.0\.1):8003\//, async (route) => {
    const req = route.request(); const u = new URL(req.url()); const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
    if (u.pathname === '/api/health') return json({ ok: true });
    if (u.pathname === '/api/saves' && req.method() === 'GET') return json(lastSave ? [lastSave] : []);
    const m = u.pathname.match(/^\/api\/saves\/([^/]+)$/);
    if (m && req.method() !== 'GET') { let meta = {}; try { meta = JSON.parse(req.postData() || '{}').meta || {}; } catch (e) { /* keep empty */ } lastSave = { id: decodeURIComponent(m[1]), code: 'AUDT-2345', meta, updated: Date.now() }; return json({ ok: true, code: 'AUDT-2345', updated: lastSave.updated }); }
    return json({ detail: 'Not part of the layout audit.' }, 404);
  });
  const boot = async () => {
    await page.goto(o.base + (o.gl ? '?q=low' : '?nogl=1'), { waitUntil: 'load' });
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 }); await page.waitForTimeout(500);
    await page.evaluate(installAudit);
  };
  const settle = (ms = 250) => page.waitForTimeout(ms);
  const over = () => (Date.now() - t0) / 1000 > o.budget - 6;

  // One state: screenshot, then a scan at every scroll position; a marked screenshot for each position that has findings.
  const state = async (name, screen, label) => {
    if (o.only && !o.only.test(name)) return false;
    if (over()) { left.push(name); return false; }
    await page.evaluate(installAudit); await settle();
    const shot = path.join(dir, name + '.png'); for (const f of fs.readdirSync(dir)) if (f.startsWith(name + '.m') && f.endsWith('.png')) fs.unlinkSync(path.join(dir, f));
    await page.screenshot({ path: shot, timeout: 90000 });
    const found = new Map(); let n = 1;
    try {
      n = await page.evaluate(() => window.__la.plan());
      for (let k = 0; k < n; k++) {
        if (k) { await page.evaluate((k) => window.__la.go(k), k); await page.waitForTimeout(60); }
        const fsx = await page.evaluate((opt) => window.__la.scan(opt), { touch, fresh: k === 0 });
        const fresh = fsx.filter((f) => !found.has(f.key)); for (const f of fresh) found.set(f.key, f);
        const bad = fresh.filter((f) => FAIL.has(f.t));
        if (bad.length) { const mp = path.join(dir, `${name}.m${k}.png`); await page.evaluate((l) => window.__la.mark(l), bad); await page.screenshot({ path: mp, timeout: 90000 }); await page.evaluate(() => window.__la.unmark()); for (const f of bad) f.shot = rel(mp); }
      }
      if (n > 1) await page.evaluate(() => window.__la.go(0));
    } catch (e) { errs.push(`scan ${name}: ${e.message.slice(0, 200)}`); }
    const list = [...found.values()].map(({ key, ...f }) => f);
    store.states[name] = { screen, label: label || name, owner: OWNER_OF[screen] || 'fm_shell_builder', shot: rel(shot), passes: n, findings: list, at: new Date().toISOString() };
    const fails = list.filter((f) => FAIL.has(f.t)); console.log(`${size} ${name}: ${fails.length ? fails.length + ' findings' : 'clean'}${n > 1 ? ' (' + n + ' passes)' : ''} [${Math.round((Date.now() - t0) / 1000)}s]`);
    return true;
  };
  const nav = async (id) => { await page.evaluate((x) => window.__shell.nav(x), id); await settle(300); };
  const closeModal = async () => { for (let i = 0; i < 3; i++) { const x = page.locator('.modal-x, .modal [aria-label="Close"]').last(); if (!(await x.count())) break; await x.click({ timeout: 3000 }).catch(() => {}); await settle(200); } };
  const click = async (loc, wait = 350) => { const l = typeof loc === 'string' ? page.locator(loc).first() : loc; if (!(await l.count())) return false; try { await l.scrollIntoViewIfNeeded({ timeout: 2000 }); await l.click({ timeout: 3000 }); } catch (e) { try { await l.evaluate((el) => el.click()); } catch (e2) { return false; } } await settle(wait); return true; };
  const begin = async (how) => {
    const ok = await page.evaluate(async (how) => {
      const g = window.__game; let st;
      if (how.fixture) st = await (await fetch('dev/fixtures/' + how.fixture + '.json')).json();
      else { const probe = await (await fetch('dev/fixtures/preseason.json')).json(); const t = probe.teams.find ? probe.teams.find((x) => /aston/i.test(x.name || x.id)) : Object.values(probe.teams).find((x) => /aston/i.test(x.name || x.id)); st = g.game.newGame({ manager: { name: 'Alexandra Montgomery', cc: 'gb', background: 'engineer' }, teamId: t ? t.id : 'astonmartin', seed: 26 }); }
      if (how.fixture && typeof g.game.deserialize === 'function') st = g.game.deserialize(st); // the game's own load path
      g.career.begin(st); return window.__game.state ? window.__game.state.teamId : null;
    }, how).catch((e) => { console.log('  begin failed', JSON.stringify(how), String(e).slice(0, 160)); return null; });
    await settle(700); return ok;
  };
  const screensAndTabs = async (prefix) => {
    const ids = SCREENS;
    for (const id of ids) {
      if (['title', 'newgame', 'seasonend'].includes(id)) continue;
      if (o.only && !o.only.test(prefix + id)) continue;
      if (over()) { left.push(prefix + id + '*'); continue; }
      await nav(id); const cur = await page.evaluate(() => window.__shell.screen); if (cur !== id) continue;
      await state(prefix + id, id);
      // tabs and, on the livery screen, the view switch
      const tabs = await page.locator('.main [role=tab]').evaluateAll((l) => l.map((t) => ({ txt: (t.innerText || '').replace(/\s+/g, ' ').trim(), on: t.getAttribute('aria-selected') === 'true' || t.classList.contains('on') })));
      for (let i = 0; i < tabs.length; i++) { if (tabs[i].on) continue; if (!(await click(page.locator('.main [role=tab]').nth(i)))) continue; await state(`${prefix}${id}.${slug(tabs[i].txt.replace(/\d+$/, ''))}`, id); }
      if (tabs.length) await nav(id);
    }
  };

  try {
    await boot();
    if (o.probe) { await begin(o.world ? { fixture: o.world } : {}); await probe(page, o.pick ? String(o.pick).split(',') : null); return; }
    if (o.group.includes('mgr')) { await begin({}); await screensAndTabs(''); }
    if (o.group.includes('mid')) {
      await page.evaluate(() => window.__game.career.quit && window.__game.career.quit()).catch(() => {}); await settle(500);
      if (!over()) { await page.evaluate(() => window.__shell.nav('title')); await state('title', 'title'); }
      if (!over()) { await nav('newgame'); await state('newgame', 'newgame'); const next = () => click(page.locator('.ng-foot .btn-primary').last(), 500);
        await page.locator('.ng-body input[type=text], .ng-body input:not([type])').first().fill('Alexandra Montgomery').catch((e) => console.log('  (new career: no name field: ' + String(e.message).slice(0, 80) + ')')); await settle(300);
        await state('newgame.step2', 'newgame'); // name typed, the button is live
        if (await next()) { await state('newgame.step3', 'newgame'); // team grid
          const teams = page.locator('.ng-team'); const nT = await teams.count(); if (nT > 6) { await click(teams.nth(6), 400); await state('newgame.step4', 'newgame'); }
          if (await next()) await state('newgame.step5', 'newgame'); } } // career settings; the last button is never pressed
      await begin({ fixture: 'midseason' }); await screensAndTabs('mid-');
      await begin({ fixture: 'season-end' }); await nav('seasonend'); await state('seasonend', 'seasonend');
      const tabs = await page.locator('.main [role=tab]').count(); for (let i = 1; i < tabs; i++) { await click(page.locator('.main [role=tab]').nth(i)); await state('seasonend.tab' + (i + 1), 'seasonend'); }
      await begin({ fixture: 'sacked' }); await nav('board'); await state('sacked-board', 'board');
    }
    if (o.group.includes('dlg')) { const { dialogs } = await import('./layout-audit-flows.mjs'); await dialogs({ page, state, nav, click, begin, settle, closeModal, over, left, slug, boot }); }
    if (o.group.includes('race1') || o.group.includes('race2')) { const { race } = await import('./layout-audit-flows.mjs'); await race({ page, state, nav, click, begin, settle, closeModal, over, left, slug, W, H, gl: o.gl, which: o.group }); }
  } catch (e) { errs.push('RUN ' + e.message.slice(0, 300)); }
  store.errors = [...new Set(errs)].slice(0, 20); store.left = left;
  fs.writeFileSync(file, JSON.stringify(store));
  if (errs.length) console.log(`${size} errors:`, [...new Set(errs)].slice(0, 8).join(' | '));
  if (left.length) console.log(`${size} NOT RUN (budget): ${left.join(', ')}`);
  await ctx.close();
}

async function probe(page, pick) {
  const ids = pick || SCREENS; console.log('on', await page.evaluate(() => `${window.__shell.screen} ${window.__game.state.phase} ${window.__game.state.date}`));
  console.log('screens', ids.join(','));
  for (const id of ids) {
    await page.evaluate((x) => window.__shell.nav(x), id); await page.waitForTimeout(300);
    const d = await page.evaluate(() => { const q = (s) => [...document.querySelectorAll(s)].map((e) => (e.disabled ? '!' : '') + (e.innerText || e.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 22)); return { tabs: q('.main [role=tab]'), seg: q('.main .seg-opt').slice(0, 12), btn: [...new Set(q('.main button:not([role=tab]):not(.seg-opt)'))].slice(0, 30), rows: document.querySelectorAll('.main .row-click, .main .card-click').length }; });
    console.log(id, JSON.stringify(d));
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------------------------------------------------
function report() {
  const stores = SIZES.map((s) => path.join(OUT, s, 'findings.json')).filter((f) => fs.existsSync(f)).map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
  const order = (s) => SIZES.indexOf(s);
  const groups = new Map(); // owner -> where -> key -> entry
  const perSize = {}; const perOwner = {}; let statesRun = 0; const notRun = []; const errors = [];
  for (const st of stores) {
    perSize[st.size] = { fail: 0, info: 0, states: Object.keys(st.states).length }; statesRun += perSize[st.size].states;
    if (st.left && st.left.length) notRun.push(`${st.size}: ${st.left.join(', ')}`);
    if (st.errors && st.errors.length) errors.push(`${st.size}: ${st.errors.slice(0, 4).join(' | ')}`);
    for (const [name, S] of Object.entries(st.states)) {
      for (const f of S.findings) {
        const fail = FAIL.has(f.t); perSize[st.size][fail ? 'fail' : 'info']++;
        const owner = f.zone === 'chrome' ? 'fm_shell_builder' : S.owner; const where = f.zone === 'chrome' ? 'Shell chrome (top bar, rail, tab bar, More sheet), seen on every screen' : S.screen === 'race' ? 'race HUD' : S.screen;
        if (fail) { perOwner[owner] = perOwner[owner] || {}; perOwner[owner][f.t] = (perOwner[owner][f.t] || 0) + 1; }
        if (!groups.has(owner)) groups.set(owner, new Map()); const G = groups.get(owner); if (!G.has(where)) G.set(where, new Map());
        const key = [f.t, f.sel, f.t === 'TOUCH' || S.screen === 'race' ? '' : f.txt.replace(/\d+/g, '#').slice(0, 40), (f.o || '').replace(/\d+/g, '#').replace(/ ".*$/, '')].join('|'); const M = G.get(where);
        if (!M.has(key)) M.set(key, { f, sizes: new Set(), states: new Set(), shots: {}, details: {} }); const e = M.get(key); e.sizes.add(st.size); e.states.add(name); if (f.shot && !e.shots[st.size]) e.shots[st.size] = f.shot; if (f.d && !e.details[st.size]) e.details[st.size] = f.d;
      }
    }
  }
  const types = [...FAIL];
  const L = [];
  L.push('# Layout audit report', '');
  L.push(`Built by \`dev/layout-audit.mjs\` on ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC. Sizes on disk: ${stores.length} of ${SIZES.length}. States checked: ${statesRun}.`, '');
  L.push('Each line is one defect, with the sizes where it shows and one marked screenshot (the box drawn on the shot is the element named). Plain screenshots of every state are in `dev/shots/audit/<w>x<h>/<state>.png`. Names starting `mid-` are the mid-season fixture and `off-` the winter fixture (both Ferrari); the screens and tabs are day one of an Aston Martin career and the dialogs are opened in the user\'s own released career (`dev/fixtures/user-released-save.json`, Aston Martin, 9 March 2026), the case in the user\'s shots.', '');
  L.push('What each type means: **HSCROLL** the page scrolls sideways. **CUT** cut by a clipping ancestor or the viewport and cannot be scrolled into view. **UNREACHABLE** wholly outside its box or the viewport. **ESCAPE** hangs outside its card, pill or button. **OVERLAP** two things that are not parent and child drawn on top of each other. **COVERED** under a fixed or sticky bar at the end of the scroll. **TRUNC-NAME** an ellipsis on a primary name. **CLIPTEXT** clipped with no ellipsis. **WRAP-NUM** a number wrapped away from its unit or label, or a short value on two lines. **BROKEN-WORD** a word broken in the middle. **SQUEEZED** text wrapped into a column a few letters wide. **TOUCH** a touch target under 40 px (sizes up to 1180 wide).', '');
  L.push('## Totals', '', '| Owner | ' + types.join(' | ') + ' | Total |', '|---|' + types.map(() => '---:').join('|') + '|---:|');
  let grand = 0;
  for (const ow of OWNERS) { const c = perOwner[ow] || {}; const tot = types.reduce((a, t) => a + (c[t] || 0), 0); grand += tot; L.push(`| ${ow} | ${types.map((t) => c[t] || 0).join(' | ')} | ${tot} |`); }
  L.push('', `Counts are per size and state, so one defect seen at ten sizes counts ten times. Total: ${grand}.`, '');
  L.push('| Size | States | Findings | Notes (ellipsis elsewhere) |', '|---|---:|---:|---:|'); for (const s of SIZES) if (perSize[s]) L.push(`| ${s} | ${perSize[s].states} | ${perSize[s].fail} | ${perSize[s].info} |`);
  L.push('');
  if (notRun.length) L.push('States not run (time budget): ' + notRun.join('; '), '');
  if (errors.length) L.push('Errors during the run: ' + errors.join('; '), '');
  const sizesTxt = (set) => { const a = [...set].sort((x, y) => order(x) - order(y)); return a.length === stores.length && stores.length > 3 ? `all ${a.length} sizes` : a.length > 8 ? `${a.length} sizes: ${a.join(', ')}` : a.join(', '); };
  const statesTxt = (set) => { const a = [...set]; return a.length > 6 ? `${a.slice(0, 5).join(', ')} and ${a.length - 5} more states` : a.join(', '); };
  for (const ow of OWNERS) {
    const G = groups.get(ow); L.push(`## ${ow}`, '');
    if (!G) { L.push(ow === 'fm_graphics_engineer' ? 'The automated pass runs without the 3D view, so camera framing is not measured here. See the review notes.' : 'Clean.', ''); continue; }
    let any = false; const infos = [];
    for (const [where, M] of [...G.entries()].sort((a, b) => (a[0].startsWith('Shell chrome') ? -1 : b[0].startsWith('Shell chrome') ? 1 : a[0].localeCompare(b[0])))) {
      const rows = [...M.values()].filter((e) => FAIL.has(e.f.t)); for (const e of M.values()) if (!FAIL.has(e.f.t)) infos.push({ where, e });
      if (!rows.length) continue; any = true;
      L.push(`### ${where}`, '');
      rows.sort((a, b) => types.indexOf(a.f.t) - types.indexOf(b.f.t) || b.sizes.size - a.sizes.size);
      for (const e of rows) {
        const f = e.f; const pick = ['869x554', '932x430', '375x812', '768x1024', '1024x768'].find((s) => e.shots[s]) || Object.keys(e.shots)[0]; const det = e.details[pick] || Object.values(e.details)[0];
        L.push(`- **${f.t}** \`${f.sel}\`${f.txt ? ` "${f.txt.slice(0, 50)}"` : ''}${f.o ? ` with \`${f.o}\`` : ''}${det ? `: ${det}` : ''}. In: ${statesTxt(e.states)}. Sizes: ${sizesTxt(e.sizes)}.${pick ? ` Shot: \`${e.shots[pick]}\`` : ''}`);
      }
      L.push('');
    }
    if (!any) L.push('Clean.', '');
    if (infos.length) { L.push(`<details><summary>Other text cut with an ellipsis (${infos.length}, allowed by the contract unless it is a primary name; listed for a look)</summary>`, ''); for (const { where, e } of infos.slice(0, 120)) L.push(`- ${statesTxt(e.states)}: \`${e.f.sel}\` "${e.f.txt.slice(0, 50)}". Sizes: ${sizesTxt(e.sizes)}.`); L.push('', '</details>', ''); }
  }
  const extra = path.join(ROOT, 'dev/layout-audit-review.md'); if (fs.existsSync(extra)) L.push(fs.readFileSync(extra, 'utf8'));
  fs.writeFileSync(REPORT, L.join('\n'));
  // per-owner extracts for mailing
  const perOwnerDir = path.join(OUT, 'by-owner'); fs.mkdirSync(perOwnerDir, { recursive: true });
  const text = L.join('\n'); for (const ow of OWNERS) { const a = text.indexOf(`## ${ow}`); if (a < 0) continue; const b = text.indexOf('\n## ', a + 4); fs.writeFileSync(path.join(perOwnerDir, ow + '.md'), text.slice(a, b < 0 ? undefined : b)); }
  console.log(`report: ${rel(REPORT)}  sizes ${stores.length}  states ${statesRun}  findings ${grand}`);
  for (const ow of OWNERS) { const c = perOwner[ow] || {}; console.log(' ', ow, types.filter((t) => c[t]).map((t) => `${t} ${c[t]}`).join(', ') || 'clean'); }
}

const o = args();
if (o.report && !process.argv.includes('--sizes')) { report(); }
else if (o.queue) {
  // A queue file { todo: ['869x554:mgr', ...], dur: { mgr: 70, ... } }: run as many whole jobs as fit the budget, then stop.
  const q = JSON.parse(fs.readFileSync(o.queue, 'utf8')); q.dur = q.dur || {}; const t0 = Date.now(); const EST = { mgr: 75, mid: 85, dlg: 80, race1: 70, race2: 90 };
  const { chromium } = require('playwright');
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  try {
    for (;;) {
      // the file is read again before every job and after it, so the list can be edited while a run is going
      // a job is "<size>:<group>" or "<size>:<group>:<regexp on state names>" (a short, targeted job)
      const reread = () => { try { q.todo = JSON.parse(fs.readFileSync(o.queue, 'utf8')).todo || []; } catch (e) { /* keep the list in memory */ } };
      const est = (j) => { const p = j.split(':'); return p[2] ? 35 : (q.dur[p[1]] || EST[p[1]] || 80); };
      reread();
      const used = (Date.now() - t0) / 1000; const i = q.todo.findIndex((j) => used + est(j) * 1.2 < o.budget); if (i < 0) break;
      const job = q.todo[i]; const parts = job.split(':'); const size = parts[0], group = parts[1], only = parts.slice(2).join(':') || null; const t1 = Date.now();
      await runSize(browser, size, { ...o, group: [group], only: only ? new RegExp(only) : o.only, budget: o.budget - used });
      const took = (Date.now() - t1) / 1000; if (!only) q.dur[group] = Math.round(Math.max(took, (q.dur[group] || took) * 0.7 + took * 0.3)); console.log(`DONE ${job} in ${Math.round(took)}s`);
      reread(); const k = q.todo.indexOf(job); if (k >= 0) q.todo.splice(k, 1);
      fs.writeFileSync(o.queue, JSON.stringify(q));
    }
  } finally { await browser.close(); }
  console.log(`left in queue: ${q.todo.length}`);
}
else {
  const { chromium } = require('playwright');
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  try { for (const s of o.sizes) { await runSize(browser, s, o); } } finally { await browser.close(); }
  if (!o.probe) report();
}
