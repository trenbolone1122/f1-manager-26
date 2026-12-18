// Broadcast overlays: start lights, race control banner, fastest lap card, results and qualifying segment cards (fm_race_hud_builder).
import { el, setText, setHidden, pct, fmtLap, fmtGap, fmtRaceTime, tyreHTML, esc, ordinal, ICON, SESSION_LABEL } from './util.js';
import { FLAG, resolveAsset } from '../../data/assets.js';
import { outlook, rainWord, forecastAt } from './weather.js';

// ---------------------------------------------------------------- start lights
export function createLights() {
  const root = el('div', 'rc-lights'); root.hidden = true;
  root.innerHTML = '<div class="rc-lights-bar">' + '<span><i></i><i></i></span>'.repeat(5) + '</div>';
  const pods = Array.from(root.querySelectorAll('span'));
  let shown = false, last = -1, hideAt = 0;
  function update(snap, now) {
    const active = snap.phase === 'grid' && snap.lights != null;
    if (active) {
      if (!shown) { shown = true; root.hidden = false; root.classList.remove('is-out'); }
      if (snap.lights !== last) { last = snap.lights; pods.forEach((p, i) => p.classList.toggle('on', i < last)); }
      hideAt = 0;
    } else if (shown) {
      if (!hideAt) { hideAt = now + 1400; last = 0; pods.forEach((p) => p.classList.remove('on')); root.classList.add('is-out'); }
      else if (now >= hideAt) { shown = false; root.hidden = true; last = -1; }
    }
  }
  return { el: root, update };
}

// ---------------------------------------------------------------- race control banner and fastest lap card
const BANNER = { start: ['Race control', 'green'], flag: ['Race control', 'green'], finish: ['Race control', 'cheq'], sc: ['Safety car', 'yellow'], vsc: ['Virtual safety car', 'yellow'], red: ['Red flag', 'red'],
  penalty: ['Stewards', 'white'], retire: ['Retirement', 'yellow'], crash: ['Incident', 'yellow'], incident: ['Incident', 'yellow'], weather: ['Weather', 'blue'], info: ['Race control', 'white'] };

export function createBanner(dir) {
  const root = el('div', 'rc-banners');
  root.innerHTML = '<div class="rc-banner" hidden><span class="tag"></span><span class="tx"></span></div><div class="rc-fl" hidden><span class="tag">Fastest lap</span><b></b><span class="tm"></span></div>';
  const bn = root.firstChild, tag = bn.firstChild, tx = bn.lastChild, fl = root.lastChild, flB = fl.querySelector('b'), flT = fl.querySelector('.tm');
  const queue = []; let seen = null, cur = null, until = 0, flUntil = 0, seq = 0;
  const key = (e) => (e.id != null ? e.id : e.t + '|' + e.text);
  function update(snap, now) {
    const evs = snap.events || [];
    if (seen === null) { seen = new Set(evs.map(key)); }
    else {
      for (let i = evs.length - 1; i >= 0; i--) {
        const e = evs[i], k = key(e); if (seen.has(k)) continue; seen.add(k);
        if (e.type === 'fastest') { const d = e.driverId ? dir.driver(e.driverId) : null; if (d) { setText(flB, d.code); setText(flT, snap.fastest && snap.fastest.driverId === e.driverId ? fmtLap(snap.fastest.time) : ''); fl.style.setProperty('--team', dir.team((snap.cars.find((c) => c.driverId === e.driverId) || {}).teamId).color); setHidden(fl, false); fl.classList.remove('pop'); void fl.offsetWidth; fl.classList.add('pop'); flUntil = now + 5000; } continue; }
        if (!BANNER[e.type]) continue;
        let text = e.text || '', type = e.type;
        if (type === 'flag' && /yellow/i.test(text)) type = 'incident';
        if (type === 'info' && /rain|track|wet|dry/i.test(text)) type = 'weather';
        queue.push({ type, text, n: ++seq });
      }
      if (seen.size > 400) seen = new Set(evs.map(key));
      while (queue.length > 3) queue.shift();
    }
    if (cur && now >= until) { cur = null; setHidden(bn, true); }
    if (!cur && queue.length) {
      cur = queue.shift(); const [label, color] = BANNER[cur.type];
      setText(tag, label); setText(tx, cur.text); bn.dataset.color = color; setHidden(bn, false);
      bn.classList.remove('pop'); void bn.offsetWidth; bn.classList.add('pop');
      until = now + (queue.length ? 2600 : 4800);
    }
    if (flUntil && now >= flUntil) { flUntil = 0; setHidden(fl, true); }
  }
  return { el: root, update };
}

