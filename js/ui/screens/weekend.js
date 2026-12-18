// Race weekend (fm_shell_builder): every session with its forecast, Play and Sim, results, the starting grid and the strategy briefing.
import { retryImport } from '../../retry-import.js';
import { h, ui, registerScreen, mount, fmtDate, fmtLap, teamInfo, driverInfo, ordinal } from '../kit.js';
import { circuitMap, circuitFactsBlock, forecastStrip, rainRisk, conditionsPill, resultsTable, gridView, sessionName, shortGp, safe, trackFit, fitLine, practiceFound, practiceBlock } from '../parts.js';
import { circuitById } from '../../circuits/index.js';

const optional = async (p) => { try { return await retryImport(p, import.meta.url); } catch (e) { return null; } };
const [LIVE, STRAT, WEATHER] = await Promise.all([optional('../../race/session.js'), optional('../../strategy.js'), optional('../../race/weather.js')]);
const canPlay = () => !!(LIVE && typeof LIVE.runSession === 'function');

const DAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const dayOf = (iso) => { const [y, m, d] = String(iso).split('-').map(Number); return DAY[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]; };
const dayNum = (iso) => { const [y, m, d] = String(iso).split('-').map(Number); return Math.round(Date.UTC(y, m - 1, d) / 864e5); };
const addDays = (iso, n) => new Date((dayNum(iso) + n) * 864e5).toISOString().slice(0, 10);
// The order and the days of a weekend before it opens (the same plan js/mgr/game.js builds on the Friday).
const PLAN = { standard: [['practice', -2], ['quali', -1], ['race', 0]], sprint: [['practice', -2], ['sprintQuali', -2], ['sprint', -1], ['quali', -1], ['race', 0]] };
const ABOUT = {
  practice: 'One hour to find a set-up, learn the tyres and give both drivers laps. What the team learns here carries into qualifying and the race.',
  sprintQuali: 'Three short segments set the grid for the sprint. Mediums in SQ1 and SQ2, Softs in SQ3.',
  sprint: 'A third of a race distance with no mandatory stop. The top eight score, from 8 points down to 1.',
  quali: (cars) => `Q1, Q2 and Q3. The ${cars >= 24 ? 'seven' : cars >= 22 ? 'six' : 'five'} slowest cars drop out after each of the first two segments and the top ten fight for pole.`,   // 24 cars: seven and seven, as js/race/timed.js runs it
  race: 'Points for the top ten, from 25 down to 1. Both dry compounds must be used unless the race is wet.',
};
const carsOn = (st) => 2 * Object.values((st && st.teams) || {}).filter((t) => !(t.since > st.season)).length;   // a team entered for next season is not on this grid
const about = (id, st) => { const a = ABOUT[id]; return typeof a === 'function' ? a(carsOn(st)) : a || ''; };
const DRIVABLE = new Set(['practice', 'race', 'sprint', 'quali', 'sprintQuali']);
function hasDriveController() {
  if (typeof window === 'undefined') return false;
  try {
    const gps = navigator.getGamepads ? navigator.getGamepads() : [];
    if (gps && Array.from(gps).some(Boolean)) return true;
  } catch (e) { /* ignore */ }
  if (window.matchMedia) {
    if (window.matchMedia('(any-pointer: fine)').matches) return true;
    if (window.matchMedia('(pointer: fine)').matches) return true;
    if (window.matchMedia('(hover: hover)').matches) return true;
  }
  const maxTouch = (typeof navigator !== 'undefined' && navigator.maxTouchPoints) || 0;
  return maxTouch === 0;
}
let pick = null;          // session shown on the right
let pickRound = null;
let detailTab = null;
let driveChoice = 'watch';
let driveCarId = null;

