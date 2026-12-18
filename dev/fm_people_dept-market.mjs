// fm_people_dept: how much the driver market moves (Update 13, section D). Not shipped.
//   node dev/fm_people_dept-market.mjs [--careers 20] [--seasons 6] [--tree <path>] [--json <file>] [--from 0] [--found]
// Plays careers with every decision made by the game (the player's team is run by autoManage), fast simulation, and counts per winter:
//   changes   race seats with a new driver at round 1 compared with the last round of the season before
//   contract  of those, drivers who were under contract beyond that season at another team (buyouts and call-ups)
//   callups   of those, drivers who raced for another team and joined the team that holds their tie (recall kinds only) or its parent
//   rookies   of those, drivers who held no race seat at the end of the season before; ended = moved teams when their contract ran out
//   swaps     race seat changes between round 1 and the last round of a season (stand-ins for one race count)
import path from 'node:path';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i < 0 ? d : process.argv[i + 1]; };
const HERE = path.dirname(fileURLToPath(import.meta.url));
const tree = path.resolve(arg('tree', path.resolve(HERE, '..')));
const CAREERS = +arg('careers', 20), SEASONS = +arg('seasons', 6), FROM = +arg('from', 0), FOUND = process.argv.includes('--found');
const G = await import(`${tree}/js/mgr/game.js`), P = await import(`${tree}/js/mgr/people.js`), car = await import(`${tree}/js/mgr/car.js`), com = await import(`${tree}/js/mgr/commercial.js`);
const SE = await import(`${tree}/js/data/season.js`);
const TEAMS = SE.TEAMS.map((t) => t.id);
const auto = (st) => { for (const m of [car, P, com]) if (typeof m.autoManage === 'function') m.autoManage(st); };
const seats = (st) => Object.fromEntries(Object.entries(st.teams).map(([id, t]) => [id, t.drivers.slice(0, 2)]));
const family = (st, a, b) => a === b || (P.sisterOf && P.sisterOf(a) === b);

function career(k) {
  if (SE.unregisterTeam) SE.unregisterTeam();
  const teamId = TEAMS[k % TEAMS.length], seed = 101 + k * 7;
  const st = G.newGame({ manager: { name: 'Team Principal', cc: 'gb', background: 'racer' }, teamId, seed });
  const rows = []; let since = 0, last = null, first = null, swaps = 0, pending = null, founded = false, moved = 0;
  auto(st);
  for (let guard = 0; guard < 4000 * SEASONS; guard++) {
    const r = G.advance(st, { maxDays: 7 }); since += r.days || 0;
    if (since >= 7 || r.stop) { auto(st); since = 0; }
    if (!r.stop) continue;
    for (const m of st.inbox) m.read = true;
    // dismissed by the board: take the first job on offer and carry on (the market is what is measured, not this career)
    if (r.dismissed) { const o = G.jobOffers(st)[0]; if (!o || !G.acceptOffer(st, o.team || o.teamId || o.id).ok) { moved = -1; break; } moved++; auto(st); continue; }
    if (r.stop === 'weekend') {
      const w = G.weekend(st); for (const x of w.sessions) if (x.status !== 'done') G.simSession(st, x.id, { engine: 'fast' }); G.finishWeekend(st);
      const now = seats(st);
      if (st.round === 1) {
        first = now;
        if (pending) {
          // the winter that has just ended
          let changes = 0, contract = 0, callups = 0, rookies = 0, ended = 0; const who = [];
          for (const [id, ds] of Object.entries(now)) for (const d of ds) {
            if (!d || (pending.last[id] || []).includes(d)) continue;
            if (!pending.last[id]) { continue; }                       // a team that did not exist last year: counted apart
            changes++;
            const was = pending.info[d];
            const c = was && was.team && was.team !== id && was.role === 'race' && was.end > pending.season;
            const raced = !!(was && was.team && was.team !== id && was.role === 'race');
            const tie = pending.ties[d], cu = !!(raced && ((tie && tie.kind !== 'maker' && tie.team === id) || (P.sisterOf && P.sisterOf(was.team) === id && id === 'redbull')));
            if (c) contract++; if (cu) callups++; if (!raced) rookies++; else if (!c) ended++;
            who.push(`${d}>${id}${c ? '*' : ''}${cu ? '^' : ''}`);
          }
          rows.push({ career: k, team: teamId, winter: pending.season, changes, contract, callups, rookies, ended, swaps: pending.swaps, who: who.join(' ') });
        }
      } else if (last) { for (const [id, ds] of Object.entries(now)) for (let i = 0; i < 2; i++) if (ds[i] && last[id] && !last[id].includes(ds[i])) swaps++; }
      last = now; continue;
    }
    if (r.stop === 'seasonEnd') { G.endSeason(st); continue; }
    if (r.stop === 'newSeason') {
      const info = {}; for (const d of Object.values(st.drivers)) info[d.id] = { team: d.team, role: d.role, end: d.contract ? d.contract.end : 0 };
      pending = { season: st.season, last, info, swaps, ties: JSON.parse(JSON.stringify((st.people && st.people.ties) || {})) }; swaps = 0;
      if (rows.length >= SEASONS) break;
      if (FOUND && !founded && G.teamEntry && G.teamEntry(st).ok) {
        const o = G.teamEntryOptions(st), e = o.engines.find((x) => x.ok), t = o.titles.find((x) => x.ok);
        founded = G.foundTeam(st, { name: 'Northwind Racing', short: 'Northwind', code: 'NWR', engine: e.id, title: t ? t.brand : null, livery: { mode: 'auto', follow: 'name' }, manage: false }).ok;
      }
      G.startNextSeason(st); auto(st);
    }
  }
  if (moved) rows.note = moved < 0 ? 'dismissed, no job on offer' : `changed jobs ${moved}x`;
  return rows;
}
const all = [];
for (let k = FROM; k < FROM + CAREERS; k++) { const t0 = Date.now(); const rows = career(k); all.push(...rows); console.error(`career ${k} (${rows[0] && rows[0].team}): ${rows.map((r) => `${r.changes}/${r.contract}/${r.callups}/${r.swaps}`).join('  ')}  ${((Date.now() - t0) / 1000).toFixed(0)}s${rows.note ? `  (${rows.note})` : ''}`); }
const avg = (f) => (all.reduce((s, r) => s + f(r), 0) / all.length).toFixed(2), max = (f) => Math.max(...all.map(f));
const hist = {}; for (const r of all) hist[r.changes] = (hist[r.changes] || 0) + 1;
const out = { tree, careers: CAREERS, winters: all.length, changes: { avg: +avg((r) => r.changes), max: max((r) => r.changes), nineOrMore: +(all.filter((r) => r.changes >= 9).length / all.length * 100).toFixed(1), hist },
  contract: { avg: +avg((r) => r.contract), max: max((r) => r.contract) }, callups: { avg: +avg((r) => r.callups), max: max((r) => r.callups) }, rookies: { avg: +avg((r) => r.rookies) }, ended: { avg: +avg((r) => r.ended) },
  swaps: { avg: +avg((r) => r.swaps), max: max((r) => r.swaps) }, byWinter: [...new Set(all.map((r) => r.winter))].sort().map((w) => { const x = all.filter((r) => r.winter === w); return { winter: w, changes: +(x.reduce((s, r) => s + r.changes, 0) / x.length).toFixed(2) }; }) };
console.log(JSON.stringify(out));
if (arg('json', null)) writeFileSync(arg('json'), JSON.stringify({ summary: out, rows: all }, null, 1));