// ---------------------------------------------------------------- pre-race forecast line (grid phase)
export function createBriefing(config) {
  const root = el('div', 'rc-brief'); root.hidden = true;
  root.innerHTML = `<span class="ic"></span><div class="tx"><b></b><span><span class="ol"></span><span class="nt"></span></span></div>`;
  const ic = root.querySelector('.ic'), b = root.querySelector('.tx b'), s = root.querySelector('.tx .ol'), nt = root.querySelector('.tx .nt');
  let done = false;
  function update(snap, lapTime) {
    const on = (snap.phase === 'grid' || snap.phase === 'formation') && !!snap.weather;
    if (!on) { if (!root.hidden) root.hidden = true; return; }
    if (!done) {
      done = true; const w = snap.weather; const wet = (w.rain || 0) > 0.03;
      ic.innerHTML = wet ? ICON.rain : ICON.sun; root.dataset.sky = wet ? 'rain' : 'sun';
      setText(b, 'Forecast: ' + (wet ? rainWord(w.rain) + ' at the start' : (w.wetness > 0.05 ? 'Damp track, no rain at the start' : 'Dry start')));
      setText(s, outlook(w, snap.t || 0, lapTime) + '.');
      setText(nt, w.declaredWet ? ' Wet race declared: no compound rule.' : ' The forecast can be wrong.');
    }
    root.hidden = false;
  }
  return { el: root, update };
}

// ---------------------------------------------------------------- the grid card: a race waits here until the player starts it
// Each of the player's cars with its grid place, start tyre and plan in one line, "Set strategy" for each, and "Start race".
export function createGridCard(dir, config, { onStrategy, onStart, lapTime }) {
  const root = el('div', 'rc-grid rc-pe'); root.hidden = true;
  const ids = (config.playerDrivers || []).slice(0, 2);
  root.innerHTML = `<div class="hd"><div class="tx"><b>Starting grid</b><span class="wx"></span></div><button type="button" class="rc-btn primary go" data-start>Start race</button></div>` +
    ids.map((id) => `<div class="car" data-drv="${esc(id)}"><span class="pos"></span><b class="nm">${esc(dir.driver(id).last)}</b><span class="pl"></span><button type="button" class="rc-btn" data-strat="${esc(id)}" aria-label="Set strategy for ${esc(dir.driver(id).last)}">Set strategy</button></div>`).join('');
  const wx = root.querySelector('.wx');
  const rows = ids.map((id) => { const r = root.querySelector(`.car[data-drv="${id}"]`); return { id, pos: r.querySelector('.pos'), pl: r.querySelector('.pl'), key: '' }; });
  root.addEventListener('click', (e) => {
    const b = e.target.closest ? e.target.closest('button') : null; if (!b || b.disabled) return;
    if (b.dataset.strat) onStrategy(b.dataset.strat); else if ('start' in b.dataset) onStart();
  });
  function update(snap) {
    const on = !!snap.waiting && snap.phase === 'grid';
    if (!on) { if (!root.hidden) root.hidden = true; return; }
    const w = snap.weather;
    if (w) { const wet = (w.rain || 0) > 0.03; setText(wx, (wet ? rainWord(w.rain) + ' at the start' : (w.wetness > 0.05 ? 'Damp track' : 'Dry start')) + '. ' + outlook(w, snap.t || 0, lapTime(snap)) + '.'); }
    for (const r of rows) {
      const c = snap.cars.find((x) => x.driverId === r.id); if (!c) continue;
      setText(r.pos, 'P' + c.pos);
      const plan = c.plan && c.plan.length ? c.plan : [{ compound: c.tyre.compound, laps: snap.totalLaps }];
      const key = plan.map((x) => x.compound + x.laps).join(',');
      if (key === r.key) continue; r.key = key;
      const stops = []; let acc = 0; for (let i = 0; i < plan.length - 1; i++) { acc += plan[i].laps; stops.push(acc); }
      r.pl.innerHTML = plan.map((x) => `<span class="st">${tyreHTML(x.compound, 'sm')}<i>${x.laps}</i></span>`).join('') + `<em>${stops.length ? 'Stop lap ' + stops.join(', ') : 'No stop'}</em>`;
      r.pl.setAttribute('aria-label', plan.map((x) => `${x.laps} laps on ${x.compound}`).join(', '));
    }
    root.hidden = false;
  }
  return { el: root, update };
}

