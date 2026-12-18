// Dev probe: can one team hold J.P. Morgan and Chase at once? Reads the commercial code, changes nothing on disk.
import fs from 'node:fs';
import * as G from '../js/mgr/game.js';
import * as C from '../js/mgr/commercial.js';
G.setStrict(true);
const M = (n) => '$' + (n / 1e6).toFixed(1) + 'M';
function take(state, id) {
  const t = C.openTalks(state, id);
  if (t.status === 'blocked') return { ok: false, why: JSON.stringify(t.blockers || t.reason || t) };
  let offer = t.ask, r = C.propose(state, t, offer), n = 0;
  while (r.status === 'counter' && n++ < 4) { offer = r.counter; r = C.propose(state, t, offer); }
  if (r.status !== 'agreed' && r.status !== 'accepted') return { ok: false, why: r.status + ' ' + (r.reason || '') };
  const d = C.sign(state, t);
  return { ok: !!d && d.ok !== false, d: d.deal || d };
}
for (const [label, mk] of [['released save, Aston Martin', () => G.deserialize(fs.readFileSync(new URL('./fixtures/user-released-save.json', import.meta.url), 'utf8'))], ['new career, Haas', () => G.newGame({ teamId: 'haas', seed: 11 })], ['new career, Williams', () => G.newGame({ teamId: 'williams', seed: 11 })]]) {
  for (const order of [['jpmorgan', 'chase'], ['chase', 'jpmorgan']]) {
    const s = mk(), out = [];
    for (const id of order) {
      const st = C.standing(s, s.teamId, id), r = take(s, id);
      out.push(`${id}: max ${st.maxTier}, ${r.ok ? `signed ${r.d.tier} ${M(r.d.value)}` : 'NOT SIGNED ' + r.why}${st.blockers.length ? ' [' + st.blockers.map(b => b.text).join(' | ') + ']' : ''}`);
    }
    const held = s.teams[s.teamId].sponsors.filter(d => ['jpmorgan', 'chase'].includes(d.brand)).map(d => d.brand + ':' + d.tier);
    console.log(`${label}\n  ${out.join('\n  ')}\n  held together: ${held.join(', ')}`);
  }
}
process.exit(0);
