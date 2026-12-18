// Strategy editor overlay (fm_race_hud_builder): stints as draggable bars over the race distance, a rain radar strip,
// predicted race time from js/strategy.js, recommended plans. Apply sends every car that has unsent changes, and closing
// with unsent changes asks first, so an edit to the other car is never lost. On the grid, before the start, the first
// stint is open too: the car is refitted with the tyre the plan starts on.
import * as STRAT from '../../strategy.js';
import * as SIM from '../../sim.js';
import { el, createDirectory, tyreHTML, compound, COMPOUND_ORDER, fmtRaceTime, fmtGap, esc, on, clamp, pct, ICON, PACE } from './util.js';
import { forecastAt, expectedRain, outlook } from './weather.js';
import { wetLoss, wetWear, bestClass, classOf } from '../weather.js';
import { outlookFor, conditionTrend, windowLabel, lossLabel, paceLabel, wearLabel } from './stint.js';

const slick = (c) => compound(c).slick;
const secs = (x) => { const g = fmtGap(x, 1); return /:/.test(g) ? g : g + ' s'; };

// Reuse the race editor before loading a watched session. Native modal focus keeps
// keyboard navigation inside the editor and Escape goes through the unsent check.
export function openGridEditor(config, options) {
  const dialog = el('dialog', 'rc-root rc-grid-planner');
  dialog.setAttribute('aria-label', 'Race strategy');
  const modal = el('div', 'rc-modal'); modal.dataset.kind = 'strategy';
  const fit = () => {
    dialog.dataset.layout = window.innerWidth < 690 ? 'port' : window.innerHeight < 520 ? 'land' : 'desk';
    dialog.dataset.touch = window.matchMedia('(pointer: coarse)').matches ? '1' : '0';
    dialog.classList.toggle('is-short', window.innerHeight < 690);
  };
  const editor = createStrategyEditor(createDirectory(config), config, { ...options, manager: true, preview: true, onClose: () => {
    window.removeEventListener('resize', fit);
    editor.dispose(); dialog.close(); dialog.remove(); options.onClose();
  } });
  modal.append(editor.el); dialog.append(modal);
  dialog.addEventListener('cancel', e => { e.preventDefault(); editor.requestClose(); });
  modal.addEventListener('pointerdown', e => { if (e.target === modal) editor.requestClose(); });
  window.addEventListener('resize', fit);
  fit(); document.body.append(dialog); dialog.showModal();
}

