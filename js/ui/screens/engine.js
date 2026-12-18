// Engine (fm_car_dept): the power unit in the car, the supply contract, every maker in Formula 1 and the manufacturers outside
// it that could be brought in as a works partner.
import { h, ui, registerScreen, fmtMoney, teamInfo, ordinal, hasLogo, mount } from '../kit.js';
import * as C from '../../mgr/car.js';

const CSS = `
.engine-root { display: flex; flex-direction: column; gap: var(--s-4); min-width: 0; }
.engine-cq { container-type: inline-size; }
.engine-nw { white-space: nowrap; }
.engine-root .stat-value, .engine-root .card-sub { white-space: nowrap; }
.engine-top { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--s-4); align-items: start; }
@container content (min-width: 720px) { .engine-top { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); } }
@container content (min-width: 940px) { .engine-top { grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); } }
.engine-maker { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; grid-template-areas: 'logo name rating' 'logo sub rating'; gap: 2px 14px; align-items: center; }
.engine-maker-logo { grid-area: logo; min-width: 72px; height: 56px; padding: 0 14px; display: flex; align-items: center; justify-content: center; background: rgba(255, 255, 255, 0.05); border: 1px solid var(--c-line); border-radius: 6px; }
.engine-maker > b { grid-area: name; align-self: end; font-family: var(--font-display); font-size: 22px; font-weight: 700; letter-spacing: 0.02em; text-transform: uppercase; line-height: 1.1; color: #fff; }
.engine-maker > small { grid-area: sub; align-self: start; font-size: 13px; line-height: 1.35; color: var(--c-muted); }
.engine-maker > small .flag { margin-right: 6px; vertical-align: -1px; }
.engine-maker > .rating { grid-area: rating; }
@container (max-width: 460px) { .engine-maker { grid-template-areas: 'logo name rating' 'sub sub sub'; row-gap: 8px; } .engine-maker > b { align-self: center; } }
@container (max-width: 340px) { .engine-maker { grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: 'logo rating' 'name name' 'sub sub'; } .engine-maker-logo { justify-self: start; } }
.engine-attrs { display: grid; grid-template-columns: minmax(0, max-content) minmax(48px, 1fr) max-content max-content; gap: 12px; align-items: center; }
.engine-attr { display: contents; }
.engine-attr b { font-weight: 600; line-height: 1.2; }
.engine-attr strong { font-family: var(--num); font-size: 20px; font-weight: 700; text-align: right; font-variant-numeric: tabular-nums; }
.engine-attr em { font-style: normal; font-family: var(--num); font-size: 13px; color: var(--c-muted); text-align: right; white-space: nowrap; }
.engine-track { position: relative; height: 10px; background: rgba(255, 255, 255, 0.09); border-radius: 2px; min-width: 0; }
.engine-track i { position: absolute; left: 0; top: 0; bottom: 0; background: var(--team-r); border-radius: 2px; }
.engine-track b { position: absolute; top: -4px; bottom: -4px; width: 2px; margin-left: -1px; background: rgba(255, 255, 255, 0.55); }
.engine-track b.best { background: #fff; }
.engine-track em { position: absolute; top: 0; bottom: 0; background: color-mix(in srgb, var(--c-warn) 50%, transparent); border-radius: 2px; }
.engine-track em + b { background: var(--c-warn); }
.engine-legend { display: flex; flex-wrap: wrap; gap: 6px 18px; font-size: 12px; color: var(--c-muted); }
.engine-legend span { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
.engine-legend i { display: inline-block; width: 14px; height: 6px; background: var(--team-r); border-radius: 1px; }
.engine-legend i.avg { width: 2px; height: 12px; background: rgba(255, 255, 255, 0.55); } .engine-legend i.best { width: 2px; height: 12px; background: #fff; } .engine-legend i.range { background: color-mix(in srgb, var(--c-warn) 50%, transparent); }
.engine-lap { display: flex; flex-direction: column; gap: 2px; padding: 10px 12px; background: var(--c-panel-2); border: 1px solid var(--c-line); border-radius: 6px; font-size: 13px; line-height: 1.4; color: var(--c-muted); }
.engine-lap strong { font-family: var(--num); font-size: 16px; font-weight: 700; color: #fff; font-variant-numeric: tabular-nums; }
.engine-sup-name small.engine-lapnote { color: var(--c-text-2); font-variant-numeric: tabular-nums; } .engine-sup-name small.engine-lapnote.is-best { color: var(--c-pos); }
.engine-next { background: var(--c-panel-2); border: 1px solid var(--c-line); border-left: 3px solid var(--team-r); border-radius: 6px; padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; font-size: 14px; color: var(--c-text-2); }
.engine-next b { color: #fff; }
.engine-next-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 12px; }
.engine-seg .seg-block { display: grid; grid-template-columns: repeat(var(--n, 4), minmax(0, 1fr)); }
.engine-seg .seg-block .seg-opt { min-width: 0; padding-left: 4px; padding-right: 4px; }
@container (max-width: 330px) { .engine-seg.engine-seg-money .seg-block { grid-template-columns: repeat(2, minmax(0, 1fr)); } .engine-seg.engine-seg-stack .seg-block { grid-template-columns: minmax(0, 1fr); } }
.engine-list { display: flex; flex-direction: column; }
.engine-sup { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; grid-template-areas: 'name name rating' 'mini mini mini' 'teams teams teams' 'fee btn btn'; gap: 10px 16px; align-items: center; padding: 14px 0; border-top: 1px solid var(--c-line); }
.engine-sup:first-child { border-top: 0; padding-top: 2px; } .engine-sup:last-child { padding-bottom: 2px; }
.engine-sup.is-mine { background: color-mix(in srgb, var(--team-r) 9%, transparent); box-shadow: inset 3px 0 0 var(--team-r); border-radius: 4px; margin: 0 -8px; padding-left: 11px; padding-right: 8px; border-top-color: transparent; }
.engine-sup.is-mine + .engine-sup { border-top-color: transparent; }
.engine-sup-name { grid-area: name; display: flex; align-items: center; gap: 12px; min-width: 0; }
.engine-sup-logo { flex: none; width: 76px; height: 40px; display: flex; align-items: center; justify-content: center; background: rgba(255, 255, 255, 0.05); border: 1px solid var(--c-line); border-radius: 5px; padding: 0 8px; }
.engine-sup-logo .logo-img { max-width: 58px !important; max-height: 24px; object-fit: contain; }
.engine-sup-logo .engine-mark .logo-img { max-height: 32px; }
.engine-sup-name > span { display: flex; flex-direction: column; min-width: 0; }
.engine-sup-name b { font-weight: 700; font-size: 15px; color: #fff; display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; } .engine-sup-name small { font-size: 12px; line-height: 1.3; color: var(--c-muted); }
.engine-sup > .rating { grid-area: rating; justify-self: end; }
.engine-mini { grid-area: mini; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; font-size: 11px; color: var(--c-muted); text-transform: uppercase; letter-spacing: 0.08em; font-family: var(--font-display); font-weight: 600; white-space: nowrap; }
.engine-mini strong { display: block; font-family: var(--num); font-size: 16px; color: #fff; letter-spacing: 0; font-variant-numeric: tabular-nums; }
.engine-teams { grid-area: teams; display: flex; flex-wrap: wrap; gap: 4px 6px; align-items: center; min-width: 0; }
.engine-teams small { font-size: 12px; color: var(--c-muted); white-space: nowrap; }
.engine-fee { grid-area: fee; font-family: var(--num); font-size: 16px; font-weight: 600; color: #fff; white-space: nowrap; font-variant-numeric: tabular-nums; } .engine-fee small { font-family: var(--font-body); font-size: 12px; font-weight: 400; color: var(--c-muted); margin-left: 6px; }
.engine-sup.no-act .engine-fee { grid-column-end: btn-end; }
.engine-sup-btn { grid-area: btn; justify-self: end; min-width: 96px; } .engine-sup-btn .btn, .engine-sup-btn .has-tip { width: 100%; }
@container (min-width: 440px) {
  .engine-sup { grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr) auto auto; grid-template-areas: 'name name rating btn' 'mini teams teams fee'; gap: 10px 18px; }
  .engine-fee { text-align: right; } .engine-fee small { display: block; margin-left: 0; }
}
@container (min-width: 700px) {
  .engine-sup { grid-template-columns: minmax(190px, 1.4fr) auto minmax(150px, 1fr) auto auto; grid-template-areas: 'name rating mini fee btn' 'name rating teams teams btn'; gap: 6px 20px; }
}
@container (min-width: 920px) {
  .engine-sup { grid-template-columns: minmax(200px, 1.3fr) auto minmax(150px, 1fr) minmax(130px, 1fr) auto auto; grid-template-areas: 'name rating mini teams fee btn'; gap: 10px 20px; }
}
.engine-pros { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 290px), 1fr)); gap: var(--s-4); align-items: stretch; }
.engine-pro { display: flex; flex-direction: column; gap: 12px; flex: 1 1 auto; }
.engine-pro-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px; }
.engine-pro-logo { height: 52px; min-width: 88px; padding: 0 14px; display: flex; align-items: center; justify-content: center; background: rgba(255, 255, 255, 0.05); border: 1px solid var(--c-line); border-radius: 6px; }
.engine-pro h3 { font-family: var(--font-display); font-size: 20px; font-weight: 700; letter-spacing: 0.02em; text-transform: uppercase; line-height: 1.1; color: #fff; }
.engine-pro h3 small { display: block; font-family: var(--font-body); font-size: 12px; font-weight: 400; color: var(--c-muted); letter-spacing: 0; text-transform: none; margin-top: 2px; }
.engine-basis { font-size: 13px; line-height: 1.4; color: var(--c-muted); }
.engine-pro-bars { display: flex; flex-direction: column; gap: 12px; margin-top: auto; }
.engine-pro-foot { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px; padding-top: 4px; }
.engine-pro-foot div { display: flex; flex-direction: column; font-size: 12px; color: var(--c-muted); white-space: nowrap; }
.engine-pro-foot strong { font-family: var(--num); font-size: 18px; color: #fff; }
.engine-why { font-size: 12px; color: var(--c-muted); line-height: 1.35; }
.engine-dialog { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; }
.engine-dialog > div { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.engine-dialog > .engine-actions { flex-direction: row; }
@container content (min-width: 680px) { .engine-dialog { grid-template-columns: minmax(0, 5fr) minmax(0, 6fr); gap: 24px; } }
.engine-hint { font-size: 13px; color: var(--c-muted); line-height: 1.4; }
.engine-panel { background: var(--c-panel); border: 1px solid var(--c-line); border-radius: 8px; padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; }
.engine-score { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 8px 12px; }
.engine-score > div { white-space: nowrap; }
.engine-score strong { font-family: var(--num); font-size: 40px; font-weight: 700; line-height: 0.95; color: #fff; }
.engine-score span { font-size: 13px; color: var(--c-muted); }
.engine-factor { display: grid; grid-template-columns: minmax(0, 1fr) minmax(40px, 76px) max-content; gap: 4px 10px; align-items: center; font-size: 13px; color: var(--c-text-2); padding: 6px 0; border-top: 1px solid var(--c-line); }
.engine-factor:first-of-type { border-top: 0; }
@container content (max-width: 420px) { .engine-factor { grid-template-columns: minmax(0, 1fr) max-content; } .engine-factor .engine-fbar { grid-column: 1 / -1; grid-row: 2; width: 100%; } }
.engine-factor em { font-style: normal; font-family: var(--num); font-size: 14px; color: #fff; text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; min-width: 52px; }
.engine-factor em small { color: var(--c-muted); font-size: 12px; }
.engine-factor p { grid-column: 1 / -1; font-size: 12px; color: var(--c-muted); line-height: 1.35; }
.engine-fbar { height: 5px; background: rgba(255, 255, 255, 0.09); border-radius: 2px; overflow: hidden; } .engine-fbar i { display: block; height: 100%; background: var(--team-r); }
.engine-projs { display: grid; grid-template-columns: max-content minmax(40px, 1fr) max-content; gap: 10px 12px; align-items: center; font-size: 13px; color: var(--c-text-2); }
.engine-proj { display: contents; }
.engine-proj strong { font-family: var(--num); font-size: 15px; color: #fff; text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.engine-actions { position: sticky; bottom: -16px; display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 8px; margin: 4px 0 -16px; padding: 12px 0 16px; background: var(--c-panel-2); border-top: 1px solid var(--c-line); grid-column: 1 / -1; }
@container content (max-width: 560px) { .engine-actions .btn, .engine-actions .has-tip { flex: 1 1 auto; } }
.engine-counter { background: color-mix(in srgb, var(--c-warn) 10%, transparent); border: 1px solid color-mix(in srgb, var(--c-warn) 40%, transparent); border-radius: 6px; padding: 12px 14px; display: flex; flex-direction: column; gap: 6px; font-size: 14px; color: var(--c-text-2); }
.engine-counter b { color: #fff; }
`;
function style() { if (!document.getElementById('engine-style')) document.head.append(h('style', { id: 'engine-style' }, CSS)); }

