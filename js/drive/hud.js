// Drive mode HUD: timing, speed and gear, energy, tyres, the track map, start lights and messages.
//
// createHUD(root, world) -> { update(dt, { camera, paused, auto }), message(text, tone, seconds), event(e), setVisible(on), dispose() }
// Plain DOM over the canvas; numbers are written only when they change. In the cockpit camera the speed block steps
// back (the wheel display carries it) and the timing strip stays.
import { teamById } from '../data/season.js';
import { createPitUI } from './pit.js';

// Session data can come from a save made on another device: escape free text, accept only hex colours in markup.
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeColor = (c, d) => (typeof c === 'string' && /^#[0-9a-f]{3,8}$/i.test(c.trim()) ? c.trim() : d);

const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
export function fmtTime(t, forceMin = false) {
  if (t == null || !isFinite(t)) return '-:--.---';
  const m = Math.floor(t / 60), s = t - m * 60;
  return (m > 0 || forceMin ? m + ':' + (s < 10 ? '0' : '') : '') + s.toFixed(3);
}
const fmtDelta = d => (d >= 0 ? '+' : '-') + Math.abs(d).toFixed(3);
const COMPOUND = { S: ['SOFT', '#ff3b30'], M: ['MEDIUM', '#ffd60a'], H: ['HARD', '#f2f2f7'], I: ['INTER', '#30d158'], W: ['WET', '#0a84ff'] };
const REV_N = 15;

export function createHUD(root, world, opts = {}) {
  const hud = el('div', 'dh');
  root.appendChild(hud);
  const teamMap = opts.teams || null;
  const teamOf = id => (teamMap && teamMap[id]) || teamById[id] || {};
  const team = teamOf(world.body.teamId || (world.driver && world.driver.team));
  const useMph = opts.units === 'mph';
  const speedMul = useMph ? 2.23694 : 3.6;
  const speedUnit = useMph ? 'MPH' : 'KM/H';
  hud.style.setProperty('--team', team.color || '#e10600');

  // ---- timing (top left)
  const timing = el('div', 'dh-timing dh-panel');
  timing.innerHTML = `
    <div class="dh-row dh-head"><span class="dh-pos"><b data-k="pos">1</b><i data-k="of">/1</i></span><span class="dh-drv"><i class="dh-bar"></i><b>${esc(world.body.code || world.driver.code || '')}</b></span><span class="dh-lap" data-k="lap">LAP 1</span></div>
    <div class="dh-cur" data-k="cur">0.000</div>
    <div class="dh-row dh-sub"><span>LAST</span><b data-k="last">-:--.---</b><span>BEST</span><b data-k="best">-:--.---</b></div>
    <div class="dh-row dh-sectors"><i data-s="0"></i><i data-s="1"></i><i data-s="2"></i><b class="dh-delta" data-k="delta"></b></div>`;
  hud.appendChild(timing);

  // ---- career strategy guidance (under timing, only in career race/sprint)
  let stratBox = null, stratSeqEl = null, stratCueEl = null, stratRuleEl = null;
  const strategy = opts.strategy || null;
  if (strategy && world.mode === 'race') {
    stratBox = el('div', 'dh-strat dh-panel');
    stratBox.innerHTML = `
      <div class="dh-row dh-head"><span class="dh-strat-title">STRATEGY</span><span class="dh-strat-rule" data-sk="rule"></span></div>
      <div class="dh-strat-seq" data-sk="seq"></div>
      <div class="dh-strat-cue" data-sk="cue"></div>`;
    hud.appendChild(stratBox);
    stratSeqEl = stratBox.querySelector('[data-sk="seq"]');
    stratCueEl = stratBox.querySelector('[data-sk="cue"]');
    stratRuleEl = stratBox.querySelector('[data-sk="rule"]');
    const pills = (strategy.stints || []).map(st => {
      const c = COMPOUND[st.compound] || COMPOUND.M;
      return `<span class="dh-sp"><i style="background:${c[1]}"></i><b>${esc(st.compound)}</b><em>${esc(st.laps)}L</em></span>`;
    }).join('<span class="dh-sarr">&rsaquo;</span>');
    stratSeqEl.innerHTML = pills;
  }

  // ---- qualifying timing tower (top right, only in quali mode)
  let qualiBox = null, qualiHeadEl = null, qualiListEl = null, qualiBtn = null;
  if (world.mode === 'quali') {
    qualiBox = el('div', 'dh-quali dh-panel');
    qualiBox.innerHTML = `
      <div class="dh-row dh-head"><span class="dh-qname" data-qk="name">Q1</span><span class="dh-qclk" data-qk="clk">03:00</span></div>
      <div class="dh-qmeta" data-qk="meta">Set a clean flying lap</div>
      <div class="dh-qlist" data-qk="list"></div>
      <div class="dh-qfoot"><button type="button" class="dh-qbtn" data-qk="finish">Finish segment</button></div>`;
    hud.appendChild(qualiBox);
    qualiHeadEl = {
      name: qualiBox.querySelector('[data-qk="name"]'),
      clk: qualiBox.querySelector('[data-qk="clk"]'),
      meta: qualiBox.querySelector('[data-qk="meta"]'),
    };
    qualiListEl = qualiBox.querySelector('[data-qk="list"]');
    qualiBtn = qualiBox.querySelector('[data-qk="finish"]');
    if (typeof opts.onFinishSegment === 'function') {
      qualiBtn.addEventListener('click', () => opts.onFinishSegment());
    }
  }

  // ---- compact top-right quick bar (career session actions: Pause / Controls / Box)
  let topBar = null;
  if (opts.careerControls) {
    topBar = el('div', 'dh-topbar');
    const pitChip = world.mode === 'race' ? '<button type="button" class="dh-chip" data-act="pit">Box (F)</button>' : '';
    topBar.innerHTML = `${pitChip}<button type="button" class="dh-chip" data-act="help">Controls</button><button type="button" class="dh-chip" data-act="pause">Pause (Esc)</button>`;
    hud.appendChild(topBar);
    topBar.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-act]');
      if (!btn) return;
      btn.blur();
      if (typeof opts.onQuickAction === 'function') opts.onQuickAction(btn.dataset.act);
    });
  }

  // ---- speed block (bottom centre)
  const dash = el('div', 'dh-dash');
  dash.innerHTML = `
    <div class="dh-rev">${Array.from({ length: REV_N }, (_, i) => `<i class="${i < 5 ? 'g' : i < 10 ? 'r' : 'b'}"></i>`).join('')}</div>
    <div class="dh-core">
      <div class="dh-pedal"><i class="brk"><u data-k="brk"></u></i><span>BRK</span></div>
      <div class="dh-speed"><b data-k="spd">0</b><span>${speedUnit}</span></div>
      <div class="dh-gear" data-k="gear">N</div>
      <div class="dh-aero" data-k="aero">CORNER</div>
      <div class="dh-pedal"><i class="thr"><u data-k="thr"></u></i><span>THR</span></div>
    </div>
    <div class="dh-ers"><span>ERS</span><i><u data-k="ers"></u></i><b data-k="ersv">0%</b><em data-k="ot">OVERTAKE</em></div>`;
  hud.appendChild(dash);

  // ---- tyres, conditions, and per-part damage schematic (bottom left)
  const tyres = el('div', 'dh-tyres dh-panel');
  tyres.innerHTML = `
    <div class="dh-row dh-head"><span class="dh-comp" data-k="comp">SOFT</span><span class="dh-wx" data-k="wx">DRY</span></div>
    <div class="dh-tyre-grid">
      <div class="dh-wheels"><i data-w="0"><b></b><u></u></i><i data-w="1"><b></b><u></u></i><i data-w="2"><b></b><u></u></i><i data-w="3"><b></b><u></u></i></div>
      <svg class="dh-dmg-svg" viewBox="0 0 64 94" aria-label="Car damage">
        <rect data-dp="front" x="14" y="4" width="36" height="8" rx="2"/>
        <rect data-dp="w0" x="5" y="18" width="9" height="19" rx="2.5"/>
        <rect data-dp="w1" x="50" y="18" width="9" height="19" rx="2.5"/>
        <polygon data-dp="floor" points="16,35 48,35 45,68 19,68"/>
        <path data-dp="body" d="M27,12 L37,12 L41,38 L39,72 L25,72 L23,38 Z"/>
        <rect data-dp="w2" x="4" y="57" width="10" height="21" rx="2.5"/>
        <rect data-dp="w3" x="50" y="57" width="10" height="21" rx="2.5"/>
        <rect data-dp="rear" x="15" y="82" width="34" height="8" rx="2"/>
      </svg>
    </div>
    <div class="dh-row dh-sub"><span>FUEL</span><b data-k="fuel">0.0</b><span>DMG</span><b data-k="dmg">0%</b></div>`;
  hud.appendChild(tyres);
  const DP = {};
  tyres.querySelectorAll('[data-dp]').forEach(n => { DP[n.dataset.dp] = n; });
  const dmgColor = (v) => v >= 0.8 ? '#ff3b30' : v >= 0.5 ? '#ff9500' : v >= 0.15 ? '#ffd60a' : 'rgba(255,255,255,0.22)';
  let lastDmgVer = -1, lastDmgScalar = -1;
  function updateDamageSchematic(b) {
    const ds = b.damageState;
    if (ds && ds.parts) {
      if (ds.version === lastDmgVer) return;
      lastDmgVer = ds.version;
      const p = ds.parts, det = ds.detached || {};
      const w = Array.isArray(p.wheels) ? p.wheels : [0, 0, 0, 0];
      const dw = Array.isArray(det.wheels) ? det.wheels : [false, false, false, false];
      const setPart = (key, val, detached) => {
        const node = DP[key]; if (!node) return;
        node.style.fill = detached ? '#ff3b30' : dmgColor(val || 0);
        node.classList.toggle('det', !!detached);
      };
      setPart('front', p.front, det.frontWing);
      setPart('rear', p.rear, det.rearWing);
      setPart('floor', p.floor, false);
      setPart('body', p.body, false);
      setPart('w0', w[0], dw[0]);
      setPart('w1', w[1], dw[1]);
      setPart('w2', w[2], dw[2]);
      setPart('w3', w[3], dw[3]);
      return;
    }
    const pct = Math.round(clamp(b.damage || 0, 0, 1) * 100);
    if (pct === lastDmgScalar) return;
    lastDmgScalar = pct;
    const col = dmgColor(b.damage || 0);
    for (const k in DP) { DP[k].style.fill = col; DP[k].classList.remove('det'); }
  }

  // ---- map (bottom right)
  const mapBox = el('div', 'dh-map dh-panel');
  const map = el('canvas'); mapBox.appendChild(map); hud.appendChild(mapBox);
  const MAP = 190, dpr = Math.min(2, window.devicePixelRatio || 1);
  map.width = MAP * dpr; map.height = MAP * dpr; map.style.width = MAP + 'px'; map.style.height = MAP + 'px';
  const mg = map.getContext('2d');
  // the lap outline, fitted once
  const path = world.path, L = path.length, N = 360, pts = [], tmp = {};
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (let k = 0; k < N; k++) { const a = path.at(k / N * L, tmp); pts.push([a.x, a.z]); x0 = Math.min(x0, a.x); x1 = Math.max(x1, a.x); z0 = Math.min(z0, a.z); z1 = Math.max(z1, a.z); }
  const sc = (MAP - 26) / Math.max(x1 - x0, z1 - z0), ox = (MAP - (x1 - x0) * sc) / 2 - x0 * sc, oz = (MAP - (z1 - z0) * sc) / 2 - z0 * sc;
  const mx = x => (x * sc + ox) * dpr, mz = z => (z * sc + oz) * dpr;
  const outline = new Path2D(); pts.forEach((p, k) => (k ? outline.lineTo(mx(p[0]), mz(p[1])) : outline.moveTo(mx(p[0]), mz(p[1])))); outline.closePath();

  // ---- start lights and messages (top centre)
  const lights = el('div', 'dh-lights', '<i></i><i></i><i></i><i></i><i></i>'); hud.appendChild(lights);
  const msg = el('div', 'dh-msg'); hud.appendChild(msg);
  const hint = el('div', 'dh-hint', ''); hud.appendChild(hint);
  const pitUI = createPitUI(hud, world);

  // cached nodes and last values
  const K = {}; hud.querySelectorAll('[data-k]').forEach(n => { K[n.dataset.k] = n; });
  const S = [...hud.querySelectorAll('[data-s]')], W = [...hud.querySelectorAll('[data-w]')], REV = [...dash.querySelectorAll('.dh-rev i')];
  const last = {};
  const clsState = new WeakMap();
  const set = (k, v) => { if (last[k] !== v) { last[k] = v; K[k].textContent = v; } };
  const cls = (node, name, on) => {
    let m = clsState.get(node);
    if (!m) { m = Object.create(null); clsState.set(node, m); }
    const b = !!on;
    if (m[name] !== b) { m[name] = b; node.classList.toggle(name, b); }
  };

  let msgT = 0, mapT = 0, sectorState = [0, 0, 0], lastQHash = '';
  function message(text, tone = '', seconds = 2.6) {
    msg.className = 'dh-msg on ' + tone; msg.textContent = text; msgT = seconds;
  }
  function event(e) {
    const t = world.timing;
    if (e.type === 'lap') {
      message((e.best ? 'BEST LAP  ' : 'LAP  ') + fmtTime(e.time, true) + (e.valid ? '' : '  INVALID'), e.valid ? (e.best ? 'purple' : '') : 'red', 3.4);
      sectorState = [0, 0, 0]; S.forEach(n => { n.className = ''; });
    } else if (e.type === 'sector') {
      const st = e.best ? 'best' : 'slow'; sectorState[e.index] = st; if (S[e.index]) S[e.index].className = st;
    } else if (e.type === 'go') { message('LIGHTS OUT', 'green', 1.6); }
    else if (e.type === 'finish') { message(world.mode === 'race' ? 'FINISHED  P' + e.pos : 'SESSION OVER', 'purple', 6); }
    else if (e.type === 'reset') { message('BACK ON TRACK  LAP INVALID', 'red', 2); }
    else if (e.type === 'pit') {
      if (e.state === 'requested') message('BOX THIS LAP', '', 2.2);
      else if (e.state === 'cancelled') message('STAY OUT', '', 1.6);
      else if (e.state === 'exit') message('GO  PIT EXIT', 'green', 2.2);
    }
    else if (e.type === 'weather' && e.text) { message(e.text.toUpperCase(), '', 3.5); }
    else if (e.type === 'dnf' && e.code) { message(`${e.code} OUT  ${(e.reason || 'DNF').toUpperCase()}`, 'red', 2.8); }
    else if (e.type === 'retire') { message('RETIRED FROM SESSION', 'red', 4.5); }
    else if (e.type === 'hit' && e.strength > 6) { message(e.kind === 'wall' ? 'CONTACT' : 'COLLISION', 'red', 1.2); }
    void t;
  }

  function drawMap() {
    mg.clearRect(0, 0, map.width, map.height);
    mg.lineJoin = 'round'; mg.lineCap = 'round';
    mg.strokeStyle = 'rgba(0,0,0,0.55)'; mg.lineWidth = 6.5 * dpr; mg.stroke(outline);
    mg.strokeStyle = 'rgba(255,255,255,0.92)'; mg.lineWidth = 2.6 * dpr; mg.stroke(outline);
    for (const c of world.cars) {
      if (c.isPlayer || c.hidden || c.out) continue;
      const tm = teamOf(c.teamId);
      mg.fillStyle = (tm && tm.color) || '#bbb'; mg.beginPath(); mg.arc(mx(c.x), mz(c.z), 2.6 * dpr, 0, 6.2832); mg.fill();
    }
    if (world.ghost && world.ghost.active) {
      mg.strokeStyle = '#7ce8ff'; mg.lineWidth = 2.2 * dpr;
      mg.beginPath(); mg.arc(mx(world.ghost.x), mz(world.ghost.z), 4.2 * dpr, 0, 6.2832); mg.stroke();
    }
    const b = world.body;
    mg.fillStyle = '#fff'; mg.beginPath(); mg.arc(mx(b.x), mz(b.z), 5.2 * dpr, 0, 6.2832); mg.fill();
    mg.fillStyle = team.color || '#e10600'; mg.beginPath(); mg.arc(mx(b.x), mz(b.z), 3.6 * dpr, 0, 6.2832); mg.fill();
  }

  function updateStrategy(b, t) {
    if (!stratBox || !strategy) return;
    const career = world.career || {};
    const dryRule = !opts.sprint && !career.declaredWet && !career.usedRain;
    const slickCount = new Set((b.used || [b.tyres.compound]).filter(c => c === 'S' || c === 'M' || c === 'H')).size;
    let ruleTxt = '';
    if (opts.sprint) ruleTxt = 'NO STOP REQ';
    else if (!dryRule) ruleTxt = 'WET RULES';
    else if (slickCount >= 2) ruleTxt = '2 COMPOUNDS OK';
    else ruleTxt = `COMPOUNDS ${slickCount}/2`;
    if (last.sRule !== ruleTxt) {
      last.sRule = ruleTxt;
      stratRuleEl.textContent = ruleTxt;
      stratRuleEl.classList.toggle('ok', !dryRule || slickCount >= 2);
    }

    const lapNow = Math.max(1, t.lap);
    const stops = strategy.stops || [];
    const seq = strategy.seq || [];
    const nextIdx = Math.min(stops.length, b.stops || 0);
    let cue = '';
    let urgent = false;
    if (nextIdx < stops.length) {
      const targetLap = stops[nextIdx];
      const nextComp = seq[nextIdx + 1] || 'M';
      const cname = (COMPOUND[nextComp] && COMPOUND[nextComp][0]) || nextComp;
      const diff = targetLap - lapNow;
      if (diff <= 0) { cue = `Box this lap for ${cname} (F)`; urgent = true; }
      else if (diff === 1) { cue = `Pit window next lap for ${cname}`; urgent = true; }
      else cue = `Planned stop lap ${targetLap} for ${cname}`;
    } else if (dryRule && slickCount < 2 && t.totalLaps - lapNow <= 2) {
      cue = 'Box for a second slick compound (F)'; urgent = true;
    } else {
      cue = 'On final stint to the flag';
    }
    if (last.sCue !== cue || last.sUrg !== urgent) {
      last.sCue = cue; last.sUrg = urgent;
      stratCueEl.textContent = cue;
      stratCueEl.classList.toggle('urgent', urgent);
    }
  }

  function updateQuali(q) {
    if (!qualiBox || !q) return;
    const mm = Math.floor(Math.max(0, q.clock) / 60);
    const ss = Math.floor(Math.max(0, q.clock) % 60);
    const clkStr = `${mm}:${ss < 10 ? '0' : ''}${ss}`;
    if (last.qName !== q.segmentName) { last.qName = q.segmentName; qualiHeadEl.name.textContent = q.segmentName; }
    if (last.qClk !== clkStr) { last.qClk = clkStr; qualiHeadEl.clk.textContent = clkStr; }
    const metaStr = q.playerBest != null
      ? `P${q.playerPos}/${q.totalInSeg}  ${q.safe ? 'Advancing' : 'Knockout zone'}`
      : (q.mandatoryCompound ? `Mandatory ${COMPOUND[q.mandatoryCompound] ? COMPOUND[q.mandatoryCompound][0] : q.mandatoryCompound} tyre` : 'Set a clean flying lap');
    if (last.qMeta !== metaStr) {
      last.qMeta = metaStr;
      qualiHeadEl.meta.textContent = metaStr;
      qualiHeadEl.meta.classList.toggle('danger', q.playerBest != null && !q.safe);
      qualiHeadEl.meta.classList.toggle('safe', q.playerBest != null && !!q.safe);
    }
    const rows = q.rows || [];
    const hash = rows.map(r => `${r.pos}:${r.code}:${r.time == null ? '' : r.time.toFixed(3)}:${r.isPlayer ? 1 : 0}:${r.cut ? 1 : 0}`).join('|');
    if (hash !== lastQHash) {
      lastQHash = hash;
      qualiListEl.innerHTML = rows.map(r => {
        const tm = teamOf(r.teamId);
        const col = safeColor(tm && tm.color, '#888');
        const tStr = r.time != null ? fmtTime(r.time, true) : 'NO TIME';
        return `<div class="dh-qrow${r.isPlayer ? ' me' : ''}${r.outZone ? ' ko' : ''}${r.cut ? ' cut' : ''}">`
          + `<span class="dh-qp">${esc(r.pos)}</span>`
          + `<i style="background:${col}"></i>`
          + `<span class="dh-qc">${esc(r.code)}</span>`
          + `<span class="dh-qt">${tStr}</span></div>`;
      }).join('');
    }
    if (qualiBtn) {
      qualiBtn.textContent = q.playerBest != null ? `Bank lap and finish ${q.segmentName}` : `End ${q.segmentName}`;
    }
  }

  function update(dt, o = {}) {
    const b = world.body, t = world.timing;
    // timing
    if (world.mode === 'quali' && o.quali) {
      set('pos', String(o.quali.playerPos || 1));
      set('of', '/' + (o.quali.totalInSeg || t.cars));
      const mm = Math.floor(Math.max(0, o.quali.clock) / 60);
      const ss = Math.floor(Math.max(0, o.quali.clock) % 60);
      set('lap', `${o.quali.segmentName}  ${mm}:${ss < 10 ? '0' : ''}${ss}`);
    } else {
      set('pos', String(t.pos)); set('of', '/' + t.cars);
      set('lap', world.mode === 'trial' ? 'TIME TRIAL' : 'LAP ' + Math.min(Math.max(1, t.lap), t.totalLaps) + '/' + t.totalLaps);
    }
    set('cur', world.phase === 'racing' || world.phase === 'finished' ? fmtTime(t.cur, true) : '0:00.000');
    set('last', fmtTime(t.last, true)); set('best', fmtTime(t.best, true));
    cls(K.cur, 'bad', !t.valid);
    if (t.delta != null && t.best != null) { set('delta', fmtDelta(t.delta)); cls(K.delta, 'up', t.delta < 0); cls(K.delta, 'dn', t.delta >= 0); } else set('delta', '');
    // speed block
    set('spd', String(Math.round(b.speed * speedMul)));
    set('gear', b.reverse ? 'R' : b.speed < 0.5 && world.phase !== 'racing' ? 'N' : String(b.gear));
    const lit = Math.round(clamp((b.rpm - 0.55) / 0.43, 0, 1) * REV_N), flash = b.rpm > 0.985 && (performance.now() % 120) < 60;
    if (last.rev !== lit || last.revF !== flash) { last.rev = lit; last.revF = flash; for (let i = 0; i < REV_N; i++) REV[i].classList.toggle('on', flash || i < lit); }
    const thr = Math.round(b.throttle * 100), brk = Math.round(b.brake * 100);
    if (last.thr !== thr) { last.thr = thr; K.thr.style.height = thr + '%'; }
    if (last.brk !== brk) { last.brk = brk; K.brk.style.height = brk + '%'; }
    const ers = Math.round(b.ers * 100);
    if (last.ers !== ers) { last.ers = ers; K.ers.style.width = ers + '%'; K.ersv.textContent = ers + '%'; }
    cls(K.ot, 'on', !!b.overtakeActive);
    set('aero', b.aero === 'straight' ? 'STRAIGHT' : 'CORNER'); cls(K.aero, 'on', b.aero === 'straight');
    cls(dash, 'onboard', o.camera === 'cockpit');
    // tyres & per-part damage schematic
    const comp = COMPOUND[b.tyres.compound] || COMPOUND.M;
    if (last.comp !== comp[0]) { last.comp = comp[0]; K.comp.textContent = comp[0]; K.comp.style.setProperty('--c', comp[1]); }
    for (let i = 0; i < 4; i++) {
      const wear = clamp(b.tyres.wear[i], 0, 1), temp = b.tyres.temp[i], key = 'w' + i, v = Math.round(wear * 100) + ':' + Math.round(temp / 4);
      if (last[key] !== v) {
        last[key] = v;
        const hue = clamp(200 - (temp - 60) * 2.6, 0, 200);       // blue cold, green in the window, red hot
        W[i].style.setProperty('--t', `hsl(${hue} 85% 52%)`); W[i].firstElementChild.style.height = Math.round((1 - wear) * 100) + '%';
        W[i].lastElementChild.textContent = Math.round(temp) + '°';
      }
    }
    updateDamageSchematic(b);
    const wx = world.weather.rain > 0.55 ? 'HEAVY RAIN' : world.weather.rain > 0.08 ? 'RAIN' : world.weather.wet > 0.3 ? 'WET TRACK' : world.weather.wet > 0.06 ? 'DAMP' : 'DRY';
    set('wx', wx);
    set('fuel', b.fuelKg.toFixed(1) + ' KG'); set('dmg', Math.round(b.damage * 100) + '%');
    // strategy & qualifying panels
    if (stratBox) updateStrategy(b, t);
    if (qualiBox && o.quali) updateQuali(o.quali);
    // start lights
    const n = world.phase === 'lights' ? world.lights | 0 : 0, showL = world.phase === 'lights' || world.phase === 'grid';
    if (last.lights !== n || last.showL !== showL) { last.lights = n; last.showL = showL; lights.classList.toggle('on', showL && world.mode === 'race'); [...lights.children].forEach((c, i) => c.classList.toggle('lit', i < n)); }
    // message timer, hint
    if (msgT > 0) { msgT -= dt; if (msgT <= 0) msg.className = 'dh-msg'; }
    const inPit = !!(world.pit && world.pit.active);
    const hintText = inPit ? '' : o.auto ? 'AUTOPILOT  (T to take over)' : b.offTrack && b.speed < 6 ? 'R  back on track' : '';
    if (last.hint !== hintText) { last.hint = hintText; hint.textContent = hintText; hint.classList.toggle('on', !!hintText); }
    pitUI.update();
    mapT -= dt; if (mapT <= 0) { mapT = 0.066; drawMap(); }
  }

  return {
    el: hud, update, updateQuali, message, event,
    setVisible(on) { hud.style.display = on ? '' : 'none'; },
    dispose() { pitUI.dispose(); hud.remove(); },
  };
}
