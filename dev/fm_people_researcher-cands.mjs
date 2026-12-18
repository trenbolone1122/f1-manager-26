// Dev tool: build the junior candidate list from saved season pages, then fetch birth dates (lead sections) slowly in batches.
import { parse } from './fm_people_researcher-parse.mjs';
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
const W = new URL('./fm_people_researcher-wiki/', import.meta.url).pathname;
const plan = [
  ['F2', '2026_Formula_2_Championship', 40], ['F3', '2026_FIA_Formula_3_Championship', 40],
  ['FRECA', '2026_Formula_Regional_European_Championship', 22], ['FRMET', '2026_Formula_Regional_Middle_East_Trophy', 16],
  ['GB3', '2026_GB3_Championship', 16], ['Eurocup-3', '2026_Eurocup-3_season', 16],
  ['F4 Italy', '2026_Italian_F4_Championship', 14], ['F4 Britain', '2026_F4_British_Championship', 12], ['F4 Spain', '2026_F4_Spanish_Championship', 12],
  ['F4 France', '2026_French_F4_Championship', 8], ['F4 US', '2026_Formula_4_United_States_Championship', 6], ['E4', '2026_E4_Championship', 10],
  ['Indy NXT', '2026_Indy_NXT', 12], ['Euroformula', '2026_Euroformula_Open_Championship', 5], ['SFL', '2026_Super_Formula_Lights', 6],
  ['FROT', '2026_Formula_Regional_Oceania_Trophy', 10], ['F1 Academy', '2026_F1_Academy_season', 12],
  ['Super Formula', '2026_Super_Formula_Championship', 22], ['IndyCar', '2026_IndyCar_Series', 26],
];
const all = {};
for (const [ser, file, n] of plan) {
  const s = parse(W + file + '.txt').slice(0, n);
  for (const x of s) {
    const k = x.name; (all[k] = all[k] || { name: x.name, nat: x.nat, link: x.link, res: [] }).res.push({ ser, pos: x.pos, team: x.team, pts: x.pts.replace(/,.*$/, '') });
    if (x.link && !all[k].link) all[k].link = x.link;
  }
}
const extra = process.argv.slice(2);
writeFileSync(new URL('./fm_people_researcher-cands.json', import.meta.url), JSON.stringify(all, null, 1));
console.log('candidates', Object.keys(all).length, 'linked', Object.values(all).filter((x) => x.link).length);
