// Staff (fm_people_dept): the senior technical and sporting roles as an organisation chart, what they add to the team,
// and the market for replacements with negotiation and gardening leave.
import { h, ui, registerScreen, fmtMoney, fmtDate, teamInfo } from '../kit.js';
import * as P from '../../mgr/people.js';
import * as S from '../../mgr/services.js';
import { peopleStyles, negotiate, personHead, interestCell, put, isNarrow, mobileList, nb, onLayoutFlip, seasons } from './drivers.js';

const CSS = `
.staff-chart { display: flex; flex-direction: column; align-items: stretch; gap: 0; }
.staff-top { display: flex; justify-content: center; }
.staff-principal { display: flex; align-items: center; gap: 14px; padding: 14px 22px 14px 16px; border-radius: var(--r-lg); border: 1px solid var(--c-line-2); min-width: min(300px, 100%); max-width: 100%;
  background: linear-gradient(115deg, color-mix(in srgb, var(--team) 34%, transparent), color-mix(in srgb, var(--team) 8%, transparent) 70%); }
.staff-principal > div { min-width: 0; }
.staff-principal > div > small { font-family: var(--font-display); font-size: 12px; font-weight: 600; letter-spacing: 0.12em; text-transform: uppercase; color: var(--c-text-2); }
.staff-principal > div > b { display: block; font-family: var(--font-display); font-size: 24px; font-weight: 700; text-transform: uppercase; line-height: 1.05; overflow-wrap: anywhere; }
.staff-principal > div > span { font-size: 13px; color: var(--c-text-2); }
.staff-lead { border-color: var(--c-line-2); }
.staff-lead-grid { display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 7fr); }
.staff-lead-cell { display: flex; flex-direction: column; gap: 12px; padding: 14px 16px 16px; min-width: 0; }
.staff-lead-cell > * { min-width: 0; }
.staff-lead-cell + .staff-lead-cell { border-left: 1px solid var(--c-line); }
.staff-lead-cell.is-me { background: linear-gradient(115deg, color-mix(in srgb, var(--team) 30%, transparent), color-mix(in srgb, var(--team) 6%, transparent) 75%); }
.staff-lead-cell > small { font-family: var(--font-display); font-size: 12px; font-weight: 600; letter-spacing: 0.12em; text-transform: uppercase; color: var(--c-text-2); }
.staff-lead-cell .staff-principal { padding: 0; border: 0; background: none; min-width: 0; border-radius: 0; }
.staff-lead-cell .staff-who { padding: 0; }
.staff-lead-cell > h3 { font-family: var(--font-display); font-size: 22px; text-transform: uppercase; line-height: 1.1; }
.staff-lead-cell > .actions { margin-top: auto; }
.staff-lead-cell > .actions .btn { flex: 1 1 auto; min-width: 0; }
.staff-lead-two { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; }
.staff-gift { display: flex; flex-direction: column; gap: 8px; padding: 12px 14px; border-radius: var(--r-md); background: rgba(255, 255, 255, 0.04); border: 1px solid var(--c-line); min-width: 0; }
.staff-gift > small { font-family: var(--font-display); font-size: 12px; font-weight: 600; letter-spacing: 0.12em; text-transform: uppercase; color: var(--c-text-2); }
.staff-gift-figs { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 16px; }
.staff-gift-figs > div { display: flex; flex-direction: column; min-width: 0; }
.staff-gift-figs b { font-family: var(--num); font-size: 22px; line-height: 1.1; font-variant-numeric: tabular-nums; white-space: nowrap; }
.staff-gift-figs span { font-size: 12px; color: var(--c-text-2); }
.staff-gift > span { font-size: 12px; color: var(--c-muted); }
.staff-body > .staff-gift { grid-column: 1 / -1; }
.staff-gift-figs.is-three { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.staff-all { display: inline-grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px 20px; min-width: 0; width: 100%; vertical-align: middle; }
.staff-who2 { display: flex; flex-direction: column; line-height: 1.25; min-width: 0; padding: 4px 0; }
.staff-who2 b { color: #fff; font-weight: 600; font-size: 14px; }
.staff-who2 small { font-size: 12px; color: var(--c-muted); }
.staff-who2.is-link { cursor: pointer; }
.staff-who2.is-link:hover b { text-decoration: underline; }
.drivers-mrow-meta > .staff-all { flex: 1 1 100%; }
.staff-stem { width: 1px; height: 22px; background: var(--c-line-2); margin: 0 auto; }
.staff-rail { position: relative; height: 18px; margin: 0 16.66%; border-top: 1px solid var(--c-line-2); border-left: 1px solid var(--c-line-2); border-right: 1px solid var(--c-line-2); }
.staff-rail::after { content: ''; position: absolute; left: 50%; top: 0; bottom: 0; width: 1px; background: var(--c-line-2); }
.staff-row { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; }
.staff-row.is-two { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.staff-tier { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 12px; margin: 26px 0 10px; }
.staff-card { container: pcard / inline-size; display: flex; flex-direction: column; min-width: 0; background: var(--c-panel); border: 1px solid var(--c-line); border-radius: var(--r-lg); overflow: hidden; }
.staff-card.is-vacant { border-style: dashed; border-color: var(--c-line-2); background: transparent; }
.staff-role { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 2px 8px; padding: 9px 16px; border-bottom: 1px solid var(--c-line); font-family: var(--font-display); font-size: 13px; font-weight: 600; letter-spacing: 0.12em; text-transform: uppercase; color: var(--c-text-2); background: rgba(255, 255, 255, 0.025); }
.staff-role > * { white-space: nowrap; }
.staff-role b { color: #fff; font-weight: 600; }
.staff-who { padding: 14px 16px 4px; }
.staff-who .person-name { font-family: var(--font-body); font-size: 18px; line-height: 1.15; letter-spacing: 0; color: #fff; }
.staff-body { display: flex; flex-direction: column; gap: 14px; padding: 12px 16px 16px; flex: 1 1 auto; min-width: 0; }
.staff-body > * { min-width: 0; }
.staff-skills { display: flex; flex-direction: column; gap: 7px; }
.staff-skill { display: grid; grid-template-columns: minmax(0, 110px) minmax(32px, 1fr) 30px; gap: 10px; align-items: center; font-size: 13px; color: var(--c-text-2); }
.staff-skill > span:first-child { white-space: nowrap; }
.staff-skill i { display: block; height: 6px; border-radius: 2px; background: rgba(255, 255, 255, 0.09); overflow: hidden; }
.staff-skill i b { display: block; height: 100%; border-radius: 2px; background: var(--team-r); }
.staff-skill span:last-child { font-family: var(--num); font-size: 16px; font-weight: 600; color: #fff; text-align: right; font-variant-numeric: tabular-nums; }
.staff-foot { display: flex; flex-wrap: wrap; gap: 8px; padding: 12px 16px; border-top: 1px solid var(--c-line); background: rgba(255, 255, 255, 0.02); }
.staff-foot .btn { flex: 1 1 auto; min-width: 0; }
.staff-vacant { display: flex; flex-direction: column; gap: 10px; align-items: flex-start; padding: 22px 16px; flex: 1 1 auto; justify-content: center; min-width: 0; }
.staff-vacant h3 { font-family: var(--font-display); font-size: 22px; text-transform: uppercase; }
.staff-pair { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; padding: 10px 12px; border-radius: var(--r-md); background: rgba(255, 255, 255, 0.04); font-size: 13px; color: var(--c-text-2); }
.staff-pair > span { white-space: nowrap; }
.staff-pair b { color: #fff; font-size: 14px; }
.staff-pair .bar { flex: 1 1 60px; min-width: 60px; }
.staff-effects { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
.staff-effect { display: flex; flex-direction: column; gap: 2px; padding: 12px 14px; border-radius: var(--r-md); background: rgba(255, 255, 255, 0.04); min-width: 0; }
.staff-effect small { font-family: var(--font-display); font-size: 12px; font-weight: 600; letter-spacing: 0.1em; text-transform: uppercase; color: var(--c-muted); }
.staff-effect b { font-family: var(--num); font-size: 26px; line-height: 1.1; font-variant-numeric: tabular-nums; white-space: nowrap; }
.staff-effect span { font-size: 12px; color: var(--c-text-2); }
.staff-effect-cars { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 10px; }
.staff-effect-cars > div { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.staff-effect-cars b { font-size: 22px; }
.staff-effect-cars span { overflow-wrap: anywhere; line-height: 1.3; }
.staff-effect-cars span.is-name { color: var(--c-text); font-weight: 600; }
.staff-arrive { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px; padding: 12px 14px; border-radius: var(--r-md); background: rgba(90, 169, 255, 0.08); border-left: 3px solid var(--c-info); }
.staff-arrive p { font-size: 14px; flex: 1 1 260px; min-width: 0; }
.staff-arrive small { display: block; font-size: 13px; color: var(--c-text-2); }
.staff-filters { display: grid; grid-template-columns: auto minmax(180px, 1fr) auto; gap: 12px; align-items: end; margin-bottom: 14px; }
.staff-filters .toggle { padding-bottom: 6px; }
.staff-role-pick > .is-sel { display: none; }
.staff-name { display: inline-flex; align-items: center; gap: 10px; min-width: 0; }
.staff-name span { display: inline-flex; flex-direction: column; line-height: 1.2; min-width: 0; }
.staff-name small { font-size: 12px; color: var(--c-muted); white-space: normal; max-width: 250px; text-wrap: balance; }
.staff-bio { font-size: 14px; color: var(--c-text-2); line-height: 1.5; }
/* the Bonnington offer (Update 10): open to the team that runs Hamilton */
.staff-bond { border-color: color-mix(in srgb, var(--team) 60%, var(--c-line-2)); background: color-mix(in srgb, var(--team) 9%, var(--c-panel)); }   /* a flat tint: a gradient on the rounded, clipped card itself painted in blocks on a phone */
.staff-bond > .staff-role { background: color-mix(in srgb, var(--team) 16%, transparent); border-bottom-color: color-mix(in srgb, var(--team) 34%, var(--c-line)); }
.staff-bond > .staff-role > * { white-space: normal; }
.staff-bond-main { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; padding: 0 16px 16px; min-width: 0; }
.staff-bond-figs { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.staff-bond-figs .staff-effect { background: rgba(0, 0, 0, 0.22); }
.staff-bond-figs .staff-effect b { font-size: 24px; }
.staff-bond-due { font-size: 14px; color: var(--c-text-2); }
.staff-bond-due b { color: #fff; }
.staff-bond-due em { font-style: normal; color: var(--c-warn); }
/* the dialog: one column in a narrow sheet, two side by side when the dialog is wide, so it fits a short window without scrolling */
.staff-bond-dlg { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; min-width: 0; }
.staff-bond-dlg > * { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.staff-bond-dlg .stack { gap: 10px; }
.staff-bond-dlg .staff-bond-figs { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.staff-bond-dlg .staff-effect { padding: 8px 10px; }
.staff-bond-dlg .staff-effect b { font-size: 20px; }
.staff-bond-dlg .drivers-actions { margin-top: 0; }
/* one role card, by its own width */
@container pcard (min-width: 520px) {
  .staff-body { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px 28px; align-items: start; }
  .staff-body > .staff-pair { grid-column: 1 / -1; }
  .staff-foot .btn { flex: 0 1 auto; min-width: 150px; }
}
@container pcard (min-width: 620px) {
  .staff-bond-figs { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .staff-gift-figs:not(.is-three) { grid-template-columns: repeat(4, minmax(0, 1fr)); }
}
@container pcard (min-width: 760px) {
  .staff-lead-two { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px 24px; align-items: start; }
}
@container pcard (max-width: 559px) {
  .staff-lead-grid { grid-template-columns: minmax(0, 1fr); }
  .staff-lead-cell + .staff-lead-cell { border-left: 0; border-top: 1px solid var(--c-line); }
}
@container pcard (max-width: 299px) {
  .staff-who .avatar { width: 44px !important; height: 44px !important; font-size: 18px !important; }
  .staff-who { gap: 10px; padding: 12px 14px 4px; }
  .staff-body { padding: 12px 14px 14px; } .staff-foot { padding: 12px 14px; } .staff-role { padding: 9px 14px; }
}
/* the page column or the dialog */
@container content (min-width: 680px) {
  .staff-bond-dlg { grid-template-columns: minmax(0, 5fr) minmax(0, 7fr); gap: 22px; align-items: start; }
}
@container content (max-width: 899px) {
  .staff-row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .staff-row:not(.is-two) > :nth-child(3) { grid-column: 1 / -1; }
  .staff-rail { display: none; }
  .staff-stem { height: 16px; }
  .staff-effects { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .staff-filters { grid-template-columns: minmax(0, 1fr) auto; }
  .staff-filters > :first-child { grid-column: 1 / -1; }
}
@container content (max-width: 599px) {
  .staff-row, .staff-row.is-two { grid-template-columns: minmax(0, 1fr); gap: 12px; }
  .staff-row:not(.is-two) > :nth-child(3) { grid-column: auto; }
  .staff-principal { width: 100%; }
}
@container content (max-width: 699px) {
  .staff-role-pick > .is-seg { display: none; } .staff-role-pick > .is-sel { display: flex; }
}
@container content (max-width: 419px) {
  .staff-filters { grid-template-columns: minmax(0, 1fr); }
}
`;
function styles() {
  peopleStyles();
  if (typeof document === 'undefined' || document.getElementById('staff-style')) return;
  document.head.append(h('style', { id: 'staff-style' }, CSS));
}

