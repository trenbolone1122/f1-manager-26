// Standings (fm_shell_builder): drivers and constructors with the live team names, plus the points race round by round.
import { h, ui, registerScreen, teamInfo, readable } from '../kit.js';
import { shortGp, safe } from '../parts.js';
import { driverProfile, profileLink } from './drivers.js';

let tab = 'drivers';

registerScreen({
  id: 'standings', title: 'Standings', group: 'race', order: 3, icon: 'list-ordered',
  render(root, ctx) {
    const { state: st, game } = ctx; if (!st) return;
    if (ctx.params && (ctx.params.tab === 'drivers' || ctx.params.tab === 'constructors')) { tab = ctx.params.tab; delete ctx.params.tab; }
    const table = safe(() => game.standings(st), { drivers: [], constructors: [] });
    const done = Math.min(st.round || 0, st.calendar.length);
    const results = (st.results && st.results[st.season]) || [];

    // Cumulative points per round, straight from the stored classifications.
    function progression(kind) {
      const totals = {}; const series = {};
      const labels = [];
      for (const r of results) {
        const add = (res) => { if (!res) return; for (const row of res.classification || []) { const key = kind === 'drivers' ? row.driverId : row.teamId; totals[key] = (totals[key] || 0) + (row.points || 0); } };
        add(r.sessions && r.sessions.sprint); add(r.sessions && r.sessions.race);
        if (!(r.sessions && r.sessions.race)) continue;
        const entry = st.calendar.find((c) => c.round === r.round); labels.push(entry ? shortGp(entry.name).replace(/ GP$/, '').slice(0, 3).toUpperCase() : String(r.round));
        const ids = kind === 'drivers' ? table.drivers.map((d) => d.id) : table.constructors.map((c) => c.id);
        for (const id of ids) (series[id] = series[id] || []).push(totals[id] || 0);
      }
      return { labels, series };
    }
    function chart(kind) {
      const p = progression(kind); if (p.labels.length < 2) return null;
      const rows = kind === 'drivers' ? table.drivers.slice(0, 6) : table.constructors.slice(0, 6);
      const own = kind === 'drivers' ? table.drivers.filter((d) => d.teamId === st.teamId) : table.constructors.filter((c) => c.id === st.teamId);
      const list = rows.concat(own.filter((o) => !rows.includes(o)));
      const seen = {};
      return ui.card({ title: 'Points race', sub: kind === 'drivers' ? 'Top six and your drivers' : 'Top six and your team' },
        ui.chart.line({ labels: p.labels, height: 250, series: list.map((r) => {
          const tid = kind === 'drivers' ? r.teamId : r.id; const c = readable(teamInfo(tid).color); const second = seen[tid]; seen[tid] = true;
          return { name: kind === 'drivers' ? r.code : r.short, color: c, dash: second ? '4 3' : null, values: p.series[r.id] || [] };
        }) }));
    }

    const leaderD = table.drivers[0]; const leaderC = table.constructors[0];
    // before the first race nobody holds a position: the tables are the entry list
    const started = (st.round || 0) > 0 || table.drivers.some((d) => d.points > 0);
    const posCell = (r) => (started ? ui.pos(r.pos) : h('span.pos.muted', '-'));
    const driversTab = () => h('div.stack-lg.stack',
      ui.table({ rows: table.drivers, onRow: (r) => driverProfile(ctx, r.id), rowClass: (r) => (r.teamId === st.teamId ? 'is-player' : ''), columns: [
        { key: 'pos', label: 'Pos', width: 48, render: posCell },
        { key: 'name', label: 'Driver', cls: 'grow', render: (r) => ui.driver(r.id, { size: 30, team: false, sub: null }) },
        { key: 'cc', label: '', width: 36, hide: 'mid', render: (r) => ui.flag(r.cc, { size: 13 }) },
        { key: 'team', label: 'Team', render: (r) => ui.teamChip(r.teamId) },
        { key: 'wins', label: 'Wins', num: true, hide: 'sm', render: (r) => r.wins || '' },
        { key: 'podiums', label: 'Podiums', num: true, hide: 'sm', render: (r) => r.podiums || '' },
        { key: 'poles', label: 'Poles', num: true, hide: 'mid', render: (r) => r.poles || '' },
        { key: 'gap', label: 'Gap', num: true, hide: 'mid', render: (r) => (r.pos === 1 || !leaderD || !started ? '' : h('span.muted', `-${leaderD.points - r.points}`)) },
        { key: 'points', label: 'Pts', num: true, width: 64, render: (r) => h('b', r.points) }] }),
      chart('drivers'));
    const teamsTab = () => h('div.stack-lg.stack',
      ui.table({ rows: table.constructors, rowClass: (r) => (r.id === st.teamId ? 'is-player' : ''), columns: [
        { key: 'pos', label: 'Pos', width: 48, render: posCell },
        { key: 'name', label: 'Team', render: (r) => ui.teamBadge(r.id, { size: 'sm', name: 'auto' }) },
        { key: 'drivers', label: 'Drivers', hide: 'mid', render: (r) => h('span.muted', table.drivers.filter((d) => d.teamId === r.id).map((d) => [profileLink(ctx, d.id, d.code), ' '])) },
        { key: 'wins', label: 'Wins', num: true, hide: 'sm', render: (r) => r.wins || '' },
        { key: 'podiums', label: 'Podiums', num: true, hide: 'sm', render: (r) => r.podiums || '' },
        { key: 'gap', label: 'Gap', num: true, hide: 'sm', render: (r) => (r.pos === 1 || !leaderC || !started ? '' : h('span.muted', `-${leaderC.points - r.points}`)) },
        { key: 'points', label: 'Pts', num: true, width: 64, render: (r) => h('b', r.points) }] }),
      chart('constructors'));

    root.append(ui.page({ kicker: `${st.season} FIA Formula One World Championship`, title: 'Standings', sub: done ? `After round ${done} of ${st.calendar.length}` : 'The season has not started. This is the order on the entry list.',
      actions: [ui.btn('Records', { kind: 'ghost', icon: 'trophy', onClick: () => ctx.nav('records') })] },
      ui.tabs({ active: tab, onChange: (id) => { tab = id; }, tabs: [{ id: 'drivers', label: 'Drivers', render: driversTab }, { id: 'constructors', label: 'Constructors', render: teamsTab }] })));
  },
});
