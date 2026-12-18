// Hub (fm_shell_builder): where the career stands today, with the car in the studio behind it.
import { h, ui, registerScreen, fmtMoney, fmtDate, daysBetween, ordinal, teamInfo, driverInfo, teamEntryOpens, teamEntryOpensText } from '../kit.js';
import { circuitMap, shortGp, sessionName, objectiveRow, CAR, COMM, safe } from '../parts.js';
import { openTimeTrialModal } from '../trial-modal.js';
import { profileLink } from './drivers.js';
import { circuitById } from '../../circuits/index.js';

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

registerScreen({
  id: 'hub', title: 'Hub', group: 'home', order: 1, icon: 'house',
  render(root, ctx) {
    const { state: st, game, services: S, shell } = ctx; if (!st) return;
    const team = teamInfo(st.teamId);
    const table = safe(() => game.standings(st), { drivers: [], constructors: [] });
    const me = table.constructors.find((r) => r.id === st.teamId) || null;
    const dismissed = st.board && st.board.status === 'dismissed';
    const wk = st.weekend ? safe(() => game.weekend(st)) : null;
    const next = wk ? wk.entry : safe(() => S.nextRound(st));
    const total = st.calendar.length;

    // ---------------- hero: what happens next
    function hero() {
      const gap = () => h('div.hub-gap', { 'aria-hidden': 'true' }); // on phones the car shows through here, between the title and the actions
      const cont = (label, icon = 'fast-forward') => ui.btn(label, { kind: 'primary', size: 'lg', icon, onClick: () => shell.continue() });
      const trialBtn = (circuitId = null) => ui.btn('Time trial', {
        kind: 'ghost',
        icon: 'timer',
        onClick: () => openTimeTrialModal(ctx, { from: 'hub', defaultCircuit: circuitId, defaultTeam: st.teamId }),
      });
      if (dismissed) return h('section.hub-hero', h('div.hub-next',
        h('div.hub-kicker', 'Out of a job'), h('h1.hub-title', 'The board has let you go'),
        h('p.hub-sub', 'Other teams have been in touch. Pick your next job to carry on the career.'),
        gap(),
        h('div.hub-actions', ui.btn('See the offers', { kind: 'primary', size: 'lg', icon: 'briefcase', onClick: () => ctx.nav('board') }), trialBtn())));
      if (!next) {
        const end = st.date >= `${st.season}-12-31`;
        return h('section.hub-hero', h('div.hub-next',
          h('div.hub-kicker', `${st.season} season complete`), h('h1.hub-title', 'Off-season'),
          h('p.hub-sub', me ? `${team.short} finished ${ordinal(me.pos)} with ${me.points} ${me.points === 1 ? 'point' : 'points'}. Contracts, the engine deal, partners and the livery can all be changed before ${st.season + 1}.` : `Prepare the team for ${st.season + 1}.`),
          gap(),
          h('div.hub-actions', ui.btn('Season review', { kind: end ? 'secondary' : 'primary', size: 'lg', icon: 'trophy', onClick: () => ctx.nav('seasonend') }), cont(end ? `Start ${st.season + 1}` : 'Continue', end ? 'arrow-right' : 'fast-forward'), trialBtn())));
      }
      const c = circuitById[next.circuit] || {};
      const days = wk ? 0 : Math.max(0, daysBetween(st.date, next.date) - 2);
      const nextSes = wk && wk.next ? sessionName(wk.next) : null;
      return h('section.hub-hero',
        h('div.hub-next',
          h('div.hub-kicker', ui.flag(next.cc, { size: 13 }), `Round ${next.round} of ${total}`, next.sprint ? ui.pill('Sprint weekend', 'info') : null),
          h('h1.hub-title', next.name),
          h('p.hub-sub', [c.name, fmtDate(next.date)].filter(Boolean).join(' · ')),
          gap(),
          h('div.hub-count',
            h('div.hub-map', circuitMap(next.circuit)),
            wk ? h('div.hub-count-n', h('b', wk.allDone ? 'Done' : 'Live'), h('span', wk.allDone ? 'All sessions run' : `${nextSes} is next`))
              : h('div.hub-count-n', h('b.num', days), h('span', days === 1 ? 'day to the weekend' : 'days to the weekend'))),
          h('div.hub-actions', wk ? ui.btn(wk.allDone ? 'Finish the weekend' : 'Go to the weekend', { kind: 'primary', size: 'lg', icon: 'flag', onClick: () => ctx.nav('weekend') }) : cont('Continue'),
            ui.btn('Calendar', { kind: 'ghost', icon: 'calendar-days', onClick: () => ctx.nav('calendar') }),
            trialBtn(next.circuit))));
    }

    // ---------------- inbox
    function inboxCard() {
      const list = (st.inbox || []).slice().reverse(); const unread = list.filter((m) => !m.read);
      const show = (unread.length ? unread : list).filter((m) => m.cat !== 'news' || unread.length < 3).slice(0, 4);
      return ui.card({ title: 'Inbox', sub: unread.length ? `${unread.length} unread` : 'All read', actions: ui.btn('Open', { kind: 'ghost', size: 'sm', iconRight: 'chevron-right', onClick: () => ctx.nav('inbox') }) },
        show.length ? h('ul.hub-msgs', show.map((m) => h('li', h('button.hub-msg', { type: 'button', class: [!m.read && 'unread', m.decision && !m.read && 'decision'], onClick: () => ctx.nav('inbox', { id: m.id }) },
          h('span.hub-msg-top', h('span', m.from), h('time', fmtDate(m.date, { year: false }))), h('b', m.title), m.decision && !m.read ? ui.pill('Needs you', 'warn') : null))))
          : ui.empty({ title: 'Nothing new', text: 'Messages from the board, your staff and the paddock arrive here.', icon: 'inbox' }));
    }

    // ---------------- standings
    function standingsCard() {
      const rows = table.constructors; if (!rows.length) return null;
      const idx = Math.max(0, rows.findIndex((r) => r.id === st.teamId));
      const from = Math.max(0, Math.min(idx - 2, rows.length - 5)); const view = rows.slice(from, from + 5);
      const drv = table.drivers.filter((d) => d.teamId === st.teamId).slice(0, 2);
      const started = (st.round || 0) > 0 || table.drivers.some((d) => d.points > 0);
      return ui.card({ title: 'Championship', sub: st.round ? `After ${plural(Math.min(st.round, total), 'round')}` : 'Before round 1', actions: ui.btn('Standings', { kind: 'ghost', size: 'sm', iconRight: 'chevron-right', onClick: () => ctx.nav('standings') }) },
        ui.table({ dense: true, rows: view, rowClass: (r) => (r.id === st.teamId ? 'is-player' : ''), columns: [
          { key: 'pos', label: 'Pos', width: 44, render: (r) => (started ? ui.pos(r.pos) : h('span.pos.muted', '-')) },
          { key: 'name', label: 'Team', render: (r) => ui.teamChip(r.id) },
          { key: 'points', label: 'Pts', num: true, width: 56, render: (r) => h('b', r.points) }] }),
        drv.length ? h('div.hub-drvpos', h('div.hub-drvpos-in', drv.map((d) => h('div',
          profileLink(ctx, d.id, ui.driver(d.id, { size: 32, sub: started ? `${ordinal(d.pos)} · ${d.points} pts` : 'No points yet' })))))) : null);
    }

    // ---------------- finance
    function financeCard() {
      const f = safe(() => game.financeForecast(st)); if (!f) return null;
      const used = f.capSpend + (f.capCommitted || 0);
      return ui.card({ title: 'Finance', actions: ui.btn('Finance', { kind: 'ghost', size: 'sm', iconRight: 'chevron-right', onClick: () => ctx.nav('finance') }) },
        h('div.stats-row', ui.stat({ label: 'Cash', value: fmtMoney(f.cash), tone: f.cash < 0 ? 'neg' : null }), ui.stat({ label: 'Year end forecast', value: fmtMoney(f.cashEnd), tone: f.cashEnd < 0 ? 'neg' : null })),
        ui.bar({ label: 'Cost cap', right: `${fmtMoney(used)} of ${fmtMoney(f.cap)}`, value: f.capSpend, max: f.cap, segments: [{ value: f.capSpend, color: 'var(--team-r)' }, { value: f.capCommitted || 0, color: 'rgba(255,255,255,0.28)' }], tone: f.capRoom < 0 ? 'neg' : null }),
        h('p.hub-foot.muted', f.capRoom >= 0 ? `${fmtMoney(f.capRoom)} of cap room once this season's committed costs are paid.` : `Forecast to break the cap by ${fmtMoney(-f.capRoom)}.`));
    }

    // ---------------- car
    function carCard() {
      const grid = CAR ? safe(() => CAR.gridPerf(st)) : null; const perf = grid && grid[st.teamId]; if (!perf) return null;
      const rank = (k) => Object.values(grid).filter((p) => p[k] > perf[k]).length + 1;
      const rows = [['pace', 'Pace'], ['aero', 'Aero'], ['power', 'Top speed'], ['tyreWear', 'Tyres'], ['reliability', 'Reliability']];
      const eng = safe(() => CAR.engineOf(st, st.teamId));
      return ui.card({ title: 'Car', sub: [safe(() => CAR.chassisName(st.teamId, st.season)) || safe(() => game.teamVisual(st, st.teamId).chassis), eng ? `${eng.name} power` : null].filter(Boolean).join(' · '),
        actions: ui.btn('Development', { kind: 'ghost', size: 'sm', iconRight: 'chevron-right', onClick: () => ctx.nav('development') }) },
        h('div.hub-car', rows.map(([k, label]) => h('div.hub-car-row', h('span', label), ui.bar({ value: perf[k], max: 100, height: 6 }), h('b.num', Math.round(perf[k])), h('small.num', ordinal(rank(k)))))));
    }

    // ---------------- partners
    function partnersCard() {
      // the same count and income as the Partners screen: deals that pay this season, the owner's own brand left out
      const all = COMM ? safe(() => COMM.portfolio(st), []) : []; const list = all.filter((d) => !d.owner && (d.start == null || d.start <= st.season)); if (!list.length) return null;
      const now = safe(() => COMM.forecast(st, st.teamId, 1)[0]);
      const fee = (d) => safe(() => COMM.feeIn(d, st.season), d.value || 0);
      const total = now ? now.total : list.reduce((a, d) => a + fee(d), 0); const count = now ? now.count : list.length;
      const top = list.slice().sort((a, b) => fee(b) - fee(a)).slice(0, 6);
      const ending = now ? now.expiring.length : list.filter((d) => d.end <= st.season).length;
      return ui.card({ title: 'Partners', sub: `${fmtMoney(total)} this season`, actions: ui.btn('Partners', { kind: 'ghost', size: 'sm', iconRight: 'chevron-right', onClick: () => ctx.nav('sponsors') }) },
        h('div.hub-logos', top.map((d) => ui.logo(d.brand, { h: 22, plate: true }))),
        h('p.hub-foot.muted', `${plural(count, 'partner')}. ${ending ? `${plural(ending, 'deal')} end${ending === 1 ? 's' : ''} after this season.` : 'No deals end this season.'}`));
    }

    // ---------------- a twelfth team: shown only while the FIA takes an entry (game.teamEntry)
    function entryCard() {
      const e = game.teamEntry ? safe(() => game.teamEntry(st), null) : null; if (!e) return null;
      if (!e.ok) {
        // closed by the calendar: one quiet line that says when it opens and leads to the screen
        const o = teamEntryOpens(st, e); if (!o) return null;
        return h('button.hub-entry-soon', { type: 'button', onClick: () => ctx.nav('newteam') },
          ui.icon('flag', { size: 16 }), h('span.hub-entry-soon-text', h('b', 'Twelfth team'), h('span', teamEntryOpensText(o))), ui.icon('chevron-right', { size: 16 }));
      }
      return ui.card({ title: 'Twelfth team', sub: `Entry open for ${e.season}`, cls: 'hub-entry' },
        h('p.hub-entry-text', `The grid has room for one more team. Enter your own before the first session of ${e.season}, and run it yourself or stay at ${team.short}.`),
        ui.btn('Found a twelfth team', { kind: 'secondary', icon: 'flag', onClick: () => ctx.nav('newteam') }));
    }

    // ---------------- board
    function boardCard() {
      const obj = safe(() => game.objectives(st), []); if (!obj.length) return null;
      const conf = st.board ? Math.round(st.board.confidence) : null;
      return ui.card({ title: 'Board', sub: conf != null ? `Confidence ${conf}%` : null, actions: ui.btn('Board', { kind: 'ghost', size: 'sm', iconRight: 'chevron-right', onClick: () => ctx.nav('board') }) }, objectiveRow(obj[0]), obj[1] ? objectiveRow(obj[1]) : null);
    }

    root.append(h('div.hub', hero(), h('div.hub-cards', (() => { const e = entryCard(); const soon = e && e.classList.contains('hub-entry-soon'); return [inboxCard(), soon ? null : e, standingsCard(), financeCard(), carCard(), partnersCard(), boardCard(), soon ? e : null].filter(Boolean); })())));
    ctx.showroom.show({ team: safe(() => game.teamVisual(st, st.teamId)), teamId: st.teamId, driverId: (st.teams[st.teamId].drivers || [])[0], view: 'car' });
  },
});