const SKILL_NAME = { design: 'Design', reliability: 'Reliability', leadership: 'Leadership', downforce: 'Downforce', efficiency: 'Efficiency', correlation: 'Correlation',
  setup: 'Setup', feedback: 'Feedback', communication: 'Radio', pitStops: 'Pit stops', operations: 'Operations', regulations: 'Regulations', commercial: 'Commercial', politics: 'Politics' };
const ROLE_DOES = {
  tp: 'Leads the race team and the design office. His leadership moves design speed, strategy calls, pit stops and car setup a little.',
  ceo: 'Runs the business of a team. At your team that post is yours, so he can join you as team principal only.',
  td: 'Leads the car design. Sets how fast projects move and how reliable the car is.',
  aero: 'Runs the wind tunnel programme. Decides how much each aero project finds.',
  sd: 'Runs the garage and the pit wall. Pit stops, strategy calls and the rule book.',
  re: 'The voice on the radio. Sets the car up with the driver across the weekend.',
};
const EFFECTS = [
  ['designSpeed', 'Design speed', 'Technical director'], ['aeroGain', 'Aero gains', 'Head of aerodynamics'], ['correlation', 'Tunnel correlation', 'Head of aerodynamics'], ['reliability', 'Reliability', 'Technical director'],
  ['setup', 'Car setup', 'Race engineers'], ['strategy', 'Strategy calls', 'Sporting director'], ['pitStop', 'Pit stops', 'Sporting director'], ['driverDev', 'Driver development', 'Race engineers'],
];
const BG_NAME = { engineer: 'Former chief engineer', racer: 'Former racing driver', financier: 'From finance', commercial: 'From the commercial side', politician: 'Paddock insider' };
const safe = (fn, fb = null) => { try { const v = fn(); return v == null ? fb : v; } catch (e) { return fb; } };
const ord = (n) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;
const lastName = (name) => name.split(' ').slice(-1)[0];

function skills(info) {
  return h('div.staff-skills', (P.SKILLS[info.role] || []).map((k) => { const v = Math.round(info.rating[k] == null ? info.rating.overall : info.rating[k]);
    return h('div.staff-skill', h('span', SKILL_NAME[k] || k), h('i', h('b', { style: { width: Math.max(0, Math.min(100, (v - 50) / 0.5)) + '%' } })), h('span', v)); }));
}
function staffHead(state, id, sub = null) {
  const i = P.staffInfo(state, id);
  return personHead({ name: i.name, sub: sub || `${i.age}, ${i.team ? `${teamInfo(i.team).short}, ${i.roleName.toLowerCase()}` : i.st === 'leave' ? 'On gardening leave' : 'Available now'}`, color: i.team ? teamInfo(i.team).color : '#3a3a4a', cc: i.cc, rating: i.rating.overall });
}

