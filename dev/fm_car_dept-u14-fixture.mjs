// fm_car_dept: fixtures for update 14b from a career file (default /tmp/cur2.json). Writes dev/fixtures/fm_car_dept-u14-<name>.json.
//   node dev/fm_car_dept-u14-fixture.mjs [save]
import fs from 'node:fs';
import * as G from '../js/mgr/game.js';
import { unregisterTeam } from '../js/data/season.js';
const file = process.argv[2] || '/tmp/cur2.json';
const raw = fs.readFileSync(file, 'utf8'); const j = JSON.parse(raw); const text = j.state ? (typeof j.state === 'string' ? j.state : JSON.stringify(j.state)) : raw;
const make = (name, form) => {
  unregisterTeam(); const st = G.deserialize(text);
  const opt = G.teamEntryOptions(st, { engine: form.engine, title: null }); const title = form.title === undefined ? ((opt.titles || []).find(t => t.ok !== false) || {}).brand || null : form.title;
  const r = G.foundTeam(st, { livery: { mode: 'auto', follow: 'name' }, ...form, title });
  console.log(name, r.ok ? 'ok' : `FAILED: ${r.reason}`, 'player', st.teamId, 'engine', JSON.stringify(st.teams.team12 && st.teams.team12.engine));
  if (r.ok) fs.writeFileSync(new URL(`./fixtures/fm_car_dept-u14-${name}.json`, import.meta.url), G.serialize(st));
};
make('porsche-own', { name: 'Porsche F1 Team', short: 'Porsche', code: 'POR', engine: 'porsche', manage: true });
make('porsche-rival', { name: 'Porsche F1 Team', short: 'Porsche', code: 'POR', engine: 'porsche', manage: false });
make('gm-own', { name: 'Northwind Racing', short: 'Northwind', code: 'NWR', engine: 'gm', manage: true });
