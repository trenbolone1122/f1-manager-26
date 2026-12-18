// Found a twelfth team (fm_shell_builder, Updates 12 and 14b): engine maker, title partner, name, livery, who runs it, confirm.
// The engine and the title partner come first because the name ideas are built from them, and a team named after one of
// them carries that brand (form.identity): its colours, its logo in the leading places and its logo as the team badge.
// The rules live in js/mgr/game.js: teamEntry (is the window open), teamEntryOptions (what can be chosen), previewTeam (what the
// choices make, no state change) and foundTeam. This screen only collects the form and shows the preview.
import { retryImport } from '../../retry-import.js';
import { h, ui, registerScreen, getScreen, mount, fmtMoney, ordinal, teamInfo, driverInfo, hasLogo, brandName, careerLabelBefore, followCareerLabel, teamEntryOpens, teamEntryOpensText } from '../kit.js';
import { safe, postOf, postChoice, PEOPLE } from '../parts.js';
import { ENGINES } from '../../data/paddock.js';
import { CUSTOM_TEAM_ID } from '../../data/season.js';
import * as PAINT from '../../livery-slots.js';

let KIT = null; const kitReady = retryImport('../../kit2d.js', import.meta.url).then((m) => { KIT = m; return m; }).catch(() => null);

const STEPS = [['engine', 'Engine'], ['title', 'Title partner'], ['name', 'Name'], ['livery', 'Livery'], ['run', 'Who runs it'], ['drivers', 'Drivers'], ['confirm', 'Confirm']];
const STEP_NO = Object.fromEntries(STEPS.map(([id], i) => [id, i]));
const VIEWS = [['car', 'Car'], ['suit', 'Suit'], ['wear', 'Team wear'], ['garage', 'Garage']];
const FOLLOW = { name: ['Team name', 'A palette drawn from the name'], engine: ['Engine maker', 'The colours of the maker'], title: ['Title partner', 'The colours of the partner'] };
const COLOR_KEYS = [['base', 'Main colour'], ['secondary', 'Second colour'], ['accent', 'Accent']];
const FINISH = [{ value: 'gloss', label: 'Gloss' }, { value: 'matte', label: 'Matte' }];
const HEX = /^#[0-9a-f]{6}$/i;
const engineBrand = (id) => { const e = ENGINES.find((x) => x.id === id); return e ? e.brand : null; };
const years = (n) => `${n} ${n === 1 ? 'year' : 'years'}`;
// How far apart two colours look (CIE76 on Lab). Under CLOSE two team colours are hard to tell apart in a timing tower.
const CLOSE = 17;
const lab = (hex) => {
  const n = parseInt(String(hex).slice(1), 16); const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const r = lin((n >> 16) & 255), g = lin((n >> 8) & 255), b = lin(n & 255); const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047), y = f(0.2126 * r + 0.7152 * g + 0.0722 * b), z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
};
const colourGap = (a, b) => { const A = lab(a), B = lab(b); return Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]); };
const isText = (el) => !!el && el.tagName === 'INPUT' && /^(text|search|)$/.test(el.getAttribute('type') || '');

// The form survives a visit to another screen and back. One form per career and entry season.
let form = null;
const blank = (key) => ({ key, step: 0, name: '', short: '', code: '', own: { short: false, code: false }, engine: null, title: null, identity: null, engTab: null,
  livery: { mode: 'auto', follow: 'name', led: false, touched: false, design: null, colors: null, finish: null }, manage: null, q: '', sort: 'fit', view: null, tried: -1,
  pick: false, drv: { race: [], reserve: null, years: {} }, dq: '', dtab: 'ok' });   // pick: the player names the drivers; drv: his line-up
// a brand name inside a team name, as whole words and blind to case and accents ("Porsche" in "Porsche Dawg Racing", not "Audi" in "Saudi")
const plain = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const namesBrand = (name, brand) => { const n = plain(name), b = plain(brand); return !!b && ` ${n} `.includes(` ${b} `); };
// true when the brand's real logo fits a badge box (a compact mark, or a logo that is not a long wordmark): js/livery-slots.js decides
const badgeIsLogo = (brand) => { try { return !!(brand && typeof PAINT.identityBadge === 'function' && PAINT.identityBadge({ identity: brand }, { small: true })); } catch (e) { return false; } };
// the logo on a name idea: the mark the team badge would be, else the brand's logo
const ideaLogo = (brand) => {
  if (!hasLogo(brand)) return null;
  let url = null; try { url = typeof PAINT.identityBadge === 'function' ? PAINT.identityBadge({ identity: brand }, { small: true }) : null; } catch (e) { url = null; }
  return url ? h('img', { src: url, alt: '', decoding: 'async' }) : ui.logo(brand, { h: 18, maxW: 64, title: false });
};
const range = (r) => (r && isFinite(r.lo) && isFinite(r.hi) ? `${Math.round(r.lo)} to ${Math.round(r.hi)}` : '');