/** Talks with a member of staff, through to the signature. */
function staffTalks(ctx, id) {
  const { state } = ctx; const info = P.staffInfo(state, id), t = state.teams[state.teamId];
  const talks = P.openStaffTalks(state, id);
  if (!talks.ok) { ctx.toast(`${lastName(info.name)}: ${talks.reason}`, 'warn'); return; }
  const renew = talks.mode === 'renew', role = talks.role || info.role, roleName = P.ROLE_NAME[role] || info.roleName;
  const facts = [
    ['Role', roleName],
    ['Starts', renew ? 'Stays in the job' : talks.leave ? `After ${talks.leave} days of gardening leave` : 'At once'],
    ['Current deal', info.team ? `${fmtMoney(info.salary)} to ${info.end}` : 'None'],
    ['Market value', `${fmtMoney(talks.fair)} a year`],
  ];
  negotiate(ctx, talks, { neutral: true,
    kicker: renew ? 'Contract renewal' : roleName, title: renew ? `Extend ${lastName(info.name)}` : `Talks with ${info.name}`,
    head: staffHead(state, id), facts, maxYears: 5,
    name: lastName(info.name), propose: (offer) => P.proposeStaff(state, talks, offer), end: (opt) => P.endStaffTalks(state, talks, opt),
    finish(api) {
      const opts = { slot: 0, buyout: false };
      if (role === 're' && !renew) opts.slot = t.staff.re[0] ? (t.staff.re[1] ? 0 : 1) : 0;
      const box = h('div.stack');
      const sign = () => {
        const r = P.signStaff(state, talks, opts);
        if (!r.ok) { ctx.toast(r.reason, 'neg'); return; }
        ctx.toast(renew ? `${lastName(info.name)} has signed the extension.` : r.joins && r.joins > state.date ? `${lastName(info.name)} joins on ${fmtDate(r.joins)}.` : `${lastName(info.name)} has joined.`, 'pos');
        ctx.changed(); api.close();
      };
      const draw = () => {
        const curId = renew ? null : role === 're' ? t.staff.re[opts.slot] : t.staff[role], cur = curId && P.staffInfo(state, curId);
        const days = opts.buyout ? Math.round(talks.leave / 2) : talks.leave;
        const drv = (k) => { const d = t.drivers[k] && P.D(state, t.drivers[k]); const e = t.staff.re[k] && P.staffInfo(state, t.staff.re[k]); return { value: k, label: d ? d.last : `Car ${k + 1}`, sub: e ? `Replaces ${lastName(e.name)}` : 'Vacant' }; };
        put(box,
          role === 're' && !renew ? ui.segmented({ label: 'Works with', block: true, value: opts.slot, options: [drv(0), drv(1)], onChange: (v) => { opts.slot = v; draw(); } }) : null,
          talks.leave ? ui.toggle({ label: `Pay ${teamInfo(talks.from).short} ${fmtMoney(talks.buyout)} to halve the gardening leave`, value: opts.buyout, onChange: (v) => { opts.buyout = v; draw(); } }) : null,
          renew ? null : h('p.muted', { style: { fontSize: '13px' } },
            talks.leave ? `${lastName(info.name)} starts on ${fmtDate(S.addDays(state.date, days))}. ` : `${lastName(info.name)} starts today. `,
            cur ? `${cur.name} ${talks.leave ? 'stays until then and leaves' : 'leaves'} with ${P.staffSeverance(state, cur.id) ? fmtMoney(P.staffSeverance(state, cur.id)) + ' severance' : 'nothing owed'}${talks.leave ? ' at today\'s figure' : ''}.` : role === 'tp' ? (talks.leave ? 'You hold both roles until then and stay chief executive after.' : 'You stay chief executive.') : 'The role is vacant today.'),
          h('div.drivers-actions.actions', ui.btn(renew ? 'Sign the extension' : `Sign ${lastName(info.name)}`, { kind: 'primary', icon: 'check', onClick: sign }), ui.btn('Not now', { kind: 'ghost', onClick: () => api.close() })));
      };
      draw();
      return box;
    },
  });
}

function staffProfile(ctx, id) {
  styles();
  const { state } = ctx; const i = P.staffInfo(state, id); if (!i) return;
  const interest = P.staffInterest(state, id, state.teamId), deal = P.staffDealType(state, id), mine = i.team === state.teamId;
  const bo = P.BONDS[id] ? safe(() => P.bondOffer(state, state.teamId, id)) : null, bond = bo && bo.status === 'offer' ? bo : null;
  let close = () => {};
  const cb = i.st === 'retired' || i.fin != null ? P.staffComebackInfo(state, id, { as: backAs(state, id) }) : null;
  if (cb) {
    // retired, or on a final contract: no talks, the one action is the comeback (or its second season)
    const label = cb.kind === 'extend' ? 'Add a season' : 'Bring back';
    ctx.modal({ kicker: cb.roleName || i.roleName, title: 'Staff profile', wide: true,
      body: h('div.drivers-talk',
        h('div.drivers-talk-side', personHead({ name: i.name, sub: i.st === 'retired' ? `${i.age}, retired${i.retired ? ` after ${i.retired}` : ''}` : `${i.age}, final contract to ${i.fin}`, color: i.team ? teamInfo(i.team).color : '#3a3a4a', cc: i.cc, rating: cb.overall == null ? i.rating.overall : cb.overall }),
          skills(cb.rating ? cb : i),
          ui.kv([['Role', cb.title || i.title], i.team ? ['Contract', `${fmtMoney(i.salary)} a year to ${i.end}`] : ['Pay on return', `${fmtMoney(cb.salary == null ? 0 : cb.salary)} a year`]].filter((r) => cb.salary != null || r[0] !== 'Pay on return'))),
        h('div.drivers-talk-main',
          i.note ? h('p.staff-bio', i.note) : null, i.now && i.st !== 'retired' ? h('p.staff-bio', i.now) : null,
          h('p.staff-bio', ROLE_DOES[cb.role || i.role] || ''),
          ui.note(cb.ok ? (cb.kind === 'extend' ? `The final contract runs to ${i.fin}. You can add one last season.` : (cb.posts || []).length > 1 ? `Retired. Will return for one or two final seasons if you ask, as ${cb.posts.map((r) => P.ROLE_NAME[r].toLowerCase()).join(' or ')}.` : cb.role === 'tp' ? 'Retired. Will return as your team principal for one or two final seasons if you ask.' : 'Retired. Will return for one or two final seasons if you ask.') : cb.reason, cb.ok ? 'info' : 'warn'))),
      actions: [{ label, kind: 'primary', disabled: !cb.ok, title: cb.ok ? null : cb.reason, onClick: (shut) => { shut(); staffComebackDialog(ctx, id); return false; } }] });
    return;
  }
  const body = h('div.drivers-talk',
    h('div.drivers-talk-side', staffHead(state, id), skills(i),
      ui.kv([['Role', i.title], ['Contract', i.team ? `${fmtMoney(i.salary)} a year to ${i.end}` : 'None'], !bond && !mine && deal.ok && deal.leave ? ['Gardening leave', `${deal.leave} days`] : null,
        i.next ? ['Next', `${i.next.team === state.teamId ? 'Joins you' : `Joins ${teamInfo(i.next.team).short}`} on ${fmtDate(i.next.from)}`] : null].filter(Boolean))),
    h('div.drivers-talk-main',
      i.note ? h('p.staff-bio', i.note) : null, i.now ? h('p.staff-bio', i.now) : null,
      h('p.staff-bio', ROLE_DOES[i.role]),
      // With the offer open there are no talks and his interest in a normal move does not count: the profile leads to the offer.
      mine || bond ? null : h('div.drivers-block', h('span.section-title', h('span', 'Joining you'), h('em', `Interest ${interest.score}`)),
        h('div.drivers-factors', interest.reasons.map((r) => h('div', h('span', r.label), h('b', { class: r.value > 0 ? 'tone-pos' : 'tone-neg' }, r.value > 0 ? `+${r.value}` : `${r.value}`))))),
      deal.wait && !bond ? ui.note(deal.wait.line, 'warn') : null,
      bond ? ui.note(`${bond.when === 'now' ? `With ${bond.driverLast} in your car` : `With ${bond.driverLast} signed for ${state.season + 1}`} he will join you whatever his contract says: ${bond.buyout ? `a ${fmtMoney(bond.buyout)} buyout to ${teamInfo(bond.from).short} and ` : ''}${fmtMoney(bond.salary)} a year to ${bond.end}. He will not turn you down.`, 'info') : null,
      bond && !bond.ok ? ui.note(bond.reason, 'warn') : null,
      h('div.drivers-actions.actions', bond ? ui.btn(`Sign for ${bond.driverLast}`, { kind: 'primary', disabled: !bond.ok, title: bond.ok ? null : bond.reason, onClick: () => { close(); bondDialog(ctx); } })
        : ui.btn(mine ? 'Renew' : 'Open talks', { kind: 'primary', disabled: !deal.ok || !interest.willing, title: !deal.ok ? deal.reason : !interest.willing ? 'Not interested in joining you.' : null, onClick: () => { close(); staffTalks(ctx, id); } }))));
  close = ctx.modal({ kicker: i.roleName, title: 'Staff profile', body, wide: true });
}