registerScreen({
  id: 'weekend', title: 'Race weekend', group: 'race', order: 1, icon: 'flag',
  badge: (st) => (st.weekend ? '•' : null),
  render(root, ctx) {
    const { state: st, game, shell } = ctx; if (!st) return;
    const wk = st.weekend ? safe(() => game.weekend(st)) : null;
    const openFit = (fit) => ctx.nav(fit.nav.screen, fit.nav.params || {});   // the car department's Track fit view

    // ------------------------------------------------ no weekend open
    if (!wk) {
      const next = st.calendar.find((c) => c.round > (st.round || 0));
      const last = ((st.results && st.results[st.season]) || []).slice(-1)[0];
      const lastEntry = last ? st.calendar.find((c) => c.round === last.round) : null;
      const plan = next ? PLAN[next.sprint ? 'sprint' : 'standard'].map(([id, off]) => ({ id, date: addDays(next.date, off) })) : [];
      const opens = next ? plan[0].date : null; const days = next ? Math.max(0, dayNum(opens) - dayNum(st.date)) : 0;
      const rain = next && WEATHER && WEATHER.rainChance ? Math.round(WEATHER.rainChance(next.circuit, +String(next.date).slice(5, 7)) * 100) : null;
      const laps = next ? Math.max(5, Math.round(next.laps * Math.min(1, Math.max(0.05, ((st.settings || {}).raceLength || 100) / 100)))) : null;
      root.append(ui.page({ title: 'Race weekend' },
        next ? ui.card({}, h('div.wk-none', h('div.wk-none-map', circuitMap(next.circuit)),
          h('div.stack', h('div', h('div.section-title', `Round ${next.round} of ${st.calendar.length}`), h('h2.wk-none-title', next.name), h('p.muted', `${(circuitById[next.circuit] || {}).name || ''} · ${fmtDate(next.date)}`)),
            fitLine(trackFit(st, next.circuit), { onOpen: openFit }),
            h('p', days > 0 ? `The weekend opens on ${dayOf(opens)} ${fmtDate(opens, { year: false })}, in ${days} ${days === 1 ? 'day' : 'days'}. Continue moves the calendar on to it.` : 'The weekend opens today. Continue to go to it.'),
            h('div.row.row-wrap', ui.btn('Continue', { kind: 'primary', icon: 'fast-forward', onClick: () => shell.continue() }), ui.btn('Calendar', { kind: 'ghost', icon: 'calendar-days', onClick: () => ctx.nav('calendar') })))))
          : ui.empty({ title: 'The season is over', text: 'There are no more races this year.', icon: 'flag', action: ui.btn('Season review', { kind: 'primary', onClick: () => ctx.nav('seasonend') }) }),
        next ? h('div.wk-preview',
          ui.card({ title: 'Sessions', actions: next.sprint ? ui.pill('Sprint weekend', 'info') : null },
            h('ol.wk-plan', plan.map((p) => h('li', h('span.wk-plan-day', h('b', dayOf(p.date).slice(0, 3)), h('small', fmtDate(p.date, { year: false }))),
              h('span.wk-plan-main', h('b', sessionName(p.id)), h('small', about(p.id, st))))))),
          ui.card({ title: 'Circuit' }, h('div.stack', circuitFactsBlock(next.circuit, { laps }),
            rain != null ? ui.bar({ label: `Chance of rain in ${fmtDate(next.date, { year: false }).replace(/^\d+\s*/, '')}`, right: `${rain}%`, value: rain, max: 60, tone: rain >= 25 ? 'info' : null, height: 6 }) : null))) : null,
        last && last.sessions && last.sessions.race ? ui.card({ title: `Last race: ${lastEntry ? lastEntry.name : ''}`, actions: conditionsPill(last.sessions.race) }, resultsTable(last.sessions.race, { limit: 10 })) : null));
      return;
    }

    // ------------------------------------------------ weekend open
    const entry = wk.entry; const circuit = circuitById[entry.circuit] || {};
    if (pickRound !== wk.round) { pickRound = wk.round; pick = null; detailTab = null; driveChoice = 'watch'; driveCarId = null; }
    const ownDrivers = (wk.playerDrivers || []).slice(0, 2);
    if (!driveCarId || !ownDrivers.includes(driveCarId)) driveCarId = ownDrivers[0] || null;
    const driveEnabled = !!(st.settings && st.settings.driveMode) && hasDriveController();
    const sessions = wk.sessions;
    const byId = (id) => sessions.find((s) => s.id === id);
    if (!pick || !byId(pick)) pick = wk.next || 'race';
    let cfgCache = {};
    const cfg = (id) => (id in cfgCache ? cfgCache[id] : (cfgCache[id] = safe(() => game.sessionConfig(st, id))));
    const weatherOf = (id) => { const c = cfg(id); return c ? c.weather || null : null; };
    const mine = (res) => (res ? res.classification.filter((r) => r.teamId === st.teamId).sort((a, b) => a.pos - b.pos) : []);
    let busy = false;
    let savingStrategy = false;
    function keepStrategy(session, driverId, call) {
      if (!game.setSessionStrategy(st, session, driverId, call)) return false;
      delete cfgCache[session];
      // One Apply may edit both cars. Flush the complete pair to the normal career slot
      // immediately, rather than waiting for the autosave debounce or a race result.
      if (!savingStrategy) {
        savingStrategy = true;
        queueMicrotask(async () => {
          savingStrategy = false; ctx.changed();
          if (!shell.hooks.save?.now) return;
          try {
            const r = await shell.hooks.save.now(); shell.refreshSave();
            if (!r.ok) ctx.toast(r.message || 'The strategy could not be saved on this device.', 'warn');
          } catch { ctx.toast('The strategy could not be saved on this device.', 'warn'); }
        });
      }
      return true;
    }

    function after(id, opts = {}) {
      ctx.changed();
      const w = st.weekend ? safe(() => game.weekend(st)) : null;
      pick = opts.stay || !w || !w.next ? id : id; detailTab = 'results'; driveChoice = 'watch';
      if (shell.hooks.save && shell.hooks.save.now) shell.hooks.save.now().then(() => shell.refreshSave(), () => {});
      ctx.refresh();
    }
    // A simulated session can take a few seconds on a phone: say what is running and let the page paint before the work starts.
    let veil = null;
    const working = (id) => {
      if (!id) { if (veil) { veil.remove(); veil = null; } return; }
      const label = `Simulating ${sessionName(id).toLowerCase()}`;
      if (!veil) { veil = h('div.wk-veil', { role: 'status', 'aria-live': 'polite' }, h('div.wk-veil-box', h('i.wk-spin'), h('b', label), h('small', wk.entry.name))); document.body.append(veil); }
      else veil.querySelector('b').textContent = label;
    };
    const paint = () => new Promise((r) => { let done = false; const go = () => { if (!done) { done = true; r(); } }; requestAnimationFrame(() => requestAnimationFrame(go)); setTimeout(go, 120); });
    async function sim(id) {
      if (busy) return; busy = true;
      working(id); await paint();
      try { const r = game.simSession(st, id); if (!r) ctx.toast('That session could not be simulated.', 'neg'); else summaryToast(id, r); }
      catch (e) { console.error(e); ctx.toast(`${sessionName(id)} could not be simulated: ${e.message}`, 'neg'); }
      working(null); busy = false; after(id);
    }
    async function play(id) {
      if (busy || !canPlay()) return; busy = true;
      let result = null;
      try {
        const config = game.sessionConfig(st, id);
        result = await shell.withSession((container) => LIVE.runSession({ ...config, container,
          settings: { ...config.settings, sound: st.settings.sound !== false },   // sound switched off in one session stays off in the next
          onSetting: (key, value) => { if ((key === 'quality' || key === 'sound') && st.settings[key] !== value) { st.settings[key] = value; ctx.changed(); } },
          onStrategy: (driverId, call) => keepStrategy(id, driverId, call),
          save: async () => { const r = await shell.hooks.save.now(); shell.refreshSave(); return { ok: !!r.ok, text: r.ok ? 'Saved' : r.message }; } }));
      } catch (e) { console.error('[weekend] live session failed', e); ctx.toast(`The live session stopped: ${e.message}. You can simulate it instead.`, 'neg'); }
      busy = false;
      if (!result || result.completed === false) { ctx.toast(`${sessionName(id)} was left before the end. ${st.weekend?.plans?.[id] ? 'Starting plans kept. No result recorded.' : 'No result recorded.'}`, 'warn'); ctx.refresh(); return; }
      const r = safe(() => game.applyResult(st, id, result), { ok: false, reason: 'The result could not be recorded.' });
      if (r && r.ok === false) { ctx.toast(r.reason || 'The result could not be recorded.', 'neg'); ctx.refresh(); return; }
      summaryToast(id, result); after(id);
    }
    async function drive(id, drvId) {
      if (busy) return; busy = true;
      let result = null;
      try {
        const config = game.sessionConfig(st, id);
        result = await shell.withSession((container) => LIVE.runDriveSession({ ...config, container, driverId: drvId,
          settings: { ...config.settings, sound: st.settings.sound !== false },
          onSetting: (key, value) => { if ((key === 'quality' || key === 'sound') && st.settings[key] !== value) { st.settings[key] = value; ctx.changed(); } },
          save: async () => { const r = await shell.hooks.save.now(); shell.refreshSave(); return { ok: !!r.ok, text: r.ok ? 'Saved' : r.message }; } }));
      } catch (e) { console.error('[weekend] drive session failed', e); ctx.toast(`The drive session stopped: ${e.message}. You can watch or simulate it instead.`, 'neg'); }
      busy = false;
      if (!result || result.completed === false) { ctx.toast(`${sessionName(id)} was left before the end. Nothing was recorded.`, 'warn'); ctx.refresh(); return; }
      const r = safe(() => game.applyResult(st, id, result), { ok: false, reason: 'The result could not be recorded.' });
      if (r && r.ok === false) { ctx.toast(r.reason || 'The result could not be recorded.', 'neg'); ctx.refresh(); return; }
      summaryToast(id, result); after(id);
    }
    function summaryToast(id, r) {
      const own = mine(r); if (!own.length) return;
      const txt = own.map((x) => `${driverInfo(x.driverId).last} ${x.status && x.status !== 'FIN' && (r.type === 'race' || r.type === 'sprint') ? 'retired' : 'P' + x.pos}`).join(', ');
      // practice: what each car reached on the three bars, and the staff line recorded with it
      const found = r.type === 'practice' ? own.map((x) => practiceFound(st, r, x.driverId)).filter(Boolean) : [];
      if (found.length) { ctx.toast(`${sessionName(id)}: ${txt}.`, 'info', { ms: 8000, sub: found.flatMap((f) => [`${driverInfo(f.driverId).last}: ${f.text}`, [f.startText, f.why].filter(Boolean).join(': ') || null]) }); return; }
      ctx.toast(`${sessionName(id)}: ${txt}.`, own[0].pos <= 3 && own[0].status === 'FIN' ? 'pos' : 'info');
    }
    async function simRest() {
      if (busy) return; busy = true;
      try {
        if (game.simRestOfWeekendAsync) await game.simRestOfWeekendAsync(st, { onSession: (id, what) => { if (what === 'start') working(id); } });
        else { const first = st.weekend.sessions.find((x) => x.status !== 'done'); working(first ? first.id : 'race'); await paint(); game.simRestOfWeekend(st); }
      } catch (e) { console.error(e); ctx.toast(`The weekend could not be simulated: ${e.message}`, 'neg'); }
      working(null); busy = false;
      const r = st.weekend && st.weekend.sessions.find((s) => s.id === 'race'); if (r && r.result) summaryToast('race', r.result);
      after('race');
    }
    async function finish() {
      if (busy) return; busy = true;
      const r = safe(() => game.finishWeekend(st), { ok: false });
      busy = false;
      if (!r || r.ok === false) { ctx.toast((r && r.reason) || 'The weekend is not finished yet.', 'warn'); return; }
      ctx.changed(); pick = null;
      if (shell.hooks.save && shell.hooks.save.now) shell.hooks.save.now().then(() => shell.refreshSave(), () => {});
      if (r.seasonOver) { ctx.toast(`That was the last race of ${st.season}.`, 'info'); await shell.continue(); }
      else { ctx.toast(`${shortGp(entry.name)} is in the books.`, 'pos'); ctx.nav('hub'); }
    }

    // ---------------- session list
    function sessionRow(s) {
      const done = s.status === 'done', ready = s.status === 'ready'; const res = s.result; const own = mine(res);
      const top = res && res.classification[0];
      const w = done ? null : weatherOf(s.id); const risk = rainRisk(w);
      const showDrive = ready && driveEnabled && DRIVABLE.has(s.type) && LIVE && typeof LIVE.runDriveSession === 'function';
      const wantDrive = showDrive && driveChoice === 'drive';
      const scfg = showDrive ? cfg(s.id) : null;
      const sessionDrivers = (scfg && Array.isArray(scfg.playerDrivers) && scfg.playerDrivers.length) ? scfg.playerDrivers : ownDrivers;
      const activeCarId = sessionDrivers.includes(driveCarId) ? driveCarId : sessionDrivers[0];
      return h('li.wk-ses', { class: [s.status, pick === s.id && 'on'], dataset: { session: s.id } },
        h('button.wk-ses-main', { type: 'button', onClick: () => { pick = s.id; detailTab = null; draw(); if (window.innerWidth <= 860) detailBox.scrollIntoView({ behavior: 'smooth', block: 'start' }); } },
          h('span.wk-ses-state', ui.icon(done ? 'circle-check' : ready ? 'play' : 'lock', { size: 18 })),
          h('span.wk-ses-name', h('b', s.label), h('small', `${dayOf(s.date)} ${fmtDate(s.date, { year: false })}`)),
          done
            ? h('span.wk-ses-res', top ? h('span.wk-ses-top', ui.icon(s.type === 'race' || s.type === 'sprint' ? 'trophy' : 'timer', { size: 13 }), driverInfo(top.driverId).last) : null,
              h('span.wk-ses-own', own.map((r) => h('span.cal-own-pos', { class: r.status !== 'FIN' && (s.type === 'race' || s.type === 'sprint') ? 'out' : r.pos <= 3 ? 'podium' : r.points ? 'pts' : null }, r.status !== 'FIN' && (s.type === 'race' || s.type === 'sprint') ? 'RET' : `P${r.pos}`))))
            : h('span.wk-ses-fc', ui.pill(risk.label, risk.tone, { icon: 'cloud', title: risk.summary }))),
        showDrive ? h('div.stack-sm', { style: { padding: '0 14px 10px' }, dataset: { driveChoice: '1' } },
          ui.segmented({ label: 'Session mode', block: true, value: driveChoice, options: [{ value: 'watch', label: 'Watch' }, { value: 'drive', label: 'Drive' }], onChange: (v) => { driveChoice = v; draw(); } }),
          wantDrive && sessionDrivers.length ? ui.segmented({ label: 'Car', block: true, value: activeCarId, options: sessionDrivers.map((id) => ({ value: id, label: driverInfo(id).last || id })), onChange: (v) => { driveCarId = v; draw(); } }) : null) : null,
        ready && (s.type === 'race' || s.type === 'sprint') && !wantDrive ? h('div.wk-ses-actions.wk-strategy-jump',
          ui.btn('Race strategy', { size: 'sm', onClick: () => { pick = s.id; detailTab = 'strategy'; draw(); if (window.innerWidth <= 860) detailBox.scrollIntoView({ block: 'start' }); } })) : null,
        ready ? h('div.wk-ses-actions',
          wantDrive
            ? ui.btn('Drive', { kind: 'primary', icon: 'play', onClick: () => drive(s.id, activeCarId) })
            : (canPlay() ? ui.btn(showDrive ? 'Watch' : 'Play', { kind: 'primary', icon: 'play', onClick: () => play(s.id) }) : null),
          ui.btn(canPlay() ? 'Sim' : 'Simulate', { kind: canPlay() ? 'secondary' : 'primary', icon: 'fast-forward', onClick: () => sim(s.id) })) : null);
    }

    // ---------------- detail: briefing or results of the picked session
    function teamPlans(s, c) {
      const preview = safe(() => LIVE.gridPreview(c)); if (!preview) return null;
      const refresh = () => { pick = s.id; detailTab = 'strategy'; mount(detailBox, detail()); };
      const onStrategy = (id, call) => keepStrategy(s.id, id, call);
      const snap = preview.snapshot;
      const cars = c.playerDrivers.map(id => snap.cars.find(car => car.driverId === id)).filter(Boolean);
      return h('div.stack.wk-driver-plans',
        h('div.wk-opts', cars.map(car => {
          const id = car.driverId, driver = driverInfo(id).last, saved = !!c.plans?.[id];
          const plan = car.plan; let end = 0;
          const edit = ui.btn(saved ? 'Edit plan' : 'Set strategy', { kind: 'primary', size: 'sm', cls: 'wk-edit-plan',
            onClick: () => preview.edit(id, { onStrategy, onClose: refresh, toast: text => ctx.toast(text, 'info') }) });
          edit.setAttribute('aria-label', (saved ? 'Edit plan for ' : 'Set strategy for ') + driver);
          const handoff = ui.btn(car.auto ? 'Take control' : 'Give to AI', { size: 'sm', cls: 'wk-plan-auto',
            onClick: () => { if (onStrategy(id, { auto: !car.auto })) refresh(); } });
          handoff.setAttribute('aria-label', (car.auto ? 'Take control of ' : 'Give AI control of ') + driver);
          handoff.setAttribute('aria-pressed', String(car.auto));
          return h('section.wk-opt', { dataset: { driver: id, saved: String(saved) }, 'aria-label': driver + ' strategy' },
            h('div.wk-opt-head', h('b', driver), ui.pill(car.auto ? 'AI engineer' : saved ? 'Your plan' : 'Default plan', car.auto ? 'info' : saved ? 'pos' : 'neutral')),
            h('div.wk-team-stints', plan.map((stint, i) => {
              end += stint.laps;
              return h('span', { title: STRAT.compoundName(stint.compound) + ': ' + stint.laps + ' laps' },
                ui.tyre(stint.compound, { size: 22 }), i === plan.length - 1 ? 'Flag' : 'L' + end);
            })),
            h('div.wk-stints', plan.map(x => h('i', { class: 'c-' + x.compound, style: { flexGrow: x.laps } }))),
            h('small.muted', car.auto ? 'AI adjusts pace, energy and stops.' : (car.pace[0].toUpperCase() + car.pace.slice(1)) + ' pace · ' + (plan.length === 1 ? 'No stop' : (plan.length - 1) + (plan.length === 2 ? ' stop' : ' stops'))),
            h('div.wk-plan-actions', edit, handoff));
        })),
        h('p.muted.wk-small', 'Watch and Sim start on your chosen tyres. The AI can adapt a delegated plan as the race changes.'));
    }
    function strategyBlock(s) {
      const c = cfg(s.id); if (!STRAT || !c) return null;
      const strat = safe(() => STRAT.buildRaceStrategy(entry.circuit, c.laps, { sprint: s.type === 'sprint' })); if (!strat) return null;
      const sum = safe(() => STRAT.dataSummary(strat), {}) || {};
      const opts = (strat.options || []).filter(o => s.type === 'sprint' || !o.noStop).slice(0, 4);
      const risk = rainRisk(c.weather);
      return h('div.stack.stack-lg',
        teamPlans(s, c),
        h('h4.section-title', 'Dry race options'),
        h('div.wk-opts', opts.map((o) => h('div.wk-opt', { class: o.recommended && 'rec' },
          h('div.wk-opt-head', h('span.tyres', o.seq.map((t) => ui.tyre(t, { size: 26 }))), o.recommended ? ui.pill('Recommended', 'pos') : h('span.num.muted', o.delta ? `${o.delta > 0 ? '+' : ''}${o.delta.toFixed(1)}s` : '')),
          h('b', o.name), h('p', o.plan || (o.noStop ? 'No stop needed at this distance.' : '')), o.why ? h('p.muted', o.why) : null,
          h('div.wk-stints', o.stints.map((x) => h('i', { class: `c-${x.compound}`, style: { flexGrow: x.laps }, title: `${STRAT.compoundName(x.compound)}: laps ${x.from} to ${x.to}` }))),
          o.real ? h('small.muted', o.real) : null))),
        ui.grid({ cols: 2 },
          h('div.stack',
            h('h4.section-title', 'Rain risk'),
            ui.bar({ value: risk.pct, max: 100, label: risk.summary, right: `${risk.pct}%`, tone: risk.tone === 'neutral' ? null : risk.tone, height: 8 }),
            h('p.muted', risk.pct < 8 ? 'A dry race is expected. Slicks throughout.'
              : risk.pct < 35 ? 'Probably dry. Keep an eye on the radar: a shower would open a free switch to Intermediates and remove the two-compound rule.'
                : 'Rain is likely during the race. Intermediates when the track is damp, full Wets in heavy rain. Timing the switch matters more than the dry plan.')),
          h('div.stack',
            h('h4.section-title', 'Race data'),
            ui.kv([
              sum.pitLoss ? ['Pit stop loss', `${sum.pitLoss.seconds}s`] : null,
              sum.undercut ? ['Undercut', sum.undercut.level] : null,
              sum.safetyCar ? ['Safety car risk', sum.safetyCar.level] : null,
              sum.compounds ? ['Compounds', sum.compounds.map((x) => `${x.name} ${x.pirelli}`).join(', ')] : null,
              ['Distance', `${c.laps} laps${strat.realLaps && strat.realLaps !== c.laps ? ` of the real ${strat.realLaps}` : ''}`],
            ].filter(Boolean), { dense: true }))),
        sum.tyres || sum.summary ? h('div.wk-notes', sum.summary ? h('p', sum.summary) : null, sum.tyres ? h('p.muted', sum.tyres) : null, sum.undercut && sum.undercut.note ? h('p.muted', sum.undercut.note) : null) : null);
    }
    function eventsBlock(res) {
      const ev = (res.events || []).filter((e) => ['sc', 'vsc', 'retire', 'red', 'rain', 'weather', 'penalty'].includes(e.type)).slice(0, 14); if (!ev.length) return null;
      return h('div.stack-sm.stack', h('h4.section-title', 'Race control'), ui.timeline(ev.map((e) => ({ title: `${e.driverId ? driverInfo(e.driverId).name + ': ' : ''}${e.text}`, date: e.lap ? `Lap ${e.lap}` : null, tone: e.type === 'retire' ? 'neg' : e.type === 'sc' || e.type === 'vsc' ? 'warn' : 'info' }))));
    }
    // practice: the bars each of his cars reached, with the reason from the staff when the result recorded one
    function prepBlock(res) {
      const block = practiceBlock(st, res, mine(res).map((r) => r.driverId).sort((a, b) => (wk.playerDrivers || []).indexOf(a) - (wk.playerDrivers || []).indexOf(b))); if (!block) return null;
      return h('div.stack-sm.stack', h('h4.section-title', 'What practice gave your cars'), block, h('p.muted.wk-small', `Setup, track knowledge and tyre data carry into qualifying and the race.${block.dataset.starts ? ' The darker part of each bar is where the car started.' : ''}`));
    }
    function detail() {
      const s = byId(pick); const done = s.status === 'done'; const res = s.result; const isRace = s.type === 'race' || s.type === 'sprint';
      const c = cfg(s.id); const w = weatherOf(s.id);
      const gridOrder = isRace ? (done && res ? res.classification.slice().sort((a, b) => (a.grid || 99) - (b.grid || 99)).map((r) => r.driverId) : c && c.grid) : null;
      const tabs = [];
      if (done && res) tabs.push({ id: 'results', label: 'Results', render: () => h('div.stack.stack-lg',
        h('div.row.row-wrap', conditionsPill(res), res.fastestLap && res.fastestLap.time ? ui.pill(`Fastest lap ${driverInfo(res.fastestLap.driverId).code} ${fmtLap(res.fastestLap.time)}`, 'neutral', { icon: 'timer' }) : null,
          res.safetyCars ? ui.pill(`${res.safetyCars} safety car${res.safetyCars === 1 ? '' : 's'}`, 'warn') : null, res.simulated ? ui.pill('Simulated', 'neutral') : null),
        s.type === 'practice' ? prepBlock(res) : null,
        resultsTable(res), isRace ? eventsBlock(res) : null) });
      if (!done) tabs.push({ id: 'brief', label: 'Briefing', render: () => h('div.stack.stack-lg',
        h('p.wk-about', about(s.type, st)),
        h('div.wk-brief', h('div.wk-brief-map', circuitMap(entry.circuit, { sectors: true })), h('div.stack', circuitFactsBlock(entry.circuit, { laps: safe(() => game.sessionConfig(st, 'race').laps, null) }))),
        h('div.stack-sm.stack', h('h4.section-title', 'Forecast'), forecastStrip(w))) });
      if (isRace && !done) tabs.push({ id: 'strategy', label: 'Strategy', render: () => strategyBlock(s) || ui.empty({ title: 'No strategy data for this race.' }) });
      if (isRace && gridOrder && gridOrder.length) tabs.push({ id: 'grid', label: 'Starting grid', render: () => gridView(gridOrder) });
      if (isRace && !done && !(gridOrder && gridOrder.length)) tabs.push({ id: 'grid', label: 'Starting grid', render: () => ui.empty({ title: 'The grid is not set yet', text: `${s.type === 'sprint' ? 'Sprint qualifying' : 'Qualifying'} decides it.`, icon: 'list-ordered' }) });
      const active = tabs.some((t) => t.id === detailTab) ? detailTab : tabs[0].id;
      return ui.card({ title: s.label, sub: [h('span', { style: { whiteSpace: 'nowrap' } }, `${dayOf(s.date)} ${fmtDate(s.date, { year: false })}`), isRace && c ? h('span', { style: { whiteSpace: 'nowrap' } }, ` · ${c.laps} laps`) : null],
        actions: s.status === 'ready' ? ui.pill('Next up', 'pos', { icon: 'play' })   // Play and Sim live on the session row; one pair is enough
          : s.status === 'locked' ? ui.pill('After ' + sessionName((sessions[sessions.indexOf(s) - 1] || {}).id), 'neutral', { icon: 'lock' }) : null },
        ui.tabs({ tabs, active, onChange: (id) => { detailTab = id; } }));
    }

    // ---------------- the weather of the weekend: as the season drew it, or the player's choice for every session still to run
    const PICKS = (WEATHER && WEATHER.WEATHER_PICKS) || [];
    const canPickWeather = PICKS.length > 1 && typeof game.setWeekendWeather === 'function' && !!(st.weekend && st.weekend.weather);
    function weatherBlock() {
      if (!canPickWeather || !sessions.some((s) => s.status !== 'done')) return null;
      const cur = game.weekendWeatherPick(st), info = PICKS.find((p) => p.id === cur) || PICKS[0];
      return h('div.wk-weather.stack-sm.stack', { dataset: { weatherPick: cur } },
        ui.select({ label: 'Weather this weekend', value: cur, options: PICKS.map((p) => ({ value: p.id, label: p.label })), hint: info.text,
          onChange: (v) => {
            const r = game.setWeekendWeather(st, v);
            if (!r || r.ok === false) { ctx.toast((r && r.reason) || 'The weather could not be changed.', 'warn'); return; }
            cfgCache = {}; ctx.changed(); draw();
            if (shell.hooks.save && shell.hooks.save.now) shell.hooks.save.now().then(() => shell.refreshSave(), () => {});
          } }));
    }
    const listBox = h('ol.wk-list'); const detailBox = h('div.wk-detail'); const weatherBox = h('div.wk-weather-box');
    function draw() { mount(weatherBox, weatherBlock()); mount(listBox, sessions.map(sessionRow)); mount(detailBox, detail()); }
    const left = sessions.filter((s) => s.status !== 'done').length;
    const drivers = (wk.playerDrivers || []).map((id) => driverInfo(id).last).join(' and ');
    root.append(ui.page({ kicker: [ui.flag(entry.cc, { size: 13 }), ` Round ${entry.round} of ${st.calendar.length}`, entry.sprint ? ' · Sprint weekend' : ''], title: entry.name,
      sub: `${circuit.name || ''} · ${fmtDate(sessions[0].date, { year: false })} to ${fmtDate(entry.date)}`, wide: true,
      actions: wk.allDone ? [ui.btn('Finish the weekend', { kind: 'primary', size: 'lg', iconRight: 'arrow-right', onClick: finish })]
        : [left > 1 ? ui.btn('Sim the rest of the weekend', { kind: 'ghost', icon: 'skip-forward', onClick: async () => { if (await ctx.ask({ title: 'Simulate the rest of the weekend', text: `${left} sessions are still to run. Your race engineers will run ${drivers} through all of them.`, yes: 'Simulate', no: 'Cancel' })) simRest(); } }) : null].filter(Boolean) },
      h('div.wk', h('div.wk-left', wk.rookieNote ? ui.note(wk.rookieNote, 'info') : null, fitLine(trackFit(st, entry.circuit), { onOpen: openFit }), weatherBox, listBox, wk.allDone ? ui.note('Every session has been run. Finish the weekend to bank the points, pay the bonuses and move on.', 'info') : null), detailBox)));
    draw();
  },
});