const TEAM_MARK = { ferrari: 'ferrari', gm: 'cadillac' };     // makers whose badge is their own team's
const f1 = (v) => (Math.round(v * 10) / 10).toFixed(1);
const scale = (v, lo = 50, hi = 100) => Math.max(0, Math.min(100, ((v - lo) / (hi - lo)) * 100));
const ATTRS = [['power', 'Power'], ['energy', 'Energy recovery'], ['reliability', 'Reliability'], ['drivability', 'Drivability']];
const nw = (...c) => h('span.engine-nw', c);
const seg = (cls, n, opts) => { const el = ui.segmented({ block: true, ...opts }); el.classList.add('engine-seg'); if (cls) el.classList.add(cls); el.style.setProperty('--n', n); return el; };
const MOOD_TONE = { Keen: 'pos', 'Ready to sign': 'pos', Interested: 'info', Lukewarm: 'warn', Cold: 'neutral' };
function makerLogo(e, height = 26) {
  if (hasLogo(e.brand)) {
    const el = ui.logo(e.brand, { h: height, maxW: Math.round(height * 4.2) }); const im = el.querySelector('img');
    // a roundel or a star needs more height than a wordmark to carry the same weight in its plate
    const fit = () => { if (im.naturalWidth && im.naturalHeight && im.naturalWidth / im.naturalHeight < 1.7) { const big = Math.round(height * 1.5); im.style.height = big + 'px'; el.style.setProperty('--logo-h', big + 'px'); el.classList.add('engine-mark'); } };
    if (im) { if (im.complete) fit(); else im.addEventListener('load', fit, { once: true }); }
    return el;
  }
  if (TEAM_MARK[e.id]) return ui.teamBadge(TEAM_MARK[e.id], { size: height >= 26 ? 'lg' : 'md' });
  return ui.logo(e.brand, { h: height });
}

