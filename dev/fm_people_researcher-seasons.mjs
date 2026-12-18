// Saves the driver change sections of each F1 season article (plain text) for docs/driver-ties.md
import fs from 'node:fs';
const out = {};
for (let y = 2016; y <= 2026; y++) {
  const title = `${y}_Formula_One_World_Championship`;
  const u = `https://en.wikipedia.org/w/api.php?action=parse&page=${title}&prop=wikitext&format=json&formatversion=2&redirects=1`;
  const r = await fetch(u, { headers: { 'User-Agent': 'f1-manager-26-research/1.0' } });
  const j = await r.json();
  const w = j.parse?.wikitext || '';
  // take from the first heading containing "changes" to the heading "Calendar"
  const i = w.search(/==+\s*(Team changes|Driver changes|Team and driver changes|Changes)\s*==+/i);
  const k = w.search(/\n==\s*(Calendar|Season calendar|Regulation changes|Pre-season)/i);
  let s = w.slice(i < 0 ? 0 : i, k > i ? k : i + 12000);
  s = s.replace(/<ref[^>]*\/>/g, '').replace(/<ref[^>]*>[\s\S]*?<\/ref>/g, '').replace(/\{\{[^{}]*\}\}/g, '').replace(/\{\{[^{}]*\}\}/g, '')
       .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/'''?/g, '').replace(/\n{2,}/g, '\n');
  out[y] = s;
  fs.writeFileSync(`dev/fm_people_researcher-wiki/season_${y}_changes.txt`, s);
  console.log(`\n##### ${y} (${s.length})\n` + s.slice(0, 5200));
}
