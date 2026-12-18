// Calendar (fm_shell_builder): the 2026 rounds with circuit, date, format and what happened there.
import { retryImport } from '../../retry-import.js';
import { h, ui, registerScreen, fmtDate, daysBetween, driverInfo, teamInfo, ordinal } from '../kit.js';
import { circuitMap, circuitFactsBlock, resultsTable, conditionsPill, shortGp, safe, roundNote, trackFits, fitChip, fitLine } from '../parts.js';
import { circuitById } from '../../circuits/index.js';

let WEATHER = null; try { WEATHER = await retryImport('../../race/weather.js', import.meta.url); } catch (e) { WEATHER = null; }
const month = (iso) => +String(iso).slice(5, 7);
const rainPct = (entry) => (WEATHER && WEATHER.rainChance ? Math.round(WEATHER.rainChance(entry.circuit, month(entry.date)) * 100) : null);
const lapsFor = (st, entry) => Math.max(5, Math.round(entry.laps * Math.min(1, Math.max(0.05, (st.settings.raceLength || 100) / 100))));

registerScreen({
  id: 'calendar', title: 'Calendar', group: 'race', order: 2, icon: 'calendar-days',
  render(root, ctx) {
    const { state: st, game } = ctx; if (!st) return;
    const results = (st.results && st.results[st.season]) || [];
    const recOf = (round) => results.find((r) => r.round === round) || null;
    const nextRound = st.weekend ? st.weekend.round : (st.calendar.find((c) => c.round > (st.round || 0)) || {}).round;
    const fits = trackFits(st); const hasFits = Object.keys(fits).length > 0;   // how each circuit suits the car (car department, estimate)
    const own = (rec) => { const race = rec && rec.sessions && rec.sessions.race; return race ? race.classification.filter((r) => r.teamId === st.teamId).sort((a, b) => a.pos - b.pos) : []; };

    function detail(entry) {
      const rec = recOf(entry.round); const race = rec && rec.sessions.race; const quali = rec && rec.sessions.quali; const sprint = rec && rec.sessions.sprint;
      const c = circuitById[entry.circuit] || {}; const rain = rainPct(entry);
      const tabs = []; let close = null;
      const fit = fitLine(fits[entry.circuit], { onOpen: (x) => { if (close) close(); ctx.nav(x.nav.screen, x.nav.params || {}); } });
      if (race) tabs.push({ id: 'race', label: 'Race', render: () => h('div.stack', h('div.row', conditionsPill(race)), resultsTable(race, { maxHeight: 420 })) });
      if (sprint) tabs.push({ id: 'sprint', label: 'Sprint', render: () => h('div.stack', h('div.row', conditionsPill(sprint)), resultsTable(sprint, { maxHeight: 420 })) });
      if (quali) tabs.push({ id: 'quali', label: 'Qualifying', render: () => h('div.stack', h('div.row', conditionsPill(quali)), resultsTable(quali, { maxHeight: 420 })) });
      tabs.push({ id: 'circuit', label: 'Circuit', render: () => h('div.cal-circuit', h('div.cal-circuit-map', circuitMap(entry.circuit, { sectors: true })),
        h('div.stack', fit, circuitFactsBlock(entry.circuit, { laps: lapsFor(st, entry) }),
          rain != null ? ui.bar({ label: `Chance of rain in ${fmtDate(entry.date, { year: false }).replace(/^\d+\s*/, '')}`, right: `${rain}%`, value: rain, max: 60, tone: rain >= 25 ? 'info' : null, height: 6 }) : null,
          entry.sprint ? ui.note('Sprint weekend: one practice session, sprint qualifying and a sprint before qualifying and the race.', 'info') : null)) });
      close = ctx.modal({ kicker: `Round ${entry.round} · ${fmtDate(entry.date)}`, title: entry.name, wide: true, body: h('div.stack', roundNote(entry) ? ui.note(`A real change to the 2026 calendar. ${roundNote(entry)}`, 'info') : null, ui.tabs({ tabs, active: tabs[0].id })),
        actions: [st.weekend && st.weekend.round === entry.round ? { label: 'Go to the weekend', kind: 'primary', onClick: () => ctx.nav('weekend') } : null, { label: 'Close', kind: 'ghost' }].filter(Boolean) });
    }

    const rows = st.calendar.map((entry) => {
      const rec = recOf(entry.round); const race = rec && rec.sessions && rec.sessions.race; const isNext = entry.round === nextRound; const mine = own(rec);
      const win = race ? race.classification[0] : null; const c = circuitById[entry.circuit] || {};
      const days = daysBetween(st.date, entry.date);
      return h('li', h('button.cal-row', { type: 'button', class: [race && 'done', isNext && 'next'], onClick: () => detail(entry), dataset: { round: entry.round } },
        h('span.cal-round.num', String(entry.round).padStart(2, '0')),
        h('span.cal-map', circuitMap(entry.circuit)),
        h('span.cal-name', h('b', ui.flag(entry.cc, { size: 13 }), h('span', shortGp(entry.name))), h('small', c.name || '')),
        h('span.cal-date', h('b.num', fmtDate(entry.date, { year: false })), fitChip(fits[entry.circuit]), entry.sprint ? ui.pill('Sprint', 'info') : null),
        h('span.cal-res',
          win ? [h('span.cal-win', ui.icon('trophy', { size: 14 }), ui.driver(win.driverId, { photo: false, sub: teamInfo(win.teamId).short })),
            h('span.cal-own', mine.map((r) => h('span.cal-own-pos', { class: r.status !== 'FIN' ? 'out' : r.pos <= 3 ? 'podium' : r.points ? 'pts' : null, title: driverInfo(r.driverId).name }, r.status !== 'FIN' ? 'RET' : `P${r.pos}`)))]
            : isNext ? ui.pill(st.weekend ? 'This weekend' : days <= 0 ? 'Now' : `In ${days} days`, 'pos')
              : (() => { const p = rainPct(entry); return p != null && p >= 20 ? h('span.cal-rain', ui.icon('cloud', { size: 14 }), `${p}% rain`) : null; })()),
        ui.icon('chevron-right', { size: 16 })));
    });
    const done = results.filter((r) => r.sessions && r.sessions.race).length;
    root.append(ui.page({ kicker: `${st.season} season`, title: 'Calendar', sub: `${st.calendar.length} rounds, ${st.calendar.filter((c) => c.sprint).length} with a sprint. ${done ? `${done} run so far.` : 'Round 1 is next.'}${hasFits ? ' Strong, Level and Weak say how each circuit suits your car, as an estimate.' : ''}` },
      h('ol.cal', rows),
      st.calendar.filter((c) => roundNote(c)).map((c) => h('p.muted.cal-foot', h('b', `Round ${c.round}, ${c.name}. `), `${st.season === 2026 ? 'This is the real 2026 calendar.' : 'The calendar follows the real 2026 season.'} ${roundNote(c)}`))));
    const el = root.querySelector('.cal-row.next'); if (el && nextRound > 6) requestAnimationFrame(() => el.scrollIntoView({ block: 'center' }));
  },
});
