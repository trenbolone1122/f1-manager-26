// New career (fm_shell_builder): who you are, which team you run, how the career plays.
import { retryImport } from '../../retry-import.js';
import { h, ui, registerScreen, mount, fmtMoney, ordinal, TEAMS, driverById } from '../kit.js';
import { TEAM_PROFILE, ENGINES } from '../../data/paddock.js';
import { FLAG } from '../../data/assets.js';
import { postChoice } from '../parts.js';

let WORLD = {}; try { WORLD = await retryImport('../../data/world.js', import.meta.url); } catch (e) { WORLD = {}; }
const BACKGROUNDS = WORLD.BACKGROUNDS || [
  { id: 'engineer', name: 'Engineer', blurb: 'You came up through the design office. Development runs a little faster.', effects: {} },
  { id: 'strategist', name: 'Strategist', blurb: 'You made your name on the pit wall. Strategy calls are sharper.', effects: {} },
  { id: 'commercial', name: 'Commercial', blurb: 'You sold sponsorship before you ran a team. Brands take your calls.', effects: {} },
  { id: 'racer', name: 'Racer', blurb: 'You raced yourself. Drivers listen to you.', effects: {} },
  { id: 'financier', name: 'Financier', blurb: 'You came from investment. You start with extra cash.', effects: {} },
];
const EFFECT_LABEL = { designSpeed: 'Design speed', aeroGain: 'Aero gains', staffTalks: 'Staff talks', engineTalks: 'Engine talks', strategy: 'Strategy', pitStop: 'Pit stops', setup: 'Set-up',
  sponsorTalks: 'Partner talks', sponsorFee: 'Partner fees', driverTalks: 'Driver talks', driverDev: 'Driver development', scouting: 'Scouting', startingCash: 'Starting cash', runningCosts: 'Running costs',
  boardPatience: 'Board patience', reliability: 'Reliability', funding: 'Owner funding' };
const effectText = (k, v) => (k === 'startingCash' ? `${EFFECT_LABEL[k]} +${fmtMoney(v)}` : `${EFFECT_LABEL[k] || k} ${v >= 1 ? '+' : '-'}${Math.round(Math.abs(v - 1) * 100)}%`);
// Update 15 (fm_people_dept): who leads each real team at the start, from the people data. One person can hold both posts.
const LEADS = (() => { const out = {}; for (const p of WORLD.STAFF || []) if (p.team && (p.role === 'tp' || p.role === 'ceo')) (out[p.team] = out[p.team] || {})[p.role] = p; return out; })();
const leadsOf = (t) => { const l = LEADS[t.id] || {}; return { ceo: l.ceo || null, tp: l.tp || (l.ceo ? null : { name: t.principal }) }; };
const BG_ICON = { engineer: 'wrench', strategist: 'timer', commercial: 'handshake', racer: 'flag', financier: 'landmark' };

const COUNTRY = { ae: 'United Arab Emirates', ar: 'Argentina', at: 'Austria', au: 'Australia', be: 'Belgium', br: 'Brazil', ca: 'Canada', ch: 'Switzerland', cl: 'Chile', cn: 'China', co: 'Colombia', cz: 'Czechia',
  de: 'Germany', dk: 'Denmark', ee: 'Estonia', eg: 'Egypt', es: 'Spain', fi: 'Finland', fr: 'France', gb: 'United Kingdom', gr: 'Greece', hk: 'Hong Kong', hu: 'Hungary', id: 'Indonesia', ie: 'Ireland', il: 'Israel',
  in: 'India', it: 'Italy', jp: 'Japan', ke: 'Kenya', kr: 'South Korea', ma: 'Morocco', mc: 'Monaco', mx: 'Mexico', my: 'Malaysia', ng: 'Nigeria', nl: 'Netherlands', no: 'Norway', nz: 'New Zealand', pe: 'Peru',
  ph: 'Philippines', pl: 'Poland', pt: 'Portugal', qa: 'Qatar', ro: 'Romania', sa: 'Saudi Arabia', se: 'Sweden', sg: 'Singapore', th: 'Thailand', tr: 'Turkey', tw: 'Taiwan', ua: 'Ukraine', us: 'United States',
  uy: 'Uruguay', ve: 'Venezuela', vn: 'Vietnam', za: 'South Africa' };
