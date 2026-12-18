// Career records (fm_shell_builder): champions by season, the manager's own record and the all-time tables.
import { h, ui, registerScreen, fmtMoney, ordinal, teamInfo, driverInfo } from '../kit.js';
import { safe, verdict } from '../parts.js';
import { profileLink } from './drivers.js';

let tab = 'manager'; let hofKey = 'titles';
const teamCell = (id, name) => (teamInfo(id).name ? ui.teamBadge(id, { size: 'sm', name: 'short' }) : h('span', name || id));
// sub: the line under the name (the team at the time of a title); without it ui.driver prints the team of today
const driverCell = (id, name, sub = null) => (driverInfo(id).name ? ui.driver(id, { size: 30, sub: sub || null }) : h('span.drv', h('span.drv-name', h('b', name || id), sub ? h('small', sub) : null)));

registerScreen({
  id: 'records', title: 'Records', group: 'race', order: 4, icon: 'trophy',
  render(root, ctx) {
    const { state: st, game } = ctx; if (!st) return;
    if (ctx.params && ctx.params.tab) tab = ctx.params.tab;
    const hof = safe(() => game.hallOfFame(st), null);
    if (!hof) { root.append(ui.page({ title: 'Records' }, ui.empty({ title: 'No records yet', icon: 'trophy' }))); return; }
    const m = hof.manager; const seasons = Array.isArray(m.seasons) ? m.seasons : [];
    const first = (st.manager.teamHistory && st.manager.teamHistory[0] && st.manager.teamHistory[0].from) || 2026;

    function manager() {
      const best = seasons.length ? Math.min(...seasons.map((s) => s.pos)) : null;
      const field = Math.max(11, Object.keys(st.teams || {}).length, ...seasons.map((x) => x.pos || 0));   // 12 once a team has been founded
      return h('div.stack-lg.stack',
        h('div.rec-head', ui.avatar(m.name, teamInfo(st.teamId).color, { size: 56 }),
          h('div', h('b', m.name), h('span', `Chief executive since ${first} · ${seasons.length} ${seasons.length === 1 ? 'season' : 'seasons'} completed`))),
        h('div.se-stats',
          ui.stat({ label: 'Constructors titles', value: String(m.constructorTitles || 0), size: 'lg', tone: m.constructorTitles ? 'pos' : null }),
          ui.stat({ label: 'Drivers titles', value: String(m.driverTitles || 0), size: 'lg', tone: m.driverTitles ? 'pos' : null }),
          ui.stat({ label: 'Races', value: String(m.races || 0), size: 'lg' }),
          ui.stat({ label: 'Wins', value: String(m.wins || 0), size: 'lg', sub: m.races ? `${Math.round((100 * (m.wins || 0)) / m.races)}% of races` : null }),
          ui.stat({ label: 'Podiums', value: String(m.podiums || 0), size: 'lg' }),
          ui.stat({ label: 'Poles', value: String(m.poles || 0), size: 'lg' })),
        ui.card({ title: 'Season by season', sub: best ? `Best finish ${ordinal(best)}` : null, pad: !seasons.length },
          seasons.length ? ui.table({ dense: true, rows: seasons.slice().reverse(), columns: [
            { key: 'season', label: 'Season', width: '64px', render: (s) => h('b.num', s.season) },
            { key: 'team', label: 'Team', render: (s) => teamCell(s.teamId, s.name) },
            { key: 'pos', label: 'Pos', num: true, render: (s) => h('span.rec-pos', { class: s.pos === 1 ? 'p1' : s.pos <= 3 ? 'pod' : null }, ordinal(s.pos)) },
            { key: 'target', label: 'Target', num: true, hide: 'sm', render: (s) => (s.target ? ordinal(s.target) : '') },
            { key: 'points', label: 'Points', num: true }, { key: 'wins', label: 'Wins', num: true }, { key: 'podiums', label: 'Podiums', num: true, hide: 'sm' }, { key: 'poles', label: 'Poles', num: true, hide: 'sm' },
            { key: 'cash', label: 'Cash at end', num: true, hide: 'sm', render: (s) => (s.cash != null ? ui.money(s.cash) : '') },
            { key: 'grade', label: 'Board', num: true, render: (s) => (s.grade ? ui.pill([h('span.hide-sm', 'Grade '), s.grade], verdict(s)[1]) : '') }] })
            : ui.empty({ title: 'Your first season is in progress', text: 'Each finished season is added here with the board\'s grade.', icon: 'flag' })),
        ui.grid({ cols: 2 },
          ui.card({ title: 'Teams managed' }, ui.timeline((m.teams || []).slice().reverse().map((t) => ({ date: `${t.from}${t.to ? ` to ${t.to}` : ' to today'}`, title: teamInfo(t.teamId).name || t.name, text: t.left === 'dismissed' ? 'Dismissed by the board.' : t.left ? 'Left for another team.' : null, now: !t.to, tone: t.left === 'dismissed' ? 'neg' : null })))),
          seasons.length > 1 ? ui.card({ title: 'Constructors position by season' }, ui.chart.columns({ height: 180, items: seasons.map((s) => ({ label: `'${String(s.season).slice(2)}`, value: field + 1 - s.pos, color: teamInfo(s.teamId).color })), format: (v) => (v >= 1 && v <= field && Number.isInteger(v) ? `P${field + 1 - v}` : '') })) : null));
    }

    function champions() {
      const rows = (hof.champions || []).filter((c) => c.driver).slice().reverse();
      if (!rows.length) return ui.empty({ title: 'No champion crowned yet', text: `The ${st.season} titles are decided at the last race. Every season you play is listed here.`, icon: 'trophy' });
      const tally = (key, nameKey) => { const mapp = new Map(); for (const c of rows) { const e = mapp.get(c[key]) || { id: c[key], name: c[nameKey], n: 0 }; e.n++; mapp.set(c[key], e); } return [...mapp.values()].sort((a, b) => b.n - a.n).slice(0, 6); };
      return h('div.stack-lg.stack',
        ui.card({ title: 'World champions', sub: 'Seasons played in this career', pad: false }, ui.table({ rows, columns: [
          { key: 'season', label: 'Season', width: '72px', render: (c) => h('b.num.rec-year', c.season) },
          { key: 'driver', label: 'Drivers', render: (c) => profileLink(ctx, c.driver, driverCell(c.driver, c.driverName, c.driverTeamName || (c.driverTeam && teamInfo(c.driverTeam).short) || null)) },
          { key: 'driverTeam', label: 'Driving for', hide: 'sm', render: (c) => teamCell(c.driverTeam) },
          { key: 'constructor', label: 'Constructors', render: (c) => teamCell(c.constructor, c.constructorName) }] })),
        rows.length > 1 ? ui.grid({ cols: 2 },
          ui.card({ title: 'Drivers titles in this career' }, ui.chart.bars({ items: tally('driver', 'driverName').map((e) => ({ label: e.name, value: e.n })), format: (v) => String(v) })),
          ui.card({ title: 'Constructors titles in this career' }, ui.chart.bars({ items: tally('constructor', 'constructorName').map((e) => ({ label: e.name, value: e.n, color: teamInfo(e.id).color })), format: (v) => String(v) }))) : null);
    }

    function fame() {
      const KEYS = [['titles', 'Titles'], ['wins', 'Wins'], ['podiums', 'Podiums'], ['poles', 'Poles']];
      const panel = h('div');
      const draw = () => {
        const rows = (hof.drivers && hof.drivers[hofKey]) || [];
        const top = rows.length ? rows[0][hofKey] : 1;
        panel.replaceChildren(ui.table({ rows, empty: 'Nobody on this list yet.', columns: [
          { key: 'rank', label: '', width: '44px', render: (r, i) => ui.pos(i + 1) },
          { key: 'name', label: 'Driver', render: (r) => profileLink(ctx, r.id, driverCell(r.id, r.name)) },
          { key: 'bar', label: '', hide: 'sm', render: (r) => h('div.rec-bar', h('i', { style: { width: `${Math.max(3, (100 * r[hofKey]) / top)}%` } })) },
          ...KEYS.map(([k, label]) => ({ key: k, label, num: true, hide: k === hofKey ? null : 'sm', render: (r) => (k === hofKey ? h('b.rec-big', r[k]) : String(r[k])) })),
          { key: 'starts', label: 'Starts', num: true, hide: 'sm' },
          { key: 'game', label: 'In this career', num: true, hide: 'sm', render: (r) => { const g = hofKey === 'titles' ? r.gameTitles : hofKey === 'wins' ? r.gameWins : null; return g ? h('span.tone-pos', `+${g}`) : ''; } }] }));
      };
      draw();
      return ui.card({ title: 'All-time drivers', sub: 'Real career totals to the end of 2025, plus everything since in this career', pad: false,
        actions: ui.tabs({ kind: 'pill', active: hofKey, tabs: KEYS.map(([id, label]) => ({ id, label })), onChange: (id) => { hofKey = id; draw(); } }) }, panel);
    }

    function teams() {
      const rows = hof.teams || [];
      if (!rows.length || !rows.some((r) => r.points > 0)) return ui.empty({ title: 'No races run yet', text: 'Team totals count every race of this career.', icon: 'flag' });
      return ui.card({ title: 'Teams in this career', sub: `From ${first} to today`, pad: false }, ui.table({ rows, rowClass: (r) => (r.id === st.teamId ? 'is-player' : ''), columns: [
        { key: 'rank', label: '', width: '44px', render: (r, i) => ui.pos(i + 1) },
        { key: 'name', label: 'Team', render: (r) => teamCell(r.id, r.name) },
        { key: 'titles', label: 'Titles', num: true, render: (r) => h('b', r.titles) }, { key: 'wins', label: 'Wins', num: true },
        { key: 'podiums', label: 'Podiums', num: true, hide: 'sm' }, { key: 'poles', label: 'Poles', num: true, hide: 'sm' }, { key: 'points', label: 'Points', num: true }] }));
    }

    root.append(ui.page({ title: 'Records', sub: `${st.meta && st.meta.name ? st.meta.name + ' · ' : ''}${first === st.season ? `${st.season} season` : `${first} to ${st.season}`}` },
      ui.tabs({ active: tab, onChange: (id) => { tab = id; }, tabs: [
        { id: 'manager', label: 'Your record', render: manager },
        { id: 'champions', label: 'Champions', render: champions },
        { id: 'fame', label: 'Hall of fame', render: fame },
        { id: 'teams', label: 'Teams', render: teams },
      ] })));
  },
});