registerScreen({
  id: 'newteam', title: 'Found a twelfth team', action: 'Found a twelfth team', group: 'home', order: 9, nav: false, chrome: false,   // action: the label of a link to this screen (inbox)
  render(root, ctx) {
    const { state: st, game, shell } = ctx; if (!st) return undefined;
    const home = () => ctx.nav(st.phase === 'offseason' && getScreen('seasonend') ? 'seasonend' : 'hub');
    const entry = game && game.teamEntry ? safe(() => game.teamEntry(st), null) : null;
    // one form per career and entry season; the options are read with its picks (the name ideas come from them)
    const key = `${(st.meta && st.meta.id) || ''}|${(entry && entry.season) || ''}|16`;
    if (entry && entry.ok && (!form || form.key !== key)) form = blank(key);
    let O = entry && entry.ok && game.teamEntryOptions ? safe(() => game.teamEntryOptions(st, { engine: form.engine, title: form.title, manage: form.manage === true }), null) : null;
    const backBtn = () => h('button.page-back', { type: 'button', onClick: home }, ui.icon('chevron-left', { size: 16 }), st.phase === 'offseason' ? 'Season review' : 'Hub');
    if (!O || !game.previewTeam || !game.foundTeam) {
      const opens = teamEntryOpens(st, entry);
      root.append(h('div.nt.nt-closed', h('header.nt-head', backBtn(), h('h1.nt-title', 'A twelfth team')),
        h('div.nt-closed-body', ui.empty({ title: opens ? 'Entry is closed for now' : 'No entry is open', icon: 'flag',
          text: opens ? [h('span.nt-closed-when', teamEntryOpensText(opens, { long: true })), h('span.nt-closed-what', `A new team chooses its name, engine maker, title partner and livery. You can run it yourself or stay at ${teamInfo(st.teamId).short} and race against it.`)]
            : (entry && entry.reason) || 'A team can be entered after the last race and until the first race weekend of a season.',
          action: ui.btn(st.phase === 'offseason' ? 'Back to the season review' : 'Back to the hub', { kind: 'primary', onClick: home }) }))));
      return undefined;
    }
    const season = O.season || entry.season;
    const f = form; if (f.post !== 'ceo' && f.post !== 'both') f.post = postOf(st);   // the post he holds now, until he chooses
    const has3d = !!ctx.showroom.available;
    if (!f.view || (f.view === 'car' && !has3d)) f.view = has3d ? 'car' : 'suit';
    const here = teamInfo(st.teamId);
    // What can be chosen depends on what is chosen: the name ideas are built from the engine maker and the title partner.
    let engines = [], titles = [], designs = [], ideas = [], anyTitle = false, oKey = null;
    const readOptions = (fresh) => {
      const k = `${f.engine}|${f.title}|${f.manage === true}`; if (k === oKey) return;
      if (fresh !== false && oKey !== null) O = safe(() => game.teamEntryOptions(st, { engine: f.engine, title: f.title, manage: f.manage === true }), null) || O;
      oKey = k; engines = O.engines || []; titles = O.titles || []; designs = O.designs || []; anyTitle = titles.some((t) => t.ok);
      // ideas: [{ name, short, code, from: 'engine' | 'title' | 'both' | 'manager', brand }]. A game without them still has the manager's names.
      ideas = Array.isArray(O.ideas) ? O.ideas.filter((i) => i && i.name) : ((O.suggest && O.suggest.names) || []).map((name) => ({ name, short: '', code: '', from: 'manager', brand: null }));
    };
    readOptions(false);
    if (f.engine && !engines.some((e) => e.id === f.engine && e.ok)) f.engine = null;   // a form kept from before, a maker that has gone
    if (f.title && !titles.some((t) => t.brand === f.title && t.ok)) f.title = null;
    readOptions();
    const follows = (O.follow && O.follow.length ? O.follow : ['name', 'engine', 'title']).filter((k) => FOLLOW[k]);
    const engineOf = (id) => engines.find((e) => e.id === id) || null;
    const titleOf = (id) => titles.find((t) => t.brand === id) || null;
    const brandOfEngine = (e) => (e ? e.brand || engineBrand(e.id) : null);
    const isWorks = (e) => !!e && e.kind === 'works';
    if (!follows.includes(f.livery.follow)) f.livery.follow = follows[0];
    // The brand the team is named after, if any: the maker of a works entry, or the title partner. It must be one of the two.
    const brandsNow = () => { const e = engineOf(f.engine); const t = titleOf(f.title); return { engine: isWorks(e) ? brandOfEngine(e) : null, engineName: e ? e.name : '', title: t ? t.brand : null, titleName: t ? t.name || brandName(t.brand) : '' }; };
    const identityIn = (name) => { const b = brandsNow(); return b.engine && namesBrand(name, b.engineName) ? b.engine : b.title && namesBrand(name, b.titleName) ? b.title : null; };
    const setIdentity = (brand) => {
      const b = brandsNow(); const id = brand && (brand === b.engine || brand === b.title) ? brand : null;
      f.identity = id;
      // the generated livery follows the brand the team carries, until the player picks another one to follow
      const to = id ? (id === b.engine ? 'engine' : 'title') : null;
      if (to && follows.includes(to) && !f.livery.touched) { f.livery.follow = to; f.livery.led = true; }
      else if (!to && f.livery.led) { f.livery.follow = follows.includes('name') ? 'name' : follows[0]; f.livery.led = false; }
    };
    /** After another engine or title partner: fresh ideas, and the identity checked against the two brands. */
    const picked = () => { readOptions(); setIdentity(f.identity && [brandsNow().engine, brandsNow().title].includes(f.identity) && namesBrand(f.name, f.identity === brandsNow().engine ? brandsNow().engineName : brandsNow().titleName) ? f.identity : identityIn(f.name)); };

    // ---------------------------------------------------------------- the drivers he may pick (Update 16; the list is the people department's)
    // D = { season, held, lengths, defaults: { race, reserve }, note, rows: [{ id, name, cc, age, overall, kind, from, ok, reason, race, raceNote,
    //       reserve, reserveNote, joins, joinNote, pay, reservePay }] } or null when the game has no list to pick from.
    let D = null, dKey = null;
    const readDrivers = () => {
      readOptions(); const e = engineOf(f.engine); const k = `${f.engine}|${f.title}|${f.manage === true}`; if (k === dKey) return D;
      const viaGame = O && O.drivers && Array.isArray(O.drivers.rows) ? O.drivers : null;
      D = viaGame || safe(() => (PEOPLE && typeof PEOPLE.entryDrivers === 'function' ? PEOPLE.entryDrivers(st, { works: isWorks(e), manage: f.manage === true, engine: f.engine }) : null), null);
      if (D && !Array.isArray(D.rows)) D = null;
      dKey = k;
      // a pick kept from before that this entry cannot make any more is dropped: the step then asks for another driver
      if (D) { f.drv.race = f.drv.race.filter((id) => canRace(rowOf(id))).slice(0, 2); if (f.drv.reserve && (!canReserve(rowOf(f.drv.reserve)) || f.drv.race.includes(f.drv.reserve))) f.drv.reserve = null; }
      return D;
    };
    const rowOf = (id) => (D && D.rows.find((r) => r.id === id)) || null;
    const canRace = (r) => !!r && r.ok !== false && r.race !== false && r.joins !== false;
    const canReserve = (r) => !!r && r.ok !== false && r.reserve !== false;
    const lengths = () => (f.manage === true && D && Array.isArray(D.lengths) ? D.lengths.filter((n) => n >= 1) : []);
    const yearsOf = (id, role) => { const L = lengths(); if (!L.length) return null; const def = (D.defaults && D.defaults[role]) || (role === 'race' ? 2 : 1); const y = f.drv.years[id]; return L.includes(y) ? y : L.includes(def) ? def : L[0]; };
    const picking = () => f.pick === true && !!readDrivers();
    const driversForm = () => { if (!picking()) return null; const ids = [...f.drv.race, f.drv.reserve].filter(Boolean);
      return { race: f.drv.race.slice(0, 2), reserve: f.drv.reserve || null, years: Object.fromEntries(ids.map((id) => [id, yearsOf(id, f.drv.race.includes(id) ? 'race' : 'reserve')]).filter((x) => x[1] != null)) }; };
    // the line-up as the confirm step lists it: the game's own rows when it rehearses them, else the picks with their asking terms
    const lineupNow = () => {
      if (!picking()) return null;
      if (P && Array.isArray(P.lineup) && P.lineup.length) return P.lineup;
      const one = (id, role) => { const r = rowOf(id) || {}; return { id, name: r.name || driverInfo(id).name, cc: r.cc || null, role, pay: role === 'reserve' && r.reservePay != null ? r.reservePay : r.pay, years: yearsOf(id, role), picked: true }; };
      return [...f.drv.race.map((id) => one(id, 'race')), ...(f.drv.reserve ? [one(f.drv.reserve, 'reserve')] : [])];
    };

    // ---------------------------------------------------------------- the form as the game takes it, and what it makes
    const apiForm = () => ({ name: f.name.trim(), short: f.short.trim(), code: f.code.trim().toUpperCase(), engine: f.engine, title: f.title, identity: f.identity || null, ...(f.manage ? { post: f.post === 'ceo' ? 'ceo' : 'both' } : {}),
      livery: f.livery.mode === 'own' ? { mode: 'own', follow: f.livery.follow, design: f.livery.design, colors: { ...f.livery.colors }, finish: f.livery.finish || 'gloss' } : { mode: 'auto', follow: f.livery.follow },
      manage: f.manage === true, drivers: driversForm() });
    let P = null;
    // the other teams on the grid as the tables show them, and the timing codes of the drivers under contract
    const rivals = Object.keys(st.teams || {}).filter((id) => id !== CUSTOM_TEAM_ID).map((id) => { const t = teamInfo(id);
      return { id, short: t.short, color: t.color, code: game.suggestTeamCode ? (safe(() => game.suggestTeamCode(t.short), null) || {}).code || '' : '' }; });
    const driverCodes = new Map(Object.values(st.drivers || {}).filter((d) => d && d.team && d.code).map((d) => [String(d.code).toUpperCase(), `${d.first} ${d.last}`]));
    // a complete form is rehearsed on a copy of the career (the money plan), so the same form is not checked twice
    let pKey = null, typeTimer = 0;
    const preview = () => {
      const form = apiForm(); const key = JSON.stringify(form); if (P && key === pKey) return P;
      P = safe(() => game.previewTeam(st, form), null) || { ok: false, reason: 'The entry could not be checked.', errors: {}, def: null, visual: null }; if (!P.errors) P.errors = {};
      P.warnings = { ...(P.warnings || {}) };
      // The game's own checks come first. Until it makes them, the screen reads the grid itself: a code that reads as another team is
      // refused, a code or a colour that only invites a mix-up is a warning.
      const code = form.code || (P.def && P.def.code) || '';
      if (/^[A-Z]{3}$/.test(code) && !P.errors.code) {
        const team = rivals.find((t) => t.code === code);
        if (team) { P.errors.code = `${code} would be read as ${team.short}. Choose another code.`; if (P.ok) { P.ok = false; P.reason = P.errors.code; } }
        else if (!P.warnings.code) { const d = driverCodes.get(code); if (d) P.warnings.code = `${code} is also ${d} on the timing screen. Another code avoids a mix-up.`; }
      }
      const col = (P.def && P.def.color) || (P.visual && P.visual.color) || '';
      if (HEX.test(col) && !P.warnings.livery) {
        const near = rivals.filter((t) => HEX.test(t.color)).map((t) => [colourGap(col, t.color), t]).sort((a, b) => a[0] - b[0])[0];
        if (near && near[0] < CLOSE) {
          // with the player's own paints, say which of the three becomes the team colour (the liveliest one, not always the main one)
          const own = form.livery.mode === 'own' ? COLOR_KEYS.find(([k]) => String(form.livery.colors[k] || '').toUpperCase() === col.toUpperCase()) : null;
          P.warnings.livery = `${own ? `The ${own[1].toLowerCase()} becomes the team colour on the timing screen, and it is` : 'This livery gives the team a colour'} close to ${near[1].short}. The two will be hard to tell apart${own ? '' : ' on the timing screen'}.`;
        }
      }
      pKey = key; return P;
    };
    const typed = () => { clearTimeout(typeTimer); typeTimer = setTimeout(() => { if (alive) sync(); }, 140); };   // keystrokes and a dragged colour
    const stepError = (i) => {
      const e = P.errors; const id = (STEPS[i] || [])[0];
      if (id === 'engine') return e.engine || '';
      if (id === 'title') return e.title || '';
      if (id === 'name') return e.name || e.short || e.code || e.identity || '';
      if (id === 'livery') return e.livery || '';
      if (id === 'run') return f.manage == null ? 'Choose who runs the team.' : '';
      if (id === 'drivers') return !picking() ? '' : f.drv.race.length < 2 ? 'Pick two race drivers, or let the game decide.' : e.drivers || '';
      return P.ok ? '' : P.reason || Object.values(e)[0] || 'The entry is not complete.';
    };
    const reach = (n) => { for (let i = 0; i < n; i++) if (stepError(i)) return i; return n; };   // the furthest step that can be opened on the way to n

    // ---------------------------------------------------------------- frame
    const stepsBox = h('div.nt-steps'); const body = h('div.nt-body'); const foot = h('footer.nt-foot');
    const flatCanvas = h('canvas'); const flat = h('div.nt-flat', { hidden: true }, flatCanvas);
    const hint = h('span.nt-view-hint', 'Drag to turn the car');
    const view = h('div.nt-view', flat, hint);
    const idBox = h('div.nt-id'); const viewSeg = h('div.nt-viewseg');
    const side = h('aside.nt-side', view, h('div.nt-side-info', idBox, viewSeg));
    const frame = h('div.nt', { class: has3d ? 'nt-3d' : 'nt-2d' },
      h('header.nt-head', backBtn(), h('div.nt-head-main', h('h1.nt-title', 'Found a twelfth team'), h('span.nt-season', `First season ${season}`)), stepsBox),
      h('div.nt-main', body, side), foot);
    root.append(frame);

    // ---------------------------------------------------------------- typing: on a phone the keyboard takes half the screen, so while a
    // text field has the focus the preview folds to its badge row (css .nt-typing) and the field is kept in view
    let typeOff = 0;
    const focused = () => { const el = document.activeElement; return isText(el) && body.contains(el) ? el : null; };
    const setTyping = () => { const on = !!focused(); frame.classList.toggle('nt-typing', on); return on; };
    function reveal() {
      const el = focused(); if (!el || !alive) return;
      const box = (el.closest('.field') || el).getBoundingClientRect(); const b = body.getBoundingClientRect(); const vv = window.visualViewport;
      const bottom = Math.min(b.bottom, vv ? vv.offsetTop + vv.height : b.bottom);   // a keyboard that lies over the page hides the lower part
      if (box.top >= b.top + 8 && box.bottom <= bottom - 8) return;
      body.scrollTop += box.height > bottom - b.top - 16 ? box.top - b.top - 8 : (box.top + box.bottom) / 2 - (b.top + bottom) / 2;
    }
    const onFocusIn = (e) => { if (!isText(e.target)) return; clearTimeout(typeOff); setTyping(); requestAnimationFrame(reveal); setTimeout(reveal, 350); };
    const onFocusOut = () => { clearTimeout(typeOff); typeOff = setTimeout(() => { if (alive) setTyping(); }, 260); };   // after the tap that took the focus has landed
    body.addEventListener('focusin', onFocusIn); body.addEventListener('focusout', onFocusOut);
    const vvp = window.visualViewport || null; const onViewport = () => { if (frame.classList.contains('nt-typing')) reveal(); };
    if (vvp) vvp.addEventListener('resize', onViewport);

    // ---------------------------------------------------------------- preview: the car in the studio, the kit in 2D
    let paintTimer = 0, alive = true, shown = '';
    function paintNow() {
      if (!alive || !P || !P.visual) return;
      const k = JSON.stringify([P.visual.name, P.visual.code, P.visual.color, P.visual.color2, P.visual.livery, f.view]);
      if (k === shown) return; shown = k;
      if (has3d) ctx.showroom.show({ team: P.visual, teamId: CUSTOM_TEAM_ID, view: 'car' });
      flat.hidden = f.view === 'car'; hint.hidden = f.view !== 'car';
      if (f.view !== 'car' && KIT) {
        const wide = view.clientWidth > view.clientHeight * 1.45;
        if (f.view === 'suit') KIT.renderDriver(flatCanvas, P.visual, null, { view: wide ? 'both' : 'front' });
        else if (f.view === 'wear') (KIT.renderTeamWear || KIT.renderKit)(flatCanvas, P.visual, {});
        else (KIT.renderGarage || KIT.renderKit)(flatCanvas, P.visual, {});
      }
    }
    const paint = (soon) => { clearTimeout(paintTimer); paintTimer = setTimeout(paintNow, soon ? 0 : 160); };
    function drawSide() {
      const def = P.def || {}; const eng = engineOf(f.engine); const ttl = titleOf(f.title);
      mount(idBox, ui.teamBadge(CUSTOM_TEAM_ID, { size: 'xl', record: def, compact: true }),
        h('div.nt-id-text', h('b', f.name.trim() || 'Your team'), h('small', [f.code.trim().toUpperCase() || null, `${season} entry`].filter(Boolean).join(' · '))),
        h('div.nt-id-marks',
          eng ? h('span.nt-mark', h('small', 'Engine'), h('b', eng.name)) : null,
          ttl ? h('span.nt-mark', h('small', 'Title partner'), h('b', ttl.name)) : null));
    }
    mount(viewSeg, ui.segmented({ block: true, value: f.view, options: VIEWS.filter(([v]) => v !== 'car' || has3d).map(([value, label]) => ({ value, label })), onChange: (v) => { f.view = v; shown = ''; paint(true); } }));

    // ---------------------------------------------------------------- steps
    const errLine = (field) => h('small.nt-err', { dataset: { err: field }, hidden: true });
    const warnLine = (field) => h('small.nt-warn', { dataset: { warn: field }, hidden: true });
    function showErrors() {
      // nothing is scolded for being empty until the player has tried to go on
      const blank = { name: !f.name.trim(), short: !f.short.trim(), code: !f.code.trim(), engine: !f.engine, title: !f.title, run: f.manage == null, drivers: f.drv.race.length < 2 };
      const tried = f.tried >= f.step;
      for (const el of body.querySelectorAll('[data-err]')) {
        const k = el.dataset.err; const msg = k === 'run' ? stepError(STEP_NO.run) : k === 'drivers' ? stepError(STEP_NO.drivers) : P.errors[k] || '';
        const text = msg && (!blank[k] || (tried && (k === 'name' || f.step !== STEP_NO.name || !P.errors.name))) ? msg : '';
        el.textContent = text; el.hidden = !text;
      }
      for (const el of body.querySelectorAll('[data-warn]')) {
        const k = el.dataset.warn; const text = !P.errors[k] && P.warnings[k] ? P.warnings[k] : '';
        const span = el.querySelector('span') || el; span.textContent = text; el.hidden = !text;
      }
    }
    const intro = (title, text) => h('div.nt-intro', h('span.nt-stepno', `Step ${f.step + 1} of ${STEPS.length}: ${STEPS[f.step][1]}`), h('h2', title), text ? h('p', text) : null);

    function stepName() {
      const refill = () => {
        const s = game.suggestTeamCode ? safe(() => game.suggestTeamCode(f.name), null) : null; if (!s) return;
        if (!f.own.short) { f.short = s.short || ''; shortIn.value = f.short; }
        if (!f.own.code) { f.code = s.code || ''; codeIn.value = f.code; }
      };
      // a name the player types: it carries a brand when the brand's name is in it
      const retype = () => { const was = f.identity; setIdentity(identityIn(f.name)); if (was !== f.identity) { markIdeas(); drawIdent(); } };
      const nameF = ui.input({ label: 'Team name', value: f.name, placeholder: (ideas[0] && ideas[0].name) || 'Full entry name', maxlength: 40,
        onInput: (v) => { f.name = v; refill(); retype(); markIdeas(); typed(); }, onEnter: next });
      const shortF = ui.input({ label: 'Short name', value: f.short, maxlength: 16,
        onInput: (v) => { f.short = v; f.own.short = !!v.trim(); typed(); }, onEnter: next });
      const codeF = ui.input({ label: 'Code', value: f.code, maxlength: 3,
        onInput: (v) => { const up = v.toUpperCase().replace(/[^A-Z]/g, ''); if (up !== v) codeIn.value = up; f.code = up; f.own.code = !!up; typed(); }, onEnter: next });
      const nameIn = nameF.querySelector('input'); const shortIn = shortF.querySelector('input'); const codeIn = codeF.querySelector('input'); codeF.classList.add('nt-code');
      nameF.append(errLine('name')); shortF.append(errLine('short'));
      // An idea fills the name, the short name, the code and the brand the team carries, and the preview follows at once.
      const take = (i) => {
        f.name = i.name; f.own.short = false; f.own.code = false;
        const s = (!i.short || !i.code) && game.suggestTeamCode ? safe(() => game.suggestTeamCode(i.name), null) : null;
        f.short = i.short || (s && s.short) || ''; f.code = String(i.code || (s && s.code) || '').toUpperCase();
        nameIn.value = f.name; shortIn.value = f.short; codeIn.value = f.code;
        f.livery.touched = false; setIdentity(i.brand || null);
        markIdeas(); drawIdent(); sync();
      };
      const b = brandsNow();
      const sub = (i) => [i.short && String(i.short).toUpperCase() !== i.code ? i.short : null, i.code].filter(Boolean).join(' \u00b7 ');
      const fromLine = (i) => (i.brand && i.brand === b.engine && i.brand === b.title ? 'Works maker and title partner' : i.from === 'both' ? 'Works maker and title partner' : i.brand && i.brand === b.engine ? 'Works maker' : i.brand ? 'Title partner' : '');
      const branded = ideas.filter((i) => i.brand); const plainIdeas = ideas.filter((i) => !i.brand);
      const ideaBtn = (i) => h('button.nt-idea', { type: 'button', dataset: { idea: i.name, brand: i.brand || '' }, 'aria-pressed': 'false', onClick: () => take(i) },
        h('span.nt-idea-logo', ideaLogo(i.brand)),
        h('span.nt-idea-main', h('b', i.name), h('small', [fromLine(i), sub(i)].filter(Boolean).join(' \u00b7 '))),
        h('span.nt-idea-tick', ui.icon('check', { size: 14 })));
      const chipBtn = (i) => h('button.nt-chip', { type: 'button', dataset: { idea: i.name }, 'aria-pressed': 'false', onClick: () => take(i) }, i.name);
      const ideaBox = h('div.nt-ideas-box',
        branded.length ? h('div.nt-sugg', h('span.field-label', `Named after ${[...new Set(branded.map((i) => brandName(i.brand)))].join(' or ')}`), h('div.nt-ideas', branded.map(ideaBtn))) : null,
        plainIdeas.length ? h('div.nt-sugg', h('span.field-label', branded.length ? 'From your own name' : 'Ideas'), h('div.nt-chips', plainIdeas.map(chipBtn))) : null);
      function markIdeas() { for (const el of ideaBox.querySelectorAll('[data-idea]')) { const on = el.dataset.idea === f.name; el.classList.toggle('on', on); el.setAttribute('aria-pressed', String(on)); } }
      // what the name brings with it
      const ident = h('div.nt-ident', { hidden: true });
      function drawIdent() {
        const id = f.identity; ident.hidden = !id; if (!id) { mount(ident); return; }
        const now = brandsNow(); const other = id === now.engine && now.title && now.title !== id ? now.titleName : '';
        mount(ident, h('span.nt-ident-logo', hasLogo(id) ? ui.logo(id, { h: 18, maxW: 72 }) : null),
          h('span', `${badgeIsLogo(id) ? `The ${brandName(id)} logo is the team badge.` : `The team badge takes the ${brandName(id)} colours.`} ${hasLogo(id) ? `The ${brandName(id)} logo leads on the car, the suits and the garage` : `${brandName(id)} leads on the car, the suits and the garage`}${other ? `, next to ${other} in the title places` : ''}, and the generated livery follows its colours.`));
      }
      markIdeas(); drawIdent();
      const hint = b.engine && b.title ? `${b.engineName} and ${b.titleName}` : b.engine ? b.engineName : b.title ? b.titleName : '';
      return h('div.nt-step',
        intro('Name the team', `${branded.length ? `Take an idea built from ${hint || 'your picks'}, or type your own. ` : ''}The name goes on the ${season} entry list, the short name in tables and the code on the timing screen.`),
        ideas.length ? ideaBox : null,
        h('div.nt-own-name', branded.length || plainIdeas.length ? h('h3.section-title', 'Or type your own') : null,
          nameF,
          h('div.nt-row2', shortF, codeF, errLine('code'), warnLine('code')),   // the code's lines take the full row, not the narrow column
          errLine('identity'), ident));
    }

    function stepEngine() {
      // where the first car would stand with that unit (the car department works it out)
      const carLine = (c) => {
        if (!c || !c.rank || !c.of) return null;
        const gap = c.gapSec != null && c.behindName ? `, about ${Number(c.gapSec).toFixed(2)} s a lap behind the ${c.behindName}` : '';
        return `First car: ${ordinal(c.rank)} of ${c.of}${gap}${c.estimate ? `, measured against this season's cars` : ''}.`;
      };
      const tagsOf = (e) => (Array.isArray(e.tags) && e.tags.length ? e.tags : e.tag ? [e.tag] : [isWorks(e) ? 'Works team' : null, e.beyond ? 'FIA approval' : null, e.first || e.projected ? 'First unit' : null]).filter(Boolean);
      const card = (e) => {
        const on = f.engine === e.id; const brand = brandOfEngine(e); const pr = e.projected || null; const works = isWorks(e);
        const stat = (label, value, span) => h('span', h('small', label), h('b.num', value), span ? h('em', span) : null);
        return h('button.nt-eng', { type: 'button', role: 'radio', 'aria-checked': String(on), class: [on && 'on', works && 'works'], dataset: { engine: e.id, kind: e.kind || 'customer' },
          onClick: () => { f.engine = e.id; picked(); draw(); } },
          h('span.nt-eng-top', h('span.nt-eng-logo', brand && hasLogo(brand) ? ui.logo(brand, { h: 22, maxW: 92 }) : null),
            h('span.nt-eng-tags', tagsOf(e).map((t) => h('span.nt-tag', { class: /works/i.test(t) ? 'tag-works' : /fia/i.test(t) ? 'tag-fia' : 'tag-first' }, t)), on ? h('span.nt-tick', ui.icon('check', { size: 14 })) : null)),
          h('b', e.name), e.maker && e.maker !== e.name ? h('small.nt-eng-maker', e.maker) : null,
          h('span.nt-eng-stats', { class: pr && 'ranged' },
            stat('Power', Math.round(e.power), pr ? range(pr.power) : ''),
            stat('Overall', Math.round(e.rating), pr ? range(pr.rating) : ''),
            works ? stat('Funding', fmtMoney(e.funding || 0), 'a year') : stat('A season', fmtMoney(e.fee || 0), '')),
          e.note && !works ? h('span.nt-eng-car', e.note) : null,   // a works row: the paragraph above the list says what the deal is
          carLine(e.car) ? h('span.nt-eng-car', carLine(e.car)) : null,
          !e.note && e.reason ? h('span.nt-eng-car', e.reason) : null);
      };
      const yes = engines.filter((e) => e.ok); const no = engines.filter((e) => !e.ok);
      const worksRows = yes.filter(isWorks); const custRows = yes.filter((e) => !isWorks(e));
      // two short lists, not one long one: the makers already in Formula 1, and the makers that would enter with this team
      const chosen = engineOf(f.engine);
      if (!f.engTab || (f.engTab === 'works' && !worksRows.length) || (f.engTab === 'customer' && !custRows.length)) f.engTab = chosen && isWorks(chosen) ? 'works' : custRows.length ? 'customer' : 'works';
      const tabs = worksRows.length && custRows.length ? ui.segmented({ block: true, value: f.engTab, onChange: (v) => { f.engTab = v; draw(); body.scrollTop = 0; },
        options: [{ value: 'customer', label: 'Customer supply', sub: `${custRows.length} in Formula 1` }, { value: 'works', label: 'Works team', sub: `${worksRows.length} new ${worksRows.length === 1 ? 'maker' : 'makers'}` }] }) : null;
      const rows = f.engTab === 'works' ? worksRows : custRows;
      const lead = f.engTab === 'works'
        ? `A maker from outside Formula 1 enters in ${season} with your team as its works team. The power unit is free and the maker pays the funding shown every year. Its first unit is a projection with a likely range: the real numbers show once it runs.`
        : `A maker already in Formula 1 sells the new team a customer supply for ${season}.`;
      return h('div.nt-step',
        intro('Choose an engine maker', yes.length ? null : `No maker will supply a new team for ${season}.`),
        errLine('engine'),
        tabs, yes.length ? h('p.nt-lead', lead) : null,
        rows.length ? h('div.nt-engs', { role: 'radiogroup', 'aria-label': 'Engine maker' }, rows.map(card)) : null,
        no.length ? h('div.nt-noengs', h('h3.section-title', 'Not open to a new team'),
          h('ul', no.map((e) => h('li', h('b', e.name), h('span', e.reason || 'Not available to a new team.'))))) : null);
    }

    function stepTitle() {
      const list = h('div.nt-brands', { role: 'radiogroup', 'aria-label': 'Title partner' }); const count = h('span.nt-count.muted');
      const row = (t) => {
        const on = f.title === t.brand;
        return h('button.nt-brand', { type: 'button', role: 'radio', 'aria-checked': String(on), class: [on && 'on', !t.ok && 'off'], disabled: !t.ok, dataset: { brand: t.brand },
          onClick: () => { f.title = t.brand; picked(); drawList(); sync(); } },
          h('span.nt-brand-logo', ui.logo(t.brand, { h: 18, maxW: 64, plate: true })),
          h('span.nt-brand-main', h('b', t.name || brandName(t.brand)), h('small', t.ok ? t.sector || '' : t.reason || 'Not available.')),
          t.ok ? h('span.nt-brand-fee', h('b.num', fmtMoney(t.fee || 0)), h('small', `a year, ${years(t.years || 1)}`)) : null,
          h('span.nt-brand-tick', on ? ui.icon('check', { size: 16 }) : null));
      };
      // a works team may enter under its maker's name alone: the maker then takes the title places
      const eng = engineOf(f.engine); const optional = isWorks(eng) || !anyTitle;
      const none = () => { const on = !f.title;
        return h('button.nt-brand.nt-brand-none', { type: 'button', role: 'radio', 'aria-checked': String(on), class: on && 'on', dataset: { brand: '' },
          onClick: () => { f.title = null; picked(); drawList(); sync(); } },
          h('span.nt-brand-logo', isWorks(eng) && hasLogo(brandOfEngine(eng)) ? ui.logo(brandOfEngine(eng), { h: 18, maxW: 64, plate: true }) : null),
          h('span.nt-brand-main', h('b', 'No title partner'), h('small', isWorks(eng) ? `${eng.name} takes the title places. A partner can be signed later.` : 'A partner can be signed later.')),
          h('span.nt-brand-fee'), h('span.nt-brand-tick', on ? ui.icon('check', { size: 16 }) : null)); };
      function drawList() {
        const q = f.q.trim().toLowerCase();
        let rows = titles.filter((t) => !q || `${t.name} ${t.sector || ''}`.toLowerCase().includes(q));
        if (f.sort === 'fee') rows = rows.slice().sort((a, b) => (b.ok - a.ok) || (b.fee || 0) - (a.fee || 0));
        count.textContent = q ? `${rows.length} of ${titles.length} brands` : `${titles.length} brands`;
        mount(list, optional && anyTitle && !q ? none() : null, rows.length ? rows.map(row) : h('p.muted.nt-none', 'No brand matches that search.'));
      }
      const search = h('label.nt-search', ui.icon('search', { size: 16 }), h('input.input', { type: 'search', value: f.q, placeholder: 'Search by brand or sector', 'aria-label': 'Search brands', autocomplete: 'off', spellcheck: false,
        onInput: (e) => { f.q = e.target.value; drawList(); } }));
      const sort = ui.segmented({ value: f.sort, options: [{ value: 'fit', label: 'Best fit' }, { value: 'fee', label: 'Highest fee' }], onChange: (v) => { f.sort = v; drawList(); } });
      drawList();
      return h('div.nt-step',
        intro('Choose a title partner', anyTitle ? `These brands would put their name on a new team. The fee is what each would pay a year.${isWorks(eng) ? ` A ${eng.name} works team can also enter without one.` : ''}` : null),
        anyTitle ? null : ui.note(`No brand will take the title of a new team for ${season}. The team enters without a title partner and can sign one later.`, 'info'),
        errLine('title'),
        titles.length ? h('div.nt-tools', search, sort, count) : null, titles.length ? list : null);
    }

    function ownDefaults() {
      const lv = (P && P.def && P.def.livery) || {};
      if (!f.livery.colors) f.livery.colors = { base: HEX.test(lv.base) ? lv.base : '#101014', secondary: HEX.test(lv.secondary) ? lv.secondary : '#C8C8D0', accent: HEX.test(lv.accent) ? lv.accent : '#E10600' };
      if (!f.livery.design || !designs.some((d) => d.id === f.livery.design)) f.livery.design = designs.some((d) => d.id === lv.design) ? lv.design : (designs[0] || {}).id || null;
      if (!f.livery.finish) f.livery.finish = lv.finish === 'matte' ? 'matte' : 'gloss';
    }
    // the car from the side in a design and three colours (js/livery-slots.js designThumb); null when the module cannot draw it
    const thumbUrl = (id, c) => { try { return typeof PAINT.designThumb === 'function' && id ? PAINT.designThumb(id, { base: c.base, secondary: c.secondary, accent: c.accent }) : null; } catch (e) { return null; } };
    const thumb = (id, c) => { const u = thumbUrl(id, c || {}); return u ? h('img.nt-thumb', { src: u, alt: '', width: 160, height: 64, draggable: false }) : swatches(c || {}); };
    const swatches = (c) => h('span.nt-swatches', ['base', 'secondary', 'accent'].map((k) => h('i', { style: { background: c[k] || '#333' } })));
    function stepLivery() {
      const own = f.livery.mode === 'own'; const lv = (P.def && P.def.livery) || {};
      const mode = ui.segmented({ block: true, value: f.livery.mode, options: [{ value: 'auto', label: 'Generate it', sub: 'From a brand' }, { value: 'own', label: 'Design it', sub: 'Your colours' }],
        onChange: (v) => { if (v === 'own') ownDefaults(); f.livery.mode = v; draw(); } });
      let content;
      if (!own) {
        const eng = engineOf(f.engine); const ttl = titleOf(f.title);
        const who = { name: f.name.trim() || 'Your team', engine: eng ? eng.name : 'No engine chosen', title: ttl ? ttl.name : 'No title partner' };
        const can = { name: true, engine: !!eng, title: !!ttl };
        const label = (designs.find((d) => d.id === lv.design) || {}).label || '';
        content = h('div.nt-auto',
          h('h3.section-title', 'Which brand should the car follow'),
          h('div.nt-follows', { role: 'radiogroup', 'aria-label': 'Brand the livery follows' }, follows.map((k) => { const on = f.livery.follow === k;
            return h('button.nt-follow', { type: 'button', role: 'radio', 'aria-checked': String(on), class: on && 'on', disabled: !can[k], dataset: { follow: k }, onClick: () => { f.livery.follow = k; f.livery.touched = true; f.livery.led = false; draw(); } },
              h('small', FOLLOW[k][0]), h('b', who[k]), h('span', FOLLOW[k][1]), on ? h('span.nt-tick', ui.icon('check', { size: 14 })) : null); })),
          h('div.nt-result', thumb(lv.design, lv), h('div', h('b', label || 'Generated livery'), h('span.nt-result-sw', swatches(lv), h('small', `${lv.finish === 'matte' ? 'Matte' : 'Gloss'} paint`)), h('small', 'Pick another brand for another car, or design it yourself.'))));
      } else {
        ownDefaults();
        const c = f.livery.colors;
        const colorField = ([k, label]) => {
          const hex = h('code', String(c[k]).toUpperCase());
          const inp = h('input', { type: 'color', value: String(c[k]).toLowerCase(), 'aria-label': label, onInput: (e) => { c[k] = e.target.value.toUpperCase(); hex.textContent = c[k]; rethumb(); typed(); } });
          return h('label.nt-color', inp, h('span', h('b', label), hex));
        };
        const cards = [];   // [design id, its picture]: repainted while a colour is dragged
        const rethumb = () => { for (const [id, img] of cards) { const u = img.tagName === 'IMG' ? thumbUrl(id, c) : null; if (u) img.src = u; } };
        content = h('div.nt-own',
          h('h3.section-title', 'Design'),
          h('div.nt-designs', { role: 'radiogroup', 'aria-label': 'Design' }, designs.map((d) => { const on = f.livery.design === d.id;
            return h('button.nt-design', { type: 'button', role: 'radio', 'aria-checked': String(on), class: on && 'on', dataset: { design: d.id }, onClick: () => { f.livery.design = d.id; draw(); } },
              (() => { const img = thumb(d.id, c); cards.push([d.id, img]); return img; })(), h('b', d.label), on ? h('span.nt-tick', ui.icon('check', { size: 14 })) : null); })),
          h('h3.section-title', 'Colours'),
          h('div.nt-colors', COLOR_KEYS.map(colorField)),
          ui.segmented({ label: 'Finish', value: f.livery.finish, options: FINISH, onChange: (v) => { f.livery.finish = v; sync(); } }));
      }
      // whose logo stands where: the title partner in the title places, a works maker the team is named after next to it or in its stead
      const en = engineOf(f.engine); const tt = titleOf(f.title); const idn = f.identity; const makerLed = idn && isWorks(en) && idn === brandOfEngine(en);
      const places = makerLed && tt && tt.brand !== idn ? `${tt.name} takes the title positions and ${en.name} the next best.` : makerLed ? `${en.name} takes the main positions.` : tt ? `${tt.name} takes the main positions.` : '';
      return h('div.nt-step', intro('Paint the car', `The car, the race suits, the team wear and the garage all take these colours.${places ? ` ${places}` : ''}`),
        mode, errLine('livery'), h('div.note.note-warn.nt-warn-box', { dataset: { warn: 'livery' }, hidden: true }, ui.icon('triangle-alert', { size: 16 }), h('span')), content);
    }

    function stepRun() {
      const opt = (val, icon, title, lines) => { const on = f.manage === val;
        return h('button.nt-run', { type: 'button', role: 'radio', 'aria-checked': String(on), class: on && 'on', dataset: { manage: String(val) }, onClick: () => { f.manage = val; draw(); } },
          h('span.nt-run-top', ui.icon(icon, { size: 20 }), h('b', title), on ? h('span.nt-tick', ui.icon('check', { size: 14 })) : null),
          h('ul', lines.map((l) => h('li', l)))); };
      const name = f.short.trim() || f.name.trim() || 'the new team';
      return h('div.nt-step', intro('Who runs it', 'You can lead the new team yourself or stay where you are and race against it.'),
        errLine('run'),
        h('div.nt-runs', { role: 'radiogroup', 'aria-label': 'Who runs the team' },
          opt(true, 'flag', `Run ${name} yourself`, [
            `You leave ${here.short} on the day the entry is confirmed. ${here.short} carries on under new leadership.`,
            'You start with a new factory, two race drivers and a reserve, and staff in every role. You can pick the drivers in the next step.',
            'The first car is a little slower than the slowest car on the grid. The academy is empty.',
            isWorks(engineOf(f.engine)) ? `The owners fund the team like the smallest team on the grid and ${engineOf(f.engine).name} adds its works funding. Prize money starts at the last place rate.` : 'The owners fund the team like the smallest team on the grid. Prize money starts at the last place rate.']),
          opt(false, 'building-2', `Stay at ${here.short}`, [
            `${name} joins the grid as a rival run by the game, with its own principal. You can still pick its first drivers.`,
            `Nothing changes at ${here.short}. The grid grows to 12 teams and 24 cars.`,
            'Qualifying then drops seven cars in Q1 and seven in Q2.'])),
        // his role at the new team: both posts, or chief executive with a principal the game appoints as it does for a rival entry
        f.manage ? h('div.nt-post', postChoice({ value: f.post, onChange: (v) => { f.post = v; sync(); },
          both: `You lead ${name} and its race team yourself.`,
          ceo: `The game appoints a team principal for ${name}, who works for you. You can replace him on the Staff screen.` })) : null);
    }

    function stepDrivers() {
      readDrivers();
      const name = f.short.trim() || f.name.trim() || 'the new team'; const mine = f.manage === true; const L = lengths();
      // the choice is a switch with the plain facts of the chosen way under it, so the line-up below stays in view on a small window
      const pickOn = picking();
      const facts = pickOn ? [
        D.note ? 'Two race drivers, and a reserve if you want one.' : 'Two race drivers, and a reserve if you want one, from free agents, drivers out of contract and juniors.',
        mine ? `They sign at their asking pay for ${L.length > 1 ? `${L[0]} to ${L[L.length - 1]} seasons` : 'the first season'}, paid from the new team's account.` : `They are the opening line-up of ${name}. The rival team writes their contracts.`,
        D.held !== false ? 'Signed on confirmation. Nobody else can sign them.' : 'Signed on confirmation.']
        : ['The game signs two race drivers and a reserve from the drivers who are free on the day the entry is confirmed.',
          mine ? 'You can change them afterwards like at any team you run.' : `${name} opens with that line-up.`,
          D ? null : 'No driver list is open for this entry, so the drivers cannot be picked here.'].filter(Boolean);
      const modes = h('div.nt-pick', D ? ui.segmented({ block: true, value: pickOn ? 'pick' : 'game', options: [{ value: 'game', label: 'Let the game decide' }, { value: 'pick', label: 'Pick the drivers' }], onChange: (v) => { f.pick = v === 'pick'; draw(); } }) : null,
        h('ul.nt-plain', facts.map((l) => h('li', l))));
      if (!pickOn) return h('div.nt-step', intro('Choose the drivers', `${name} needs two race drivers and a reserve for ${season}.`), modes);

      const rows = D.rows; const okRows = rows.filter((r) => r.ok !== false); const offRows = rows.filter((r) => r.ok === false);
      const roleOf = (id) => (f.drv.race.includes(id) ? 'race' : f.drv.reserve === id ? 'reserve' : null);
      const payOf = (r, role) => (role === 'reserve' && r.reservePay != null ? r.reservePay : r.pay);
      const drop = (id) => { f.drv.race = f.drv.race.filter((x) => x !== id); if (f.drv.reserve === id) f.drv.reserve = null; };
      const put = (id, role) => { drop(id); if (role === 'race') { if (f.drv.race.length < 2) f.drv.race.push(id); } else f.drv.reserve = id; draw(); };
      const who = (r, sub, size = 40) => (st.drivers && st.drivers[r.id] ? ui.driver(r.id, { size, team: false, sub }) : h('span.drv', ui.avatar(r.name, '#3a3a4a', { size }), h('span.drv-name', h('b', r.name), h('small', sub))));
      const rate = (r) => (isFinite(r.overall) ? ui.rating(Math.round(r.overall), { size: 'sm' }) : null);

      // the three seats
      const seat = (label, id, role, emptyText) => { const r = id ? rowOf(id) : null; const y = r ? yearsOf(id, role) : null; const many = L.length > 1;
        return h('div.nt-seat', { class: [r ? 'on' : 'empty', r && many && 'len'], dataset: { seat: role } },
          h('span.nt-seat-k', label), r && many ? h('span.nt-seat-k.nt-seat-len', 'Seasons') : null,
          r ? [h('div.nt-seat-who', who(r, [mine && isFinite(payOf(r, role)) ? `${fmtMoney(payOf(r, role))} a year` : r.from, y ? `to ${season + y - 1}` : null].filter(Boolean).join(', ')), rate(r)),
            many ? h('div.nt-years', { role: 'radiogroup', 'aria-label': `Seasons for ${r.name}` }, L.map((n) => h('button.nt-year', { type: 'button', role: 'radio', 'aria-checked': String(n === y), 'aria-label': `${n} ${n === 1 ? 'season' : 'seasons'}, to the end of ${season + n - 1}`, class: n === y && 'on', dataset: { years: n }, onClick: () => { f.drv.years[id] = n; draw(); } }, String(n)))) : null,
            h('button.nt-seat-x', { type: 'button', 'aria-label': `Remove ${r.name}`, title: 'Remove', onClick: () => { drop(id); draw(); } }, ui.icon('x', { size: 16 }))]
            : h('span.nt-seat-empty', emptyText)); };
      const total = [...f.drv.race.map((id) => payOf(rowOf(id) || {}, 'race')), f.drv.reserve ? payOf(rowOf(f.drv.reserve) || {}, 'reserve') : 0].filter((v) => isFinite(v)).reduce((a, b) => a + b, 0);
      const seats = h('div.nt-seats',
        seat('Race driver', f.drv.race[0], 'race', 'Choose from the list below.'),
        seat('Race driver', f.drv.race[1], 'race', 'Choose from the list below.'),
        seat('Reserve', f.drv.reserve, 'reserve', 'Optional. Left empty, the game finds one.'),
        mine && total > 0 ? h('p.nt-seats-sum', 'Driver pay for these picks: ', h('b.num', `${fmtMoney(total)} a year`), ', paid monthly.') : null);

      // the list: who can be picked, best first; drivers under contract elsewhere stand in their own tab with the reason
      const tab = f.dtab === 'off' && offRows.length ? 'off' : 'ok';
      const full = f.drv.race.length >= 2;
      const line = (r) => { const role = roleOf(r.id); const race = canRace(r), res = canReserve(r);
        const notes = tab === 'off' ? [] : [race ? null : `Race seat: ${r.raceNote || r.joinNote || 'not open to him'}`, res ? null : `Reserve: ${r.reserveNote || 'not open to him'}`].filter(Boolean);
        return h('li.nt-drv', { class: [role && 'on', tab === 'off' && 'off'], dataset: { driver: r.id, role: role || '' } },
          h('div.nt-drv-who', who(r, [isFinite(r.age) ? `Age ${r.age}` : null, r.from].filter(Boolean).join(' · ')), rate(r)),
          tab === 'off' ? h('p.nt-drv-why', r.reason ? `${String(r.reason).replace(/\.$/, '')}.` : 'Not available for this entry.')
            : [h('div.nt-drv-terms', mine && isFinite(r.pay) ? h('span.nt-drv-pay', h('b.num', fmtMoney(r.pay)), ' a year', r.reservePay != null && r.reservePay !== r.pay && res ? h('small', `, ${fmtMoney(r.reservePay)} as reserve`) : null) : null,
                race && r.joinNote ? h('span.nt-drv-join.tone-pos', r.joinNote) : null),
              notes.length ? h('p.nt-drv-why', notes.map((n) => n.replace(/\.$/, '')).join('. ') + '.') : null,
              h('div.nt-drv-act',
                role ? [ui.pill(role === 'race' ? 'Race driver' : 'Reserve', 'pos', { icon: 'check' }), ui.btn('Remove', { kind: 'ghost', onClick: () => { drop(r.id); draw(); } })]
                  : [race ? ui.btn('Race seat', { kind: 'secondary', disabled: full, title: full ? 'Both race seats are taken. Remove a driver first.' : null, onClick: () => put(r.id, 'race') }) : null,
                    res ? ui.btn('Reserve', { kind: 'secondary', onClick: () => put(r.id, 'reserve') }) : null])]);
      };
      // the list is drawn on its own, so the search field keeps the focus while the player types
      const listBox = h('div.nt-drv-list');
      const drawList = () => { const q = f.dq.trim().toLowerCase(); const shown = (tab === 'off' ? offRows : okRows).filter((r) => !q || String(r.name).toLowerCase().includes(q));
        mount(listBox, shown.length ? h('ul.nt-drvs', shown.map(line)) : h('p.muted', q ? 'No driver matches the search.' : tab === 'off' ? 'Nobody is ruled out.' : 'No driver is free for this entry. Let the game decide.')); };
      const search = h('label.nt-search.nt-drv-search', ui.icon('search', { size: 16 }), h('input.input', { type: 'search', value: f.dq, placeholder: 'Search drivers', 'aria-label': 'Search drivers', autocomplete: 'off', spellcheck: false,
        onInput: (e) => { f.dq = e.target.value; drawList(); } }));
      drawList();
      return h('div.nt-step', intro('Choose the drivers', `${name} needs two race drivers and a reserve for ${season}.`),
        modes, errLine('drivers'), seats,
        D.note ? h('p.nt-drv-note', D.note) : null,
        h('div.nt-drv-tools', offRows.length ? ui.segmented({ block: true, value: tab, options: [{ value: 'ok', label: `Available (${okRows.length})` }, { value: 'off', label: `Not available (${offRows.length})` }], onChange: (v) => { f.dtab = v; draw(); } }) : h('h3.section-title', `Available (${okRows.length})`), search),
        full && tab === 'ok' && !f.drv.reserve ? h('p.nt-drv-hint', 'Both race seats are taken. You can still name a reserve.') : null,
        listBox);
    }

    function stepConfirm() {
      const eng = engineOf(f.engine); const ttl = titleOf(f.title); const lv = (P.def && P.def.livery) || {};
      const design = (designs.find((d) => d.id === lv.design) || {}).label || 'Generated livery';
      const m = P.money || null; const works = isWorks(eng);
      const lu = lineupNow(); const luNames = (role) => (lu || []).filter((x) => x.role === role).map((x) => x.name);
      const luLine = (x) => h('span', { dataset: { lineup: x.id } }, h('b', x.name), `, ${x.role === 'race' ? 'race driver' : 'reserve'}${f.manage && isFinite(x.pay) ? `, ${fmtMoney(x.pay)} a year${x.years ? ` for ${x.years} ${x.years === 1 ? 'season' : 'seasons'}` : ''}` : ''}`);
      const funding = m ? [m.worksFunding, m.engineFunding, m.works].find((v) => typeof v === 'number' && isFinite(v) && v > 0) || 0 : 0;
      const rows = [
        ['Team', `${f.name.trim()} (${[...new Set([f.short.trim(), f.code.trim().toUpperCase()])].join(', ')})`],
        ['First season', String(season)],
        ['Engine', eng ? (works
          ? `${eng.name} works team. The power unit is free${eng.projected ? `, first unit projected at ${Math.round(eng.rating)} overall (${range(eng.projected.rating)})` : ''}`
          : `${eng.name}, customer supply at ${fmtMoney(m && m.engineFee != null ? m.engineFee : eng.fee || 0)} a season${eng.beyond ? ', with FIA approval' : ''}${eng.projected ? `. First unit, projected at ${Math.round(eng.rating)} overall (${range(eng.projected.rating)})` : ''}`) : ''],
        ['Title partner', ttl ? h('span.nt-kv-brand', hasLogo(ttl.brand) ? ui.logo(ttl.brand, { h: 16, maxW: 80 }) : null, `${ttl.name}, pays ${fmtMoney(m && m.titleFee ? m.titleFee : ttl.fee || 0)} a year for ${years(ttl.years || 1)}`) : works ? `None. ${eng.name} takes the title places` : 'None'],
        f.identity ? ['Identity', h('span.nt-kv-brand', hasLogo(f.identity) ? ui.logo(f.identity, { h: 16, maxW: 80 }) : null, badgeIsLogo(f.identity) ? `${brandName(f.identity)} logo as the team badge and on the car` : `${brandName(f.identity)} logo on the car, its colours on the team badge`)] : null,
        ['Livery', h('span.nt-kv-brand', swatches(lv), f.livery.mode === 'own' ? design : `${design}, following the ${FOLLOW[f.livery.follow][0].toLowerCase()}`)],
        f.manage ? ['Your role', f.post === 'ceo' ? 'CEO, with a team principal appointed by the game' : 'CEO and team principal'] : ['Leadership', 'Appointed by the game'],
        ['Drivers', lu ? h('span.nt-kv-lines', lu.map(luLine), lu.some((x) => x.role === 'reserve') ? null : h('span', 'Reserve chosen by the game')) : 'Chosen by the game on confirmation'],
      ].filter((r) => r && r[1]);
      // the money, as the entry books it: what is in the account on day one and what the first season brings in
      const has = (v) => typeof v === 'number' && isFinite(v);
      const day = m ? [
        has(m.foundingCapital) ? ['Paid in by the owners', fmtMoney(m.foundingCapital)] : null,
        has(m.entryFee) && m.entryFee > 0 ? ['FIA entry fee', m.entryFeePaid ? `${fmtMoney(m.entryFee)}, paid today` : `${fmtMoney(m.entryFee)}, due 1 January`] : null,
        m.prizePaid > 0 ? [`${season} prize money paid so far`, fmtMoney(m.prizePaid)] : null,
        m.operations > 0 ? ['Trip to the first race', fmtMoney(m.operations)] : null,
        has(m.openingCash) ? ['Opening cash', h('b.nt-cash.num', fmtMoney(m.openingCash))] : null,
      ].filter(Boolean) : [];
      const year = m ? [
        has(m.ownerFunding) ? ['Owner funding', `${fmtMoney(m.ownerFunding)}, paid monthly`] : null,
        works && (funding || eng.funding) ? [`${eng.name} works funding`, `${fmtMoney(funding || eng.funding)}, paid monthly`] : null,
        has(m.prize) ? ['Prize money', `${fmtMoney(m.prize)}, last place rate`] : null,
        has(m.sponsors) ? ['Partner income', fmtMoney(m.sponsors)] : null,
        has(m.budget) ? ['Budget', `${fmtMoney(m.budget)}, all planned spending`] : null,
        has(m.capped) && has(m.costCap) ? ['Under the cost cap', `${fmtMoney(m.capped)} of ${fmtMoney(m.costCap)}`] : has(m.costCap) ? ['Cost cap', fmtMoney(m.costCap)] : null,
      ].filter(Boolean) : [];
      // the budget is more than the cap because part of it does not count under the cap
      // a works team gets its unit free, so the power unit is no cost of its budget
      const freeUnit = !!m && ((m.worksFunding > 0 && !m.engineFee) || (!!eng && isWorks(eng)));
      const outside = freeUnit ? ['salaries', 'travel', 'marketing and central costs'] : ['salaries', 'the power unit', 'travel', 'marketing and central costs'];
      const capNote = m && has(m.budget) && has(m.costCap) ? (has(m.capped)
        ? `The other ${fmtMoney(Math.max(0, m.budget - m.capped))} of the budget is outside the cost cap: ${outside.join(', ')}.`
        : `${outside.join(', ').replace(/^s/, 'S')} are in the budget but outside the cost cap.`) : '';
      const moneyBox = day.length || year.length ? h('div.nt-money',
        day.length ? h('div.nt-money-col', h('div.section-title', 'On confirmation'), ui.kv(day, { dense: true })) : null,
        year.length ? h('div.nt-money-col', h('div.section-title', `First season, ${season}`), ui.kv(year, { dense: true })) : null,
        capNote ? h('p.nt-money-note', capNote) : null,
        m.note ? h('p.nt-money-note', m.note) : null) : null;
      return h('div.nt-step', intro('Confirm the entry', null),
        ui.kv(rows),
        moneyBox,
        h('ul.nt-plain',
          h('li', `${f.name.trim()} joins the ${season} championship as the twelfth team, with two cars. It takes the last garage in the pit lane.`),
          h('li', f.manage ? `You leave ${here.short} today and become ${f.post === 'ceo' ? `CEO of ${f.short.trim()}, with a team principal appointed by the game` : `CEO and team principal of ${f.short.trim()}`}. ${here.short} carries on under new leadership.` : `You stay at ${here.short}. ${f.short.trim()} is run by the game and races against you.`),
          h('li', lu ? `${luNames('race').join(' and ')} sign as race drivers on confirmation${luNames('reserve').length ? `, ${luNames('reserve')[0]} as reserve` : ''}. Nobody else can sign them. ${luNames('reserve').length ? 'Staff in every role are signed too.' : 'The game finds a reserve and staff in every role.'}`
            : f.manage ? 'Two race drivers, a reserve and staff in every role are signed on confirmation. You can change them afterwards like at any team you run.' : 'Two race drivers, a reserve and staff in every role are signed on confirmation from the people who are free.'),
          h('li', 'The entry cannot be withdrawn once it is confirmed.')),
        P.ok ? null : ui.note(stepError(STEP_NO.confirm), 'warn'));
    }

    // ---------------------------------------------------------------- flow
    function found() {
      preview(); if (!P.ok) { f.tried = f.step; sync(); ctx.toast(stepError(STEP_NO.confirm), 'neg'); return; }
      const name = f.name.trim(); const manage = f.manage === true;
      const before = careerLabelBefore(st);
      let r = null; try { r = game.foundTeam(st, apiForm()); } catch (e) { console.error(e); r = { ok: false, reason: `The team could not be entered: ${e.message}` }; }
      if (!r || !r.ok) { ctx.toast((r && r.reason) || 'The team could not be entered.', 'neg'); return; }
      form = null;
      shell.setState(st); followCareerLabel(st, before); ctx.changed();
      if (shell.hooks.save && shell.hooks.save.now) shell.hooks.save.now().then(() => shell.refreshSave(), () => {});
      ctx.toast(manage ? `Welcome to ${name}.` : `${name} is on the ${season} entry list.`, 'pos');
      ctx.nav('hub');
    }
    function go(n) { preview(); const to = Math.min(n, reach(n)); if (to < n) f.tried = to; f.step = Math.max(0, to); draw(); body.scrollTop = 0; }
    function next() {
      preview(); if (!stepError(f.step)) { go(f.step + 1); return; }
      // not yet: say why at the field, and bring the reason into view
      f.tried = f.step; sync();
      const first = [...body.querySelectorAll('[data-err]')].find((el) => !el.hidden);
      if (first) (first.closest('.field') || first).scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
    function drawFoot() {
      const s = f.step; const err = stepError(s); const last = s === STEPS.length - 1;
      mount(foot,
        s > 0 ? ui.btn('Back', { kind: 'ghost', icon: 'chevron-left', onClick: () => go(s - 1) }) : ui.btn('Cancel', { kind: 'ghost', onClick: home }),
        h('span.nt-foot-note', { class: err && f.tried >= s ? 'tone-neg' : 'muted' }, err && f.tried >= s ? err : ''),   // after a try the reason stands beside the button too
        last ? ui.btn('Found the team', { kind: 'primary', size: 'lg', icon: 'flag', disabled: !P.ok, onClick: found })
          : ui.btn(`Next: ${STEPS[s + 1][1].toLowerCase()}`, { kind: 'primary', size: 'lg', iconRight: 'arrow-right', onClick: next }));
    }
    /** After a keystroke or a pick that leaves the step standing: check the form, refresh the preview, the errors and the footer. */
    function sync() { preview(); drawSide(); showErrors(); drawFoot(); paint(false); }
    /** Draws the current step again (a pick changed what the step shows). */
    function draw() {
      preview(); const top = body.scrollTop;
      mount(stepsBox, ui.steps(STEPS.map((x) => x[1]), f.step, { onPick: (i) => go(i) }));
      const fn = { name: stepName, engine: stepEngine, title: stepTitle, livery: stepLivery, run: stepRun, drivers: stepDrivers, confirm: stepConfirm }[STEPS[f.step][0]] || stepEngine;
      mount(body, fn()); body.dataset.step = STEPS[f.step][0]; body.scrollTop = top;
      drawSide(); showErrors(); drawFoot(); paint(false); setTyping();
    }
    draw(); paint(true);
    kitReady.then(() => { if (alive) { shown = ''; paint(true); } });

    // ---------------------------------------------------------------- the 3D canvas sits behind the app: fit it to the window in the page
    const shade = document.getElementById('stage-shade'); const shadeWas = shade ? shade.style.display : '';
    const canvas = () => document.getElementById('showroom');
    let fitKey = '', sizeKey = '', back = false;
    // The studio camera frames the car for a wide stage. In a window that is nearly square the car would touch the edges, so step back
    // two notches of the wheel there, and forward again on a wide window and on the way out.
    const step = (out) => { const cv = canvas(); if (cv) for (let i = 0; i < 2; i++) cv.dispatchEvent(new WheelEvent('wheel', { deltaY: out ? 100 : -100 })); };
    function fit() {
      const k2 = `${view.clientWidth}x${view.clientHeight}`; if (k2 !== sizeKey) { sizeKey = k2; shown = ''; paint(true); }   // the 2D drawings follow the window
      if (!has3d) return;
      const cv = canvas(); if (!cv) return;
      const r = view.getBoundingClientRect(); if (r.width < 2 || r.height < 2) return;
      const k = [r.left, r.top, r.width, r.height].map(Math.round).join(',');
      if (k === fitKey && cv.dataset.fit === k) return;
      fitKey = k; cv.dataset.fit = k;
      Object.assign(cv.style, { left: `${Math.round(r.left)}px`, top: `${Math.round(r.top)}px`, width: `${Math.round(r.width)}px`, height: `${Math.round(r.height)}px`, right: 'auto', bottom: 'auto' });
      const inst = ctx.showroom.instance; if (inst && inst.resize) safe(() => inst.resize());
      const narrow = r.width / r.height < 1.7; if (inst && narrow !== back) { back = narrow; step(narrow); }
    }
    if (has3d && shade) shade.style.display = 'none';
    fit();
    window.addEventListener('resize', fit);
    const poll = setInterval(fit, 250);
    // drag and wheel on the window reach the canvas behind it
    const pass = (type) => (e) => {
      if (f.view !== 'car') return; const cv = canvas(); if (!cv) return;
      if (type === 'pointerdown' && e.pointerType === 'mouse') e.preventDefault();   // a drag turns the car, it does not select the page
      if (type === 'wheel') cv.dispatchEvent(new WheelEvent('wheel', { deltaY: e.deltaY, clientX: e.clientX, clientY: e.clientY }));
      else cv.dispatchEvent(new PointerEvent(type, { clientX: e.clientX, clientY: e.clientY, pointerId: e.pointerId, pointerType: e.pointerType, isPrimary: e.isPrimary }));
    };
    const handlers = has3d ? { pointerdown: pass('pointerdown'), pointermove: pass('pointermove'), pointerup: pass('pointerup'), pointercancel: pass('pointercancel'), wheel: pass('wheel') } : {};
    for (const [k, fn] of Object.entries(handlers)) view.addEventListener(k, fn, { passive: k !== 'pointerdown' });

    return () => {
      alive = false; clearInterval(poll); clearTimeout(paintTimer); clearTimeout(typeTimer); clearTimeout(typeOff); window.removeEventListener('resize', fit);
      if (vvp) vvp.removeEventListener('resize', onViewport);
      if (shade) shade.style.display = shadeWas;
      const cv = canvas();
      if (cv && has3d && back) step(false);
      if (cv && has3d) { for (const p of ['left', 'top', 'width', 'height', 'right', 'bottom']) cv.style[p] = ''; delete cv.dataset.fit; const inst = ctx.showroom.instance; if (inst && inst.resize) safe(() => inst.resize()); }
    };
  },
});
