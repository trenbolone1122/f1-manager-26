// Update 14b fixtures (fm_core_engineer): the three twelfth-team entries on a copy of a career with the entry window open.
//   node dev/fm_core_engineer-u14-fixtures.mjs [save.json]      (default /tmp/cur2.json, read only)
// Writes dev/fixtures/fm_core_engineer-u14-entry.json (window open, nothing founded) and, for each entry,
// -<key>-winter.json (the day of the entry) and -<key>-weekend.json (round 1 of the entry season).
import fs from 'node:fs';
import * as G from '../js/mgr/game.js';
import * as CAR from '../js/mgr/car.js';
import * as PEOPLE from '../js/mgr/people.js';
import * as COMMERCIAL from '../js/mgr/commercial.js';

const SAVE = process.argv[2] || '/tmp/cur2.json';
const OUT = new URL('./fixtures/', import.meta.url);
const text = fs.readFileSync(SAVE, 'utf8');
const manage = (st) => { for (const m of [CAR, PEOPLE, COMMERCIAL]) if (typeof m.autoManage === 'function') m.autoManage(st); };
const write = (name, st) => { fs.writeFileSync(new URL(name, OUT), G.serialize(st)); console.log('wrote', name, st.date, st.phase, st.teams.team12 ? st.teams.team12.name : 'no twelfth team'); };

const ENTRIES = [
  { key: 'porsche', engine: 'porsche', title: false, from: 'engine', manage: true },
  { key: 'toyota', engine: 'toyota', title: true, from: 'both', manage: true },
  { key: 'named', engine: 'mercedes', title: true, from: 'title', manage: true },
];

const open = G.deserialize(text);
if (!G.teamEntry(open).ok) throw new Error(`the entry window is closed on ${SAVE}: ${G.teamEntry(open).reason}`);
write('fm_core_engineer-u14-entry.json', open);

for (const e of ENTRIES) {
  const st = G.deserialize(text);
  const titles = G.teamEntryOptions(st, { engine: e.engine }).titles.filter((t) => t.ok);
  const title = e.title ? (titles.find((t) => t.brand === 'bwt') || titles[0]).brand : null;
  const idea = G.teamEntryOptions(st, { engine: e.engine, title }).ideas.find((i) => i.from === e.from);
  const form = { name: idea.name, short: idea.short, code: idea.code, engine: e.engine, title, identity: idea.brand, livery: { mode: 'auto' }, manage: e.manage };
  const r = G.foundTeam(st, form);
  if (!r.ok) throw new Error(`${e.key}: ${r.reason}`);
  manage(st);
  write(`fm_core_engineer-u14-${e.key}-winter.json`, st);
  for (let g = 0; g < 4000; g++) {
    for (const m of st.inbox) m.read = true;
    const x = G.advance(st, { maxDays: 7 }); manage(st);
    if (x.stop === 'weekend') break;
    if (x.stop === 'newSeason') { G.startNextSeason(st); manage(st); }
  }
  write(`fm_core_engineer-u14-${e.key}-weekend.json`, st);
}