registerScreen({
  id: 'engine', title: 'Engine', group: 'car', order: 3, icon: 'zap',
  badge: (state) => { try { const eg = state.teams[state.teamId].engine; return eg.end != null && eg.end <= state.season && !eg.next ? 1 : null; } catch (e) { return null; } },
  render(root, ctx) {
    style();
    const st = ctx.state; if (!st) return;
    const id = st.teamId; const team = teamInfo(id);
    let m; try { m = C.engineMarket(st, id); } catch (e) { m = null; }
    if (!m) { root.append(ui.page({ title: 'Engine' }, ui.empty({ title: 'No power unit on record.', icon: 'zap' }))); return; }
    const done = () => { ctx.changed(); ctx.refresh(); };
    const me = m.me; const c = m.contract; const sup = m.suppliers;
    // seconds a lap against the best unit racing this season, the same scale as the Development screen
    let lap = null; try { lap = C.unitLap(st); } catch (e) { lap = null; }
    const lapOf = (eid) => (lap && lap.by[eid]) || null;
    const lapText = (eid) => { const u = lapOf(eid); return !u ? null : u.sec < 0.005 ? 'Fastest unit' : `${u.sec.toFixed(2)} s a lap off the best`; };
    const stat = (k) => { const vals = sup.map((s) => s.perf[k]); return { best: Math.max(...vals), avg: vals.reduce((a, b) => a + b, 0) / vals.length, rank: 1 + vals.filter((v) => v > me[k] + 0.05).length }; };

    // ---------- customer supply dialog ----------
    function openSupply(s) {
      let years = 3; const body = h('div.stack.engine-supply.engine-cq'); let close = () => {};
      const draw = () => {
        const q = C.supplyQuote(st, id, s.id, years);
        mount(body,
          h('div.engine-maker', h('div.engine-maker-logo', makerLogo(s, 28)), h('b', s.name), h('small', s.maker), ui.rating(s.rating, { size: 'lg' })),
          seg(null, 5, { label: 'Length of contract, years', value: years, onChange: (v) => { years = v; draw(); }, options: [1, 2, 3, 4, 5].map((y) => ({ value: y, label: String(y) })) }),
          ui.kv([
            ['Seasons', nw(q.start === q.end ? `${q.start}` : `${q.start} to ${q.end}`)],
            ['Supply fee', h('span.num.engine-nw', q.fee ? `${fmtMoney(q.fee)} a season` : 'No fee')],
            q.breakFee ? ['Break fee, current contract', h('span.num.tone-neg', fmtMoney(q.breakFee))] : null,
            !q.renew ? ['Against the current unit', [nw(`${f1(s.rating)} rating,`), ' ', nw(`yours is ${f1(me.rating)}`)]] : null,
            !q.renew && lapOf(s.id) && lapOf(me.id) ? ['Lap time', (() => { const d = Math.round((lapOf(me.id).sec - lapOf(s.id).sec) * 100) / 100; return h('span.num.engine-nw', { class: d > 0.005 ? 'tone-pos' : d < -0.005 ? 'tone-neg' : null }, Math.abs(d) < 0.005 ? 'Level with yours' : `About ${Math.abs(d).toFixed(2)} s a lap ${d > 0 ? 'faster' : 'slower'}`); })()] : null,
          ], { dense: true }),
          q.fit ? ui.note(`A switch signed this late costs about ${q.fit.power} points of power and ${q.fit.rel} of reliability in the first season while the installation is sorted.`, 'warn') : null,
          !q.renew && q.ok ? h('p.engine-hint', `The supply fee is the FIA price cap for customer units. It sits outside the team cost cap. The new unit goes in the ${q.start} car.`) : null,
          (q.reasons || []).map((r) => ui.note(r, 'neg')),
          h('div.engine-actions', ui.btn('Close', { kind: 'ghost', onClick: () => close() }),
            ui.btn(q.ok ? (q.renew ? `Extend to ${q.end}` : `Sign for ${q.start}`) : 'Cannot sign', { kind: 'primary', icon: 'check', disabled: !q.ok, title: q.ok ? null : q.reasons[0], onClick: () => {
              const r = C.signSupply(st, id, s.id, years);
              if (!r.ok) { ctx.toast(r.reason || 'The deal could not be signed.', 'neg'); draw(); return; }
              close(); ctx.toast(q.renew ? `${s.name} supply extended to ${q.end}.` : `${s.name} power signed for ${q.start}.`, 'pos'); done();
            } })));
      };
      draw();
      close = ctx.modal({ kicker: s.mine ? 'Renew supply' : 'Customer supply', title: s.mine ? `Stay with ${s.name}` : `Switch to ${s.name}`, body });
    }

    // ---------- works partnership pitch ----------
    function openPitch(p) {
      let offer = null; const body = h('div.engine-dialog'); let close = () => {}; let result = null;
      const right = h('div'); const actions = h('div.engine-actions');
      const range = (r, cur) => h('div.engine-track', h('i', { style: { width: scale(cur) + '%', opacity: 0.35 } }), h('em', { style: { left: scale(r.lo) + '%', width: Math.max(1, scale(r.hi) - scale(r.lo)) + '%' } }), h('b', { style: { left: scale(r.mid) + '%' } }));
      const factor = (x) => h('div.engine-factor', h('span', x.label), h('div.engine-fbar', h('i', { style: { width: Math.max(0, Math.min(100, (x.pts / x.max) * 100)) + '%' } })), h('em', f1(x.pts), h('small', ` / ${x.max}`)), x.note ? h('p', x.note) : null);
      // one offer to the maker; a counter-offer is loaded into the controls so its score and its numbers are what the screen shows
      const send = (terms) => {
        result = C.proposeWorks(st, id, p.id, terms);
        offer = result.status === 'counter' && result.counter ? { ...result.counter } : { ...terms };
        ctx.changed(); draw();
      };
      const paint = () => {
        const v = C.pitchView(st, id, p.id, offer); offer = { ...v.offer };
        const need = v.need; const ok = v.score >= need; const pr = v.projected;
        mount(right,
          h('div.engine-panel',
            h('div.engine-score', h('div', h('strong', f1(v.score)), h('span', ` of ${need} needed`)), v.canTalk || v.agreed ? ui.pill(v.mood, MOOD_TONE[v.mood] || 'neutral') : ui.pill(v.wait ? (v.wait.kind === 'left' ? 'Left F1' : 'Talks paused') : 'Not in talks', v.wait && v.wait.kind !== 'left' ? 'warn' : 'neutral')),
            ui.bar({ value: v.score, max: Math.max(80, v.best), marker: need, height: 8, tone: ok ? 'pos' : v.score >= need - 8 ? 'warn' : 'neg' }),
            h('p.engine-hint', v.agreed ? `${v.name} has agreed terms. Sign to close the deal.` : !v.canTalk ? 'The case as it stands. No offer can be put today.' : v.meetsCounter ? `${v.name} would sign on these terms.` : v.counter ? `Not the terms ${v.name} asked for. A new offer may fall short.` : ok ? `${v.name} likes the case. What is left is the money.` : `${v.name} needs more: better terms from you, or a stronger team behind them.`)),
          h('div.engine-panel', ui.section('What they see in the team', v.factors.map(factor))),
          h('div.engine-panel', ui.section('What your terms add', v.terms.map(factor))),
          pr ? h('div.engine-panel', ui.section(`Projected ${pr.entry} power unit`,
            h('div.engine-projs', [['power', 'Power'], ['energy', 'Energy'], ['reliability', 'Reliability'], ['rating', 'Overall']].map(([k, label]) => h('div.engine-proj', h('span', label), range(pr[k], me[k]), h('strong', `${Math.round(pr[k].lo)} to ${Math.round(pr[k].hi)}`)))),
            h('div.engine-legend', h('span', h('i', { style: { opacity: 0.35 } }), `${me.name} today`), h('span', h('i.range'), 'Likely range in the first season')),
            h('p.engine-hint', `A new unit is a gamble in its first year and grows with investment after that.${pr.late > 0.05 ? ' Signing this late in the year costs development time.' : ''}`))) : null,
          h('div.engine-panel', ui.kv([
            ['Works funding', h('span.num.engine-nw', `${fmtMoney(v.offer.funding - v.namingValue)} a year`)],
            v.namingValue ? ['Naming fee', h('span.num.engine-nw', `${fmtMoney(v.namingValue)} a year`)] : null,
            ['Power unit supply', c.fee ? [nw('Free,'), ' ', nw(`saving ${fmtMoney(c.fee)} a year`)] : 'Free'],
            v.offer.support ? ['Your investment', h('span.num.tone-neg.engine-nw', `${fmtMoney(v.offer.support)} a year`)] : null,
            v.breakFee ? [`Break fee to ${me.name}`, h('span.num.tone-neg', fmtMoney(v.breakFee))] : null,
            ['First race', [nw(`${v.entry},`), ' ', nw(`for ${v.offer.years} seasons`)]],
          ], { dense: true })));
        const last = v.last; const agreed = v.agreed;
        mount(actions,
          ui.btn('Close', { kind: 'ghost', onClick: () => close() }),
          agreed ? ui.btn(`Sign with ${v.name}`, { kind: 'primary', icon: 'check', onClick: () => {
            const r = C.signWorks(st, id, p.id);
            if (!r.ok) { ctx.toast(r.reason || 'The deal could not be signed.', 'neg'); return; }
            close(); ctx.toast(`${v.name} joins as works partner from ${r.start}.`, 'pos'); done();
          } }) : null,
          !agreed && v.counter && v.canTalk ? ui.btn(`New offer (${v.roundsLeft} left)`, { kind: 'secondary', icon: 'arrow-right', disabled: v.meetsCounter || v.sameAsLast || v.roundsLeft < 1, title: v.meetsCounter || v.sameAsLast ? 'Change a term first.' : null, onClick: () => send(offer) }) : null,
          !agreed && v.counter && v.canTalk ? ui.btn('Accept their terms', { kind: 'primary', icon: 'check', onClick: () => send({ ...v.counter }) }) : null,
          !agreed && !(v.counter && v.canTalk) ? ui.btn(v.canTalk ? 'Put the offer' : 'Talks closed', { kind: 'primary', icon: 'arrow-right', disabled: !v.canTalk, title: v.canTalk ? null : v.blockers[0], onClick: () => send(offer) }) : null);
      };
      const draw = () => {
        const v = C.pitchView(st, id, p.id, offer); offer = { ...v.offer }; const ind = v.indicative || 50e6;
        const set = (k) => (val) => { offer[k] = val; paint(); };
        const last = v.last;
        const news = v.agreed ? ui.note(`${v.name} accepts: ${fmtMoney(v.agreed.funding)} a year for ${v.agreed.years} seasons. ${v.breakFee ? `Signing pays the ${fmtMoney(v.breakFee)} break fee on the current contract today.` : 'Sign to close the deal.'}`, 'pos')
          : last && last.status === 'counter' && last.counter ? h('div.engine-counter', h('b', last.reason), h('span', `Their terms: ${fmtMoney(last.counter.funding)} a year, ${last.counter.years} seasons, ${C.NAMING.find((n) => n.id === last.counter.naming).label.toLowerCase()}${last.counter.support ? `, ${fmtMoney(last.counter.support)} a year from the team` : ''}.`),
            h('span', `These terms are set below. Accept them, or change a term and make a new offer. ${v.roundsLeft === 1 ? (v.secondAttempt ? `One offer is left. If it falls short, ${v.name} will not listen again for ${v.longWaitWeeks} weeks.` : `One offer is left. If it falls short, the talks break down and you can come back once more after ${C.RETRY_DAYS} days.`) : `${v.roundsLeft} offers are left before the talks break down.`}`))
          : v.wait && last && (last.status === 'rejected' || last.status === 'walked') ? ui.note(last.reason, 'neg')
          : !v.canTalk ? ui.note(v.blockers[0], 'warn')
          : v.secondAttempt && !v.round ? h('div.engine-counter', h('b', v.attemptNote),
            v.counter ? h('span', `Their terms still stand: ${fmtMoney(v.counter.funding)} a year, ${v.counter.years} seasons, ${C.NAMING.find((n) => n.id === v.counter.naming).label.toLowerCase()}${v.counter.support ? `, ${fmtMoney(v.counter.support)} a year from the team` : ''}. They are set below.`) : null,
            h('span', `You have three offers. If these talks fail too, ${v.name} will not listen again for ${v.longWaitWeeks} weeks.`))
          : result && result.reason ? ui.note(result.reason, 'info') : null;
        const left = h('div.engine-cq',
          h('div.engine-maker', h('div.engine-maker-logo', makerLogo(p, 30)), h('b', p.name), h('small', p.base ? [nw(p.maker), ' ', nw(`in ${p.base}`)] : p.maker)),
          news,
          ui.slider({ label: 'Works funding you ask for', min: Math.round(ind * 0.3 / 1e6), max: Math.round(ind * 1.3 / 1e6), step: 1, value: Math.round(offer.funding / 1e6), format: (x) => `$${x}M a year`, onInput: (x) => { offer.funding = x * 1e6; paint(); }, hint: `Makers of this size put about ${fmtMoney(ind)} a year into a works team.` }),
          seg(null, 4, { label: 'Length of the partnership, years', value: offer.years, onChange: set('years'), options: [3, 4, 5, 6].map((y) => ({ value: y, label: String(y) })) }),
          seg('engine-seg-stack', 3, { label: 'Naming', value: offer.naming, onChange: (val) => { offer.naming = val; hint.textContent = C.NAMING.find((n) => n.id === val).text; paint(); }, options: C.NAMING.map((n) => ({ value: n.id, label: n.label })) }),
          h('p.engine-hint', 'A quarter of the money is paid as a naming fee when the brand goes in the team name. The commercial department writes that contract.'),
          seg('engine-seg-money', 4, { label: 'Your investment in their programme', value: offer.support, onChange: set('support'), options: C.SUPPORT.map((x) => ({ value: x, label: x ? fmtMoney(x) : 'None' })) }),
          h('p.engine-hint', 'Money a year from the team into the power unit, outside the cost cap. It shows commitment and makes the first unit better.'));
        const hint = h('p.engine-hint', C.NAMING.find((n) => n.id === offer.naming).text);
        left.insertBefore(hint, left.children[left.children.length - 3]);
        mount(body, left, right, actions); paint();
      };
      { const v0 = C.pitchView(st, id, p.id, null); offer = v0.agreed ? { ...v0.agreed } : v0.counter ? { ...v0.counter } : v0.last && v0.last.offer ? { ...v0.last.offer } : null; }
      draw();
      close = ctx.modal({ kicker: 'Works partnership', title: `Pitch to ${p.name}`, body, wide: true, onClose: () => ctx.refresh() });
    }

    async function cancelNext() {
      const q = C.cancelNextQuote(st, id);
      const yes = await ctx.ask({ title: `Cancel the ${m.next.name} deal`, text: `Walking away costs ${fmtMoney(q.cost)}.${m.next.works ? ` ${m.next.name} will shelve its entry and will not talk to the team again for ${Math.round(C.LONG_WAIT_DAYS / 7)} weeks.` : ''}`, yes: 'Cancel the deal', no: 'Keep it', danger: true });
      if (!yes) return;
      const r = C.cancelNext(st, id);
      ctx.toast(r.ok ? `Deal cancelled for ${fmtMoney(r.cost)}.` : r.reason || 'Could not cancel.', r.ok ? 'info' : 'neg'); done();
    }

    // ---------- cards ----------
    const unitCard = () => ui.card({ title: 'Power unit', sub: c.from && c.from > st.season ? `For the ${c.from} car` : `In the ${st.season} car`, cls: 'engine-cq' },
      h('div.engine-maker', h('div.engine-maker-logo', makerLogo(me, 30)),
        h('b', me.name), h('small', me.base ? [nw(me.cc ? ui.flag(me.cc, { size: 13 }) : null, `${me.maker},`), ' ', nw(me.base)] : [me.cc ? ui.flag(me.cc, { size: 13 }) : null, me.maker]),
        ui.rating(me.rating, { size: 'lg' })),
      h('div.engine-attrs', ATTRS.map(([k, label]) => { const s = stat(k); return h('div.engine-attr', h('b', label),
        h('div.engine-track', { title: `Yours ${f1(me[k])}, average ${f1(s.avg)}, best ${f1(s.best)}` }, h('i', { style: { width: scale(me[k]) + '%' } }), h('b', { style: { left: scale(s.avg) + '%' } }), h('b.best', { style: { left: scale(s.best) + '%' } })),
        h('strong', f1(me[k])), h('em', ordinal(s.rank))); })),
      h('div.engine-legend', h('span', h('i'), 'Your unit'), h('span', h('i.avg'), `Average of the ${sup.length} makers`), h('span', h('i.best'), 'Best unit')),
      lap && lapOf(me.id) ? h('div.engine-lap', h('strong', lapOf(me.id).sec < 0.005 ? 'The fastest unit on the grid' : `${lapOf(me.id).sec.toFixed(2)} s a lap off the best unit`),
        h('span', `${ordinal(lapOf(me.id).rank)} of ${lap.of} makers. Power and energy recovery set the lap time: best to worst is ${lap.spread.toFixed(2)} s a lap this season.`)) : null,
      me.fit ? ui.note('The installation is still being sorted after a late switch. Power and reliability are a little down this season.', 'warn') : null);

    const contractCard = () => {
      const mineRow = sup.find((s) => s.mine);
      const status = c.works ? (c.end == null ? 'In-house works unit' : 'Works partner') : 'Customer';
      return ui.card({ title: 'Supply contract', sub: status, cls: 'engine-cq',
        actions: mineRow && c.end != null && !m.next ? ui.btn('Renew', { size: 'sm', onClick: () => openSupply(mineRow) }) : null },
        ui.kv([
          c.from ? ['First season', h('span.num', String(c.from))] : null,
          ['Runs to', c.end == null ? 'No end date' : h('span', { class: c.expiring ? 'tone-warn' : null }, `End of ${c.end}`)],
          ['Supply fee', h('span.num.engine-nw', c.fee ? `${fmtMoney(c.fee)} a season` : 'None')],
          c.funding ? ['Works funding', h('span.num.tone-pos.engine-nw', `${fmtMoney(c.funding)} a season`)] : null,
          c.breakFee && !(c.works && c.from) ? ['Break fee today', h('span.num', fmtMoney(c.breakFee))] : null,
          ['Customer price cap', h('span.num.engine-nw', `${fmtMoney(m.priceCap)} in ${m.nextSeason}`)],
        ], { dense: true }),
        c.works && c.end != null ? h('div.engine-contract', seg('engine-seg-money', 4, { label: 'Team investment in the power unit, a year', value: c.support || 0, options: C.SUPPORT.map((x) => ({ value: x, label: x ? fmtMoney(x) : 'None' })), onChange: (v) => { const r = C.setSupport(st, id, v); if (!r.ok) ctx.toast(r.reason, 'neg'); done(); } })) : null,
        c.works && c.end != null ? h('p.engine-hint', 'Outside the cost cap. It speeds up the maker\'s development of the unit.') : null,
        c.expiring ? ui.note(`The contract ends after this season. Sign a supply for ${m.nextSeason} or the team takes whatever is left.`, 'warn') : null,
        m.next ? h('div.engine-next',
          h('div.engine-next-head', h('b', `From ${m.next.start}: ${m.next.name}${m.next.works ? (m.next.end == null ? ' power unit, built for the team' : ' works partnership') : ' customer supply'}`), ui.pill('Signed', 'pos')),
          h('span', m.next.works ? (m.next.end == null ? 'The team\'s own power unit. No supply fee and no end date.' : `${fmtMoney(m.next.funding)} a year in works funding${m.next.naming ? ` plus ${fmtMoney(m.next.naming)} for naming` : ''}, to the end of ${m.next.end}.`) : `${fmtMoney(m.next.fee)} a season to the end of ${m.next.end}.`),
          m.next.projected ? h('span', `Projected first unit: power ${Math.round(m.next.projected.power.lo)} to ${Math.round(m.next.projected.power.hi)}, reliability ${Math.round(m.next.projected.reliability.lo)} to ${Math.round(m.next.projected.reliability.hi)}.`) : null,
          m.tie && m.tie.engine === m.next.supplier ? null : h('div', ui.btn('Cancel this deal', { kind: 'ghost', size: 'sm', icon: 'x', onClick: cancelNext }))) : null,
        m.tie ? ui.note(m.tie.why, 'info') : null);
    };

    const supRow = (s) => {
      const q = s.quote; const can = q.ok;
      const why = can ? null : (q.reasons || [])[0];
      const btn = m.tie ? null : ui.btn(s.mine ? 'Renew' : 'Switch', { size: 'sm', kind: can ? 'primary' : 'secondary', title: why, onClick: () => openSupply(s) });
      return h('div.engine-sup', { class: [s.mine && 'is-mine', !btn && 'no-act'].filter(Boolean).join(' ') },
        h('div.engine-sup-name', h('div.engine-sup-logo', makerLogo(s, 22)), h('span', h('b', s.name, s.mine ? ui.pill('Yours', 'team') : null), h('small', s.exit ? `Leaves after ${s.exit}` : s.maker), lapText(s.id) ? h('small.engine-lapnote', { class: lapOf(s.id).sec < 0.005 ? 'is-best' : null }, lapText(s.id)) : null)),
        ui.rating(s.rating),
        h('div.engine-mini', h('span', h('strong', f1(s.perf.power)), 'Power'), h('span', h('strong', f1(s.perf.energy)), 'Energy'), h('span', h('strong', f1(s.perf.reliability)), 'Reliab.')),
        h('div.engine-teams', s.teams.map((t) => ui.teamBadge(t, { size: 'sm' })), h('small', s.free ? `${s.free} free for ${m.nextSeason}` : 'full')),
        h('div.engine-fee', fmtMoney(s.fee), h('small', 'a season')),
        btn ? h('div.engine-sup-btn', btn) : null);
    };

    const proCard = (p) => {
      const v = p.pitch; const signedHere = p.entry && p.entry.team === id; const tied = !!C.tieOf(st, id);
      const story = p.entry ? (signedHere && !p.committed ? `${p.name} is building its first power unit for this team. It races from ${p.entry.season}.` : p.committed === p.entry.team ? `${p.maker} is building the ${teamInfo(p.entry.team).short} team's own power unit. It races from ${p.entry.season}.` : teamInfo(p.entry.team).short === p.name ? `${p.name} enters Formula 1 in ${p.entry.season} with its own works team and is building its first power unit.` : `${p.name} has signed with ${teamInfo(p.entry.team).short} as works partner and is building its first power unit for ${p.entry.season}.`) : p.basis;
      const foot = !v ? h('div.engine-why', 'Not developing a Formula 1 power unit.')
        : h('div.engine-pro-foot', h('div', h('span', signedHere && c.funding ? 'Works funding' : 'Works funding, about'), h('strong', `${fmtMoney(signedHere && c.funding ? c.funding : p.indicative)} a year`)),
          tied || (p.entry && !signedHere) ? null : ui.btn(signedHere ? 'Signed' : v.round ? 'Resume talks' : v.canTalk ? (v.secondAttempt ? 'Second attempt' : 'Open talks') : 'See the case', { kind: v.canTalk ? 'primary' : 'secondary', size: 'sm', icon: 'handshake', disabled: signedHere, onClick: () => openPitch(p) }));
      return ui.card({ cls: 'engine-pro-card' }, h('div.engine-pro',
        h('div.engine-pro-head', h('div.engine-pro-logo', makerLogo(p, 28)),
          p.entry ? ui.pill(`Enters ${p.entry.season}`, 'pos') : v ? ui.pill(v.canTalk ? v.mood : v.wait ? (v.wait.kind === 'left' ? 'Left F1' : 'Talks paused') : 'Not in talks', v.canTalk ? MOOD_TONE[v.mood] || 'neutral' : v.wait && v.wait.kind !== 'left' ? 'warn' : 'neutral') : ui.pill('Left F1', 'neutral')),
        h('h3', p.name, h('small', p.maker)),
        h('p.engine-basis', story),
        h('div.engine-pro-bars',
          ui.bar({ value: p.interest || 0, max: 100, label: 'Interest in Formula 1', right: Math.round(p.interest || 0), height: 6 }),
          ui.bar({ value: p.readiness || 0, max: 100, label: 'Power unit readiness', right: Math.round(p.readiness || 0), height: 6 }),
          v && v.canTalk ? ui.bar({ value: v.score, max: Math.max(80, v.best), marker: v.need, label: 'Your case today', right: `${f1(v.score)} of ${v.need}`, height: 6, tone: v.score >= v.need ? 'pos' : v.score >= v.need - 8 ? 'warn' : 'neg' })
            : p.entry ? null : h('p.engine-why', v ? v.blockers[0] : ''),
          v && v.canTalk && v.secondAttempt && !p.entry ? h('p.engine-why', v.attemptNote) : null),
        foot));
    };

    const sub = c.works ? (c.end == null ? `${team.short} builds its own power unit.` : `${me.name} works partnership to the end of ${c.end}.`) : `Customer of ${me.name}${c.from ? ` from ${c.from}` : ''}${c.end != null ? ` to the end of ${c.end}` : ''}.`;
    root.append(ui.page({ kicker: 'Power unit', title: `${me.name} power`, sub },
      h('div.engine-root',
        h('div.engine-top', unitCard(), contractCard()),
        ui.card({ title: 'Makers in Formula 1', sub: `Customer supply for ${m.nextSeason}`, cls: 'engine-cq' }, h('div.engine-list', sup.map(supRow))),
        h('div.stack',
          h('div', h('h2.card-title', 'Manufacturers outside Formula 1'), h('p.engine-hint', { style: { marginTop: '4px', maxWidth: '78ch' } }, 'Every one of them wants a way into the sport. Bring one in as a works partner: a free power unit built for the team, works funding and a name on the car. What they weigh is the team and the terms; what you weigh is how good the first unit will be. A deal signed this year races next season.')),
          h('div.engine-pros', m.prospects.map(proCard))))));
  },
});
