// Board (fm_shell_builder): what the owners expect, how confident they are, the last review and any job offers.
import { h, ui, registerScreen, fmtMoney, fmtDate, ordinal, teamInfo, asset, careerLabelBefore, followCareerLabel } from '../kit.js';
import { objectiveRow, safe, verdict, postOf, postTitle, principalOf, postChoice } from '../parts.js';

const STATUS = { dismissed: ['Dismissed', 'neg'] };
const MOOD = (c) => (c >= 80 ? 'The board is delighted with you.' : c >= 60 ? 'The board is happy with the direction.' : c >= 40 ? 'The board is watching the results closely.' : c >= 30 ? 'The board is losing patience.' : 'Your job is on the line.');

registerScreen({
  id: 'board', title: 'Board', group: 'team', order: 2, icon: 'landmark',
  badge: (st) => (st.board && st.board.status === 'dismissed' ? '!' : st.board && (st.board.offers || []).length ? st.board.offers.length : null),
  render(root, ctx) {
    const { state: st, game, services: S, shell } = ctx; if (!st) return;
    const board = st.board || {}; const team = teamInfo(st.teamId);
    const dismissed = board.status === 'dismissed';
    const offers = safe(() => game.jobOffers(st), []);
    const objectives = safe(() => game.objectives(st), []);
    const profile = S && S.teamProfile ? S.teamProfile(st.teamId) : null;
    const conf = Math.round(board.confidence != null ? board.confidence : 50);
    const trend = (board.trend || []).slice(-24);
    const review = board.lastReview || null;

    async function accept(o) {
      // his role there: both posts (the team's principal steps aside) or chief executive with the principal the team has
      const tp = principalOf(st, o.teamId); let post = tp ? postOf(st) : 'both';
      const text = dismissed ? `You take over ${o.name} today as chief executive. The board there wants ${ordinal(o.target)} or better in the constructors championship.`
        : `You leave ${team.name} today and take over ${o.name} as chief executive. ${team.short} will be run by someone else from here. This cannot be undone.`;
      const role = postChoice({ value: post, onChange: (v) => { post = v; },
        both: tp ? `You lead the race team as well. ${tp.name} steps aside.` : 'You lead the race team as well.',
        ceo: tp ? `${tp.name} stays as team principal${tp.salary ? ` at ${fmtMoney(tp.salary)} a year` : ' at his salary'}.` : '',
        ceoOff: tp ? null : `${o.short} has no team principal at present. You can appoint one on the Staff screen.` });
      const ok = await ctx.ask({ title: `Join ${o.name}`, body: h('div.stack', h('p', text), role), yes: `Join ${o.short}`, no: 'Not now', danger: !dismissed });
      if (!ok) return;
      const before = careerLabelBefore(st);
      const r = safe(() => game.acceptOffer(st, o.teamId, { post }), { ok: false, reason: 'The move could not be completed.' });
      if (!r || !r.ok) { ctx.toast((r && r.reason) || 'The move could not be completed.', 'neg'); return; }
      shell.setState(st); followCareerLabel(st, before); ctx.changed();
      if (shell.hooks.save && shell.hooks.save.now) shell.hooks.save.now().then(() => shell.refreshSave(), () => {});
      ctx.toast(`Welcome to ${teamInfo(st.teamId).name}.`, 'pos'); ctx.nav('hub');
    }
    async function decline() {
      const ok = await ctx.ask({ title: 'Turn the offers down', text: 'The teams that approached you will look elsewhere.', yes: 'Decline all', no: 'Keep them open' });
      if (!ok) return;
      safe(() => game.declineOffers(st)); ctx.changed(); ctx.refresh();
    }
    const offerCard = (o) => h('div.offer', { style: { '--tc': teamInfo(o.teamId).color } },
      h('div.offer-head', ui.teamBadge(o.teamId, { size: 'lg' }), h('div.offer-name', h('b', o.name), h('small', o.reason || ''))),
      h('div.offer-stats',
        ui.stat({ label: 'Now', value: o.pos ? ordinal(o.pos) : '', size: 'sm' }),
        ui.stat({ label: 'Board target', value: o.target ? ordinal(o.target) : '', size: 'sm' }),
        ui.stat({ label: 'Cash', value: fmtMoney(o.cash || 0), size: 'sm' })),
      ui.btn(`Join ${o.short}`, { kind: dismissed ? 'primary' : 'secondary', block: true, iconRight: 'arrow-right', onClick: () => accept(o) }));

    const hero = h('div.board-hero', ui.photo({ src: './assets/img/facilities/hq.jpg', ratio: '4 / 1', alt: '' }),
      h('div.board-hero-in', ui.teamBadge(st.teamId, { size: 'xl' }),
        h('div', h('b', team.name), h('small', [profile && profile.owner ? (profile.custom ? 'Owned by its founding investors' : `Owned by ${profile.owner}`) : null, team.base].filter(Boolean).join(' · ')))));

    if (dismissed) {
      root.append(ui.page({ kicker: team.name, title: 'The board has dismissed you', sub: (board.dismissal && board.dismissal.text) || (review && review.outcome === 'dismissed' && review.text) || 'The owners have decided to change the chief executive.' },
        ui.note('Your career goes on. Pick one of the teams below to take charge there today.', 'warn'),
        offers.length ? h('div.offers', offers.map(offerCard)) : ui.empty({ title: 'No offers yet', text: 'Continue for a few days. A team will call.', icon: 'briefcase', action: ui.btn('Continue', { kind: 'primary', onClick: () => shell.continue() }) }),
        review ? reviewCard(review) : null));
      return;
    }

    function reviewCard(r) {
      const [label, tone] = verdict(r);
      return ui.card({ title: `${r.season} review`, sub: `Finished ${ordinal(r.pos)}, target ${ordinal(r.target)}`, actions: ui.pill(label, tone) },
        h('div.board-review', h('div.board-grade', h('b', r.grade), h('span', 'Grade')),
          h('div.stack', h('p', r.text), h('p.muted', `Confidence moved from ${Math.round(r.before)}% to ${Math.round(r.after)}%.`))),
        h('ul.board-objs', (r.objectives || []).map((o) => h('li', ui.icon(o.status === 'met' ? 'circle-check' : 'x', { size: 16 }), h('span', o.text), h('b.num', { class: o.status === 'met' ? 'tone-pos' : 'tone-neg' }, o.valueText || '')))));
    }
    // The pill follows the same bands as the sentence under the bar, so the two never disagree.
    const [sLabel, sTone] = dismissed ? STATUS.dismissed : conf >= 60 ? ['Secure', 'pos'] : conf >= 40 ? ['Steady', 'neutral'] : conf >= 30 ? ['Under pressure', 'warn'] : ['At risk', 'neg'];
    // The team's 2026 brief only while it still matches this year's target; after that the live target speaks.
    const cTarget = (objectives.find((o) => o.kind === 'constructors') || {}).target || null;
    const brief = profile && profile.objective && st.season === 2026 && (!cTarget || !profile.expectation || profile.expectation === cTarget) ? profile.objective
      : cTarget === 1 ? 'The board wants the constructors championship.' : cTarget ? `The board wants ${ordinal(cTarget)} or better in the constructors championship.` : null;
    // Joined in the winter: the first season here is the next one, and the board has not set its objectives yet.
    const joining = (board.since || 0) > st.season;
    const objYear = joining || (!objectives.length && st.phase === 'offseason') ? st.season + 1 : st.season;
    root.append(ui.page({ kicker: `${joining ? objYear : st.season} season`, title: 'Board', sub: joining ? `Your first season with ${team.short} is ${objYear}.` : objectives.length ? brief : null },
      hero,
      ui.grid({ cols: '1-2' },
        ui.card({ title: 'Confidence', actions: ui.pill(sLabel, sTone) },
          h('div.board-conf', h('b.num', { class: conf < 30 ? 'tone-neg' : conf < 45 ? 'tone-warn' : null }, `${conf}%`), trend.length > 1 ? ui.chart.spark(trend, { w: 140, h: 44, color: 'var(--team-r)' }) : null),
          ui.bar({ value: conf, max: 100, height: 8, marker: 30, tone: conf < 30 ? 'neg' : conf < 45 ? 'warn' : null }),
          h('p', MOOD(conf)),
          h('p.muted.board-small', 'Results against the objectives move confidence after every race. Below 30% at the season review is a final warning. The board replaces you only if confidence runs out. A season that meets the target holds it steady, and a title always raises it.')),
        ui.card({ title: `Objectives for ${objYear}`, sub: 'Weighed at the season review in December' },
          objectives.length ? h('div.objs', objectives.map(objectiveRow))
            : ui.empty({ title: 'Not set yet', text: `The board sets its objectives when the ${objYear} season starts.`, icon: 'landmark' }))),
      review ? reviewCard(review) : null,
      offers.length ? ui.card({ title: 'Approaches from other teams', sub: 'You can move at any time. Your current team carries on without you.', actions: ui.btn('Decline all', { kind: 'ghost', size: 'sm', onClick: decline }) }, h('div.offers', offers.map(offerCard))) : null,
      ui.card({ title: 'Your record here' }, ui.kv([
        ['Your post', postTitle(st)],
        ['In charge since', String(board.since || st.season)],
        ['Seasons completed', String((st.history || []).filter((x) => x.teamSummary && x.teamSummary.teamId === st.teamId).length)],
        ['Best constructors finish', (() => { const p = (st.history || []).filter((x) => x.teamSummary && x.teamSummary.teamId === st.teamId).map((x) => x.teamSummary.pos); return p.length ? ordinal(Math.min(...p)) : joining ? `First season is ${objYear}` : 'First season in progress'; })()],
      ], { dense: true }), h('div.row', ui.btn('Career records', { kind: 'ghost', icon: 'trophy', onClick: () => ctx.nav('records') })))));
  },
});
