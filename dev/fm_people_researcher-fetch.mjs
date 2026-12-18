// Dev tool: fetch Wikipedia wikitext for a list of page titles, slowly. Usage: node fetch.mjs "Title A" "Title B"
import { writeFileSync, existsSync, statSync } from 'node:fs';
const UA = { 'User-Agent': 'f1-manager-26-data-check/1.0 (research script; low rate)' };
const dir = new URL('./fm_people_researcher-wiki/', import.meta.url);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (const p of process.argv.slice(2)) {
  const f = new URL(p.replace(/[^A-Za-z0-9_-]/g, '_') + '.txt', dir);
  if (existsSync(f) && statSync(f).size > 0) { console.log('have', p); continue; }
  let done = false;
  for (let i = 0; i < 5 && !done; i++) {
    try {
      const u = 'https://en.wikipedia.org/w/api.php?action=parse&prop=wikitext&format=json&formatversion=2&redirects=1&page=' + encodeURIComponent(p);
      const r = await fetch(u, { headers: UA }); const t = await r.text();
      if (t.startsWith('{')) { const j = JSON.parse(t); const w = j.parse?.wikitext || ''; if (w) writeFileSync(f, w); console.log(p, w.length, j.error?.code || ''); done = true; }
      else { console.log('rate', p); await sleep(15000 * (i + 1)); }
    } catch (e) { console.log('err', p, e.message); await sleep(8000); }
  }
  await sleep(3500);
}
