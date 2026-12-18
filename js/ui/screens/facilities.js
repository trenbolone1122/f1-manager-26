// Facilities (fm_car_dept): one card per site with its level, condition, what it does for the team and the work that can be ordered.
import { h, ui, registerScreen, fmtMoney, fmtDate, teamInfo, ordinal } from '../kit.js';
import * as C from '../../mgr/car.js';
import * as S from '../../mgr/services.js';

const CSS = `
.facilities-root { display: flex; flex-direction: column; gap: var(--s-4); min-width: 0; }
.facilities-nw { white-space: nowrap; }
.facilities-stats { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-4) var(--s-5); }
.facilities-stats .stat-value { white-space: nowrap; }
@container content (min-width: 680px) { .facilities-stats { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
html[data-short] .facilities-statcard .facilities-stats { gap: 8px 16px; } html[data-short] .facilities-statcard .facilities-stats .stat-value { font-size: 22px; }
html[data-short] .facilities-statcard .facilities-stats .stat-label { font-size: 11px; letter-spacing: 0.06em; white-space: nowrap; } html[data-short] .facilities-statcard .facilities-stats .stat-sub { display: none; }
html[data-short] .facilities-card .photo { max-height: max(120px, 38dvh); }
html[data-short] .facilities-statcard .card-body { padding-top: 10px; padding-bottom: 10px; }
@container content (min-width: 440px) { html[data-short] .facilities-statcard .facilities-stats { grid-template-columns: repeat(4, auto); justify-content: space-between; } }
.facilities-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr)); gap: var(--s-4); align-items: stretch; }
.facilities-card { overflow: hidden; container-type: inline-size; }
.facilities-card .photo { border-radius: 0; max-height: max(128px, 48dvh); }
.facilities-card .photo::after { content: ''; position: absolute; inset: 40% 0 0 0; background: linear-gradient(180deg, transparent, rgba(11, 11, 15, 0.92)); pointer-events: none; }
.facilities-head { position: absolute; left: 16px; right: 16px; bottom: 12px; z-index: 1; display: flex; align-items: flex-end; justify-content: space-between; gap: 6px 12px; flex-wrap: wrap; }
.facilities-head h2 { font-family: var(--font-display); font-size: 24px; font-weight: 700; letter-spacing: 0.03em; text-transform: uppercase; line-height: 1; color: #fff; text-shadow: 0 1px 8px rgba(0, 0, 0, 0.6); }
.facilities-top { position: relative; }
.facilities-level { display: flex; flex-direction: column; align-items: flex-end; gap: 5px; flex: none; margin-left: auto; }
.facilities-level span { white-space: nowrap; font-family: var(--font-display); font-size: 12px; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase; color: #fff; text-shadow: 0 1px 6px rgba(0, 0, 0, 0.7); }
.facilities-pips { display: flex; gap: 3px; }
.facilities-pips i { width: 18px; height: 6px; border-radius: 1px; background: rgba(255, 255, 255, 0.28); }
.facilities-pips i.on { background: #fff; } .facilities-pips i.build { background: var(--c-warn); }
.facilities-body { display: flex; flex-direction: column; gap: 12px; padding: 14px 16px 16px; flex: 1 1 auto; }
.facilities-blurb { font-size: 13px; line-height: 1.4; color: var(--c-muted); }
.facilities-effects { display: flex; flex-direction: column; }
.facilities-effect { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 0 12px; padding: 6px 0; border-top: 1px solid var(--c-line); font-size: 14px; color: var(--c-text-2); }
.facilities-effect strong { font-family: var(--num); font-size: 16px; color: #fff; font-variant-numeric: tabular-nums; }
.facilities-effect small { font-size: 12px; color: var(--c-muted); margin-left: 8px; }
.facilities-effect > span { white-space: nowrap; } .facilities-effect > span:last-child { margin-left: auto; }
.facilities-foot { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 136px), 1fr)); gap: 8px; margin-top: auto; }
.facilities-foot .btn, .facilities-foot .has-tip { width: 100%; }
.facilities-foot .btn { padding-inline: 10px; }
@container (max-width: 340px) { .facilities-head h2 { font-size: 22px; } }
@container (max-width: 310px) { .facilities-head h2 { font-size: 20px; } }
@container (max-width: 372px) { .facilities-foot .btn svg { display: none; } }
.facilities-meta { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 10px; font-size: 12px; color: var(--c-muted); } .facilities-meta span { white-space: nowrap; }
.facilities-work-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 12px; }
.facilities-work { background: var(--c-panel-2); border: 1px solid var(--c-line); border-radius: 6px; padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; font-size: 13px; color: var(--c-text-2); }
.facilities-work b { color: #fff; }
.facilities-card.is-focus { border-color: var(--team-r); box-shadow: 0 0 0 1px var(--team-r); }
.facilities-changes { display: grid; grid-template-columns: minmax(0, 1fr) max-content max-content max-content; gap: 6px 12px; align-items: baseline; font-size: 14px; }
.facilities-change { display: contents; }
.facilities-change strong { font-family: var(--num); font-size: 16px; font-variant-numeric: tabular-nums; white-space: nowrap; text-align: right; }
.facilities-change span.arrow { color: var(--c-muted); }
`;
function style() { if (!document.getElementById('facilities-style')) document.head.append(h('style', { id: 'facilities-style' }, CSS)); }
const dy = (n) => `${n} ${n === 1 ? 'day' : 'days'}`;
const pct = (m) => { const v = Math.round((m - 1) * 1000) / 10; return `${v > 0 ? '+' : ''}${Number.isInteger(v) ? v : v.toFixed(1)}%`; };