export function createStrategyEditor(dir, config, { api, getSnap, driverId, onClose, toast, manager = false, preview = false }) {
  const S = api.strategy || STRAT;
  const info = SIM.circuitInfo(config.circuitId);
  const sprint = config.type === 'sprint';
  const root = el('div', 'rc-strat');
  const drafts = new Map();          // driverId -> { stints, dirty }
  let sel = driverId || config.playerDrivers[0];
  let built = null, drag = null, bestCost = null, cands = [];
  let closing = false;          // the player asked to close with unsent changes: the footer asks what to do with them
  let nursed = false;          // set by costOf: the plan it just costed has a rain stint run on Conserve
  const CONSERVE = { k: 0.0040, wear: 0.72 };      // the Conserve pace mode, same numbers as PACE.conserve in js/race/model.js
  // A stop for the same rain tyre again costs more than the pit lane: the car rejoins in spray and traffic, and a wet race
  // has safety cars that hand the track position back to those who stayed out. Seconds charged for each such stop.
  const WET_STOP_TRAFFIC = 12;
  const snap0 = getSnap(); const N = Math.max(1, (snap0 && snap0.totalLaps) || config.laps || 1);
  try { built = S.buildRaceStrategy(config.circuitId, N, { sprint }); } catch (e) { built = null; }
  const wearScale = (snap0 && snap0.wearScale) || (built && built.wearScale) || SIM.wearScaleFor(info, N, sprint);
  const rate = S.wearRate ? S.wearRate(config.circuitId, wearScale, 1) : wearScale * (info.tyre || 1);
  const lifeLaps = (c) => ((SIM.tyreModel[c] || SIM.tyreModel.M).life) / rate;

  const carOf = (id) => { const s = getSnap(); return s ? s.cars.find((c) => c.driverId === id) : null; };
  function lapTimeNow() {
    const s = getSnap(); let best = 0;
    if (s) for (const c of s.cars) if (c.pos === 1 && c.lastLap && s.phase === 'racing') best = c.lastLap;
    return best || info.lap * 1.05;
  }
  function draftFor(id) {
    let d = drafts.get(id); if (d) return d;
    const car = carOf(id); let stints = car && car.plan && car.plan.length ? car.plan.map((s) => ({ compound: s.compound, laps: Math.max(1, s.laps | 0) })) : [{ compound: (car && car.tyre && car.tyre.compound) || 'M', laps: N }];
    normalise(stints);
    d = { stints, dirty: false, auto: !!car?.auto, pace: car?.managerPace || car?.pace || 'balanced' }; drafts.set(id, d); return d;
  }
  function normalise(stints) {
    let sum = stints.reduce((a, s) => a + s.laps, 0);
    if (sum !== N) { const last = stints[stints.length - 1]; last.laps = Math.max(1, last.laps + (N - sum)); sum = stints.reduce((a, s) => a + s.laps, 0); }
    while (sum > N && stints.length > 1) { const last = stints[stints.length - 1]; const cut = Math.min(last.laps - 1, sum - N); if (cut <= 0) { stints.pop(); stints[stints.length - 1].laps += 0; sum = stints.reduce((a, s) => a + s.laps, 0); if (sum < N) stints[stints.length - 1].laps += N - sum; break; } last.laps -= cut; sum -= cut; }
  }
  const stopsOf = (stints) => { const out = []; let acc = 0; for (let i = 0; i < stints.length - 1; i++) { acc += stints[i].laps; out.push(acc); } return out; };
  // where the car is in its plan
  function progress(id) {
    const car = carOf(id); const s = getSnap();
    const racing = s && s.phase !== 'grid' && s.phase !== 'formation';
    const lap = car && racing ? clamp(car.lap || 1, 1, N) : 1;
    const idx = car ? (car.stint != null ? car.stint : car.stops || 0) : 0;
    return { lap, idx: racing ? idx : 0, racing, car };
  }
  /** Wetness expected on a lap, from the forecast (laps already run count as now). */
  function wetAt(lap, p, s) {
    const w = s && s.weather; if (!w) return 0;
    if (lap <= p.lap) return manager ? w.line ?? w.wetness ?? 0 : w.wetness || 0;
    const f = forecastAt(w.forecast, (s.t || 0) + (lap - p.lap) * lapTimeNow());
    const exp = expectedRain(f);
    const carry = (w.wetness || 0) * Math.max(0, 1 - (lap - p.lap) / 4);     // a wet track takes a few laps to dry
    return clamp(Math.max(exp * 1.25, carry), 0, 1);
  }
  /** A full plan from "what to run from this lap to the flag": keeps the stints already done and the tyre on the car. */
  function planFromNow(d, p, rest) {
    const out = d.stints.slice(0, p.idx).map((x) => ({ compound: x.compound, laps: x.laps }));
    const done = out.reduce((a, x) => a + x.laps, 0), before = Math.max(0, p.lap - 1 - done);
    const cur = p.racing && p.car && p.car.tyre ? p.car.tyre.compound : null;
    rest.forEach((r, i) => {
      if (i === 0 && cur) {
        if (cur === r.compound) out.push({ compound: cur, laps: before + r.laps });
        else { out.push({ compound: cur, laps: before + 1 }); if (r.laps > 1) out.push({ compound: r.compound, laps: r.laps - 1 }); }      // box at the end of this lap
      } else out.push({ compound: r.compound, laps: r.laps });
    });
    if (!out.length || out.length > 6) return null;
    normalise(out); return out;
  }
  /** The right class of tyre for every lap still to run, as runs of laps. */
  function classRuns(p, s) {
    const runs = [];
    for (let l = p.lap; l <= N; l++) { const c = bestClass(wetAt(l, p, s)); const r = runs[runs.length - 1]; if (r && r.cls === c) r.laps++; else runs.push({ cls: c, laps: 1 }); }
    // a class that is right for one lap only is not worth a stop
    for (let i = 1; i < runs.length; i++) if (runs[i].laps < 2) { runs[i - 1].laps += runs[i].laps; runs.splice(i, 1); i--; }
    for (let i = 1; i < runs.length; i++) if (runs[i].cls === runs[i - 1].cls) { runs[i - 1].laps += runs[i].laps; runs.splice(i, 1); i--; }
    return runs;
  }
  /** A plan that follows the forecast. Null when no rain is due. */
  function forecastPlan(d, p, s) {
    if (!s || !s.weather) return null;
    const runs = classRuns(p, s);
    if (!runs.some((r) => r.cls !== 'slick')) return null;
    const dry = (laps) => (laps <= lifeLaps('S') ? 'S' : laps <= lifeLaps('M') ? 'M' : 'H');
    const cur = p.racing && p.car && p.car.tyre ? p.car.tyre.compound : null;
    return planFromNow(d, p, runs.map((r, i) => ({ compound: r.cls === 'slick' ? (i === 0 && cur && classOf(cur) === 'slick' ? cur : dry(r.laps)) : r.cls, laps: r.laps })));
  }
  /**
   * Every plan the pit wall can offer for the rest of the race, cheapest first: the dry plans from js/strategy.js (before
   * the first stop), and when the track is wet or rain is due, the forecast plan and the plain wet-tyre plans.
   * Each is { id, name, stints, cost, wx }.
   */
  function candidates(d, p, s) {
    const list = []; const seen = new Set();
    const add = (id, name, stints, wx) => {
      if (!stints) return; const key = stints.slice(p.idx).map((x) => x.compound + x.laps).join(',');
      if (seen.has(key)) return; seen.add(key); const cost = costOf(stints, p, s, typeof name === 'function'); list.push({ id, name: typeof name === 'function' ? name(nursed) : name, stints, wx: !!wx, cost, nursed: typeof name === 'function' && nursed });
    };
    const rest = N - p.lap + 1;
    const runs = s && s.weather ? classRuns(p, s) : [];
    const wetAhead = runs.some((r) => r.cls !== 'slick');
    if (wetAhead) {
      add('inter', (n) => (n ? 'Intermediates to the flag, on Conserve' : 'Intermediates to the flag'), planFromNow(d, p, [{ compound: 'I', laps: rest }]), true);
      if (rest > lifeLaps('I') * 0.8 && rest >= 6) { const a = Math.ceil(rest / 2); add('inter2', 'Intermediates, one fresh set', planFromNow(d, p, [{ compound: 'I', laps: a }, { compound: 'I', laps: rest - a }]), true); }
      if (runs.some((r) => r.cls === 'W')) add('wet', (n) => (n ? 'Full wets to the flag, on Conserve' : 'Full wets to the flag'), planFromNow(d, p, [{ compound: 'W', laps: rest }]), true);
      add('forecast', 'Follow the forecast', forecastPlan(d, p, s), true);      // only listed when it is not one of the plans above
    }
    if (built && built.options && p.idx === 0) for (const o of built.options.filter((x) => !x.noStop || sprint || (!manager && built.shortRace)).slice(0, 4)) {
      const st = (o.stints && o.stints[0] && o.stints[0].compound ? o.stints.map((x) => ({ compound: x.compound, laps: x.laps })) : stintsFrom(o));
      // once the race is on, the first stint is whatever is on the car
      const first = st[0].compound;
      if (p.racing && p.car && p.car.tyre) { st[0].compound = p.car.tyre.compound; if (st.length > 1 && st[0].laps < p.lap) { const dlt = p.lap - st[0].laps; st[0].laps += dlt; st[1].laps = Math.max(1, st[1].laps - dlt); } }
      // never offer a slick for a track that needs rain tyres right now
      if (runs.length && runs[0].cls !== 'slick' && !'IW'.includes(st[0].compound)) continue;
      normalise(st);
      // the name follows the tyres the plan really uses from here
      const nm = st[0].compound === first ? o.name : `${st.length < 2 ? 'No stop' : st.length === 2 ? 'One stop' : st.length === 3 ? 'Two stops' : 'Three stops'}: ${st.map((x) => compound(x.compound).name).join(', ')}`;
      add(o.id, nm, st, false);
    }
    // move each stop to its best lap, so "Fastest" is the best timing of that tyre sequence
    // (the dry plans from js/strategy.js are already timed by the strategy model and stay as they are)
    for (const c of list) {
      if (!c.wx) continue;
      const st = c.stints.map((x) => ({ compound: x.compound, laps: x.laps }));
      let best = c.cost, moved = true, guard = 0;
      const from = p.racing ? p.idx : 0, done = st.slice(0, from).reduce((a, x) => a + x.laps, 0);
      while (moved && guard++ < 40) {
        moved = false;
        for (let i = from; i < st.length - 1; i++) for (const dl of [1, -1]) {
          const a = st[i].laps + dl, b = st[i + 1].laps - dl;
          if (a < 1 || b < 1 || (i === p.idx && p.racing && done + a < p.lap)) continue;      // no stop in the past
          st[i].laps = a; st[i + 1].laps = b;
          const k = costOf(st, p, s);
          if (k < best - 0.05) { best = k; moved = true; } else { st[i].laps -= dl; st[i + 1].laps += dl; }
        }
      }
      c.stints = st; c.cost = best;
    }
    list.sort((a, b) => a.cost - b.cost);
    // one card per tyre sequence: the cheapest version of it
    const seqs = new Set();
    for (let k = 0; k < list.length; k++) { const q = list[k].stints.slice(p.idx).map((x) => x.compound).join(''); if (seqs.has(q)) { list.splice(k, 1); k--; } else seqs.add(q); }
    // slicks on a wet track are not an option: with rain about, drop any plan far off the best one
    const best = list.length ? list[0].cost : 0;
    return (wetAhead ? list.filter((c, k) => c.cost - best < 45 || (c.wx && k < 2)) : list).slice(0, 4);
  }
  // With a live readout, start with the actual set on the car. Future sets are new.
  function estimate(stint, i, end, p, s, pace) {
    return outlookFor(p.car, s, {
      stint, firstLap: i === p.idx ? undefined : end - stint.laps, end, pace, rate,
      wetAt: lap => wetAt(lap, p, s), lapTime: info.lap,
    });
  }
  function paceChoices(d, p, s, end) {
    const st = d.stints[p.idx]; if (!st || !p.car) return '';
    const selected = d.auto ? 'balanced' : d.pace;
    const projection = estimate(st, p.idx, end, p, s, selected);
    const trend = conditionTrend(p.car.tyre.history);
    const avg = trend ? `Last ${trend.n}L: ${lossLabel(trend.average)}` : 'Est. ' + lossLabel(projection.perLap);
    const lead = d.auto ? 'AI adapts pace and stops' : windowLabel(projection);
    const cards = PACE.map(m => {
      const q = estimate(st, p.idx, end, p, s, m.id), on = !d.auto && selected === m.id;
      const effect = m.id === 'balanced' ? 'Reference pace' : paceLabel(q) + ' · ' + wearLabel(q);
      return `<button type="button" data-st-pace="${m.id}" aria-pressed="${on}"${d.auto ? ' disabled' : ''}>
        <span>${m.label}<b class="${q.over ? 'at-risk' : ''}">${pct(1 - q.endWear)}% left</b></span>
        <small>${effect}</small></button>`;
    }).join('');
    return `<section class="rc-st-pace">
      <header><b>Pace to L${end}</b><span>${lead}</span><span>${avg}</span>
      <button type="button" class="rc-hand" data-st-auto aria-pressed="${d.auto}">${d.auto ? 'AI on · Take control' : 'Give to AI'}</button></header>
      <div>${cards}</div>
    </section>`;
  }
  /** Seconds lost to tyres, weather and stops over the whole plan. */
  function costOf(stints, p, s, suggestConserve = false) {
    if (manager && p.car) {
      const d = draftFor(p.car.driverId);
      let end = 0, cost = 0; nursed = false;
      stints.forEach((st, i) => {
        end += st.laps;
        if (i < p.idx) return;
        if (i > p.idx) cost += info.pitLoss + (!slick(st.compound) && st.compound === stints[i - 1].compound ? WET_STOP_TRAFFIC : 0);
        const q = estimate(st, i, end, p, s, d.auto ? 'balanced' : d.pace);
        if (suggestConserve && q.over && !slick(st.compound) && !d.pacePicked && !d.auto && d.pace === 'balanced') {
          const slower = estimate(st, i, end, p, s, 'conserve');
          if (slower.cost < q.cost) { nursed = true; cost += slower.cost; return; }
        }
        cost += q.cost;
      });
      return cost;
    }
    if (typeof S.predictPlan === 'function') { try { const r = S.predictPlan({ circuit: config.circuitId, laps: N, stints, weather: s && s.weather, t: s && s.t, lap: p.lap, wearScale }); if (r && isFinite(r.cost)) return r.cost; } catch (e) { /* fall through to the local estimate */ } }
    let cost = (stints.length - 1) * info.pitLoss, lap = 0;
    nursed = false;
    for (let i = Math.max(1, p.racing ? p.idx + 1 : 1); i < stints.length; i++) if (!slick(stints[i].compound) && stints[i].compound === stints[i - 1].compound) cost += WET_STOP_TRAFFIC;
    for (const st of stints) {
      const run = (wearK, paceK) => {
        let c = 0, eff = 0;        // eff: wear so far in this stint, in dry laps: the track wetness speeds it up or slows it down
        for (let j = 0; j < st.laps; j++) {
          const w = wetAt(lap + j + 1, p, s);
          const k = S.planLapCost(info, st.compound, eff, rate);
          // slicks: pace and wear from the strategy model. Rain tyres: pace comes from the track wetness, only the wear from the model
          c += (slick(st.compound) ? k : k - S.planLapCost(info, st.compound, 0, rate)) + info.lap * (wetLoss(st.compound, w) + paceK);
          eff += wetWear(st.compound, w) * wearK;
        }
        return { c, eff };
      };
      let r = run(1, 0);
      // a set of rain tyres that would not last at normal pace is nursed on Conserve, as the pit wall does in the race
      if (!slick(st.compound) && r.eff > lifeLaps(st.compound)) { const n = run(CONSERVE.wear, CONSERVE.k); if (n.c < r.c) { r = n; nursed = true; } }
      cost += r.c; lap += st.laps;
    }
    return cost;
  }
  function ruleOf(stints, s) {
    if (sprint) return { ok: true, text: 'Sprint: no mandatory stop' };
    const wet = (s && s.weather && s.weather.declaredWet) || stints.some((x) => !slick(x.compound));
    if (wet) return { ok: true, text: 'Wet race: the two compound rule is lifted' };
    if (!manager && built && built.shortRace && stints.length === 1) return { ok: true, text: 'Short race: no mandatory stop' };
    const kinds = new Set(stints.filter((x) => slick(x.compound)).map((x) => x.compound));
    return kinds.size >= 2 ? { ok: true, text: 'Two compound rule met' } : { ok: false, text: 'Two dry compounds are required' };
  }

  function render() {
    const s = getSnap(); const d = draftFor(sel); const p = progress(sel); const stints = d.stints;
    const scroll = root.querySelector('.rc-st-body')?.scrollTop || 0;
    const cost = costOf(stints, p, s);
    // reference: the cheapest plan the pit wall can offer from here
    cands = candidates(d, p, s);
    // the plan in use can beat every card (more stops, another mix): then it is the fastest plan
    const ref = cands.length ? Math.min(cands[0].cost, cost) : null;
    bestCost = ref;
    const total = manager && p.racing ? s.t + (N - (p.car?.tyre?.progress ?? p.lap - 1)) * info.lap * 1.05 + cost : N * lapTimeNow() + cost;
    const rule = ruleOf(stints, s);
    const lapW = 100 / N;
    let acc = 0;
    const segs = stints.map((st, i) => {
      const from = acc; acc += st.laps; const k = compound(st.compound); const locked = i < p.idx;
      return `<div class="sg${locked ? ' done' : ''}${i === p.idx && p.racing ? ' cur' : ''}" data-i="${i}" style="left:${(from * lapW).toFixed(3)}%;width:${(st.laps * lapW).toFixed(3)}%;--tc:${k.color}"><b>${k.id}</b><span>${st.laps} lap${st.laps === 1 ? '' : 's'}</span></div>`;
    }).join('');
    const stops = stopsOf(stints);
    const handles = stops.map((l, i) => `<button type="button" class="hd${i < p.idx ? ' done' : ''}" data-h="${i}" style="left:${(l * lapW).toFixed(3)}%" aria-label="Stop ${i + 1} on lap ${l}. Drag to move"${i < p.idx ? ' disabled' : ''}><i></i><em>L${l}</em></button>`).join('');
    // rain radar
    let radar = '', anyRain = false;
    if (s && s.weather) for (let l = 1; l <= N; l++) {
      let r = 0, ch = 1;
      if (l < p.lap) r = -1; else if (l === p.lap) r = s.weather.rain || 0; else { const f = forecastAt(s.weather.forecast, (s.t || 0) + (l - p.lap) * lapTimeNow()); r = f ? f.rain || 0 : 0; ch = f && f.chance != null ? f.chance : 1; }
      if (r > 0.03) anyRain = true;
      radar += `<i class="${r < 0 ? 'past' : r > 0.03 ? 'wet' : ''}" style="--h:${Math.round(Math.max(0, r) * 100)}%;--o:${(0.3 + 0.7 * ch).toFixed(2)}" title="Lap ${l}: ${r < 0 ? 'done' : r > 0.03 ? Math.round(ch * 100) + '% chance of rain' : 'dry'}"></i>`;
    }
    const ticks = []; const step = N <= 12 ? 1 : N <= 30 ? 5 : 10;
    // the "Lap n" marker label sits on the tick line: drop any tick it would cover
    const nowAt = p.racing ? (p.lap - 1) * lapW : -100; const clear = (x) => Math.abs(x - nowAt) > 10;
    for (let l = step === 1 ? 2 : step; l < N; l += step) if (clear(l * lapW)) ticks.push(`<i style="left:${(l * lapW).toFixed(3)}%">${l}</i>`);
    let from = 0;
    const rowsHtml = stints.map((st, i) => {
      const a = from + 1, b = from + st.laps; from = b; const locked = i < p.idx; const curr = i === p.idx && p.racing;
      let life = '';
      // how many of the laps still to run in this stint are on the wrong class of tyre for the forecast
      let wrong = 0, todo = 0;
      for (let l = Math.max(a, p.lap); l <= b; l++) { todo++; if (bestClass(wetAt(l, p, s)) !== classOf(st.compound) && !(classOf(st.compound) !== 'slick' && bestClass(wetAt(l, p, s)) !== 'slick')) wrong++; }
      if (slick(st.compound)) { const ll = lifeLaps(st.compound); const used = st.laps / ll; life = used > 1.02 ? `<span class="life bad">${Math.max(1, Math.round(st.laps - ll))}&nbsp;lap${Math.round(st.laps - ll) > 1 ? 's' : ''} past tyre life</span>` : `<span class="life ${used > 0.85 ? 'mid' : 'ok'}">${pct(used)}% of tyre life</span>`; }
      else life = !todo ? '' : wrong === 0 ? '<span class="life wetn">Right for the rain</span>' : wrong >= todo ? '<span class="life bad">Dry track forecast</span>' : `<span class="life mid">Dry for ${wrong}&nbsp;of&nbsp;${todo}&nbsp;laps</span>`;
      if (slick(st.compound) && wrong > 0 && !locked) life = `<span class="life bad">Wet track for ${wrong}&nbsp;of&nbsp;${todo}&nbsp;lap${todo === 1 ? '' : 's'}</span>`;
      if (manager && p.car && !locked) {
        const q = estimate(st, i, b, p, s, d.auto ? 'balanced' : d.pace);
        const hint = wrong ? (slick(st.compound) ? 'Rain expected' : 'Dry track expected') : q.over ? 'Grip fades L' + q.cliff : 'End of stint';
        life = `<span class="life rc-st-end ${wrong || q.over ? 'bad' : 'ok'}" title="${pct(q.endWear)}% wear at lap ${b}"><b>${pct(1 - q.endWear)}% left</b><small>${hint}</small></span>`;
      } else if (manager && locked) life = '<span class="life">Completed</span>';
      const canShorter = !locked && i < stints.length - 1 && st.laps > 1 && b - 1 >= (p.racing ? p.lap : 1);
      const canLonger = !locked && i < stints.length - 1 && stints[i + 1].laps > 1;
      return `<div class="rc-st-row${locked ? ' done' : ''}" data-i="${i}">
        <span class="ix">${locked ? 'Done' : curr ? 'Now' : 'Stint ' + (i + 1)}</span>
        <div class="cmp">${COMPOUND_ORDER.map((c) => `<button type="button" data-c="${c}" class="${c === st.compound ? 'on' : ''}"${locked || curr ? ' disabled' : ''} aria-label="${compound(c).name}">${tyreHTML(c)}</button>`).join('')}</div>
        <span class="rng">Lap ${a}${b > a ? ' to ' + b : ''}</span>
        <div class="stp">${i < stints.length - 1 ? `<button type="button" data-step="-1"${canShorter ? '' : ' disabled'} aria-label="Stop one lap earlier">&minus;</button><b>${st.laps}</b><button type="button" data-step="1"${canLonger ? '' : ' disabled'} aria-label="Stop one lap later">+</button>` : `<b class="solo">${st.laps}</b>`}</div>
        ${life}
        ${!locked && !curr && stints.length > 1 ? `<button type="button" class="rm" data-rm aria-label="Remove this stint">${ICON.close}</button>` : '<span class="rm"></span>'}
      </div>`;
    }).join('');
    const canAdd = stints.length < 5 && stints.some((st, i) => i >= p.idx && st.laps >= 2 && (i > p.idx || !p.racing || stopsOf(stints)[i] === undefined || true));
    const opts = cands.map((o, k) => {
      const rest = o.stints.slice(p.idx), stops = stopsOf(o.stints).slice(p.idx);
      const tag = k === 0 ? '<i>Recommended</i>' : o.wx ? '<i class="wx">For the rain</i>' : '';
      const sig = (arr) => arr.map((x) => x.compound + x.laps).join(',');
      const cur = sig(rest) === sig(stints.slice(p.idx));
      return `<button type="button" class="opt${o.wx ? ' wx' : ''}${cur ? ' is-on' : ''}" aria-pressed="${cur}" data-opt="${esc(o.id)}"><span class="nm">${esc(o.name)}${tag}</span><span class="sq">${rest.map((x) => tyreHTML(x.compound, 'sm')).join('')}<em>${stops.length ? 'Stop lap ' + stops.join(', ') : 'No stop'}</em></span><span class="dl">${o.cost - ref > 0.05 ? secs(o.cost - ref) : 'Fastest'}</span></button>`;
    }).join('');
    const tabs = config.playerDrivers.map((id) => {
      const dd = dir.driver(id), car = carOf(id), draft = drafts.get(id);
      const tyre = !p.racing && draft ? draft.stints[0].compound : car?.tyre?.compound;
      const pos = car && (!preview || config.grid?.length) ? 'P' + car.pos : '';
      return `<button type="button" class="rc-st-tab${id === sel ? ' on' : ''}${draft?.dirty ? ' is-edited' : ''}" data-drv="${esc(id)}"><b>${esc(dd.last)}</b><span>${pos}${tyre ? ' ' + tyreHTML(tyre, 'sm') : ''}${manager && (draft?.auto ?? car?.auto) ? ' AI' : ''}${draft?.dirty ? '<i class="ed">Edited</i>' : ''}</span></button>`;
    }).join('');
    // what Apply sends: every car with unsent changes, or the car on show when nothing was edited
    const tg = targets(); const names = listOf(tg);
    const broken = tg.map((id) => ({ id, rule: id === sel ? rule : ruleOf(draftFor(id).stints, s) })).filter((x) => !x.rule.ok);
    const other = broken.find((x) => x.id !== sel);
    const applyLabel = tg.length > 1 ? 'Apply to both cars' : `Apply to ${esc(dir.driver(tg[0]).last)}`;
    const foot = closing
      ? `<span class="est ask" role="alert">Unsent changes for ${esc(names)}.</span><button type="button" class="rc-btn ghost" data-keep>Keep editing</button><button type="button" class="rc-btn" data-discard>Discard</button><button type="button" class="rc-btn primary" data-apply${broken.length ? ' disabled' : ''}>${applyLabel}</button>`
      : `<span class="est${other ? ' ask' : ''}">${other ? `${esc(dir.driver(other.id).last)}: ${esc(other.rule.text.toLowerCase())}.` : 'Times are estimates from tyre data and the forecast.'}</span><button type="button" class="rc-btn ghost" data-close>Cancel</button><button type="button" class="rc-btn primary" data-apply${broken.length ? ' disabled' : ''}>${applyLabel}</button>`;
    root.innerHTML = `
      <header class="rc-st-head"><div class="ttl"><span>Strategy</span><b>${esc((config.round && config.round.name) || '')}</b></div><div class="rc-st-tabs">${tabs}</div><button type="button" class="x" data-close aria-label="Close">${ICON.close}</button></header>
      <div class="rc-st-body">
        <div class="rc-st-pred">
          <div><span>Predicted race time</span><b>${fmtRaceTime(total).replace(/\.\d+$/, '')}</b></div>
          <div class="${ref != null && cost - ref > 0.05 ? 'slow' : 'best'}"><span>Against the fastest plan</span><b>${ref != null ? (cost - ref > 0.05 ? secs(cost - ref) : cost - ref < -0.05 ? (cost - ref).toFixed(1) + ' s' : 'Level') : ''}</b></div>
          <div><span>Pit stops</span><b>${stints.length - 1}</b></div>
          <div class="rule ${rule.ok ? 'ok' : 'bad'}"><span>Rules</span><b>${rule.text}</b></div>
        </div>
        <div class="rc-st-chart">
          ${s && s.weather ? `<div class="radar-l"><span>${ICON.rain}Rain radar</span><em>${esc(outlook(s.weather, s.t || 0, p.racing ? lapTimeNow() : lapTimeNow()))}</em></div><div class="radar${anyRain ? '' : ' dry'}">${radar}</div>` : ''}
          <div class="rc-bar" data-bar>${segs}${handles}${p.racing ? `<span class="now" style="left:${((p.lap - 1) * lapW).toFixed(3)}%"><em>Lap ${p.lap}</em></span>` : ''}</div>
          <div class="ticks"><i style="left:0">${clear(0) ? 1 : ''}</i>${ticks.join('')}<i style="left:100%">${clear(100) ? N : ''}</i></div>
        </div>
        ${manager ? paceChoices(d, p, s, stops[p.idx] || N) : ''}
        <div class="rc-st-rows">${rowsHtml}</div>
        <div class="rc-st-add"><button type="button" class="rc-btn" data-add${canAdd ? '' : ' disabled'}>Add a pit stop</button><span>Drag a marker on the bar or use the lap buttons to move a stop.</span></div>
        ${opts ? `<div class="rc-st-opts"><span class="h">Plans from the pit wall</span><div class="list">${opts}</div></div>` : ''}
      </div>
      <footer class="rc-st-foot${closing ? ' is-ask' : other ? ' is-note' : ''}">${foot}</footer>`;
    if (scroll) root.querySelector('.rc-st-body').scrollTop = scroll;
  }
  const unsent = () => config.playerDrivers.filter((id) => drafts.has(id) && drafts.get(id).dirty);
  const targets = () => { const u = unsent(); return u.length ? u : [sel]; };
  const listOf = (ids) => { const n = ids.map((id) => dir.driver(id).last); return n.length > 1 ? n.slice(0, -1).join(', ') + ' and ' + n[n.length - 1] : n[0] || ''; };
  /** Close, unless there are unsent changes: then the footer asks first. */
  function requestClose() { if (unsent().length && !closing) { closing = true; render(); return false; } onClose(); return true; }
  const stintsFrom = (o) => { const out = []; let prev = 0; o.seq.forEach((c, i) => { const to = i < o.stops.length ? o.stops[i] : N; out.push({ compound: c, laps: to - prev }); prev = to; }); return out; };

  // ---------------------------------------------------------------- edits
  function moveStop(i, lap) {
    const d = draftFor(sel), p = progress(sel), st = d.stints; const stops = stopsOf(st);
    const lo = Math.max((i > 0 ? stops[i - 1] : 0) + 1, p.racing && i === p.idx ? p.lap : 1), hi = (i < stops.length - 1 ? stops[i + 1] : N) - 1;
    lap = clamp(lap, lo, hi); if (lap === stops[i] || lo > hi) return false;
    const delta = lap - stops[i]; st[i].laps += delta; st[i + 1].laps -= delta; d.dirty = true; return true;
  }
  const offs = [];
  offs.push(on(root, 'click', '[data-close]', () => requestClose()));
  offs.push(on(root, 'click', '[data-keep]', () => { closing = false; render(); }));
  offs.push(on(root, 'click', '[data-discard]', () => onClose()));
  offs.push(on(root, 'click', '[data-drv]', (b) => { sel = b.dataset.drv; closing = false; render(); }));
  offs.push(on(root, 'click', '[data-st-auto]', () => { const d = draftFor(sel); d.auto = !d.auto; d.dirty = true; render(); }));
  offs.push(on(root, 'click', '[data-st-pace]', b => { const d = draftFor(sel); d.pace = b.dataset.stPace; d.pacePicked = true; d.dirty = true; render(); }));
  offs.push(on(root, 'click', '.cmp button', (b) => { const i = +b.closest('.rc-st-row').dataset.i; const d = draftFor(sel); d.stints[i].compound = b.dataset.c; d.dirty = true; render(); }));
  offs.push(on(root, 'click', '[data-step]', (b) => { const i = +b.closest('.rc-st-row').dataset.i; const stops = stopsOf(draftFor(sel).stints); if (moveStop(i, stops[i] + (+b.dataset.step))) render(); }));
  offs.push(on(root, 'click', '[data-rm]', (b) => {
    const i = +b.closest('.rc-st-row').dataset.i; const d = draftFor(sel), st = d.stints; if (st.length < 2) return;
    const into = i > 0 ? i - 1 : 1; st[into].laps += st[i].laps; st.splice(i, 1); d.dirty = true; render();
  }));
  offs.push(on(root, 'click', '[data-add]', () => {
    const d = draftFor(sel), p = progress(sel), st = d.stints; const stops = stopsOf(st);
    // split the longest stint that still has laps to run
    let best = -1, bl = 0;
    st.forEach((x, i) => { if (i < p.idx) return; const start = i > 0 ? stops[i - 1] : 0; const free = i === p.idx && p.racing ? start + x.laps - p.lap : x.laps - 1; if (free >= 1 && x.laps > bl) { bl = x.laps; best = i; } });
    if (best < 0) return;
    const x = st[best]; const start = best > 0 ? stops[best - 1] : 0;
    let first = Math.ceil(x.laps / 2); if (best === p.idx && p.racing) first = Math.max(first, p.lap - start);
    first = clamp(first, 1, x.laps - 1);
    const other = slick(x.compound) ? (x.compound === 'H' ? 'M' : 'H') : x.compound;
    st.splice(best + 1, 0, { compound: other, laps: x.laps - first }); x.laps = first; d.dirty = true; render();
  }));
  offs.push(on(root, 'click', '[data-opt]', (b) => {
    const o = cands.find((x) => x.id === b.dataset.opt); if (!o) return;
    const d = draftFor(sel); d.stints = o.stints.map((x) => ({ compound: x.compound, laps: x.laps }));
    if (manager && o.nursed && !d.pacePicked) d.pace = 'conserve';
    d.dirty = true; render();
  }));
  offs.push(on(root, 'click', '[data-apply]', () => {
    const s = getSnap(); const sent = [], failed = []; let slowed = false;
    for (const id of targets()) {
      const d = draftFor(id);
      if (!ruleOf(d.stints, s).ok) { failed.push(id); continue; }
      // a plan that only works on Conserve takes the pace mode with it
      const p = progress(id); const key = (st) => st.slice(p.idx).map((x) => x.compound + x.laps).join(',');
      const list = manager ? [] : id === sel ? cands : candidates(d, p, s);
      const pick = list.find((c) => c.nursed && key(c.stints) === key(d.stints));
      const modes = manager ? { auto: d.auto, pace: d.pace } : {};
      const r = api.command({ type: 'plan', driverId: id, stints: d.stints.map((x) => ({ compound: x.compound, laps: x.laps })), ...modes });
      if (r !== true && !(r && r.ok === true)) { failed.push(id); continue; }
      if (pick && p.car && p.car.pace !== 'conserve') {
        api.command({ type: 'pace', driverId: id, mode: 'conserve' });
        slowed = true;
      }
      d.dirty = false; sent.push(id);
    }
    if (toast) toast(failed.length ? `The plan for ${listOf(failed)} could not be changed${sent.length ? `. New plan sent to ${listOf(sent)}` : ''}` : `New plan sent to ${listOf(sent)}${slowed ? '. Pace set to Conserve' : ''}`);
    if (failed.length) { closing = false; render(); return; }
    onClose();
  }));
  // drag a stop marker
  const down = (e) => {
    const h = e.target.closest ? e.target.closest('.hd') : null; if (!h || h.disabled) return;
    const bar = root.querySelector('[data-bar]'); const r = bar.getBoundingClientRect();
    drag = { i: +h.dataset.h, left: r.left, width: r.width, id: e.pointerId }; e.preventDefault();
    root.classList.add('is-drag');
  };
  const move = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const lap = Math.round(((e.clientX - drag.left) / drag.width) * N);
    if (moveStop(drag.i, lap)) render();
  };
  const up = (e) => { if (drag && e.pointerId === drag.id) { drag = null; root.classList.remove('is-drag'); } };
  root.addEventListener('pointerdown', down); window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  const key = (e) => {
    const h = e.target.closest ? e.target.closest('.hd') : null; if (!h) return;
    const dlt = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0; if (!dlt) return;
    const i = +h.dataset.h; const stops = stopsOf(draftFor(sel).stints); if (moveStop(i, stops[i] + dlt)) { render(); const nh = root.querySelector(`.hd[data-h="${i}"]`); if (nh) nh.focus(); } e.preventDefault();
  };
  root.addEventListener('keydown', key);

  render();
  return { el: root, refresh: render, requestClose, get unsent() { return unsent(); }, dispose() { offs.forEach((f) => f()); root.removeEventListener('pointerdown', down); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); root.removeEventListener('keydown', key); } };
}
