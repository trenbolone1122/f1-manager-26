// Finance (fm_shell_builder): cash, the cost cap, where the money comes from and goes, the forecast and the full ledger.
import { h, ui, registerScreen, fmtMoney, fmtDate } from '../kit.js';
import { safe } from '../parts.js';

const INCOME_COLOR = { prize: '#f2f2f5', sponsors: '#5aa9ff', funding: '#9d8cff', engine: '#2bd65a', transfers: '#ffc233', other: '#8a8a99' };
const COST_COLOR = { overheads: '#5aa9ff', central: '#8a8a99', operations: '#ffc233', development: '#ff5247', manufacturing: '#ff9d47', facilities: '#9d8cff', engine: '#2bd65a', drivers: '#f2f2f5', staff: '#c9c9d4', academy: '#58d6c9', commercial: '#d68cff', entry: '#6b6b7a', severance: '#b0563c', fines: '#b03c5a', other: '#4d4d5a', salaries: '#f2f2f5' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
let tab = 'overview'; let ledgerCat = 'all';

registerScreen({
  id: 'finance', title: 'Finance', group: 'team', order: 1, icon: 'wallet',
  render(root, ctx) {
    const { state: st, game, services: S } = ctx; if (!st) return;
    const f = safe(() => game.financeForecast(st)); const fin = st.teams[st.teamId].finance;
    if (!f) { root.append(ui.page({ title: 'Finance' }, ui.empty({ title: 'The accounts are not available.' }))); return; }
    const LABEL = { ...(S && S.CATS ? S.CATS.income : {}), ...(S && S.CATS ? S.CATS.costs : {}), central: 'Travel, marketing and central costs', salaries: 'Driver and staff salaries' };
    const label = (k) => LABEL[k] || k.charAt(0).toUpperCase() + k.slice(1);
    const ledger = (fin.ledger || []).filter((e) => String(e.date).slice(0, 4) === String(st.season));
    const sum = (o) => Object.values(o || {}).reduce((a, v) => a + v, 0);
    const incomeLeft = sum(f.incomeLeft), costsLeft = sum(f.costsLeft);
    const used = f.capSpend + (f.capCommitted || 0);

    // Cash at the end of each month so far, then the straight line to the year-end forecast.
    function cashChart() {
      const start = f.cash - ledger.reduce((a, e) => a + e.amount, 0);
      const nowM = +st.date.slice(5, 7); const actual = []; let run = start;
      for (let m = 1; m <= 12; m++) { for (const e of ledger) if (+e.date.slice(5, 7) === m) run += e.amount; actual.push(m <= nowM ? run : null); }
      const fore = actual.map((v, i) => (i + 1 < nowM ? null : i + 1 === nowM ? f.cash : f.cash + ((f.cashEnd - f.cash) * (i + 1 - nowM)) / Math.max(1, 12 - nowM)));
      actual[nowM - 1] = f.cash;
      return ui.chart.line({ labels: MONTHS, height: 220, format: (v) => fmtMoney(v), series: [{ name: 'Cash', color: 'var(--team-r)', values: actual }, { name: 'Forecast', color: '#8a8a99', dash: true, values: fore }] });
    }
    const split = (obj, colors) => Object.entries(obj || {}).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ label: label(k), value: v, color: colors[k] || '#8a8a99' }));

    function overview() {
      return h('div.stack.stack-lg',
        ui.grid({ cols: '2-1' },
          ui.card({ title: 'Cash through the season', sub: `Forecast to end ${st.season} with ${fmtMoney(f.cashEnd)}` }, cashChart()),
          ui.card({ title: 'Cost cap', sub: `${st.season} limit ${fmtMoney(f.cap)}` },
            ui.bar({ value: f.capSpend, max: f.cap, height: 12, tone: f.capRoom < 0 ? 'neg' : null, segments: [{ value: f.capSpend, color: 'var(--team-r)' }, { value: f.capCommitted || 0, color: 'rgba(255,255,255,0.3)' }] }),
            ui.kv([['Spent so far', fmtMoney(f.capSpend)], ['Committed to year end', fmtMoney(f.capCommitted || 0)], [f.capRoom >= 0 ? 'Room left' : 'Over the cap', h('b', { class: f.capRoom < 0 ? 'tone-neg' : 'tone-pos' }, fmtMoney(Math.abs(f.capRoom)))]], { dense: true }),
            f.capBonus ? h('p.muted.fin-note', `Includes a one-off allowance of ${fmtMoney(f.capBonus)} for ${st.season} only.`) : null,
            h('p.muted.fin-note', 'Car development, manufacturing, race operations and most of the workforce count towards the cap. Driver salaries, the three highest paid staff, marketing, travel and the engine supply do not.'),
            f.capRoom < 0 ? ui.note('Spending above the cap brings a fine and a cut in wind tunnel time. Cancel or delay projects to get back under it.', 'warn') : null)),
        ui.grid({ cols: 2 },
          ui.card({ title: 'Income this season', sub: `${fmtMoney(f.incomeTotal)} received, ${fmtMoney(incomeLeft)} still to come` }, ui.chart.bars({ items: split(f.income, INCOME_COLOR), format: fmtMoney })),
          ui.card({ title: 'Costs this season', sub: `${fmtMoney(f.costsTotal)} paid, ${fmtMoney(costsLeft)} still to pay` }, ui.chart.bars({ items: split(f.costs, COST_COLOR), format: fmtMoney }))),
        f.pre ? h('p.muted.fin-pre', 'Both totals include January and February, before you took over.') : null,
        f.plan && f.plan.invest ? ui.note(`Owner funding is ${fmtMoney(f.plan.funding)} a year. ${fmtMoney(f.plan.invest)} of it is an investment allowance for drivers, staff, facilities and the power unit. The cost cap still limits car development, and the owners take back cash that is left unused at the end of the season.`, 'info') : null,
        ui.card({ title: 'Season forecast', sub: 'What is contracted from today to 31 December' },
          h('div.fin-fore',
            h('div', h('h4.section-title', 'Still to come'), ui.kv(Object.entries(f.incomeLeft || {}).filter(([, v]) => v).map(([k, v]) => [label(k), ui.money(v, { sign: true, tone: true })]).concat([[h('b', 'Total'), h('b', fmtMoney(incomeLeft))]]), { dense: true })),
            h('div', h('h4.section-title', 'Still to pay'), ui.kv(Object.entries(f.costsLeft || {}).filter(([, v]) => v).map(([k, v]) => [label(k), ui.money(-v, { sign: true, tone: true })]).concat([[h('b', 'Total'), h('b', fmtMoney(costsLeft))]]), { dense: true })),
            h('div', h('h4.section-title', 'Result'), ui.kv([['Cash today', fmtMoney(f.cash)], ['Net to year end', ui.money(incomeLeft - costsLeft, { sign: true, tone: true })], [h('b', 'Cash on 31 December'), h('b', { class: f.cashEnd < 0 ? 'tone-neg' : null }, fmtMoney(f.cashEnd))]], { dense: true }),
              f.cashEnd < 0 ? ui.note('The team is forecast to run out of cash. The board will not accept a negative balance at the end of the season.', 'warn') : null))));
    }

    function ledgerTab() {
      const cats = [...new Set(ledger.map((e) => e.cat))];
      const box = h('div');
      const draw = () => {
        const rows = ledger.filter((e) => ledgerCat === 'all' || (ledgerCat === 'in' ? e.amount > 0 : ledgerCat === 'out' ? e.amount < 0 : e.cat === ledgerCat)).slice().reverse();
        const total = rows.reduce((a, e) => a + e.amount, 0);
        box.replaceChildren(
          h('div.row.row-between.fin-ledger-sum', h('span.muted', `${rows.length} ${rows.length === 1 ? 'entry' : 'entries'}`), h('span', 'Net ', ui.money(total, { sign: true, tone: true }))),
          ui.table({ dense: true, maxHeight: 560, rows, empty: 'No entries yet this season.', columns: [
            { key: 'date', label: 'Date', width: 92, render: (e) => fmtDate(e.date, { year: false }) },
            { key: 'label', label: 'Entry', render: (e) => h('span.fin-entry', h('b', e.label), h('small', label(e.cat))) },
            { key: 'capped', label: 'Cap', width: 70, hide: 'sm', render: (e) => (e.capped ? ui.pill('Cap', 'neutral') : '') },
            { key: 'amount', label: 'Amount', num: true, width: 110, render: (e) => ui.money(e.amount, { sign: true, tone: true }) }] }));
      };
      draw();
      return h('div.stack',
        ui.select({ label: 'Show', value: ledgerCat, options: [{ value: 'all', label: 'Everything' }, { value: 'in', label: 'Income only' }, { value: 'out', label: 'Costs only' }].concat(cats.map((c) => ({ value: c, label: label(c) }))), onChange: (v) => { ledgerCat = v; draw(); } }),
        box);
    }

    function monthsTab() {
      const rows = MONTHS.map((m, i) => { const list = ledger.filter((e) => +e.date.slice(5, 7) === i + 1); return { m, inc: list.filter((e) => e.amount > 0).reduce((a, e) => a + e.amount, 0), out: -list.filter((e) => e.amount < 0).reduce((a, e) => a + e.amount, 0), n: list.length }; }).filter((r) => r.n);
      return h('div.stack.stack-lg',
        ui.card({ title: 'Net cash flow by month', sub: 'Income less costs' }, ui.chart.columns({ height: 220, format: fmtMoney, items: rows.map((r) => ({ label: r.m, value: r.inc - r.out, color: r.inc - r.out >= 0 ? '#2bd65a' : '#ff5247' })) })),
        ui.table({ rows, columns: [{ key: 'm', label: 'Month', render: (r) => `${r.m} ${st.season}` }, { key: 'inc', label: 'Income', num: true, render: (r) => fmtMoney(r.inc) }, { key: 'out', label: 'Costs', num: true, render: (r) => fmtMoney(r.out) },
          { key: 'net', label: 'Net', num: true, render: (r) => ui.money(r.inc - r.out, { sign: true, tone: true }) }] }));
    }

    root.append(ui.page({ kicker: `${st.season} accounts`, title: 'Finance', sub: f.plan && f.plan.budget ? `Annual budget about ${fmtMoney(f.plan.budget)}.` : null },
      h('div.stats-row.fin-stats',
        ui.stat({ label: 'Cash', value: fmtMoney(f.cash), tone: f.cash < 0 ? 'neg' : null, size: 'lg' }),
        ui.stat({ label: 'Income so far', value: fmtMoney(f.incomeTotal) }),
        ui.stat({ label: 'Costs so far', value: fmtMoney(f.costsTotal) }),
        ui.stat({ label: 'Cap room', value: fmtMoney(f.capRoom), tone: f.capRoom < 0 ? 'neg' : null, sub: `${Math.round((used / f.cap) * 100)}% of the cap used or committed` }),
        ui.stat({ label: 'Year end forecast', value: fmtMoney(f.cashEnd), tone: f.cashEnd < 0 ? 'neg' : null })),
      ui.tabs({ active: tab, onChange: (id) => { tab = id; }, tabs: [{ id: 'overview', label: 'Overview', render: overview }, { id: 'months', label: 'By month', render: monthsTab }, { id: 'ledger', label: 'Ledger', badge: null, render: ledgerTab }] })));
  },
});