registerScreen({
  id: 'facilities', title: 'Facilities', group: 'car', order: 2, icon: 'factory',
  badge: (state) => { try { return Object.values(state.teams[state.teamId].facilities).filter((f) => f.condition < 60 && !f.project).length || null; } catch (e) { return null; } },
  render(root, ctx) {
    style();
    const st = ctx.state; if (!st) return;
    const id = st.teamId; const team = teamInfo(id);
    let list; try { list = C.facilityList(st, id); } catch (e) { list = null; }
    if (!list) { root.append(ui.page({ title: 'Facilities' }, ui.empty({ title: 'No facilities on record.', icon: 'factory' }))); return; }
    const done = () => { ctx.changed(); ctx.refresh(); };
    const when = (iso) => fmtDate(iso, { short: String(iso).slice(0, 4) === String(st.date).slice(0, 4) });      // the year shows when it is not this one
    const focus = ctx.params && ctx.params.id;

    function order(f, kind) {
      const q = kind === 'upgrade' ? f.upgrade : f.refurbish; const up = kind === 'upgrade';
      const body = h('div.stack',
        h('div.facilities-stats',
          ui.stat({ label: 'Cost', value: fmtMoney(q.cost), sub: q.capped ? `${fmtMoney(q.capped)} counts against the cost cap` : 'Outside the cost cap', size: 'sm' }),
          ui.stat({ label: 'Work takes', value: dy(q.days), sub: `Done ${when(S.addDays(st.date, q.days))}`, size: 'sm' })),
        up ? ui.section(`Level ${f.level} to level ${q.toLevel}`, h('div.facilities-changes', f.effects.map((e) => h('div.facilities-change', h('span', e.label), h('strong', pct(e.atLevel)), h('span.arrow', 'to'), h('strong.tone-pos', pct(e.next))))))
          : ui.section('Condition', h('div.facilities-changes', h('div.facilities-change', h('span', 'After the work'), h('strong', `${f.condition}%`), h('span.arrow', 'to'), h('strong.tone-pos', '100%')))),
        up && q.upkeep ? h('p.muted', `Running a level ${q.toLevel} site costs about ${fmtMoney(q.upkeep)} a year, inside the factory overheads.`) : null,
        up ? h('p.muted', 'The site keeps working at its current level while the builders are in.') : h('p.muted', 'A worn site works below its level. Refurbishing restores the full effect.'),
        q.ok ? null : ui.note(q.reason, 'neg'));
      ctx.modal({ kicker: f.name, title: up ? `Upgrade to level ${q.toLevel}` : 'Refurbish', body, actions: [
        { label: 'Not now', kind: 'ghost' },
        { label: q.ok ? `Start work for ${fmtMoney(q.cost)}` : 'Cannot start', kind: 'primary', disabled: !q.ok, title: q.ok ? null : q.reason, onClick: () => {
          const r = C.startFacilityProject(st, id, f.id, kind);
          ctx.toast(r.ok ? `${f.name}: work has started.` : r.reason || 'The work could not start.', r.ok ? 'pos' : 'neg'); done();
        } }] });
    }
    async function cancel(f) {
      const p = f.project; const back = Math.round((p.cost * 0.6 * (p.left / p.days)) / 1e4) * 1e4;
      const yes = await ctx.ask({ title: `Stop the work on the ${f.name.toLowerCase()}`, text: `About ${fmtMoney(back)} comes back. The contractors keep the rest.`, yes: 'Stop the work', no: 'Carry on', danger: true });
      if (!yes) return;
      const r = C.cancelFacilityProject(st, id, f.id);
      ctx.toast(r.ok ? `Work stopped. ${fmtMoney(r.refund || 0)} returned.` : r.reason || 'Could not stop the work.', r.ok ? 'info' : 'neg'); done();
    }

    const card = (f) => {
      const pips = []; for (let i = 1; i <= f.maxLevel; i++) pips.push(h('i', { class: i <= f.level ? 'on' : f.project && f.project.kind === 'upgrade' && i === f.project.toLevel ? 'build' : null }));
      const top = h('div.facilities-top', ui.photo({ src: f.image, ratio: '16 / 7', alt: f.name }),
        h('div.facilities-head', h('h2', f.name), h('div.facilities-level', h('span', `Level ${f.level} of ${f.maxLevel}`), h('div.facilities-pips', pips))));
      const p = f.project;
      const el = ui.card({ pad: false, cls: `facilities-card${focus === f.id ? ' is-focus' : ''}` }, top,
        h('div.facilities-body',
          h('p.facilities-blurb', f.blurb),
          ui.bar({ value: f.condition, max: 100, label: 'Condition', right: `${f.condition}%`, tone: f.condition < 60 ? 'neg' : f.condition < 80 ? 'warn' : 'pos', height: 6 }),
          h('div.facilities-effects', f.effects.map((e) => h('div.facilities-effect', h('span', e.label),
            h('span', h('strong', { class: e.now > 1.0005 ? 'tone-pos' : e.now < 0.9995 ? 'tone-neg' : null }, pct(e.now)), ' ', e.next != null ? h('small', `now, ${pct(e.next)} at level ${f.level + 1}`) : h('small', 'now, top level'))))),
          h('div.facilities-meta', h('span', `${ordinal(f.rank)} best on the grid`), h('span', `Grid best ${f.gridBest}, average ${f.gridAvg.toFixed(1)}`)),
          p ? h('div.facilities-work',
            h('div.facilities-work-row', h('b', p.kind === 'upgrade' ? `Building level ${p.toLevel}` : 'Refurbishment under way'), ui.pill(dy(p.left), 'warn')),
            ui.bar({ value: p.progress, max: 1, height: 6, tone: 'warn' }),
            h('div.facilities-work-row', h('span.facilities-nw', `Done ${when(p.done)}`), ui.btn('Stop', { kind: 'ghost', size: 'sm', icon: 'x', onClick: () => cancel(f) }))) : null,
          p ? null : h('div.facilities-foot',
            ui.btn(f.level >= f.maxLevel ? 'Top level' : `Upgrade ${fmtMoney(f.upgrade.cost)}`, { kind: f.upgrade.ok ? 'primary' : 'secondary', size: 'sm', icon: 'trending-up', disabled: f.level >= f.maxLevel, onClick: () => order(f, 'upgrade') }),
            ui.btn(f.condition >= 95 ? 'As new' : `Refurbish ${fmtMoney(f.refurbish.cost)}`, { size: 'sm', icon: 'refresh-cw', disabled: f.condition >= 95, title: f.condition >= 95 ? 'In good condition. Nothing to refurbish yet.' : null, onClick: () => order(f, 'refurbish') }))));
      if (focus === f.id) requestAnimationFrame(() => { try { el.scrollIntoView({ block: 'center' }); } catch (e) { /* not laid out */ } });
      return el;
    };

    const building = list.filter((f) => f.project); const worn = list.filter((f) => f.condition < 60);
    const avg = list.reduce((a, f) => a + f.level, 0) / list.length; const gridAvg = list.reduce((a, f) => a + f.gridAvg, 0) / list.length;
    const spent = (() => { try { return st.teams[id].finance.season.costs.facilities || 0; } catch (e) { return 0; } })();
    root.append(ui.page({ kicker: team.short, title: 'Facilities', sub: 'The sites behind the car. Building work is capital spending: only the equipment share counts against the cost cap.' },
      h('div.facilities-root',
        ui.card({ cls: 'facilities-statcard' }, h('div.facilities-stats',
          ui.stat({ label: 'Average level', value: avg.toFixed(1), sub: `grid average ${gridAvg.toFixed(1)}`, tone: avg + 0.05 < gridAvg ? 'warn' : null }),
          ui.stat({ label: 'Work under way', value: building.length, sub: building.length ? `next done ${when(building.slice().sort((a, b) => a.project.left - b.project.left)[0].project.done)}` : 'no builders on site' }),
          ui.stat({ label: 'Worn sites', value: worn.length, sub: worn.length ? worn.map((f) => f.name).join(', ') : 'all in working order', tone: worn.length ? 'neg' : null }),
          ui.stat({ label: 'Spent this year', value: fmtMoney(spent), sub: `cash ${fmtMoney(S.cash(st, id))}` }))),
        h('div.facilities-grid', list.map(card)))));
  },
});