// The post someone with two of them (Adrian Newey) is offered first: team principal while the player holds that role himself.
const backAs = (state, id) => { const t = state.teams[state.teamId]; return (P.staffComebackInfo(state, id, { as: 'tp' }).posts || []).length > 1 && t && t.staff && !t.staff.tp ? 'tp' : undefined; };
/** One or two final seasons for someone who has retired (Update 14): length, the post where he has two, the car for a race engineer, the cost. */
function staffComebackDialog(ctx, id, post = null) {
  styles();
  const { state } = ctx; const p = P.P(state, id); if (!p) return;
  let as = post || backAs(state, id), info = P.staffComebackInfo(state, id, { as });
  if (!info.ok && (info.posts || []).length > 1) { const other = info.posts.find((r) => r !== info.role), alt = P.staffComebackInfo(state, id, { as: other }); if (alt.ok) { as = other; info = alt; } }
  if (!info.ok) { ctx.toast(`${lastName(p.name)}: ${info.reason}`, 'warn'); return; }
  const done = (r, text) => { if (!r.ok) { ctx.toast(r.reason, 'neg'); return false; } ctx.toast(text, 'pos'); ctx.changed(); ctx.refresh(); return true; };
  const head = (sub) => personHead({ name: info.name, sub, color: teamInfo(state.teamId).color, cc: info.cc, rating: info.overall });
  if (info.kind === 'extend') {
    ctx.modal({ kicker: 'Final contract', title: `One more season for ${lastName(info.name)}`,
      body: h('div.stack', head(`${info.age}, ${info.roleName.toLowerCase()}`),
        ui.kv([['Salary', `${fmtMoney(info.salary)} a year, as now`], ['Runs to', `End of ${info.extend.end}`], ['Added cost', fmtMoney(info.salary)]]),
        h('p.muted', { style: { fontSize: '13px' } }, `This is the second and last final season. Retirement follows after ${info.extend.end}.`)),
      actions: [{ label: 'Cancel', kind: 'ghost' }, { label: 'Add the season', kind: 'primary', onClick: () => done(P.extendStaffComeback(state, id), `${lastName(info.name)} stays to the end of ${info.extend.end}.`) }] });
    return;
  }
  const first = (i) => { const o = i.slots.filter((x) => x.ok); return (o.find((x) => !x.holder) || o[0] || i.slots[0]).slot; };
  let years = info.years[0], slot = first(info);
  const box = h('div.stack');
  const posts = info.posts || [info.role];
  const car = (x) => { const d = x.driver && P.D(state, x.driver); return d ? (d.num != null ? `Car ${d.num}, ${d.last}` : d.last) : `Car ${x.slot + 1}`; };
  const draw = () => {
    const x = info.slots.find((k) => k.slot === slot), pay = info.salary * years, end = info.first + years - 1;
    put(box, head(`${info.age}, ${p.st === 'retired' ? `retired${p.retired ? ` after ${p.retired}` : ''}` : 'available now'}`), skills(info),
      posts.length > 1 ? ui.segmented({ label: 'Post', block: true, value: info.role, onChange: (v) => { as = v; info = P.staffComebackInfo(state, id, { as }); slot = first(info); if (!info.years.includes(years)) years = info.years[0]; draw(); },
        options: posts.map((r) => { const o = P.staffComebackInfo(state, id, { as: r }); return { value: r, label: P.ROLE_NAME[r], sub: `Rated ${Math.round(o.overall)}` }; }) }) : null,
      info.years.length > 1 ? ui.segmented({ label: 'Length', block: true, value: years, onChange: (v) => { years = +v; draw(); },
        options: info.years.map((y) => ({ value: y, label: seasons(y), sub: `To the end of ${info.first + y - 1}` })) }) : null,
      info.slots.length > 1 ? ui.segmented({ label: 'Car', block: true, value: slot, onChange: (v) => { slot = +v; draw(); },
        options: info.slots.map((k) => ({ value: k.slot, label: car(k), sub: k.holderName ? `Replaces ${lastName(k.holderName)}` : 'Vacant', disabled: !k.ok })) }) : null,
      ui.kv([
        info.title && info.title.toLowerCase() !== info.roleName.toLowerCase() && !/^Former /.test(info.title) ? ['Title', info.title] : ['Post', info.roleName],
        ['Salary', `${fmtMoney(info.salary)} a year`],
        ['Runs', years === 1 ? `${info.first} season` : `${info.first} and ${end}`],
        ['Starts', 'At once'],
        x.holderName ? ['Replaces', x.severance ? `${x.holderName}, ${fmtMoney(x.severance)} severance` : `${x.holderName}, nothing owed`] : ['Replaces', info.role === 'tp' ? 'Nobody. You stay chief executive' : 'Nobody, the post is vacant'],
        ['Total cost', h('b', fmtMoney(pay + (x.severance || 0)))],
      ]),
      !x.ok && x.reason ? ui.note(x.reason, 'warn') : null,
      !info.ok && info.reason && info.reason !== x.reason ? ui.note(info.reason, 'warn') : null,
      h('p.muted', { style: { fontSize: '13px' } }, `${years === 1 ? `A final season. You can add a second one during ${info.first}.` : 'Two final seasons is the most.'} Retirement for good follows when the contract ends.`));
  };
  draw();
  ctx.modal({ kicker: 'Final seasons', title: `Bring back ${lastName(info.name)}`, body: box, actions: [{ label: 'Cancel', kind: 'ghost' },
    { label: `Appoint ${lastName(info.name)}`, kind: 'primary', onClick: () => {
      const x = info.slots.find((k) => k.slot === slot); if (!x.ok) { ctx.toast(x.reason, 'warn'); return false; }
      return done(P.staffComeback(state, id, { years, slot, as: info.role }), `${lastName(info.name)} is your ${info.roleName.toLowerCase()}.`);
    } }] });
}

// ---------------------------------------------------------------------------------------------------------------------
let tab = 'team';
const mk = { role: 'all', q: '', free: false };
let lastParams = '';

