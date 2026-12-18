// Dev page (fm_core_engineer): how long does the weekend screen's Sim button block the page, and does it use the race model?
import * as G from '../js/mgr/game.js';
const out = document.getElementById('out'); const rows = [];
const q = new URLSearchParams(location.search);
const sets = [['weekend', 25, 'sprint weekend, 25% race length'], ['mixed-weekend', 25, 'Belgian Grand Prix in the rain, 25% race length'], ['wet-weekend', 100, 'Canadian Grand Prix with a wet race, full race length']];
try {
  for (const [name, len, label] of sets) {
    const st = G.deserialize(await (await fetch(`./fixtures/${name}.json`)).text());
    st.settings.raceLength = len;
    for (const s of G.weekend(st).sessions) {
      const t = performance.now(); const r = G.simSession(st, s.id); const ms = Math.round(performance.now() - t);
      rows.push({ set: label, session: s.label || s.id, ms, engine: r.engine, conditions: r.conditions || 'dry', laps: r.laps || 0, cars: r.classification.length });
    }
  }
  const worst = Math.max(...rows.map(r => r.ms));
  out.innerHTML = `<table><tr><th>Weekend</th><th>Session</th><th class="n">ms</th><th>Engine</th><th>Conditions</th><th class="n">Laps</th></tr>${rows.map(r => `<tr><td>${r.set}</td><td>${r.session}</td><td class="n">${r.ms}</td><td>${r.engine}</td><td>${r.conditions}</td><td class="n">${r.laps}</td></tr>`).join('')}</table><div>Slowest session: ${worst} ms${q.get('note') ? ` (${q.get('note')})` : ''}. Every session ran on the ${rows.every(r => r.engine === 'model') ? 'race model' : 'FALLBACK for some sessions'}.</div>`;
} catch (e) { out.textContent = 'Failed: ' + (e && e.stack || e); }
window.__times = rows; window.__ready = true;
