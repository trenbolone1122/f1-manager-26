// Driver panel: one per player car (fm_race_hud_builder). Live data, pace and energy modes, instructions,
// pit plan, Box with compound picker, pit wall hints and the engineer's radio. Qualifying swaps in send-out controls.
import { PROGRAMMES } from '../timed.js';
import { bestClass } from '../weather.js';
import { circuitInfo } from '../../sim.js';
import { outlookFor, conditionTrend, windowLabel, lossLabel, paceLabel, wearLabel } from './stint.js';
import { el, setText, setHTML, setHidden, setVar, toggle, setTyre, tyreHTML, fmtGap, fmtLap, secClass, pct, compound, COMPOUND_ORDER, PACE, ENERGY, INSTRUCTIONS, ICON, on, esc } from './util.js';

const seg = (kind, list) => `<div class="rc-seg" data-kind="${kind}" role="group">${list.map((m) => `<button type="button" data-v="${m.id}" title="${esc(m.note)}"><span class="l">${m.label}</span><span class="s">${m.short}</span></button>`).join('')}</div>`;
const Q_STATE = { garage: 'In the garage', out: 'Out lap', flying: 'Flying lap', in: 'In lap' };
const QUALI_SETS = ['S', 'M', 'I', 'W'], PRACTICE_SETS = ['S', 'M', 'H', 'I', 'W'];
// Practice programmes in the order the pit wall offers them, with what a run builds (the gains come from the model).
const PROG_ORDER = ['setup', 'tyreData', 'qualiSim', 'raceSim'].filter((k) => PROGRAMMES[k]);
const PROG_SHORT = { setup: 'Setup', tyreData: 'Tyre data', qualiSim: 'Quali sim', raceSim: 'Race sim' };
const PROG_FUEL = { setup: 8, tyreData: 8, qualiSim: 3, raceSim: 15 };
const FUEL_LOADS = [
  { id: '3', laps: 3, label: 'Low (3L)', short: 'Low', note: 'Light fuel load for qualifying pace' },
  { id: '8', laps: 8, label: 'Med (8L)', short: 'Med', note: 'Medium fuel load for setup and tyre checks' },
  { id: '15', laps: 15, label: 'High (15L)', short: 'High', note: 'Heavy fuel load for long-run race simulation' },
];
const PREP = [['setup', 'Setup'], ['knowledge', 'Track'], ['tyreData', 'Tyre data']];
const PREP_WORD = { setup: 'setup', knowledge: 'track knowledge', tyreData: 'tyre data' };
function gainText(id) {
  const pr = PROGRAMMES[id]; if (!pr) return '';
  const ks = Object.keys(pr.yield || {}).sort((a, b) => pr.yield[b] - pr.yield[a]).map((k) => PREP_WORD[k] || k);
  return `${pr.laps} flying laps. Builds ${ks[0] || 'pace'}${ks.length > 1 ? ', some ' + ks.slice(1).join(' and ') : ''}.`;
}

const OUT_REASON = { Mechanical: 'Mechanical failure', Accident: 'Accident', Collision: 'Collision' };
export function planHTML(plan, totalLaps) {
  if (!plan || !plan.length) return '';
  const total = Math.max(1, plan.reduce((a, s) => a + (s.laps || 0), 0) || totalLaps || 1);
  let acc = 0, out = '';
  plan.forEach((s, i) => {
    const k = compound(s.compound); acc += s.laps || 0;
    out += `<span class="st" style="flex:${Math.max(0.5, s.laps || 0)} 1 0;--tc:${k.color}"><b>${k.id}</b>${i < plan.length - 1 ? `<em>${acc}</em>` : ''}</span>`;
  });
  return out;
}
const planKey = (plan) => (plan ? plan.map((s) => s.compound + s.laps).join('-') : '');