// ---- the Bonnington offer (Update 10). No talks: the terms are fixed and he never refuses. ----
const bondWhen = (state, o) => (o.when === 'now' ? `With ${o.driverLast} in your car` : `${o.driverLast} signed for ${state.season + 1}`);
// The word for a full rapport is the one the engineer cards use: Settled.
function bondFigs(state, o, { rapport = true } = {}) {
  const fig = (label, value, sub) => h('div.staff-effect', h('small', label), h('b', value), h('span', sub));
  return h('div.staff-bond-figs',
    fig('Buyout', o.buyout ? fmtMoney(o.buyout) : 'None', o.buyout ? `to ${teamInfo(o.from).short}` : 'he is a free agent'),
    fig('Salary', fmtMoney(o.salary), `a year to ${o.end}`),
    fig('Starts', o.when === 'now' ? 'Today' : fmtDate(o.starts), o.when === 'now' ? `on ${o.driverLast}'s car` : `with ${o.driverLast}`),
    rapport ? fig('Rapport', 'Settled', 'from the first race') : null);
}
function bondDialog(ctx) {
  styles();
  const { state } = ctx; const o = P.bondOffer(state);
  if (!o || o.status !== 'offer') { ctx.toast('That offer is no longer open.', 'warn'); ctx.refresh(); return; }
  const last = lastName(o.name), now = o.when === 'now';
  let out = o.out, close = () => {};
  const box = h('div.stack');
  const sign = () => {
    const r = P.signBond(state, { out });
    if (!r.ok) { ctx.toast(r.reason, 'neg'); return; }
    ctx.toast(now ? `${last} has joined as ${o.driverLast}'s race engineer.` : `${last} joins with ${o.driverLast} on ${fmtDate(r.joins)}.`, 'pos');
    ctx.changed(); close(); ctx.refresh();
  };
  const draw = () => {
    const pick = o.choices.find((c) => c.out === out) || o.choices[0];
    const due = o.buyout + pick.severance, can = S.chargeCheck(state, state.teamId, due, { capped: false }).ok;
    const opt = (c) => ({ value: c.out || '', label: c.out ? lastName(c.outName) : c.moves ? `Keep ${lastName(c.movesName)}` : 'Nobody',
      sub: c.out ? (now ? (c.severance ? `Leaves, ${fmtMoney(c.severance)} severance` : 'Leaves, nothing owed') : 'Leaves in January') : c.moves ? `Moves to ${c.car ? `${c.car}'s car` : 'the other car'}` : 'The seat is vacant' });
    const parts = [o.buyout ? `${fmtMoney(o.buyout)} buyout to ${teamInfo(o.from).short}` : null, pick.out && pick.severance ? `${fmtMoney(pick.severance)} severance to ${pick.outName}` : null].filter(Boolean);
    put(box,
      o.choices.length > 1 ? ui.segmented({ label: 'Who makes way', block: true, value: out || '', options: o.choices.map(opt), onChange: (v) => { out = v || null; draw(); } }) : null,
      h('p.staff-bond-due',
        due ? [h('b', `${fmtMoney(due)} due today`), `: ${parts.join(' and ')}. `] : [h('b', 'Nothing due today'), '. '],
        // Three lines at most, so the dialog keeps its height in a short window: without the cash the warning takes the place of the detail.
        !can ? h('em', `You cannot afford the ${fmtMoney(due)} it costs today.`) : [
          pick.out && now ? `${lastName(pick.outName)} leaves the team. ` : '',
          pick.moves && now ? `${lastName(pick.movesName)} moves to ${pick.car ? `${pick.car}'s car` : 'the other car'} and that rapport starts again. ` : '',
          now ? '' : `${last} leaves ${o.from ? teamInfo(o.from).short : 'the market'} now and starts with ${o.driverLast}. ${pick.out ? `${lastName(pick.outName)} stays until then and his severance is settled that day. ` : ''}`]),
      h('div.drivers-actions.actions', ui.btn(`Sign ${last}`, { kind: 'primary', icon: 'check', disabled: !can, title: can ? null : 'Not enough cash today.', onClick: sign }), ui.btn('Not now', { kind: 'ghost', onClick: () => close() })));
  };
  draw();
  close = ctx.modal({ kicker: `${o.driverName}'s race engineer`, title: `Sign ${o.name}`, wide: true, body: h('div.staff-bond-dlg',
    h('div', staffHead(state, o.id),
      h('p.staff-bio', `${last} ran ${o.driverLast}'s car at Mercedes for twelve seasons and six titles. He will join you whatever his contract says. There are no talks: these are the terms. Their rapport is settled from the first race.`)),
    h('div', bondFigs(state, o, { rapport: false }), box)) });
}
function bondCard(ctx, o) {
  const { state } = ctx; const i = P.staffInfo(state, o.id), last = lastName(o.name);
  return h('article.staff-card.staff-bond', { dataset: { bond: o.id } },
    h('div.staff-role', h('span', 'Open to you'), h('b', bondWhen(state, o))),
    ui.person({ name: i.name, cc: i.cc, sub: `Age ${i.age}, ${i.team ? `${teamInfo(i.team).short} race engineer to ${i.end}` : 'free agent'}`, color: i.team ? teamInfo(i.team).color : '#3a3a4a', rating: i.rating.overall, size: 52, cls: 'staff-who' }),
    h('div.staff-bond-main',
      h('p.staff-bio', `${o.driverLast}'s race engineer at Mercedes for twelve seasons and six titles. He will join you whatever his contract says, at a higher price than a normal move, and he will not turn you down.`),
      bondFigs(state, o),
      o.ok ? null : ui.note(o.reason, 'warn')),
    h('div.staff-foot.actions.actions-stretch',
      ui.btn(`Sign ${last}`, { kind: 'primary', disabled: !o.ok, title: o.ok ? null : o.reason, onClick: () => bondDialog(ctx) }),
      ui.btn('Profile', { kind: 'ghost', onClick: () => staffProfile(ctx, o.id) })));
}

function roleCard(ctx, role, slot) {
  const { state } = ctx; const t = state.teams[state.teamId];
  const id = role === 're' ? t.staff.re[slot] : t.staff[role];
  const drv = role === 're' && t.drivers[slot] ? P.D(state, t.drivers[slot]) : null;
  const label = h('div.staff-role', h('span', P.ROLE_NAME[role]), drv ? h('b', drv.num != null ? `Car ${drv.num}, ${drv.last}` : drv.last) : null);
  const arriving = Object.values(state.staff).find((p) => p.next && p.next.team === state.teamId && p.next.role === role && (role !== 're' || p.next.slot === slot));
  if (!id) {
    return h('article.staff-card.is-vacant', label, h('div.staff-vacant', h('h3', 'Vacant'),
      h('p.muted', arriving ? `A deputy is covering until ${arriving.name} starts on ${fmtDate(arriving.next.from)}.` : 'A deputy is covering at a rating of 62. Everything this role touches runs below par.'),
      arriving ? null : ui.btn('Find a replacement', { kind: 'primary', onClick: () => { tab = 'market'; mk.role = role; ctx.refresh(); } })));
  }
  const i = P.staffInfo(state, id), ending = i.end <= state.season, deal = P.staffDealType(state, id);
  const rap = role === 're' && drv ? P.engineerEffect(state, drv.id).rapport : null;
  const fin = i.fin != null ? P.staffComebackInfo(state, id) : null;
  return h('article.staff-card', { dataset: { staff: id } }, label,
    ui.person({ name: i.name, cc: i.cc, sub: nb(`Age ${i.age}`), color: teamInfo(state.teamId).color, rating: i.rating.overall, size: 52, cls: 'staff-who' }),
    h('div.staff-body',
      skills(i),
      rap != null ? h('div.staff-pair', h('span', 'Rapport with ', h('b', drv.last)), ui.bar({ value: Math.round(rap * 100), max: 100, tone: rap >= 1 ? 'pos' : undefined, color: rap >= 1 ? null : '#c9ccd6' }), h('span', rap >= 1 ? 'Settled' : rap > 0.4 ? 'Building' : 'New pairing')) : null,
      ui.kv([['Salary', nb(`${fmtMoney(i.salary)} a year`)], ['Contract', h('span', nb(`End of ${i.end}`), i.fin != null ? [' ', h('span.tone-info.people-nb', 'final contract')] : ending ? [' ', h('span.tone-warn.people-nb', 'ends this season')] : null)],
        arriving ? ['Replaced by', `${arriving.name}, ${fmtDate(arriving.next.from)}`] : null].filter(Boolean), { dense: true }),
      role === 'td' ? giftBlock(state, id) : null,
      role === 're' && drv ? practiceBlock(state, id, i, drv) : null,
      deal.wait ? ui.note(deal.wait.line, 'warn') : null),
    h('div.staff-foot.actions.actions-stretch',
      i.fin != null ? ui.btn('Add a season', { kind: ending && fin.ok && !arriving ? 'primary' : 'secondary', disabled: !fin.ok || !!arriving, title: arriving ? 'A replacement is already signed.' : fin.ok ? null : fin.reason, onClick: () => staffComebackDialog(ctx, id) })
      : ui.btn('Renew', { kind: ending && !arriving ? 'primary' : 'secondary', disabled: !deal.ok || !!arriving, title: arriving ? 'A replacement is already signed.' : deal.ok ? null : deal.reason, onClick: () => staffTalks(ctx, id) }),
      ui.btn('Release', { kind: 'danger', onClick: () => { const sev = P.staffSeverance(state, id);
        ctx.ask({ title: `Release ${i.name}`, danger: true, yes: sev ? `Release, pay ${fmtMoney(sev)}` : 'Release', text: `${sev ? `The contract carries ${fmtMoney(sev)} in severance.` : 'Nothing is owed on the contract.'} A deputy covers the role until you appoint someone.` })
          .then((yes) => { if (!yes) return; const r = P.releaseStaff(state, id); if (!r.ok) ctx.toast(r.reason, 'neg'); else { ctx.toast(`${lastName(i.name)} has left the team.`, 'info'); ctx.changed(); ctx.refresh(); } }); } })));
}

const pct = (v, digits = 1) => { const x = (v - 1) * 100; return Math.abs(x) < 0.05 ? 'Level' : `${x > 0 ? '+' : ''}${x.toFixed(digits)}%`; };
// Update 16: what a technical lead with a gift (world.js, Adrian Newey) adds to the car, measured against this team without him.
function giftBlock(state, id) {
  const e = safe(() => P.techLeadFigures(state, state.teamId)); if (!e || !e.gift || e.id !== id) return null;
  return h('div.staff-gift', { dataset: { gift: id } }, h('small', 'What he adds to the car'),
    h('div.staff-gift-figs', e.figs.map((f) => h('div', h('b', { class: f.good == null ? null : f.good ? 'tone-pos' : 'tone-neg' }, `${f.pct > 0 ? '+' : f.pct < 0 ? '-' : ''}${Math.abs(f.pct)}%`), h('span', f.label)))),
    h('span', 'Against this team without him. Estimates. The Development screen shows it on every project.'));
}
// Update 16, section 9: what a race engineer is worth in practice (people.engineerPractice). The three figures are where his
// driver's car opens each bar; the line under them is his own share against the average race engineer of the grid.
function practiceBlock(state, id, i, drv) {
  const e = safe(() => P.engineerPractice(state, id)); if (!e) return null;
  const pc = (v) => `${Math.round(v * 100)}%`, sg = (n) => `${n > 0 ? '+' : n < 0 ? '-' : ''}${Math.abs(n)}`;
  const tone = (v) => (v > e.base + 0.005 ? 'tone-pos' : v < e.base - 0.005 ? 'tone-neg' : null);
  const pts = Math.round(e.own.start.setup * 100), gain = Math.round(e.own.yield.setup * 100);
  const own = pts === 0 && gain === 0 ? `${lastName(i.name)} is level with an average race engineer.`
    : `${lastName(i.name)} against an average race engineer: ${sg(pts)} ${Math.abs(pts) === 1 ? 'point' : 'points'} of setup at the start, ${sg(gain)}% from every setup run.`;
  return h('div.staff-gift.staff-prac', { dataset: { practice: id } }, h('small', 'In practice'),
    h('div.staff-gift-figs.is-three', [['Setup', 'setup'], ['Track', 'knowledge'], ['Tyre data', 'tyreData']].map(([label, k]) => h('div', h('b', { class: tone(e.start[k]) }, pc(e.start[k])), h('span', label)))),
    h('span', `Where ${drv.last}'s car starts practice. The grid average is ${pc(e.base)}. ${own}`));
}
// Update 16, section 9: the setup tile of "What they add" ("Practice setup") shows what practice reads (people.practiceStaff), one column a
// car: where Setup opens and how much more or less than an average car every setup run brings. null when no car has a driver.
function setupTile(state, t) {
  const cars = t.drivers.map((id) => id && safe(() => P.practiceStaff(state, id))).filter(Boolean); if (!cars.length) return null;
  const base = P.PRACTICE.base, pc = (v) => `${Math.round(v * 100)}%`;
  return h('div.staff-effect', { dataset: { setupTile: '1' } }, h('small', 'Practice setup'),
    h('div.staff-effect-cars', cars.map((c) => { const d = P.D(state, c.driverId), v = c.start.setup, g = Math.round((c.yield.setup - 1) * 100);
      const gain = `${g > 0 ? '+' : g < 0 ? '-' : ''}${Math.abs(g)}%`;
      return h('div', { title: `${d.last}'s car starts practice with Setup at ${pc(v)} (grid average ${pc(base)}) and takes ${g === 0 ? 'as much as an average car' : `${Math.abs(g)}% ${g > 0 ? 'more' : 'less'} than an average car`} from every setup run.` },
        h('b', { class: v > base + 0.005 ? 'tone-pos' : v < base - 0.005 ? 'tone-neg' : null }, pc(v)), h('span.is-name', d.last), h('span', `${gain} a run`)); })));
}
/** Leadership (Update 15): the player as chief executive, and the team principal: himself, or the one he has appointed. */
function leadCard(ctx) {
  const { state } = ctx; const t = state.teams[state.teamId], m = state.manager || {}, lead = P.leadership(state, state.teamId), color = teamInfo(state.teamId).color;
  const arriving = Object.values(state.staff).find((p) => p.next && p.next.team === state.teamId && p.next.role === 'tp');
  const me = h('div.staff-lead-cell.is-me', h('small', 'Chief executive'),
    h('div.staff-principal', ui.avatar(m.name || 'You', color, { size: 52 }),
      h('div', h('b', m.name || 'You'), h('span', m.cc ? ui.flag(m.cc, { size: 12 }) : null, m.cc ? ' ' : '', BG_NAME[m.background] || 'You run the team'))),
    h('p.muted', { style: { fontSize: '13px' } }, 'The money, the sponsors, the board and every signing are yours.'));
  let tp;
  if (lead.combined) {
    tp = h('div.staff-lead-cell', h('small', 'Team principal'), h('h3', 'You hold both roles'),
      h('p.muted', { style: { fontSize: '13px' } }, arriving ? `${arriving.name} starts as team principal on ${fmtDate(arriving.next.from)}. You lead the race team until then.`
        : 'You lead the race team yourself and pay no principal. One with leadership above 80 lifts design speed, strategy calls, pit stops and car setup a little.'),
      arriving ? null : h('div.actions', ui.btn('Appoint a team principal', { kind: 'secondary', onClick: () => { tab = 'market'; mk.role = 'tp'; ctx.refresh(); } })));
  } else {
    const id = t.staff.tp, i = P.staffInfo(state, id), eff = P.principalEffect(state, state.teamId), ending = i.end <= state.season, deal = P.staffDealType(state, id);
    const fin = i.fin != null ? P.staffComebackInfo(state, id) : null, td = t.staff.td && P.staffInfo(state, t.staff.td);
    tp = h('div.staff-lead-cell', { dataset: { staff: id } }, h('small', 'Team principal'),
      ui.person({ name: i.name, cc: i.cc, sub: nb(`Age ${i.age}`), color, rating: i.rating.overall, size: 52, cls: 'staff-who' }),
      h('div.staff-lead-two', skills(i),
        ui.kv([['Salary', nb(`${fmtMoney(i.salary)} a year`)],
          ['Contract', h('span', nb(`End of ${i.end}`), i.fin != null ? [' ', h('span.tone-info.people-nb', 'final contract')] : ending ? [' ', h('span.tone-warn.people-nb', 'ends this season')] : null)],
          ['Effect', h('span', h('b', { class: eff.term > 1.0005 ? 'tone-pos' : eff.term < 0.9995 ? 'tone-neg' : null }, pct(eff.term)), Math.abs(eff.term - 1) < 0.0005 ? ', no change to design speed, strategy, pit stops or setup' : ' design speed, strategy, pit stops, setup')],
          eff.tech ? ['Design office', `Heads it${td ? ` with ${lastName(td.name)}` : ''}: design ${Math.round(eff.tech.design)}, reliability ${Math.round(eff.tech.reliability)}`] : null,
          arriving ? ['Replaced by', `${arriving.name}, ${fmtDate(arriving.next.from)}`] : null].filter(Boolean), { dense: true })),
      giftBlock(state, id),
      deal.wait ? ui.note(deal.wait.line, 'warn') : null,
      h('div.actions',
        i.fin != null ? ui.btn('Add a season', { kind: ending && fin.ok && !arriving ? 'primary' : 'secondary', disabled: !fin.ok || !!arriving, title: arriving ? 'A replacement is already signed.' : fin.ok ? null : fin.reason, onClick: () => staffComebackDialog(ctx, id) })
        : ui.btn('Renew', { kind: ending && !arriving ? 'primary' : 'secondary', disabled: !deal.ok || !!arriving, title: arriving ? 'A replacement is already signed.' : deal.ok ? null : deal.reason, onClick: () => staffTalks(ctx, id) }),
        ui.btn('Take the role yourself', { kind: 'danger', onClick: () => { const sev = P.staffSeverance(state, id);
          ctx.ask({ title: 'Take the role yourself', danger: true, yes: sev ? `Take the role, pay ${fmtMoney(sev)}` : 'Take the role',
            text: `${i.name} leaves the team. ${sev ? `His contract carries ${fmtMoney(sev)} in severance.` : 'Nothing is owed on the contract.'} You are chief executive and team principal from today.` })
            .then((yes) => { if (!yes) return; const r = P.setPost(state, 'both'); if (!r.ok) ctx.toast(r.reason, 'neg'); else { ctx.toast('You hold both roles.', 'info'); ctx.changed(); ctx.refresh(); } }); } })));
  }
  return h('article.staff-card.staff-lead', h('div.staff-role', h('span', 'Leadership'), h('b', lead.combined ? 'One person, both roles' : 'Two people')), h('div.staff-lead-grid', me, tp));
}

function teamTab(ctx) {
  const { state } = ctx; const t = state.teams[state.teamId], ids = Object.keys(state.teams);
  // A vacancy is shown once, on the vacant role card below, with its own button to the market.
  const issues = P.lineupIssues(state).filter((x) => x.screen === 'staff' && !(x.params && x.params.role));
  const arrivals = Object.values(state.staff).filter((p) => p.next && p.next.team === state.teamId);
  const eff = EFFECTS.map(([key, label, who]) => { const v = P.staffEffect(state, state.teamId, key); const rank = 1 + ids.filter((id) => P.staffEffect(state, id, key) > v + 1e-9).length; return { key, label, who, v, rank }; });
  const bond = safe(() => P.bondOffer(state));
  const bondDrv = (p) => (p.next.bond && P.D(state, p.next.bond)) || null;
  // He is here but on the other car: one swap puts him with his driver.
  const apart = bond && bond.status === 'here' && !bond.paired && bond.slot != null;
  return h('div.stack.stack-lg',
    issues.length ? h('div.drivers-issues', issues.map((x) => h('div.drivers-issue', { class: `is-${x.level}` }, h('span', x.text)))) : null,
    bond && bond.status === 'offer' ? bondCard(ctx, bond) : null,
    arrivals.length ? h('div.stack', arrivals.map((p) => h('div.staff-arrive',
      h('p', h('b', p.name), bondDrv(p) ? ` joins as ${P.fullName(bondDrv(p))}'s race engineer on ${fmtDate(p.next.from)}.` : ` joins as ${P.ROLE_NAME[p.next.role].toLowerCase()} on ${fmtDate(p.next.from)}.`,
        h('small', `${bondDrv(p) ? `Starts when ${bondDrv(p).last} does` : 'On gardening leave'}. ${fmtMoney(p.next.salary)} a year to ${p.next.end}.`)),
      ui.btn('Cancel the deal', { kind: 'ghost', size: 'sm', onClick: () => ctx.ask({ title: `Cancel the deal with ${p.name}`, danger: true, yes: 'Cancel the deal', text: `${p.name} is owed ${fmtMoney(Math.round(p.next.salary * 0.5))}, half a year of the agreed salary, and becomes a free agent.` })
        .then((yes) => { if (!yes) return; const r = P.cancelStaffNext(state, p.id); if (!r.ok) ctx.toast(r.reason, 'neg'); else { ctx.changed(); ctx.refresh(); } }) })))) : null,
    h('div.staff-chart',
      leadCard(ctx),
      h('div.staff-stem'), h('div.staff-rail'),
      h('div.staff-row', roleCard(ctx, 'td', 0), roleCard(ctx, 'aero', 0), roleCard(ctx, 'sd', 0)),
      h('div.staff-tier', h('span.section-title', 'Race engineers'),
        ui.btn('Swap engineers', { size: 'sm', kind: apart ? 'primary' : 'ghost', disabled: !(t.staff.re[0] && t.staff.re[1]), title: 'Each engineer moves to the other car. Rapport starts again.', onClick: () =>
          ctx.ask({ title: 'Swap the race engineers', yes: 'Swap', text: `Each engineer moves to the other driver. The rapport they have built starts again from nothing.${apart ? ` ${lastName(bond.name)} and ${bond.driverLast} are the exception: theirs is settled from the first race.` : ''}` })
            .then((yes) => { if (!yes) return; P.swapEngineers(state, state.teamId); ctx.changed(); ctx.refresh(); }) })),
      apart ? h('div', { style: { marginBottom: '10px' } }, ui.note(`${bond.name} is not on ${bond.driverLast}'s car. Swap the engineers to put them together: their rapport is settled from the first race.`, 'info')) : null,
      h('div.staff-row.is-two', roleCard(ctx, 're', 0), roleCard(ctx, 're', 1))),
    ui.card({ title: 'What they add', sub: `Against a par team of 80-rated staff, with your rank among the ${ids.length} teams. Practice setup: where each car starts and what a setup run adds, against an average car.` },
      h('div.staff-effects', eff.map((e) => { const cars = e.key === 'setup' ? setupTile(state, t) : null; if (cars) return cars; const x = (e.v - 1) * 100; return h('div.staff-effect', h('small', e.label),
        h('b', { class: x > 0.05 ? 'tone-pos' : x < -0.05 ? 'tone-neg' : null }, pct(e.v)), h('span', `${ord(e.rank)}, ${e.who.toLowerCase()}`)); }))));
}

function marketTab(ctx) {
  const { state } = ctx; const box = h('div');
  const draw = () => {
    const q = mk.q.trim().toLowerCase();
    const rows = P.staffMarket(state, { role: mk.role === 'all' ? null : mk.role, leads: true }).filter((r) => (!mk.free || r.kind === 'free') && (!q || P.P(state, r.id).name.toLowerCase().includes(q)))
      .map((r) => ({ ...r, i: P.staffInfo(state, r.id) }));
    const sub = (r) => (r.team ? `${teamInfo(r.team).short}, to ${r.end}` : r.i.st === 'leave' ? 'On gardening leave' : r.i.title && r.i.title !== r.i.roleName ? r.i.title : 'Out of work');
    const none = mk.role === 'tp' ? 'No team principal matches these filters. The retired ones are on the Retired tab.' : 'Nobody matches these filters.';
    // The bonded engineer is certain to join: his row says so where the others show their interest, and leads to the offer.
    const keen = (r) => (r.bond ? ui.pill('Will join', 'pos') : interestCell(r.interest));
    const go = (r) => (r.bond ? h('span.people-act', ui.btn(`Sign for ${r.bond.last}`, { size: 'sm', kind: 'primary', disabled: r.bond.ok === false, title: r.bond.ok === false ? r.bond.reason : null, onClick: () => bondDialog(ctx) }))
      : r.willing ? h('span.people-act', ui.btn('Open talks', { size: 'sm', kind: 'primary', onClick: () => staffTalks(ctx, r.id) })) : h('span.drivers-why', { class: r.wait && 'is-wait', title: r.blocker }, r.blocker));
    put(box,
      h('p.muted', { style: { fontSize: '13px', marginBottom: '8px' } }, `${rows.length} ${rows.length === 1 ? 'person' : 'people'}. Anyone under contract elsewhere serves gardening leave before starting.`),
      isNarrow() ? mobileList(rows, { empty: none, onRow: (r) => staffProfile(ctx, r.id),
        who: (r) => h('span.staff-name', h('span', h('b', r.i.name), h('small', P.ROLE_NAME[r.role]))), right: (r) => ui.rating(r.overall, { size: 'md' }),
        meta: (r) => [h('span', ui.flag(r.i.cc, { size: 12 }), ` Age ${r.age}`), h('span.is-long', sub(r)), h('span', 'Asks ', h('b', fmtMoney(r.bond ? r.bond.salary : r.ask))), h('span', r.bond ? (r.bond.now ? 'Can start now' : `Starts ${fmtDate(r.bond.starts)}`) : r.leave ? `Starts in ${r.leave} days` : 'Can start now')],
        foot: (r) => [keen(r), go(r)] })
      : ui.table({ rows, sortBy: 'overall', empty: none, onRow: (r) => staffProfile(ctx, r.id), columns: [
        { key: 'name', label: 'Name', sort: (r) => lastName(r.i.name), sortFirst: 'asc', render: (r) => h('span.staff-name', ui.flag(r.i.cc, { size: 13 }), h('span', h('b', r.i.name), h('small', sub(r)))) },
        mk.role === 'all' ? { key: 'role', label: 'Role', sort: (r) => P.ROLES.indexOf(r.role), render: (r) => P.ROLE_NAME[r.role] } : null,
        { key: 'age', label: 'Age', num: true, sort: true, width: 56, hide: 'md' },
        { key: 'overall', label: 'Rating', sort: true, width: 76, render: (r) => ui.rating(r.overall, { size: 'sm' }) },
        { key: 'ask', label: 'Asks', num: true, sort: (r) => (r.bond ? r.bond.salary : r.ask), render: (r) => fmtMoney(r.bond ? r.bond.salary : r.ask) },
        { key: 'leave', label: 'Can start', sort: (r) => (r.bond && r.bond.now ? 0 : r.leave), hide: 'md', render: (r) => (r.bond ? (r.bond.now ? ui.pill('Now', 'pos') : fmtDate(r.bond.starts)) : r.leave ? `In ${r.leave} days` : ui.pill('Now', 'pos')) },
        { key: 'interest', label: 'Interest', sort: (r) => (r.bond ? 101 : r.interest), hide: 'people-lg', width: 112, render: keen },
        { key: 'go', label: '', width: rows.some((r) => r.bond) ? 164 : 136, render: go },
      ].filter(Boolean) }));
  };
  draw();
  onLayoutFlip(box, draw);
  // The role filter is a segmented control where six options fit and a select where they do not; the container query shows one of the two.
  const pick = h('div.staff-role-pick');
  const drawPick = () => {
    const set = (v) => { mk.role = v; drawPick(); draw(); };
    const seg = ui.segmented({ label: 'Role', value: mk.role, onChange: set, options: [{ value: 'all', label: 'All' }, { value: 'tp', label: 'Principals' }, { value: 'td', label: 'Technical' }, { value: 'aero', label: 'Aero' }, { value: 're', label: 'Engineers' }, { value: 'sd', label: 'Sporting' }] });
    const sel = ui.select({ label: 'Role', value: mk.role, onChange: set, options: [{ value: 'all', label: 'All roles' }, { value: 'tp', label: 'Team principals' }, ...P.ROLES.map((r) => ({ value: r, label: r === 're' ? 'Race engineers' : P.ROLE_NAME[r] }))] });
    seg.classList.add('is-seg'); sel.classList.add('is-sel');
    put(pick, seg, sel);
  };
  drawPick();
  return h('div',
    h('div.staff-filters', pick,
      ui.input({ label: 'Search', placeholder: 'Name', value: mk.q, onInput: (v) => { mk.q = v; draw(); } }),
      ui.toggle({ label: 'Available now', value: mk.free, onChange: (v) => { mk.free = v; draw(); } })),
    box);
}

function retiredTab(ctx) {
  const { state } = ctx; const t = state.teams[state.teamId], box = h('div.stack.stack-lg');
  const draw = () => {
    const lead = P.leadership(state, state.teamId);
    const go = (r) => (r.ok ? h('span.people-act', ui.btn('Bring back', { size: 'sm', kind: 'primary', onClick: () => staffComebackDialog(ctx, r.id, r.role) })) : h('span.drivers-why', { title: r.reason }, r.reason));
    const sub = (r) => [r.retired ? `Retired after ${r.retired}` : 'Retired', r.lastTeam && state.teams[r.lastTeam] ? teamInfo(r.lastTeam).short : null].filter(Boolean).join(', ');
    const holder = (role) => { const ids = (role === 're' ? t.staff.re : [t.staff[role]]).filter(Boolean).map((id) => P.staffInfo(state, id)); return ids.length ? `You have ${ids.map((i) => `${i.name}, ${Math.round(i.rating.overall)}`).join(' and ')}` : 'Your post is vacant'; };
    put(box,
      h('p.muted', { style: { fontSize: '13px' } }, 'Anyone who has retired will return for one or two final seasons if you ask. Pay is fixed. Whoever holds the post makes way on the usual terms. A team principal takes that role from you and you stay chief executive.'),
      ['tp', ...P.ROLES].map((role) => {
        // someone with two posts (Adrian Newey) is listed under each, with the rating and pay of that post
        const rows = P.staffComebackMarket(state, { role }); if (role === 'tp' && !rows.length) return null;
        return ui.card({ title: role === 'tp' ? 'Team principals' : role === 're' ? 'Race engineers' : P.ROLE_NAME[role], sub: role === 'tp' ? (lead.combined ? 'You hold both roles' : `You have ${lead.tp.name}, ${Math.round(lead.tp.overall)}`) : holder(role) },
          isNarrow() ? mobileList(rows, { empty: 'Nobody has retired from this post.', onRow: (r) => staffProfile(ctx, r.id),
            who: (r) => h('span.staff-name', h('span', h('b', r.name), h('small', sub(r)))), right: (r) => ui.rating(r.overall, { size: 'md' }),
            meta: (r) => [h('span', ui.flag(r.cc, { size: 12 }), ` Age ${r.age}`), r.title ? h('span.is-long', r.title) : null, r.ok ? h('span', 'Pay ', h('b', fmtMoney(r.salary)), ' a year') : null].filter(Boolean),
            foot: (r) => [h('span'), go(r)] })
          : ui.table({ rows, empty: 'Nobody has retired from this post.', onRow: (r) => staffProfile(ctx, r.id), columns: [
            { key: 'name', label: 'Name', render: (r) => h('span.staff-name', ui.flag(r.cc, { size: 13 }), h('span', h('b', r.name), h('small', r.title && r.title !== P.ROLE_NAME[r.role] ? `${sub(r)}. ${r.title}` : sub(r)))) },
            { key: 'age', label: 'Age', num: true, width: 56 },
            { key: 'overall', label: 'Rating', width: 76, render: (r) => ui.rating(r.overall, { size: 'sm' }) },
            { key: 'salary', label: 'Pay a year', num: true, render: (r) => (r.ok ? fmtMoney(r.salary) : '') },
            { key: 'go', label: '', width: 148, render: go },
          ] }));
      }));
  };
  draw();
  onLayoutFlip(box, draw);
  return box;
}

/** Who leads every team (Update 15): chief executive and team principal, or one person in both roles, and what the principal adds. */
function allTab(ctx) {
  const { state } = ctx; const box = h('div');
  const rows = S.teamIds(state).map((id) => ({ id, lead: P.leadership(state, id), eff: P.principalEffect(state, id), pos: safe(() => S.constructorsPos(state, id), 99) })).sort((a, b) => a.pos - b.pos);
  const who = (x, post) => (x ? h('span.staff-who2', { class: x.player ? null : 'is-link', onClick: (e) => { if (!x.player) { e.stopPropagation(); staffProfile(ctx, x.id); } } }, h('b', x.name), h('small', post)) : h('span.staff-who2', h('b.muted', 'Vacant'), h('small', post)));
  const people = (r) => h('span.staff-all', r.lead.combined ? who(r.lead.tp, 'CEO and team principal') : [who(r.lead.ceo, 'CEO'), who(r.lead.tp, 'Team principal')]);
  const adds = (r) => h('b', { class: r.eff.term > 1.0005 ? 'tone-pos' : r.eff.term < 0.9995 ? 'tone-neg' : null, style: { fontFamily: 'var(--num)' } }, pct(r.eff.term));
  const badge = (r) => h('span', { title: teamInfo(r.id).name, 'aria-label': teamInfo(r.id).name }, ui.teamBadge(r.id, { size: 'sm', name: 'short' }));
  const draw = () => put(box,
    isNarrow() ? mobileList(rows, { empty: 'No teams.', who: badge, right: (r) => (r.eff.leadership == null ? null : ui.rating(r.eff.leadership, { size: 'md' })),
      meta: (r) => [people(r), Math.abs(r.eff.term - 1) < 0.0005 ? h('span', 'No effect') : h('span', 'Effect ', adds(r))] })
    : ui.table({ rows, rowClass: (r) => r.id === state.teamId && 'is-player', columns: [
      { key: 'team', label: 'Team', render: badge },
      { key: 'lead', label: 'Leadership', render: people },
      { key: 'rating', label: 'Leads at', width: 86, render: (r) => (r.eff.leadership == null ? h('span.muted', 'You') : ui.rating(r.eff.leadership, { size: 'sm' })) },
      { key: 'adds', label: 'Effect', num: true, width: 76, render: adds },
    ] }));
  draw(); onLayoutFlip(box, draw);
  return h('div.stack',
    h('p.muted', { style: { fontSize: '13px' } }, `Every team has a chief executive and a team principal. One person can hold both roles. The principal's leadership moves design speed, strategy calls, pit stops and car setup: 80 is level, each point is ${(P.LEADERSHIP.k * 100).toFixed(1)}%.`),
    box);
}

registerScreen({
  id: 'staff', title: 'Staff', group: 'people', order: 2,
  badge: (state) => safe(() => P.issueCount(state, 'staff'), 0) || null,
  render(root, ctx) {
    styles();
    const { state } = ctx; const t = state && state.teams && state.teams[state.teamId];
    if (!t || !t.staff || !state.staff) { root.append(ui.page({ title: 'Staff' }, ui.empty({ title: 'No staff yet.' }))); return; }
    const key = JSON.stringify(ctx.params || {});
    if (key !== lastParams) { lastParams = key; const p = ctx.params || {}; if (p.tab) tab = p.tab; if (p.role) mk.role = p.role;
      if (p.back && P.P(state, p.back)) { tab = 'retired'; setTimeout(() => staffComebackDialog(ctx, p.back), 0); } }
    const filled = [t.staff.td, t.staff.aero, t.staff.sd, ...t.staff.re].filter(Boolean), ending = P.expiringStaff(state, state.teamId).filter((p) => !p.next).length;
    const avg = filled.length ? Math.round(filled.reduce((a, id) => a + P.P(state, id).rating.overall, 0) / filled.length) : 0;
    root.append(ui.page({ kicker: `${state.season} season`, title: 'Staff', sub: 'You, your team principal and the five people who decide how good the car is and how well you race it.' },
      h('div.stats-row',
        ui.stat({ label: 'Senior staff pay', value: fmtMoney(P.staffSalaries(state, state.teamId)), sub: 'a year' }),
        ui.stat({ label: 'Average rating', value: avg ? `${avg}` : 'None', sub: filled.length < 5 ? `${5 - filled.length} ${5 - filled.length === 1 ? 'role' : 'roles'} vacant` : 'All five roles filled', tone: filled.length < 5 ? 'warn' : null }),
        ui.stat({ label: 'Contracts ending', value: `${ending}`, sub: ending ? `Out of contract after ${state.season}` : 'Nobody leaves this winter', tone: ending ? 'warn' : null })),
      ui.tabs({ active: tab, onChange: (id) => { tab = id; }, tabs: [
        { id: 'team', label: 'Your team', render: () => teamTab(ctx) },
        { id: 'market', label: 'Market', render: () => marketTab(ctx) },
        { id: 'retired', label: 'Retired', render: () => retiredTab(ctx) },
        { id: 'all', label: 'All teams', render: () => allTab(ctx) }] })));
  },
});