// ---------------------------------------------------------------- results
const flagImg = (cc) => (cc && FLAG[cc] ? `<img class="fl" alt="" src="${resolveAsset(FLAG[cc])}">` : '');
function gapCell(r, lead, timed) {
  if (timed) return r.pos === 1 ? fmtLap(r.time) || 'No time' : (r.time ? (typeof r.gap === 'number' ? fmtGap(r.gap, 3) : fmtLap(r.time)) : 'No time');
  if (r.status && r.status !== 'FIN') return r.status === 'DNF' ? 'Retired' : r.status === 'DSQ' ? 'Disqualified' : esc(r.status);
  if (r.pos === 1) return fmtRaceTime(r.time);
  if (typeof r.gap === 'string') return esc(r.gap.replace(/LAPS?/, (m) => (m === 'LAP' ? 'lap' : 'laps')));
  return fmtGap(r.gap, 3);
}

/** Full-screen result: podium, fastest lap, the player's cars and the classification. */
export function createResults(dir, config, result, { onContinue, weatherNote, prepBefore } = {}) {
  const timed = config.type === 'quali' || config.type === 'sprintQuali' || config.type === 'practice';
  const rows = (result.classification || []).slice().sort((a, b) => a.pos - b.pos);
  const lead = rows[0]; const players = new Set(config.playerDrivers || []);
  const round = config.round || {}; const title = round.name || '';
  const label = SESSION_LABEL[config.type] || 'Session';
  const top = rows.slice(0, 3); const fast = result.fastestLap;
  const pod = (r, i) => {
    if (!r) return '';
    const d = dir.driver(r.driverId), t = dir.team(r.teamId);
    return `<div class="rc-pod p${i + 1}${players.has(r.driverId) ? ' is-player' : ''}" style="--team:${t.color}">
      <div class="ph">${d.photo ? `<img alt="" src="${d.photo}">` : `<span class="rc-num">${esc(d.num)}</span>`}</div>
      <div class="inf"><span class="pp">${timed && i === 0 ? (config.type === 'practice' ? 'Fastest' : 'Pole') : ordinal(i + 1)}</span>
        <b><span class="fn">${esc(d.first)} </span><strong>${esc(d.last)}</strong></b>
        <span class="tm">${t.logo ? `<img alt="" src="${t.logo}">` : ''}<i class="l">${esc(t.name)}</i><i class="s">${esc(t.short || t.name)}</i></span>
        <span class="tt">${gapCell(r, lead, timed)}</span></div></div>`;
  };
  const mine = rows.filter((r) => players.has(r.driverId));
  const pointsTotal = mine.reduce((a, r) => a + (r.points || 0), 0);
  // practice: what the session added to the weekend's preparation, per driver
  let gains = '';
  if (config.type === 'practice' && result.prep) {
    const keys = [['setup', 'Setup'], ['knowledge', 'Track knowledge'], ['tyreData', 'Tyre data']];
    // where each bar started and the people behind it (result.prepInfo, recorded with the result); an older result has the bars only
    const info = result.prepInfo || {};
    gains = mine.map((r) => {
      const now = result.prep[r.driverId], inf = info[r.driverId] || null, was = (inf && inf.start) || (prepBefore && prepBefore[r.driverId]) || null;
      if (!now) return `<div class="g"><b>${dir.driver(r.driverId).code}</b><span class="none">No running</span></div>`;
      return `<div class="g"><b>${dir.driver(r.driverId).code}</b>${keys.map(([k, l]) => {
        const s0 = was && was[k] != null ? pct(was[k]) : null, d = s0 != null ? pct(now[k]) - s0 : null;
        const why = inf && inf.whyBy && Array.isArray(inf.whyBy[k]) ? inf.whyBy[k] : (k === 'setup' && inf && Array.isArray(inf.why) ? inf.why : []);
        const said = why.filter((x) => typeof x === 'string' && x).slice(0, 3).map((x) => esc(x).replace(/ /g, '&nbsp;')).join(', ');   // a row ends after a reason, never inside a name
        return `<span class="k"><i>${l}</i><em>${pct(now[k])}%</em>${d != null ? `<u class="${d > 0 ? 'up' : ''}">${d > 0 ? '+' + d : 'No gain'}</u>` : '<u></u>'}<span class="bar" style="--v:${pct(now[k])}%${s0 != null ? `;--s:${s0}%` : ''}"><span></span>${s0 != null ? '<s></s>' : ''}</span>${inf && s0 != null ? `<span class="why">Started&nbsp;at&nbsp;${s0}%${said ? ': ' + said : ''}</span>` : ''}</span>`;
      }).join('')}</div>`;
    }).join('');
    if (gains) gains = `<div class="rc-res-gains has-bars"><span class="t">Practice gains</span>${gains}</div>`;
  }
  const hasQ = timed && rows.some((r) => r.q1 != null || r.q2 != null || r.q3 != null);
  const head = timed
    ? `<tr><th class="c-p">Pos</th><th class="c-d">Driver</th><th class="c-t">Team</th>${hasQ ? '<th class="rc-num">Q1</th><th class="rc-num">Q2</th><th class="rc-num">Q3</th>' : '<th class="rc-num">Time</th>'}<th class="rc-num c-g">Gap</th></tr>`
    : `<tr><th class="c-p">Pos</th><th class="c-ch"></th><th class="c-d">Driver</th><th class="c-t">Team</th><th class="rc-num">Time</th><th class="rc-num c-b">Best lap</th><th class="c-ty">Tyres</th><th class="rc-num c-s">Stops</th><th class="rc-num">Pts</th></tr>`;
  const body = rows.map((r) => {
    const d = dir.driver(r.driverId), t = dir.team(r.teamId); const me = players.has(r.driverId);
    const chg = r.grid ? r.grid - r.pos : 0;
    const drv = `<td class="c-d"><span class="rc-bar" style="background:${t.color}"></span>${flagImg(d.cc)}<span class="fn">${esc(d.first)}</span> <b>${esc(d.last)}</b><i class="cd">${d.code}</i></td><td class="c-t">${t.logo ? `<img alt="" src="${t.logo}">` : ''}<span>${esc(t.short)}</span></td>`;
    if (timed) {
      const q = hasQ ? `<td class="rc-num">${fmtLap(r.q1) || ''}</td><td class="rc-num">${fmtLap(r.q2) || ''}</td><td class="rc-num">${fmtLap(r.q3) || ''}</td>` : `<td class="rc-num">${fmtLap(r.time) || 'No time'}</td>`;
      return `<tr class="${me ? 'is-player' : ''}"><td class="c-p">${r.pos}</td>${drv}${q}<td class="rc-num c-g">${r.pos === 1 ? '' : (typeof r.gap === 'number' ? fmtGap(r.gap, 3) : '')}</td></tr>`;
    }
    const isFast = fast && fast.driverId === r.driverId;
    return `<tr class="${me ? 'is-player' : ''}${r.status && r.status !== 'FIN' ? ' is-dnf' : ''}"><td class="c-p">${r.status && r.status !== 'FIN' ? 'NC' : r.pos}</td>` +
      `<td class="c-ch ${chg > 0 ? 'up' : chg < 0 ? 'down' : ''}">${chg ? (chg > 0 ? ICON.up : ICON.down) + Math.abs(chg) : ''}</td>${drv}` +
      `<td class="rc-num">${gapCell(r, lead, false)}${r.penalty ? `<i class="pen">${esc(r.penalty)} s pen</i>` : ''}</td><td class="rc-num c-b${isFast ? ' fast' : ''}">${fmtLap(r.best) || ''}</td>` +
      `<td class="c-ty">${(r.tyres || []).map((c) => tyreHTML(c, 'sm')).join('')}</td><td class="rc-num c-s">${r.pits != null ? r.pits : ''}</td><td class="rc-num pts">${r.points || ''}</td></tr>`;
  }).join('');
  const root = el('div', 'rc-results');
  root.innerHTML = `
    <div class="rc-res-in">
      <header class="rc-res-head">
        <img class="f1" alt="F1" src="${dir.f1Logo}">
        <div><span>${esc(label)} ${result.completed === false ? 'abandoned' : (timed ? 'classification' : 'result')}</span><h2>${esc(title)}</h2></div>
        ${round.cc && FLAG[round.cc] ? `<img class="cc" alt="" src="${resolveAsset(FLAG[round.cc])}">` : ''}
      </header>
      <div class="rc-podium">${pod(top[1], 1)}${pod(top[0], 0)}${pod(top[2], 2)}</div>
      <div class="rc-res-strip">
        ${fast && !timed ? `<div class="fastest"><span>Fastest lap</span><b>${esc(dir.driver(fast.driverId).last)}</b><em>${fmtLap(fast.time)}</em>${fast.lap ? `<i>Lap ${fast.lap}</i>` : ''}</div>` : ''}
        <div class="mine">${mine.map((r) => `<span><b>${dir.driver(r.driverId).code}</b> ${r.status && r.status !== 'FIN' ? 'Retired' : 'P' + r.pos}${!timed && r.points ? `, ${r.points} pts` : ''}</span>`).join('')}${!timed && mine.length ? `<em>${pointsTotal} point${pointsTotal === 1 ? '' : 's'} for the team</em>` : ''}</div>
        ${weatherNote ? `<div class="wx">${esc(weatherNote)}</div>` : ''}
      </div>
      ${gains}
      <div class="rc-res-table"><table><thead>${head}</thead><tbody>${body}</tbody></table></div>
    </div>
    <footer class="rc-res-foot"><button type="button" class="rc-btn primary lg">Continue</button></footer>`;
  root.querySelector('.rc-res-foot button').addEventListener('click', () => onContinue && onContinue());
  return root;
}

