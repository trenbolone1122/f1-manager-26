// Kit showcase (fm_shell_builder): dev/screen.html?screen=kit&nogl=1 renders every component. Read it next to dev/KIT.md.
import { h, ui, registerScreen, fmtMoney, teamInfo } from '../js/ui/kit.js';
import { TEAMS, DRIVERS } from '../js/data/season.js';

registerScreen({
  id: 'kit', title: 'UI kit', group: 'team', order: 99, nav: false,
  render(root, ctx) {
    const st = ctx.state;
    const rows = TEAMS.map((t, i) => ({ pos: i + 1, team: t.id, pace: t.perf.pace, rel: t.perf.reliability, budget: 95e6 + (11 - i) * 14.3e6, drivers: t.drivers }));
    root.append(ui.page({
      kicker: 'Developer page', title: 'UI kit', sub: 'Every component in js/ui/kit.js. Team colour follows the player team.',
      actions: [ui.btn('Secondary', { icon: 'download' }), ui.btn('Primary', { kind: 'primary', iconRight: 'arrow-right', onClick: () => ctx.toast('Primary pressed', 'pos') })],
    },
      ui.grid({ cols: 4 },
        ui.card({ title: 'Cash' }, ui.stat({ label: 'Balance', value: fmtMoney(124.6e6), sub: 'this month', delta: fmtMoney(3.2e6, { sign: true }), size: 'lg' })),
        ui.card({ title: 'Cost cap' }, ui.stat({ label: 'Room left', value: fmtMoney(38.4e6), sub: 'of $215M' }), ui.bar({ value: 176.6, max: 215, label: 'Spent', right: '$177M', marker: 200 })),
        ui.card({ title: 'Car' }, h('div.row.row-wrap', ui.rating(95, { size: 'lg' }), ui.rating(84, { label: 'Aero' }), ui.rating(71), ui.rating(58), ui.rating(44))),
        ui.card({ title: 'Status' }, h('div.row.row-wrap', ui.pill('Signed', 'pos'), ui.pill('Expiring', 'warn'), ui.pill('Rejected', 'neg'), ui.pill('Works', 'team'), ui.pill('New', 'red'), ui.pill('Est.', 'neutral')),
          h('div.row.row-wrap', ui.tyre('S'), ui.tyre('M'), ui.tyre('H'), ui.tyre('I'), ui.tyre('W'), ui.pos(1), ui.pos(2), ui.pos(3), ui.pos(4)))),
      ui.grid({ cols: '2-1' },
        ui.card({ title: 'Constructors', sub: 'Sortable table', pad: false },
          ui.table({ sortBy: 'pace', rowClass: (r) => (r.team === st.teamId ? 'is-player' : null), onRow: (r) => ctx.toast(teamInfo(r.team).name),
            columns: [
              { key: 'pos', label: 'Pos', width: 52, render: (r) => ui.pos(r.pos) },
              { key: 'team', label: 'Team', render: (r) => ui.teamBadge(r.team, { name: 'short' }), sort: (r) => teamInfo(r.team).short, sortFirst: 'asc' },
              { key: 'drivers', label: 'Drivers', hide: 'sm', render: (r) => h('span.row', r.drivers.map((d) => ui.driver(d, { size: 26, team: false }))) },
              { key: 'pace', label: 'Car', num: true, sort: true, render: (r) => ui.rating(r.pace, { size: 'sm' }) },
              { key: 'budget', label: 'Budget', num: true, sort: true, render: (r) => ui.money(r.budget) },
            ], rows })),
        h('div.stack',
          ui.card({ title: 'Partners', sub: 'ui.logo' }, h('div.row.row-wrap', ['hp', 'shell', 'unicredit', 'ibm', 'perplexity', 'oracle', 'mastercard', 'petronas'].map((b) => ui.logo(b, { h: 22, plate: true })))),
          ui.card({ title: 'Form' },
            ui.input({ label: 'Team name', value: 'Scuderia Ferrari HP', hint: 'Shown on timing screens.' }),
            ui.select({ label: 'Engine', options: ['Ferrari', 'Mercedes', 'Honda', 'Audi'], value: 'Ferrari' }),
            ui.segmented({ label: 'Race length', options: [{ value: 25, label: '25%' }, { value: 50, label: '50%' }, { value: 100, label: '100%' }], value: 50 }),
            ui.slider({ label: 'Annual fee', min: 5, max: 60, step: 0.5, value: 24, format: (v) => `$${v}M` }),
            ui.toggle({ label: 'Autosave', value: true, hint: 'Saves after every action.' })))),
      ui.grid({ cols: 3 },
        ui.card({ title: 'Points', sub: 'ui.chart.line' }, ui.chart.line({ labels: ['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8'], series: [{ name: 'Ferrari', color: 'var(--team-r)', values: [18, 40, 62, 77, 101, 126, 141, 170] }, { name: 'Mercedes', color: '#27F4D2', values: [43, 80, 112, 130, 155, 170, 201, 226] }] })),
        ui.card({ title: 'Costs', sub: 'ui.chart.bars' }, ui.chart.bars({ format: (v) => fmtMoney(v), items: [{ label: 'Workforce', value: 62e6 }, { label: 'Development', value: 41e6 }, { label: 'Drivers', value: 78e6 }, { label: 'Operations', value: 22e6 }, { label: 'Engine', value: 0 }] })),
        ui.card({ title: 'Cash flow', sub: 'ui.chart.columns' }, ui.chart.columns({ format: (v) => fmtMoney(v), items: ['Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug'].map((m, i) => ({ label: m, value: [4.2e6, -2.1e6, 6.4e6, 1.2e6, -3.6e6, 5.1e6][i] })) }))),
      ui.grid({ cols: 3 },
        ui.card({ title: 'Details', sub: 'ui.kv' }, ui.kv([['Base', 'Maranello, Italy'], ['Power unit', 'Ferrari'], ['Title partner', ui.logo('hp', { h: 16 })], ['Contract', ui.date('2027-12-31')], ['Trend', ui.chart.spark([3, 5, 4, 7, 6, 9, 12])]])),
        ui.card({ title: 'Programme', sub: 'ui.timeline' }, ui.timeline([{ date: '2026-02-16', title: 'Floor design started', done: true }, { date: '2026-03-02', title: 'Wind tunnel session', text: '12 of 40 runs used.', now: true }, { date: '2026-03-20', title: 'Manufacture and fit' }])),
        ui.card({ title: 'Messages', sub: 'notes, empty state, steps' }, ui.steps(['Review', 'Prize money', 'Board', 'Contracts'], 1), ui.note('Timelines are compressed for play.', 'info'), ui.note('Cap room is below $5M.', 'warn'),
          ui.empty({ title: 'No offers yet', text: 'Open talks with a brand to receive one.', action: ui.btn('Find partners', { kind: 'primary', size: 'sm' }) }))),
      ui.card({ title: 'Dialogs' }, h('div.row.row-wrap',
        ui.btn('Modal', { onClick: () => ctx.modal({ kicker: 'Example', title: 'Sign the deal', body: 'Three years at $24M a year with a podium bonus.', actions: [{ label: 'Not now', kind: 'ghost' }, { label: 'Sign', kind: 'primary', onClick: () => ctx.toast('Signed', 'pos') }] }) }),
        ui.btn('Ask', { onClick: async () => ctx.toast((await ctx.ask({ title: 'Release the driver', text: 'Severance of $4.5M is due at once.', yes: 'Release', danger: true })) ? 'Released' : 'Kept', 'info') }),
        ui.btn('Toast', { kind: 'ghost', onClick: () => ctx.toast('Saved to the cloud', 'pos') }), ui.btn('Danger', { kind: 'danger', icon: 'trash-2' }), ui.btn('Team', { kind: 'team' }), ui.btn('Disabled', { disabled: true, title: 'Not enough cash' }),
        ui.tooltip(ui.pill('Hover me', 'info'), 'Tooltips explain a number or a disabled control.'))),
      ui.card({ title: 'People and images' }, h('div.row.row-wrap', DRIVERS.slice(0, 4).map((d) => ui.driver(d.id)), ui.avatar('Frédéric Vasseur', '#E8002D'), ui.flag('it'), ui.flag('gb'), ui.teamChip('mclaren'), ui.teamBadge('williams', { size: 'lg', name: 'full', sub: 'Grove, United Kingdom' })),
        ui.grid({ cols: 3 }, ui.photo({ src: './assets/img/facilities/windTunnel.jpg', label: 'Wind tunnel' }), ui.photo({ src: './assets/img/facilities/hq.jpg', label: 'Headquarters' }), ui.photo({ src: './assets/img/facilities/none.jpg', label: 'Fallback gradient' }))),
    ));
  },
});
