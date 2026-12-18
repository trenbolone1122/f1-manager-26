// Season end and off-season (fm_shell_builder): the review of the year, prize money, the board's verdict, who is out of
// contract, and a guided plan through people, engine, partners, livery and team name before the next season starts.
import { h, ui, registerScreen, getScreen, mount, fmtMoney, fmtDate, ordinal, teamInfo, driverInfo, brandName } from '../kit.js';
import { CAR, PEOPLE, COMM, safe, shortGp, verdict } from '../parts.js';

const STEPS = [['review', 'Review'], ['prize', 'Prize money'], ['board', 'Board verdict'], ['contracts', 'Contracts'], ['plan', 'Plan']];
const ROLE = { td: 'Technical director', aero: 'Head of aerodynamics', re: 'Race engineer', sd: 'Sporting director', tp: 'Team principal', ceo: 'Chief executive' };
const SEAT = { race: 'Race driver', reserve: 'Reserve driver', academy: 'Academy driver' };
let step = 'review'; let seenSeason = null;

registerScreen({
  id: 'seasonend', title: 'Season review', group: 'home', order: 3, icon: 'trophy',
  hidden: (st) => !st || st.phase !== 'offseason',
  render(root, ctx) {
    const { state: st, game, services: S, shell } = ctx; if (!st) return;
    const off = st.phase === 'offseason'; const season = st.season; const next = season + 1;
    if (seenSeason !== season) { seenSeason = season; step = 'review'; }
    if (ctx.params && ctx.params.tab && STEPS.some(([id]) => id === ctx.params.tab)) step = ctx.params.tab;
    const sum = safe(() => game.seasonSummary(st), null);
    if (!sum) { root.append(ui.page({ title: 'Season review' }, ui.empty({ title: 'No season to review yet', icon: 'trophy' }))); return; }
    const team = st.teams[st.teamId]; const tname = sum.team.name; const review = sum.review || null;
    const has = (id) => !!getScreen(id);
    const go = (id, params) => () => ctx.nav(id, params);
    const body = h('div.se-body'); const stepBar = h('div.se-steps'); const foot = h('div.se-foot');

    // ------------------------------------------------------------------ 1. review
    function reviewStep() {
      const ch = sum.champions;
      const champs = ch ? h('div.se-champs',
        h('div.se-champ', { style: { '--tc': teamInfo(ch.driverTeam).color } }, h('span.section-title', `${season} world champion`), ui.driver(ch.driver, { size: 56 })),
        h('div.se-champ', { style: { '--tc': teamInfo(ch.constructor).color } }, h('span.section-title', 'Constructors champion'), ui.teamBadge(ch.constructor, { size: 'lg', name: 'full' })))
        : ui.note(`The ${season} season is still running. This is the picture after ${st.round} of ${st.calendar.length} rounds.`, 'info');
      const t = sum.team;
      const stats = h('div.se-stats',
        ui.stat({ label: 'Constructors', value: ordinal(t.pos), sub: review && review.target ? `Target ${ordinal(review.target)}` : null, tone: review && t.pos <= review.target ? 'pos' : null, size: 'lg' }),
        ui.stat({ label: 'Points', value: String(t.points), size: 'lg' }),
        ui.stat({ label: 'Wins', value: String(t.wins), size: 'lg' }),
        ui.stat({ label: 'Podiums', value: String(t.podiums), size: 'lg' }),
        ui.stat({ label: 'Poles', value: String(t.poles), size: 'lg' }));
      const drivers = ui.table({ dense: true, rows: t.drivers, columns: [
        { key: 'pos', label: 'Pos', width: '52px', render: (r) => ui.pos(r.pos) },
        { key: 'name', label: 'Driver', render: (r) => ui.driver(r.id, { size: 34, sub: `${r.wins} ${r.wins === 1 ? 'win' : 'wins'} · ${r.podiums} ${r.podiums === 1 ? 'podium' : 'podiums'} · ${r.poles} ${r.poles === 1 ? 'pole' : 'poles'}` }) },
        { key: 'points', label: 'Points', num: true, render: (r) => h('b', r.points) }] });
      const res = (o) => (o ? (o.status && o.status !== 'FIN' ? h('span.se-res.dnf', o.status) : h('span.se-res', { class: o.pos === 1 ? 'p1' : o.pos <= 3 ? 'pod' : o.points > 0 ? 'pts' : null }, `P${o.pos}`)) : h('span.se-res.none', ''));
      const ids = t.drivers.map((d) => d.id);
      const rounds = ui.table({ dense: true, maxHeight: 420, rows: sum.rounds, empty: 'No races run yet.', columns: [
        { key: 'round', label: 'Rd', width: '40px', num: true },
        { key: 'name', label: 'Grand Prix', render: (r) => h('span.se-gp', ui.flag(r.cc, { size: 14 }), shortGp(r.name)) },
        { key: 'winner', label: 'Winner', hide: 'sm', render: (r) => (r.winner ? ui.driver(r.winner, { photo: false, code: true, team: false }) : '') },
        { key: 'cond', label: 'Weather', hide: 'sm', render: (r) => (r.cond && r.cond !== 'dry' ? ui.pill(r.cond === 'wet' ? 'Wet' : 'Mixed', 'info') : h('span.muted', 'Dry')) },
        ...[0, 1].map((i) => ({ key: `d${i}`, label: ids[i] ? driverInfo(ids[i]).code || `Car ${i + 1}` : `Car ${i + 1}`, num: true, render: (r) => res(ids[i] ? r.own.find((o) => o.driverId === ids[i]) || r.own[i] : r.own[i]) })),
        { key: 'pts', label: 'Pts', num: true, render: (r) => h('b', r.own.reduce((a, o) => a + (o.points || 0), 0)) }] });
      return h('div.stack-lg.stack', champs, stats,
        ui.grid({ cols: '1-2' }, ui.card({ title: 'Your drivers', pad: false }, drivers),
          ui.card({ title: 'Final standings', actions: ui.btn('Full tables', { kind: 'ghost', size: 'sm', onClick: go('standings') }), pad: false },
            ui.table({ dense: true, maxHeight: 260, rows: sum.table.constructors, rowClass: (r) => (r.id === st.teamId ? 'is-player' : ''), columns: [
              { key: 'pos', label: 'Pos', width: '52px', render: (r) => ui.pos(r.pos) }, { key: 'name', label: 'Team', render: (r) => ui.teamBadge(r.id, { size: 'sm', name: 'short' }) },
              { key: 'wins', label: 'Wins', num: true, hide: 'sm' }, { key: 'points', label: 'Points', num: true, render: (r) => h('b', r.points) }] }))),
        ui.card({ title: 'Race by race', pad: false }, rounds));
    }

    // ------------------------------------------------------------------ 2. prize money
    function prizeStep() {
      const p = sum.prize; const f = sum.finance;
      const cats = (S.CATS || {}); const lab = (kind, k) => ((cats[kind] || {})[k]) || k;
      const items = (obj, kind, color) => Object.entries(obj || {}).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ label: lab(kind, k), value: v, color }));
      const rows = sum.table.constructors.map((r) => ({ ...r, prize: safe(() => S.prizeFor(r.pos, p.season, r.id, p.teams || (S.teamIds ? S.teamIds(st).length : 11)), 0) }));   // the fund is shared between the teams that are paid, 11 or 12
      return h('div.stack-lg.stack',
        h('div.se-prize',
          h('div', h('span.section-title', `Prize money for ${ordinal(p.pos)} in ${season}`), h('b.num', fmtMoney(p.amount)),
            h('p.muted', `Paid in ten instalments from March ${p.season}. It is the largest single line of next year's income.`)),
          h('div.se-stats',
            ui.stat({ label: `Income ${season}`, value: fmtMoney(f.incomeTotal) }), ui.stat({ label: `Costs ${season}`, value: fmtMoney(f.costsTotal) }),
            ui.stat({ label: 'Result', value: fmtMoney(f.incomeTotal - f.costsTotal), tone: f.incomeTotal - f.costsTotal >= 0 ? 'pos' : 'neg' }), ui.stat({ label: 'Cash today', value: fmtMoney(f.cash), tone: f.cash < 0 ? 'neg' : null }))),
        ui.card({ title: 'Cost cap', sub: `${fmtMoney(f.capSpend)} spent of ${fmtMoney(f.cap)}` },
          ui.bar({ value: f.capSpend, max: Math.max(f.cap, f.capSpend), marker: f.cap, height: 10, tone: f.capSpend > f.cap ? 'neg' : f.capSpend > f.cap * 0.97 ? 'warn' : null,
            label: f.capSpend > f.cap ? `Over by ${fmtMoney(f.capSpend - f.cap)}` : `${fmtMoney(f.cap - f.capSpend)} unused`, right: `${Math.round((f.capSpend / f.cap) * 100)}%` }),
          f.capSpend > f.cap ? ui.note('The team finished over the cap. The FIA sets the penalty in its review.', 'neg') : null),
        ui.grid({ cols: 2 },
          ui.card({ title: 'Where the money came from' }, ui.chart.bars({ items: items(f.income, 'income', 'var(--c-pos)'), format: fmtMoney })),
          ui.card({ title: 'Where it went' }, ui.chart.bars({ items: items(f.costs, 'costs', 'var(--team-r)'), format: fmtMoney }))),
        ui.card({ title: `Prize money paid in ${p.season}`, sub: 'By final constructors position. Historic teams receive an extra payment.', pad: false },
          ui.table({ dense: true, rows, rowClass: (r) => (r.id === st.teamId ? 'is-player' : ''), columns: [
            { key: 'pos', label: 'Pos', width: '52px', render: (r) => ui.pos(r.pos) }, { key: 'name', label: 'Team', render: (r) => ui.teamBadge(r.id, { size: 'sm', name: 'short' }) },
            { key: 'points', label: 'Points', num: true, hide: 'sm' }, { key: 'prize', label: 'Prize', num: true, render: (r) => h('b', fmtMoney(r.prize)) }] })),
        h('div.row', ui.btn('Open finance', { kind: 'ghost', icon: 'wallet', onClick: go('finance') })));
    }

    // ------------------------------------------------------------------ 3. board verdict
    function boardStep() {
      if (!review && ((st.board && st.board.since) || 0) > season) return ui.empty({ title: `No ${season} verdict for you here`, text: `You joined after the ${season} review. The first review with ${teamInfo(st.teamId).short} comes at the end of ${next}.`, icon: 'landmark' });
      if (!review) return ui.empty({ title: 'No verdict yet', text: 'The board reviews the season after the last race.', icon: 'landmark' });
      const [label, tone] = verdict(review);
      const d = Math.round(review.after - review.before);
      return h('div.stack-lg.stack',
        h('div.se-verdict', h('div.board-grade', h('b', review.grade), h('span', 'Grade')),
          h('div.stack', h('div.row', ui.pill(label, tone), h('span.muted', `Finished ${ordinal(review.pos)}, target ${ordinal(review.target)}`)), h('p.se-verdict-text', review.text),
            off ? h('p.muted', `Confidence ${Math.round(review.before)}% to ${Math.round(review.after)}% (${d >= 0 ? '+' : ''}${d}).`) : h('p.muted', 'This is where the review stands today. It is settled after the last race.'))),
        ui.card({ title: 'Objectives', pad: false }, ui.table({ dense: true, rows: review.objectives || [], columns: [
          { key: 'status', label: '', width: '36px', render: (o) => h('span', { class: o.status === 'met' ? 'tone-pos' : o.status === 'failed' ? 'tone-neg' : 'tone-warn' }, ui.icon(o.status === 'met' ? 'circle-check' : o.status === 'failed' ? 'x' : 'clock', { size: 16 })) },
          { key: 'text', label: 'Objective', cls: 'wrap' }, { key: 'valueText', label: 'Result', num: true, render: (o) => h('b', o.valueText || '') }] })),
        ui.note(`The board sets new objectives when the ${next} season starts. A better finish raises the target and the budget.`, 'info'),
        h('div.row', ui.btn('Open board', { kind: 'ghost', icon: 'landmark', onClick: go('board') })));
    }

    // ------------------------------------------------------------------ 4. contracts
    function expiring() {
      const drivers = [];
      const add = (id, seat) => { const d = id && st.drivers ? st.drivers[id] : null; if (!d || !d.contract) return; if (d.contract.end <= season || d.retiring || (d.next && d.next.team !== st.teamId)) drivers.push({ id, seat, d }); };
      (team.drivers || []).forEach((id) => add(id, 'race')); add(team.reserve, 'reserve'); (team.academy || []).forEach((id) => add(id, 'academy'));
      const staff = [];
      const s = team.staff || {};
      for (const k of ['td', 'aero', 'sd']) if (s[k] && st.staff && st.staff[s[k]] && st.staff[s[k]].end <= season) staff.push({ role: k, p: st.staff[s[k]] });
      for (const id of s.re || []) if (id && st.staff && st.staff[id] && st.staff[id].end <= season) staff.push({ role: 're', p: st.staff[id] });
      const partners = safe(() => COMM.renewals(st), null) || (team.sponsors || []).filter((d) => d.end <= season && d.value > 0);
      const engine = team.engine && team.engine.end != null && team.engine.end <= season ? team.engine : null;
      return { drivers, staff, partners, engine };
    }
    // Who is in which seat next year as things stand today: this year's line-up, with every signed change applied.
    function lineupNext() {
      const D = st.drivers || {}; const get = (id) => (id ? D[id] : null);
      const incoming = Object.keys(D).filter((id) => D[id].next && D[id].next.team === st.teamId);
      const stays = (id) => { const d = get(id); if (!d || d.retiring) return false; if (d.next) return d.next.team === st.teamId; return !!(d.contract && d.contract.end > season); };
      const taken = new Set();
      const race = (team.drivers || []).slice(0, 2).map((id) => {
        const inc = incoming.find((x) => x !== id && D[x].next.seat === 'race' && D[x].next.replaces === id && !taken.has(x));
        if (inc) { taken.add(inc); return { id: inc, how: 'new', end: D[inc].next.end, replaces: id }; }
        const d = get(id); if (d && d.next && d.next.team === st.teamId && d.next.seat !== 'race') return { id: null };
        if (stays(id)) return { id, how: d.next ? 'renewed' : 'contract', end: d.next ? d.next.end : d.contract.end };
        return { id: null };
      });
      while (race.length < 2) race.push({ id: null });
      for (const seat of race) if (!seat.id) { const inc = incoming.find((x) => D[x].next.seat === 'race' && !taken.has(x) && !race.some((r) => r.id === x)); if (inc) { taken.add(inc); Object.assign(seat, { id: inc, how: (team.drivers || []).includes(inc) ? 'renewed' : 'new', end: D[inc].next.end }); } }
      let reserve = { id: null };
      const incR = incoming.find((x) => D[x].next.seat === 'reserve' && !race.some((r) => r.id === x));
      const moved = race.map((r) => r.replaces).find((id) => { const by = incoming.find((x) => D[x].next.replaces === id); return by && D[by].next.then === 'reserve'; });
      if (incR) reserve = { id: incR, how: incR === team.reserve ? 'renewed' : (team.drivers || []).includes(incR) ? 'moved' : 'new', end: D[incR].next.end };
      else if (moved) reserve = { id: moved, how: 'moved', end: get(moved) && get(moved).contract ? get(moved).contract.end : null };
      else if (team.reserve && stays(team.reserve) && !race.some((r) => r.id === team.reserve)) reserve = { id: team.reserve, how: 'contract', end: get(team.reserve).contract.end };
      return { race, reserve, changed: race.some((r) => r.how === 'new') || ['new', 'moved'].includes(reserve.how) };
    }
    function lineupCard() {
      const L = safe(lineupNext, null); if (!L) return null;
      const HOW = { new: ['New signing', 'pos'], renewed: ['Renewed', 'pos'], moved: ['Moves to reserve', 'info'], contract: ['Under contract', 'neutral'] };
      const seat = (label, r) => h('div.se-seat', h('small', label),
        r.id ? ui.driver(r.id, { size: 36, team: false, sub: r.end ? `To ${r.end}` : null }) : h('div.se-seat-open', ui.icon('user', { size: 18 }), h('span', 'Open seat')),
        r.id ? ui.pill(HOW[r.how][0], HOW[r.how][1]) : ui.pill('To fill', 'warn'),
        r.replaces ? h('span.muted.se-seat-note', `Replaces ${driverInfo(r.replaces).last || 'the current driver'}`) : null);
      return ui.card({ title: `${next} line-up`, sub: 'As signed today', actions: has('drivers') ? ui.btn('Drivers', { kind: 'secondary', size: 'sm', iconRight: 'arrow-right', onClick: go('drivers') }) : null },
        h('div.se-seats', seat('Race seat', L.race[0]), seat('Race seat', L.race[1]), seat('Reserve', L.reserve)));
    }
    function contractsStep() {
      const x = expiring(); const none = (t) => h('p.muted.se-none', t);
      const isAgreed = (d) => !!(d && d.retiring && PEOPLE && PEOPLE.retireAgreed && safe(() => PEOPLE.retireAgreed(st, d), false));   // Update 15: nothing left to decide about him
      const dstat = (r) => (r.d.retiring ? (isAgreed(r.d) ? ui.pill('Retires, agreed') : ui.pill('Retiring', 'warn')) : r.d.next && r.d.next.team !== st.teamId ? ui.pill(`Joining ${teamInfo(r.d.next.team).short || 'another team'}`, 'neg') : r.d.next ? ui.pill(`Signed for ${next}`, 'pos') : ui.pill(`Ends ${r.d.contract.end}`, 'warn'));
      return h('div.stack-lg.stack',
        h('p.se-lead', `Contracts that end with the ${season} season. Anyone not renewed by 31 December leaves. Empty seats and posts are filled for you with the best person who will sign, so decide the ones that matter.`),
        lineupCard(),
        ui.grid({ cols: 2 },
          ui.card({ title: 'Drivers', sub: ((n) => (n ? `${n} to settle` : null))(x.drivers.filter((r) => !isAgreed(r.d)).length), actions: has('drivers') ? ui.btn('Drivers', { kind: 'secondary', size: 'sm', iconRight: 'arrow-right', onClick: go('drivers') }) : null, pad: !x.drivers.length },
            x.drivers.length ? ui.table({ dense: true, rows: x.drivers, onRow: has('drivers') ? () => ctx.nav('drivers') : null, columns: [
              { key: 'name', label: 'Driver', render: (r) => ui.driver(r.id, { size: 30, sub: SEAT[r.seat] }) },
              { key: 'salary', label: 'Salary', num: true, hide: 'sm', render: (r) => fmtMoney(r.d.contract.salary || 0) },
              { key: 'st', label: 'Status', num: true, render: dstat }] }) : none('Every driver is under contract for next season.')),
          ui.card({ title: 'Senior staff', sub: x.staff.length ? `${x.staff.length} to settle` : null, actions: has('staff') ? ui.btn('Staff', { kind: 'secondary', size: 'sm', iconRight: 'arrow-right', onClick: go('staff') }) : null, pad: !x.staff.length },
            x.staff.length ? ui.table({ dense: true, rows: x.staff, onRow: has('staff') ? () => ctx.nav('staff') : null, columns: [
              { key: 'name', label: 'Name', render: (r) => h('div.se-person', h('b', r.p.name), h('small', ROLE[r.role] || r.role)) },
              { key: 'rating', label: 'Rating', num: true, render: (r) => ui.rating(Math.round(r.p.rating && r.p.rating.overall != null ? r.p.rating.overall : r.p.rating), { size: 'sm' }) },
              { key: 'salary', label: 'Salary', num: true, hide: 'sm', render: (r) => fmtMoney(r.p.salary || 0) }] }) : none('No senior contract ends this year.'))),
        ui.grid({ cols: 2 },
          ui.card({ title: 'Partners', sub: x.partners.length ? `${fmtMoney(x.partners.reduce((a, d) => a + (d.value || 0), 0))} a year at stake` : null, actions: has('sponsors') ? ui.btn('Partners', { kind: 'secondary', size: 'sm', iconRight: 'arrow-right', onClick: go('sponsors') }) : null, pad: !x.partners.length },
            x.partners.length ? ui.table({ dense: true, maxHeight: 320, rows: x.partners, onRow: has('sponsors') ? () => ctx.nav('sponsors') : null, columns: [
              { key: 'brand', label: 'Partner', render: (d) => h('div.se-brand', ui.logo(d.brand, { h: 18, maxW: 84 }), h('span', brandName(d.brand))) },
              { key: 'tier', label: 'Tier', hide: 'sm', render: (d) => h('span.cap', d.tier) },
              { key: 'value', label: 'A year', num: true, render: (d) => h('b', fmtMoney(d.value || 0)) }] }) : none('No partner deal ends this year.')),
          ui.card({ title: 'Power unit', actions: has('engine') ? ui.btn('Engine', { kind: 'secondary', size: 'sm', iconRight: 'arrow-right', onClick: go('engine') }) : null },
            (() => { const e = team.engine || {}; const sup = safe(() => CAR.engineOf(st, st.teamId), null); const name = (sup && (sup.name || sup.maker)) || e.supplier || '';
              const makers = safe(() => CAR.engineList(st), []); const maker = (id) => { const m = makers.find((x) => x.id === id); return m ? m.name || m.maker : String(id || ''); };
              const terms = (d) => [['Supplier', maker(d.supplier) || String(name)], ['Deal', d.works ? (d.supplier !== e.supplier || !e.works ? 'Works partnership' : 'Works team') : 'Customer'],
                ['Runs to', d.end == null ? 'Open ended' : String(d.end)],
                d.fee ? ['Fee', `${fmtMoney(d.fee)} a year`] : null, d.funding ? ['Funding from the maker', `${fmtMoney(d.funding)} a year`] : null, d.naming ? ['Naming rights', `${fmtMoney(d.naming)} a year`] : null].filter(Boolean);
              const n = e.next && (e.next.start == null || e.next.start <= season + 1) ? e.next : null;
              if (n) return h('div.stack',
                h('h4.section-title', `From ${n.start || next}`), ui.kv(terms(n), { dense: true }),
                ui.note(n.supplier === e.supplier ? `The new deal with ${maker(n.supplier)} is signed for ${n.start || next}.` : `Signed. ${maker(n.supplier)} replaces ${String(name)} for ${n.start || next}.`, 'pos'),
                h('p.muted', `${season}: ${String(name)}, ${e.works ? 'works team' : `customer at ${fmtMoney(e.fee || 0)} a year`}.`));
              return h('div.stack', ui.kv(terms({ ...e, supplier: e.supplier }).map((r) => (r[0] === 'Supplier' ? ['Supplier', String(name)] : r)), { dense: true }),
                x.engine ? ui.note(`The supply deal ends this year. Agree one for ${next} before the season starts.`, 'warn') : h('p.muted', e.works ? 'You build your own power unit.' : `Supply is agreed for ${next}.`)); })())));
    }

    // ------------------------------------------------------------------ 5. plan
    function planStep() {
      const x = expiring(); const issues = safe(() => PEOPLE.lineupIssues(st), []);
      const rename = safe(() => COMM.canRename(st), null);
      const dIss = issues.filter((i) => i.screen === 'drivers' && i.level !== 'info'); const sIss = issues.filter((i) => i.screen === 'staff' && i.level !== 'info');
      const item = (n, id, title, text, status, tone, params) => h('li.se-task', { class: has(id) && 'link', onClick: has(id) ? () => ctx.nav(id, params) : null },
        h('i.se-task-n', n), h('div.se-task-main', h('b', title), h('span', text)), status ? ui.pill(status, tone) : null, has(id) ? ui.icon('chevron-right', { size: 18 }) : null);
      const openD = x.drivers.filter((r) => r.seat !== 'academy' && !(r.d.next && r.d.next.team === st.teamId) && !(r.d.retiring && safe(() => PEOPLE.retireAgreed(st, r.d), false))).length;
      const list = [
        item(1, 'drivers', 'Drivers', dIss.length ? dIss.map((i) => i.text).join(' ') : `Race seats, reserve and academy for ${next}.`, dIss.length || openD ? `${Math.max(dIss.length, openD)} to settle` : 'Set', dIss.length || openD ? 'warn' : 'pos'),
        item(2, 'staff', 'Staff', sIss.length ? sIss.map((i) => i.text).join(' ') : 'Technical director, aerodynamics, race engineers and sporting director.', sIss.length || x.staff.length ? `${Math.max(sIss.length, x.staff.length)} to settle` : 'Set', sIss.length || x.staff.length ? 'warn' : 'pos'),
        item(3, 'engine', 'Power unit', team.engine && team.engine.works ? 'Works programme. Set next year\'s investment.' : `Supply for ${next} and beyond.`, x.engine && !(team.engine && team.engine.next) ? 'Deal needed' : 'Set', x.engine && !(team.engine && team.engine.next) ? 'warn' : 'pos'),
        item(4, 'sponsors', 'Partners', x.partners.length ? `${x.partners.length} ${x.partners.length === 1 ? 'deal ends' : 'deals end'} this year, worth ${fmtMoney(x.partners.reduce((a, d) => a + (d.value || 0), 0))}. Renew them or sign replacements.` : 'Look for new partners while the cars are being repainted.', x.partners.length ? `${x.partners.length} ending` : 'Set', x.partners.length ? 'warn' : 'pos'),
        item(5, 'livery', 'Livery', `Colours, finish and where each partner sits on the ${next} car.`, null, null),
        item(6, 'sponsors', 'Team name', rename && rename.ok === false && rename.reason ? rename.reason : `The winter is the time to change the entry name, for example for a new title partner.`, null, null, { tab: 'naming' }),
        item(7, 'development', 'Next year\'s car', `Development carries over. Check what the factory is working on for ${next}.`, null, null),
      ];
      // the grid has room: a team of your own can be entered between any two seasons
      const entry = game.teamEntry ? safe(() => game.teamEntry(st), null) : null;
      if (entry && entry.ok) list.push(item(8, 'newteam', 'Found a twelfth team', `The FIA takes one more entry for ${entry.season}. Name it, choose its engine maker, title partner and livery, and run it yourself or stay at ${teamInfo(st.teamId).short}.`, 'Open', 'info'));
      return h('div.stack-lg.stack',
        h('p.se-lead', `Work through the list, in any order. Nothing is forced: whatever you leave is handled by your staff when ${next} starts.`),
        h('ol.se-tasks', list),
        h('div.se-start', h('div', h('b', `Start the ${next} season`), h('span', st.date < `${season}-12-31` ? `Time runs on to 31 December (${fmtDate(st.date)} today). Decisions that come up on the way stop the clock.` : 'Everything above is taken as it stands today.')),
          ui.btn(`Start ${next}`, { kind: 'primary', size: 'lg', iconRight: 'arrow-right', onClick: start })));
    }
    async function start() {
      for (let i = 0; i < 80; i++) {
        if (shell.state !== st || st.phase !== 'offseason') return;
        const r = await shell.continue();
        if (!r || r.stop === 'decision' || r.stop === 'newSeason' || r.stop === 'weekend' || r.stop === 'seasonEnd') return;
        if (!r.days) return;
      }
    }

    const RENDER = { review: reviewStep, prize: prizeStep, board: boardStep, contracts: contractsStep, plan: planStep };
    const steps = off ? STEPS : STEPS.slice(0, 3);
    function draw(scroll) {
      if (!steps.some(([id]) => id === step)) step = 'review';
      const i = steps.findIndex(([id]) => id === step);
      mount(stepBar, ui.tabs({ kind: 'pill', active: step, tabs: steps.map(([id, label], n) => ({ id, label: id === 'plan' ? `Plan ${next}` : label })), onChange: (id) => { step = id; draw(true); } }));
      mount(body, RENDER[step]());
      // The board verdict and the list of ending contracts are shown in full here, so their inbox notes no longer hold up Continue.
      if (off && (step === 'board' || step === 'contracts')) {
        const seen = (st.inbox || []).filter((m) => m.decision && !m.read && m.link && (step === 'board' ? m.link.screen === 'board' && /^Season review/.test(m.title || '') : /contracts? (ending|expiring)/i.test(m.title || '')));
        if (seen.length) { for (const m of seen) m.read = true; ctx.changed(); }
      }
      mount(foot, i > 0 ? ui.btn(steps[i - 1][1], { kind: 'ghost', icon: 'chevron-left', onClick: () => { step = steps[i - 1][0]; draw(true); } }) : h('span'),
        i < steps.length - 1 ? ui.btn(`Next: ${steps[i + 1][0] === 'plan' ? `plan ${next}` : steps[i + 1][1].toLowerCase()}`, { kind: 'primary', iconRight: 'arrow-right', onClick: () => { step = steps[i + 1][0]; draw(true); } }) : h('span'));
      if (scroll) { const sc = root.closest('.main') || document.scrollingElement; if (sc && sc.scrollTo) sc.scrollTo({ top: 0 }); }
    }
    root.append(ui.page({ kicker: tname, title: off || sum.champions ? `${season} season review` : `${season} season so far`, sub: off ? `The off-season runs to 31 December. Then ${next} begins.` : null }, stepBar, body, foot));
    draw(false);
  },
});