const COUNTRIES = Object.entries(COUNTRY).filter(([cc]) => FLAG[cc]).map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
const DIFF = [{ v: 25, label: 'Relaxed', sub: 'Rivals a little slower' }, { v: 50, label: 'Realistic', sub: 'The real order' }, { v: 70, label: 'Hard', sub: 'Rivals a little quicker' }, { v: 90, label: 'Brutal', sub: 'Rivals much quicker' }];
const LENGTH = [{ value: 25, label: '25%', sub: 'Short races' }, { value: 50, label: '50%', sub: 'Half distance' }, { value: 100, label: '100%', sub: 'Full distance' }];

const paceRank = Object.fromEntries(TEAMS.slice().sort((a, b) => b.perf.pace - a.perf.pace).map((t, i) => [t.id, i + 1]));
const engineOf = (t) => ENGINES.find((e) => e.pu === t.pu || (e.teams || []).includes(t.id)) || null;

// The form survives a visit to another screen and back.
const form = { step: 0, name: '', cc: 'us', background: 'commercial', teamId: 'ferrari', raceLength: 25, difficulty: 50, career: '', post: 'both' };

registerScreen({
  id: 'newgame', title: 'New career', group: 'home', order: 0, nav: false, chrome: false,
  render(root, ctx) {
    const { shell } = ctx;
    const body = h('div.ng-body'); const foot = h('div.ng-foot'); const stepsBox = h('div.ng-steps');
    root.append(h('div.ng',
      h('header.ng-head', h('button.page-back', { type: 'button', onClick: () => ctx.nav('title') }, ui.icon('chevron-left', { size: 16 }), 'Title'), h('h1.ng-title', 'New career'), stepsBox),
      body, foot));

    const go = (n) => { form.step = n; draw(); root.querySelector('.ng-body').scrollTop = 0; root.scrollTop = 0; };
    const nameOk = () => form.name.trim().length >= 2;

    function stepManager() {
      const input = ui.input({ label: 'Your name', value: form.name, placeholder: 'First and last name', maxlength: 40, onInput: (v) => { form.name = v; drawFoot(); }, onEnter: () => nameOk() && go(1) });
      const sel = ui.select({ label: 'Nationality', options: COUNTRIES, value: form.cc, onChange: (v) => { form.cc = v; } });
      const cards = h('div.ng-bgs', { role: 'radiogroup', 'aria-label': 'Background' }, BACKGROUNDS.map((b) => h('button.ng-bg', { type: 'button', role: 'radio', 'aria-checked': String(form.background === b.id), class: form.background === b.id && 'on',
        onClick: () => { form.background = b.id; draw(); } },
        h('span.ng-bg-ico', ui.icon(BG_ICON[b.id] || 'user', { size: 20 })), h('b', b.name), h('p', b.blurb),
        h('span.ng-bg-fx', Object.entries(b.effects || {}).map(([k, v]) => ui.pill(effectText(k, v), 'pos'))),
        b.example ? h('small', b.example) : null)));
      return h('div.ng-step',
        h('div.ng-intro', h('h2', 'Chief executive'), h('p', 'The team is yours on 16 February 2026. You can lead the race team as well or keep its real team principal.')),
        h('div.ng-row2', input, sel),
        h('h3.section-title', 'Background'), cards);
    }

    function teamCard(t) {
      const p = TEAM_PROFILE[t.id] || {}; const on = form.teamId === t.id;
      return h('button.ng-team', { type: 'button', role: 'radio', 'aria-checked': String(on), class: on && 'on', style: { '--tc': t.color }, onClick: () => { form.teamId = t.id; draw(); }, dataset: { team: t.id } },
        h('span.ng-team-top', ui.teamBadge(t.id, { size: 'lg' }), h('span.ng-team-name', h('b', t.short), h('small', t.pu))),
        h('span.ng-team-drv', t.drivers.map((id) => { const d = driverById[id]; return h('span', ui.flag(d.cc, { size: 11 }), d.last); })),
        h('span.ng-team-stats',
          h('span', h('small', 'Car'), ui.rating(t.perf.pace, { size: 'sm' })),
          h('span', h('small', 'Budget'), h('b.num', fmtMoney(p.budget || 0))),
          h('span', h('small', 'Target'), h('b.num', p.expectation ? ordinal(p.expectation) : ''))));
    }
    function teamDetail() {
      const t = TEAMS.find((x) => x.id === form.teamId); const p = TEAM_PROFILE[t.id] || {}; const e = engineOf(t);
      const fac = p.facilities ? Object.values(p.facilities).reduce((a, f) => a + (f.level || 0), 0) / Object.keys(p.facilities).length : null;
      return h('aside.ng-detail', { style: { '--tc': t.color } },
        h('div.ng-detail-hero', ui.photo({ src: './assets/img/facilities/hq.jpg', ratio: '21 / 9', alt: '' }), h('div.ng-detail-id', ui.teamBadge(t.id, { size: 'xl' }), h('div', h('b', t.name), h('small', t.base)))),
        h('p.ng-detail-obj', p.objective || ''),
        h('div.stats-row.ng-detail-stats',
          ui.stat({ label: 'Car pace', value: ordinal(paceRank[t.id]), sub: `Rated ${t.perf.pace}` }),
          ui.stat({ label: 'Annual budget', value: fmtMoney(p.budget || 0), sub: `Cash ${fmtMoney(p.cash0 || 0)}` }),
          ui.stat({ label: 'Board target', value: p.expectation ? ordinal(p.expectation) : '', sub: p.constructors2025 ? `${ordinal(p.constructors2025)} in 2025` : 'New team in 2026' })),
        h('div.ng-detail-drivers', t.drivers.map((id) => ui.driver(id, { size: 44, sub: `Rated ${driverById[id].rating.overall}` }))),
        ui.kv([
          ['Power unit', e ? `${t.pu}${e.works === t.id ? ', works team' : ', customer'}` : t.pu],
          ['Chassis', t.chassis],
          ['Facilities', fac != null ? `${fac.toFixed(1)} of 5 on average` : ''],
          ['Staff', p.staffCount ? `About ${p.staffCount.toLocaleString('en-US')}` : ''],
          ['Owner', p.owner || ''],
          ...(() => { const l = leadsOf(t); return l.ceo && l.tp ? [['Chief executive', l.ceo.name], ['Team principal', l.tp.name]] : [['CEO and team principal', (l.tp || l.ceo || {}).name]]; })(),
        ].filter((r) => r[1]), { dense: true }),
        p.notes ? h('p.ng-detail-notes', p.notes) : null);
    }
    function stepTeam() {
      return h('div.ng-step.ng-step-team',
        h('div.ng-intro', h('h2', 'Choose your team'), h('p', 'Eleven real teams as they start 2026. Bigger teams bring money and pressure. Smaller ones give you time.')),
        h('div.ng-teamwrap', h('div.ng-teams', { role: 'radiogroup', 'aria-label': 'Team' }, TEAMS.map(teamCard)), teamDetail()));
    }

    function stepCareer() {
      const t = TEAMS.find((x) => x.id === form.teamId); const bg = BACKGROUNDS.find((b) => b.id === form.background);
      const nearest = DIFF.reduce((a, d) => (Math.abs(d.v - form.difficulty) < Math.abs(a.v - form.difficulty) ? d : a), DIFF[0]);
      const l = leadsOf(t), tp = l.tp, makesWay = l.ceo && tp ? ` ${l.ceo.name} makes way for you as chief executive.` : '';
      const sum = h('small'), with_ = h('span');
      const paint = () => { sum.textContent = form.post === 'ceo' ? 'CEO' : 'CEO and team principal';
        mount(with_, ui.flag(form.cc, { size: 13 }), ` ${bg ? bg.name : ''} background${form.post === 'ceo' && tp ? `, with ${tp.name} as team principal` : ''}`); };
      paint();
      return h('div.ng-step',
        h('div.ng-intro', h('h2', 'Career settings'), h('p', 'Race length and difficulty can be changed later in Settings, your role on the Staff screen.')),
        h('div.ng-row2',
          ui.segmented({ label: 'Race length', options: LENGTH, value: form.raceLength, block: true, onChange: (v) => { form.raceLength = v; }, hint: 'Share of the real race distance. Tyre wear scales with it.' }),
          ui.segmented({ label: 'Difficulty', options: DIFF.map((d) => ({ value: d.v, label: d.label, sub: d.sub })), value: nearest.v, block: true, onChange: (v) => { form.difficulty = v; }, hint: 'Moves the pace of rival cars. Realistic keeps the 2026 order.' })),
        postChoice({ value: form.post, onChange: (v) => { form.post = v; paint(); },
          both: tp ? `You lead the race team yourself. ${tp.name} steps aside.${makesWay}` : 'You lead the race team yourself.',
          ceo: tp ? `${tp.name} stays as team principal${tp.salary ? ` at ${fmtMoney(tp.salary)} a year` : ''}.${makesWay}` : '' }),
        ui.input({ label: 'Career name', value: form.career, placeholder: `${form.name.trim() || 'Chief Executive'}, ${t.short}`, maxlength: 40, onInput: (v) => { form.career = v; }, hint: 'Shown on the save slot. You can keep several careers.' }),
        h('div.ng-summary', { style: { '--tc': t.color } }, ui.teamBadge(t.id, { size: 'xl' }),
          h('div.grow', sum, h('b', form.name.trim() || 'Chief Executive'), with_),
          h('div', h('small', 'Team'), h('b', t.name), h('span', `${t.drivers.map((id) => driverById[id].last).join(' and ')}`))),
        ui.note('The career saves itself to the cloud as you play. Round 1 is the Australian Grand Prix on 8 March 2026.', 'info'));
    }

    function start() {
      const t = TEAMS.find((x) => x.id === form.teamId);
      try {
        shell.career.create({ manager: { name: form.name.trim(), cc: form.cc, background: form.background, ...(form.post === 'ceo' ? { post: 'ceo' } : {}) }, teamId: form.teamId, name: form.career.trim() || undefined,
          settings: { raceLength: form.raceLength, difficulty: form.difficulty } });
        ctx.toast(`Welcome to ${t.short}.`, 'pos');
        form.step = 0; form.career = '';
      } catch (e) { console.error(e); ctx.toast(`The career could not be started: ${e.message}`, 'neg'); }
    }
    function drawFoot() {
      const s = form.step;
      mount(foot,
        s > 0 ? ui.btn('Back', { kind: 'ghost', icon: 'chevron-left', onClick: () => go(s - 1) }) : h('span'),
        h('span.ng-foot-note.muted', s === 0 && !nameOk() ? 'Enter your name to go on.' : ''),
        s < 2 ? ui.btn(s === 0 ? 'Choose a team' : 'Career settings', { kind: 'primary', size: 'lg', iconRight: 'arrow-right', disabled: !nameOk(), onClick: () => go(s + 1) })
          : ui.btn('Start career', { kind: 'primary', size: 'lg', iconRight: 'play', onClick: start }));
    }
    function draw() {
      mount(stepsBox, ui.steps(['You', 'Team', 'Career'], form.step, { onPick: (i) => { if (i < form.step || nameOk()) go(i); } }));
      mount(body, form.step === 0 ? stepManager() : form.step === 1 ? stepTeam() : stepCareer());
      drawFoot();
      if (form.step === 1) ctx.showroom.show({ teamId: form.teamId, view: 'car' }); else ctx.showroom.show({ teamId: form.teamId, view: 'car' });
    }
    draw();
  },
});