export function createPanel(dir, config, driverId, index, { api, onStrategy, onFocus, onOpenPitWall, timed, drive = false, drivePlayer = false }) {
  const practice = config.type === 'practice';
  const manager = !timed && !drive, lapTime = manager ? circuitInfo(config.circuitId).lap : 0;
  const d = dir.driver(driverId);
  const entry = (config.entries || []).find((e) => e.driverId === driverId);
  const t = dir.team((entry && entry.teamId) || config.playerTeamId);
  const root = el('section', 'rc-panel rc-pe' + (timed ? ' is-timed' : '') + (practice ? ' is-practice' : ''));
  root.dataset.tab = 'car' + (index + 1); root.dataset.id = driverId; root.style.setProperty('--team', t.color);
  if (manager) root.dataset.manager = '1';
  if (drivePlayer) root.dataset.drivePlayer = '1';
  const chipHTML = drive ? `
    <button type="button" class="rc-pn-chip" aria-label="Open pit wall for ${esc(d.last)}">
      <span class="ch-pos"><i>P</i><b></b></span>
      <span class="ch-code">${esc(d.code)}</span>
      ${tyreHTML('M', 'sm')}
      <span class="ch-wear"></span>
      <span class="ch-batt">${ICON.bolt}<b></b></span>
      <span class="ch-box" hidden></span>
    </button>` : '';
  root.innerHTML = `${chipHTML}
    <header class="rc-pn-head">
      <button type="button" class="rc-pn-id" aria-label="Focus camera on ${esc(d.last)}">
        <span class="rc-pn-pos"><i>P</i><b></b></span>
        <span class="rc-pn-name"><b>${esc(d.last)}</b><em>${esc(d.code)}</em><i>${d.num !== '' ? d.num + ' ' : ''}${esc(t.short)}</i></span>
      </button>
      ${t.logo ? `<img class="rc-pn-logo" alt="${esc(t.short)}" src="${t.logo}">` : ''}
      ${manager ? '<button type="button" class="rc-hand" data-auto aria-pressed="false">Give to AI</button>' : ''}
      <div class="rc-pn-lap"><span></span><b></b></div>
      <button type="button" class="rc-pn-fold" aria-label="Show more or fewer controls" aria-expanded="true">${ICON.chevron}</button>
    </header>
    <div class="rc-pn-mini">
      <span class="g ahead"></span>${tyreHTML('M')}<span class="w"><i></i></span><b class="bx" hidden></b><span class="g behind"></span>
    </div>
    <div class="rc-pn-body">
      <div class="rc-pn-out" hidden><b>Retired</b><span></span></div>
      <div class="rc-pn-gaps">
        <div class="ahead"><span class="k">Ahead</span><b></b><span class="v"></span></div>
        <div class="behind"><span class="k">Behind</span><b></b><span class="v"></span></div>
      </div>
      <div class="rc-pn-meters">
        <div class="rc-meter is-tyre">${tyreHTML('M')}<div class="m"><div class="t"><span class="n"><span class="l"></span><span class="s"></span></span><b></b></div><div class="rc-bar"><i></i></div></div></div>
        <div class="rc-meter is-batt"><span class="ic">${ICON.bolt}</span><div class="m"><div class="t"><span class="n">Battery</span><b></b></div><div class="rc-bar"><i></i></div></div></div>
      </div>
      <div class="rc-pn-race">
        ${manager ? `<button type="button" class="rc-stint-readout" aria-label="Tyre outlook for ${esc(d.last)}. Open strategy">
          <span class="recent"><svg viewBox="0 0 62 18" aria-hidden="true"><polyline/></svg><b></b></span>
          <span class="window"></span><span class="end"></span>
        </button>` : ''}
        <div class="rc-pn-ctl"><label>Pace</label>${seg('pace', PACE)}</div>
        <div class="rc-pn-ctl"><label>Energy</label>${seg('energy', ENERGY)}</div>
        <div class="rc-pn-instr">${INSTRUCTIONS.map((m) => `<button type="button" class="rc-chip" data-instr="${m.id}" aria-pressed="false" title="${esc(m.note)}">${m.id === 'kerbs' ? 'Use kerbs' : m.label}</button>`).join('')}${manager ? '' : '<button type="button" class="rc-chip auto" data-auto aria-pressed="false" title="Your race engineer makes the calls for this car">AI engineer runs this car</button>'}</div>
        <div class="rc-pn-pit">
          <button type="button" class="rc-plan" aria-label="Open the strategy editor"><span class="rc-plan-bar"></span><span class="rc-plan-now"></span></button>
          <button type="button" class="rc-box"><b>Box</b><span></span></button>
        </div>
      </div>
      <div class="rc-pn-quali">
        <div class="rc-q-state"><b></b><span></span></div>
        <div class="rc-q-sec"><span><i>S1</i><b></b></span><span><i>S2</i><b></b></span><span><i>S3</i><b></b></span></div>
        ${practice ? `<div class="rc-q-prep" aria-label="Weekend preparation">${PREP.map(([k, l]) => `<span data-k="${k}" title="${PREP_WORD[k]}"><i>${k === 'tyreData' ? '<span class="l">Tyre data</span><span class="s">Tyres</span>' : l}</i><b></b><u><em></em><s hidden></s></u></span>`).join('')}</div><p class="rc-q-start" hidden></p>` : ''}
        <div class="rc-q-send">
          <div class="rc-q-sets"></div>
          ${practice
    ? `<div class="rc-seg" data-kind="prog" role="group">${PROG_ORDER.map((k, i) => `<button type="button" data-v="${k}"${i === 0 ? ' class="on"' : ''} title="${esc(PROGRAMMES[k].text)}">${PROG_SHORT[k] || esc(PROGRAMMES[k].name)}</button>`).join('')}</div>${drivePlayer ? `<div class="rc-seg" data-kind="fuel" role="group" aria-label="Fuel load">${FUEL_LOADS.map((f) => `<button type="button" data-v="${f.id}"${f.laps === 8 ? ' class="on"' : ''} title="${esc(f.note)}"><span class="l">${f.label}</span><span class="s">${f.short}</span></button>`).join('')}</div>` : ''}<p class="rc-q-gain"></p>`
    : '<div class="rc-seg" data-kind="runs" role="group"><button type="button" data-v="1" class="on" aria-label="1 flying lap"><span class="l">1 flying lap</span><span class="s">1 lap</span></button><button type="button" data-v="2" aria-label="2 flying laps"><span class="l">2 flying laps</span><span class="s">2 laps</span></button></div>'}
          <button type="button" class="rc-box rc-q-go"><b>Send out</b><span></span></button>
        </div>
      </div>
      <div class="rc-pn-hints"></div>
      <div class="rc-boxpick" hidden>
        <div class="rc-bp-title">Box <span></span></div>
        <div class="rc-bp-tyres">${COMPOUND_ORDER.map((c) => `<button type="button" data-c="${c}">${tyreHTML(c, 'lg')}<span>${compound(c).name}</span></button>`).join('')}</div>
        <div class="rc-seg" data-kind="when" role="group"><button type="button" data-v="now" class="on">This lap</button><button type="button" data-v="next">Next lap</button></div>
        <div class="rc-bp-note"></div>
        <div class="rc-bp-act"><button type="button" class="rc-btn ghost" data-bp="cancel">Cancel</button><button type="button" class="rc-btn primary" data-bp="ok">Confirm</button></div>
      </div>
      <div class="rc-pn-radio"><span class="ic">${ICON.radio}</span><span class="tx"></span></div>
    </div>`;
  const $ = (s) => root.querySelector(s);
  const n = {
    pos: $('.rc-pn-pos b'), lapK: $('.rc-pn-lap span'), lapV: $('.rc-pn-lap b'),
    chip: $('.rc-pn-chip'), chPos: $('.rc-pn-chip .ch-pos b'), chTy: $('.rc-pn-chip .rc-ty'), chWear: $('.rc-pn-chip .ch-wear'), chBatt: $('.rc-pn-chip .ch-batt b'), chBox: $('.rc-pn-chip .ch-box'),
    aB: $('.rc-pn-gaps .ahead b'), aV: $('.rc-pn-gaps .ahead .v'), bB: $('.rc-pn-gaps .behind b'), bV: $('.rc-pn-gaps .behind .v'),
    mA: $('.rc-pn-mini .ahead'), mB: $('.rc-pn-mini .behind'), mTy: $('.rc-pn-mini .rc-ty'), mW: $('.rc-pn-mini .w i'), mBx: $('.rc-pn-mini .bx'),
    ty: $('.rc-meter.is-tyre .rc-ty'), tyL: $('.rc-meter.is-tyre .n .l'), tyS: $('.rc-meter.is-tyre .n .s'), tyV: $('.rc-meter.is-tyre .t b'), tyBar: $('.rc-meter.is-tyre .rc-bar i'), tyMeter: $('.rc-meter.is-tyre'),
    baV: $('.rc-meter.is-batt .t b'), baBar: $('.rc-meter.is-batt .rc-bar i'), baMeter: $('.rc-meter.is-batt'),
    pace: Array.from(root.querySelectorAll('[data-kind="pace"] button')), energy: Array.from(root.querySelectorAll('[data-kind="energy"] button')),
    instr: Array.from(root.querySelectorAll('[data-instr]')), auto: $('[data-auto]'),
    readout: $('.rc-stint-readout'), trend: $('.rc-stint-readout polyline'), avg: $('.rc-stint-readout b'), window: $('.rc-stint-readout .window'), end: $('.rc-stint-readout .end'),
    planBar: $('.rc-plan-bar'), planNow: $('.rc-plan-now'), box: $('.rc-pn-race .rc-box'), boxB: $('.rc-pn-race .rc-box b'), boxS: $('.rc-pn-race .rc-box span'),
    hints: $('.rc-pn-hints'), pick: $('.rc-boxpick'), pickSub: $('.rc-bp-title span'), pickTy: Array.from(root.querySelectorAll('.rc-bp-tyres button')), pickWhen: Array.from(root.querySelectorAll('[data-kind="when"] button')), pickNote: $('.rc-bp-note'),
    radio: $('.rc-pn-radio'), radioT: $('.rc-pn-radio .tx'),
    out: $('.rc-pn-out'), outT: $('.rc-pn-out span'),
    qState: $('.rc-q-state b'), qBest: $('.rc-q-state span'), qSec: Array.from(root.querySelectorAll('.rc-q-sec b')), qSets: $('.rc-q-sets'), qRuns: Array.from(root.querySelectorAll('[data-kind="runs"] button')), qProg: Array.from(root.querySelectorAll('[data-kind="prog"] button')), qFuel: Array.from(root.querySelectorAll('[data-kind="fuel"] button')), qGain: $('.rc-q-gain'), qPrep: Array.from(root.querySelectorAll('.rc-q-prep > span')), qStart: $('.rc-q-start'), qGo: $('.rc-q-go'), qGoB: $('.rc-q-go b'), qGoS: $('.rc-q-go span'),
  };
  if (drivePlayer) {
    // Human driver controls speed, line, kerbs and defending directly on track; keep Energy, Plan, Box, Hints & Radio live.
    const paceCtl = root.querySelector('[data-kind="pace"]');
    if (paceCtl) {
      paceCtl.hidden = true;
      if (paceCtl.parentElement) paceCtl.parentElement.hidden = true;
    }
    const instrRow = root.querySelector('.rc-pn-instr');
    if (instrRow) instrRow.hidden = true;
    for (const b of n.pace) { b.disabled = true; b.tabIndex = -1; }
    for (const b of n.instr) { b.disabled = true; b.tabIndex = -1; }
    if (n.auto) { n.auto.hidden = true; n.auto.disabled = true; n.auto.tabIndex = -1; }
  }
  let wxNow = null;            // latest weather, for the box picker default
  let start0 = null, startLine = '';           // practice: the bars this car opened the session with
  let car = null, pick = { open: false, compound: 'M', when: 'now' }, qSel = { compound: 'S', runs: 1, prog: PROG_ORDER[0], fuelLaps: PROG_FUEL[PROG_ORDER[0]] || 8, manual: false }, planK = null, lastTotal = 0, radioId = null, hintsK = '', setsK = '';
  const cmd = (c) => api.command({ ...c, driverId });
  const offs = [];
  if (drive) offs.push(on(root, 'click', '.rc-pn-chip', () => onOpenPitWall && onOpenPitWall(driverId)));
  offs.push(on(root, 'click', '.rc-pn-id', () => onFocus && onFocus(driverId)));
  // With both panels open (desk) the chevron switches between the short form the screen has room for and every control;
  // in the folded layout it folds the panel back to its line.
  offs.push(on(root, 'click', '.rc-pn-fold', (b) => {
    const host = root.closest('.rc-root'); const desk = !!host && host.dataset.layout === 'desk';
    if (desk) {
      const base = root.dataset.base || ''; if (!base) return;
      if (drivePlayer && base === 'is-compact') return;
      const more = root.dataset.more !== '1';
      root.classList.toggle('is-tight', base === 'is-tight' && !more);
      root.classList.toggle('is-compact', !timed && !more);
      b.setAttribute('aria-expanded', more ? 'true' : 'false');
      if (more) root.dataset.more = '1'; else delete root.dataset.more;
      return;
    }
    root.classList.toggle('is-folded');
    b.setAttribute('aria-expanded', root.classList.contains('is-folded') ? 'false' : 'true');
  }));
  offs.push(on(root, 'click', '.rc-pn-mini', () => { root.classList.remove('is-folded'); }));
  offs.push(on(root, 'click', '[data-kind="pace"] button', (b) => cmd({ type: 'pace', mode: b.dataset.v })));
  offs.push(on(root, 'click', '[data-kind="energy"] button', (b) => cmd({ type: 'energy', mode: b.dataset.v })));
  offs.push(on(root, 'click', '[data-instr]', (b) => cmd({ type: 'instruction', kind: b.dataset.instr, on: b.getAttribute('aria-pressed') !== 'true' })));
  offs.push(on(root, 'click', '[data-auto]', (b) => cmd({ type: 'auto', on: b.getAttribute('aria-pressed') !== 'true' })));
  offs.push(on(root, 'click', '.rc-plan, .rc-stint-readout', () => onStrategy && onStrategy(driverId)));
  offs.push(on(root, 'click', '.rc-pn-race .rc-box', () => {
    if (!car) return;
    if (car.box) { cmd({ type: 'cancelBox' }); return; }
    openPick();
  }));
  offs.push(on(root, 'click', '.rc-bp-tyres button', (b) => { pick.compound = b.dataset.c; paintPick(); }));
  offs.push(on(root, 'click', '[data-kind="when"] button', (b) => { pick.when = b.dataset.v; paintPick(); }));
  offs.push(on(root, 'click', '[data-bp]', (b) => {
    if (b.dataset.bp === 'ok') cmd({ type: 'box', compound: pick.compound, when: pick.when });
    closePick();
  }));
  offs.push(on(root, 'click', '.rc-hint[data-box]', (b) => openPick(b.dataset.box)));
  offs.push(on(root, 'click', '.rc-q-sets button', (b) => { qSel.compound = b.dataset.c; qSel.manual = true; setsK = ''; }));
  // a new programme brings its own tyre and default fuel load back, until the player picks another one
  offs.push(on(root, 'click', '[data-kind="prog"] button', (b) => {
    qSel.prog = b.dataset.v;
    qSel.manual = false;
    qSel.fuelLaps = PROG_FUEL[qSel.prog] || 8;
    setsK = '';
    n.qProg.forEach((x) => toggle(x, 'on', x === b));
    n.qFuel.forEach((x) => toggle(x, 'on', +x.dataset.v === qSel.fuelLaps));
  }));
  offs.push(on(root, 'click', '[data-kind="fuel"] button', (b) => {
    qSel.fuelLaps = Math.max(2, +b.dataset.v || 8);
    n.qFuel.forEach((x) => toggle(x, 'on', x === b));
    if (car && car.q && car.q.state === 'garage') cmd({ type: 'setFuel', fuelLaps: qSel.fuelLaps });
  }));
  offs.push(on(root, 'click', '[data-kind="runs"] button', (b) => { qSel.runs = +b.dataset.v; n.qRuns.forEach((x) => x.classList.toggle('on', x === b)); }));
  offs.push(on(root, 'click', '.rc-q-go', () => {
    if (!car || !car.q) return;
    if (car.q.state === 'garage') {
      cmd(practice
        ? { type: 'sendOut', compound: qSel.compound, programme: qSel.prog, fuelLaps: qSel.fuelLaps }
        : { type: 'sendOut', compound: qSel.compound, laps: qSel.runs });
    } else if (practice && drivePlayer && car.q.state === 'in' && !car.inPit) {
      cmd({ type: 'cancelBox' });
    } else {
      cmd({ type: 'box', when: 'now' });
    }
  }));

  function defaultCompound() {
    if (!car) return 'M';
    const cross = car.advice && car.advice.cross;
    if (car.advice && car.advice.crossCompound) return car.advice.crossCompound;      // the exact tyre the pit wall calls for
    if (cross === 'I' || cross === 'W') return cross;
    const next = car.plan && car.plan[(car.stint != null ? car.stint : car.stops || 0) + 1];
    // a wet track calls for a rain tyre whatever the plan says comes next
    const cls = wxNow ? bestClass(Math.max(0, Math.min(1, wxNow.line != null ? wxNow.line : wxNow.wetness || 0))) : 'slick';
    if (cls !== 'slick' && cross !== 'slick') return next && !compound(next.compound).slick ? next.compound : cls;
    if (next && (cross !== 'slick' || compound(next.compound).slick)) return next.compound;
    if (cross === 'slick') return 'M';
    return car.tyre && car.tyre.compound === 'H' ? 'M' : 'H';
  }
  function openPick(c) { pick.open = true; pick.compound = c || defaultCompound(); pick.when = 'now'; paintPick(); setHidden(n.pick, false); root.classList.add('is-picking'); root.classList.remove('is-folded'); }
  function closePick() { pick.open = false; setHidden(n.pick, true); root.classList.remove('is-picking'); }
  function paintPick() {
    n.pickTy.forEach((b) => b.classList.toggle('on', b.dataset.c === pick.compound));
    n.pickWhen.forEach((b) => b.classList.toggle('on', b.dataset.v === pick.when));
    setText(n.pickSub, d.code);
  }

  function hintList(c, snap) {
    const out = []; const a = c.advice || {}; const lap = c.lap || snap.lap || 1;
    if (a.cross) {
      const to = a.cross === 'slick' ? 'Slicks' : a.cross === 'W' ? 'Full wets' : 'Inters';
      out.push({ cls: a.cross === 'slick' ? 'go' : a.cross === 'W' ? 'wet' : 'inter', text: a.text || `${to} are now quicker`, box: a.crossCompound || (a.cross === 'slick' ? defaultCompound() : a.cross) });
    } else if (a.text) out.push({ cls: 'info', text: a.text });
    if (c.penalty > 0) out.push({ cls: 'warn', text: `${Math.round(c.penalty)} s penalty to serve` });
    if (a.stack) out.push({ cls: 'warn', text: 'Double stack: the second car will wait' });
    if (a.undercut) {
      const rk = a.undercut.risk; const risk = typeof rk === 'number' ? (rk >= 0.66 ? 'high' : rk >= 0.33 ? 'medium' : 'low') : rk === 'med' ? 'medium' : rk;
      out.push({ cls: risk === 'high' ? 'warn' : 'note', text: `Undercut threat from ${dir.driver(a.undercut.by).code}${risk ? ', ' + risk + ' risk' : ''}` });
    }
    if (c.damage > 0.03) out.push({ cls: 'warn', text: `Damage ${pct(c.damage)}%` });
    if (!manager && a.window && !c.box) {
      const w = a.window;
      out.push({ cls: lap >= w.open && lap <= w.close ? 'go' : 'info', text: lap < w.open ? `Pit window opens lap ${w.open}, best lap ${w.best}` : lap <= w.close ? `Pit window open to lap ${w.close}, best lap ${w.best}` : 'Past the planned pit window' });
    }
    if (a.rejoin && !c.inPit) {
      const rj = typeof a.rejoin === 'object' ? a.rejoin : { pos: a.rejoin, behind: a.rejoinBehind, gap: a.rejoinGap, traffic: a.traffic };
      if (rj.pos) out.push({ cls: rj.traffic ? 'note' : 'info', text: `A stop now rejoins P${rj.pos}${rj.traffic ? ', in traffic' : rj.behind && rj.gap != null ? `, ${Number(rj.gap).toFixed(1)} s behind ${dir.driver(rj.behind).code}` : ''}` });
    }
    return out.slice(0, 3);
  }

  let lastHistory = null, historyLength = 0, trend = null, paceKey = null;
  function updateOutlook(c, snap) {
    const t = c.tyre, a = t.history;
    if (a !== lastHistory || a?.length !== historyLength) {
      lastHistory = a; historyLength = a?.length; trend = conditionTrend(a);
      n.trend.setAttribute('points', trend ? trend.points : '');
      n.trend.parentNode.style.display = trend ? '' : 'none';
    }
    const q = outlookFor(c, snap, { lapTime });
    const rate = trend ? (trend.n + 'L ' + lossLabel(trend.average)) : 'Est. ' + lossLabel(q.perLap);
    setText(n.avg, rate);
    setText(n.window, c.box ? 'Box L' + q.end : windowLabel(q));
    setText(n.end, 'L' + q.end + ' · ' + pct(1 - q.endWear) + '% left');
    toggle(n.end, 'at-risk', q.over);
    const key = [c.stint, c.lap, t.compound, c.pace, q.end, pct(q.endWear), pct(t.wear), c.auto, q.over, rate].join(':');
    if (key === paceKey) return;
    paceKey = key;
    const mode = PACE.find(m => m.id === c.pace);
    n.readout.title = (trend ? trend.label + '. ' : '') + (mode?.label || 'Balanced') + ': ' + lossLabel(q.perLap) +
      ' estimated, ' + pct(q.endWear) + '% worn on lap ' + q.end + (q.over ? '. Grip fades by lap ' + q.cliff + '.' : '.') + ' Open strategy to compare pace.';
    n.readout.setAttribute('aria-label', d.last + '. ' + n.readout.title);
    for (const b of n.pace) {
      const x = outlookFor(c, snap, { lapTime, pace: b.dataset.v });
      b.title = c.auto ? 'Take control to set pace' : paceLabel(x) + ' per lap, ' + wearLabel(x) + ' vs Balanced. ' + pct(1 - x.endWear) + '% left at L' + x.end + '.';
    }
  }

  function update(c, snap, ctx) {
    car = c; wxNow = snap && snap.weather || null; if (!c) return;
    const isTimed = !!timed;
    setText(n.pos, String(c.pos || ''));
    // a retired car: say so, with the reason, and put the controls away
    const gone = !!c.out;
    toggle(root, 'is-out', gone);
    if (n.out._v !== gone) { n.out._v = gone; setHidden(n.out, !gone); if (gone && pick.open) closePick(); }
    if (gone) setText(n.outT, `${OUT_REASON[c.reason] || 'Car stopped'}. ${timed ? 'Out of the session.' : 'Out of the race.'}`);
    // lap time
    if (isTimed) { setText(n.lapK, 'Best'); setText(n.lapV, fmtLap(c.q && c.q.best != null ? c.q.best : c.bestLap) || 'No time'); }
    else { setText(n.lapK, 'Last lap'); setText(n.lapV, fmtLap(c.lastLap) || 'No time'); toggle(n.lapV, 'is-fast', !!(snap.fastest && snap.fastest.driverId === driverId && c.lastLap && Math.abs(c.lastLap - snap.fastest.time) < 0.0005)); }
    // gaps
    const ah = ctx.ahead, bh = ctx.behind;
    if (isTimed) {
      setText(n.aB, ah ? dir.driver(ah.driverId).code : ''); setText(n.aV, ah && c.interval != null && typeof c.interval === 'number' ? fmtGap(c.interval, 3) : (ah ? '' : 'Fastest'));
      setText(n.bB, bh ? dir.driver(bh.driverId).code : ''); setText(n.bV, bh && typeof bh.interval === 'number' ? fmtGap(bh.interval, 3) : '');
    } else {
      const pre = snap.phase === 'grid' || snap.phase === 'formation';
      const ag = ah ? (pre ? 'P' + ah.pos : fmtGap(c.interval, 1)) : (pre ? 'Pole' : 'Leader'), bg = bh ? (pre ? 'P' + bh.pos : fmtGap(bh.interval, 1)) : (pre ? 'Back row' : 'Last car');
      setText(n.aB, ah ? dir.driver(ah.driverId).code : ''); setText(n.aV, ag); setText(n.bB, bh ? dir.driver(bh.driverId).code : ''); setText(n.bV, bg);
      setText(n.mA, gone ? 'Retired' : ah ? '\u25B2 ' + ag.replace('+', '') : 'Leader'); setText(n.mB, gone ? '' : bh ? '\u25BC ' + bg.replace('+', '') : '');
      toggle(n.aV, 'close', !pre && !!ah && typeof c.interval === 'number' && c.interval < 1); toggle(n.bV, 'close', !pre && !!bh && typeof bh.interval === 'number' && bh.interval < 1);
    }
    // tyres and battery
    const ty = c.tyre || {}; const left = 1 - (ty.wear || 0);
    setTyre(n.ty, ty.compound); setTyre(n.mTy, ty.compound);
    if (n.chPos) {
      setText(n.chPos, String(c.pos || ''));
      setTyre(n.chTy, ty.compound);
      setText(n.chWear, pct(left) + '%');
      setText(n.chBatt, pct(c.battery) + '%');
    }
    const temp = ty.temp != null && ty.temp < 0.6 && !c.inPit ? ', cold' : '';   // temp runs 0..1, 1 is up to temperature
    const cn = compound(ty.compound).name, tail = `, ${ty.age || 0} lap${ty.age === 1 ? '' : 's'}${temp}`;
    setText(n.tyL, cn + tail); setText(n.tyS, (cn === 'Intermediate' ? 'Inter' : cn) + tail);      // the short form is for a narrow panel
    setText(n.tyV, pct(left) + '%'); setVar(n.tyBar, '--v', pct(left) + '%'); setVar(n.mW, '--v', pct(left) + '%');
    const lvl = left < 0.25 ? 'low' : left < 0.45 ? 'mid' : 'ok';
    if (n.tyMeter._l !== lvl) { n.tyMeter.dataset.level = lvl; n.mW.parentNode.dataset.level = lvl; n.tyMeter._l = lvl; }
    setText(n.baV, pct(c.battery) + '%'); setVar(n.baBar, '--v', pct(c.battery) + '%');
    const bl = c.battery < 0.15 ? 'low' : 'ok'; if (n.baMeter._l !== bl) { n.baMeter.dataset.level = bl; n.baMeter._l = bl; }
    toggle(n.baMeter, 'is-om', !!c.om);

    if (isTimed) updateQuali(c, snap, ctx);
    else {
      if (!drivePlayer) for (const b of n.pace) toggle(b, 'on', b.dataset.v === c.pace);
      for (const b of n.energy) toggle(b, 'on', b.dataset.v === c.energy);
      if (!drivePlayer) {
        const ins = c.instr || {};
        for (const b of n.instr) { const v = !!ins[b.dataset.instr]; if (b._p !== v) { b.setAttribute('aria-pressed', v ? 'true' : 'false'); b._p = v; } }
        if (c.auto != null) {
          const v = !!c.auto;
          if (n.auto._p !== v) {
            n.auto.setAttribute('aria-pressed', String(v)); n.auto._p = v;
            if (manager) {
              setText(n.auto, v ? 'AI · Take back' : 'Give to AI');
              n.auto.title = v ? 'Take control of ' + d.last : 'Let the AI engineer manage pace, energy and stops for ' + d.last;
              n.auto.setAttribute('aria-label', n.auto.title);
              for (const b of [...n.pace, ...n.energy, ...n.instr]) b.disabled = v;
            }
          }
          setHidden(n.auto, false);
        } else setHidden(n.auto, true);
        if (manager) updateOutlook(c, snap);
        toggle(root, 'is-auto', !!c.auto);
      } else {
        setHidden(n.auto, true);
        toggle(root, 'is-auto', false);
      }
      // plan strip
      const pk = planKey(c.plan) + '|' + snap.totalLaps;
      if (pk !== planK) { n.planBar.innerHTML = planHTML(c.plan, snap.totalLaps); planK = pk; }
      setVar(n.planNow, '--x', (100 * Math.min(1, Math.max(0, ((c.lap || 1) - 1) / Math.max(1, snap.totalLaps)))).toFixed(1) + '%');
      // box button
      const fin = snap.phase === 'finished' || c.out || c.finished;
      n.box.disabled = !!fin || snap.phase === 'grid';
      if (c.inPit && c.pitPhase) { setText(n.boxB, c.pitPhase === 'stop' ? 'In the box' : c.pitPhase === 'out' ? 'Pit exit' : 'Pit lane'); setText(n.boxS, ''); n.box.dataset.state = 'pit'; n.box.disabled = true; }
      else if (c.box) { setText(n.boxB, c.box.when === 'next' ? 'Boxing next lap' : typeof c.box.when === 'number' ? 'Boxing lap ' + c.box.when : 'Boxing this lap'); setText(n.boxS, `${compound(c.box.compound).name}. Tap to cancel`); n.box.dataset.state = 'armed'; }
      else { setText(n.boxB, 'Box'); setText(n.boxS, 'Choose tyres'); n.box.dataset.state = 'idle'; }
      // the folded line carries the Box state too
      const bx = n.box.dataset.state === 'pit' ? 'In pit' : n.box.dataset.state === 'armed' ? 'Boxing' : '';
      setText(n.mBx, bx); setHidden(n.mBx, !bx); if (n.mBx._s !== n.box.dataset.state) { n.mBx._s = n.box.dataset.state; n.mBx.dataset.state = n.box.dataset.state; }
      if (pick.open && (c.inPit || fin)) closePick();
      if (pick.open) {
        const life = c.advice && c.advice.rejoin ? `Rejoins about P${c.advice.rejoin}. ` : '';
        setText(n.pickNote, life + (snap.phase === 'sc' || snap.phase === 'vsc' ? 'Pit loss is lower under the safety car.' : ''));
      }
    }
    // slim driving-layout chip badge (out / pit / pending box / garage)
    if (n.chBox) {
      let badge = '', bState = '';
      if (gone) { badge = 'OUT'; bState = 'out'; }
      else if (c.inPit) { badge = 'PIT'; bState = 'pit'; }
      else if (c.box) { badge = 'BOX ' + (c.box.compound || ''); bState = 'armed'; }
      else if (isTimed && c.q && c.q.state === 'garage') { badge = 'GAR'; bState = 'pit'; }
      setText(n.chBox, badge.trim());
      setHidden(n.chBox, !badge);
      if (n.chBox._s !== bState) { n.chBox._s = bState; n.chBox.dataset.state = bState; }
    }
    // hints
    const hs = isTimed ? [] : hintList(c, snap); const hk = hs.map((h) => h.cls + h.text).join('|');
    if (hk !== hintsK) { hintsK = hk; n.hints.innerHTML = hs.map((h) => `<${h.box ? 'button type="button"' : 'span'} class="rc-hint ${h.cls}"${h.box ? ` data-box="${h.box}"` : ''}>${esc(h.text)}${h.box ? '<i>Box</i>' : ''}</${h.box ? 'button' : 'span'}>`).join(''); }
    // radio
    const r = ctx.radio;
    if (r) { if (radioId !== r.id) { radioId = r.id; setText(n.radioT, r.text); n.radioT.title = r.text; n.radio.dataset.kind = r.kind || 'info'; n.radio.classList.remove('pop'); void n.radio.offsetWidth; n.radio.classList.add('pop'); } setHidden(n.radio, false); }
    else setHidden(n.radio, true);
    toggle(root, 'has-radio', !!r);
  }

  function updateQuali(c, snap, ctx) {
    const q = c.q || {}; const ses = snap.session || {};
    let st = Q_STATE[q.state] || '';
    if (q.eliminated) st = 'Eliminated'; else if (ses.between) st = 'Segment over';
    toggle(root, 'is-elim', !!q.eliminated);
    setText(n.qState, st);
    let note = '';
    if (practice) {
      const pr = PROGRAMMES[q.programme];
      if (q.state === 'garage' || !pr) note = q.best == null ? 'No time set' : `P${c.pos}`;
      else if (drivePlayer) note = q.state === 'flying' ? `${pr.name}, ${q.cleanLaps || 0} clean lap${q.cleanLaps === 1 ? '' : 's'}` : `${pr.name}, ${q.state === 'out' ? 'out lap' : 'boxing this lap'}`;
      else note = q.state === 'flying' ? `${pr.name}, lap ${Math.min(pr.laps, (q.lapsOnTyre || 0) + 1)} of ${pr.laps}` : `${pr.name}, ${q.state === 'out' ? 'out lap' : 'run complete'}`;
    } else if (!q.eliminated && ses.advance > 0) {
      const cut = ctx.cut;      // { time } of the last car that goes through, or the first one out
      if (q.best == null) note = c.pos > ses.advance ? 'No time, in the drop zone' : 'No time set';
      else if (c.pos <= ses.advance) note = cut && cut.outTime != null && q.best != null ? `${(cut.outTime - q.best).toFixed(3)} s inside the cut` : `P${c.pos}, safe for now`;
      else note = cut && cut.inTime != null && q.best != null ? `${(q.best - cut.inTime).toFixed(3)} s outside the cut` : 'In the drop zone';
    } else if (!q.eliminated) note = q.best == null ? 'No time set' : `P${c.pos}`;
    setText(n.qBest, note);
    toggle(root, 'is-drop', !q.eliminated && ses.advance > 0 && c.pos > ses.advance);
    for (let i = 0; i < 3; i++) { const v = c.sectors && c.sectors[i] != null ? c.sectors[i].toFixed(3) : ''; setText(n.qSec[i], v); const s = v ? secClass(c.secState && c.secState[i]) : ''; if (n.qSec[i]._s !== s) { n.qSec[i].className = s; n.qSec[i]._s = s; } }
    // what practice has built for the weekend so far
    if (practice && q.prep) {
      // where the car's bars opened (its people decide that) and why: a tick on each bar, one line about Setup.
      // A session that does not say takes the first values seen, with no reason.
      if (!start0) start0 = q.prepStart ? { ...q.prepStart } : { ...q.prep };
      for (const cell of n.qPrep) {
        const k = cell.dataset.k, v = pct(q.prep[k] || 0) + '%', s0 = start0[k];
        setText(cell.children[1], v); setVar(cell.children[2].firstChild, '--v', v);
        const tick = cell.children[2].lastChild;
        if (s0 != null) { setVar(tick, '--s', pct(s0) + '%'); if (tick.hidden) { tick.hidden = false; cell.title = `${PREP_WORD[k]}, started at ${pct(s0)}%`; } }
      }
      const why = q.prepStart && Array.isArray(q.prepWhy) ? q.prepWhy.filter((x) => typeof x === 'string' && x).slice(0, 2) : null;
      // a row may end after the figure or after a reason, never inside a name
      const nb = (x) => x.replace(/ /g, '\u00a0');
      const head = q.prepStart && q.prepStart.setup != null ? nb(`Setup started at ${pct(q.prepStart.setup)}%`) + (why && why.length ? ': ' + nb(why[0]) : '') : '';
      const rest = head && why && why.length > 1 ? why.slice(1).map((x) => ', ' + nb(x)).join('') : '';
      // two parts: where the panel has one row only (ui.js fitDesk), the second part steps down out of sight whole
      if (head + rest !== startLine) { startLine = head + rest; n.qStart.replaceChildren(el('span', '', esc(head)), el('span', '', esc(rest))); n.qStart.title = startLine.replace(/\u00a0/g, ' '); n.qStart.hidden = !startLine; }
    }
    const sets = q.sets || null;
    // the tyre follows the track (and the programme, or the compound the segment demands) until the player picks one
    if (!qSel.manual && q.state === 'garage') {
      const w = snap.weather || {}; const cls = bestClass(Math.max(0, Math.min(1, w.line != null ? w.line : w.wetness || 0)));
      const dry = practice ? (PROGRAMMES[qSel.prog] || {}).compound || 'M' : ses.compound || 'S';
      const want = cls === 'slick' ? dry : cls;
      if (!sets || sets[want] != null) qSel.compound = want;
    }
    const list = practice ? PRACTICE_SETS : QUALI_SETS;
    // on track the list marks the set that is on the car
    const fitted = c.tyre && c.tyre.compound; const selC = q.state === 'garage' || !list.includes(fitted) ? qSel.compound : fitted;
    const sk = selC + '|' + (sets ? list.map((k) => sets[k]).join(',') : '');
    if (sk !== setsK) {
      setsK = sk;
      const left = (k) => (q.state !== 'garage' && k === fitted ? 'On car' : sets[k] > 0 ? `${sets[k]} new` : 'Used');
      n.qSets.innerHTML = list.filter((k) => !sets || sets[k] != null).map((k) => `<button type="button" data-c="${k}" class="${k === selC ? 'on' : ''}" aria-label="${compound(k).name}${sets ? `, ${sets[k] > 0 ? sets[k] + ' new' : 'used set'}` : ''}" title="${compound(k).name}">${tyreHTML(k)}<span>${compound(k).name}</span>${sets ? `<em>${left(k)}</em>` : ''}</button>`).join('');
    }
    const inGarage = q.state === 'garage';
    const dead = !!q.eliminated || !!ses.between || snap.phase === 'finished';
    const canCancelBox = practice && drivePlayer && q.state === 'in' && !c.inPit;
    n.qGo.disabled = dead || (q.state === 'in' && !canCancelBox);
    setText(n.qGoB, inGarage ? (practice && drivePlayer ? 'Leave garage' : 'Send out') : q.state === 'in' ? (canCancelBox ? 'Boxing this lap' : 'Coming in') : (practice && drivePlayer ? 'Return to pits' : 'Box this lap'));
    const used = sets && sets[qSel.compound] <= 0 ? ', used set' : '';
    if (practice) {
      // on track the picker shows the programme that is running
      const shown = !inGarage && PROGRAMMES[q.programme] ? q.programme : qSel.prog;
      const pr = PROGRAMMES[qSel.prog] || {};
      for (const b of n.qProg) toggle(b, 'on', b.dataset.v === shown);
      if (n.qFuel.length) {
        const shownFuel = !inGarage && q.fuelLaps ? q.fuelLaps : qSel.fuelLaps;
        for (const b of n.qFuel) {
          toggle(b, 'on', +b.dataset.v === shownFuel);
          b.disabled = !inGarage || dead;
        }
      }
      setText(n.qGain, gainText(shown));
      setText(n.qGoS, inGarage
        ? (drivePlayer ? `${compound(qSel.compound).name}${used}, ${qSel.fuelLaps}L fuel` : `${compound(qSel.compound).name}${used}, ${pr.laps} laps`)
        : (q.state === 'in' ? (canCancelBox ? 'Tap to stay out' : '') : (drivePlayer ? 'Pit at end of lap' : 'Abort the run')));
    } else setText(n.qGoS, inGarage ? `${compound(qSel.compound).name}${used}, ${qSel.runs} flying lap${qSel.runs > 1 ? 's' : ''}` : (q.state === 'in' ? '' : 'Abort the run'));
    n.qGo.dataset.state = inGarage ? 'idle' : 'armed';
    toggle(root, 'is-ontrack', !inGarage);
  }

  function setChipVisible(show) {
    if (n.chip) n.chip.hidden = !show;
  }

  return { el: root, driverId, update, closePick, setChipVisible, dispose() { offs.forEach((f) => f()); } };
}