/** Card between qualifying segments. */
export function createSegmentCard(dir, config, snap, { onNext }) {
  const ses = snap.session || {}; const players = new Set(config.playerDrivers || []);
  const live = snap.cars.filter((c) => !(c.q && c.q.eliminated)).sort((a, b) => a.pos - b.pos);
  const cut = ses.advance > 0 ? ses.advance : 0;
  const outNow = cut ? live.slice(cut) : [];
  const elim = snap.cars.filter((c) => c.q && c.q.eliminated).sort((a, b) => a.pos - b.pos);
  const perSeg = Math.max(1, Math.ceil((snap.cars.length - 10) / 2));          // cars that go out in each of Q1 and Q2: 6 of 22, 7 of 24
  const dropped = outNow.length ? outNow : elim.filter((c) => c.pos > live.length - 0 && c.pos <= live.length + Math.min(perSeg, elim.length));
  const mine = snap.cars.filter((c) => players.has(c.driverId));
  const nextName = ses.segment ? ses.segment.replace(/(\d)$/, (m) => String(+m + 1)) : 'Next segment';
  const root = el('div', 'rc-segcard');
  const line = (c) => { const d = dir.driver(c.driverId), t = dir.team(c.teamId); const best = c.q && c.q.best != null ? c.q.best : c.bestLap; return `<li class="${players.has(c.driverId) ? 'is-player' : ''}"><span class="p">${c.pos}</span><span class="rc-bar" style="background:${t.color}"></span><b>${d.code}</b><span class="t">${fmtLap(best) || 'No time'}</span></li>`; };
  root.innerHTML = `
    <div class="rc-seg-head"><span>${esc(ses.segment || 'Segment')} complete</span><b>${esc((config.round && config.round.name) || '')}</b></div>
    <div class="rc-seg-mine">${mine.map((c) => { const d = dir.driver(c.driverId); const outC = (c.q && c.q.eliminated) || (cut && c.pos > cut); return `<div class="${outC ? 'out' : 'in'}"><b>${esc(d.last)}</b><span>P${c.pos}${outC ? ', eliminated' : (cut ? ', through' : '')}</span><em>${fmtLap(c.q && c.q.best != null ? c.q.best : c.bestLap) || 'No time'}</em></div>`; }).join('')}</div>
    ${dropped.length ? `<div class="rc-seg-out"><span>Eliminated</span><ul>${dropped.map(line).join('')}</ul></div>` : ''}
    <button type="button" class="rc-btn primary lg">Start ${esc(nextName)}</button>`;
  root.querySelector('button').addEventListener('click', () => onNext && onNext());
  return root;
}
